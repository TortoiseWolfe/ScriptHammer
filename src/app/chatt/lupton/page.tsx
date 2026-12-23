import type { Metadata } from 'next';
import LuptonWalkHost from '@/twin/lupton/LuptonWalkHost';
import { generateMetadata as buildMetadata } from '@/utils/metadata';

export const metadata: Metadata = buildMetadata({
  title: 'Inside the Lupton Building — a rough walk',
  description:
    'Walk from the front door to a third-floor meeting room. A rough sketch in plain shapes: the indoor layout is a guess.',
  path: '/chatt/lupton/',
  image: '/chatt-diorama-og.jpg',
});

export default function LuptonPage() {
  return <LuptonWalkHost />;
}
