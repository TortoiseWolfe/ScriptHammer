import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';
import { axe } from 'jest-axe';
import IdleTimeoutModal from './IdleTimeoutModal';

describe('IdleTimeoutModal Accessibility', () => {
  it('should have no accessibility violations when open', async () => {
    const { container } = render(
      <IdleTimeoutModal
        isOpen={true}
        timeRemaining={60}
        onContinue={vi.fn()}
        onSignOut={vi.fn()}
      />
    );

    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });

  it('is a named dialog that reads the countdown with its description', () => {
    const { getByRole } = render(
      <IdleTimeoutModal
        isOpen={true}
        timeRemaining={60}
        onContinue={vi.fn()}
        onSignOut={vi.fn()}
      />
    );

    const dialog = getByRole('dialog', { name: 'Session Timeout Warning' });
    expect(dialog).toHaveAccessibleDescription(/signed out in: 1:00$/);
  });

  it('should have proper ARIA labels for buttons', () => {
    const { getByRole } = render(
      <IdleTimeoutModal
        isOpen={true}
        timeRemaining={60}
        onContinue={vi.fn()}
        onSignOut={vi.fn()}
      />
    );

    expect(
      getByRole('button', { name: /continue session/i })
    ).toBeInTheDocument();
    expect(getByRole('button', { name: /sign out now/i })).toBeInTheDocument();
  });

  it('has a countdown that is not announced every second', () => {
    const { getByRole } = render(
      <IdleTimeoutModal
        isOpen={true}
        timeRemaining={60}
        onContinue={vi.fn()}
        onSignOut={vi.fn()}
      />
    );

    const timer = getByRole('timer');
    expect(timer).not.toHaveAttribute('aria-live');
  });
});
