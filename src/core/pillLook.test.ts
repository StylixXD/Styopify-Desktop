import test from 'node:test';
import assert from 'node:assert/strict';
import { clampPillPosition, computePillColors, dockPillToEdge } from './pillLook';

test('computePillColors guarantees >= 4.5:1 WCAG contrast across light, dark, and mid-tone accents', () => {
  const accents = ['#D4A459', '#111116', '#7A7A7A', '#E84A5F', '#2563EB', '#FACC15', null];
  for (const accent of accents) {
    const res = computePillColors(accent);
    assert.ok(
      res.contrastRatio >= 4.5,
      `Expected contrast >= 4.5 for ${accent}, got ${res.contrastRatio} (bubble ${res.bubbleHex}, ink ${res.inkHex})`
    );
  }
  // Warm amber like the Android screenshot selects dark ink
  const amber = computePillColors('#D9A75A');
  assert.equal(amber.isDarkInk, true);
  assert.equal(amber.inkHex, '#0D0D0E');

  // Deep midnight accent selects white ink
  const midnight = computePillColors('#1A1A2E');
  assert.equal(midnight.isDarkInk, false);
  assert.equal(midnight.inkHex, '#FFFFFF');
});

test('clampPillPosition recovers off-screen coordinates after unplugging a secondary monitor', () => {
  const primary = { x: 0, y: 0, width: 1440, height: 900 };
  // Coordinates left over on a disconnected right-side 4K monitor
  const recovered = clampPillPosition({ x: 3100, y: 1200 }, { width: 380, height: 92 }, [primary], 16);
  assert.ok(recovered.x >= 16 && recovered.x <= 1440 - 380 - 16);
  assert.ok(recovered.y >= 16 && recovered.y <= 900 - 92 - 16);
  assert.equal(recovered.dockSide, 'right');
});

test('dockPillToEdge snaps cleanly to left or right edge based on screen half', () => {
  const screen = { x: 0, y: 0, width: 1440, height: 900 };
  const left = dockPillToEdge({ x: 180, y: 400 }, { width: 360, height: 88 }, screen, 16);
  assert.equal(left.dockSide, 'left');
  assert.equal(left.x, 16);

  const right = dockPillToEdge({ x: 960, y: 400 }, { width: 360, height: 88 }, screen, 16);
  assert.equal(right.dockSide, 'right');
  assert.equal(right.x, 1440 - 360 - 16);
});
