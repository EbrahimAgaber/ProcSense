import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, RotateCcw } from 'lucide-react';

export interface ColorSwatchPickerProps {
  label: string;
  value: string;
  defaultValue: string;
  swatches: readonly string[];
  icon: React.ReactNode;
  onChange: (color: string) => void;
  onReset?: () => void;
  disabled?: boolean;
  showLabel?: boolean;
}

const POPOVER_WIDTH = 212;
const POPOVER_ESTIMATED_HEIGHT = 176;

function normalizeHexColor(input: string, fallback: string): string {
  const trimmed = input.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed.toUpperCase();
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const r = trimmed[1];
    const g = trimmed[2];
    const b = trimmed[3];
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  return fallback.toUpperCase();
}

export const ColorSwatchPicker: React.FC<ColorSwatchPickerProps> = ({
  label,
  value,
  defaultValue,
  swatches,
  icon,
  onChange,
  onReset,
  disabled = false,
  showLabel = false,
}) => {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const normalizedValue = normalizeHexColor(value, defaultValue);

  const updatePosition = useCallback(() => {
    const btn = buttonRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left = rect.left;
    if (left + POPOVER_WIDTH > vw - 8) {
      left = Math.max(8, vw - POPOVER_WIDTH - 8);
    }
    if (left < 8) left = 8;

    let top = rect.bottom + 4;
    if (top + POPOVER_ESTIMATED_HEIGHT > vh - 8 && rect.top - POPOVER_ESTIMATED_HEIGHT - 4 > 8) {
      top = rect.top - POPOVER_ESTIMATED_HEIGHT - 4;
    }
    setPos({ top, left });
  }, []);

  useEffect(() => {
    if (!open) return;
    updatePosition();

    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        (buttonRef.current?.contains(target) || popoverRef.current?.contains(target))
      ) {
        return;
      }
      setOpen(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
        buttonRef.current?.focus();
      }
    };

    const handleScroll = (e: Event) => {
      const target = e.target as Node | null;
      if (target && popoverRef.current?.contains(target)) return;
      setOpen(false);
    };

    const handleResize = () => {
      setOpen(false);
    };

    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleScroll, true);
    window.addEventListener('resize', handleResize);

    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleScroll, true);
      window.removeEventListener('resize', handleResize);
    };
  }, [open, updatePosition]);

  const handleToggle = () => {
    if (disabled) return;
    if (!open) {
      updatePosition();
    }
    setOpen((prev) => !prev);
  };

  const handleReset = () => {
    if (onReset) {
      onReset();
    } else {
      onChange(defaultValue);
    }
    setOpen(false);
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        disabled={disabled}
        onClick={handleToggle}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${label} (${normalizedValue})`}
        title={`${label}: ${normalizedValue}`}
        className={`inline-flex h-7 items-center gap-0.5 rounded-md px-1.5 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 disabled:cursor-not-allowed disabled:opacity-40 ${
          open
            ? 'bg-blue-50 text-piw-accent ring-1 ring-blue-200'
            : 'text-slate-700 hover:bg-slate-200/70 hover:text-slate-900'
        }`}
      >
        <span className="flex flex-col items-center justify-center leading-none">
          <span className="flex items-center justify-center">{icon}</span>
          <span
            aria-hidden="true"
            className="mt-[2px] h-[3px] w-3.5 rounded-[1px] border border-black/15"
            style={{ backgroundColor: normalizedValue }}
          />
        </span>
        {showLabel && <span className="text-[10.5px] text-piw-inkSecondary">{label}</span>}
        <ChevronDown className="h-2.5 w-2.5 text-piw-inkMuted" />
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popoverRef}
            role="dialog"
            aria-label={label}
            style={{ top: pos.top, left: pos.left, width: POPOVER_WIDTH }}
            className="fixed z-[60] rounded-lg border border-piw-borderStrong bg-piw-surface p-2.5 shadow-lg"
          >
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-piw-ink">{label}</span>
              <span className="rounded bg-piw-subtle px-1.5 py-0.5 font-mono text-[10px] font-medium text-piw-inkSecondary">
                {normalizedValue}
              </span>
            </div>

            <div className="grid grid-cols-6 gap-1.5">
              {swatches.map((hex) => {
                const upper = hex.toUpperCase();
                const isSelected = normalizedValue === upper;
                const isLight =
                  upper === '#FFFFFF' ||
                  upper === '#FAFBFD' ||
                  upper === '#EFF6FF' ||
                  upper === '#ECFEFF' ||
                  upper === '#F0FDF4' ||
                  upper === '#FFFBEB' ||
                  upper === '#FEF2F2' ||
                  upper === '#F5F3FF' ||
                  upper === '#F1F5F9' ||
                  upper === '#E2E8F0';
                return (
                  <button
                    key={hex}
                    type="button"
                    title={upper}
                    aria-label={`${label} ${upper}`}
                    aria-pressed={isSelected}
                    onClick={() => {
                      onChange(upper);
                      setOpen(false);
                    }}
                    className={`relative flex h-6 w-6 items-center justify-center rounded border transition-transform hover:scale-110 ${
                      isSelected
                        ? 'border-piw-accent ring-2 ring-blue-500/35'
                        : 'border-slate-300/90'
                    }`}
                    style={{ backgroundColor: upper }}
                  >
                    {isSelected && (
                      <Check
                        className={`h-3 w-3 ${isLight ? 'text-slate-900' : 'text-white'}`}
                        strokeWidth={2.75}
                      />
                    )}
                  </button>
                );
              })}
            </div>

            <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-piw-border pt-2">
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-[10.5px] font-medium text-piw-inkSecondary hover:text-piw-ink">
                <input
                  type="color"
                  value={normalizedValue}
                  onChange={(e) => onChange(e.target.value.toUpperCase())}
                  aria-label={`Custom ${label}`}
                  className="h-5 w-6 cursor-pointer rounded border border-piw-borderStrong bg-transparent p-0"
                />
                <span>Custom</span>
              </label>

              <button
                type="button"
                onClick={handleReset}
                className="inline-flex items-center gap-1 rounded border border-piw-borderStrong bg-piw-subtle px-2 py-0.5 text-[10.5px] font-medium text-piw-inkSecondary transition-colors hover:bg-piw-hover hover:text-piw-ink"
              >
                <RotateCcw className="h-2.5 w-2.5" />
                Reset
              </button>
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
