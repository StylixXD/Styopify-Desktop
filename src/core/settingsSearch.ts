import type { NavPage } from './types';

export interface SearchableSettingEntry {
  id: string;
  label: string;
  section: string;
  description: string;
  page: NavPage;
  tab?: string;
  keywords: string[];
}

export const SEARCHABLE_SETTINGS: SearchableSettingEntry[] = [
  {
    id: 'smart-shuffle',
    label: 'Smart Shuffle & Persistent Shuffle Bag',
    section: 'Playback',
    description:
      'Analyze listening history, likes, long-unplayed recency, mood consistency, and artist/album diversity.',
    page: 'settings',
    tab: 'playback',
    keywords: ['smart', 'shuffle', 'bag', 'diversity', 'unplayed', 'mood', 'history', 'queue'],
  },
  {
    id: 'playback-behaviors',
    label: 'Pause on Mute, Skip Silence & Stream Failure Recovery',
    section: 'Playback',
    description:
      'Auto-pause when muted, skip prolonged silence via RMS detection, and tune stream retry timeout.',
    page: 'settings',
    tab: 'playback',
    keywords: ['mute', 'silence', 'skip', 'failure', 'timeout', 'retry', 'stream', 'playback'],
  },
  {
    id: 'playback-transitions',
    label: 'Gapless, Crossfade & AutoMix Transitions',
    section: 'Playback',
    description: 'Configure dual-deck gapless preloading and song-to-song crossfade duration.',
    page: 'settings',
    tab: 'playback',
    keywords: ['gapless', 'crossfade', 'automix', 'crossmix', 'transition', 'resume'],
  },
  {
    id: 'visualizer',
    label: '7-Mode Audio Visualizer (Bars, Waveform, Circular, Rings, Radial)',
    section: 'Now Playing',
    description: 'Choose visualizer style, color mode, band count, sensitivity, and quality.',
    page: 'settings',
    tab: 'nowplaying',
    keywords: ['visualizer', 'spectrum', 'waveform', 'circular', 'rings', 'radial', 'fft', 'bars'],
  },
  {
    id: 'player-style',
    label: 'Player Layout Styles (10 Distinct Player Decks)',
    section: 'Now Playing',
    description:
      'Switch between Flagship, Classic, Turntable, iPod, Poster, Timeline, Lyrics, Bedside, Video, and Wave.',
    page: 'settings',
    tab: 'nowplaying',
    keywords: ['player', 'style', 'layout', 'ipod', 'bedside', 'flagship', 'turntable', 'poster', 'timeline', 'video', 'wave'],
  },
  {
    id: 'player-bar-settings',
    label: 'Player Bar (Progress Style & Module Toggles)',
    section: 'Player Bar',
    description:
      'Choose the player progress bar style (Line, Wave), show/hide modules (artwork, like, shuffle, repeat, queue, studio, visualizer, volume, time, quality), density, centered transport, and dim-when-idle.',
    page: 'settings',
    tab: 'playerbar',
    keywords: ['player bar', 'module toggle', 'density', 'centered', 'autohide', 'progress style', 'line', 'wave'],
  },
  {
    id: 'lyrics-providers',
    label: 'Lyrics Providers, Priority, Translation & Cache',
    section: 'Lyrics',
    description:
      'Enable/reorder YouLyPlus, Better Lyrics, Unison, LrcRed, LRCLIB, SimpMusic, NetEase, QQ, KuGou, Deezer, LastWave, and clear cache.',
    page: 'settings',
    tab: 'lyrics',
    keywords: ['lyrics', 'lrc', 'ttml', 'lrclib', 'youlyplus', 'unison', 'better lyrics', 'translation', 'romanization', 'cache', 'rtl'],
  },
  {
    id: 'original-matching',
    label: 'Original Studio Recording Priority & Alternate Versions',
    section: 'Search & Matching',
    description: 'Prioritize original studio recordings over remixes, live takes, covers, slowed, and karaoke versions.',
    page: 'settings',
    tab: 'search',
    keywords: ['original', 'studio', 'remix', 'live', 'cover', 'matching', 'search', 'alternate'],
  },
  {
    id: 'floating-lyrics',
    label: 'Floating Lyrics Bubble (Always-On-Top Overlay)',
    section: 'Desktop & Floating',
    description: 'Configure bubble opacity, corner radius, size scale, click-through, and auto-hide when paused.',
    page: 'settings',
    tab: 'desktop',
    keywords: ['floating', 'bubble', 'overlay', 'always on top', 'click through', 'lyrics', 'window'],
  },
  {
    id: 'discord-rpc',
    label: 'Discord Rich Presence Studio & Live Card Preview',
    section: 'Discord RPC',
    description: 'Customize Discord local IPC activity details, state, artwork, timestamps, and buttons.',
    page: 'settings',
    tab: 'discord',
    keywords: ['discord', 'rpc', 'rich presence', 'status', 'activity', 'ipc', 'preview'],
  },
  {
    id: 'theme',
    label: 'Theme, OLED Black Mode & Accent Color',
    section: 'Appearance',
    description: 'Switch between Dark, OLED Pure Black, Light surfaces, and dynamic album-art accent.',
    page: 'settings',
    tab: 'appearance',
    keywords: ['dark', 'light', 'oled', 'theme', 'appearance', 'colors', 'accent'],
  },
  {
    id: 'blur',
    label: 'Blur Intensity, Ambient Glass & Typography',
    section: 'Appearance',
    description: 'Tune translucent backdrop blur, surface opacity, corner radius, and font pairings.',
    page: 'settings',
    tab: 'appearance',
    keywords: ['blur', 'glass', 'frosted', 'ambient', 'transparency', 'font', 'typography', 'radius'],
  },
  {
    id: 'performance',
    label: 'Performance Mode & Reduced Motion',
    section: 'Customization',
    description: 'Reduce artwork blur, ambient transitions, and visualizer cost on modest hardware.',
    page: 'customization',
    keywords: ['performance', 'low spec', 'cpu', 'ram', 'fast', 'motion', 'animation'],
  },
  {
    id: 'audio-mixer',
    label: 'Audio FX Multi-Bus Mixer & EBU R128 LUFS Loudness',
    section: 'Audio Lab',
    description: 'Control Bass, Vocals, Instruments, and Master buses with Gain, Pan, Mute, Solo, and LUFS metering.',
    page: 'audiolab',
    keywords: ['mixer', 'bus', 'vocals', 'bass', 'instruments', 'lufs', 'loudness', 'eq', 'equalizer'],
  },
  {
    id: 'spatial',
    label: 'Stereo / Orbit Panning, Hall Reverb & Playback Speed',
    section: 'Audio Lab',
    description: 'Configure stereo pan balance, orbit auto-pan speed, convolver reverb, and playback speed.',
    page: 'audiolab',
    keywords: ['3d', '8d', 'spatial', 'reverb', 'surround', 'panner', 'speed', 'output', 'device'],
  },
  {
    id: 'local-folders',
    label: 'Local Library Folders & File Scanner',
    section: 'Library',
    description: 'Manage scanned music directories, rescan library, and import local audio files.',
    page: 'folders',
    keywords: ['folder', 'scan', 'import', 'local', 'flac', 'mp3', 'wav', 'watch'],
  },
  {
    id: 'desktop-integration',
    label: 'Desktop Media Controls (MPRIS / SMTC / Shortcuts)',
    section: 'Desktop & Floating',
    description: 'Configure hardware media keys, system tray behavior, and keyboard shortcuts.',
    page: 'settings',
    tab: 'desktop',
    keywords: ['mpris', 'smtc', 'tray', 'media keys', 'shortcuts', 'notifications', 'mini player'],
  },
  {
    id: 'privacy',
    label: 'Privacy, History & Local-First Controls',
    section: 'Privacy',
    description: 'Pause listening history, toggle offline mode, and manage zero-telemetry defaults.',
    page: 'settings',
    tab: 'privacy',
    keywords: ['privacy', 'telemetry', 'offline', 'history', 'local'],
  },
  {
    id: 'backup',
    label: 'Backup & Restore (Secret-Safe)',
    section: 'Backup',
    description: 'Export playlists, settings, and presets safely without credentials; merge-safe restore.',
    page: 'settings',
    tab: 'backup',
    keywords: ['backup', 'restore', 'export', 'import', 'json'],
  },
  {
    id: 'modules',
    label: 'Sandboxed Module Manager',
    section: 'Modules',
    description: 'Inspect permissions, enable or disable sandboxed visual and audio modules.',
    page: 'modules',
    keywords: ['module', 'plugin', 'sandbox', 'permission'],
  },
  {
    id: 'integrations',
    label: 'Integrations & Scrobbling (Last.fm / Libre.fm)',
    section: 'Integrations',
    description: 'Manage Discord RPC, Last.fm, Libre.fm, and optional session cookies.',
    page: 'integrations',
    keywords: ['lastfm', 'librefm', 'scrobble', 'cookies', 'quality'],
  },
  {
    id: 'about',
    label: 'About Styopify & GNU GPL-3.0 License',
    section: 'About',
    description: 'Application version, upstream attribution, installers, and SQLite runtime info.',
    page: 'settings',
    tab: 'about',
    keywords: ['about', 'license', 'gpl', 'styopify', 'version', 'runtime', 'credits'],
  },
];

export function searchSettings(query: string): SearchableSettingEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const tokens = q.split(/\s+/).filter(Boolean);

  return SEARCHABLE_SETTINGS.filter((entry) => {
    const haystack = [entry.label, entry.section, entry.description, ...entry.keywords]
      .join(' ')
      .toLowerCase();
    return tokens.every((tok) => haystack.includes(tok));
  });
}
