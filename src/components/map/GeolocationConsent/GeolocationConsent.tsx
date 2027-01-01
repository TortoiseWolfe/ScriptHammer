'use client';

import React, { useEffect, useRef, useState } from 'react';

export enum GeolocationPurpose {
  USER_LOCATION_DISPLAY = 'user_location_display',
  NEARBY_SEARCH = 'nearby_search',
  LOCATION_ANALYTICS = 'location_analytics',
  PERSONALIZATION = 'personalization',
}

export interface GeolocationConsentProps {
  isOpen: boolean;
  onAccept: (purposes: GeolocationPurpose[]) => void;
  onDecline: () => void;
  onClose?: () => void;
  title?: string;
  description?: string;
  purposes?: GeolocationPurpose[];
  required?: boolean;
  privacyPolicyUrl?: string;
  testId?: string;
}

const purposeLabels: Record<GeolocationPurpose, string> = {
  [GeolocationPurpose.USER_LOCATION_DISPLAY]: 'Show your location on the map',
  [GeolocationPurpose.NEARBY_SEARCH]: 'Find nearby places and services',
  [GeolocationPurpose.LOCATION_ANALYTICS]:
    'Improve your experience with location analytics',
  [GeolocationPurpose.PERSONALIZATION]:
    'Provide personalized content based on your location',
};

export const GeolocationConsent: React.FC<GeolocationConsentProps> = ({
  isOpen,
  onAccept,
  onDecline,
  onClose,
  title = 'Location Access',
  description = 'This app would like to use your location to provide a better experience.',
  purposes = [
    GeolocationPurpose.USER_LOCATION_DISPLAY,
    GeolocationPurpose.NEARBY_SEARCH,
    GeolocationPurpose.LOCATION_ANALYTICS,
    GeolocationPurpose.PERSONALIZATION,
  ],
  required = false,
  privacyPolicyUrl,
  testId = 'geolocation-consent',
}) => {
  // Consent is a choice the visitor makes (GDPR Article 7), so only what they
  // just asked for, seeing where they are, starts ticked.
  const [selectedPurposes, setSelectedPurposes] = useState<
    GeolocationPurpose[]
  >(() =>
    purposes.filter((p) => p === GeolocationPurpose.USER_LOCATION_DISPLAY)
  );
  const dialogRef = useRef<HTMLDialogElement>(null);

  // showModal() puts focus in the dialog and makes the page behind it inert.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!isOpen || !dialog) return;
    const opener = document.activeElement as HTMLElement | null;
    if (!dialog.open) dialog.showModal();
    return () => {
      dialog.close();
      opener?.focus();
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const handlePurposeToggle = (purpose: GeolocationPurpose) => {
    setSelectedPurposes((prev) =>
      prev.includes(purpose)
        ? prev.filter((p) => p !== purpose)
        : [...prev, purpose]
    );
  };

  const handleAccept = () => {
    onAccept(selectedPurposes);
  };

  const handleClose = () => {
    if (!required && onClose) {
      onClose();
    }
  };

  // Escape reaches a modal dialog as `cancel`. The dialog only closes when the
  // parent sets isOpen, so the browser's own close is always stopped.
  const handleCancel = (e: React.SyntheticEvent) => {
    e.preventDefault();
    handleClose();
  };

  // Chrome closes a dialog on a second Escape even when `cancel` was stopped;
  // stopping the keypress holds a required one open.
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape' && required) e.preventDefault();
  };

  return (
    <dialog
      ref={dialogRef}
      // No fade: DaisyUI's leaves the dialog invisible while showModal() looks
      // for something to focus, and focus then stays behind it.
      className="modal modal-open transition-none!"
      data-testid={testId}
      aria-modal="true"
      aria-labelledby="consent-title"
      aria-describedby="consent-description"
      onCancel={handleCancel}
      onKeyDown={handleKeyDown}
    >
      <div className="modal-box">
        {!required && (
          <button
            className="btn btn-circle btn-ghost absolute top-2 right-2 min-h-11 min-w-11"
            onClick={handleClose}
            aria-label="Close"
          >
            ✕
          </button>
        )}

        <h3 id="consent-title" className="text-lg font-bold">
          {title}
        </h3>

        <p id="consent-description" className="py-4">
          {description}
        </p>

        <div>
          <label className="label">
            <span className="font-semibold">
              We would like to use your location to:
            </span>
          </label>

          {purposes.map((purpose) => (
            <label key={purpose} className="label cursor-pointer">
              <span>{purposeLabels[purpose]}</span>
              <input
                type="checkbox"
                className="checkbox checkbox-primary"
                checked={selectedPurposes.includes(purpose)}
                onChange={() => handlePurposeToggle(purpose)}
                tabIndex={0}
              />
            </label>
          ))}
        </div>

        {privacyPolicyUrl && (
          <p className="text-base-content mt-4 text-sm">
            By accepting, you agree to our{' '}
            <a
              href={privacyPolicyUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="link link-primary"
            >
              Privacy Policy
            </a>
          </p>
        )}

        <div className="modal-action">
          <button
            className="btn btn-ghost min-h-11 min-w-11"
            onClick={onDecline}
            disabled={required}
          >
            Decline
          </button>
          <button
            className="btn btn-primary min-h-11 min-w-11"
            onClick={handleAccept}
            disabled={selectedPurposes.length === 0}
          >
            Accept
          </button>
        </div>
      </div>
    </dialog>
  );
};
