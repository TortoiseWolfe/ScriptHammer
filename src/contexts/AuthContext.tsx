'use client';

/**
 * Auth Context
 * Global authentication state management with React Context
 */

import React, {
  createContext,
  useContext,
  useEffect,
  useState,
  useRef,
  useCallback,
  useMemo,
} from 'react';
import { User, Session } from '@supabase/supabase-js';
import { supabase, isSupabaseConfigured } from '@/lib/supabase/client';
import { getInternalUrl, getRedirectUrl } from '@/config/project.config';
import { isAuthLandingPath } from '@/lib/auth/url-session';
import { useIdleTimeout } from '@/hooks/useIdleTimeout';
import { retryWithBackoff } from '@/lib/auth/retry-utils';
import { createLogger } from '@/lib/logger';
import IdleTimeoutModal from '@/components/molecular/IdleTimeoutModal';

const logger = createLogger('contexts:auth');

/**
 * Auth error types for user feedback
 */
export interface AuthError {
  code: 'TIMEOUT' | 'NETWORK' | 'AUTH_FAILED' | 'UNKNOWN';
  message: string;
  retryable: boolean;
}

/**
 * Auth error messages for consistent user feedback
 */
export const AUTH_ERROR_MESSAGES: Record<AuthError['code'], string> = {
  TIMEOUT: 'Authentication taking longer than expected',
  NETWORK: 'Unable to connect. Check your internet connection.',
  AUTH_FAILED: 'Sign in failed. Please try again.',
  UNKNOWN: 'Something went wrong. Please try again.',
};

export interface AuthState {
  user: User | null;
  session: Session | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  error: AuthError | null;
  retryCount: number;
}

export interface AuthContextType extends AuthState {
  /**
   * Create an account. `captchaToken` (#353) is required once Supabase Auth has
   * `SECURITY_CAPTCHA_ENABLED` on; it is optional here so the client can ship
   * before that flag is flipped, and so forks with no CAPTCHA configured are
   * unaffected.
   */
  signUp: (
    email: string,
    password: string,
    captchaToken?: string
  ) => Promise<{ error: Error | null }>;
  /**
   * Sign in. `captchaToken` (#353) is required once Supabase Auth has
   * `SECURITY_CAPTCHA_ENABLED` on — that flag is GLOBAL to auth, gating
   * sign-in and password recovery as well as sign-up. Optional here so the
   * client works both before the flag is flipped and in forks with no CAPTCHA.
   */
  signIn: (
    email: string,
    password: string,
    captchaToken?: string
  ) => Promise<{ error: Error | null }>;
  /** Signs out, then hard-navigates to `redirectTo` (default: home). */
  signOut: (redirectTo?: string) => Promise<void>;
  refreshSession: () => Promise<void>;
  retry: () => Promise<void>;
  clearError: () => void;
}

export const AuthContext = createContext<AuthContextType | undefined>(
  undefined
);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<AuthError | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const [showIdleModal, setShowIdleModal] = useState(false);
  const isLocalSignOut = useRef(false);

  // Mirror current `user` into a ref so the idle-timeout callbacks below can
  // read its latest value without depending on it. Inline arrow callbacks
  // get fresh closures each render but useIdleTimeout holds the very first
  // pair in its effect deps — without this ref the callbacks would read the
  // user value from the render that registered them, meaning a user who
  // signs in after mount never gets auto-signed-out by the idle timer.
  const userRef = useRef<User | null>(null);
  useEffect(() => {
    userRef.current = user;
  }, [user]);

  // Stable callbacks for useIdleTimeout — without useCallback, every render
  // would feed new identities into the hook and force its effect to tear
  // down + re-register all window listeners (mousedown/keydown/touchstart/
  // scroll), accumulating thousands of duplicates over a 24h session.
  const handleIdleWarning = useCallback(() => {
    if (userRef.current) setShowIdleModal(true);
  }, []);

  // Forward declaration via ref — signOut is defined below but the warning
  // callback above only fires after first render, by which time signOutRef
  // has been populated.
  const signOutRef = useRef<() => Promise<void>>(async () => {});
  const handleIdleTimeout = useCallback(() => {
    setShowIdleModal(false);
    if (userRef.current) signOutRef.current();
  }, []);

  // Also closes when the session ends elsewhere, such as in another tab.
  const isIdleWarningOpen = showIdleModal && !!user;

  // Session idle timeout (24 hours = 1440 minutes)
  const { timeRemaining, resetTimer } = useIdleTimeout({
    timeoutMinutes: 1440,
    warningMinutes: 1,
    onWarning: handleIdleWarning,
    onTimeout: handleIdleTimeout,
    // Otherwise a key press restarts the clock behind the open warning (#1621).
    ignoreActivity: isIdleWarningOpen,
  });

  useEffect(() => {
    // NOTHING TO RETRY WHEN SUPABASE WAS NEVER CONFIGURED.
    //
    // `createDisabledClient()` is a deterministic mock: its getSession() resolves
    // instantly to `{ error: 'Supabase not configured' }`, every time, forever. Sending
    // that through retryWithBackoff meant a fresh fork spent ~7 seconds (1s + 2s + 4s)
    // retrying something that cannot succeed, held `isLoading` true for the whole of
    // it, then logged at ERROR.
    //
    // The state is already known, handled and visible: `isSupabaseConfigured()` is what
    // SetupBanner uses to render the "Supabase is not configured" banner the user
    // actually sees. A console ERROR for it is noise on top of a working explanation,
    // and noise is what teaches people to stop reading the console.
    //
    // Debug, not error, and no retry. A fork gets a clean console and an auth UI that
    // resolves on first paint instead of seven seconds later.
    if (!isSupabaseConfigured()) {
      logger.debug(
        'Supabase is not configured; skipping session lookup. SetupBanner explains this to the user.'
      );
      setSession(null);
      setUser(null);
      setError(null);
      setIsLoading(false);
      return;
    }

    // Fallback timeout - prevent infinite loading (FR-001)
    // Must be longer than retry delays (1s + 2s + 4s = 7s) to allow retries to complete
    const loadingTimeout = setTimeout(() => {
      logger.warn('Auth loading timeout - setting error state');
      setError({
        code: 'TIMEOUT',
        message: AUTH_ERROR_MESSAGES.TIMEOUT,
        retryable: true,
      });
      setIsLoading(false);
    }, 10000);

    // Get initial session with retry logic (FR-007)
    const getSessionWithRetry = async () => {
      try {
        const {
          data: { session },
        } = await retryWithBackoff(
          () =>
            supabase.auth.getSession().then((res) => {
              if (res.error) throw res.error;
              return res;
            }),
          3, // maxRetries
          [1000, 2000, 4000] // exponential backoff delays
        );
        clearTimeout(loadingTimeout);
        setSession(session);
        setUser(session?.user ?? null);
        setError(null);
        setIsLoading(false);
      } catch (err) {
        clearTimeout(loadingTimeout);
        logger.error('Failed to get session after retries', { error: err });
        setError({
          code: 'AUTH_FAILED',
          message: AUTH_ERROR_MESSAGES.AUTH_FAILED,
          retryable: true,
        });
        setIsLoading(false);
      }
    };

    getSessionWithRetry();

    // Listen for auth changes
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(async (_event, session) => {
      setSession(session);
      setUser(session?.user ?? null);
      setIsLoading(false);

      // FR-009: real cross-tab sign-out — redirect to home.
      if (_event === 'SIGNED_OUT' && !isLocalSignOut.current) {
        // The session ended somewhere else — revoked, expired, or another tab.
        // That is precisely when this device must stop being able to decrypt,
        // so the private key goes BEFORE any decision about redirecting (#1257).
        // A protection, so it runs on every route including the callback page:
        // no key stored there is a no-op; a key stored there is a stale device.
        try {
          const { keyManagementService } = await import(
            '@/services/messaging/key-service'
          );
          keyManagementService.clearKeys();
        } catch (error) {
          logger.error('Failed to clear encryption keys on remote sign-out', {
            error,
          });
        }
        // Never hijack a page a sign-in link lands on: during email
        // confirmation can fire SIGNED_OUT before a session exists, and the callback
        // page owns its own error/redirect handling (issue #154). The reset page is
        // the second such page (#1255): a reset link that cannot be redeemed here
        // fires SIGNED_OUT, and the page explains why rather than vanishing.
        if (!isAuthLandingPath(window.location.pathname)) {
          logger.info('Cross-tab sign-out detected, redirecting to home');
          window.location.href = getInternalUrl('/');
        }
        return;
      }

      // Local sign-out path — clear encryption keys.
      if (_event === 'SIGNED_OUT') {
        isLocalSignOut.current = false;
        try {
          const { keyManagementService } = await import(
            '@/services/messaging/key-service'
          );
          keyManagementService.clearKeys();
        } catch (error) {
          logger.error('Failed to clear encryption keys', { error });
        }
      }

      // Note: Encryption keys are now derived in SignInForm.handleSubmit()
      // with the user's password. No auto-init here.
    });

    return () => {
      clearTimeout(loadingTimeout);
      subscription.unsubscribe();
    };
  }, []);

  const signUp = useCallback(
    async (email: string, password: string, captchaToken?: string) => {
      try {
        const { error } = await supabase.auth.signUp({
          email,
          password,
          options: {
            emailRedirectTo: getRedirectUrl('/auth/callback'),
            // (#353) Bot protection. Supabase verifies this server-side when
            // SECURITY_CAPTCHA_ENABLED is on; passing undefined is what every
            // caller does while CAPTCHA is unconfigured, and is ignored.
            captchaToken,
          },
        });
        return { error };
      } catch (error) {
        return { error: error as Error };
      }
    },
    []
  );

  const signIn = useCallback(
    async (email: string, password: string, captchaToken?: string) => {
      try {
        const { error } = await supabase.auth.signInWithPassword({
          email,
          password,
          // (#353) SECURITY_CAPTCHA_ENABLED gates sign-IN too, not just
          // sign-up. Omitting this is what locked every existing user out of
          // production when the flag was first flipped.
          options: { captchaToken },
        });
        return { error };
      } catch (error) {
        return { error: error as Error };
      }
    },
    []
  );

  const signOut = useCallback(async (redirectTo: string = '/') => {
    // Mark as local sign-out to prevent double redirect from onAuthStateChange
    isLocalSignOut.current = true;

    // FR-004: Clear local state FIRST (fail-safe)
    setUser(null);
    setSession(null);
    setError(null);

    // Supabase sign-out removes tokens from either persistence store.
    try {
      await supabase.auth.signOut({ scope: 'local' });
    } catch (err) {
      // Log but don't throw - local state already cleared
      logger.error('Supabase signOut failed (local state cleared)', {
        error: err,
      });
    }

    // FR-005: Force page reload to clear any stale React state
    window.location.href = getInternalUrl(redirectTo);
  }, []);

  const refreshSession = useCallback(async () => {
    const { data } = await supabase.auth.refreshSession();
    setSession(data.session);
    setUser(data.session?.user ?? null);
  }, []);

  const retry = useCallback(async () => {
    setError(null);
    setRetryCount((prev) => prev + 1);
    setIsLoading(true);

    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      setSession(session);
      setUser(session?.user ?? null);
    } catch (err) {
      logger.error('Retry failed', { error: err });
      setError({
        code: 'AUTH_FAILED',
        message: AUTH_ERROR_MESSAGES.AUTH_FAILED,
        retryable: true,
      });
    } finally {
      setIsLoading(false);
    }
  }, []);

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  // Keep signOutRef in sync so the idle-timeout callback above can call the
  // current signOut without depending on it (which would invalidate the
  // useIdleTimeout effect on every render).
  useEffect(() => {
    signOutRef.current = signOut;
  }, [signOut]);

  // Memoize the context value so consumers don't re-render on every
  // AuthProvider render. Without this, retryCount/error/isLoading changes
  // cascade re-renders to every subtree (ConversationView, payment, etc.).
  // ConsentContext does this correctly; copy that pattern here.
  const value = useMemo<AuthContextType>(
    () => ({
      user,
      session,
      isLoading,
      isAuthenticated: !!user,
      error,
      retryCount,
      signUp,
      signIn,
      signOut,
      refreshSession,
      retry,
      clearError,
    }),
    [
      user,
      session,
      isLoading,
      error,
      retryCount,
      signUp,
      signIn,
      signOut,
      refreshSession,
      retry,
      clearError,
    ]
  );

  const handleContinueSession = () => {
    setShowIdleModal(false);
    resetTimer();
  };

  const handleSignOutNow = () => {
    setShowIdleModal(false);
    signOut();
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
      <IdleTimeoutModal
        isOpen={isIdleWarningOpen}
        timeRemaining={timeRemaining}
        onContinue={handleContinueSession}
        onSignOut={handleSignOutNow}
      />
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
