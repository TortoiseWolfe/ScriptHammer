/**
 * `getAuthenticatedUserId` decides who a payment Edge Function is acting for.
 * The functions use the service-role key, which skips row-level security, so a
 * wrong answer here is another person's payment (#1263).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  UnauthorizedError,
  getAuthenticatedUserId,
} from '../../supabase/functions/_shared/auth';

// The helper reads Deno's environment; this type-check knows no Deno.
declare global {
  var Deno: { env: { get(name: string): string | undefined } };
}

const { getUser, createClient } = vi.hoisted(() => {
  const getUser = vi.fn();
  return { getUser, createClient: vi.fn(() => ({ auth: { getUser } })) };
});

vi.mock('https://esm.sh/@supabase/supabase-js@2', () => ({ createClient }));

const withEnv = (env: Record<string, string>) =>
  vi.stubGlobal('Deno', { env: { get: (name: string) => env[name] } });

const request = (authorization?: string) =>
  new Request('https://fn.test', {
    headers: authorization ? { Authorization: authorization } : {},
  });

describe('getAuthenticatedUserId', () => {
  beforeEach(() => {
    withEnv({ SUPABASE_URL: 'https://db.test', SUPABASE_ANON_KEY: 'anon' });
    getUser.mockReset();
    createClient.mockClear();
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ['no header', undefined],
    ['another scheme', 'Basic abc'],
    ['a bare token', 'abc.def.ghi'],
    ['an empty token', 'Bearer    '],
  ])('refuses %s without asking the auth server', async (_, header) => {
    await expect(getAuthenticatedUserId(request(header))).rejects.toThrow(
      UnauthorizedError
    );
    expect(getUser).not.toHaveBeenCalled();
  });

  it('returns the user the auth server names for that token', async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'u-1' } }, error: null });

    await expect(
      getAuthenticatedUserId(request('Bearer the.jwt'))
    ).resolves.toBe('u-1');
    expect(getUser).toHaveBeenCalledWith('the.jwt');
    // The anon key: the service-role key is never used to vouch for a caller.
    expect(createClient).toHaveBeenCalledWith('https://db.test', 'anon', {
      global: { headers: { Authorization: 'Bearer the.jwt' } },
    });
  });

  it.each([
    ['an error', { data: { user: null }, error: { message: 'JWT expired' } }],
    ['no user', { data: { user: null }, error: null }],
    [
      'an error beside a user',
      { data: { user: { id: 'u-1' } }, error: { message: 'bad signature' } },
    ],
  ])('refuses a token the auth server answers with %s', async (_, answer) => {
    getUser.mockResolvedValue(answer);

    await expect(
      getAuthenticatedUserId(request('Bearer the.jwt'))
    ).rejects.toThrow(UnauthorizedError);
  });

  it('falls back to the browser variable names', async () => {
    withEnv({
      NEXT_PUBLIC_SUPABASE_URL: 'https://public.test',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'public-anon',
    });
    getUser.mockResolvedValue({ data: { user: { id: 'u-2' } }, error: null });

    await expect(
      getAuthenticatedUserId(request('Bearer the.jwt'))
    ).resolves.toBe('u-2');
    expect(createClient).toHaveBeenCalledWith(
      'https://public.test',
      'public-anon',
      expect.anything()
    );
  });

  it('fails loudly, and not as a refusal, when the function has no keys', async () => {
    withEnv({});

    const failure = await getAuthenticatedUserId(
      request('Bearer the.jwt')
    ).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect(failure).not.toBeInstanceOf(UnauthorizedError);
    expect(createClient).not.toHaveBeenCalled();
  });
});
