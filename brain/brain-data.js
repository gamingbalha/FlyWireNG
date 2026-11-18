// Loads the generated brain data (data/) for Node.
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const DATA_DIR = join(ROOT, "data");

function typed(dir, name, Ctor) {
  const b = readFileSync(join(dir, name));
  return new Ctor(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
}

export function loadBrainData(dir = DATA_DIR) {
  if (!existsSync(join(dir, "meta.json")) || !existsSync(join(dir, "roles.json")))
    throw new Error(`Gehirndaten fehlen in ${dir} – siehe README (prep/fetch_data.py, build_data.py, build_roles.py)`);
  const meta = JSON.parse(readFileSync(join(dir, "meta.json"), "utf8"));
  const roles = JSON.parse(readFileSync(join(dir, "roles.json"), "utf8"));
  const net = {
    n: meta.n,
    indptr: typed(dir, "indptr.bin", Uint32Array),
    indices: typed(dir, "indices.bin", Uint32Array),
    weights: typed(dir, "weights.bin", Int16Array),
  };
  const group = typed(dir, "group.bin", Uint8Array);
  return { meta, roles, net, group };
}
