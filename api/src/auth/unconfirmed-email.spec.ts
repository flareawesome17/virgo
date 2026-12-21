import { ConflictException, UnauthorizedException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import type { PromosService } from '../promos/promos.service';
import type { StorageService } from '../storage/storage.service';
import { AuthService } from './auth.service';
import type { SessionsService } from './sessions.service';
import type { TwoFactorService } from './two-factor.service';
import type { UserRow, UsersRepository } from './users.repository';

/*
 * "Wrong address? Change it" on the screen that waits for the confirmation
 * link: the one account moves to the new address, checked by its password,
 * and only while nobody has confirmed it.
 */
const PASSWORD = 'a long enough password';

async function serviceWith(row: Partial<UserRow> | null, taken: string[] = []) {
  const account = row
    ? ({ id: 'user-1', email: 'mia@studo.ph', password_hash: await bcrypt.hash(PASSWORD, 4), email_verified_at: null, ...row } as UserRow)
    : null;
  const users = {
    findByEmail: jest.fn(async (email: string) =>
      account && email === account.email ? account : taken.includes(email) ? ({ id: 'someone-else', email } as UserRow) : null,
    ),
    setUnconfirmedEmail: jest.fn(async (id: string, email: string) =>
      account && !account.email_verified_at ? ({ ...account, email } as UserRow) : null,
    ),
  };
  const service = new AuthService(
    users as unknown as UsersRepository,
    {} as unknown as JwtService,
    { get: (k: string, fallback?: string) => (k === 'BCRYPT_ROUNDS' ? '4' : fallback) } as unknown as ConfigService,
    {} as unknown as StorageService,
    {} as unknown as PromosService,
    {} as unknown as TwoFactorService,
    {} as unknown as SessionsService,
    {} as never,
  );
  return { service, users };
}

describe('AuthService.changeUnconfirmedEmail', () => {
  it('moves the account to the new address, lower-cased', async () => {
    const { service, users } = await serviceWith({});
    await expect(service.changeUnconfirmedEmail('mia@studo.ph', PASSWORD, ' Mia@Studio.ph ')).resolves.toEqual({
      id: 'user-1',
      email: 'mia@studio.ph',
    });
    expect(users.setUnconfirmedEmail).toHaveBeenCalledWith('user-1', 'mia@studio.ph');
  });

  it('refuses a wrong password, as signing in does', async () => {
    const { service, users } = await serviceWith({});
    await expect(service.changeUnconfirmedEmail('mia@studo.ph', 'not it at all', 'mia@studio.ph')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(users.setUnconfirmedEmail).not.toHaveBeenCalled();
  });

  it('refuses an address nobody signed up with, the same way', async () => {
    const { service } = await serviceWith(null);
    await expect(service.changeUnconfirmedEmail('nobody@studo.ph', PASSWORD, 'mia@studio.ph')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('leaves a confirmed account alone', async () => {
    const { service, users } = await serviceWith({ email_verified_at: new Date() });
    await expect(service.changeUnconfirmedEmail('mia@studo.ph', PASSWORD, 'mia@studio.ph')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(users.setUnconfirmedEmail).not.toHaveBeenCalled();
  });

  it('will not take an address another account has', async () => {
    const { service, users } = await serviceWith({}, ['mia@studio.ph']);
    await expect(service.changeUnconfirmedEmail('mia@studo.ph', PASSWORD, 'mia@studio.ph')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(users.setUnconfirmedEmail).not.toHaveBeenCalled();
  });

  it('writes nothing when the address is the same one', async () => {
    const { service, users } = await serviceWith({});
    await expect(service.changeUnconfirmedEmail('mia@studo.ph', PASSWORD, 'MIA@studo.ph')).resolves.toEqual({
      id: 'user-1',
      email: 'mia@studo.ph',
    });
    expect(users.setUnconfirmedEmail).not.toHaveBeenCalled();
  });
});
