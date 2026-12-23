import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import SelectedBuildingCard from './SelectedBuildingCard';
import type { WarehouseModelEntry } from '@/lib/manifest';

const entry: WarehouseModelEntry = {
  slug: 'hall',
  file: 'hall.glb',
  title: 'Hall',
  creator: 'Someone',
  url: 'https://example.org/hall',
  x: 0,
  z: 0,
};

describe('SelectedBuildingCard source link', () => {
  it('names 3D Warehouse for an imported model', () => {
    render(
      <SelectedBuildingCard
        entry={{ ...entry, warehouseId: 'abc' }}
        onDismiss={() => {}}
      />
    );
    expect(
      screen.getByRole('link', { name: /View on 3D Warehouse/ })
    ).toBeInTheDocument();
  });

  it('does not name 3D Warehouse for one of ours', () => {
    render(
      <SelectedBuildingCard
        entry={{ ...entry, source: 'authored', licence: 'CC BY 4.0' }}
        onDismiss={() => {}}
      />
    );
    expect(screen.getByRole('link', { name: /^Source/ })).toBeInTheDocument();
    expect(screen.queryByText(/3D Warehouse/)).not.toBeInTheDocument();
  });
});
