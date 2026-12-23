'use client';

import dynamic from 'next/dynamic';

// WebGL only exists in the browser, and the static export must not try.
const LuptonWalk = dynamic(() => import('./LuptonWalk.client'), {
  ssr: false,
  loading: () => (
    <p role="status" className="p-6">
      Loading the walk…
    </p>
  ),
});

export default function LuptonWalkHost() {
  return <LuptonWalk />;
}
