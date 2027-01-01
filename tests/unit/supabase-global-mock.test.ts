import { describe, expect, it } from 'vitest';
import { supabase } from '@/lib/supabase/client';

/**
 * The mock every unit test gets from tests/setup.ts. A write nothing has
 * described must fail, or a test passes whatever it wrote (#1263).
 */
const db = supabase as any;

describe('the global Supabase mock', () => {
  it.each([
    ['insert', () => db.from('t').insert({})],
    [
      'insert().select().single()',
      () => db.from('t').insert({}).select().single(),
    ],
    ['update().eq().eq()', () => db.from('t').update({}).eq('a', 1).eq('b', 2)],
    ['delete().in()', () => db.from('t').delete().in('id', [1])],
    ['upsert().select()', () => db.from('t').upsert({}).select()],
    ['rpc', () => db.rpc('do_something')],
    ['storage upload', () => db.storage.from('b').upload('p', new Blob())],
    ['storage remove', () => db.storage.from('b').remove(['p'])],
  ])('fails an unmocked %s', async (_, write) => {
    const { data, error } = await write();
    expect(data).toBeNull();
    expect(error.message).toMatch(/^Unmocked Supabase write: /);
  });

  it('still answers reads with nothing and no error', async () => {
    await expect(
      db.from('t').select('*').eq('id', 1).maybeSingle()
    ).resolves.toEqual({ data: null, error: null });
  });
});
