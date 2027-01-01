import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import A11yDevOverlay from './A11yDevOverlay';

const run = vi.hoisted(() => vi.fn());

vi.mock('axe-core', () => ({ default: { run } }));
vi.mock('next/navigation', () => ({ usePathname: () => '/' }));

describe('useA11yScan in development', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubEnv('NODE_ENV', 'development');
    // A real scan takes a moment, long enough for the spinner to be drawn.
    run
      .mockReset()
      .mockImplementation(
        () =>
          new Promise((resolve) =>
            setTimeout(() => resolve({ violations: [] }), 100)
          )
      );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  // One `act` per step: React holds renders until `act` returns, and the loop
  // only happens if the spinner is really drawn between steps.
  const wait = async (ms: number) => {
    for (let passed = 0; passed < ms; passed += 50) {
      await act(() => vi.advanceTimersByTimeAsync(50));
    }
  };

  it('does not rescan because its own panel redrew (#1623)', async () => {
    render(<A11yDevOverlay defaultExpanded />);
    await wait(5_000);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('still rescans when the page changes', async () => {
    render(<A11yDevOverlay defaultExpanded />);
    await wait(1_000);
    const added = document.body.appendChild(document.createElement('p'));
    await wait(1_000);
    expect(run).toHaveBeenCalledTimes(2);
    added.remove();
  });
});
