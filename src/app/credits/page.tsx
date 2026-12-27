import React from 'react';
import { Metadata } from 'next';
import Link from 'next/link';
import { routeMetadata } from '@/utils/metadata';
import { HouseBandCredits } from '@/extensions/house-band';

export const metadata: Metadata = {
  // This route claims its own URL and keeps the social card (#668, #990).
  ...routeMetadata('/credits/'),
  title: 'Credits - ScriptHammer',
  description:
    'The open data behind the Chattanooga digital twin, and who to credit for it.',
};

export default function CreditsPage() {
  return (
    <main className="mx-auto w-full max-w-4xl px-4 py-6 sm:py-8 md:py-12">
      <header>
        <h1 className="mb-6 !text-2xl font-bold sm:mb-8 sm:!text-4xl md:!text-5xl">
          Credits
        </h1>
      </header>

      <article className="sh-doc">
        <p>
          The <Link href="/chatt/?diorama&walk">Chattanooga digital twin</Link>{' '}
          is built from open data.
        </p>

        <section className="mb-8">
          <h2>Data sources</h2>
          <ul>
            <li>
              Building footprints and streets —{' '}
              <a href="https://www.openstreetmap.org/copyright">
                © OpenStreetMap contributors
              </a>
              , ODbL
            </li>
            <li>Terrain and lidar — USGS 3DEP (1 m)</li>
            <li>Aerial imagery — TDOT Aerial Surveys</li>
            <li>Building heights — Microsoft Buildings</li>
          </ul>
        </section>

        <HouseBandCredits />
      </article>
    </main>
  );
}
