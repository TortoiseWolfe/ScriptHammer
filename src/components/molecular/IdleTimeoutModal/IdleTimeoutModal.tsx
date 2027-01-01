import React, { useId, useLayoutEffect, useRef } from 'react';

export interface IdleTimeoutModalProps {
  /** Whether the modal is open */
  isOpen: boolean;
  /** Seconds remaining before timeout */
  timeRemaining: number;
  /** Callback when user clicks Continue or presses Escape */
  onContinue: () => void;
  /** Callback when user clicks Sign Out */
  onSignOut: () => void;
}

/**
 * Mounted only while the warning is up, so that mounting opens the dialog and
 * unmounting closes it. `showModal()` is what moves focus in, makes the page
 * behind inert, and hands focus back afterwards.
 */
function WarningDialog({
  timeRemaining,
  onContinue,
  onSignOut,
}: Omit<IdleTimeoutModalProps, 'isOpen'>) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const id = useId();
  const titleId = `${id}-title`;
  const textId = `${id}-text`;
  const timeId = `${id}-time`;

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  const minutes = Math.floor(timeRemaining / 60);
  const seconds = timeRemaining % 60;

  return (
    <dialog
      ref={dialogRef}
      // DaisyUI fades visibility in, and focus() does nothing on a hidden
      // element, so showModal() would leave focus on the page.
      className="modal transition-none!"
      aria-labelledby={titleId}
      aria-describedby={`${textId} ${timeId}`}
      onCancel={(event) => {
        event.preventDefault();
        onContinue();
      }}
      // A browser may close a dialog without asking. `close` arrives late, so
      // one that has since been reopened is ignored.
      onClose={(event) => {
        if (!event.currentTarget.open) onContinue();
      }}
    >
      <div className="modal-box">
        <h3 id={titleId} className="text-lg font-bold">
          Session Timeout Warning
        </h3>
        <p id={textId} className="py-4">
          You&apos;ve been inactive for a while. For your security, you&apos;ll
          be automatically signed out in:
        </p>
        {/* No aria-live: it would be read out every second. */}
        <div
          id={timeId}
          className="text-warning text-center text-4xl font-bold"
          role="timer"
        >
          {minutes}:{seconds.toString().padStart(2, '0')}
        </div>
        <p className="text-base-content pt-4 text-sm">
          Click &quot;Continue&quot; to stay signed in, or &quot;Sign Out&quot;
          to sign out now.
        </p>
        <div className="modal-action">
          <button
            type="button"
            className="btn btn-primary min-h-11 min-w-11"
            onClick={onContinue}
            aria-label="Continue session"
          >
            Continue
          </button>
          <button
            type="button"
            className="btn btn-ghost min-h-11 min-w-11"
            onClick={onSignOut}
            aria-label="Sign out now"
          >
            Sign Out
          </button>
        </div>
      </div>
    </dialog>
  );
}

/**
 * IdleTimeoutModal Component
 * Warning modal shown before automatic sign-out due to inactivity
 *
 * @category molecular
 */
export default function IdleTimeoutModal({
  isOpen,
  ...props
}: IdleTimeoutModalProps) {
  return isOpen ? <WarningDialog {...props} /> : null;
}
