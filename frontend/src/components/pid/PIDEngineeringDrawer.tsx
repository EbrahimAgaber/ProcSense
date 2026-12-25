import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Download,
  Info,
  X,
  XCircle,
} from 'lucide-react';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import {
  buildEquipmentList,
  buildInstrumentIndex,
  buildLineList,
  rowsToSafeCsv,
  runPidDesignRuleCheck,
} from '../../utils/pidEngineeringAudit';

interface PIDEngineeringDrawerProps {
  open: boolean;
  onClose: () => void;
}

type DrawerTab = 'drc' | 'equipment' | 'instruments' | 'lines';

function triggerCsvDownload(filename: string, csvContent: string): void {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export const PIDEngineeringDrawer: React.FC<PIDEngineeringDrawerProps> = ({ open, onClose }) => {
  const sheets = useWorkbenchStore((s) => s.sheets);
  const tagRegistry = useWorkbenchStore((s) => s.tagRegistry);
  const setActiveSheet = useWorkbenchStore((s) => s.setActiveSheet);
  const setSelectedNodeId = useWorkbenchStore((s) => s.setSelectedNodeId);
  const [tab, setTab] = useState<DrawerTab>('drc');

  const findings = useMemo(
    () => (open ? runPidDesignRuleCheck(sheets, tagRegistry) : []),
    [open, sheets, tagRegistry]
  );
  const equipmentRows = useMemo(
    () => (open ? buildEquipmentList(sheets, tagRegistry) : []),
    [open, sheets, tagRegistry]
  );
  const instrumentRows = useMemo(
    () => (open ? buildInstrumentIndex(sheets, tagRegistry) : []),
    [open, sheets, tagRegistry]
  );
  const lineRows = useMemo(() => (open ? buildLineList(sheets) : []), [open, sheets]);

  if (!open) return null;

  const errorCount = findings.filter((f) => f.severity === 'error').length;
  const warnCount = findings.filter((f) => f.severity === 'warning').length;

  const handleExportCurrentCsv = () => {
    if (tab === 'equipment') {
      const csv = rowsToSafeCsv(
        [
          { key: 'sheet', label: 'Sheet' },
          { key: 'tag', label: 'Tag' },
          { key: 'kind', label: 'Type' },
          { key: 'label', label: 'Label' },
          { key: 'description', label: 'Description' },
          { key: 'failSafe', label: 'Fail-Safe' },
          { key: 'mappedColumn', label: 'Mapped Column' },
        ],
        equipmentRows
      );
      triggerCsvDownload('procsense_equipment_list.csv', csv);
    } else if (tab === 'instruments') {
      const csv = rowsToSafeCsv(
        [
          { key: 'sheet', label: 'Sheet' },
          { key: 'tag', label: 'Tag' },
          { key: 'instrumentClass', label: 'ISA Class' },
          { key: 'description', label: 'Description' },
          { key: 'units', label: 'Units' },
          { key: 'lo', label: 'Lo' },
          { key: 'hi', label: 'Hi' },
          { key: 'lolo', label: 'LoLo' },
          { key: 'hihi', label: 'HiHi' },
          { key: 'mappedColumn', label: 'Mapped Column' },
        ],
        instrumentRows
      );
      triggerCsvDownload('procsense_instrument_index.csv', csv);
    } else if (tab === 'lines') {
      const csv = rowsToSafeCsv(
        [
          { key: 'sheet', label: 'Sheet' },
          { key: 'streamNo', label: 'Stream No' },
          { key: 'lineNumber', label: 'Line Number' },
          { key: 'fromTag', label: 'From' },
          { key: 'toTag', label: 'To' },
          { key: 'service', label: 'Service' },
          { key: 'nominalSize', label: 'Size' },
          { key: 'pipeSpec', label: 'Pipe Spec' },
          { key: 'insulation', label: 'Insulation' },
          { key: 'phase', label: 'Phase' },
          { key: 'massFlowKgH', label: 'Flow (kg/h)' },
          { key: 'temperatureC', label: 'Temp (C)' },
          { key: 'pressureBar', label: 'Press (bar)' },
        ],
        lineRows
      );
      triggerCsvDownload('procsense_line_list.csv', csv);
    }
  };

  return (
    <div className="flex h-64 shrink-0 flex-col border-t border-slate-200 bg-white text-xs shadow-lg">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-1.5">
        <div className="flex items-center gap-2">
          <ClipboardCheck className="h-3.5 w-3.5 text-piw-accent" />
          <span className="font-semibold text-slate-900">Engineering Audit &amp; Schedules</span>
          <div className="ml-2 inline-flex rounded-md border border-slate-200 bg-white p-0.5 text-[11px]">
            {(
              [
                { id: 'drc', label: `ISA-5.1 Rules (${findings.length})` },
                { id: 'equipment', label: `Equipment List (${equipmentRows.length})` },
                { id: 'instruments', label: `Instrument Index (${instrumentRows.length})` },
                { id: 'lines', label: `Line List (${lineRows.length})` },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`rounded px-2 py-0.5 font-medium transition-colors ${
                  tab === t.id ? 'bg-piw-accent text-white' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2">
          {tab !== 'drc' && (
            <button
              type="button"
              onClick={handleExportCurrentCsv}
              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
            >
              <Download className="h-3 w-3" /> Export CSV
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close engineering drawer"
            className="rounded p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-auto p-3">
        {tab === 'drc' && (
          <div className="space-y-2">
            <div className="flex items-center gap-3 text-[11px]">
              <span className="font-semibold text-red-700">{errorCount} Errors</span>
              <span className="font-semibold text-amber-700">{warnCount} Warnings</span>
              <span className="text-slate-500">
                {findings.length - errorCount - warnCount} Info · Click any row to locate on canvas
              </span>
            </div>
            {findings.length === 0 ? (
              <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-800">
                <CheckCircle2 className="h-4 w-4" />
                <span>All ISA-5.1 / P&amp;ID design rules passed with zero findings.</span>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                {findings.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => {
                      setActiveSheet(f.sheetId);
                      if (f.nodeId) setSelectedNodeId(f.nodeId);
                    }}
                    className="flex w-full items-start gap-2.5 px-3 py-2 text-left transition-colors hover:bg-slate-50"
                  >
                    {f.severity === 'error' ? (
                      <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600" />
                    ) : f.severity === 'warning' ? (
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                    ) : (
                      <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-600" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="rounded bg-slate-100 px-1.5 py-0.2 font-mono text-[10px] font-bold text-slate-700">
                          {f.code}
                        </span>
                        <span className="font-mono text-[10px] text-slate-500">{f.sheetName}</span>
                      </div>
                      <div className="mt-0.5 text-[11px] font-medium text-slate-900">{f.message}</div>
                      <div className="text-[10px] text-slate-500">{f.recommendation}</div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === 'equipment' && (
          <table className="w-full text-left text-[11px]">
            <thead>
              <tr className="border-b border-slate-200 text-[10px] uppercase text-slate-500">
                <th className="py-1.5 pr-3">Sheet</th>
                <th className="py-1.5 pr-3">Tag</th>
                <th className="py-1.5 pr-3">Type</th>
                <th className="py-1.5 pr-3">Description</th>
                <th className="py-1.5 pr-3">Fail-Safe</th>
                <th className="py-1.5">Mapped Column</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono">
              {equipmentRows.map((r, i) => (
                <tr key={`${r.sheet}-${r.tag}-${i}`}>
                  <td className="py-1 pr-3 text-slate-500">{r.sheet}</td>
                  <td className="py-1 pr-3 font-semibold text-slate-900">{r.tag}</td>
                  <td className="py-1 pr-3">{r.kind}</td>
                  <td className="py-1 pr-3 font-sans">{r.description}</td>
                  <td className="py-1 pr-3">{r.failSafe}</td>
                  <td className="py-1">{r.mappedColumn}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {tab === 'instruments' && (
          <table className="w-full text-left text-[11px]">
            <thead>
              <tr className="border-b border-slate-200 text-[10px] uppercase text-slate-500">
                <th className="py-1.5 pr-3">Sheet</th>
                <th className="py-1.5 pr-3">Tag</th>
                <th className="py-1.5 pr-3">Class</th>
                <th className="py-1.5 pr-3">Units</th>
                <th className="py-1.5 pr-3">Lo / Hi</th>
                <th className="py-1.5 pr-3">LoLo / HiHi</th>
                <th className="py-1.5">Mapped Column</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono">
              {instrumentRows.map((r, i) => (
                <tr key={`${r.sheet}-${r.tag}-${i}`}>
                  <td className="py-1 pr-3 text-slate-500">{r.sheet}</td>
                  <td className="py-1 pr-3 font-semibold text-slate-900">{r.tag}</td>
                  <td className="py-1 pr-3">{r.instrumentClass}</td>
                  <td className="py-1 pr-3">{r.units}</td>
                  <td className="py-1 pr-3">
                    {r.lo} / {r.hi}
                  </td>
                  <td className="py-1 pr-3">
                    {r.lolo} / {r.hihi}
                  </td>
                  <td className="py-1">{r.mappedColumn}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {tab === 'lines' && (
          <table className="w-full text-left text-[11px]">
            <thead>
              <tr className="border-b border-slate-200 text-[10px] uppercase text-slate-500">
                <th className="py-1.5 pr-3">Sheet</th>
                <th className="py-1.5 pr-3">Stream</th>
                <th className="py-1.5 pr-3">Line No</th>
                <th className="py-1.5 pr-3">From → To</th>
                <th className="py-1.5 pr-3">Size / Spec</th>
                <th className="py-1.5 pr-3">Phase</th>
                <th className="py-1.5">T (°C) / P (bar)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono">
              {lineRows.map((r, i) => (
                <tr key={`${r.sheet}-${r.fromTag}-${r.toTag}-${i}`}>
                  <td className="py-1 pr-3 text-slate-500">{r.sheet}</td>
                  <td className="py-1 pr-3">{r.streamNo}</td>
                  <td className="py-1 pr-3 font-semibold text-slate-900">{r.lineNumber}</td>
                  <td className="py-1 pr-3">
                    {r.fromTag} → {r.toTag}
                  </td>
                  <td className="py-1 pr-3">
                    {r.nominalSize} / {r.pipeSpec}
                  </td>
                  <td className="py-1 pr-3">{r.phase}</td>
                  <td className="py-1">
                    {r.temperatureC} / {r.pressureBar}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
