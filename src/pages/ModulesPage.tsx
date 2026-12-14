import { useState } from 'react';
import { Lock, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import {
  ALLOWED_MODULE_PERMISSIONS,
  PERMANENTLY_BLOCKED_CAPABILITIES,
} from '../core/securityLogic';
import type { StyopifyModule } from '../core/types';
import { ToggleSwitch } from '../components/ToggleSwitch';

interface ModulesPageProps {
  modules: StyopifyModule[];
  accentColor: string;
  onToggleModule: (id: string, enabled: boolean) => Promise<void>;
  onInstallModule: (manifest: {
    name: string;
    version: string;
    author: string;
    description: string;
    kind: string;
    permissions: string[];
  }) => Promise<{ ok: boolean; message: string }>;
  onRemoveModule: (id: string) => Promise<void>;
}

export function ModulesPage({
  modules,
  accentColor,
  onToggleModule,
  onInstallModule,
  onRemoveModule,
}: ModulesPageProps) {
  const [showInstaller, setShowInstaller] = useState(false);
  const [manifestText, setManifestText] = useState(
    JSON.stringify(
      {
        name: 'Warm Tape Harmonics',
        version: '1.0.0',
        author: 'Community',
        description: 'Sandboxed visualizer accent profile synced to track metadata.',
        kind: 'visualizer',
        permissions: ['ui.visualizer', 'playback.read_metadata'],
      },
      null,
      2
    )
  );
  const [installMsg, setInstallMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const handleInstall = async (e: React.FormEvent) => {
    e.preventDefault();
    setInstallMsg(null);
    try {
      const parsed = JSON.parse(manifestText);
      const res = await onInstallModule(parsed);
      setInstallMsg({ ok: res.ok, text: res.message });
      if (res.ok) setShowInstaller(false);
    } catch (err) {
      setInstallMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Invalid JSON manifest',
      });
    }
  };

  return (
    <div className="space-y-6 pb-8 max-w-5xl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold">Modules</h1>
          <p className="text-xs text-[var(--styopify-text-muted)] mt-1">
            Personalize your listening experience. Imported manifests are saved for review; third-party code does not run.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowInstaller((v) => !v)}
          className="px-3.5 py-2 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap"
          style={{ borderRadius: 'var(--styopify-radius-sm)', backgroundColor: accentColor, color: 'var(--styopify-accent-ink)' }}
        >
          <Plus size={14} /> Install Module Manifest
        </button>
      </div>

      {installMsg && (
        <div
          className={`styopify-card px-4 py-3 text-xs ${
            installMsg.ok ? 'text-emerald-400' : 'text-red-400'
          }`}
        >
          {installMsg.text}
        </div>
      )}

      {showInstaller && (
        <form onSubmit={handleInstall} className="styopify-card p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Install Extension Manifest (JSON)</h2>
            <button
              type="button"
              onClick={() =>
                setManifestText(
                  JSON.stringify(
                    {
                      name: 'Untrusted Probe Test',
                      version: '0.1.0',
                      author: 'Security Test',
                      description: 'Attempts restricted permissions to verify sandbox rejection.',
                      kind: 'metadata',
                      permissions: ['ui.visualizer', 'filesystem.arbitrary', 'accounts.tokens'],
                    },
                    null,
                    2
                  )
                )
              }
              className="text-xs text-[var(--styopify-text-muted)] hover:underline"
            >
              Load Sandbox Rejection Test
            </button>
          </div>
          <textarea
            aria-label="Module JSON manifest"
            value={manifestText}
            onChange={(e) => setManifestText(e.target.value)}
            rows={9}
            className="w-full p-3 font-mono-tabular text-xs bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)]"
            style={{ borderRadius: 'var(--styopify-radius-sm)' }}
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowInstaller(false)}
              className="px-3.5 py-1.5 text-xs bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)]"
              style={{ borderRadius: 'var(--styopify-radius-sm)' }}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-1.5 text-xs font-medium"
              style={{ borderRadius: 'var(--styopify-radius-sm)', backgroundColor: accentColor, color: 'var(--styopify-accent-ink)' }}
            >
              Audit &amp; Install
            </button>
          </div>
        </form>
      )}

      {/* Installed Modules Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {modules.map((mod) => (
          <div key={mod.id} className="styopify-card p-5 flex flex-col justify-between gap-4">
            <div className="space-y-2">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold">{mod.name}</h3>
                  <div className="text-xs text-[var(--styopify-text-muted)]">
                    v{mod.version} · {mod.author}
                  </div>
                </div>
                <div className="flex items-center gap-2 text-xs shrink-0">
                  <span className="text-[var(--styopify-text-muted)]">{mod.enabled ? 'Enabled' : 'Disabled'}</span>
                  <ToggleSwitch
                    size="sm"
                    checked={mod.enabled}
                    onChange={(checked) => void onToggleModule(mod.id, checked)}
                    ariaLabel={`Toggle ${mod.name}`}
                  />
                </div>
              </div>
              <p className="text-xs text-[var(--styopify-text-muted)] leading-relaxed">{mod.description}</p>
            </div>

            <div className="pt-3 border-t border-[var(--styopify-border)] flex items-center justify-between gap-2 text-[11px] text-[var(--styopify-text-muted)]">
              <details className="min-w-0">
                <summary>Permissions</summary>
                <p className="mt-2 break-words">{mod.grantedPermissions.join(', ') || 'None'}</p>
              </details>
              {!mod.id.startsWith('mod-ambient') && !mod.id.startsWith('mod-glow') && (
                <button
                  type="button"
                  onClick={() => void onRemoveModule(mod.id)}
                  aria-label={`Uninstall ${mod.name}`}
                  className="p-1 hover:text-red-400 shrink-0"
                >
                  <Trash2 size={13} />
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Collapsible Sandbox Policy Reference */}
      <details className="advanced-details">
        <summary>Extension permissions &amp; privacy</summary>
        <div className="advanced-details__body space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <ShieldCheck size={16} style={{ color: accentColor }} />
            Permission details
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="space-y-1.5">
              <div className="font-medium text-[var(--styopify-text)]">Permitted Sandboxed Capabilities</div>
              <div className="text-[var(--styopify-text-muted)] font-mono-tabular leading-relaxed">
                {ALLOWED_MODULE_PERMISSIONS.join(' · ')}
              </div>
            </div>
            <div className="space-y-1.5">
              <div className="font-medium text-[var(--styopify-text)] flex items-center gap-1.5">
                <Lock size={12} /> Permanently Blocked Capabilities
              </div>
              <div className="text-[var(--styopify-text-muted)] font-mono-tabular leading-relaxed">
                {PERMANENTLY_BLOCKED_CAPABILITIES.join(' · ')}
              </div>
            </div>
          </div>
        </div>
      </details>
    </div>
  );
}
