'use client';

import { useEffect, useState } from 'react';
import { readStoredThemeOrNull, DEFAULT_THEME } from '@/utils/apply-theme';

/**
 * The theme the page is showing, kept current for every control that marks it
 * (#1628). The header menu, the list on /themes and the curated plates each held
 * their own copy, so a pick in one left the others marking the old theme.
 *
 * Changing the theme stays with `applyTheme`, which announces every change.
 *
 * Starts as `initial` for the server render and the first client render.
 */
export function useActiveTheme(initial = ''): string {
  const [theme, setTheme] = useState(initial);

  useEffect(() => {
    // The stored choice, else what ThemeScript already painted. Falling straight
    // to DEFAULT_THEME would override a light system preference for everyone who
    // has never picked a theme (#1016).
    const current =
      readStoredThemeOrNull() ||
      document.documentElement.getAttribute('data-theme') ||
      DEFAULT_THEME;
    setTheme(current);
    document.documentElement.setAttribute('data-theme', current);
    document.body?.setAttribute('data-theme', current);

    // `themechange` is this tab, and fires whether or not the visitor allowed
    // functional cookies. `storage` is another tab.
    const onThemeChange = (e: Event) => {
      const next = (e as CustomEvent<{ theme?: string }>).detail?.theme;
      if (next) setTheme(next);
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'theme' && e.newValue) setTheme(e.newValue);
    };
    window.addEventListener('themechange', onThemeChange);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('themechange', onThemeChange);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  return theme;
}
