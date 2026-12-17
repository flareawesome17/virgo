import { createHash } from 'node:crypto';
import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { createTransport, type Transporter } from 'nodemailer';
import { MailConfig } from './mail.config';
import type { RenderedEmail } from './mail.templates';

/**
 * How a recipient appears in the logs: a short hash of the address, with its
 * domain kept so a provider that refuses mail still shows up as a pattern.
 * Support can find one person's sends by hashing their address the same way.
 */
export function loggedRecipient(address: string): string {
  const normalised = address.trim().toLowerCase();
  const at = normalised.lastIndexOf('@');
  const domain = at >= 0 ? normalised.slice(at + 1) : '';
  const hash = createHash('sha256').update(normalised).digest('hex').slice(0, 12);
  return domain ? `${hash}@${domain}` : hash;
}

/**
 * Sending mail.
 *
 * Every send is best-effort and never throws at the caller. A password reset
 * that returns 500 because the mail provider hiccuped tells an attacker the
 * address exists, and tells the user their account is broken when it is not.
 * Failures are logged; the caller's own response says only that the request
 * was accepted.
 *
 * The logs never carry a subject or a full address. Subjects hold live
 * verification codes ("123456 is your Virgo verification code"), names and
 * support-ticket text; the message id is enough to find a send in the
 * provider's activity log.
 */
@Injectable()
export class MailService implements OnModuleDestroy {
  private readonly logger = new Logger(MailService.name);
  private readonly transporter: Transporter | null;

  constructor(private readonly config: MailConfig) {
    this.transporter = config.isConfigured
      ? createTransport({
          host: config.host,
          port: config.port,
          secure: config.secure,
          // STARTTLS or nothing on a plain port: see MailConfig.requireTls.
          requireTLS: config.requireTls,
          auth: { user: config.user, pass: config.password },
          // One connection reused across sends rather than a handshake per
          // message; SMTP2GO throttles connections, not messages.
          pool: true,
          maxConnections: 3,
          maxMessages: 50,
          connectionTimeout: 15_000,
          greetingTimeout: 10_000,
          socketTimeout: 20_000,
        })
      : null;
  }

  onModuleDestroy(): void {
    this.transporter?.close();
  }

  get isEnabled(): boolean {
    return this.transporter !== null;
  }

  /**
   * Sends one message. Resolves false rather than throwing when it could not
   * be sent, so callers can log without having to catch.
   */
  async send(to: string, email: RenderedEmail): Promise<boolean> {
    if (!this.transporter) {
      // Loud enough to notice in development, where this is usually just an
      // unset key rather than a fault.
      this.logger.warn(`Email not sent to ${loggedRecipient(to)}: SMTP is not configured`);
      return false;
    }

    try {
      const info = await this.transporter.sendMail({
        from: this.config.from,
        replyTo: this.config.replyTo,
        to,
        subject: email.subject,
        html: email.html,
        text: email.text,
      });
      this.logger.log(`Sent email to ${loggedRecipient(to)} (${info.messageId})`);
      return true;
    } catch (err) {
      // SMTP refusals often quote the address back, so it is masked there too.
      const address = to.trim();
      const reason = address
        ? String(err).replace(
            new RegExp(address.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'),
            () => loggedRecipient(to),
          )
        : String(err);
      this.logger.error(`Failed to send email to ${loggedRecipient(to)}: ${reason}`);
      return false;
    }
  }

  /**
   * Checks the credentials and the route to the server.
   *
   * Used by the health endpoint, so a misconfiguration surfaces before a user
   * hits it rather than as a silent non-delivery.
   */
  async verifyConnection(): Promise<{ ok: boolean; detail: string }> {
    if (!this.transporter) {
      return { ok: false, detail: 'SMTP is not configured' };
    }
    try {
      await this.transporter.verify();
      return { ok: true, detail: `${this.config.host}:${this.config.port}` };
    } catch (err) {
      return { ok: false, detail: String(err) };
    }
  }
}
