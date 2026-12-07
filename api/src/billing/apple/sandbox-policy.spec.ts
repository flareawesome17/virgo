import { sandboxAllows, sandboxPolicy, sandboxPolicyNotice } from './sandbox-policy';

describe('sandboxPolicy', () => {
  it('lets nobody through when the setting is unset or empty', () => {
    for (const raw of [undefined, '', '  ', ' , ']) {
      const policy = sandboxPolicy(raw);
      expect(sandboxAllows(policy, 'tester@example.com')).toBe(false);
      expect(sandboxAllows(policy, null)).toBe(false);
    }
  });

  it('lets only the listed emails through, ignoring case and spaces', () => {
    const policy = sandboxPolicy(' Review@Virgo.ph , staff@virgo.ph ');
    expect(sandboxAllows(policy, 'review@virgo.ph')).toBe(true);
    expect(sandboxAllows(policy, ' STAFF@virgo.ph')).toBe(true);
    expect(sandboxAllows(policy, 'tester@example.com')).toBe(false);
    expect(sandboxAllows(policy, undefined)).toBe(false);
  });

  it('lets everybody through only on an explicit *', () => {
    const policy = sandboxPolicy('*');
    expect(policy.everyone).toBe(true);
    expect(sandboxAllows(policy, 'tester@example.com')).toBe(true);
    expect(sandboxAllows(policy, null)).toBe(true);
  });

  it('warns at boot when everybody is let through', () => {
    expect(sandboxPolicyNotice(sandboxPolicy('*'), true)?.level).toBe('warn');
    expect(sandboxPolicyNotice(sandboxPolicy(''), true)?.level).toBe('log');
    expect(sandboxPolicyNotice(sandboxPolicy('a@b.c'), true)?.level).toBe('log');
    // Sandbox refused outright (APPLE_ALLOW_SANDBOX=0): nothing to say.
    expect(sandboxPolicyNotice(sandboxPolicy('*'), false)).toBeNull();
  });
});
