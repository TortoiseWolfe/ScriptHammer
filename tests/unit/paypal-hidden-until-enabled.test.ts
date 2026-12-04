/**
 * #1193: a PayPal client id alone must not show the PayPal button.
 *
 * Production carried a sandbox-only client id, so featureFlags.paypalEnabled
 * (then `!!clientId`) was true and the checkout offered a method that could not
 * take a payment. The button now needs NEXT_PUBLIC_PAYPAL_ENABLED === 'true' as
 * well, set only when live credentials are on the server.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const KEYS = [
  'NEXT_PUBLIC_PAYPAL_CLIENT_ID',
  'NEXT_PUBLIC_PAYPAL_ENABLED',
  'NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY',
] as const;

async function loadConfig(env: Partial<Record<(typeof KEYS)[number], string>>) {
  vi.resetModules();
  for (const k of KEYS) delete process.env[k];
  for (const [k, v] of Object.entries(env)) process.env[k] = v;
  return import('@/config/payment');
}

describe('PayPal is hidden until it is switched on', () => {
  const saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const k of KEYS) saved[k] = process.env[k];
  });

  afterEach(() => {
    for (const k of KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    vi.resetModules();
  });

  it('is hidden when a client id is present and the switch is unset (production today)', async () => {
    const { featureFlags, getEnabledProviders } = await loadConfig({
      NEXT_PUBLIC_PAYPAL_CLIENT_ID: 'AaBbCcSandboxOnlyId',
      NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: 'pk_live_example',
    });
    expect(featureFlags.paypalEnabled).toBe(false);
    expect(getEnabledProviders()).toEqual(['stripe']);
  });

  it.each(['false', 'TRUE', '1', 'yes', ''])(
    'is hidden when the switch is %j, only the exact string "true" counts',
    async (value) => {
      const { featureFlags } = await loadConfig({
        NEXT_PUBLIC_PAYPAL_CLIENT_ID: 'AaBbCc',
        NEXT_PUBLIC_PAYPAL_ENABLED: value,
      });
      expect(featureFlags.paypalEnabled).toBe(false);
    }
  );

  it('is shown when the client id is present and the switch is "true"', async () => {
    const { featureFlags, getEnabledProviders } = await loadConfig({
      NEXT_PUBLIC_PAYPAL_CLIENT_ID: 'AaBbCc',
      NEXT_PUBLIC_PAYPAL_ENABLED: 'true',
      NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: 'pk_live_example',
    });
    expect(featureFlags.paypalEnabled).toBe(true);
    expect(getEnabledProviders()).toEqual(['stripe', 'paypal']);
  });

  it('is hidden when the switch is "true" but there is no client id', async () => {
    const { featureFlags } = await loadConfig({
      NEXT_PUBLIC_PAYPAL_ENABLED: 'true',
    });
    expect(featureFlags.paypalEnabled).toBe(false);
  });
});
