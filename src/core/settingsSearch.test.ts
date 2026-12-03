import test from 'node:test';
import assert from 'node:assert/strict';
import { searchSettings } from './settingsSearch';

test('settings search locates relevant settings pages by keyword', () => {
  const blurHits = searchSettings('blur');
  assert.ok(blurHits.some((s) => s.id === 'blur' && s.page === 'settings' && s.tab === 'appearance'));

  const eqHits = searchSettings('equalizer');
  assert.ok(eqHits.some((s) => s.id === 'audio-mixer' && s.page === 'audiolab'));

  const shuffleHits = searchSettings('smart shuffle');
  assert.ok(shuffleHits.some((s) => s.id === 'smart-shuffle' && s.tab === 'playback'));

  const discordHits = searchSettings('discord');
  assert.ok(discordHits.some((s) => s.id === 'discord-rpc' && s.tab === 'discord'));

  const mprisHits = searchSettings('mpris');
  assert.ok(mprisHits.some((s) => s.id === 'desktop-integration' && s.tab === 'desktop'));

  const backupHits = searchSettings('backup');
  assert.ok(backupHits.some((s) => s.id === 'backup' && s.tab === 'backup'));

  assert.deepEqual(searchSettings('   '), []);
});
