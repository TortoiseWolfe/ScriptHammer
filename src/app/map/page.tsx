'use client';

import React, { useState, useCallback, useEffect } from 'react';
import dynamicImport from 'next/dynamic';
import { useGeolocation } from '@/hooks/useGeolocation';
import { LocationButton } from '@/components/map/LocationButton';
import {
  GeolocationConsent,
  GeolocationPurpose,
} from '@/components/map/GeolocationConsent';
import type { LatLngTuple } from 'leaflet';

// Dynamic import for MapContainer to avoid SSR issues
const MapContainer = dynamicImport(
  () =>
    import('@/components/map/MapContainer').then((mod) => ({
      default: mod.MapContainer,
    })),
  {
    ssr: false,
    loading: () => (
      <div className="bg-base-200 flex h-[600px] items-center justify-center">
        <span className="loading loading-spinner loading-lg"></span>
      </div>
    ),
  }
);

export default function MapPage() {
  const [showConsentModal, setShowConsentModal] = useState(false);
  const [hasConsent, setHasConsent] = useState(false);
  const [mounted, setMounted] = useState(false);

  useEffect(() => setMounted(true), []);

  const [userLocation, setUserLocation] = useState<LatLngTuple | null>(null);
  const [mapCenter, setMapCenter] = useState<LatLngTuple>([51.505, -0.09]); // Default to London

  const {
    position,
    permission,
    loading,
    error,
    accuracy,
    getCurrentPosition,
    isSupported,
  } = useGeolocation({
    enableHighAccuracy: true,
    timeout: 10000,
    maximumAge: 30000,
  });

  // Check localStorage after mount
  useEffect(() => {
    const consent = localStorage.getItem('geolocation-consent');
    if (consent) {
      try {
        const parsed = JSON.parse(consent);
        if (parsed.consentGiven === true) {
          setHasConsent(true);
        }
      } catch {
        // Invalid consent data, keep as false
      }
    }
  }, []);

  const handleLocationRequest = useCallback(() => {
    if (!hasConsent) {
      setShowConsentModal(true);
    } else {
      getCurrentPosition();
    }
  }, [hasConsent, getCurrentPosition]);

  const handleConsentAccept = useCallback(
    (purposes: GeolocationPurpose[]) => {
      // Save consent to localStorage
      const consentData = {
        consentGiven: true,
        consentDate: new Date().toISOString(),
        purposes,
        expiryDate: new Date(
          Date.now() + 365 * 24 * 60 * 60 * 1000
        ).toISOString(), // 1 year
      };
      localStorage.setItem('geolocation-consent', JSON.stringify(consentData));

      setHasConsent(true);
      setShowConsentModal(false);

      // Request location after consent
      getCurrentPosition();
    },
    [getCurrentPosition]
  );

  const handleConsentDecline = useCallback(() => {
    // Save rejection to localStorage
    const consentData = {
      consentGiven: false,
      consentDate: new Date().toISOString(),
      purposes: [],
    };
    localStorage.setItem('geolocation-consent', JSON.stringify(consentData));

    setHasConsent(false);
    setShowConsentModal(false);
  }, []);

  // Update location when position changes
  React.useEffect(() => {
    if (position) {
      const newLocation: LatLngTuple = [
        position.coords.latitude,
        position.coords.longitude,
      ];
      setUserLocation(newLocation);
      setMapCenter(newLocation);
    }
  }, [position]);

  // Example markers for demo purposes
  const demoMarkers = [
    {
      id: 'marker1',
      position: [51.51, -0.1] as LatLngTuple,
      popup: 'Test Marker 1',
    },
    {
      id: 'marker2',
      position: [51.5, -0.08] as LatLngTuple,
      popup: 'Test Marker 2',
    },
  ];

  return (
    <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
      <header className="mb-8">
        <p className="text-base-content mb-2 font-mono text-xs tracking-[.14em] uppercase">
          Live demo
        </p>
        <h1 className="text-base-content font-display mb-4 text-4xl tracking-[-0.025em] sm:text-5xl">
          Interactive Map
        </h1>
        <p className="text-base-content mt-2">
          Explore the map and enable location services to see your current
          position.
          {mounted && !isSupported && (
            <span className="text-error ml-2">
              (Geolocation is not supported by your browser)
            </span>
          )}
        </p>
      </header>

      <section className="sh-plate bg-base-100 rounded-box">
        <div className="p-4 sm:p-6">
          <div className="sh-groove bg-base-100 rounded-box mb-4 flex flex-wrap items-center gap-4 p-3">
            <LocationButton
              onClick={handleLocationRequest}
              loading={loading}
              disabled={!mounted || !isSupported || permission === 'denied'}
              hasLocation={!!userLocation}
              permissionState={permission}
            />

            {error && (
              <div className="alert alert-error">
                <span>{error.message}</span>
              </div>
            )}

            {userLocation && (
              <div className="stats">
                <div className="stat">
                  <div className="stat-title">Your Location</div>
                  <div className="stat-value text-lg">
                    {userLocation[0].toFixed(4)}, {userLocation[1].toFixed(4)}
                  </div>
                  {accuracy && (
                    <div className="stat-desc">
                      Accuracy: ±{accuracy.toFixed(0)}m
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="ring-base-300/50 relative overflow-hidden rounded-xl ring-1">
            <MapContainer
              center={mapCenter}
              zoom={13}
              height="600px"
              width="100%"
              showUserLocation={false} // We'll manage location manually
              config={{ scrollWheelZoom: true }}
              markers={[
                ...demoMarkers,
                ...(userLocation
                  ? [
                      {
                        id: 'user-location',
                        position: userLocation,
                        popup: `You are here (Accuracy: ±${accuracy?.toFixed(0) || 0}m)`,
                      },
                    ]
                  : []),
              ]}
              testId="map-container"
            />
          </div>
        </div>
      </section>

      <GeolocationConsent
        isOpen={showConsentModal}
        onAccept={handleConsentAccept}
        onDecline={handleConsentDecline}
        onClose={() => setShowConsentModal(false)}
        title="Enable Location Services"
        description="We'd like to use your location to show you on the map and help you explore nearby places."
        privacyPolicyUrl="/privacy"
        purposes={[GeolocationPurpose.USER_LOCATION_DISPLAY]}
      />
    </main>
  );
}
