/**
 * Which PayPal this build talks to, in one place (#1193).
 *
 * The setting is `sandbox` or `live`. The browser build reads it as NEXT_PUBLIC_PAYPAL_ENV and
 * the Supabase Edge Functions read the same value as the secret PAYPAL_ENV (see
 * supabase/functions/_shared/paypal.ts). Two stores cannot be one variable, so three checks keep
 * them honest:
 *
 *  1. The tab shows only when the build names a mode at all (`parsePayPalEnv`).
 *  2. It shows only when that mode agrees with the Stripe key on the same page
 *     (`paypalModeAgrees`): a sandbox PayPal beside a live Stripe key was the production state
 *     that started this, and the reverse would move real money on a test store.
 *  3. Every order the server creates names its own mode, and the browser refuses one from the
 *     other mode (`assertServerMode`).
 *
 * The PayPal JS SDK v5 loads from the same host for both modes and lets the client id decide the
 * environment, so there is no second SDK host to switch. The mode check above is what stops a
 * sandbox client id from meeting live PayPal.
 *
 * Pure on purpose: no imports, so Vitest exercises it directly.
 */

export type PayPalEnv = 'sandbox' | 'live';

export function parsePayPalEnv(raw: string | undefined): PayPalEnv | null {
  const v = (raw ?? '').trim();
  return v === 'sandbox' || v === 'live' ? v : null;
}

/** A Stripe publishable key says which mode the store is in: `pk_test_…` or `pk_live_…`. */
export function stripeKeyMode(publishableKey: string): 'test' | 'live' | null {
  if (publishableKey.startsWith('pk_test_')) return 'test';
  if (publishableKey.startsWith('pk_live_')) return 'live';
  return null;
}

/** `sandbox` pairs with a test store and `live` with a live one. No Stripe key means no clash. */
export function paypalModeAgrees(
  env: PayPalEnv,
  stripePublishableKey: string
): boolean {
  const store = stripeKeyMode(stripePublishableKey);
  if (store === null) return true;
  return (env === 'live') === (store === 'live');
}

/** Throw when the server answered in a different mode than this build was made for. */
export function assertServerMode(
  serverEnv: unknown,
  buildEnv: PayPalEnv | null
): void {
  if (buildEnv === null) {
    throw new Error('PayPal mode is not configured for this build');
  }
  if (serverEnv !== buildEnv) {
    throw new Error(
      `PayPal mode mismatch: this site is built for ${buildEnv} but the server answered ` +
        `${typeof serverEnv === 'string' ? serverEnv : 'with no mode'}. No payment was started.`
    );
  }
}
