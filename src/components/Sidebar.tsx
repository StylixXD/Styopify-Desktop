import { useEffect, useState } from 'react';
import {
  AudioLines,
  Disc3,
  Download,
  FolderOpen,
  Heart,
  History,
  Home,
  Link2,
  ListMusic,
  Mic2,
  Music2,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  PanelTop,
  Puzzle,
  Search,
  Settings,
  Sliders,
} from 'lucide-react';
import type { NavPage } from '../core/types';
import { StyopifyLogo } from './StyopifyLogo';

interface SidebarProps {
  activePage: NavPage;
  onNavigate: (page: NavPage) => void;
  compact: boolean;
  onToggleCompact: () => void;
  trackCount: number;
  likedCount: number;
  playlistCount: number;
  activeDownloadsCount: number;
  floatingLyricsOpen: boolean;
  onOpenQuickSearch: () => void;
  onToggleFloatingLyrics: () => void;
  onOpenTrayMenu: () => void;
}

interface NavGroup {
  title: string;
  items: Array<{
    id: NavPage;
    label: string;
    icon: typeof Home;
    count?: number;
    highlight?: boolean;
  }>;
}

export function Sidebar({
  activePage,
  onNavigate,
  compact,
  onToggleCompact,
  trackCount,
  likedCount,
  playlistCount,
  activeDownloadsCount,
  floatingLyricsOpen,
  onOpenQuickSearch,
  onToggleFloatingLyrics,
  onOpenTrayMenu,
}: SidebarProps) {
  const [debInstaller, setDebInstaller] = useState<{
    filename: string;
    sizeBytes: number;
    downloadUrl: string;
  } | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || 'styopifyDesktop' in window) return;
    let active = true;
    fetch('/api/desktop-installers')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { installers?: Array<{ filename: string; sizeBytes: number; downloadUrl: string }> } | null) => {
        if (!active || !data?.installers) return;
        const deb = data.installers.find((i) => i.filename.endsWith('.deb')) || data.installers[0] || null;
        setDebInstaller(deb);
      })
      .catch(() => {
        // Ignore when running without built installers
      });
    return () => {
      active = false;
    };
  }, []);
  const groups: NavGroup[] = [
    {
      title: 'Discover',
      items: [
        { id: 'home', label: 'Home', icon: Home },
        { id: 'search', label: 'Search', icon: Search },
        {
          id: 'downloads',
          label: 'Downloads',
          icon: Download,
          count: activeDownloadsCount > 0 ? activeDownloadsCount : undefined,
          highlight: activeDownloadsCount > 0,
        },
      ],
    },
    {
      title: 'Library',
      items: [
        { id: 'songs', label: 'Songs', icon: Music2, count: trackCount },
        { id: 'albums', label: 'Albums', icon: Disc3 },
        { id: 'artists', label: 'Artists', icon: Mic2 },
        { id: 'playlists', label: 'Playlists', icon: ListMusic, count: playlistCount },
        { id: 'liked', label: 'Liked Music', icon: Heart, count: likedCount },
        { id: 'history', label: 'History & Stats', icon: History },
        { id: 'folders', label: 'Folders & Files', icon: FolderOpen },
      ],
    },
    {
      title: 'Studio',
      items: [
        { id: 'audiolab', label: 'Audio Lab', icon: Sliders },
        { id: 'lyrics', label: 'Lyrics Studio', icon: AudioLines },
        { id: 'modules', label: 'Modules', icon: Puzzle },
      ],
    },
    {
      title: 'System',
      items: [
        { id: 'customization', label: 'Customization', icon: Palette },
        { id: 'integrations', label: 'Integrations', icon: Link2 },
        { id: 'settings', label: 'Settings', icon: Settings },
      ],
    },
  ];

  return (
    <aside
      aria-label="Primary Navigation"
      className={`shrink-0 h-full flex flex-col border-r border-[var(--styopify-border)] bg-[var(--styopify-surface)] styopify-transition ${
        compact ? 'w-[68px]' : 'w-[244px]'
      }`}
    >
      {/* Brand Lockup + Collapse Rail Toggle */}
      <div
        className={`px-3 pt-4 pb-2.5 flex items-center ${
          compact ? 'flex-col gap-2' : 'justify-between gap-2'
        }`}
      >
        <button
          type="button"
          onClick={() => onNavigate('home')}
          className="flex items-center gap-2.5 text-left focus-visible:outline-2 focus-visible:outline-[var(--styopify-accent)] rounded-lg"
          aria-label="Styopify Home"
        >
          <StyopifyLogo size={32} className="shrink-0" />
          {!compact && (
            <span className="font-display font-bold text-base tracking-tight whitespace-nowrap">
              Styopify
            </span>
          )}
        </button>

        <div className="flex items-center gap-1">
          {!compact && (
            <button
              type="button"
              onClick={onOpenTrayMenu}
              aria-label="Open Desktop & Floating controls"
              title="Desktop & Floating Controls (Ctrl+Shift+P)"
              className="p-1.5 text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)] hover:bg-[var(--styopify-surface-elevated)] rounded-lg styopify-transition"
            >
              <PanelTop size={15} />
            </button>
          )}
          <button
            type="button"
            onClick={onToggleCompact}
            aria-label={compact ? 'Expand sidebar' : 'Collapse sidebar to icon rail'}
            aria-expanded={!compact}
            title={compact ? 'Expand sidebar' : 'Collapse sidebar'}
            className="p-1.5 text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)] hover:bg-[var(--styopify-surface-elevated)] rounded-lg styopify-transition"
          >
            {compact ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
          </button>
        </div>
      </div>

      {/* Quick Search Trigger */}
      {compact ? (
        <div className="px-2.5 pb-2">
          <button
            type="button"
            onClick={onOpenQuickSearch}
            title="Search Music (Ctrl+K)"
            aria-label="Search songs, albums, artists, and lyrics"
            className="w-full p-2 flex items-center justify-center text-[var(--styopify-text-muted)] bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] hover:text-[var(--styopify-text)] styopify-transition"
            style={{ borderRadius: 'var(--styopify-radius-sm)' }}
          >
            <Search size={14} />
          </button>
        </div>
      ) : (
        <div className="px-3.5 pb-2.5">
          <button
            type="button"
            onClick={onOpenQuickSearch}
            className="w-full flex items-center justify-between gap-2 px-3 py-1.5 text-xs text-[var(--styopify-text-muted)] bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] hover:text-[var(--styopify-text)] styopify-transition focus-visible:outline-2 focus-visible:outline-[var(--styopify-accent)]"
            style={{ borderRadius: 'var(--styopify-radius-sm)' }}
            aria-label="Search songs, albums, artists, and lyrics"
          >
            <span className="flex items-center gap-2 min-w-0 truncate">
              <Search size={13} className="shrink-0" />
              <span className="truncate">Search music...</span>
            </span>
            <kbd className="font-mono-tabular text-[10px] opacity-70 whitespace-nowrap shrink-0">
              Ctrl K
            </kbd>
          </button>
        </div>
      )}

      {/* Navigation Sections */}
      <nav className="flex-1 overflow-y-auto px-2 pb-3 space-y-3">
        {groups.map((group) => (
          <div key={group.title}>
            {!compact && (
              <div className="px-2.5 pb-1 text-[11px] font-medium text-[var(--styopify-text-muted)] tracking-wide">
                {group.title}
              </div>
            )}
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = activePage === item.id;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => onNavigate(item.id)}
                      title={compact ? item.label : undefined}
                      aria-current={active ? 'page' : undefined}
                      aria-label={item.label}
                      className={`w-full flex items-center ${
                        compact ? 'justify-center px-2 py-2 relative' : 'justify-between px-2.5 py-1.5'
                      } text-[13px] font-medium styopify-transition focus-visible:outline-2 focus-visible:outline-[var(--styopify-accent)] ${
                        active
                          ? 'text-[var(--styopify-text)] bg-[var(--styopify-accent-soft)]'
                          : 'text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)] hover:bg-[var(--styopify-surface-elevated)]/70'
                      }`}
                      style={{ borderRadius: 'var(--styopify-radius-sm)' }}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Icon
                          size={16}
                          strokeWidth={active ? 2.2 : 1.8}
                          style={active ? { color: 'var(--styopify-accent)' } : undefined}
                          className="shrink-0"
                        />
                        {!compact && <span className="truncate whitespace-nowrap">{item.label}</span>}
                      </span>
                      {!compact && item.count !== undefined && (
                        <span
                          className={`font-mono-tabular text-[11px] ${
                            item.highlight
                              ? 'px-1.5 py-0.5 rounded-full font-semibold'
                              : 'text-[var(--styopify-text-muted)]'
                          }`}
                          style={
                            item.highlight
                              ? {
                                  backgroundColor: 'var(--styopify-accent)',
                                  color: 'var(--styopify-accent-ink)',
                                }
                              : undefined
                          }
                        >
                          {item.count}
                        </span>
                      )}
                      {compact && item.highlight && (
                        <span
                          className="absolute top-1.5 right-2 w-1.5 h-1.5 rounded-full"
                          style={{ backgroundColor: 'var(--styopify-accent)' }}
                        />
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      {/* Sidebar Quick Footer */}
      <div className="p-2 border-t border-[var(--styopify-border)] space-y-1.5">
        {debInstaller && (
          <a
            href={debInstaller.downloadUrl}
            download={debInstaller.filename}
            title={`Download ${debInstaller.filename} (${Math.round(debInstaller.sizeBytes / (1024 * 1024))} MB)`}
            aria-label={`Download ${debInstaller.filename}`}
            className={`w-full ${
              compact ? 'p-2 justify-center' : 'px-3 py-1.5 justify-between'
            } text-xs font-semibold flex items-center gap-2 border styopify-transition`}
            style={{
              borderRadius: 'var(--styopify-radius-sm)',
              borderColor: 'var(--styopify-accent)',
              backgroundColor: 'var(--styopify-accent)',
              color: 'var(--styopify-accent-ink)',
            }}
          >
            <span className="flex items-center gap-2 min-w-0">
              <Download size={14} className="shrink-0" />
              {!compact && <span className="truncate">Download .deb</span>}
            </span>
            {!compact && (
              <span className="font-mono-tabular text-[10px] shrink-0">
                {Math.round(debInstaller.sizeBytes / (1024 * 1024))} MB
              </span>
            )}
          </a>
        )}
        <button
          type="button"
          onClick={onToggleFloatingLyrics}
          aria-pressed={floatingLyricsOpen}
          title="Floating Lyrics (F)"
          aria-label="Toggle Floating Lyrics"
          className={`w-full ${
            compact ? 'p-2 justify-center' : 'px-3 py-1.5 justify-between'
          } text-xs font-medium flex items-center gap-2 border styopify-transition`}
          style={{
            borderRadius: 'var(--styopify-radius-sm)',
            borderColor: floatingLyricsOpen ? 'var(--styopify-accent)' : 'var(--styopify-border)',
            backgroundColor: floatingLyricsOpen
              ? 'var(--styopify-accent-soft)'
              : 'var(--styopify-surface-elevated)',
            color: floatingLyricsOpen ? 'var(--styopify-text)' : 'var(--styopify-text-muted)',
          }}
        >
          <span className="flex items-center gap-2">
            <AudioLines size={14} />
            {!compact && 'Floating Lyrics'}
          </span>
          {!compact && (
            <span className="font-mono-tabular text-[10px]">
              {floatingLyricsOpen ? 'ON' : 'F'}
            </span>
          )}
        </button>
      </div>
    </aside>
  );
}
