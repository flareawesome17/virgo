import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { NAMELESS, shownName, shownNameSql } from './display-name';

describe('the name other people see', () => {
  it('is the chosen name, trimmed', () => {
    expect(shownName('  Ana Reyes ')).toBe('Ana Reyes');
  });

  it('is the neutral one when there is none, blank included', () => {
    expect(shownName(null)).toBe(NAMELESS);
    expect(shownName(undefined)).toBe(NAMELESS);
    expect(shownName('   ')).toBe(NAMELESS);
  });

  it('reads only display_name in SQL', () => {
    const sql = shownNameSql('u');
    expect(sql).toContain('u.display_name');
    expect(sql).not.toContain('email');
  });

  /**
   * The email's local part used to stand in for a missing name across the
   * app. Staff screens and mail to the account itself may still use it (they
   * have the address anyway); nothing else may.
   */
  it('is never derived from an email anywhere else in the API', () => {
    const root = join(__dirname, '..');
    const allowed = [
      'admin/',
      'auth/',
      'billing/billing.service.ts',
      'safety/reports.service.ts',
    ];
    const derived = /split_part\(\s*[\w.]*email\s*,\s*'@'|email\??\.split\(\s*'@'\s*\)\s*\[\s*0/;
    const offenders: string[] = [];
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) {
          walk(path);
          continue;
        }
        if (!name.endsWith('.ts') || name.endsWith('.spec.ts')) continue;
        const rel = relative(root, path).split(sep).join('/');
        if (allowed.some((prefix) => rel.startsWith(prefix))) continue;
        if (derived.test(readFileSync(path, 'utf8'))) offenders.push(rel);
      }
    };
    walk(root);
    expect(offenders).toEqual([]);
  });
});
