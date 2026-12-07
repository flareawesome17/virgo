import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { DatabaseService } from '../database/database.service';
import { AdminAuthService } from './admin-auth.service';
import { AdminRolesService } from './admin-roles.service';
import { permissionsFor } from './rbac';

/**
 * Held for the rest of a transaction that might remove an owner, so two of
 * them cannot both count the other as still there. A constant key: owner
 * changes are rare and quick, and serialising all of them is the point.
 */
export const OWNERS_LOCK_SQL = `select pg_advisory_xact_lock(hashtextextended('virgo.admin-owners', 0))`;

/** Active owners other than $1. */
export const OTHER_OWNERS_SQL = `select count(*)::text as count from admin_users
        where role = 'owner' and disabled_at is null and id <> $1`;

/**
 * The console's own accounts.
 *
 * Every method here can lock somebody out, including the caller, so the
 * invariants are enforced rather than left to the UI: the last owner cannot be
 * removed, demoted or disabled, and nobody can change their own role.
 */
@Injectable()
export class AdminAccountsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly auth: AdminAuthService,
    private readonly roles: AdminRolesService,
  ) {}

  async list() {
    const rows = await this.db.query<{
      role: string;
      role_permissions: string[];
      role_system: boolean;
      [key: string]: unknown;
    }>(
      `select u.id, u.email, u.name, u.role, r.label as role_label, u.disabled_at,
              u.last_login_at, u.created_at, u.must_change_password,
              u.totp_enabled_at is not null as two_factor,
              r.requires_two_factor as role_requires_two_factor,
              -- Locked from some address (admin_login_failures): the latest
              -- lock, and the most wrong tries in a row from any one address.
              (select max(f.locked_until) from admin_login_failures f
                where f.admin_id = u.id and f.locked_until > now()) as locked_until,
              coalesce((select max(f.failures) from admin_login_failures f
                         where f.admin_id = u.id), 0)::int as failed_logins,
              r.permissions as role_permissions, r.system as role_system,
              (select count(*) from admin_sessions s
                where s.admin_id = u.id and s.revoked_at is null and s.expires_at > now())::int
                as sessions
         from admin_users u join admin_roles r on r.name = u.role
        order by u.created_at`,
    );
    return rows.map(({ role_permissions, role_system, ...row }) => ({
      ...row,
      permissions: permissionsFor(row.role, role_permissions, role_system),
    }));
  }

  private async assertRole(role: string) {
    if (!(await this.roles.exists(role))) throw new BadRequestException('Unknown role');
  }

  /**
   * Runs `write` only if it cannot leave the console with no owner.
   *
   * The failure mode this prevents is unrecoverable without database access:
   * demote the last owner and nobody can ever grant the role back.
   *
   * The count and the write share one transaction under one lock. Counted
   * first and written after, two owners demoting, disabling or deleting each
   * other at the same moment each saw the other still there, and both went
   * through.
   */
  private async unlessLastOwner<T>(
    id: string,
    write: (tx: PoolClient) => Promise<T>,
  ): Promise<T> {
    return this.db.transaction(async (tx) => {
      await tx.query(OWNERS_LOCK_SQL);
      const target = await tx.query<{ role: string }>(
        'select role from admin_users where id = $1',
        [id],
      );
      if (target.rows[0]?.role === 'owner') {
        const others = await tx.query<{ count: string }>(OTHER_OWNERS_SQL, [id]);
        if (Number(others.rows[0]?.count ?? 0) === 0) {
          throw new BadRequestException(
            'This is the only owner. Promote someone else first.',
          );
        }
      }
      return write(tx);
    });
  }

  async create(input: {
    email: string;
    name: string;
    password: string;
    role: string;
  }) {
    await this.assertRole(input.role);
    if (input.password.length < 12) {
      throw new BadRequestException(
        'Console passwords must be at least 12 characters',
      );
    }

    const hash = await this.auth.hashPassword(input.password);
    try {
      // The password was typed by whoever made the account, and usually sent
      // to the new person over chat. It gets them in once; they choose their
      // own before they can do anything else.
      const row = await this.db.queryOne(
        `insert into admin_users (email, name, password_hash, role, must_change_password)
         values ($1, $2, $3, $4, true)
         returning id, email, name, role, created_at`,
        [input.email.trim().toLowerCase(), input.name.trim(), hash, input.role],
      );
      return row;
    } catch (err) {
      if ((err as { code?: string }).code === '23505') {
        throw new ConflictException('That email already has a console account');
      }
      throw err;
    }
  }

  async setRole(id: string, role: string, actingAdminId: string) {
    await this.assertRole(role);
    // Self-promotion is the hole that makes every other permission check
    // decorative, and self-demotion is a way to lock the console.
    if (id === actingAdminId) {
      throw new BadRequestException('You cannot change your own role');
    }
    const row = await this.unlessLastOwner(id, async (tx) => {
      const updated = await tx.query(
        `update admin_users set role = $2, updated_at = now()
          where id = $1 returning id, email, name, role`,
        [id, role],
      );
      return updated.rows[0] ?? null;
    });
    if (!row) throw new NotFoundException('No such console account');

    // A demotion has to take effect now, not when their access token expires.
    await this.auth.revokeAllFor(id);
    return row;
  }

  async setDisabled(id: string, disabled: boolean, actingAdminId: string) {
    if (id === actingAdminId) {
      throw new BadRequestException('You cannot disable your own account');
    }
    const update = async (tx?: PoolClient) => {
      const sql = `update admin_users
          set disabled_at = case when $2 then now() else null end,
              updated_at = now()
        where id = $1 returning id, email, name, role, disabled_at`;
      if (tx) return (await tx.query(sql, [id, disabled])).rows[0] ?? null;
      return this.db.queryOne(sql, [id, disabled]);
    };
    // Enabling never removes an owner, so only disabling waits for the lock.
    const row = disabled ? await this.unlessLastOwner(id, update) : await update();
    if (!row) throw new NotFoundException('No such console account');
    if (disabled) await this.auth.revokeAllFor(id);
    return row;
  }

  async setPassword(id: string, password: string, actingAdminId: string) {
    // Your own goes through changeOwnPassword, which asks for the current
    // one. Here it did not, so a session left open (or a stolen token) could
    // replace an owner's password and keep the account.
    if (id === actingAdminId) {
      throw new BadRequestException(
        'Change your own password from your account page, with your current one.',
      );
    }
    if (password.length < 12) {
      throw new BadRequestException(
        'Console passwords must be at least 12 characters',
      );
    }
    const hash = await this.auth.hashPassword(password);
    // A password set for somebody else is known to two people, so its owner
    // replaces it at their next sign-in.
    const row = await this.db.queryOne(
      `update admin_users
          set password_hash = $2,
              must_change_password = true,
              updated_at = now()
        where id = $1 returning id, email`,
      [id, hash],
    );
    if (!row) throw new NotFoundException('No such console account');
    // Changing a password ends every other session, which is the whole point
    // of changing it after a suspected compromise.
    await this.auth.revokeAllFor(id);
    return row;
  }

  async remove(id: string, actingAdminId: string) {
    if (id === actingAdminId) {
      throw new BadRequestException('You cannot delete your own account');
    }
    const row = await this.unlessLastOwner(id, async (tx) => {
      const deleted = await tx.query(
        'delete from admin_users where id = $1 returning id, email',
        [id],
      );
      return deleted.rows[0] ?? null;
    });
    if (!row) throw new NotFoundException('No such console account');
    return row;
  }
}
