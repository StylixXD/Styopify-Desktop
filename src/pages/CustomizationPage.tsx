import { useRef, useState } from 'react';
import { Check, Play, RotateCcw } from 'lucide-react';
import {
  getContrastInk,
  STYOPIFY_ACCENT_SWATCHES,
  STYOPIFY_PLAYER_STYLES,
} from '../core/colorLogic';
import type {
  AppSettings,
  FontFamilyOption,
  HomeStyle,
  LyricsAnimationStyle,
  PlayerBackgroundStyle,
  PlaylistStyle,
  ThemeMode,
} from '../core/types';
import { BlurSettingPreview, LyricsSettingPreview } from '../components/SettingPreviews';
import { StyopifyLogo } from '../components/StyopifyLogo';
import { ToggleSwitch } from '../components/ToggleSwitch';

interface CustomizationPageProps {
  settings: AppSettings;
  onApplySettings: (patch: Partial<AppSettings>) => Promise<void>;
  onResetDefaults: () => Promise<void>;
}

export function CustomizationPage({
  settings,
  onApplySettings,
  onResetDefaults,
}: CustomizationPageProps) {
  const [savedIndicator, setSavedIndicator] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);

  const flashSaved = (msg = 'Saved') => {
    setSavedIndicator(msg);
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setSavedIndicator(null), 1800);
  };

  // Every control auto-saves immediately to SQLite + localStorage so switching tabs or restarting NEVER loses changes
  const update = (patch: Partial<AppSettings>) => {
    void onApplySettings(patch).then(() => flashSaved('Saved automatically'));
  };

  const handleReset = async () => {
    await onResetDefaults();
    flashSaved('Restored default Styopify studio appearance');
  };

  const activeInk = getContrastInk(settings.accentColor);
  const previewBg =
    settings.theme === 'light' ? '#f7f7f8' : settings.theme === 'oled' ? '#000000' : '#070709';
  const previewSurface =
    settings.theme === 'light' ? '#ffffff' : settings.theme === 'oled' ? '#08080a' : '#101014';
  const previewText = settings.theme === 'light' ? '#0f1115' : '#f4f4f6';

  return (
    <div className="space-y-6 pb-8 max-w-6xl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight">Customization Studio</h1>
          <p className="text-xs text-[var(--styopify-text-muted)] mt-1">
            All changes apply live and persist automatically across sections and app restarts.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <span className="text-xs text-emerald-400 flex items-center gap-1 min-w-[120px] justify-end">
            {savedIndicator && (
              <>
                <Check size={13} /> {savedIndicator}
              </>
            )}
          </span>
          <button
            type="button"
            onClick={() => void handleReset()}
            className="px-3.5 py-2 text-xs font-medium bg-[var(--styopify-surface)] border border-[var(--styopify-border)] hover:bg-[var(--styopify-surface-elevated)] flex items-center gap-1.5"
            style={{ borderRadius: 'var(--styopify-radius-sm)' }}
          >
            <RotateCcw size={13} /> Reset Defaults
          </button>
        </div>
      </div>

      {/* Live Preview Stage */}
      <section className="styopify-card p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-semibold">Live Interactive Preview</span>
          <span className="text-[var(--styopify-text-muted)] font-mono-tabular">
            {settings.theme.toUpperCase()} · Radius {settings.cornerRadius}px · Blur{' '}
            {settings.blurEnabled && !settings.performanceMode ? `${settings.blurIntensity}px` : 'Off'} ·{' '}
            {STYOPIFY_PLAYER_STYLES.find((s) => s.id === settings.playerStyle)?.label || settings.playerStyle}
          </span>
        </div>

        <div
          className="relative overflow-hidden p-6 border border-[var(--styopify-border)]"
          style={{
            backgroundColor: previewBg,
            color: previewText,
            borderRadius: `${settings.cornerRadius}px`,
          }}
        >
          {settings.blurEnabled && !settings.performanceMode && (
            <div
              aria-hidden="true"
              className="absolute -top-12 -left-12 w-56 h-56 rounded-full opacity-25 pointer-events-none"
              style={{
                backgroundColor: settings.accentColor,
                filter: `blur(${Math.max(10, settings.blurIntensity * 1.8)}px)`,
              }}
            />
          )}

          <div
            className="relative z-10 p-4 flex items-center justify-between gap-4 border"
            style={{
              backgroundColor: previewSurface,
              borderColor:
                settings.theme === 'light' ? 'rgba(15,23,42,0.1)' : 'rgba(255,255,255,0.09)',
              borderRadius: `${Math.max(4, settings.cornerRadius - 2)}px`,
            }}
          >
            <div className="flex items-center gap-3.5">
              <StyopifyLogo size={48} className="shrink-0" />
              <div>
                <div className="font-display text-sm font-bold">Styopify Studio</div>
                <div className="text-xs opacity-65">
                  {settings.playerStyle} player · {settings.homeStyle} home · {settings.playlistStyle}{' '}
                  playlists
                </div>
              </div>
            </div>

            <div
              className="w-9 h-9 rounded-full flex items-center justify-center"
              style={{ backgroundColor: settings.accentColor, color: activeInk }}
            >
              <Play size={15} fill="currentColor" className="ml-0.5" />
            </div>
          </div>
        </div>
      </section>

      {/* Home, Playlist & Player Background Styles */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <section className="styopify-card p-5 space-y-3">
          <h2 className="font-display text-sm font-bold">Home Style</h2>
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { id: 'editorial', label: 'Editorial' },
                { id: 'listen-now', label: 'Listen Now' },
                { id: 'hop-in', label: 'Hop In' },
              ] as Array<{ id: HomeStyle; label: string }>
            ).map((opt) => {
              const active = settings.homeStyle === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => update({ homeStyle: opt.id })}
                  className="py-2 px-2 text-xs font-semibold border styopify-transition"
                  style={{
                    borderRadius: 'var(--styopify-radius-sm)',
                    borderColor: active ? settings.accentColor : 'var(--styopify-border)',
                    backgroundColor: active ? settings.accentColor : 'var(--styopify-surface-elevated)',
                    color: active ? activeInk : 'var(--styopify-text-muted)',
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </section>

        <section className="styopify-card p-5 space-y-3">
          <h2 className="font-display text-sm font-bold">Playlist Style</h2>
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { id: 'flow', label: 'Flow' },
                { id: 'classic', label: 'Classic' },
                { id: 'minimal', label: 'Minimal' },
              ] as Array<{ id: PlaylistStyle; label: string }>
            ).map((opt) => {
              const active = settings.playlistStyle === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => update({ playlistStyle: opt.id })}
                  className="py-2 px-2 text-xs font-semibold border styopify-transition"
                  style={{
                    borderRadius: 'var(--styopify-radius-sm)',
                    borderColor: active ? settings.accentColor : 'var(--styopify-border)',
                    backgroundColor: active ? settings.accentColor : 'var(--styopify-surface-elevated)',
                    color: active ? activeInk : 'var(--styopify-text-muted)',
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </section>

        <section className="styopify-card p-5 space-y-3">
          <h2 className="font-display text-sm font-bold">Now Playing Background</h2>
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { id: 'ambient', label: 'Ambient' },
                { id: 'gradient', label: 'Gradient' },
                { id: 'solid', label: 'Solid' },
              ] as Array<{ id: PlayerBackgroundStyle; label: string }>
            ).map((opt) => {
              const active = settings.playerBackground === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => update({ playerBackground: opt.id })}
                  className="py-2 px-2 text-xs font-semibold border styopify-transition"
                  style={{
                    borderRadius: 'var(--styopify-radius-sm)',
                    borderColor: active ? settings.accentColor : 'var(--styopify-border)',
                    backgroundColor: active ? settings.accentColor : 'var(--styopify-surface-elevated)',
                    color: active ? activeInk : 'var(--styopify-text-muted)',
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </section>
      </div>

      {/* All 10 Player Styles */}
      <section className="styopify-card p-5 space-y-3.5">
        <div>
          <h2 className="font-display text-sm font-bold">Player Deck Styles (10 Layouts)</h2>
          <p className="text-xs text-[var(--styopify-text-muted)]">
            Choose your expanded Now Playing deck — saves immediately and applies everywhere.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          {STYOPIFY_PLAYER_STYLES.map((st) => {
            const active = settings.playerStyle === st.id;
            return (
              <button
                key={st.id}
                type="button"
                onClick={() => update({ playerStyle: st.id })}
                className="p-3.5 text-left border styopify-transition space-y-1"
                style={{
                  borderRadius: 'var(--styopify-radius-sm)',
                  borderColor: active ? settings.accentColor : 'var(--styopify-border)',
                  backgroundColor: active ? settings.accentColor : 'var(--styopify-surface-elevated)',
                  color: active ? activeInk : 'var(--styopify-text)',
                }}
              >
                <div className="font-display text-xs font-bold">{st.label}</div>
                <div className="text-[11px] opacity-75 leading-snug">{st.tagline}</div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Controls Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="styopify-card p-5 space-y-5">
          <h2 className="font-display text-sm font-bold">Theme, Accent &amp; Typography</h2>

          <div className="space-y-2">
            <div className="text-xs text-[var(--styopify-text-muted)]">Surface Theme</div>
            <div className="grid grid-cols-3 gap-2">
              {(['dark', 'oled', 'light'] as ThemeMode[]).map((mode) => {
                const active = settings.theme === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => update({ theme: mode })}
                    className="py-2 text-xs font-semibold capitalize border styopify-transition"
                    style={{
                      borderRadius: 'var(--styopify-radius-sm)',
                      borderColor: active ? settings.accentColor : 'var(--styopify-border)',
                      backgroundColor: active ? settings.accentColor : 'var(--styopify-surface-elevated)',
                      color: active ? activeInk : 'var(--styopify-text-muted)',
                    }}
                  >
                    {mode === 'oled' ? 'OLED Black' : mode}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-xs text-[var(--styopify-text-muted)]">Accent Swatch</div>
            <div className="flex flex-wrap items-center gap-2.5">
              {STYOPIFY_ACCENT_SWATCHES.map((swatch) => (
                <button
                  key={swatch.hex}
                  type="button"
                  title={swatch.name}
                  aria-label={`Select accent color ${swatch.name}`}
                  onClick={() => update({ accentColor: swatch.hex })}
                  className="w-8 h-8 rounded-full border-2 styopify-transition"
                  style={{
                    backgroundColor: swatch.hex,
                    borderColor:
                      settings.accentColor.toLowerCase() === swatch.hex.toLowerCase()
                        ? 'var(--styopify-text)'
                        : 'rgba(128,128,128,0.25)',
                  }}
                />
              ))}
              <label className="flex items-center gap-1.5 text-xs text-[var(--styopify-text-muted)] ml-2">
                Custom
                <input
                  type="color"
                  aria-label="Custom accent hex color"
                  value={settings.accentColor}
                  onChange={(e) => update({ accentColor: e.target.value })}
                  className="w-7 h-7 bg-transparent cursor-pointer"
                />
              </label>
            </div>
          </div>

          <ToggleSwitch
            id="toggle-dynamic-artwork"
            size="sm"
            checked={settings.dynamicArtworkAccent}
            onChange={(val) => update({ dynamicArtworkAccent: val })}
            label="Dynamic Album-Art Accent"
            description="Adapts primary accent automatically to the active track's artwork."
          />

          <div className="space-y-1.5">
            <div className="flex justify-between text-xs">
              <label htmlFor="corner-radius-slider">Corner Radius</label>
              <span className="font-mono-tabular">{settings.cornerRadius}px</span>
            </div>
            <input
              id="corner-radius-slider"
              type="range"
              min={4}
              max={24}
              step={2}
              value={settings.cornerRadius}
              onChange={(e) => update({ cornerRadius: Number(e.target.value) })}
              className="styopify-slider w-full"
            />
          </div>

          <div className="space-y-2">
            <div className="text-xs text-[var(--styopify-text-muted)]">Typography Pairing</div>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { id: 'bricolage', label: 'Bricolage + Jakarta' },
                  { id: 'jakarta', label: 'Jakarta Clean' },
                  { id: 'outfit', label: 'Outfit Display' },
                  { id: 'system', label: 'System Native' },
                ] as Array<{ id: FontFamilyOption; label: string }>
              ).map((font) => {
                const active = settings.fontFamily === font.id;
                return (
                  <button
                    key={font.id}
                    type="button"
                    onClick={() => update({ fontFamily: font.id })}
                    className="py-2 px-2.5 text-xs font-semibold border styopify-transition"
                    style={{
                      borderRadius: 'var(--styopify-radius-sm)',
                      borderColor: active ? settings.accentColor : 'var(--styopify-border)',
                      backgroundColor: active ? settings.accentColor : 'var(--styopify-surface-elevated)',
                      color: active ? activeInk : 'var(--styopify-text-muted)',
                    }}
                  >
                    {font.label}
                  </button>
                );
              })}
            </div>
          </div>
        </section>


        <section className="styopify-card p-5 space-y-5">
          <h2 className="font-display text-sm font-bold">
            Liquid Glass, Lyrics &amp; Performance
          </h2>

          <BlurSettingPreview
            blurEnabled={settings.blurEnabled && !settings.performanceMode}
            blurIntensity={settings.blurIntensity}
            surfaceOpacity={settings.surfaceOpacity ?? 0.92}
            cornerRadius={settings.cornerRadius}
            accentColor={settings.accentColor}
          />

          <ToggleSwitch
            id="toggle-blur-enabled"
            size="sm"
            checked={settings.blurEnabled}
            onChange={(val) => update({ blurEnabled: val })}
            label="Liquid Glass Blur"
            description="Translucent frosted backdrop behind Now Playing, Player Bar, and Floating Lyrics."
          />

          <div className="space-y-1.5">
            <div className="flex justify-between text-xs">
              <label htmlFor="blur-intensity-slider">Blur Intensity</label>
              <span className="font-mono-tabular">{settings.blurIntensity}px</span>
            </div>
            <input
              id="blur-intensity-slider"
              type="range"
              min={0}
              max={32}
              step={2}
              disabled={!settings.blurEnabled || settings.performanceMode}
              value={settings.blurIntensity}
              onChange={(e) => update({ blurIntensity: Number(e.target.value) })}
              className="styopify-slider w-full"
            />
          </div>

          <div className="space-y-2">
            <div className="text-xs text-[var(--styopify-text-muted)]">Lyrics Animation Mode (9 Styles)</div>
            <LyricsSettingPreview
              style={settings.lyricsStyle || 'apple'}
              align={settings.lyricsTextAlign || 'center'}
              textSize={settings.lyricsTextSize || 'lg'}
              showRomanization={Boolean(settings.lyricsShowRomanization)}
              showTranslation={Boolean(settings.lyricsShowTranslation)}
              accentColor={settings.lyricsAccentColor || settings.accentColor}
            />
            <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
              {(
                [
                  { id: 'apple', label: 'Apple' },
                  { id: 'karaoke', label: 'Karaoke' },
                  { id: 'glow', label: 'Glow' },
                  { id: 'motion', label: 'Motion' },
                  { id: 'slide', label: 'Slide' },
                  { id: 'fade', label: 'Fade' },
                  { id: 'legacy', label: 'Legacy' },
                  { id: 'boring', label: 'Boring' },
                  { id: 'plain', label: 'Plain' },
                ] as Array<{ id: LyricsAnimationStyle; label: string }>
              ).map((opt) => {
                const active = settings.lyricsStyle === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => update({ lyricsStyle: opt.id })}
                    className="py-1.5 text-xs font-semibold border styopify-transition"
                    style={{
                      borderRadius: 'var(--styopify-radius-sm)',
                      borderColor: active ? settings.accentColor : 'var(--styopify-border)',
                      backgroundColor: active ? settings.accentColor : 'var(--styopify-surface-elevated)',
                      color: active ? activeInk : 'var(--styopify-text-muted)',
                    }}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <div className="text-xs text-[var(--styopify-text-muted)]">Lyrics Text Size</div>
              <div className="grid grid-cols-4 gap-1">
                {(['sm', 'md', 'lg', 'xl'] as const).map((sz) => {
                  const active = settings.lyricsTextSize === sz;
                  return (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => update({ lyricsTextSize: sz })}
                      className="py-1 text-[11px] font-semibold uppercase border styopify-transition"
                      style={{
                        borderRadius: 'var(--styopify-radius-sm)',
                        borderColor: active ? settings.accentColor : 'var(--styopify-border)',
                        backgroundColor: active ? settings.accentColor : 'var(--styopify-surface-elevated)',
                        color: active ? activeInk : 'var(--styopify-text-muted)',
                      }}
                    >
                      {sz}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="space-y-1.5">
              <div className="text-xs text-[var(--styopify-text-muted)]">Line Spacing</div>
              <div className="grid grid-cols-3 gap-1">
                {(['compact', 'normal', 'relaxed'] as const).map((sp) => {
                  const active = settings.lyricsLineSpacing === sp;
                  return (
                    <button
                      key={sp}
                      type="button"
                      onClick={() => update({ lyricsLineSpacing: sp })}
                      className="py-1 text-[11px] font-semibold capitalize border styopify-transition"
                      style={{
                        borderRadius: 'var(--styopify-radius-sm)',
                        borderColor: active ? settings.accentColor : 'var(--styopify-border)',
                        backgroundColor: active ? settings.accentColor : 'var(--styopify-surface-elevated)',
                        color: active ? activeInk : 'var(--styopify-text-muted)',
                      }}
                    >
                      {sp}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex justify-between text-xs">
              <label htmlFor="floating-opacity-slider">Floating Lyrics Glass Opacity</label>
              <span className="font-mono-tabular">
                {Math.round((settings.floatingLyricsOpacity ?? 0.88) * 100)}%
              </span>
            </div>
            <input
              id="floating-opacity-slider"
              type="range"
              min={0.45}
              max={0.98}
              step={0.05}
              value={settings.floatingLyricsOpacity ?? 0.88}
              onChange={(e) => update({ floatingLyricsOpacity: Number(e.target.value) })}
              className="styopify-slider w-full"
            />
          </div>

          <div className="space-y-3 pt-3 border-t border-[var(--styopify-border)]">
            <ToggleSwitch
              id="toggle-romanization"
              size="sm"
              checked={Boolean(settings.lyricsShowRomanization)}
              onChange={(val) => update({ lyricsShowRomanization: val })}
              label="Offline Lyrics Romanization"
              description="Shows Latin transliteration under Hangul, Japanese, Cyrillic, and Arabic lyrics."
            />
            <ToggleSwitch
              id="toggle-hide-paused"
              size="sm"
              checked={Boolean(settings.floatingLyricsHideWhenPaused)}
              onChange={(val) => update({ floatingLyricsHideWhenPaused: val })}
              label="Hide Floating Lyrics When Paused"
              description="Automatically hides the floating lyrics overlay whenever playback pauses."
            />
            <ToggleSwitch
              id="toggle-perf-mode"
              size="sm"
              checked={settings.performanceMode}
              onChange={(val) => update({ performanceMode: val })}
              label="Performance Mode"
              description="Disables glass blur, decorative animations, live FFT spectrum, and high-frequency meters."
            />
            <ToggleSwitch
              id="toggle-reduced-motion"
              size="sm"
              checked={settings.reducedMotion}
              onChange={(val) => update({ reducedMotion: val })}
              label="Reduced Motion"
              description="Minimizes page transitions and turntable spin."
            />
            <ToggleSwitch
              id="toggle-compact-sidebar"
              size="sm"
              checked={settings.sidebarCompact}
              onChange={(val) => update({ sidebarCompact: val })}
              label="Compact Left Rail"
              description="Icon-only slim navigation rail for more workspace room."
            />
            <ToggleSwitch
              id="toggle-waveform-bar"
              size="sm"
              checked={settings.showWaveformInBar}
              onChange={(val) => update({ showWaveformInBar: val })}
              label="Spectrum Visualizer in Playback Bar"
              description="Displays real-time FFT bars beside transport controls."
            />
          </div>
        </section>
      </div>
    </div>
  );
}
