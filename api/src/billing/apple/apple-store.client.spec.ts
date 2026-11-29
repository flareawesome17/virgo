import { VerificationException } from '@apple/app-store-server-library';
import type { ConfigService } from '@nestjs/config';
import { bestPlan, planRank } from '../../quota/quota.config';
import { AppleStoreClient } from './apple-store.client';

/** A JWS-shaped string carrying this payload. The signature is the fakes' job. */
function jws(payload: object): string {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({ alg: 'ES256' })}.${part(payload)}.sig`;
}

function clientWith(env: Record<string, string> = {}) {
  const config = { get: (key: string) => env[key] } as unknown as ConfigService;
  const client = new AppleStoreClient(config);
  const fake = (name: string) => ({
    verifyAndDecodeTransaction: jest.fn(async () => ({ transactionId: name })),
    verifyAndDecodeNotification: jest.fn(async () => ({ notificationUUID: name, data: {} })),
    verifyAndDecodeRenewalInfo: jest.fn(),
  });
  const production = fake('prod');
  const sandbox = fake('sb');
  // The verifiers are built from Apple's root certificate on first use; these
  // stand in for them so no certificate is fetched.
  const verifiers = (client as unknown as { verifiers: Map<string, unknown> }).verifiers;
  verifiers.set('Production', production);
  verifiers.set('Sandbox', sandbox);
  return { client, production, sandbox };
}

/**
 * App Review and TestFlight buy in the sandbox and send those purchases to
 * the production server. The environment a payload names picks the verifier,
 * which then checks the signature and that the environment matches — so
 * naming the wrong one only gets a refusal.
 */
describe('AppleStoreClient environments', () => {
  it('checks a production transaction with the production verifier', async () => {
    const { client, production, sandbox } = clientWith();
    await expect(client.transaction(jws({ environment: 'Production' }))).resolves.toEqual({
      environment: 'Production',
      transaction: { transactionId: 'prod' },
    });
    expect(sandbox.verifyAndDecodeTransaction).not.toHaveBeenCalled();
    expect(production.verifyAndDecodeTransaction).toHaveBeenCalledTimes(1);
  });

  it('checks a sandbox transaction with the sandbox verifier', async () => {
    const { client, production } = clientWith();
    await expect(client.transaction(jws({ environment: 'Sandbox' }))).resolves.toEqual({
      environment: 'Sandbox',
      transaction: { transactionId: 'sb' },
    });
    expect(production.verifyAndDecodeTransaction).not.toHaveBeenCalled();
  });

  it('routes a sandbox notification, which carries no app id, to the sandbox', async () => {
    const { client, production, sandbox } = clientWith();
    const result = await client.notification(
      jws({ notificationType: 'TEST', data: { environment: 'Sandbox', bundleId: 'com.virgo.app' } }),
    );
    expect(result.environment).toBe('Sandbox');
    expect(sandbox.verifyAndDecodeNotification).toHaveBeenCalledTimes(1);
    expect(production.verifyAndDecodeNotification).not.toHaveBeenCalled();
  });

  it('treats anything unreadable as production, whose verifier refuses it', async () => {
    const { client, production } = clientWith();
    await client.transaction('not a jws');
    expect(production.verifyAndDecodeTransaction).toHaveBeenCalledWith('not a jws');
  });

  it('refuses the sandbox when APPLE_ALLOW_SANDBOX is off', async () => {
    const { client, sandbox } = clientWith({ APPLE_ALLOW_SANDBOX: '0' });
    await expect(client.transaction(jws({ environment: 'Sandbox' }))).rejects.toBeInstanceOf(
      VerificationException,
    );
    expect(sandbox.verifyAndDecodeTransaction).not.toHaveBeenCalled();
  });

  it('cannot ask Apple without an In-App Purchase key', () => {
    expect(clientWith().client.canAskApple).toBe(false);
    expect(
      clientWith({ APPLE_IAP_KEY_ID: 'K', APPLE_IAP_ISSUER_ID: 'I', APPLE_IAP_KEY: 'P' }).client
        .canAskApple,
    ).toBe(true);
  });
});

describe('plan ranking', () => {
  it('takes the highest plan, treating pro as Freelancer', () => {
    expect(bestPlan([])).toBe('free');
    expect(bestPlan([null, 'freelance', 'studio', undefined])).toBe('studio');
    expect(bestPlan(['business', 'studio'])).toBe('business');
    expect(planRank('pro')).toBe(planRank('freelance'));
    expect(planRank('nonsense')).toBe(0);
  });
});
