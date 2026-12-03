import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS, type AppSettings } from './types';
import { SettingsPersistenceController } from './settingsStore';

test('SettingsPersistenceController preserves all 7 regression settings across rapid edits, navigation patches, and reload', async () => {
  // Simulated persistent SQLite key/value table
  const persistedDb: Record<string, unknown> = {};
  const readFromDb = (): AppSettings => ({ ...DEFAULT_SETTINGS, ...persistedDb } as AppSettings);

  let patchDelayMs = 25;
  let calls = 0;

  const controller = new SettingsPersistenceController(readFromDb(), {
    savePatch: async (patch) => {
      calls += 1;
      const delay = patchDelayMs;
      await new Promise((r) => setTimeout(r, delay));
      for (const [k, v] of Object.entries(patch)) {
        if (v !== undefined) persistedDb[k] = v;
      }
      return readFromDb();
    },
  });

  // Fire all 7 required regression updates rapidly (simulating slider drags + switches + nav)
  void controller.applyPatch({ smartShuffleStrength: 0.75 });
  void controller.applyPatch({ smartShuffleStrength: 0.8 });
  void controller.applyPatch({ smartShuffleStrength: 0.85 });
  void controller.applyPatch({ smartShuffleArtistDiversity: true });
  void controller.applyPatch({ smartShuffleAlbumDiversity: false });
  void controller.applyPatch({ transitionMode: 'crossmix' });
  void controller.applyPatch({ streamFailureTimeoutSec: 12 });
  void controller.applyPatch({ streamBitrateKbps: 320 });
  void controller.applyPatch({ floatingLyricsEnabled: true });

  // Simulate navigating away through multiple pages right away (concurrent lastActivePage writes)
  void controller.applyPatch({ lastActivePage: 'audiolab' });
  void controller.applyPatch({ lastActivePage: 'search' });
  await controller.applyPatch({ lastActivePage: 'settings' });

  const live = controller.getSnapshot();
  assert.equal(live.smartShuffleStrength, 0.85);
  assert.equal(live.smartShuffleArtistDiversity, true);
  assert.equal(live.smartShuffleAlbumDiversity, false);
  assert.equal(live.transitionMode, 'crossmix');
  assert.equal(live.streamFailureTimeoutSec, 12);
  assert.equal(live.streamBitrateKbps, 320);
  assert.equal(live.floatingLyricsEnabled, true);
  assert.ok(calls <= 3, `Expected rapid edits to coalesce into <=3 writes, got ${calls}`);

  // Simulate full application restart reading cleanly from SQLite
  patchDelayMs = 1;
  const restarted = new SettingsPersistenceController(readFromDb(), {
    savePatch: async (patch) => {
      Object.assign(persistedDb, patch);
      return readFromDb();
    },
  });
  const afterRestart = restarted.getSnapshot();
  assert.equal(afterRestart.smartShuffleStrength, 0.85);
  assert.equal(afterRestart.smartShuffleArtistDiversity, true);
  assert.equal(afterRestart.smartShuffleAlbumDiversity, false);
  assert.equal(afterRestart.transitionMode, 'crossmix');
  assert.equal(afterRestart.streamFailureTimeoutSec, 12);
  assert.equal(afterRestart.streamBitrateKbps, 320);
  assert.equal(afterRestart.floatingLyricsEnabled, true);
});

test('SettingsPersistenceController never lets an in-flight older server response overwrite a newer local edit', async () => {
  const persistedDb: Record<string, unknown> = { smartShuffleStrength: 0.7 };
  let releaseFirst!: () => void;
  let firstRequestStarted = false;

  const controller = new SettingsPersistenceController(
    { ...DEFAULT_SETTINGS, ...persistedDb } as AppSettings,
    {
      savePatch: async (patch) => {
        if (!firstRequestStarted) {
          firstRequestStarted = true;
          await new Promise<void>((resolve) => {
            releaseFirst = resolve;
          });
        }
        Object.assign(persistedDb, patch);
        return { ...DEFAULT_SETTINGS, ...persistedDb } as AppSettings;
      },
    }
  );

  // Start first slow write (75%)
  const p1 = controller.applyPatch({ smartShuffleStrength: 0.75 });
  // While first write is still in flight, user changes it to 90%
  const p2 = controller.applyPatch({ smartShuffleStrength: 0.9, smartShuffleAlbumDiversity: false });

  assert.equal(controller.getSnapshot().smartShuffleStrength, 0.9);
  assert.equal(controller.getSnapshot().smartShuffleAlbumDiversity, false);

  // First slow response finally finishes (carrying 0.75)
  releaseFirst();
  await Promise.all([p1, p2]);

  // Final authoritative state MUST still be 0.9 and false!
  assert.equal(controller.getSnapshot().smartShuffleStrength, 0.9);
  assert.equal(controller.getSnapshot().smartShuffleAlbumDiversity, false);
  assert.equal(persistedDb.smartShuffleStrength, 0.9);
  assert.equal(persistedDb.smartShuffleAlbumDiversity, false);
});
