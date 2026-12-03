interface ToggleSwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
  description?: string;
  ariaLabel?: string;
  size?: 'sm' | 'md';
  disabled?: boolean;
  id?: string;
}

export function ToggleSwitch({
  checked,
  onChange,
  label,
  description,
  ariaLabel,
  size = 'md',
  disabled = false,
  id,
}: ToggleSwitchProps) {
  const trackCls = size === 'sm' ? 'w-9 h-5' : 'w-11 h-6';
  const knobCls = size === 'sm' ? 'w-3.5 h-3.5' : 'w-4 h-4';
  const knobTranslate =
    size === 'sm'
      ? checked
        ? 'translate-x-[18px]'
        : 'translate-x-[3px]'
      : checked
        ? 'translate-x-[23px]'
        : 'translate-x-[3px]';

  const switchButton = (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel || label || 'Toggle option'}
      disabled={disabled}
      onClick={() => {
        if (!disabled) onChange(!checked);
      }}
      className={`relative inline-flex shrink-0 items-center rounded-full border transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--styopify-accent)] ${trackCls} ${
        disabled ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer'
      }`}
      style={{
        backgroundColor: checked ? 'var(--styopify-accent)' : 'var(--styopify-surface-elevated)',
        borderColor: checked ? 'var(--styopify-accent)' : 'var(--styopify-border)',
      }}
    >
      <span
        aria-hidden="true"
        className={`inline-block rounded-full shadow-sm transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] ${knobCls} ${knobTranslate}`}
        style={{
          backgroundColor: checked ? 'var(--styopify-accent-ink)' : 'var(--styopify-text-muted)',
        }}
      />
    </button>
  );

  if (!label && !description) {
    return switchButton;
  }

  return (
    <div className="flex items-center justify-between gap-4">
      <div className="min-w-0">
        {label && (
          <label
            htmlFor={id}
            onClick={() => {
              if (!disabled) onChange(!checked);
            }}
            className="text-sm font-medium text-[var(--styopify-text)] cursor-pointer select-none block"
          >
            {label}
          </label>
        )}
        {description && (
          <p className="text-xs text-[var(--styopify-text-muted)] mt-0.5 leading-relaxed">{description}</p>
        )}
      </div>
      {switchButton}
    </div>
  );
}
