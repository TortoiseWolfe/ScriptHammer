/**
 * The credits page credits our own models and imported ones, including an
 * imported one that has been switched off. It renders the real page over a
 * made-up models.json, because the shipped file holds imported models only.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import CreditsPage from '@/app/credits/page';

const fixture = vi.hoisted(() => ({
  models: [
    {
      slug: 'kept',
      title: 'Kept Import',
      creator: 'Warehouse Author',
      url: 'https://3dwarehouse.sketchup.com/model/1',
    },
    {
      slug: 'ours-hall',
      title: 'Our Hall',
      creator: 'Our Studio',
      url: 'https://example.org/hall',
      source: 'authored',
      licence: 'CC BY 4.0',
    },
  ],
  retired: [
    {
      slug: 'gone',
      title: 'Switched Off Import',
      creator: 'Second Author',
      url: 'https://3dwarehouse.sketchup.com/model/2',
      show: 'ours',
    },
  ],
}));

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  const readFileSync = ((file: string, ...rest: []) =>
    String(file).endsWith('models.json')
      ? JSON.stringify(fixture)
      : actual.readFileSync(file, ...rest)) as typeof actual.readFileSync;
  return { ...actual, readFileSync, default: { ...actual, readFileSync } };
});

describe('credits show both kinds of model', () => {
  it('lists ours with its licence, and every import, switched off or not', () => {
    const { container } = render(<CreditsPage />);
    expect(
      screen.getByRole('heading', { name: 'Models we built' })
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Our Hall' })).toHaveAttribute(
      'href',
      'https://example.org/hall'
    );
    expect(container).toHaveTextContent('Our Hall, by Our Studio (CC BY 4.0)');
    expect(
      screen.getByRole('link', { name: 'Kept Import' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Switched Off Import' }).parentElement
    ).toHaveTextContent('(no longer drawn)');
    // Our model is not counted as a 3D Warehouse one.
    expect(container).toHaveTextContent('from 2 3D models published');
    expect(container).toHaveTextContent('by 2 creators');
  });
});
