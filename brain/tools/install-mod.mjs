// Copies the BeamNG mod into the BeamNG user mods folder (unpacked).
//   node brain/tools/install-mod.mjs [--target <BeamNG user folder>]
import { cpSync, rmSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "../brain-data.js";

const i = process.argv.indexOf("--target");
const user = i > 0 ? process.argv[i + 1] : join(process.env.LOCALAPPDATA || "", "BeamNG", "BeamNG.drive", "current");
if (!existsSync(user)) {
  console.error(`BeamNG-Benutzerordner nicht gefunden: ${user}\nBitte mit --target <Ordner> angeben.`);
  process.exit(1);
}
const dest = join(user, "mods", "unpacked", "flybrain");
mkdirSync(join(user, "mods", "unpacked"), { recursive: true });
rmSync(dest, { recursive: true, force: true }); // only our own mod folder
cpSync(join(ROOT, "beamng-mod", "flybrain"), dest, { recursive: true });
console.log(`Mod installiert: ${dest}`);
