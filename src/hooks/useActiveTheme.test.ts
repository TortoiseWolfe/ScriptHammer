import { act, renderHook } from '@testing-library/react';
import { describe, it, expect, beforeEach } from 'vitest';
import { useActiveTheme } from './useActiveTheme';
import { applyTheme, DEFAULT_THEME } from '@/utils/apply-theme';

const painted = () => document.documentElement.getAttribute('data-theme');

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  document.documentElement.removeAttribute('data-theme');
});

describe('useActiveTheme', () => {
  it('keeps the theme already on the page when nothing is stored', () => {
    // A light system preference, painted by ThemeScript before React ran.
    document.documentElement.setAttribute('data-theme', 'scripthammer-light');
    const { result } = renderHook(() => useActiveTheme(DEFAULT_THEME));
    expect(result.current).toBe('scripthammer-light');
    expect(painted()).toBe('scripthammer-light');
  });

  it('prefers the stored choice', () => {
    sessionStorage.setItem('theme', 'nord');
    const { result } = renderHook(() => useActiveTheme());
    expect(result.current).toBe('nord');
    expect(painted()).toBe('nord');
  });

  it('falls back to the default when there is neither', () => {
    const { result } = renderHook(() => useActiveTheme());
    expect(result.current).toBe(DEFAULT_THEME);
  });

  it('follows a change made by another control, with cookies declined', () => {
    const first = renderHook(() => useActiveTheme());
    const second = renderHook(() => useActiveTheme());
    act(() => applyTheme('dracula'));
    expect(first.result.current).toBe('dracula');
    expect(second.result.current).toBe('dracula');
  });

  it('follows a change made in another tab', () => {
    const { result } = renderHook(() => useActiveTheme());
    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', { key: 'theme', newValue: 'cupcake' })
      );
    });
    expect(result.current).toBe('cupcake');
  });

  it('ignores storage changes to other keys', () => {
    const { result } = renderHook(() => useActiveTheme());
    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', { key: 'font-size', newValue: 'large' })
      );
    });
    expect(result.current).toBe(DEFAULT_THEME);
  });
});
