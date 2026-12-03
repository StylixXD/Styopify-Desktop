import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAudioscrobblerSignatureBase,
  parseDurationTextToSec,
  parseInnerTubeHomeFeed,
  parseInnerTubeSearch,
  parseInnerTubeSuggestions,
  parseJioSaavnSearchResults,
  parseTtmlToLrc,
} from './providerParsers';
import { MEDIA_STREAM_HOSTS, UPSTREAM_PROVIDER_HOSTS, validateSafeExternalUrl } from './securityLogic';

test('parseDurationTextToSec handles mm:ss and hh:mm:ss cleanly', () => {
  assert.equal(parseDurationTextToSec('3:45'), 225);
  assert.equal(parseDurationTextToSec('1:02:10'), 3730);
  assert.equal(parseDurationTextToSec('invalid'), 0);
});

test('parseInnerTubeHomeFeed extracts shelves and streamable items', () => {
  const sample = {
    contents: {
      singleColumnBrowseResultsRenderer: {
        tabs: [
          {
            tabRenderer: {
              content: {
                sectionListRenderer: {
                  contents: [
                    {
                      musicCarouselShelfRenderer: {
                        header: {
                          musicCarouselShelfBasicHeaderRenderer: {
                            title: { runs: [{ text: 'Quick picks' }] },
                            strapline: { runs: [{ text: 'START RADIO FROM A SONG' }] },
                          },
                        },
                        contents: [
                          {
                            musicResponsiveListItemRenderer: {
                              playlistItemData: { videoId: 'dQw4w9WgXcQ' },
                              flexColumns: [
                                {
                                  musicResponsiveListItemFlexColumnRenderer: {
                                    text: { runs: [{ text: 'Around the World' }] },
                                  },
                                },
                                {
                                  musicResponsiveListItemFlexColumnRenderer: {
                                    text: { runs: [{ text: 'Daft Punk' }, { text: ' • ' }, { text: 'Homework' }] },
                                  },
                                },
                              ],
                              fixedColumns: [
                                {
                                  musicResponsiveListItemFixedColumnRenderer: {
                                    text: { runs: [{ text: '7:09' }] },
                                  },
                                },
                              ],
                              thumbnail: {
                                musicThumbnailRenderer: {
                                  thumbnail: {
                                    thumbnails: [{ url: 'https://lh3.googleusercontent.com/thumb.jpg', width: 544 }],
                                  },
                                },
                              },
                            },
                          },
                        ],
                      },
                    },
                  ],
                },
              },
            },
          },
        ],
      },
    },
  };

  const sections = parseInnerTubeHomeFeed(sample);
  assert.equal(sections.length, 1);
  assert.equal(sections[0].title, 'Quick picks');
  assert.equal(sections[0].items.length, 1);
  assert.equal(sections[0].items[0].videoId, 'dQw4w9WgXcQ');
  assert.equal(sections[0].items[0].artist, 'Daft Punk');
  assert.equal(sections[0].items[0].durationSec, 429);
  assert.equal(sections[0].items[0].streamable, true);
});

test('parseInnerTubeSearch & parseInnerTubeSuggestions parse real payload shapes', () => {
  const suggestions = parseInnerTubeSuggestions({
    contents: [
      {
        searchSuggestionsSectionRenderer: {
          contents: [
            { searchSuggestionRenderer: { suggestion: { runs: [{ text: 'daft punk' }] } } },
            { searchSuggestionRenderer: { suggestion: { runs: [{ text: 'daft punk ' }, { text: 'discovery' }] } } },
          ],
        },
      },
    ],
  });
  assert.deepEqual(suggestions, ['daft punk', 'daft punk discovery']);

  const items = parseInnerTubeSearch({
    contents: [
      {
        musicResponsiveListItemRenderer: {
          navigationEndpoint: { browseEndpoint: { browseId: 'MPREb_12345' } },
          flexColumns: [
            { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Discovery' }] } } },
            { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Album' }, { text: ' • ' }, { text: 'Daft Punk' }] } } },
          ],
        },
      },
    ],
  });
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, 'album');
  assert.equal(items[0].browseId, 'MPREb_12345');
  assert.equal(items[0].streamable, false);
});

test('parseJioSaavnSearchResults decodes entities and flags 320 kbps AAC streams', () => {
  const parsed = parseJioSaavnSearchResults({
    results: [
      {
        id: 'abc123',
        title: 'Tum Hi Ho &amp; Reprise',
        image: 'https://c.saavncdn.com/123/art-150x150.jpg',
        more_info: {
          album: 'Aashiqui 2',
          duration: '262',
          '320kbps': 'true',
          encrypted_media_url: 'ID2ieOjCrwfgWvL5sXl4B1ImC5QfbsDy',
          artistMap: { primary_artists: [{ name: 'Arijit Singh' }] },
        },
      },
    ],
  });

  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].title, 'Tum Hi Ho & Reprise');
  assert.equal(parsed[0].artist, 'Arijit Singh');
  assert.equal(parsed[0].qualityLabel, 'AAC 320 kbps');
  assert.equal(parsed[0].artworkUrl.includes('500x500'), true);
  assert.equal(parsed[0].streamable, true);

  const singerRoleParsed = parseJioSaavnSearchResults({
    results: [
      {
        id: 'xyz789',
        title: 'Voh Dekhnay Mein',
        subtitle: 'Some Compilation Album',
        more_info: {
          duration: '272',
          encrypted_media_url: 'ID2ieOjCrwfgWvL5sXl4B1ImC5QfbsDy',
          artistMap: {
            primary_artists: [],
            featured_artists: [],
            artists: [
              { name: 'Aditi Rao Hydari', role: 'starring' },
              { name: 'Ali Zafar', role: 'singer' },
            ],
          },
        },
      },
    ],
  });
  assert.equal(singerRoleParsed[0].artist, 'Ali Zafar');
});

test('parseTtmlToLrc converts word-timed TTML into Enhanced LRC', () => {
  const ttml = `
    <tt><body><div>
      <p begin="00:12.400" end="00:15.000">
        <span begin="00:12.400">Hello</span>
        <span begin="00:13.100">world</span>
      </p>
    </div></body></tt>
  `;
  const res = parseTtmlToLrc(ttml);
  assert.equal(res.wordSynced, true);
  assert.equal(res.lrc.includes('[00:12.40]<00:12.40>Hello <00:13.10>world'), true);
});

test('buildAudioscrobblerSignatureBase sorts params alphabetically and excludes format/callback', () => {
  const base = buildAudioscrobblerSignatureBase(
    {
      track: 'One More Time',
      artist: 'Daft Punk',
      method: 'track.scrobble',
      api_key: 'KEY123',
      format: 'json',
      callback: 'ignored',
    },
    'SECRET456'
  );
  assert.equal(base, 'api_keyKEY123artistDaft Punkmethodtrack.scrobbletrackOne More TimeSECRET456');
});

test('SSRF allowlists allow upstream provider hosts and reject private/unlisted hosts', () => {
  assert.equal(validateSafeExternalUrl('https://music.youtube.com/youtubei/v1/browse', UPSTREAM_PROVIDER_HOSTS).ok, true);
  assert.equal(validateSafeExternalUrl('https://aac.saavncdn.com/123/test_320.mp4', MEDIA_STREAM_HOSTS).ok, true);
  assert.equal(validateSafeExternalUrl('http://169.254.169.254/latest/meta-data/', UPSTREAM_PROVIDER_HOSTS).ok, false);
  assert.equal(validateSafeExternalUrl('https://evil.example.com/stream.mp3', MEDIA_STREAM_HOSTS).ok, false);
});
