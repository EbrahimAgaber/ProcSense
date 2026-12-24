import React from 'react';
import { AlertTriangle, Link2, Trash2 } from 'lucide-react';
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
  const nodes = useWorkbenchStore((s) => s.nodes);

  const selectedEntry = Object.values(tagRegistry).find((t) => t.nodeId === selectedNodeId);
  const columns = dataset?.columns.map((c) => c.name) ?? [];

  if (!selectedEntry) {
    return (
      <div className="flex h-full w-64 shrink-0 flex-col border-l border-dcs-border bg-dcs-surface p-3 text-xs">
        <div className="mb-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">
          Tag Inspector
        </div>
        <div className="rounded-lg border border-dashed border-dcs-border bg-dcs-bg/60 p-3 text-slate-400">
          Select any equipment, valve, sensor bubble, or PID controller on the P&amp;ID canvas to edit its Tag ID,
          operating limits, and CSV column mapping.
        </div>

        <div className="mt-4 mb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
          Registered Tags ({Object.keys(tagRegistry).length})
        </div>
        <div className="flex-1 space-y-1 overflow-y-auto pr-0.5">
          {Object.values(tagRegistry).map((spec) => (
            <button
              key={spec.tagId}
              onClick={() => useWorkbenchStore.getState().setSelectedNodeId(spec.nodeId)}
              className="flex w-full items-center justify-between rounded border border-dcs-border/70 bg-dcs-panel/50 px-2 py-1 text-left hover:border-sky-500/60"
            >
              <span className="font-mono font-semibold text-slate-200">{spec.tagId}</span>
              <span className="truncate pl-2 font-mono text-[10px] text-sky-400">
                {spec.mappedColumn || 'unmapped'}
              </span>
            </button>
          ))}
        </div>
      </div>
    );
  }

  const parseOptNum = (val: string): number | undefined => {
    if (val.trim() === '') return undefined;
    const n = Number(val);
    return Number.isNaN(n) ? undefined : n;
  };

  return (
    <div className="flex h-full w-64 shrink-0 flex-col border-l border-dcs-border bg-dcs-surface p-3 text-xs">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-[10px] font-bold uppercase tracking-wider text-sky-400">
          Tag Inspector
        </span>
        <button
          onClick={deleteSelectedNode}
          title="Delete selected node"
          className="rounded p-1 text-slate-400 hover:bg-red-500/20 hover:text-red-400"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="flex-1 space-y-2.5 overflow-y-auto pr-0.5">
        <div>
          <label className="mb-0.5 block text-[10px] text-slate-400">Tag ID (ISA-5.1)</label>
          <input
            type="text"
            value={selectedEntry.tagId}
            onChange={(e) => updateTagSpec(selectedEntry.tagId, { tagId: e.target.value })}
            className="w-full rounded border border-dcs-border bg-dcs-bg px-2 py-1 font-mono text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
          />
        </div>

        <div>
          <label className="mb-0.5 block text-[10px] text-slate-400">Description</label>
          <input
            type="text"
            value={selectedEntry.description}
            onChange={(e) => updateTagSpec(selectedEntry.tagId, { description: e.target.value })}
            className="w-full rounded border border-dcs-border bg-dcs-bg px-2 py-1 text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
          />
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="mb-0.5 block text-[10px] text-slate-400">Eng. Units</label>
            <input
              type="text"
              value={selectedEntry.units}
              onChange={(e) => updateTagSpec(selectedEntry.tagId, { units: e.target.value })}
              className="w-full rounded border border-dcs-border bg-dcs-bg px-2 py-1 font-mono text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-0.5 block text-[10px] text-slate-400">ISA Class</label>
            <select
              value={selectedEntry.instrumentClass}
              onChange={(e) =>
                updateTagSpec(selectedEntry.tagId, {
                  instrumentClass: e.target.value as InstrumentClass,
                })
              }
              className="w-full rounded border border-dcs-border bg-dcs-bg px-1.5 py-1 font-mono text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
            >
              {(['TT', 'LT', 'FT', 'PT', 'AT', 'OP', 'CUSTOM'] as InstrumentClass[]).map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Dataset Column Mapping */}
        <div className="rounded-lg border border-sky-500/30 bg-sky-950/20 p-2">
          <div className="mb-1 flex items-center gap-1 text-[10px] font-semibold text-sky-300">
            <Link2 className="h-3 w-3" /> Mapped Dataset Column
          </div>
          {columns.length > 0 ? (
            <select
              value={selectedEntry.mappedColumn ?? ''}
              onChange={(e) =>
                updateTagSpec(selectedEntry.tagId, {
                  mappedColumn: e.target.value || undefined,
                })
              }
              className="w-full rounded border border-dcs-border bg-dcs-bg px-1.5 py-1 font-mono text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
            >
              <option value="">— Unmapped —</option>
              {columns.map((col) => (
                <option key={col} value={col}>
                  {col}
                </option>
              ))}
            </select>
          ) : (
            <input
              type="text"
              placeholder="e.g. TT-101"
              value={selectedEntry.mappedColumn ?? ''}
              onChange={(e) =>
                updateTagSpec(selectedEntry.tagId, {
                  mappedColumn: e.target.value || undefined,
                })
              }
              className="w-full rounded border border-dcs-border bg-dcs-bg px-2 py-1 font-mono text-xs text-slate-100"
            />
          )}
        </div>

        {/* Operating & Alarm Limits */}
        <div className="rounded-lg border border-dcs-border bg-dcs-bg/70 p-2">
          <div className="mb-1.5 flex items-center gap-1 text-[10px] font-semibold text-amber-400">
            <AlertTriangle className="h-3 w-3" /> Alarm Limits (DCS / Delay Ref)
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {(
              [
                ['lolo', 'LoLo (Crit)'],
                ['hihi', 'HiHi (Crit)'],
                ['lo', 'Lo (Warn)'],
                ['hi', 'Hi (Warn)'],
                ['normalMin', 'Norm Min'],
                ['normalMax', 'Norm Max'],
              ] as const
            ).map(([field, label]) => (
              <div key={field}>
                <label className="block text-[9px] text-slate-400">{label}</label>
                <input
                  type="number"
                  step="any"
                  value={selectedEntry[field] ?? ''}
                  onChange={(e) =>
                    updateTagSpec(selectedEntry.tagId, { [field]: parseOptNum(e.target.value) })
                  }
                  className="w-full rounded border border-dcs-border bg-dcs-surface px-1.5 py-0.5 font-mono text-[11px] text-slate-100 focus:border-amber-400 focus:outline-none"
                />
              </div>
            ))}
          </div>
        </div>

        {/* Root-Cause Fault Membership */}
        <div className="rounded-lg border border-dcs-border bg-dcs-bg/70 p-2">
          <div className="mb-1 text-[10px] font-semibold text-slate-300">
            Root-Cause Fault Highlighting
          </div>
          <div className="space-y-1">
            {Object.entries(faultNodeMap).map(([faultName, nodeIds]) => {
              const checked = nodeIds.includes(selectedEntry.nodeId);
              return (
                <label key={faultName} className="flex cursor-pointer items-center gap-1.5 text-[10px] text-slate-300">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => {
                      const next = e.target.checked
                        ? Array.from(new Set([...nodeIds, selectedEntry.nodeId]))
                        : nodeIds.filter((id) => id !== selectedEntry.nodeId);
                      setFaultNodeMap(faultName, next);
                    }}
                    className="rounded border-slate-600 bg-dcs-surface text-red-500"
                  />
                  <span className="truncate font-mono">{faultName}</span>
                </label>
              );
            })}
          </div>
          <div className="mt-1 text-[9px] text-slate-500">
            Total canvas nodes: {nodes.length}
          </div>
        </div>
      </div>
    </div>
  );
};
