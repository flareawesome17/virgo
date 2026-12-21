import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createTransport } from 'nodemailer';
import { MailConfig } from './mail.config';
import { loggedRecipient, MailService } from './mail.service';
import { twoFactorCode } from './mail.templates';

jest.mock('nodemailer', () => ({
  createTransport: jest.fn(() => ({ close: jest.fn(), sendMail: jest.fn() })),
}));

const createTransportMock = createTransport as unknown as jest.Mock;

function mailConfig(env: Record<string, string>): MailConfig {
  const values: Record<string, string> = {
    SMTP_USER: 'user',
    SMTP_PASSWORD: 'password',
    ...env,
  };
  const config = {
    get: (key: string, fallback?: string) => values[key] ?? fallback,
  } as unknown as ConfigService;
  return new MailConfig(config);
}

/** The options MailService handed to nodemailer for this environment. */
function transportOptions(env: Record<string, string>): Record<string, unknown> {
  createTransportMock.mockClear();
  new MailService(mailConfig(env));
  expect(createTransportMock).toHaveBeenCalledTimes(1);
  return createTransportMock.mock.calls[0][0] as Record<string, unknown>;
}

describe('MailService transport security', () => {
  it('requires STARTTLS on the default plain port', () => {
    const options = transportOptions({});
    expect(options).toMatchObject({ port: 2525, secure: false, requireTLS: true });
  });

  it('requires STARTTLS on 587', () => {
    expect(transportOptions({ SMTP_PORT: '587' })).toMatchObject({
      secure: false,
      requireTLS: true,
    });
  });

  it('uses implicit TLS on 465 and does not ask for STARTTLS on top', () => {
    expect(transportOptions({ SMTP_PORT: '465' })).toMatchObject({
      secure: true,
      requireTLS: false,
    });
  });

  it('allows plain text only when MAIL_ALLOW_PLAINTEXT is exactly "true"', () => {
    expect(transportOptions({ MAIL_ALLOW_PLAINTEXT: 'true' })).toMatchObject({
      secure: false,
      requireTLS: false,
    });
    expect(transportOptions({ MAIL_ALLOW_PLAINTEXT: '1' })).toMatchObject({
      requireTLS: true,
    });
    expect(transportOptions({ MAIL_ALLOW_PLAINTEXT: 'false' })).toMatchObject({
      requireTLS: true,
    });
  });
});

describe('MailService logging', () => {
  const to = 'Someone.Real@Example.com';
  const email = twoFactorCode({ code: '482913', purpose: 'login', expiresInMinutes: 10 });
  let lines: string[];

  beforeEach(() => {
    lines = [];
    for (const level of ['log', 'warn', 'error'] as const) {
      jest
        .spyOn(Logger.prototype, level)
        .mockImplementation((message: unknown) => void lines.push(String(message)));
    }
  });

  afterEach(() => jest.restoreAllMocks());

  /** A service whose transport resolves or rejects as given. */
  function serviceSending(sendMail: jest.Mock): MailService {
    createTransportMock.mockReturnValueOnce({ close: jest.fn(), sendMail });
    return new MailService(mailConfig({}));
  }

  function expectNothingPrivate(): void {
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line).not.toContain('482913');
      expect(line).not.toContain(email.subject);
      expect(line.toLowerCase()).not.toContain('someone.real');
    }
  }

  it('logs a sent verification code without the code, subject or address', async () => {
    const service = serviceSending(jest.fn().mockResolvedValue({ messageId: '<m-1@smtp>' }));
    await expect(service.send(to, email)).resolves.toBe(true);
    expectNothingPrivate();
    expect(lines.join('\n')).toContain('<m-1@smtp>');
    expect(lines.join('\n')).toContain(loggedRecipient(to));
  });

  it('masks the address even when the SMTP refusal quotes it back', async () => {
    const service = serviceSending(
      jest
        .fn()
        .mockRejectedValue(
          new Error(`550 5.1.1 <${to.toLowerCase()}>: Recipient address rejected (${to})`),
        ),
    );
    await expect(service.send(to, email)).resolves.toBe(false);
    expectNothingPrivate();
    expect(lines.join('\n')).toContain('Recipient address rejected');
  });

  it('keeps the domain and hashes the rest, the same whatever the case', () => {
    const shown = loggedRecipient(to);
    expect(shown).toMatch(/^[0-9a-f]{12}@example\.com$/);
    expect(loggedRecipient(' someone.real@example.com ')).toBe(shown);
    expect(loggedRecipient('someone.else@example.com')).not.toBe(shown);
  });
});
