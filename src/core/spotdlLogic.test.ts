import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeStreamBitrate,
  parseSpotifyEmbedNextData,
  parseSpotifyUrl,
  parseYouTubeCookiesInput,
  parseYouTubeVideoId,
  scoreTitleArtistMatch,
} from './spotdlLogic';

test('parseSpotifyUrl supports track/album/playlist URLs, locale paths, and spotify URIs', () => {
  const track = parseSpotifyUrl('https://open.spotify.com/track/2Fxmhks0bxGSBdJ92vM42m?si=abc');
  assert.equal(track?.type, 'track');
  assert.equal(track?.id, '2Fxmhks0bxGSBdJ92vM42m');
  assert.equal(track?.embedUrl, 'https://open.spotify.com/embed/track/2Fxmhks0bxGSBdJ92vM42m');

  const intlPl = parseSpotifyUrl('https://open.spotify.com/intl-en/playlist/37i9dQZF1DXcBWIGoYBM5M');
  assert.equal(intlPl?.type, 'playlist');
  assert.equal(intlPl?.id, '37i9dQZF1DXcBWIGoYBM5M');

  const uri = parseSpotifyUrl('spotify:album:4m2880jivSbbyEGAKfITCa');
  assert.equal(uri?.type, 'album');
  assert.equal(uri?.id, '4m2880jivSbbyEGAKfITCa');

  // Rejects non-Spotify URLs
  assert.equal(parseSpotifyUrl('https://evil.example.com/track/2Fxmhks0bxGSBdJ92vM42m'), null);
});

test('parseYouTubeVideoId handles standard watch, music, short, and bare video IDs', () => {
  assert.equal(parseYouTubeVideoId('https://music.youtube.com/watch?v=4D7u5KF7SP8&list=RD'), '4D7u5KF7SP8');
  assert.equal(parseYouTubeVideoId('https://youtu.be/4D7u5KF7SP8'), '4D7u5KF7SP8');
  assert.equal(parseYouTubeVideoId('4D7u5KF7SP8'), '4D7u5KF7SP8');
  assert.equal(parseYouTubeVideoId('not a url or id'), null);
});

test('parseSpotifyEmbedNextData extracts track and playlist items accurately', () => {
  const trackRes = parseSpotifyEmbedNextData(
    {
      props: {
        pageProps: {
          state: {
            data: {
              entity: {
                id: '2Fxmhks0bxGSBdJ92vM42m',
                uri: 'spotify:track:2Fxmhks0bxGSBdJ92vM42m',
                name: 'bad guy',
                artists: [{ name: 'Billie Eilish' }],
                duration: 194087,
                visualIdentity: { image: [{ url: 'https://i.scdn.co/image/test' }] },
              },
            },
          },
        },
      },
    },
    'track'
  );
  assert.equal(trackRes.items.length, 1);
  assert.equal(trackRes.items[0].title, 'bad guy');
  assert.equal(trackRes.items[0].artist, 'Billie Eilish');
  assert.equal(trackRes.items[0].durationSec, 194);

  const plRes = parseSpotifyEmbedNextData(
    {
      props: {
        pageProps: {
          state: {
            data: {
              entity: {
                name: 'Top Hits',
                trackList: [
                  { uri: 'spotify:track:abc123456789', title: 'Get Lucky', subtitle: 'Daft Punk', duration: 248000 },
                ],
              },
            },
          },
        },
      },
    },
    'playlist'
  );
  assert.equal(plRes.collectionTitle, 'Top Hits');
  assert.equal(plRes.items.length, 1);
  assert.equal(plRes.items[0].artist, 'Daft Punk');
});

test('parseYouTubeCookiesInput parses Netscape & header cookies, filters domains, and prevents CRLF injection', () => {
  const netscape = [
    '# Netscape HTTP Cookie File',
    '.youtube.com\tTRUE\t/\tTRUE\t1893456000\tSAPISID\t12345/AbCdEf',
    '#HttpOnly_.youtube.com\tTRUE\t/\tTRUE\t1893456000\tSID\tsid_val_here',
    '.evil.com\tTRUE\t/\tTRUE\t1893456000\tSTOLEN\tshould_be_ignored',
  ].join('\n');

  const parsed = parseYouTubeCookiesInput(netscape);
  assert.equal(parsed.cookieCount, 2);
  assert.equal(parsed.sapisid, '12345/AbCdEf');
  assert.ok(parsed.cookieHeader.includes('SAPISID=12345/AbCdEf'));
  assert.ok(!parsed.cookieHeader.includes('STOLEN'));
  assert.ok(parsed.netscapeText.includes('.youtube.com\tTRUE\t/\tTRUE'));

  const header = parseYouTubeCookiesInput('Cookie: __Secure-3PAPISID=xyz999; LOGIN_INFO=abc\r\nX-Injected: 1');
  assert.equal(header.sapisid, 'xyz999');
  assert.ok(!header.cookieHeader.includes('\r'));
  assert.ok(!header.cookieHeader.includes('\n'));
});

test('normalizeStreamBitrate strictly validates 320, 246, and original', () => {
  assert.equal(normalizeStreamBitrate(320), 320);
  assert.equal(normalizeStreamBitrate(246), 246);
  assert.equal(normalizeStreamBitrate('246k'), 246);
  assert.equal(normalizeStreamBitrate('original'), 'original');
  assert.equal(normalizeStreamBitrate('9999; rm -rf /'), 320);
});

test('scoreTitleArtistMatch ranks accurate song matches higher than mismatches, wrong artists, and covers/remixes', () => {
  const exact = scoreTitleArtistMatch('Get Lucky', 'Daft Punk', 'Get Lucky (Radio Edit)', 'Daft Punk, Pharrell');
  const wrongArtist = scoreTitleArtistMatch('Get Lucky', 'Daft Punk', 'Get Lucky', 'Random Tribute Band');
  const slowedCover = scoreTitleArtistMatch('Get Lucky', 'Daft Punk', 'Get Lucky (Slowed + Reverb Cover)', 'Daft Punk');
  const mismatch = scoreTitleArtistMatch('Get Lucky', 'Daft Punk', 'Completely Different Track', 'Other Artist');
  assert.ok(exact >= 80, `Expected exact >= 80, got ${exact}`);
  assert.ok(wrongArtist < 55, `Expected wrongArtist < 55, got ${wrongArtist}`);
  assert.ok(slowedCover < exact - 20, `Expected slowedCover (${slowedCover}) much lower than exact (${exact})`);
  assert.ok(exact > mismatch + 50);
});

test('parseSpotifyEmbedNextData does not stamp playlist mosaic cover onto individual playlist tracks', () => {
  const plRes = parseSpotifyEmbedNextData(
    {
      props: {
        pageProps: {
          state: {
            data: {
              entity: {
                name: 'Joy',
                coverArt: { sources: [{ url: 'https://mosaic.scdn.co/300/abc123' }] },
                trackList: [
                  { uri: 'spotify:track:111', title: 'Song One', subtitle: 'Artist A', duration: 200000 },
                  {
                    uri: 'spotify:track:222',
                    title: 'Song Two',
                    subtitle: 'Artist B',
                    duration: 210000,
                    coverArt: { sources: [{ url: 'https://i.scdn.co/image/original-song-two' }] },
                  },
                ],
              },
            },
          },
        },
      },
    },
    'playlist'
  );
  assert.equal(plRes.artworkUrl, 'https://mosaic.scdn.co/300/abc123');
  assert.equal(plRes.items[0].artworkUrl, '');
  assert.equal(plRes.items[1].artworkUrl, 'https://i.scdn.co/image/original-song-two');
});

test('scoreTitleArtistMatch strongly rejects tribute, karaoke, lullaby, and wrong-artist versions of identically titled songs', () => {
  const brunoExact = scoreTitleArtistMatch(
    'Just the Way You Are',
    'Bruno Mars',
    'Just the Way You Are',
    'Bruno Mars',
    220,
    221
  );
  const guitarTribute = scoreTitleArtistMatch(
    'Just the Way You Are',
    'Bruno Mars',
    'Just The Way You Are',
    'Guitar Tribute Players',
    220,
    220
  );
  const coversCulture = scoreTitleArtistMatch(
    'Just the Way You Are',
    'Bruno Mars',
    'Just the Way You Are',
    'Covers Culture',
    220,
    218
  );
  const milkyOtherSong = scoreTitleArtistMatch(
    'Just the Way You Are',
    'Bruno Mars',
    'Just The Way You Are',
    'Milky',
    220,
    211
  );
  const milkyExact = scoreTitleArtistMatch(
    'Just The Way You Are',
    'Milky',
    'Just The Way You Are',
    'Milky',
    211,
    211
  );
  const durationMismatch = scoreTitleArtistMatch(
    'Just the Way You Are',
    'Bruno Mars',
    'Just the Way You Are',
    'Bruno Mars',
    220,
    95
  );
  const tributeNoExpectedArtist = scoreTitleArtistMatch(
    'Just the Way You Are',
    '',
    'Just The Way You Are',
    'Guitar Tribute Players'
  );

  assert.ok(brunoExact >= 95, `Expected Bruno exact >= 95, got ${brunoExact}`);
  assert.ok(guitarTribute < 25, `Expected Guitar Tribute Players < 25, got ${guitarTribute}`);
  assert.ok(coversCulture < 25, `Expected Covers Culture < 25, got ${coversCulture}`);
  assert.ok(milkyOtherSong < 55, `Expected Milky when searching Bruno Mars < 55, got ${milkyOtherSong}`);
  assert.ok(milkyExact >= 95, `Expected Milky exact >= 95, got ${milkyExact}`);
  assert.ok(durationMismatch < brunoExact - 20, `Expected duration mismatch (${durationMismatch}) penalized vs exact (${brunoExact})`);
  assert.ok(tributeNoExpectedArtist < 25, `Expected tribute band rejected even without expected artist, got ${tributeNoExpectedArtist}`);
});

test('scoreTitleArtistMatch rejects acoustic/live covers, 10-minute bootleg loops, and short artist substring collisions', () => {
  const acousticCover = scoreTitleArtistMatch(
    'Just The Way You Are',
    'Bruno Mars',
    'Bruno Mars - Just The Way You Are - Acoustic',
    'Bruno Mars',
    220,
    218
  );
  const explicitAcousticRequest = scoreTitleArtistMatch(
    'Just The Way You Are Acoustic',
    'Bruno Mars',
    'Just The Way You Are - Acoustic',
    'Bruno Mars',
    218,
    218
  );
  const tenMinuteLoop = scoreTitleArtistMatch(
    'Sunflower',
    'Post Malone, Swae Lee',
    'Sunflower (Post Malone & Swae Lee)',
    'Yung Mazi',
    158,
    600
  );
  const shortArtistSubstr = scoreTitleArtistMatch(
    'Just The Way You Are',
    'Bruno Mars',
    'Just The Way You Are',
    'ar',
    220,
    220
  );

  assert.ok(acousticCover < 68, `Expected acoustic cover < 68, got ${acousticCover}`);
  assert.ok(explicitAcousticRequest >= 90, `Expected explicit acoustic request >= 90, got ${explicitAcousticRequest}`);
  assert.ok(tenMinuteLoop < 55, `Expected 600s bootleg loop for 158s song < 55, got ${tenMinuteLoop}`);
  assert.ok(shortArtistSubstr < 55, `Expected short artist substring "ar" rejected (< 55), got ${shortArtistSubstr}`);
});

test('scoreTitleArtistMatch keeps non-Latin titles and artists matchable', () => {
  const japanese = scoreTitleArtistMatch('夜に駆ける', 'YOASOBI', '夜に駆ける', 'YOASOBI', 262, 262);
  assert.ok(japanese >= 100, `Expected exact Japanese match >= 100, got ${japanese}`);

  const cyrillic = scoreTitleArtistMatch('Кукушка', 'Кино', 'Кукушка', 'Кино', 300, 300);
  assert.ok(cyrillic >= 100, `Expected exact Cyrillic match >= 100, got ${cyrillic}`);
});
