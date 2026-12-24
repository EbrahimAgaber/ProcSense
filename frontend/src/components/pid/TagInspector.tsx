import React from 'react';
import { Trash2 } from 'lucide-react';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import type { InstrumentClass } from '../../types';

export const TagInspector: React.FC = () => {
  const selectedNodeId = useWorkbenchStore((s) => s.selectedNodeId);
  const tagRegistry = useWorkbenchStore((s) => s.tagRegistry);
  const dataset = useWorkbenchStore((s) => s.dataset);
  const updateTagSpec = useWorkbenchStore((s) => s.updateTagSpec);
  const deleteSelectedNode = useWorkbenchStore((s) => s.deleteSelectedNode);
  const faultNodeMap = useWorkbenchStore((s) => s.faultNodeMap);
  const setFaultNodeMap = useWorkbenchStore((s) => s.setFaultNodeMap);
  const nodeCount = useWorkbenchStore((s) => s.nodes.length);

  const selectedEntry = Object.values(tagRegistry).find((t) => t.nodeId === selectedNodeId);
  const columns = dataset?.columns.map((c) => c.name) ?? [];

  if (!selectedEntry) {
    return (
      <aside
        aria-label="Tag Inspector"
        className="flex h-full w-[272px] shrink-0 flex-col border-l border-piw-border bg-piw-surface p-4 text-xs"
      >
        <div className="mb-2 text-[13px] font-semibold text-piw-ink">Tag Inspector</div>
        <p className="mb-4 text-[12px] leading-relaxed text-piw-inkMuted">
          Select any vessel, valve, sensor, or PID controller on the canvas to edit its ISA-5.1 tag, alarm bounds, and dataset mapping.
        </p>

        <div className="mb-2 flex items-center justify-between border-t border-piw-border pt-3">
          <span className="text-[11px] font-medium text-piw-inkMuted">Registered Tags</span>
          <span className="font-mono tabular-nums text-[11px] text-piw-inkMuted">
            {Object.keys(tagRegistry).length}
          </span>
        </div>

        <div className="flex-1 divide-y divide-piw-border overflow-y-auto pr-0.5">
          {Object.values(tagRegistry).map((spec) => (
            <button
              key={spec.tagId}
              onClick={() => useWorkbenchStore.getState().setSelectedNodeId(spec.nodeId)}
              className="flex w-full items-center justify-between px-1.5 py-2 text-left transition-colors hover:bg-piw-canvas"
            >
              <span className="font-mono text-[11px] font-semibold text-piw-ink">{spec.tagId}</span>
              <span
                className={`truncate pl-2 font-mono text-[11px] ${
                  spec.mappedColumn ? 'text-piw-accent' : 'text-piw-inkMuted'
                }`}
              >
                {spec.mappedColumn || 'unmapped'}
              </span>
            </button>
          ))}
        </div>
      </aside>
    );
  }

  const parseOptNum = (val: string): number | undefined => {
    if (val.trim() === '') return undefined;
    const n = Number(val);
    return Number.isNaN(n) ? undefined : n;
  };

  const alarmWarnings: string[] = [];
  const { lolo, lo, hi, hihi } = selectedEntry;
  if (lolo !== undefined && lo !== undefined && lolo >= lo) {
    alarmWarnings.push('LoLo must be < Lo');
  }
  if (lo !== undefined && hi !== undefined && lo >= hi) {
    alarmWarnings.push('Lo must be < Hi');
  }
  if (hi !== undefined && hihi !== undefined && hi >= hihi) {
    alarmWarnings.push('Hi must be < HiHi');
  }
  if (lolo !== undefined && hi !== undefined && lolo >= hi) {
    alarmWarnings.push('LoLo must be < Hi');
  }
  if (lolo !== undefined && hihi !== undefined && lolo >= hihi) {
    alarmWarnings.push('LoLo must be < HiHi');
  }
  if (lo !== undefined && hihi !== undefined && lo >= hihi) {
    alarmWarnings.push('Lo must be < HiHi');
  }

  const inputClass =
    'w-full rounded-md border border-piw-borderStrong bg-piw-surface px-2.5 py-1.5 text-xs text-piw-ink transition-colors focus:border-piw-accent focus:outline-none';

  return (
    <aside
      aria-label="Tag Inspector"
      className="flex h-full w-[272px] shrink-0 flex-col border-l border-piw-border bg-piw-surface p-4 text-xs"
    >
      <div className="mb-3 flex items-center justify-between border-b border-piw-border pb-2.5">
        <div>
          <div className="text-[13px] font-semibold text-piw-ink">{selectedEntry.tagId}</div>
          <div className="text-[11px] text-piw-inkMuted">Tag Properties</div>
        </div>
        <button
          onClick={deleteSelectedNode}
          aria-label={`Delete ${selectedEntry.tagId}`}
          title="Delete selected node"
          className="rounded-md p-1.5 text-piw-inkMuted transition-colors hover:bg-piw-critSoft hover:text-piw-crit"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto pr-0.5">
        <div className="space-y-2.5">
          <div>
            <label htmlFor="tag-id-input" className="mb-1 block text-[11px] font-medium text-piw-inkSecondary">
              Tag ID (ISA-5.1)
            </label>
            <input
              id="tag-id-input"
              type="text"
              value={selectedEntry.tagId}
              onChange={(e) => updateTagSpec(selectedEntry.tagId, { tagId: e.target.value })}
              className={`${inputClass} font-mono`}
            />
          </div>

          <div>
            <label htmlFor="tag-desc-input" className="mb-1 block text-[11px] font-medium text-piw-inkSecondary">
              Description
            </label>
            <input
              id="tag-desc-input"
              type="text"
              value={selectedEntry.description}
              onChange={(e) => updateTagSpec(selectedEntry.tagId, { description: e.target.value })}
              className={inputClass}
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label htmlFor="tag-units-input" className="mb-1 block text-[11px] font-medium text-piw-inkSecondary">
                Units
              </label>
              <input
                id="tag-units-input"
                type="text"
                value={selectedEntry.units}
                onChange={(e) => updateTagSpec(selectedEntry.tagId, { units: e.target.value })}
                className={`${inputClass} font-mono`}
              />
            </div>
            <div>
              <label htmlFor="tag-class-select" className="mb-1 block text-[11px] font-medium text-piw-inkSecondary">
                ISA Class
              </label>
              <select
                id="tag-class-select"
                value={selectedEntry.instrumentClass}
                onChange={(e) =>
                  updateTagSpec(selectedEntry.tagId, {
                    instrumentClass: e.target.value as InstrumentClass,
                  })
                }
                className={`${inputClass} font-mono`}
              >
                {(['TT', 'LT', 'FT', 'PT', 'AT', 'OP', 'CUSTOM'] as InstrumentClass[]).map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* Dataset Column Mapping */}
        <div className="border-t border-piw-border pt-3">
          <label htmlFor="tag-col-map" className="mb-1.5 block text-[11px] font-semibold text-piw-ink">
            Mapped Dataset Column
          </label>
          {columns.length > 0 ? (
            <select
              id="tag-col-map"
              value={selectedEntry.mappedColumn ?? ''}
              onChange={(e) =>
                updateTagSpec(selectedEntry.tagId, {
                  mappedColumn: e.target.value || undefined,
                })
              }
              className={`${inputClass} font-mono`}
            >
              <option value="">Unmapped</option>
              {columns.map((col) => (
                <option key={col} value={col}>
                  {col}
                </option>
              ))}
            </select>
          ) : (
            <input
              id="tag-col-map"
              type="text"
              placeholder="e.g. TT-101"
              value={selectedEntry.mappedColumn ?? ''}
              onChange={(e) =>
                updateTagSpec(selectedEntry.tagId, {
                  mappedColumn: e.target.value || undefined,
                })
              }
              className={`${inputClass} font-mono`}
            />
          )}
        </div>

        {/* Operating & Alarm Limits */}
        <div className="border-t border-piw-border pt-3">
          <div className="mb-2 text-[11px] font-semibold text-piw-ink">
            Alarm Limits (DCS Reference)
          </div>
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                ['lolo', 'LoLo (Crit)'],
                ['hihi', 'HiHi (Crit)'],
                ['lo', 'Lo (Warn)'],
                ['hi', 'Hi (Warn)'],
                ['normalMin', 'Normal Min'],
                ['normalMax', 'Normal Max'],
              ] as const
            ).map(([field, label]) => (
              <div key={field}>
                <label htmlFor={`alarm-${field}`} className="mb-0.5 block text-[10px] text-piw-inkMuted">
                  {label}
                </label>
                <input
                  id={`alarm-${field}`}
                  type="number"
                  step="any"
                  value={selectedEntry[field] ?? ''}
                  onChange={(e) =>
                    updateTagSpec(selectedEntry.tagId, { [field]: parseOptNum(e.target.value) })
                  }
                  className="w-full rounded-md border border-piw-borderStrong bg-piw-surface px-2 py-1 font-mono tabular-nums text-[11px] text-piw-ink focus:border-piw-accent focus:outline-none"
                />
              </div>
            ))}
          </div>
          {alarmWarnings.length > 0 && (
            <div
              role="alert"
              className="mt-2 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[10px] font-medium text-amber-900"
            >
              Out-of-order alarm bounds: {alarmWarnings.join('; ')}.
            </div>
          )}
        </div>

        {/* Root-Cause Fault Membership */}
        <div className="border-t border-piw-border pt-3">
          <div className="mb-2 text-[11px] font-semibold text-piw-ink">
            Root-Cause Fault Mapping
          </div>
          <div className="space-y-1.5">
            {Object.entries(faultNodeMap).map(([faultName, nodeIds]) => {
              const checked = nodeIds.includes(selectedEntry.nodeId);
              return (
                <label key={faultName} className="flex cursor-pointer items-center gap-2 text-[11px] text-piw-inkSecondary">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => {
                      const next = e.target.checked
                        ? Array.from(new Set([...nodeIds, selectedEntry.nodeId]))
                        : nodeIds.filter((id) => id !== selectedEntry.nodeId);
                      setFaultNodeMap(faultName, next);
                    }}
                    className="h-3.5 w-3.5 rounded border-piw-borderStrong accent-piw-accent"
                  />
                  <span className="truncate font-mono">{faultName.replace(/_/g, ' ')}</span>
                </label>
              );
            })}
          </div>
          <div className="mt-2.5 text-[10px] text-piw-inkMuted tabular-nums">
            Canvas nodes: {nodeCount}
          </div>
        </div>
      </div>
    </aside>
  );
};
