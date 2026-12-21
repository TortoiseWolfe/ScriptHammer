#!/usr/bin/env node
/**
 * PayPal mode guard (#1193): test PayPal keys must never meet a live store, or the reverse.
 *
 * Two questions, two ways to run it:
 *
 *   node scripts/ci/check-paypal-mode.mjs
 *     BUILD vs STORE. Reads PAYPAL_ENV (the NEXT_PUBLIC_PAYPAL_ENV repository variable) and
 *     STORE_MODE (PAYMENT_MODE_EXPECTED: test | live). Blank PAYPAL_ENV is fine, the tab stays
 *     hidden. 'sandbox' needs a test store and 'live' a live one. deploy.yml runs this before
 *     the build.
 *
 *   node scripts/ci/check-paypal-mode.mjs --functions
 *     BUILD vs SUPABASE. Reads the Supabase function secrets from the Management API and checks
 *     the PAYPAL_ENV secret against the build setting. It prints secret NAMES and a verdict,
 *     never a value: the API returns a SHA-256 digest of each value, and this compares digests.
 *     paypal-mode.yml runs it.
 *
 * Exit 0 = consistent, 1 = a mismatch, 2 = could not check (missing input).
 */
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const MODES = ['sandbox', 'live'];

/** @returns {{ok: boolean, message: string}} */
export function checkBuildAgainstStore(paypalEnv, storeMode) {
  const env = (paypalEnv ?? '').trim();
  const store = (storeMode ?? '').trim() || 'test';
  if (store !== 'test' && store !== 'live') {
    return {
      ok: false,
      message: `PAYMENT_MODE_EXPECTED must be 'test' or 'live', got '${store}'`,
    };
  }
  if (env === '') {
    return {
      ok: true,
      message:
        'NEXT_PUBLIC_PAYPAL_ENV is not set: the PayPal tab stays hidden in this build.',
    };
  }
  if (!MODES.includes(env)) {
    return {
      ok: false,
      message: `NEXT_PUBLIC_PAYPAL_ENV must be 'sandbox' or 'live', got '${env}'`,
    };
  }
  const want = store === 'live' ? 'live' : 'sandbox';
  if (env !== want) {
    return {
      ok: false,
      message:
        `NEXT_PUBLIC_PAYPAL_ENV is '${env}' but the store is declared '${store}' ` +
        `(PAYMENT_MODE_EXPECTED), which needs PayPal '${want}'. Test and live PayPal must not mix.`,
    };
  }
  return { ok: true, message: `PayPal '${env}' matches the ${store} store.` };
}

const sha256 = (s) => createHash('sha256').update(s).digest('hex');

/**
 * @param {Array<{name: string, value?: string}>} secrets  Management API rows
 * @param {string} buildEnv  the NEXT_PUBLIC_PAYPAL_ENV the site was built with
 * @returns {{ok: boolean, names: string[], message: string}}
 */
export function checkFunctionSecrets(secrets, buildEnv) {
  const names = secrets.map((s) => s.name).sort();
  const paypalNames = names.filter((n) => n.startsWith('PAYPAL_'));
  const env = (buildEnv ?? '').trim();
  if (env === '') {
    return {
      ok: true,
      names: paypalNames,
      message:
        'Build setting NEXT_PUBLIC_PAYPAL_ENV is not set, PayPal is hidden; nothing to compare.',
    };
  }
  const row = secrets.find((s) => s.name === 'PAYPAL_ENV');
  if (!row) {
    return {
      ok: false,
      names: paypalNames,
      message:
        `The site is built for PayPal '${env}' but the Supabase function secret PAYPAL_ENV is not ` +
        "set, so the functions would use 'sandbox'.",
    };
  }
  const legacy = secrets.find((s) => s.name === 'PAYPAL_API_BASE');
  if (legacy) {
    const wantBase =
      env === 'live'
        ? 'https://api-m.paypal.com'
        : 'https://api-m.sandbox.paypal.com';
    if (legacy.value !== sha256(wantBase)) {
      return {
        ok: false,
        names: paypalNames,
        message:
          `PAYPAL_API_BASE is set and does not match PAYPAL_ENV=${env}. Delete PAYPAL_API_BASE, ` +
          'the functions refuse to start while the two disagree.',
      };
    }
  }
  if (row.value !== sha256(env)) {
    const other = MODES.find((m) => m !== env);
    const sayOther = row.value === sha256(other) ? ` (it is '${other}')` : '';
    return {
      ok: false,
      names: paypalNames,
      message: `PAYPAL_ENV in Supabase differs from the site's '${env}'${sayOther}.`,
    };
  }
  return {
    ok: true,
    names: paypalNames,
    message: `PAYPAL_ENV in Supabase and the site build agree on '${env}'.`,
  };
}

async function main() {
  if (process.argv.includes('--functions')) {
    const token = process.env.SUPABASE_ACCESS_TOKEN;
    const ref = process.env.SUPABASE_PROJECT_REF;
    if (!token || !ref) {
      console.log(
        '::warning::SUPABASE_ACCESS_TOKEN or SUPABASE_PROJECT_REF is not available (a fork, or a fork PR): cannot read function secret names.'
      );
      process.exit(2);
    }
    const res = await fetch(
      `https://api.supabase.com/v1/projects/${encodeURIComponent(ref)}/secrets`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!res.ok) {
      console.log(`::error::Supabase secrets list answered HTTP ${res.status}`);
      process.exit(2);
    }
    const secrets = await res.json();
    if (!Array.isArray(secrets)) {
      console.log('::error::Supabase secrets list was not a list');
      process.exit(2);
    }
    const r = checkFunctionSecrets(secrets, process.env.PAYPAL_BUILD_ENV);
    console.log(
      `function secret names, all : ${secrets
        .map((s) => s.name)
        .sort()
        .join(' ')}`
    );
    console.log(
      `function secret names, PayPal: ${r.names.join(' ') || '(none)'}`
    );
    console.log(r.message);
    if (!r.ok) console.log(`::error::${r.message}`);
    process.exit(r.ok ? 0 : 1);
  }
  const r = checkBuildAgainstStore(
    process.env.PAYPAL_ENV,
    process.env.STORE_MODE
  );
  console.log(r.message);
  if (!r.ok) console.log(`::error::${r.message}`);
  process.exit(r.ok ? 0 : 1);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main();
}
