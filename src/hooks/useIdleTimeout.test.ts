import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useIdleTimeout } from './useIdleTimeout';

describe('useIdleTimeout', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const pressKey = () =>
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }));
    });

  it('restarts the clock on activity', () => {
    const { result } = renderHook(() =>
      useIdleTimeout({ timeoutMinutes: 2, warningMinutes: 1 })
    );

    act(() => vi.advanceTimersByTime(90_000));
    expect(result.current.timeRemaining).toBe(30);

    pressKey();
    expect(result.current.timeRemaining).toBe(120);
  });

  it('keeps counting while activity is ignored (#1621)', () => {
    const { result, rerender } = renderHook(
      ({ ignoreActivity }) =>
        useIdleTimeout({
          timeoutMinutes: 2,
          warningMinutes: 1,
          ignoreActivity,
        }),
      { initialProps: { ignoreActivity: false } }
    );

    act(() => vi.advanceTimersByTime(90_000));
    rerender({ ignoreActivity: true });
    pressKey();
    expect(result.current.timeRemaining).toBe(30);

    // Choosing Continue still works.
    act(() => result.current.resetTimer());
    expect(result.current.timeRemaining).toBe(120);
  });
});
