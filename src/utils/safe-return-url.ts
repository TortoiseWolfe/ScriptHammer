/**
 * The `returnUrl` a sign-in or sign-up page was given, if it is a path on this
 * site; otherwise null.
 *
 * `URLSearchParams.get` has already decoded the value once. Decoding it again
 * threw on a lone `%`, which crashed the page, and turned an encoded character
 * in the destination's own query (`?q=a%26b`) into a different address (#1311).
 */
export function safeReturnUrl(search: string, origin: string): string | null {
  const url = new URLSearchParams(search).get('returnUrl');
  if (!url || !url.startsWith('/') || url.startsWith('//')) return null;
  try {
    // The parser reads `/\host` and `/<tab>/host` as another origin.
    return new URL(url, origin).origin === origin ? url : null;
  } catch {
    return null;
  }
}
