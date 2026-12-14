import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import {
  parsePodcastDurationSec,
  parsePodcastFeedXml,
  sanitizeFeedText,
} from './podcastParser.ts';
import {
  buildTasteSeedQueries,
  deduplicateDiscoverSections,
} from './homeDiscoverEngine.ts';
import { assertSafePublicHttpUrl } from '../server/providers/podcasts.ts';
import {
  getPodcastShowDetail,
  runMigrations,
  savePodcastEpisodeProgress,
  setPodcastDownloadState,
  upsertPodcastShowAndEpisodes,
} from '../server/db.ts';
import type { DiscoverSection, ListeningStats, Track } from './types.ts';

test('parsePodcastFeedXml parses RSS 2.0 metadata, enclosures, durations, and blocks XXE', () => {
  const sampleRss = `<?xml version="1.0" encoding="UTF-8"?>
  <rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
    <channel>
      <title>Systems &amp; Sound</title>
      <itunes:author>Dev Audio Collective</itunes:author>
      <description><![CDATA[<p>Weekly engineering</p><script>alert(1)</script> deep dives.]]></description>
      <itunes:image href="https://example.com/art.jpg" />
      <itunes:category text="Technology" />
      <item>
        <guid>ep-102</guid>
        <title>Audio Pipelines 102</title>
        <pubDate>Tue, 01 Dec 2026 10:00:00 GMT</pubDate>
        <itunes:duration>1:02:05</itunes:duration>
        <itunes:episode>102</itunes:episode>
        <itunes:season>2</itunes:season>
        <enclosure url="https://cdn.example.com/ep102.mp3" length="42000000" type="audio/mpeg" />
      </item>
      <item>
        <guid>ep-101</guid>
        <title>Low Latency Streaming</title>
        <pubDate>Tue, 24 Nov 2026 10:00:00 GMT</pubDate>
        <itunes:duration>45:30</itunes:duration>
        <enclosure url="https://cdn.example.com/ep101.m4a" type="audio/mp4" />
      </item>
    </channel>
  </rss>`;

  const parsed = parsePodcastFeedXml(sampleRss, 'https://example.com/feed.xml');
  assert.equal(parsed.title, 'Systems & Sound');
  assert.equal(parsed.author, 'Dev Audio Collective');
  assert.ok(!parsed.descriptionText.includes('<script>'));
  assert.equal(parsed.episodes.length, 2);
  assert.equal(parsed.episodes[0].guid, 'ep-102');
  assert.equal(parsed.episodes[0].durationSec, 3725);
  assert.equal(parsed.episodes[0].seasonNumber, 2);
  assert.equal(parsed.episodes[1].durationSec, 2730);

  assert.equal(parsePodcastDurationSec('1234'), 1234);
  assert.equal(parsePodcastDurationSec('12:05'), 725);
  assert.ok(!sanitizeFeedText('<b>Hello</b><script>xss()</script>').includes('xss'));

  assert.throws(() => {
    parsePodcastFeedXml('<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><rss><channel></channel></rss>', 'https://bad.test');
  }, /DOCTYPE|ENTITY/i);
});

test('SQLite podcast upsert preserves episode resume progress & local download records across refreshes', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'styopify-pod-test-'));
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('PRAGMA foreign_keys = ON;');
    runMigrations(db);

    const xmlV1 = `<rss version="2.0"><channel><title>Signal Podcast</title>
      <item><guid>ep-1</guid><title>Episode 1</title><pubDate>Mon, 01 Dec 2026 09:00:00 GMT</pubDate>
      <enclosure url="https://cdn.example.com/1.mp3" type="audio/mpeg" /></item>
    </channel></rss>`;
    const parsedV1 = parsePodcastFeedXml(xmlV1, 'https://feeds.example.com/signal.xml');
    const first = upsertPodcastShowAndEpisodes(db, parsedV1, { followed: true, etag: '"v1"' });
    assert.equal(first.newEpisodesCount, 1);

    const detail1 = getPodcastShowDetail(db, first.showId, 40, 0);
    assert.equal(detail1.episodes.length, 1);
    const ep1Id = detail1.episodes[0].id;

    // Save resume progress & local file download status
    savePodcastEpisodeProgress(db, ep1Id, 342.5, false);
    const dummyAudio = path.join(tmpDir, 'ep1.mp3');
    fs.writeFileSync(dummyAudio, 'id3-audio');
    setPodcastDownloadState(db, ep1Id, {
      status: 'completed',
      progressPct: 100,
      filePath: dummyAudio,
      fileSizeBytes: 9,
    });

    // Feed refresh adds ep-2 & updates ep-1 title
    const xmlV2 = `<rss version="2.0"><channel><title>Signal Podcast Updated</title>
      <item><guid>ep-2</guid><title>Episode 2</title><pubDate>Mon, 08 Dec 2026 09:00:00 GMT</pubDate>
      <enclosure url="https://cdn.example.com/2.mp3" type="audio/mpeg" /></item>
      <item><guid>ep-1</guid><title>Episode 1 (Remastered)</title><pubDate>Mon, 01 Dec 2026 09:00:00 GMT</pubDate>
      <enclosure url="https://cdn.example.com/1.mp3" type="audio/mpeg" /></item>
    </channel></rss>`;
    const parsedV2 = parsePodcastFeedXml(xmlV2, 'https://feeds.example.com/signal.xml');
    const second = upsertPodcastShowAndEpisodes(db, parsedV2, { etag: '"v2"' });
    assert.equal(second.newEpisodesCount, 1);

    const detail2 = getPodcastShowDetail(db, first.showId, 40, 0);
    assert.equal(detail2.totalEpisodes, 2);
    const ep1After = detail2.episodes.find((e) => e.id === ep1Id)!;
    assert.equal(ep1After.title, 'Episode 1 (Remastered)');
    assert.equal(ep1After.resumePosSec, 342.5);
    assert.equal(ep1After.downloaded, true);
    db.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('homeDiscoverEngine derives honest taste seeds and deduplicates shelves without fabrication', () => {
  const emptyStats: ListeningStats = {
    totalPlays: 0,
    totalListenedSec: 0,
    uniqueTracksPlayed: 0,
    topTracks: [],
    topArtists: [],
    recentEvents: [],
  };
  assert.deepEqual(buildTasteSeedQueries([], emptyStats), []);

  const tracks: Track[] = [
    {
      id: 't1',
      title: 'Midnight City',
      artist: 'M83',
      album: 'Hurry Up',
      genre: 'Synthwave',
      year: 2011,
      durationSec: 244,
      filePath: 'a.mp3',
      format: 'MP3',
      sampleRate: 44100,
      bitrate: 320000,
      fileSize: 9000000,
      artworkUrl: '',
      accentColor: '#fff',
      liked: true,
      playCount: 6,
      addedAt: '2026-01-01',
      lastPlayedAt: null,
      lyricsRaw: '',
      lyricsProvider: 'Local LRC',
      lyricsOffsetMs: 0,
      sourceType: 'local',
      missing: false,
    },
  ];
  const seeds = buildTasteSeedQueries(tracks, emptyStats);
  assert.equal(seeds[0].kind, 'artist');
  assert.equal(seeds[0].label, 'M83');
  assert.equal(seeds[1].kind, 'genre');
  assert.equal(seeds[1].label, 'Synthwave');

  const rawSections: DiscoverSection[] = [
    {
      id: 'personal-1',
      title: 'Inspired',
      provider: 'ytmusic',
      items: [
        { id: '1', provider: 'ytmusic', kind: 'song', title: 'Track X', artist: 'A', album: 'B', durationSec: 180, artworkUrl: '', videoId: 'vid1', streamable: true },
        { id: '2', provider: 'ytmusic', kind: 'song', title: 'Track X (Live)', artist: 'A', album: 'B', durationSec: 180, artworkUrl: '', videoId: 'vid1', streamable: true },
      ],
    },
    {
      id: 'personal-2',
      title: 'Duplicate Shelf',
      provider: 'jiosaavn',
      items: [
        { id: '3', provider: 'jiosaavn', kind: 'song', title: 'Track X', artist: 'A', album: 'B', durationSec: 180, artworkUrl: '', videoId: 'vid1', streamable: true },
      ],
    },
  ];
  const deduped = deduplicateDiscoverSections(rawSections);
  assert.equal(deduped.length, 1);
  assert.equal(deduped[0].items.length, 1);
});

test('podcast fetcher SSRF guard blocks localhost, loopback, link-local metadata, and non-HTTP schemes', async () => {
  await assert.rejects(() => assertSafePublicHttpUrl('http://127.0.0.1/feed.xml'));
  await assert.rejects(() => assertSafePublicHttpUrl('http://localhost:3000/secret'));
  await assert.rejects(() => assertSafePublicHttpUrl('http://169.254.169.254/latest/meta-data/'));
  await assert.rejects(() => assertSafePublicHttpUrl('http://10.0.0.1/feed'));
  await assert.rejects(() => assertSafePublicHttpUrl('file:///etc/passwd'));
});
