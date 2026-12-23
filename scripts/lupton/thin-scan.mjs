#!/usr/bin/env node
/**
 * Thin a binary PLY scan until it fits the walk's guide layer, by keeping every
 * Nth point.
 *
 *   node scripts/lupton/thin-scan.mjs in.ply out.ply [max-megabytes]
 *
 * Only for scans whose owner gave us the file. Never commit the output.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const SIZES = {
  char: 1,
  uchar: 1,
  int8: 1,
  uint8: 1,
  short: 2,
  ushort: 2,
  int16: 2,
  uint16: 2,
  int: 4,
  uint: 4,
  int32: 4,
  uint32: 4,
  float: 4,
  float32: 4,
  double: 8,
  float64: 8,
};

export function thinPly(input, maxBytes) {
  const marker = 'end_header\n';
  const at = input.indexOf(marker);
  if (at < 0) throw new Error('Not a PLY file: no end_header');
  const header = input.subarray(0, at + marker.length).toString('latin1');
  if (!header.includes('format binary_'))
    throw new Error('Only binary PLY files can be thinned');

  let element = '';
  let count = 0;
  let stride = 0;
  for (const line of header.split('\n')) {
    const [word, kind, value] = line.trim().split(/\s+/);
    if (word === 'element') {
      if (element && kind !== 'vertex') break;
      element = kind;
      if (kind !== 'vertex')
        throw new Error('The points must be the first element');
      count = Number(value);
    } else if (word === 'property') {
      if (kind === 'list') throw new Error('Points with lists are not handled');
      stride += SIZES[kind];
    }
  }
  if (!count || !stride) throw new Error('No points described in the header');

  // The header can only get shorter, so its own length is a safe allowance.
  const room = Math.floor((maxBytes - header.length) / stride);
  if (room < 1) throw new Error('The limit is too small for even one point');
  const every = Math.max(1, Math.ceil(count / room));
  const kept = Math.ceil(count / every);

  const newHeader = header.replace(
    /element vertex \d+[\s\S]*?(?=element |end_header)/,
    (block) => block.replace(/element vertex \d+/, `element vertex ${kept}`)
  );
  // Later elements (faces and the like) are dropped with the thinned points.
  const trimmed = newHeader.replace(
    /(element (?!vertex)[\s\S]*?)(?=end_header)/,
    ''
  );
  const body = Buffer.alloc(kept * stride);
  const start = at + marker.length;
  for (let i = 0; i < kept; i++) {
    const from = start + i * every * stride;
    input.copy(body, i * stride, from, from + stride);
  }
  return Buffer.concat([Buffer.from(trimmed, 'latin1'), body]);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [from, to, megabytes = '24'] = process.argv.slice(2);
  if (!from || !to) {
    console.error('Usage: thin-scan.mjs in.ply out.ply [max-megabytes]');
    process.exit(2);
  }
  const out = thinPly(readFileSync(from), Number(megabytes) * 1024 * 1024);
  writeFileSync(to, out);
  console.log(`${to}: ${(out.length / (1024 * 1024)).toFixed(1)} MB`);
}
