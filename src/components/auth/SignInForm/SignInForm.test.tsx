import type React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AuthApiError } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase/client';
import { REQUEST_RATE_MESSAGE } from '@/lib/auth/auth-rate-limit';
import { getPendingConfirmationEmail } from '@/lib/auth/pending-confirmation';
import SignInForm from './SignInForm';

// (#353) Default UNCONFIGURED so the pre-existing cases exercise the path every
// fork and local dev environment takes.
const mockConfig = vi.hoisted(() => ({
  captchaConfig: { provider: 'turnstile', siteKey: undefined, enabled: false },
}));
vi.mock('@/config/captcha.config', () => mockConfig);

vi.mock('@marsidev/react-turnstile', () => ({
  Turnstile: ({ onSuccess }: { onSuccess: (t: string) => void }) => (
    <button data-testid="turnstile-stub" onClick={() => onSuccess('tok-abc')}>
      solve
    </button>
  ),
}));

// The setup file's useAuth returns a fresh spy per render, so no test can make sign-in fail.
// Same shape as that mock, with the one method these cases drive held where they can reach it.
const auth = vi.hoisted(() => ({
  signIn: vi.fn(async (..._args: unknown[]) => ({ error: null as unknown })),
}));
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: {
      id: '123',
      email: 'test@example.com',
      user_metadata: { username: 'testuser' },
      email_confirmed_at: null,
    },
    session: { access_token: 'mock-token' },
    isLoading: false,
    isAuthenticated: true,
    signUp: vi.fn(async () => ({ error: null })),
    signOut: vi.fn(async () => ({ error: null })),
    refreshSession: vi.fn(async () => {}),
    signIn: auth.signIn,
  }),
  AuthProvider: ({ children }: { children: React.ReactNode }) => children,
}));

// The key work after a password is accepted, held where a case can keep it unfinished.
const keys = vi.hoisted(() => ({ hasKeys: vi.fn(async () => true) }));
vi.mock('@/services/messaging/key-service', () => ({
  keyManagementService: {
    hasKeys: keys.hasKeys,
    needsMigration: vi.fn(async () => false),
    deriveKeys: vi.fn(async () => ({})),
    initializeKeys: vi.fn(async () => ({})),
  },
}));

const rpcNames = () =>
  vi.mocked(supabase.rpc).mock.calls.map(([name]) => name as string);

const submitWrongPassword = async () => {
  fireEvent.change(screen.getByLabelText(/email/i), {
    target: { value: 'someone@example.com' },
  });
  fireEvent.change(screen.getByLabelText(/password/i), {
    target: { value: 'not-their-password' },
  });
  fireEvent.click(screen.getByRole('button', { name: /sign in/i }));
  return screen.findByRole('alert');
};

const configure = (siteKey?: string) => {
  mockConfig.captchaConfig.siteKey = siteKey as never;
  mockConfig.captchaConfig.enabled = Boolean(siteKey);
};

describe('SignInForm', () => {
  beforeEach(() => configure(undefined));
  it('renders without crashing', () => {
    render(<SignInForm />);
    expect(screen.getByLabelText(/email/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/password/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/remember me/i)).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /sign in/i })
    ).toBeInTheDocument();
  });

  it('renders Remember Me checkbox unchecked by default', () => {
    render(<SignInForm />);
    const checkbox = screen.getByLabelText(/remember me/i);
    expect(checkbox).not.toBeChecked();
  });

  it('applies custom className when provided', () => {
    const customClass = 'custom-class';
    const { container } = render(<SignInForm className={customClass} />);
    const form = container.querySelector('form');
    expect(form).toHaveClass(customClass);
  });

  // Supabase's SECURITY_CAPTCHA_ENABLED is GLOBAL to auth — it gates sign-IN,
  // not just sign-up. Wiring only the sign-up form locked every existing user
  // out of production. These cases exist so that cannot recur silently.
  describe('CAPTCHA gating (#353)', () => {
    it('renders no challenge when CAPTCHA is unconfigured', () => {
      render(<SignInForm />);
      expect(screen.queryByTestId('captcha-widget')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /sign in/i })).toBeEnabled();
    });

    it('renders the challenge when configured', () => {
      configure('0x-site-key');
      render(<SignInForm />);
      expect(screen.getByTestId('captcha-widget')).toBeInTheDocument();
    });

    it('refuses to submit until the challenge is solved', async () => {
      configure('0x-site-key');
      render(<SignInForm />);
      fireEvent.change(screen.getByLabelText(/email/i), {
        target: { value: 'someone@example.com' },
      });
      fireEvent.change(screen.getByLabelText(/password/i), {
        target: { value: 'CorrectHorse1!' },
      });

      fireEvent.click(screen.getByRole('button', { name: /sign in/i }));

      expect(
        await screen.findByText(/complete the verification challenge/i)
      ).toBeInTheDocument();
    });
  });

  // #1245 stage A2. The form used to ask an email-keyed limiter before calling Auth, and tell
  // it about every failure — which is how five anonymous calls could lock anyone out. The
  // only limit a person can meet now is Supabase Auth's, and it must read as one.
  describe("rate limits are Supabase Auth's, and only reported here (#1245)", () => {
    beforeEach(() => {
      auth.signIn.mockReset();
      auth.signIn.mockResolvedValue({ error: null });
      vi.mocked(supabase.rpc).mockClear();
    });

    it('reports a GoTrue 429 as a rate limit, not as its raw message', async () => {
      auth.signIn.mockResolvedValueOnce({
        error: new AuthApiError(
          'Request rate limit reached',
          429,
          'over_request_rate_limit'
        ),
      });
      render(<SignInForm />);
      expect(await submitWrongPassword()).toHaveTextContent(
        REQUEST_RATE_MESSAGE
      );
    });

    it('CONTROL: a wrong password shows exactly what Auth said, with no lockout countdown', async () => {
      auth.signIn.mockResolvedValueOnce({
        error: new AuthApiError(
          'Invalid login credentials',
          400,
          'invalid_credentials'
        ),
      });
      render(<SignInForm />);
      expect(await submitWrongPassword()).toHaveTextContent(
        /^Invalid login credentials$/
      );
    });

    it('a failed sign-in neither consults nor feeds the email-keyed limiter', async () => {
      auth.signIn.mockResolvedValueOnce({
        error: new AuthApiError(
          'Invalid login credentials',
          400,
          'invalid_credentials'
        ),
      });
      render(<SignInForm />);
      await submitWrongPassword();
      // The failure is still audited through rpc — which is what proves this spy sees the
      // form's calls at all, rather than passing because it sees none.
      await vi.waitFor(() => expect(rpcNames()).toContain('log_auth_event'));
      expect(rpcNames()).not.toContain('check_rate_limit');
      expect(rpcNames()).not.toContain('record_failed_attempt');
    });
  });

  // #1284. The database records a successful sign-in itself, from auth.users.last_sign_in_at,
  // and log_auth_event refuses one from a browser, so a call from here could only be refused.
  describe('a successful sign-in is recorded by the database, not this form (#1284)', () => {
    beforeEach(() => {
      auth.signIn.mockReset();
      auth.signIn.mockResolvedValue({ error: null });
      vi.mocked(supabase.rpc).mockClear();
      // The old success path read its user id from here; given a user, it logged a row.
      vi.mocked(supabase.auth.getUser).mockResolvedValueOnce({
        data: { user: { id: 'user-1' } },
        error: null,
      } as Awaited<ReturnType<typeof supabase.auth.getUser>>);
    });

    it('sends no audit event', async () => {
      render(<SignInForm />);
      fireEvent.change(screen.getByLabelText(/email/i), {
        target: { value: 'someone@example.com' },
      });
      fireEvent.change(screen.getByLabelText(/password/i), {
        target: { value: 'CorrectHorse1!' },
      });
      fireEvent.click(screen.getByRole('button', { name: /sign in/i }));
      await vi.waitFor(() => expect(auth.signIn).toHaveBeenCalledTimes(1));
      // Let the success branch run to its end before asserting what it did not do.
      await new Promise((r) => setTimeout(r, 50));
      expect(rpcNames()).not.toContain('log_auth_event');
    });
  });

  // #1616. The button used to come back as soon as the password was accepted, with the
  // keys still being set up, and a second press ran the whole thing again beside the first.
  describe('the form stays busy until sign-in is finished (#1616)', () => {
    const fill = () => {
      fireEvent.change(screen.getByLabelText(/email/i), {
        target: { value: 'someone@example.com' },
      });
      fireEvent.change(screen.getByLabelText(/password/i), {
        target: { value: 'CorrectHorse1!' },
      });
    };

    beforeEach(() => {
      auth.signIn.mockReset();
      auth.signIn.mockResolvedValue({ error: null });
    });

    it('holds the button while the keys are set up, then lets go', async () => {
      let finish: (value: boolean) => void = () => {};
      keys.hasKeys.mockReturnValueOnce(
        new Promise<boolean>((resolve) => {
          finish = resolve;
        })
      );
      const onSuccess = vi.fn();
      render(<SignInForm onSuccess={onSuccess} />);
      fill();
      fireEvent.click(screen.getByRole('button', { name: /sign in/i }));
      await vi.waitFor(() => expect(keys.hasKeys).toHaveBeenCalled());

      const busy = screen.getByRole('button', { name: /signing in/i });
      expect(busy).toBeDisabled();
      expect(onSuccess).not.toHaveBeenCalled();

      finish(true);

      await vi.waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
      expect(
        await screen.findByRole('button', { name: /sign in/i })
      ).toBeEnabled();
    });

    it('lets go at once when sign-in is refused', async () => {
      auth.signIn.mockResolvedValueOnce({
        error: new AuthApiError(
          'Invalid login credentials',
          400,
          'invalid_credentials'
        ),
      });
      render(<SignInForm />);
      await submitWrongPassword();

      expect(screen.getByRole('button', { name: /sign in/i })).toBeEnabled();
    });
  });

  // #1352. Production refuses an unconfirmed sign-in, so /verify-email never learns the
  // address from a session. This form is one of the two places that knows it.
  describe('"Email not confirmed" hands the address to /verify-email (#1352)', () => {
    beforeEach(() => {
      window.sessionStorage.clear();
      auth.signIn.mockResolvedValueOnce({
        error: new AuthApiError(
          'Email not confirmed',
          400,
          'email_not_confirmed'
        ),
      });
    });

    it('stores the address in sessionStorage, not in the URL', async () => {
      render(<SignInForm />);
      fireEvent.change(screen.getByLabelText(/email/i), {
        target: { value: 'someone@example.com' },
      });
      fireEvent.change(screen.getByLabelText(/password/i), {
        target: { value: 'CorrectHorse1!' },
      });
      fireEvent.click(screen.getByRole('button', { name: /sign in/i }));

      await vi.waitFor(() =>
        expect(getPendingConfirmationEmail()).toBe('someone@example.com')
      );
      expect(window.location.search).toBe('');
    });

    it('stores nothing for any other sign-in failure', async () => {
      auth.signIn.mockReset();
      auth.signIn.mockResolvedValueOnce({
        error: new AuthApiError(
          'Invalid login credentials',
          400,
          'invalid_credentials'
        ),
      });
      render(<SignInForm />);
      await submitWrongPassword();

      expect(getPendingConfirmationEmail()).toBeNull();
    });
  });
});
