import test from 'node:test';
import assert from 'node:assert/strict';
import { paletteFromAccent, extractCoverPaletteFromPixels } from './coverPalette';

function px(r: number, g: number, b: number, count = 16): number[] {
  const out: number[] = [];
  for (let i = 0; i < count; i++) out.push(r, g, b, 255);
  return out;
}

test('paletteFromAccent always returns usable, opaque hex tones', () => {
  const palette = paletteFromAccent('#38bdf8');
  for (const value of [palette.dominant, palette.vibrant, palette.highlight, palette.deep, palette.border]) {
    assert.match(value, /^#[0-9a-f]{6}$/);
  }
  assert.equal(palette.fromArtwork, false);
});

test('extractCoverPaletteFromPixels is deterministic and keeps the deep tone dark', () => {
  const pixels = [...px(220, 30, 60), ...px(30, 40, 200, 32), ...px(30, 30, 30, 8)];
  const a = extractCoverPaletteFromPixels(pixels, '#e4e4e7');
  const b = extractCoverPaletteFromPixels(pixels, '#e4e4e7');
  assert.deepEqual(a, b);
  assert.equal(a.fromArtwork, true);
  const deep = parseInt(a.deep.slice(1, 3), 16);
  assert.ok(deep < 120, `expected a dark deep tone, got ${a.deep}`);
});

test('extractCoverPaletteFromPixels falls back safely for empty pixel data', () => {
  const palette = extractCoverPaletteFromPixels([], '#a78bfa');
  assert.equal(palette.fromArtwork, false);
  assert.match(palette.vibrant, /^#[0-9a-f]{6}$/);
});
