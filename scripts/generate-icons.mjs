import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function buildIcoFromPngs(pngEntries) {
  const count = pngEntries.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(count, 4);

  const dir = Buffer.alloc(count * 16);
  let offset = 6 + count * 16;

  for (let i = 0; i < count; i++) {
    const { size, buf } = pngEntries[i];
    const entryOffset = i * 16;
    dir[entryOffset] = size >= 256 ? 0 : size;
    dir[entryOffset + 1] = size >= 256 ? 0 : size;
    dir[entryOffset + 2] = 0;
    dir[entryOffset + 3] = 0;
    dir.writeUInt16LE(1, entryOffset + 4);
    dir.writeUInt16LE(32, entryOffset + 6);
    dir.writeUInt32LE(buf.length, entryOffset + 8);
    dir.writeUInt32LE(offset, entryOffset + 12);
    offset += buf.length;
  }

  return Buffer.concat([header, dir, ...pngEntries.map((entry) => entry.buf)]);
}

function renderPng(sourceFile, targetFile, size) {
  execFileSync(
    'ffmpeg',
    [
      '-loglevel',
      'error',
      '-y',
      '-i',
      sourceFile,
      '-vf',
      `scale=${size}:${size}:force_original_aspect_ratio=decrease,pad=${size}:${size}:(ow-iw)/2:(oh-ih)/2:color=black@0`,
      '-frames:v',
      '1',
      '-pix_fmt',
      'rgba',
      targetFile,
    ],
    { stdio: 'pipe' }
  );
}

const ROOT = process.cwd();
const buildDir = path.resolve(ROOT, 'build');
const iconsDir = path.join(buildDir, 'icons');
const publicDir = path.resolve(ROOT, 'public');
const masterSource = path.resolve(ROOT, 'assets', 'logo', 'styopify-logo.png');

if (!fs.existsSync(masterSource)) {
  throw new Error(`Icon master not found: ${masterSource}`);
}

fs.mkdirSync(iconsDir, { recursive: true });

const sizes = [16, 32, 48, 64, 128, 256, 512, 1024];
const generated = new Map();

for (const size of sizes) {
  const target = path.join(iconsDir, `${size}x${size}.png`);
  renderPng(masterSource, target, size);
  generated.set(size, fs.readFileSync(target));
}

fs.writeFileSync(path.join(buildDir, 'icon.png'), generated.get(512));

const ico = buildIcoFromPngs(
  [16, 32, 48, 64, 128, 256].map((size) => ({ size, buf: generated.get(size) }))
);
fs.writeFileSync(path.join(buildDir, 'icon.ico'), ico);
fs.writeFileSync(path.join(publicDir, 'favicon.ico'), ico);

console.log(`Generated Styopify icon assets (${sizes.join(', ')}px + ICO).`);
