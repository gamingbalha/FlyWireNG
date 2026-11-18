import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

export const DATA_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "data");
export const hasRealData = () => existsSync(join(DATA_DIR, "meta.json"));

function typed(name, Ctor) {
  const b = readFileSync(join(DATA_DIR, name));
  return new Ctor(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
}

export function loadRealBrain() {
  const meta = JSON.parse(readFileSync(join(DATA_DIR, "meta.json"), "utf8"));
  return {
    meta,
    net: {
      n: meta.n,
      indptr: typed("indptr.bin", Uint32Array),
      indices: typed("indices.bin", Uint32Array),
      weights: typed("weights.bin", Int16Array),
    },
    group: typed("group.bin", Uint8Array),
  };
}

export function smallNet(edges, n) {
  edges = [...edges].sort((a, b) => a[0] - b[0]);
  const indptr = new Uint32Array(n + 1);
  for (const [pre] of edges) indptr[pre + 1]++;
  for (let i = 0; i < n; i++) indptr[i + 1] += indptr[i];
  return {
    n,
    indptr,
    indices: Uint32Array.from(edges.map((e) => e[1])),
    weights: Int16Array.from(edges.map((e) => e[2])),
  };
}

export function randomNet(n, fanout, seed = 7) {
  let s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) >>> 0) / 4294967296);
  const edges = [];
  for (let i = 0; i < n; i++)
    for (let k = 0; k < fanout; k++) edges.push([i, Math.floor(rnd() * n), Math.floor(5 + rnd() * 20) * (rnd() < 0.3 ? -1 : 1)]);
  return smallNet(edges, n);
}
