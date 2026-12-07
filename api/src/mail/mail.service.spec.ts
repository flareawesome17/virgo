import { ConfigService } from '@nestjs/config';
import { createTransport } from 'nodemailer';
import { MailConfig } from './mail.config';
import { MailService } from './mail.service';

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
