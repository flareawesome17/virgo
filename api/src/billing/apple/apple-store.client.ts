import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, X509Certificate } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AppStoreServerAPIClient,
  Environment,
  SignedDataVerifier,
  Status,
  VerificationException,
  VerificationStatus,
  type JWSRenewalInfoDecodedPayload,
  type JWSTransactionDecodedPayload,
  type ResponseBodyV2DecodedPayload,
} from '@apple/app-store-server-library';
import { appleKeyPem } from '../../auth/apple-tokens.service';

/**
 * The root every App Store signature chains to. Public, and fetched from
 * Apple over HTTPS the first time it is needed, the same way Sign in with
 * Apple fetches Apple's keys; APPLE_ROOT_CERTS_DIR points at local copies
 * instead (tests, or a server that cannot reach apple.com).
 */
const ROOT_CA_URL = 'https://www.apple.com/certificateauthority/AppleRootCA-G3.cer';

/** The App Store environments a purchase can come from. */
export type StoreEnvironment = 'Production' | 'Sandbox';

export interface AppleSubscriptionState {
  environment: StoreEnvironment;
  transaction: JWSTransactionDecodedPayload;
  /** Absent when only a transaction was sent, as the app does. */
  renewal: JWSRenewalInfoDecodedPayload | null;
}

/**
 * Talks to the App Store: checks what it signed, and asks it questions.
 *
 * Everything the App Store says arrives as a JWS signed by a certificate that
 * chains to Apple's root. Apple's own library does the checking — the chain,
 * Apple's markers on each certificate, revocation, the bundle id and the app
 * id — and nothing here believes a payload it has not passed.
 *
 * Production and the sandbox both. App Review and TestFlight buy in the
 * sandbox and send those purchases to this same production server (Apple's
 * own instruction), so refusing them would fail review. APPLE_ALLOW_SANDBOX=0
 * turns that off. Checking a sandbox purchase is not granting it: only the
 * accounts in APPLE_SANDBOX_ACCOUNTS get a plan from one, and empty means
 * nobody (sandbox-policy.ts, AppleBillingService).
 */
@Injectable()
export class AppleStoreClient {
  private readonly logger = new Logger(AppleStoreClient.name);

  readonly bundleId: string;
  readonly appAppleId: number;
  readonly allowSandbox: boolean;

  private roots: Promise<Buffer[]> | null = null;
  private readonly verifiers = new Map<StoreEnvironment, SignedDataVerifier>();
  private readonly apiClients = new Map<StoreEnvironment, AppStoreServerAPIClient>();

  /** For the App Store Server API; optional (see canAskApple). */
  private readonly keyId: string;
  private readonly issuerId: string;
  private readonly key: string;

  constructor(private readonly config: ConfigService) {
    this.bundleId = config.get<string>('APPLE_BUNDLE_ID') || 'com.virgo.app';
    // Virgo's App Store Connect app id. Public — it is in the App Store URL.
    this.appAppleId = Number(config.get<string>('APPLE_APP_ID') || 6813545420);
    this.allowSandbox = !['0', 'false', 'no'].includes(
      (config.get<string>('APPLE_ALLOW_SANDBOX') ?? '').trim().toLowerCase(),
    );
    this.keyId = (config.get<string>('APPLE_IAP_KEY_ID') ?? '').trim();
    this.issuerId = (config.get<string>('APPLE_IAP_ISSUER_ID') ?? '').trim();
    this.key = (config.get<string>('APPLE_IAP_KEY') ?? '').trim();
  }

  /**
   * Whether this server can ask Apple about a subscription itself, which
   * needs an In-App Purchase key from App Store Connect. Without one, the
   * notifications and the app's own reports are the only news, and that is
   * enough for everything except a notification lost on the way.
   */
  get canAskApple(): boolean {
    return Boolean(this.keyId && this.issuerId && this.key);
  }

  /** Checks a transaction the app sent, from either environment. */
  async transaction(signed: string): Promise<{
    environment: StoreEnvironment;
    transaction: JWSTransactionDecodedPayload;
  }> {
    const environment = this.claimedEnvironment(signed, (payload) => payload.environment);
    const verifier = await this.verifierFor(environment);
    return { environment, transaction: await verifier.verifyAndDecodeTransaction(signed) };
  }

  /**
   * Checks an App Store Server Notification and everything signed inside it,
   * with the verifier for the environment it came from.
   */
  async notification(signedPayload: string): Promise<{
    environment: StoreEnvironment;
    notification: ResponseBodyV2DecodedPayload;
    transaction: JWSTransactionDecodedPayload | null;
    renewal: JWSRenewalInfoDecodedPayload | null;
  }> {
    const environment = this.claimedEnvironment(
      signedPayload,
      (payload) =>
        payload.data?.environment ?? payload.summary?.environment ?? payload.appData?.environment,
    );
    const verifier = await this.verifierFor(environment);
    const notification = await verifier.verifyAndDecodeNotification(signedPayload);
    const data = notification.data;
    return {
      environment,
      notification,
      transaction: data?.signedTransactionInfo
        ? await verifier.verifyAndDecodeTransaction(data.signedTransactionInfo)
        : null,
      renewal: data?.signedRenewalInfo
        ? await verifier.verifyAndDecodeRenewalInfo(data.signedRenewalInfo)
        : null,
    };
  }

  /**
   * Asks Apple for a subscription's current state: its newest transaction and
   * renewal info. Null when Apple has nothing for it, or this server has no
   * key to ask with.
   */
  async subscriptionState(
    originalTransactionId: string,
    environment: StoreEnvironment,
  ): Promise<AppleSubscriptionState | null> {
    if (!this.canAskApple) return null;
    if (environment === 'Sandbox' && !this.allowSandbox) return null;

    const response = await this.apiClient(environment).getAllSubscriptionStatuses(
      originalTransactionId,
    );
    const verifier = await this.verifier(environment);

    for (const group of response.data ?? []) {
      for (const item of group.lastTransactions ?? []) {
        if (item.originalTransactionId !== originalTransactionId) continue;
        if (!item.signedTransactionInfo) continue;
        return {
          environment,
          transaction: await verifier.verifyAndDecodeTransaction(item.signedTransactionInfo),
          renewal: item.signedRenewalInfo
            ? await verifier.verifyAndDecodeRenewalInfo(item.signedRenewalInfo)
            : null,
        };
      }
    }
    return null;
  }

  /** Whether Apple's own status for a subscription says it is still paid for. */
  static isPaidStatus(status: Status | number | undefined): boolean {
    return status === Status.ACTIVE || status === Status.BILLING_GRACE_PERIOD;
  }

  /**
   * The environment a JWS says it comes from, read without checking it.
   *
   * Only to choose which verifier checks it — that verifier then checks
   * Apple's signature and that the environment matches, so saying the wrong
   * one gets nothing but a refusal. Trying production first and falling back
   * does not work for notifications: a sandbox notification carries no app id,
   * and production refuses it for that before it ever looks at the
   * environment.
   */
  private claimedEnvironment(
    jws: string,
    pick: (payload: Record<string, any>) => unknown,
  ): StoreEnvironment {
    try {
      const body = JSON.parse(Buffer.from(jws.split('.')[1] ?? '', 'base64url').toString('utf8'));
      return pick(body) === 'Sandbox' ? 'Sandbox' : 'Production';
    } catch {
      // Not a JWS at all: production's verifier says so.
      return 'Production';
    }
  }

  /** The verifier for an environment, refusing the sandbox when it is off. */
  private async verifierFor(environment: StoreEnvironment): Promise<SignedDataVerifier> {
    if (environment === 'Sandbox' && !this.allowSandbox) {
      throw new VerificationException(VerificationStatus.INVALID_ENVIRONMENT);
    }
    return this.verifier(environment);
  }

  private async verifier(environment: StoreEnvironment): Promise<SignedDataVerifier> {
    const existing = this.verifiers.get(environment);
    if (existing) return existing;

    const verifier = new SignedDataVerifier(
      await this.rootCertificates(),
      // Revocation checks against Apple, and certificate dates against today.
      true,
      environment === 'Production' ? Environment.PRODUCTION : Environment.SANDBOX,
      this.bundleId,
      this.appAppleId,
    );
    this.verifiers.set(environment, verifier);
    return verifier;
  }

  private apiClient(environment: StoreEnvironment): AppStoreServerAPIClient {
    const existing = this.apiClients.get(environment);
    if (existing) return existing;

    const client = new AppStoreServerAPIClient(
      appleKeyPem(this.key),
      this.keyId,
      this.issuerId,
      this.bundleId,
      environment === 'Production' ? Environment.PRODUCTION : Environment.SANDBOX,
    );
    this.apiClients.set(environment, client);
    return client;
  }

  /** Apple's root certificate(s), loaded once per process. */
  private rootCertificates(): Promise<Buffer[]> {
    this.roots ??= this.loadRoots().catch((err) => {
      // Not cached: the next purchase tries again rather than failing until
      // a restart because apple.com was unreachable for a moment.
      this.roots = null;
      throw err;
    });
    return this.roots;
  }

  private async loadRoots(): Promise<Buffer[]> {
    const dir = (this.config.get<string>('APPLE_ROOT_CERTS_DIR') ?? '').trim();
    if (dir) {
      if (!existsSync(dir)) {
        throw new ServiceUnavailableException(`APPLE_ROOT_CERTS_DIR ${dir} does not exist`);
      }
      const roots = readdirSync(dir)
        .filter((name) => /\.(cer|der)$/i.test(name))
        .map((name) => readFileSync(join(dir, name)));
      if (roots.length === 0) {
        throw new ServiceUnavailableException(`No .cer files in APPLE_ROOT_CERTS_DIR ${dir}`);
      }
      return roots;
    }

    const response = await fetch(ROOT_CA_URL, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) {
      throw new ServiceUnavailableException(
        `Could not fetch Apple's root certificate (${response.status})`,
      );
    }
    const der = Buffer.from(await response.arrayBuffer());

    // Something that is not Apple's self-signed root would make every check
    // fail anyway; saying so here makes the log say why.
    const cert = new X509Certificate(der);
    if (!cert.subject.includes('Apple Root CA - G3') || !cert.checkIssued(cert)) {
      throw new ServiceUnavailableException(`${ROOT_CA_URL} is not Apple Root CA - G3`);
    }
    const fingerprint = createHash('sha256').update(der).digest('hex');
    this.logger.log(`Loaded Apple Root CA - G3 (sha256 ${fingerprint})`);
    return [der];
  }
}
