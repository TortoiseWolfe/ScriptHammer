/**
 * Where sign-in sends someone afterwards, read from `?returnUrl=` (#1311).
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SignInPage from '@/app/sign-in/page';
import SignUpPage from '@/app/sign-up/page';
import { safeReturnUrl } from '@/utils/safe-return-url';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('@/components/auth/SignInForm', () => ({
  default: ({ onSuccess }: { onSuccess: () => void }) => (
    <button onClick={onSuccess}>signed in</button>
  ),
}));
vi.mock('@/components/auth/SignUpForm', () => ({ default: () => null }));
vi.mock('@/components/auth/OAuthButtons', () => ({ default: () => null }));
vi.mock('@/components/atomic/SpinningLogo', () => ({
  LayeredScriptHammerLogo: () => null,
}));

const ORIGIN = 'https://site.test';
const query = (returnUrl: string) =>
  `?returnUrl=${encodeURIComponent(returnUrl)}`;

describe('safeReturnUrl', () => {
  it.each([
    '/messages?conversation=xyz',
    '/search?q=a%26b',
    '/blog/100%',
    '/%',
  ])('keeps %s exactly as it was written', (path) => {
    expect(safeReturnUrl(query(path), ORIGIN)).toBe(path);
  });

  it.each([
    'https://evil.test',
    '//evil.test',
    '/\\evil.test',
    '/\t/evil.test',
    'profile',
    '',
  ])('refuses %j', (path) => {
    expect(safeReturnUrl(query(path), ORIGIN)).toBeNull();
  });

  it('answers null when there is no returnUrl', () => {
    expect(safeReturnUrl('', ORIGIN)).toBeNull();
  });
});

describe('the sign-in and sign-up pages', () => {
  const visit = (search: string) =>
    window.history.replaceState({}, '', `/sign-in${search}`);

  beforeEach(() => push.mockClear());
  afterEach(() => visit(''));

  it('sends someone on to the address as written', () => {
    visit(query('/search?q=a%26b'));
    render(<SignInPage />);

    fireEvent.click(screen.getByRole('button', { name: 'signed in' }));

    expect(push).toHaveBeenCalledWith('/search?q=a%26b');
  });

  it.each([
    ['sign-in', SignInPage, 'Create an account', '/sign-up'],
    ['sign-up', SignUpPage, 'Sign in', '/sign-in'],
  ])('%s opens on a lone percent sign', (_, Page, link, target) => {
    visit('?returnUrl=%2F%25');
    render(<Page />);

    expect(screen.getByRole('link', { name: link })).toHaveAttribute(
      'href',
      `${target}?returnUrl=%2F%25`
    );
  });
});
