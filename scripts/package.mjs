// Production packaging: zips dist/ into a store-ready artifact with a size report.
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { deflateRawSync } from 'node:zlib';
import { join } from 'node:path';

const distDir = 'dist';

// Version-aware artifact name from the shipped manifest.
const manifest = JSON.parse(await readFile(join(distDir, 'manifest.json'), 'utf8'));
const version = /** @type {string} */ (manifest.version);

const entries = await readdir(distDir, { withFileTypes: true });
const files = entries.filter((e) => e.isFile()).map((e) => e.name).sort();

// Minimal ZIP (store local headers, deflate-8 payloads) — no dependency needed for one artifact.
const crcTable = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
const crc32 = (buf) => {
  let c = 0 ^ -1;
  for (const b of buf) c = (c >>> 8) ^ crcTable[(c ^ b) & 0xff];
  return (c ^ -1) >>> 0;
};

const locals = [];
const centrals = [];
let offset = 0;
for (const name of files) {
  const data = await readFile(join(distDir, name));
  const comp = deflateRawSync(data, { level: 9 });
  const nameB = Buffer.from(name);
  const crc = crc32(data);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(0x0800, 6); // UTF-8 names
  local.writeUInt16LE(8, 8); // deflate
  local.writeUInt16LE(0, 10);
  local.writeUInt16LE(0, 12);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(comp.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(nameB.length, 26);
  local.writeUInt16LE(0, 28);
  locals.push(local, nameB, comp);

  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(0x0800, 8);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(comp.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(nameB.length, 28);
  central.writeUInt32LE(offset, 42);
  centrals.push(central, nameB);
  offset += local.length + nameB.length + comp.length;
}

const centralSize = centrals.reduce((n, b) => n + b.length, 0);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0);
end.writeUInt16LE(files.length, 8);
end.writeUInt16LE(files.length, 10);
end.writeUInt32LE(centralSize, 12);
end.writeUInt32LE(offset, 16);

const releaseDir = join('release', `v${version}`);
await mkdir(releaseDir, { recursive: true });
const zipName = `distill-${version}.zip`;
const zipPath = join(releaseDir, zipName);
const zip = Buffer.concat([...locals, ...centrals, end]);
await writeFile(zipPath, zip);

const sha = createHash('sha256').update(zip).digest('hex');
await writeFile(join(releaseDir, `${zipName}.sha256`), `${sha}  ${zipName}\n`);
console.log(`packaged ${files.length} files -> ${zipPath}`);
console.log(`zip size ${zip.length} B, sha256:${sha}`);
let totalRaw = 0;
for (const f of files) {
  const s = await stat(join(distDir, f));
  totalRaw += s.size;
}
console.log(`dist raw total ${totalRaw} B`);
