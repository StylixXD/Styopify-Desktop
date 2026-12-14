import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BUILTIN_DISCORD_PRESETS,
  formatDiscordTemplate,
  isPublicHttpUrl,
  isValidDiscordAssetKey,
  mapDiscordActivityTypeCode,
  renderDiscordActivityConfig,
} from './discordPresets';

test('formatDiscordTemplate interpolates rich metadata variables and redacts local file paths', () => {
  const rendered = formatDiscordTemplate(
    '{title} — {artist} [{genre}, {year}, {duration}] ({provider})',
    {
      title: 'Midnight City',
      artist: 'M83',
      album: "Hurry Up, We're Dreaming",
      genre: 'Synthpop',
      year: 2011,
      durationSec: 243,
      positionSec: 30,
      isPlaying: true,
      sourceType: 'online',
      providerId: 'ytmusic',
    }
  );
  assert.equal(rendered, 'Midnight City — M83 [Synthpop, 2011, 4:03] (YouTube Music)');

  const pathLeaked = formatDiscordTemplate(
    '{title} — {artist}',
    {
      title: 'C:\\Users\\SecretUser\\Music\\demo.mp3',
      artist: '/home/secret/Audio/artist.flac',
      album: 'Album',
      durationSec: 120,
      positionSec: 0,
      isPlaying: true,
      sourceType: 'local',
    },
    true
  );
  assert.equal(pathLeaked.includes('SecretUser'), false);
  assert.equal(pathLeaked.includes('/home/secret'), false);
  assert.ok(pathLeaked.includes('[local file]'));
});

test('renderDiscordActivityConfig enforces privacy mode, URL safety, asset keys, and activity type mapping', () => {
  assert.equal(mapDiscordActivityTypeCode('listening'), 2);
  assert.equal(mapDiscordActivityTypeCode('playing'), 0);
  assert.equal(mapDiscordActivityTypeCode('watching'), 3);
  assert.equal(mapDiscordActivityTypeCode('competing'), 5);

  assert.equal(isPublicHttpUrl('https://music.youtube.com/watch?v=123'), true);
  assert.equal(isPublicHttpUrl('http://127.0.0.1:3000/art.png'), false);
  assert.equal(isPublicHttpUrl('javascript:alert(1)'), false);
  assert.equal(isValidDiscordAssetKey('styopify_badge_1'), true);
  assert.equal(isValidDiscordAssetKey('invalid spaces!'), false);

  const priv = renderDiscordActivityConfig(
    {
      title: 'Private Song',
      artist: 'Secret Artist',
      album: 'Secret Album',
      durationSec: 200,
      positionSec: 45,
      isPlaying: true,
      artworkUrl: 'https://i.ytimg.com/vi/abc/hqdefault.jpg',
    },
    { privacyMode: true, showTimestamps: true, showButtons: true, button1Label: 'Link', button1Url: 'https://github.com/StylixXD/Styopify-Desktop' }
  );
  assert.equal(priv.details, 'Listening to music');
  assert.equal(priv.details.includes('Private Song'), false);
  assert.equal(priv.startTimestampSec, undefined);
  assert.equal(priv.buttons.length, 0);

  const searchBtn = renderDiscordActivityConfig(
    {
      title: 'Dekha Tumko Jabse',
      artist: 'THE 9TEEN',
      album: 'Single',
      durationSec: 112,
      positionSec: 10,
      isPlaying: true,
    },
    {
      activityType: 'watching',
      largeImageMode: 'asset-key',
      largeImageKeyOrUrl: 'custom_vinyl',
      smallImageMode: 'custom-url',
      smallImageKeyOrUrl: 'https://cdn.example.com/badge.png',
      button1Label: 'Find Track',
      button1Url: 'https://music.youtube.com/search?q={query}',
      button2Label: 'Blocked Local',
      button2Url: 'http://localhost:8080/bad',
    }
  );
  assert.equal(searchBtn.activityType, 'watching');
  assert.equal(searchBtn.largeImageKey, 'custom_vinyl');
  assert.equal(searchBtn.smallImageKey, 'https://cdn.example.com/badge.png');
  assert.equal(searchBtn.buttons.length, 1);
  assert.ok(searchBtn.buttons[0].url.includes('Dekha%20Tumko%20Jabse'));

  assert.ok(BUILTIN_DISCORD_PRESETS.length >= 4);
});
