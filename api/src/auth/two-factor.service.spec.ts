import { createHash } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { MailService } from '../mail/mail.service';
import { TwoFactorService } from './two-factor.service';
import { UsersRepository, type TwoFactorPurpose, type UserRow } from './users.repository';

describe('TwoFactorService email challenges', () => {
  const user = {
    id: 'user-1',
    email: 'avery@example.com',
    password_hash: 'not-used-in-these-tests',
    two_factor_enabled_at: new Date('2026-01-01T00:00:00Z'),
    two_factor_recovery_codes: [],
  } as unknown as UserRow;

  function createSubject() {
    let storedCodeHash = '';
    let storedPurpose: 'setup' | 'login' = 'login';
    const users = {
      createTwoFactorChallenge: jest.fn(
        async (
          _userId: string,
          _tokenHash: string,
          codeHash: string,
          purpose: 'setup' | 'login',
        ) => {
          storedCodeHash = codeHash;
          storedPurpose = purpose;
        },
      ),
      findActiveTwoFactorChallenge: jest.fn(async () => ({
        user_id: user.id,
        code_hash: storedCodeHash,
        purpose: storedPurpose,
        attempts: 0,
        last_sent_at: new Date(),
      })),
      claimTwoFactorAttempt: jest.fn(
        async (): Promise<{
          user_id: string;
          code_hash: string;
          purpose: TwoFactorPurpose;
          attempts: number;
          last_sent_at: Date;
        } | null> => ({
          user_id: user.id,
          code_hash: storedCodeHash,
          purpose: storedPurpose,
          attempts: 1,
          last_sent_at: new Date(),
        }),
      ),
      consumeTwoFactorChallenge: jest.fn(async () => true),
      recordTwoFactorFailure: jest.fn(async () => undefined),
      consumeRecoveryCode: jest.fn(async () => false),
      findById: jest.fn(async () => user),
    } as unknown as jest.Mocked<UsersRepository>;
    const mail = {
      send: jest.fn(async () => true),
    } as unknown as jest.Mocked<MailService>;
    const config = {
      get: jest.fn(() => 'a-dedicated-test-key-with-more-than-32-characters'),
      getOrThrow: jest.fn(() => 'unused-refresh-secret'),
    } as unknown as ConfigService;

    return {
      service: new TwoFactorService(users, mail, config),
      users,
      mail,
    };
  }

  it('emails a six-digit code without storing the plaintext code', async () => {
    const { service, users, mail } = createSubject();

    const challenge = await service.createLoginChallenge(user);
    const email = mail.send.mock.calls[0][1];
    const code = email.subject.match(/^\d{6}/)?.[0];
    const storedHash = users.createTwoFactorChallenge.mock.calls[0][2];

    expect(code).toMatch(/^\d{6}$/);
    expect(storedHash).toMatch(/^[a-f0-9]{64}$/);
    expect(storedHash).not.toBe(code);
    expect(challenge).toMatchObject({
      expiresIn: '10m',
      email: 'av•••@example.com',
    });
  });

  it('accepts the emailed code once and resolves the account', async () => {
    const { service, users, mail } = createSubject();
    const challenge = await service.createLoginChallenge(user);
    const code = mail.send.mock.calls[0][1].subject.slice(0, 6);

    await expect(
      service.completeLoginChallenge(challenge.challengeToken, code),
    ).resolves.toBe(user);
    expect(users.consumeTwoFactorChallenge).toHaveBeenCalledTimes(1);
  });

  it('counts an invalid code without consuming the challenge', async () => {
    const { service, users, mail } = createSubject();
    const challenge = await service.createLoginChallenge(user);
    const sentCode = mail.send.mock.calls[0][1].subject.slice(0, 6);
    const invalidCode = sentCode === '000000' ? '000001' : '000000';

    await expect(
      service.completeLoginChallenge(challenge.challengeToken, invalidCode),
    ).rejects.toThrow('That email or recovery code is not valid');
    // Counted before the comparison, by the claim; nothing is added after.
    expect(users.claimTwoFactorAttempt).toHaveBeenCalledTimes(1);
    expect(users.recordTwoFactorFailure).not.toHaveBeenCalled();
    expect(users.consumeTwoFactorChallenge).not.toHaveBeenCalled();
  });

  it('refuses even the right code once the attempts are spent', async () => {
    const { service, users, mail } = createSubject();
    const challenge = await service.createLoginChallenge(user);
    const code = mail.send.mock.calls[0][1].subject.slice(0, 6);
    users.claimTwoFactorAttempt.mockResolvedValueOnce(null);

    await expect(
      service.completeLoginChallenge(challenge.challengeToken, code),
    ).rejects.toThrow('This code request expired. Start again.');
    expect(users.consumeTwoFactorChallenge).not.toHaveBeenCalled();
  });

  it('does not accept a login challenge for a security-setting change', async () => {
    const { service, users, mail } = createSubject();
    const challenge = await service.createLoginChallenge(user);
    const code = mail.send.mock.calls[0][1].subject.slice(0, 6);

    await expect(
      service.disable(user.id, challenge.challengeToken, code),
    ).rejects.toThrow('This code request expired. Start again.');
    expect(users.consumeTwoFactorChallenge).not.toHaveBeenCalled();
  });

  // A 401 with a session makes the client refresh and resend, so a typo would
  // count twice against the attempt limit. Sign-in has no session to refresh.
  it('refuses a wrong code with 403 when signed in, and 401 at sign-in', async () => {
    const { service, mail } = createSubject();
    const signIn = await service.createLoginChallenge(user);
    const sent = mail.send.mock.calls[0][1].subject.slice(0, 6);
    const wrong = sent === '000000' ? '000001' : '000000';

    await expect(service.completeLoginChallenge(signIn.challengeToken, wrong)).rejects.toMatchObject({
      status: 401,
    });
    await expect(service.disable(user.id, signIn.challengeToken, wrong)).rejects.toMatchObject({
      status: 403,
      response: expect.objectContaining({ code: 'CODE_EXPIRED' }),
    });
  });

  // The filter sends getResponse() as the body, and the apps show its
  // `message`; a string-built exception has none.
  it('refuses a resend inside the minute with a { statusCode, message } 429', async () => {
    const { service, users } = createSubject();
    const challenge = await service.createLoginChallenge(user);
    users.replaceTwoFactorChallengeCode = jest.fn().mockResolvedValue(null);

    await expect(service.resend(challenge.challengeToken)).rejects.toMatchObject({
      status: 429,
      response: {
        statusCode: 429,
        message: 'Wait one minute before requesting another code.',
      },
    });
  });

  describe('a recovery code in place of the emailed one', () => {
    const RECOVERY = 'ABCDE-FGHIJ';
    const held = createHash('sha256').update('ABCDEFGHIJ').digest('hex');
    const withCode = { ...user, two_factor_recovery_codes: [held] } as unknown as UserRow;

    it('signs in, spending the challenge first and the code after', async () => {
      const { service, users } = createSubject();
      users.findById.mockResolvedValue(withCode);
      users.consumeRecoveryCode.mockResolvedValue(true);
      const challenge = await service.createLoginChallenge(withCode);

      await expect(service.completeLoginChallenge(challenge.challengeToken, RECOVERY)).resolves.toBe(
        withCode,
      );
      expect(users.consumeRecoveryCode).toHaveBeenCalledWith(user.id, held);
      expect(users.consumeTwoFactorChallenge.mock.invocationCallOrder[0]).toBeLessThan(
        users.consumeRecoveryCode.mock.invocationCallOrder[0],
      );
    });

    it('is not spent when the challenge turns out to be used already', async () => {
      const { service, users } = createSubject();
      users.findById.mockResolvedValue(withCode);
      users.consumeTwoFactorChallenge.mockResolvedValue(false);
      const challenge = await service.createLoginChallenge(withCode);

      await expect(
        service.completeLoginChallenge(challenge.challengeToken, RECOVERY),
      ).rejects.toThrow('This code has already been used');
      expect(users.consumeRecoveryCode).not.toHaveBeenCalled();
    });

    it('refuses a code the account does not hold, spending nothing', async () => {
      const { service, users } = createSubject();
      users.findById.mockResolvedValue(withCode);
      const challenge = await service.createLoginChallenge(withCode);

      await expect(
        service.completeLoginChallenge(challenge.challengeToken, 'ZZZZZ-ZZZZZ'),
      ).rejects.toThrow('That email or recovery code is not valid');
      expect(users.consumeTwoFactorChallenge).not.toHaveBeenCalled();
      expect(users.consumeRecoveryCode).not.toHaveBeenCalled();
    });
  });

  it('refuses a wrong password with 403, not 401', async () => {
    const { service } = createSubject();

    await expect(service.beginSetup(user.id, 'wrong password')).rejects.toMatchObject({
      status: 403,
      response: expect.objectContaining({ code: 'WRONG_PASSWORD' }),
    });
  });
});
