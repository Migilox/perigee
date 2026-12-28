import fs from "node:fs";
import path from "node:path";

const assets = [
  "public/og/perigee-x-game-5d.png",
  "public/og/prg-token-card-5d.png",
];

for (const rel of assets) {
  const b64Path = rel + ".b64";
  if (!fs.existsSync(b64Path)) {
    console.error("Missing " + b64Path);
    process.exit(1);
  }
  const buf = Buffer.from(fs.readFileSync(b64Path, "utf8").replace(/\s+/g, ""), "base64");
  const isPng =
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47;
  if (!isPng) {
    console.error("Decoded file is not a PNG: " + rel);
    process.exit(1);
  }
  fs.mkdirSync(path.dirname(rel), { recursive: true });
  fs.writeFileSync(rel, buf);
  console.log("Restored " + rel + " (" + buf.length + " bytes)");
}
