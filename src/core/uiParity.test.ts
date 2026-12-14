import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { formatUserFacingError } from './errorHandling';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

function readRel(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

test('formatUserFacingError strips internal machine codes and hides HTTP token details', () => {
  assert.equal(
    formatUserFacingError('HTTP_FORBIDDEN: The upstream audio source rejected the signed stream link (HTTP 403).'),
    'The upstream audio source rejected the signed stream link.'
  );
  assert.equal(
    formatUserFacingError('SOURCE_UNAVAILABLE: InnerTube CLIENT 403 returned invalid stream'),
    'The upstream audio source rejected the signed stream link.'
  );
  assert.equal(
    formatUserFacingError(''),
    'Playback or download was interrupted.'
  );
});

test('Primary Sidebar removes Albums and Artists while keeping Playlists, Liked Music, History & Stats, Folders, and Podcasts', () => {
  const sidebarSrc = readRel('src/components/Sidebar.tsx');
  assert.doesNotMatch(sidebarSrc, /id:\s*'albums'/);
  assert.doesNotMatch(sidebarSrc, /id:\s*'artists'/);
  assert.match(sidebarSrc, /id:\s*'podcasts'/);
  assert.match(sidebarSrc, /id:\s*'songs'/);
  assert.match(sidebarSrc, /id:\s*'liked'/);
  assert.match(sidebarSrc, /id:\s*'playlists'/);
});

test('Podcasts defaults directly to Discover and includes Following rather than a separate Library tab', () => {
  const podcastsSrc = readRel('src/pages/PodcastsPage.tsx');
  assert.match(podcastsSrc, /useState<'discover' \| 'following'>\('discover'\)/);
  assert.doesNotMatch(podcastsSrc, /id:\s*'library'/);
  assert.match(podcastsSrc, /filterMode === 'following'/);
});

test('Statistics 2.0 renders all 8 required Overview KPI metrics without 4s stale copy', () => {
  const statsSrc = readRel('src/pages/HistoryStatsPage.tsx');
  for (const label of [
    'Time Listened',
    'Total Plays',
    'Daily Average',
    'Listening Streak',
    'Discoveries',
    'Listening Sessions',
    'Peak Listening Hour',
    'Artist Loyalty',
  ]) {
    assert.ok(statsSrc.includes(`label: '${label}'`), `Missing KPI label ${label}`);
  }
  assert.doesNotMatch(statsSrc, /4\+ seconds/);
});

test('Home uses horizontal rails with arrow navigation and drops legacy Show all shelf expansions', () => {
  const homeSrc = readRel('src/pages/HomePage.tsx');
  assert.match(homeSrc, /<HorizontalShelf/);
  assert.doesNotMatch(homeSrc, /expandedShelves/);
  assert.doesNotMatch(homeSrc, /Show all \(/);
  const shelfSrc = readRel('src/components/HorizontalShelf.tsx');
  assert.match(shelfSrc, /ChevronLeft/);
  assert.match(shelfSrc, /ChevronRight/);
  assert.match(shelfSrc, /scrollBy/);
});

test('Audio Lab keeps Sound Monitor expanded by default without an accordion wrapper', () => {
  const audioLabSrc = readRel('src/pages/AudioLabPage.tsx');
  assert.match(audioLabSrc, /useState\(true\)/);
  assert.doesNotMatch(audioLabSrc, /<details[^>]*className="advanced-details"[\s\S]{0,120}Sound Monitor/i);
});

test('Folders & Files hides full paths and timestamps inside expandable Folder details', () => {
  const libSrc = readRel('src/pages/LibraryPage.tsx');
  assert.match(libSrc, /<summary>Folder details<\/summary>/);
});
