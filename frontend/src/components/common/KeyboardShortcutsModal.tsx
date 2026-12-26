import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, Play, Search, X } from 'lucide-react';
import {
  detectMacPlatform,
  filterShortcuts,
  formatShortcutChord,
  groupShortcutsByCategory,
  PROCSENSE_SHORTCUTS,
  SHORTCUT_CATEGORIES,
  type ShortcutActionId,
  type ShortcutCategoryId,
  type ShortcutEntry,
} from '../../utils/keyboardShortcuts';

export interface KeyboardShortcutsModalProps {
  open: boolean;
  onClose: () => void;
  onRunAction?: (actionId: ShortcutActionId) => void;
}

export const KeyboardShortcutsModal: React.FC<KeyboardShortcutsModalProps> = ({
  open,
  onClose,
  onRunAction,
}) => {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<ShortcutCategoryId>('all');
  const [isMac, setIsMac] = useState<boolean>(() => detectMacPlatform());
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setCategory('all');
    const frame = window.requestAnimationFrame(() => {
      searchInputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (query.trim().length > 0 && document.activeElement === searchInputRef.current) {
          setQuery('');
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, query, onClose]);

  const filtered = useMemo(
    () => filterShortcuts(PROCSENSE_SHORTCUTS, query, category, isMac),
    [query, category, isMac]
  );

  const grouped = useMemo(() => groupShortcutsByCategory(filtered), [filtered]);

  if (!open) return null;

  const handleRunEntry = (entry: ShortcutEntry) => {
    if (!entry.actionId || !onRunAction) return;
    onClose();
    onRunAction(entry.actionId);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="keyboard-shortcuts-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[86vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-piw-borderStrong bg-piw-surface shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-piw-border px-6 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Keyboard className="h-4 w-4 shrink-0 text-piw-accent" />
              <h2
                id="keyboard-shortcuts-title"
                className="text-[15px] font-semibold text-piw-ink"
              >
                Keyboard Shortcuts Reference
              </h2>
            </div>
            <p className="mt-1 text-xs text-piw-inkMuted">
              Press <kbd className="rounded border border-slate-300 bg-slate-50 px-1 py-0.5 font-mono text-[10.5px] font-semibold text-slate-700">F1</kbd> anytime to toggle this guide · Click Run on an action to execute it immediately
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {/* Platform Keymap Switcher */}
            <div
              role="group"
              aria-label="Operating system keymap"
              className="inline-flex rounded-lg border border-piw-border bg-piw-canvas p-0.5 text-[11px]"
            >
              <button
                type="button"
                onClick={() => setIsMac(false)}
                aria-pressed={!isMac}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                  !isMac
                    ? 'bg-piw-surface font-semibold text-piw-ink shadow-xs'
                    : 'text-piw-inkSecondary hover:text-piw-ink'
                }`}
              >
                Win / Linux
              </button>
              <button
                type="button"
                onClick={() => setIsMac(true)}
                aria-pressed={isMac}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                  isMac
                    ? 'bg-piw-surface font-semibold text-piw-ink shadow-xs'
                    : 'text-piw-inkSecondary hover:text-piw-ink'
                }`}
              >
                macOS
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close keyboard shortcuts"
              className="rounded-md p-1.5 text-piw-inkMuted transition-colors hover:bg-piw-subtle hover:text-piw-ink"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Interactive Search & Category Filter Bar */}
        <div className="space-y-3 border-b border-piw-border bg-piw-canvas/70 px-6 py-3.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              ref={searchInputRef}
              id="shortcuts-search-input"
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by command, module, or key (e.g. Save, Ctrl+S, FDD, Undo, Space)…"
              aria-label="Filter keyboard shortcuts"
              className="w-full rounded-lg border border-piw-borderStrong bg-piw-surface py-2 pl-9 pr-8 text-xs text-piw-ink placeholder:text-slate-400 focus:border-piw-accent focus:outline-none focus:ring-2 focus:ring-blue-500/15"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  searchInputRef.current?.focus();
                }}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div
            role="tablist"
            aria-label="Shortcut categories"
            className="flex flex-wrap items-center gap-1"
          >
            {SHORTCUT_CATEGORIES.map((cat) => {
              const active = category === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setCategory(cat.id)}
                  className={`rounded-md px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                    active
                      ? 'bg-piw-accent text-white shadow-xs'
                      : 'text-piw-inkSecondary hover:bg-slate-200/70 hover:text-piw-ink'
                  }`}
                >
                  {cat.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Shortcut List */}
        <div className="flex-1 overflow-y-auto px-6 py-4">
          {grouped.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <p className="text-sm font-medium text-piw-ink">No matching shortcuts found</p>
              <p className="mt-1 text-xs text-piw-inkMuted">
                Try clearing your filter or searching for &ldquo;Save&rdquo;, &ldquo;Flowsheet&rdquo;, or &ldquo;Undo&rdquo;.
              </p>
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setCategory('all');
                }}
                className="mt-3 rounded-md border border-piw-borderStrong bg-piw-surface px-3 py-1.5 text-xs font-medium text-piw-ink hover:bg-piw-subtle"
              >
                Reset Filters
              </button>
            </div>
          ) : (
            <div className="space-y-6">
              {grouped.map((group) => (
                <section key={group.category} aria-label={group.label}>
                  <div className="mb-2 flex items-baseline justify-between border-b border-piw-border pb-1.5">
                    <h3 className="text-xs font-semibold text-piw-ink">{group.label}</h3>
                    <span className="font-mono text-[11px] tabular-nums text-piw-inkMuted">
                      {group.items.length} {group.items.length === 1 ? 'shortcut' : 'shortcuts'}
                    </span>
                  </div>

                  <div className="divide-y divide-piw-border/60">
                    {group.items.map((entry) => {
                      const chord = formatShortcutChord(entry, isMac);
                      const runnable = Boolean(entry.actionId && onRunAction);
                      return (
                        <div
                          key={entry.id}
                          className="group flex items-center justify-between gap-4 py-2.5"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="text-[12.5px] font-medium text-piw-ink">
                              {entry.title}
                            </div>
                            <div className="mt-0.5 text-[11.5px] text-piw-inkMuted">
                              {entry.description}
                            </div>
                          </div>

                          <div className="flex items-center gap-2.5 shrink-0">
                            {runnable && (
                              <button
                                type="button"
                                onClick={() => handleRunEntry(entry)}
                                title={`Execute ${entry.title}`}
                                className="inline-flex items-center gap-1 rounded-md border border-piw-borderStrong bg-piw-surface px-2 py-1 text-[11px] font-medium text-piw-inkSecondary opacity-0 transition-all hover:border-piw-accent hover:bg-blue-50 hover:text-piw-accent focus:opacity-100 group-hover:opacity-100"
                              >
                                <Play className="h-2.5 w-2.5" />
                                <span>Run</span>
                              </button>
                            )}

                            <div
                              className="inline-flex items-center gap-1"
                              aria-label={chord.join(' plus ')}
                            >
                              {chord.map((keyLabel, idx) => (
                                <React.Fragment key={`${entry.id}-${idx}`}>
                                  {idx > 0 && !isMac && (
                                    <span className="text-[10px] text-slate-400" aria-hidden="true">
                                      +
                                    </span>
                                  )}
                                  <kbd className="inline-flex min-w-[24px] items-center justify-center rounded border border-slate-300 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-800 shadow-[0_1px_0_rgba(15,23,42,0.12)]">
                                    {keyLabel}
                                  </kbd>
                                </React.Fragment>
                              ))}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-piw-border bg-piw-subtle/40 px-6 py-3 text-[11.5px] text-piw-inkMuted">
          <div className="flex items-center gap-2">
            <span className="font-mono tabular-nums">
              Showing {filtered.length} of {PROCSENSE_SHORTCUTS.length}
            </span>
            <span aria-hidden="true">·</span>
            <span>Hover any actionable row to run directly</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-piw-borderStrong bg-piw-surface px-3.5 py-1.5 text-xs font-medium text-piw-ink hover:bg-piw-subtle"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
