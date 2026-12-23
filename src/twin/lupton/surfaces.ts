/**
 * The brick, boards and posts, drawn in code. Colours and patterns follow what
 * the 3D scan of the room shows; no pixel of any picture is used.
 */

export type Surface =
  | 'brick'
  | 'redbrick'
  | 'planks'
  | 'ceiling'
  | 'post'
  | 'plaster';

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

type Random = () => number;

const pick = (random: Random, shades: readonly string[]) =>
  shades[Math.floor(random() * shades.length)];

/** Old brick under thin whitewash: courses, with dark red pocks all over. */
function masonry(
  ctx: CanvasRenderingContext2D,
  mortar: string,
  shades: readonly string[],
  pocks: number
) {
  const random = sequence(7);
  ctx.fillStyle = mortar;
  ctx.fillRect(0, 0, SIZE, SIZE);
  const rows = 28;
  const high = SIZE / rows;
  const wide = SIZE / 10;
  for (let row = 0; row < rows; row++) {
    for (let i = 0; i <= 10; i++) {
      const x = i * wide - (row % 2) * (wide / 2);
      ctx.fillStyle = pick(random, shades);
      ctx.fillRect(x + 1, row * high + 2, wide - 2, high - 4);
      // The pit at the end of a brick, which gives the wall its spots.
      for (const u of [0, 0.5]) {
        if (random() > pocks) continue;
        ctx.fillStyle = pick(random, ['#8c4b36', '#73402f', '#9d5a3c']);
        ctx.fillRect(
          x + u * wide + random() * 8,
          row * high + 3 + random() * 4,
          5 + random() * 5,
          4 + random() * 4
        );
      }
    }
  }
  for (let i = 0; i < 2200; i++) {
    ctx.fillStyle = random() < 0.5 ? '#8a5a48' : '#a99a86';
    ctx.fillRect(random() * SIZE, random() * SIZE, 2, 2);
  }
}

/** Narrow old pine boards laid diagonally, reddish brown, unevenly worn. */
function planks(ctx: CanvasRenderingContext2D) {
  const random = sequence(11);
  // Twenty boards across the square, so it repeats without a seam.
  const step = SIZE / 20;
  const shades = [
    '#86461f',
    '#9a5526',
    '#74391a',
    '#a9662e',
    '#653118',
    '#8f4d22',
  ];
  ctx.fillStyle = '#3f2012';
  ctx.fillRect(0, 0, SIZE, SIZE);
  for (let board = 0; board < 20; board++) {
    const start = random() * SIZE;
    for (let done = 0; done < SIZE; ) {
      const long = Math.min((0.5 + random()) * PX * 0.8, SIZE - done);
      const from = (start + done) % SIZE;
      const to = from + long - 2;
      ctx.fillStyle = pick(random, shades);
      // A board runs down and to the right; drawn again on every side of the
      // square so what leaves one edge comes back at the other.
      for (const dx of [-2 * SIZE, -SIZE, 0, SIZE])
        for (const dy of [-SIZE, 0]) {
          const x = board * step + dx;
          const y = dy;
          ctx.beginPath();
          ctx.moveTo(x + from, y + from);
          ctx.lineTo(x + from + step - 1.5, y + from);
          ctx.lineTo(x + to + step - 1.5, y + to);
          ctx.lineTo(x + to, y + to);
          ctx.fill();
        }
      done += long;
    }
  }
}

/** The underside of the floor above: wide weathered boards, front to back. */
function ceiling(ctx: CanvasRenderingContext2D) {
  const random = sequence(23);
  const count = 12;
  const wide = SIZE / count;
  const shades = ['#6f5b48', '#7b6650', '#5f4d3d', '#857059', '#8a6a45'];
  ctx.fillStyle = '#33281f';
  ctx.fillRect(0, 0, SIZE, SIZE);
  for (let i = 0; i < count; i++) {
    ctx.fillStyle = pick(random, shades);
    ctx.fillRect(i * wide + 1, 0, wide - 2, SIZE);
    for (let grain = 0; grain < 90; grain++) {
      ctx.fillStyle = random() < 0.55 ? '#4a3a2c' : '#a89880';
      ctx.fillRect(
        i * wide + 1 + random() * (wide - 4),
        random() * SIZE,
        2,
        6 + random() * 26
      );
    }
  }
}

/** A round timber post under old pale paint, worn a little. */
function post(ctx: CanvasRenderingContext2D) {
  const random = sequence(31);
  ctx.fillStyle = '#ddd3bc';
  ctx.fillRect(0, 0, SIZE, SIZE);
  for (let i = 0; i < 700; i++) {
    ctx.fillStyle = pick(random, ['#d3c7ad', '#e4dcc8', '#cdbfa3', '#d8cdb5']);
    ctx.fillRect(
      random() * SIZE,
      random() * SIZE,
      1 + random() * 3,
      8 + random() * 50
    );
  }
}

/** Painted plaster: near white, so the wall keeps its own colour. */
function plaster(ctx: CanvasRenderingContext2D) {
  const random = sequence(47);
  ctx.fillStyle = '#f6f6f6';
  ctx.fillRect(0, 0, SIZE, SIZE);
  for (let i = 0; i < 2600; i++) {
    ctx.fillStyle = pick(random, ['#eeeeee', '#fbfbfb', '#f1f1f1', '#e9e9e9']);
    ctx.fillRect(
      random() * SIZE,
      random() * SIZE,
      2 + random() * 9,
      2 + random() * 9
    );
  }
}

const PAINTERS: Record<Surface, (ctx: CanvasRenderingContext2D) => void> = {
  brick: (ctx) =>
    masonry(
      ctx,
      '#c6bcaa',
      ['#e2dccd', '#d9d1c0', '#ddd5c4', '#d0c5ae', '#c9a98f'],
      0.62
    ),
  redbrick: (ctx) =>
    masonry(
      ctx,
      '#bcab93',
      ['#cdbda2', '#b98d6e', '#a9694c', '#d6c9b2', '#b07a5a'],
      0.5
    ),
  planks,
  ceiling,
  post,
  plaster,
};

/** Null where there is no canvas to draw on (the headless tests). */
export function paint(kind: Surface): HTMLCanvasElement | null {
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  PAINTERS[kind](ctx);
  return canvas;
}
