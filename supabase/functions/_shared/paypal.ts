/**
 * PayPal OAuth2 client-credentials token, shared by every PayPal Edge Function (#1260).
 *
 * Five functions each carried their own copy, and they had drifted:
 * create-paypal-subscription's defaulted a missing client id or secret to '' (with a
 * NEXT_PUBLIC_ fallback for the id), so it sent `Basic base64(":")` to PayPal instead
 * of refusing, and no copy checked that a 200 actually carried a token. This one fails
 * closed on both. A fix to how a client secret becomes a bearer token now lands once.
 *
 * NOTHING IMPORTED AND NO `Deno` GLOBAL, so Vitest can exercise it from tests/unit.
 * Callers pass the API base they already use for their own PayPal calls and an env
 * reader, `(name) => Deno.env.get(name)`.
 */

export type EnvReader = (name: string) => string | undefined;

/**
 * ONE SETTING DECIDES WHICH PAYPAL (#1193). `PAYPAL_ENV` is `sandbox` or `live`.
 *
 * Before this, the server read `PAYPAL_API_BASE` and fell back to the sandbox host, while the
 * browser had no mode at all: a sandbox client id on a live store looked configured and nothing
 * compared the two halves. Now the API base is derived from the one name, the functions report it
 * back (`env` in the order response), and the browser refuses an answer from the other mode.
 *
 * Unset means `sandbox`: the direction where a mistake cannot move real money (live credentials
 * sent to the sandbox host get a 401). Any other value throws instead of guessing.
 * `PAYPAL_API_BASE` is retired; if it is still set and disagrees, that throws too.
 */
export type PayPalEnv = 'sandbox' | 'live';

export const PAYPAL_API_BASES: Record<PayPalEnv, string> = {
  sandbox: 'https://api-m.sandbox.paypal.com',
  live: 'https://api-m.paypal.com',
};

export function paypalEnv(readEnv: EnvReader): PayPalEnv {
  const raw = (readEnv('PAYPAL_ENV') ?? '').trim();
  if (raw === '') return 'sandbox';
  if (raw === 'sandbox' || raw === 'live') return raw;
  throw new Error(`PAYPAL_ENV must be 'sandbox' or 'live', got '${raw}'`);
}

export function paypalApiBase(readEnv: EnvReader): string {
  const env = paypalEnv(readEnv);
  const base = PAYPAL_API_BASES[env];
  const legacy = (readEnv('PAYPAL_API_BASE') ?? '').trim().replace(/\/+$/, '');
  if (legacy !== '' && legacy !== base) {
    throw new Error(
      `PAYPAL_API_BASE (${legacy}) disagrees with PAYPAL_ENV=${env} (${base}). ` +
        'Delete PAYPAL_API_BASE; PAYPAL_ENV is the only setting.'
    );
  }
  return base;
}

export async function getPayPalAccessToken(
  apiBase: string,
  readEnv: EnvReader,
  fetchImpl: typeof fetch = fetch
): Promise<string> {
  const clientId = readEnv('PAYPAL_CLIENT_ID');
  const clientSecret = readEnv('PAYPAL_CLIENT_SECRET');
  if (!clientId || !clientSecret) {
    throw new Error(
      'PAYPAL_CLIENT_ID / PAYPAL_CLIENT_SECRET missing in function env'
    );
  }

  const res = await fetchImpl(`${apiBase}/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + btoa(`${clientId}:${clientSecret}`),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  });

  if (!res.ok) {
    const detail = await res.text();
    throw new Error(`PayPal token request failed (${res.status}): ${detail}`);
  }

  const json = (await res.json()) as { access_token?: unknown };
  if (typeof json.access_token !== 'string' || json.access_token === '') {
    throw new Error('PayPal token response carried no access_token');
  }
  return json.access_token;
}

/**
 * What a capture response says about the MONEY, not about the order (#1349).
 *
 * `POST /v2/checkout/orders/{id}/capture` answers with an ORDER whose own `status` reads
 * COMPLETED once the buyer's approval has been captured, including when PayPal is still HOLDING
 * the funds (an eCheck, a review). The hold is on the capture:
 * `purchase_units[].payments.captures[].status` is PENDING, with `status_details.reason`.
 * Reading the order's status alone therefore records a held capture as paid, and a later
 * PAYMENT.CAPTURE.DENIED finds no pending row to settle.
 *
 * So: when the response carries captures, they decide. Every capture COMPLETED is COMPLETED; any
 * PENDING capture is PENDING; otherwise the first capture that is neither (DECLINED, FAILED,
 * REFUNDED, ...) is reported as it is. A response with no captures falls back to the order's
 * status, which is what the code read before.
 */
export function effectiveCaptureStatus(capture: unknown): string {
  const body = (capture ?? {}) as {
    status?: unknown;
    purchase_units?: unknown;
  };
  const orderStatus = typeof body.status === 'string' ? body.status : '';
  const units = Array.isArray(body.purchase_units) ? body.purchase_units : [];
  const statuses: string[] = [];
  for (const unit of units) {
    const captures = (unit as { payments?: { captures?: unknown } } | null)
      ?.payments?.captures;
    if (!Array.isArray(captures)) continue;
    for (const c of captures) {
      const s = (c as { status?: unknown } | null)?.status;
      if (typeof s === 'string' && s !== '') statuses.push(s);
    }
  }
  if (statuses.length === 0) return orderStatus;
  if (statuses.every((s) => s === 'COMPLETED')) return 'COMPLETED';
  if (statuses.includes('PENDING')) return 'PENDING';
  return statuses.find((s) => s !== 'COMPLETED') ?? orderStatus;
}
