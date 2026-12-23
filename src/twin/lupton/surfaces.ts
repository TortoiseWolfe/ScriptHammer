/**
 * The brick and the floor boards, drawn in code. Colours and patterns follow
 * what the pictures of the room show; no pixel of any picture is used.
 */

/** How many metres one painted square covers. */
export const TILE = 2;
const SIZE = 512;
const PX = SIZE / TILE;

/** A fixed sequence, so the walls look the same on every visit. */
function sequence(seed: number) {
  let a = seed;
  return () => {
    a = (a * 48271) % 2147483647;
    return a / 2147483647;
  };
}

/** Old whitewashed brick: pale, with red showing through and dark pocks. */
function brick(ctx: CanvasRenderingContext2D) {
  const random = sequence(7);
  ctx.fillStyle = '#d3cbbc';
  ctx.fillRect(0, 0, SIZE, SIZE);
  const rows = 28;
  const high = SIZE / rows;
  const wide = 0.21 * PX;
  const shades = [
    '#e0dacd',
    '#d6cebf',
    '#dbd3c3',
    '#cbbfa9',
    '#d8d0c0',
    '#b8917a',
  ];
  for (let row = 0; row < rows; row++) {
    for (let x = -(row % 2) * (wide / 2); x < SIZE; x += wide) {
      ctx.fillStyle = shades[Math.floor(random() * shades.length)];
      ctx.fillRect(x + 1.5, row * high + 1.5, wide - 3, high - 3);
    }
  }
  for (let i = 0; i < 2600; i++) {
    ctx.fillStyle = random() < 0.6 ? '#8a5242' : '#6d5a48';
    ctx.fillRect(random() * SIZE, random() * SIZE, 3, 3);
  }
}

/** Glossy orange-brown narrow boards running side to side. */
function planks(ctx: CanvasRenderingContext2D) {
  const random = sequence(11);
  const rows = 22;
  const high = SIZE / rows;
  const shades = ['#8f5a30', '#9c6434', '#835029', '#a56d3b', '#76461f'];
  for (let row = 0; row < rows; row++) {
    const start = random() * SIZE;
    for (let done = 0; done < SIZE; ) {
      const long = Math.min((0.6 + random()) * PX, SIZE - done);
      ctx.fillStyle = shades[Math.floor(random() * shades.length)];
      // Wrapped, so the square repeats without a seam.
      for (const x of [start + done, start + done - SIZE])
        ctx.fillRect(x, row * high, long - 1, high - 1);
      done += long;
    }
  }
}

/** Null where there is no canvas to draw on (the headless tests). */
export function paint(kind: 'brick' | 'planks'): HTMLCanvasElement | null {
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  if (kind === 'brick') brick(ctx);
  else planks(ctx);
  return canvas;
}
