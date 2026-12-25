import React, { useMemo, useState } from 'react';
import { Download, Table2, X } from 'lucide-react';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import type { PIDEdge, StreamData } from '../../types';

interface StreamTableDrawerProps {
  open: boolean;
  onClose: () => void;
}

const PHASES: Array<NonNullable<StreamData['phase']>> = ['Liquid', 'Vapor', 'Two-Phase', 'Solid'];

function csvEscape(v: unknown): string {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const StreamTableDrawer: React.FC<StreamTableDrawerProps> = ({ open, onClose }) => {
  const sheets = useWorkbenchStore((s) => s.sheets);
  const activeSheetId = useWorkbenchStore((s) => s.activeSheetId);
  const updateEdgeStream = useWorkbenchStore((s) => s.updateEdgeStream);
  const [scope, setScope] = useState<'active' | 'plant'>('active');

  const rows = useMemo(() => {
    const targetSheets = scope === 'plant' ? sheets : sheets.filter((s) => s.id === activeSheetId);
    const list: Array<{
      sheetId: string;
      sheetName: string;
      drawingNo: string;
      edge: PIDEdge;
      fromTag: string;
      toTag: string;
    }> = [];
    for (const sh of targetSheets) {
      const nodeMap = new Map(sh.nodes.map((n) => [n.id, n.data.tagId]));
      for (const edge of sh.edges) {
        const st = edge.data?.streamType ?? 'process';
        if (st !== 'process' && st !== 'utility') continue;
        list.push({
          sheetId: sh.id,
          sheetName: sh.name,
          drawingNo: sh.titleBlock.drawingNumber,
          edge,
          fromTag: nodeMap.get(edge.source) ?? edge.source,
          toTag: nodeMap.get(edge.target) ?? edge.target,
        });
      }
    }
    return list;
  }, [sheets, activeSheetId, scope]);

  if (!open) return null;

  const handleExportCsv = () => {
    const headers = [
      'Sheet',
      'Drawing No',
      'Stream No',
      'Stream Name',
      'From',
      'To',
      'Phase',
      'Mass Flow (kg/h)',
      'Temp (°C)',
      'Press (bar)',
      'Composition',
      'Line Number',
      'Size',
      'Pipe Spec',
      'Insulation',
    ];
    const lines = [
      headers.map(csvEscape).join(','),
      ...rows.map((r) => {
        const s = r.edge.data?.stream ?? {};
        return [
          r.sheetName,
          r.drawingNo,
          s.streamNo ?? '',
          s.name ?? '',
          r.fromTag,
          r.toTag,
          s.phase ?? '',
          s.massFlowKgH ?? '',
          s.temperatureC ?? '',
          s.pressureBar ?? '',
          s.compositionSummary ?? '',
          s.lineNumber ?? '',
          s.nominalSize ?? '',
          s.pipeSpec ?? '',
          s.insulation ?? '',
        ]
          .map(csvEscape)
          .join(',');
      }),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `plant_hmb_stream_table_${scope}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const parseOptNum = (val: string): number | null => {
    const t = val.trim();
    if (!t) return null;
    const n = Number(t);
    return Number.isFinite(n) ? n : null;
  };

  return (
    <div
      role="region"
      aria-label="Heat and Material Balance Stream Table"
      className="flex h-[240px] shrink-0 flex-col border-t border-slate-200 bg-white text-xs shadow-sm"
    >
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-slate-200 bg-slate-50 px-3">
        <div className="flex items-center gap-2.5">
          <Table2 className="h-3.5 w-3.5 text-piw-accent" />
          <span className="font-semibold text-slate-900">
            H&amp;MB Stream Table &amp; Pipe Line List
          </span>
          <span className="rounded-full bg-slate-200/80 px-2 py-0.5 font-mono text-[10px] text-slate-700">
            {rows.length} streams
          </span>
          <div className="inline-flex rounded-md bg-slate-200/70 p-0.5 text-[10.5px]">
            <button
              type="button"
              onClick={() => setScope('active')}
              className={`rounded px-2 py-0.5 font-medium ${
                scope === 'active' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              Active Sheet
            </button>
            <button
              type="button"
              onClick={() => setScope('plant')}
              className={`rounded px-2 py-0.5 font-medium ${
                scope === 'plant' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              Entire Plant ({sheets.length} sheets)
            </button>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={rows.length === 0}
            className="inline-flex h-6 items-center gap-1 rounded border border-slate-300 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
          >
            <Download className="h-3 w-3" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Stream Table"
            className="rounded p-1 text-slate-500 hover:bg-slate-200/70 hover:text-slate-900"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-auto">
        {rows.length === 0 ? (
          <div className="flex h-full items-center justify-center text-slate-400">
            Connect process or utility lines on the flowsheet to populate the H&amp;MB Stream Table.
          </div>
        ) : (
          <table className="w-full border-collapse text-[11px]">
            <thead className="sticky top-0 z-10 bg-slate-50 text-left text-[10px] font-semibold uppercase tracking-wide text-slate-500">
              <tr className="border-b border-slate-200">
                {scope === 'plant' && <th className="px-2 py-1.5">Drawing</th>}
                <th className="px-2 py-1.5">Stream #</th>
                <th className="px-2 py-1.5">From → To</th>
                <th className="px-2 py-1.5">Description</th>
                <th className="px-2 py-1.5">Phase</th>
                <th className="px-2 py-1.5">Flow (kg/h)</th>
                <th className="px-2 py-1.5">T (°C)</th>
                <th className="px-2 py-1.5">P (bar)</th>
                <th className="px-2 py-1.5">Composition</th>
                <th className="px-2 py-1.5">Line No.</th>
                <th className="px-2 py-1.5">Size / Spec</th>
                <th className="px-2 py-1.5">Insul.</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map(({ sheetId, drawingNo, edge, fromTag, toTag }) => {
                const s = edge.data?.stream ?? {};
                return (
                  <tr key={`${sheetId}-${edge.id}`} className="hover:bg-slate-50/70">
                    {scope === 'plant' && (
                      <td className="px-2 py-1 font-mono text-[10px] text-slate-500 whitespace-nowrap">
                        {drawingNo}
                      </td>
                    )}
                    <td className="px-1.5 py-1">
                      <input
                        type="text"
                        value={s.streamNo ?? ''}
                        onChange={(e) =>
                          updateEdgeStream(edge.id, { streamNo: e.target.value }, sheetId)
                        }
                        placeholder="S-101"
                        className="w-16 rounded border border-slate-200 px-1.5 py-0.5 font-mono text-[11px] focus:border-piw-accent focus:outline-none"
                      />
                    </td>
                    <td className="px-2 py-1 font-mono text-[10.5px] text-slate-700 whitespace-nowrap">
                      {fromTag} → {toTag}
                    </td>
                    <td className="px-1.5 py-1">
                      <input
                        type="text"
                        value={s.name ?? ''}
                        onChange={(e) =>
                          updateEdgeStream(edge.id, { name: e.target.value }, sheetId)
                        }
                        placeholder="Stream name"
                        className="w-36 rounded border border-slate-200 px-1.5 py-0.5 text-[11px] focus:border-piw-accent focus:outline-none"
                      />
                    </td>
                    <td className="px-1.5 py-1">
                      <select
                        value={s.phase ?? 'Liquid'}
                        onChange={(e) =>
                          updateEdgeStream(
                            edge.id,
                            { phase: e.target.value as StreamData['phase'] },
                            sheetId
                          )
                        }
                        className="rounded border border-slate-200 bg-white px-1 py-0.5 text-[10.5px] focus:border-piw-accent focus:outline-none"
                      >
                        {PHASES.map((p) => (
                          <option key={p} value={p}>
                            {p}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-1.5 py-1">
                      <input
                        type="number"
                        step="any"
                        value={s.massFlowKgH ?? ''}
                        onChange={(e) =>
                          updateEdgeStream(
                            edge.id,
                            { massFlowKgH: parseOptNum(e.target.value) },
                            sheetId
                          )
                        }
                        className="w-20 rounded border border-slate-200 px-1.5 py-0.5 font-mono text-[11px] focus:border-piw-accent focus:outline-none"
                      />
                    </td>
                    <td className="px-1.5 py-1">
                      <input
                        type="number"
                        step="any"
                        value={s.temperatureC ?? ''}
                        onChange={(e) =>
                          updateEdgeStream(
                            edge.id,
                            { temperatureC: parseOptNum(e.target.value) },
                            sheetId
                          )
                        }
                        className="w-16 rounded border border-slate-200 px-1.5 py-0.5 font-mono text-[11px] focus:border-piw-accent focus:outline-none"
                      />
                    </td>
                    <td className="px-1.5 py-1">
                      <input
                        type="number"
                        step="any"
                        value={s.pressureBar ?? ''}
                        onChange={(e) =>
                          updateEdgeStream(
                            edge.id,
                            { pressureBar: parseOptNum(e.target.value) },
                            sheetId
                          )
                        }
                        className="w-16 rounded border border-slate-200 px-1.5 py-0.5 font-mono text-[11px] focus:border-piw-accent focus:outline-none"
                      />
                    </td>
                    <td className="px-1.5 py-1">
                      <input
                        type="text"
                        value={s.compositionSummary ?? ''}
                        onChange={(e) =>
                          updateEdgeStream(
                            edge.id,
                            { compositionSummary: e.target.value },
                            sheetId
                          )
                        }
                        placeholder="A: 80%, B: 20%"
                        className="w-36 rounded border border-slate-200 px-1.5 py-0.5 font-mono text-[10.5px] focus:border-piw-accent focus:outline-none"
                      />
                    </td>
                    <td className="px-1.5 py-1">
                      <input
                        type="text"
                        value={s.lineNumber ?? ''}
                        onChange={(e) =>
                          updateEdgeStream(edge.id, { lineNumber: e.target.value }, sheetId)
                        }
                        placeholder='4"-P-101-CS150'
                        className="w-32 rounded border border-slate-200 px-1.5 py-0.5 font-mono text-[10.5px] focus:border-piw-accent focus:outline-none"
                      />
                    </td>
                    <td className="px-1.5 py-1">
                      <div className="flex gap-1">
                        <input
                          type="text"
                          value={s.nominalSize ?? ''}
                          onChange={(e) =>
                            updateEdgeStream(edge.id, { nominalSize: e.target.value }, sheetId)
                          }
                          placeholder='4"'
                          className="w-10 rounded border border-slate-200 px-1 py-0.5 font-mono text-[10.5px] focus:border-piw-accent focus:outline-none"
                        />
                        <input
                          type="text"
                          value={s.pipeSpec ?? ''}
                          onChange={(e) =>
                            updateEdgeStream(edge.id, { pipeSpec: e.target.value }, sheetId)
                          }
                          placeholder="SS316"
                          className="w-14 rounded border border-slate-200 px-1 py-0.5 font-mono text-[10.5px] focus:border-piw-accent focus:outline-none"
                        />
                      </div>
                    </td>
                    <td className="px-1.5 py-1">
                      <input
                        type="text"
                        value={s.insulation ?? ''}
                        onChange={(e) =>
                          updateEdgeStream(edge.id, { insulation: e.target.value }, sheetId)
                        }
                        placeholder="H (50mm)"
                        className="w-20 rounded border border-slate-200 px-1.5 py-0.5 text-[10.5px] focus:border-piw-accent focus:outline-none"
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
