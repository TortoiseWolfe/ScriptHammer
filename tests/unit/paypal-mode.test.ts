/**
 * One setting says which PayPal, and test keys never meet live (#1193).
 *
 * Production shipped a sandbox PayPal client id on a live store: the tab rendered, and every
 * server call went to the sandbox API. Nothing compared the two halves. These cases pin the
 * three guards: the server derives its API base from PAYPAL_ENV alone, the tab needs a named
 * mode that agrees with the Stripe key, and the browser refuses an order made in the other mode.
 */
import { describe, it, expect } from 'vitest';
import {
  paypalApiBase,
  paypalEnv,
  PAYPAL_API_BASES,
} from '../../supabase/functions/_shared/paypal';
import {
  assertServerMode,
  parsePayPalEnv,
  paypalModeAgrees,
  stripeKeyMode,
} from '../../src/lib/payments/paypal-mode';
import {
  checkBuildAgainstStore,
  checkFunctionSecrets,
} from '../../scripts/ci/check-paypal-mode.mjs';
import { createHash } from 'node:crypto';

const env = (o: Record<string, string>) => (n: string) => o[n];
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

describe('server: PAYPAL_ENV is the only setting', () => {
  it('maps each mode to its own API host', () => {
    expect(paypalApiBase(env({ PAYPAL_ENV: 'live' }))).toBe(
      'https://api-m.paypal.com'
    );
    expect(paypalApiBase(env({ PAYPAL_ENV: 'sandbox' }))).toBe(
      'https://api-m.sandbox.paypal.com'
    );
  });

  it('defaults to sandbox, the direction that cannot move real money', () => {
    expect(paypalEnv(env({}))).toBe('sandbox');
    expect(paypalApiBase(env({ PAYPAL_ENV: '  ' }))).toBe(
      PAYPAL_API_BASES.sandbox
    );
  });

  it('refuses a value it does not know instead of guessing', () => {
    expect(() => paypalEnv(env({ PAYPAL_ENV: 'production' }))).toThrow(
      /sandbox' or 'live/
    );
  });

  it('refuses a leftover PAYPAL_API_BASE that disagrees with PAYPAL_ENV', () => {
    expect(() =>
      paypalApiBase(
        env({
          PAYPAL_ENV: 'sandbox',
          PAYPAL_API_BASE: 'https://api-m.paypal.com',
        })
      )
    ).toThrow(/disagrees/);
  });

  it('accepts a leftover PAYPAL_API_BASE that agrees, with or without a trailing slash', () => {
    expect(
      paypalApiBase(
        env({
          PAYPAL_ENV: 'live',
          PAYPAL_API_BASE: 'https://api-m.paypal.com/',
        })
      )
    ).toBe('https://api-m.paypal.com');
  });
});

describe('browser: the tab needs a named mode that agrees with Stripe', () => {
  it('parses only sandbox and live', () => {
    expect(parsePayPalEnv('live')).toBe('live');
    expect(parsePayPalEnv(' sandbox ')).toBe('sandbox');
    expect(parsePayPalEnv(undefined)).toBeNull();
    expect(parsePayPalEnv('')).toBeNull();
    expect(parsePayPalEnv('prod')).toBeNull();
  });

  it('reads the store mode from the Stripe publishable key', () => {
    expect(stripeKeyMode('pk_test_abc')).toBe('test');
    expect(stripeKeyMode('pk_live_abc')).toBe('live');
    expect(stripeKeyMode('')).toBeNull();
  });

  it('pairs sandbox with a test store and live with a live one, never across', () => {
    expect(paypalModeAgrees('sandbox', 'pk_test_x')).toBe(true);
    expect(paypalModeAgrees('live', 'pk_live_x')).toBe(true);
    expect(paypalModeAgrees('sandbox', 'pk_live_x')).toBe(false);
    expect(paypalModeAgrees('live', 'pk_test_x')).toBe(false);
  });

  it('does not block PayPal when there is no Stripe key to compare with', () => {
    expect(paypalModeAgrees('live', '')).toBe(true);
    expect(paypalModeAgrees('sandbox', '')).toBe(true);
  });
});

describe('browser: refuses an order made in the other mode', () => {
  it('passes when the server names the build mode', () => {
    expect(() => assertServerMode('live', 'live')).not.toThrow();
  });
  it('throws when the server is in the other mode', () => {
    expect(() => assertServerMode('sandbox', 'live')).toThrow(
      /built for live but the server answered sandbox/
    );
  });
  it('throws when the server names no mode at all (an old function)', () => {
    expect(() => assertServerMode(undefined, 'live')).toThrow(/no mode/);
  });
  it('throws when the build has no mode', () => {
    expect(() => assertServerMode('live', null)).toThrow(/not configured/);
  });
});

describe('deploy guard: build setting vs declared store mode', () => {
  it('lets a blank setting through, PayPal stays hidden', () => {
    expect(checkBuildAgainstStore('', 'live').ok).toBe(true);
  });
  it('passes matching pairs', () => {
    expect(checkBuildAgainstStore('live', 'live').ok).toBe(true);
    expect(checkBuildAgainstStore('sandbox', 'test').ok).toBe(true);
    expect(checkBuildAgainstStore('sandbox', '').ok).toBe(true); // store defaults to test
  });
  it('fails a test PayPal on a live store and the reverse', () => {
    expect(checkBuildAgainstStore('sandbox', 'live').ok).toBe(false);
    expect(checkBuildAgainstStore('live', 'test').ok).toBe(false);
  });
  it('fails a value that is neither mode', () => {
    expect(checkBuildAgainstStore('prod', 'live').ok).toBe(false);
    expect(checkBuildAgainstStore('live', 'staging').ok).toBe(false);
  });
});

describe('Supabase guard: function secrets vs the site build', () => {
  const row = (name: string, value: string) => ({ name, value: sha(value) });

  it('passes when both halves name the same mode', () => {
    const r = checkFunctionSecrets([row('PAYPAL_ENV', 'live')], 'live');
    expect(r.ok).toBe(true);
    expect(r.names).toEqual(['PAYPAL_ENV']);
  });
  it('fails when the site is built for a mode and the secret is missing', () => {
    expect(
      checkFunctionSecrets([row('STRIPE_SECRET_KEY', 'x')], 'live').ok
    ).toBe(false);
  });
  it('fails when the secret holds the other mode, and says which', () => {
    const r = checkFunctionSecrets([row('PAYPAL_ENV', 'sandbox')], 'live');
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/it is 'sandbox'/);
  });
  it('fails on a leftover PAYPAL_API_BASE that disagrees', () => {
    const r = checkFunctionSecrets(
      [
        row('PAYPAL_ENV', 'live'),
        row('PAYPAL_API_BASE', 'https://api-m.sandbox.paypal.com'),
      ],
      'live'
    );
    expect(r.ok).toBe(false);
  });
  it('has nothing to compare while PayPal is hidden, and lists only PayPal names', () => {
    const r = checkFunctionSecrets(
      [row('PAYPAL_CLIENT_ID', 'a'), row('RESEND_API_KEY', 'b')],
      ''
    );
    expect(r.ok).toBe(true);
    expect(r.names).toEqual(['PAYPAL_CLIENT_ID']);
  });
});
