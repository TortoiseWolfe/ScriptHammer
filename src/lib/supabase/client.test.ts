import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@/lib/supabase/client');

// The real client over a stubbed fetch, so these are the errors supabase-js
// actually produces rather than ones a mock invents.
async function checkWith(fetchImpl: typeof fetch): Promise<boolean> {
  vi.stubGlobal('fetch', vi.fn(fetchImpl));
  const { isSupabaseOnline } = await import('@/lib/supabase/client');
  return isSupabaseOnline();
}

const answer = (status: number, body: unknown) => async () =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

describe('isSupabaseOnline', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:54321');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'test-anon-key');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('is false when the request never reaches the server', async () => {
    const online = await checkWith(async () => {
      throw new TypeError('Failed to fetch');
    });
    expect(online).toBe(false);
  });

  it.each([502, 503, 504])(
    'is false when a gateway answers %i',
    async (status) => {
      const online = await checkWith(async () =>
        answer(status, { message: 'upstream unavailable' })()
      );
      expect(online).toBe(false);
    }
  );

  it('is true when the query succeeds', async () => {
    expect(await checkWith(answer(200, []))).toBe(true);
  });

  it('is true when the server answers with a permission error', async () => {
    const online = await checkWith(
      answer(403, { code: '42501', message: 'permission denied' })
    );
    expect(online).toBe(true);
  });
});
