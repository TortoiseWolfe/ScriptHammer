/** The two real model files, read off the disk for tests. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Object3D } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

interface Gltf {
  images?: unknown;
  textures?: unknown;
  samplers?: unknown;
  materials?: Record<string, unknown>[];
}

/**
 * Read `public/<file>`, and throw if it is not there. The pictures are left
 * out of the materials: this test environment cannot decode them.
 */
export async function readModel(file: string): Promise<Object3D> {
  const glb = readFileSync(join(process.cwd(), 'public', file));
  const jsonLength = glb.readUInt32LE(12);
  const gltf = JSON.parse(glb.toString('utf8', 20, 20 + jsonLength)) as Gltf;
  delete gltf.images;
  delete gltf.textures;
  delete gltf.samplers;
  const text = JSON.stringify(gltf, (key, value) =>
    /Texture$/.test(key) ? undefined : value
  );
  const json = Buffer.from(text.padEnd(Math.ceil(text.length / 4) * 4));
  const rest = glb.subarray(20 + jsonLength);
  const header = Buffer.from(glb.subarray(0, 20));
  header.writeUInt32LE(20 + json.length + rest.length, 8);
  header.writeUInt32LE(json.length, 12);
  const whole = Buffer.concat([header, json, rest]);
  const data = new ArrayBuffer(whole.length);
  new Uint8Array(data).set(whole);
  return (await new GLTFLoader().parseAsync(data, '')).scene;
}
