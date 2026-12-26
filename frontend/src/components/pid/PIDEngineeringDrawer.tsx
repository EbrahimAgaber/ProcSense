import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Download,
  Info,
  Scale,
  Sparkles,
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
import {
  auditFlowsheetMassBalance,
  calculateHeatExchangerSizing,
  calculateLiquidValveCv,
  calculatePipeHydraulics,
  calculatePumpSizing,
  calculateVesselSizing,
} from '../../utils/processCalculations';
import { convertMeasurementToSystem, UNIT_SYSTEM_MAP } from '../../utils/unitConversion';

interface PIDEngineeringDrawerProps {
  open: boolean;
  onClose: () => void;
}

type DrawerTab = 'drc' | 'massBalance' | 'sizing' | 'equipment' | 'instruments' | 'lines';
type SizingTool = 'valve' | 'pump' | 'pipe' | 'hx' | 'vessel';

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
  const activeSheetId = useWorkbenchStore((s) => s.activeSheetId);
  const selectedNodeId = useWorkbenchStore((s) => s.selectedNodeId);
  const tagRegistry = useWorkbenchStore((s) => s.tagRegistry);
  const unitSystem = useWorkbenchStore((s) => s.unitSystem);
  const setActiveSheet = useWorkbenchStore((s) => s.setActiveSheet);
  const setSelectedNodeId = useWorkbenchStore((s) => s.setSelectedNodeId);

  const [tab, setTab] = useState<DrawerTab>('drc');
  const [massTolerancePct, setMassTolerancePct] = useState<number>(1.0);
  const [sizingTool, setSizingTool] = useState<SizingTool>('valve');

  // Equipment Sizing Calculator Inputs
  const [valveFlowM3H, setValveFlowM3H] = useState(25);
  const [valveSg, setValveSg] = useState(0.95);
  const [valveP1, setValveP1] = useState(6.0);
  const [valveP2, setValveP2] = useState(3.2);
  const [valvePv, setValvePv] = useState(0.25);
  const [valveFl, setValveFl] = useState(0.85);

  const [pumpFlowM3H, setPumpFlowM3H] = useState(35);
  const [pumpRho, setPumpRho] = useState(980);
  const [pumpDpBar, setPumpDpBar] = useState(4.5);
  const [pumpEffPct, setPumpEffPct] = useState(72);
  const [pumpSuctionBar, setPumpSuctionBar] = useState(1.8);
  const [pumpPvBar, setPumpPvBar] = useState(0.2);
  const [pumpNpshReqM, setPumpNpshReqM] = useState(2.5);

  const [pipeMassKgH, setPipeMassKgH] = useState(18000);
  const [pipeRho, setPipeRho] = useState(950);
  const [pipeViscCp, setPipeViscCp] = useState(0.85);
  const [pipeIdMm, setPipeIdMm] = useState(77.9); // 3" Sch 40
  const [pipeLenM, setPipeLenM] = useState(85);

  const [hxHotMassKgH, setHxHotMassKgH] = useState(12000);
  const [hxHotCp, setHxHotCp] = useState(2.4);
  const [hxHotIn, setHxHotIn] = useState(145);
  const [hxHotOut, setHxHotOut] = useState(75);
  const [hxColdIn, setHxColdIn] = useState(28);
  const [hxColdOut, setHxColdOut] = useState(52);
  const [hxU, setHxU] = useState(650);
  const [hxFt, setHxFt] = useState(0.9);

  const [vesselFlowM3H, setVesselFlowM3H] = useState(12);
  const [vesselTauMin, setVesselTauMin] = useState(20);
  const [vesselFill, setVesselFill] = useState(0.75);
  const [vesselLd, setVesselLd] = useState(2.5);

  const findings = useMemo(
    () => (open ? runPidDesignRuleCheck(sheets, tagRegistry) : []),
    [open, sheets, tagRegistry]
  );
  const massAudit = useMemo(
    () => (open ? auditFlowsheetMassBalance(sheets, massTolerancePct) : null),
    [open, sheets, massTolerancePct]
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

  const valveRes = useMemo(
    () =>
      calculateLiquidValveCv({
        flowM3H: valveFlowM3H,
        specificGravity: valveSg,
        inletPressureBar: valveP1,
        outletPressureBar: valveP2,
        vaporPressureBar: valvePv,
        recoveryFactorFl: valveFl,
      }),
    [valveFlowM3H, valveSg, valveP1, valveP2, valvePv, valveFl]
  );

  const pumpRes = useMemo(
    () =>
      calculatePumpSizing({
        flowM3H: pumpFlowM3H,
        densityKgM3: pumpRho,
        differentialPressureBar: pumpDpBar,
        pumpEfficiencyPct: pumpEffPct,
        suctionPressureBar: pumpSuctionBar,
        vaporPressureBar: pumpPvBar,
        npshRequiredM: pumpNpshReqM,
      }),
    [pumpFlowM3H, pumpRho, pumpDpBar, pumpEffPct, pumpSuctionBar, pumpPvBar, pumpNpshReqM]
  );

  const pipeRes = useMemo(
    () =>
      calculatePipeHydraulics({
        massFlowKgH: pipeMassKgH,
        densityKgM3: pipeRho,
        viscosityCp: pipeViscCp,
        innerDiameterMm: pipeIdMm,
        pipeLengthM: pipeLenM,
      }),
    [pipeMassKgH, pipeRho, pipeViscCp, pipeIdMm, pipeLenM]
  );

  const hxRes = useMemo(
    () =>
      calculateHeatExchangerSizing({
        hotMassFlowKgH: hxHotMassKgH,
        hotCpKjKgK: hxHotCp,
        hotInC: hxHotIn,
        hotOutC: hxHotOut,
        coldInC: hxColdIn,
        coldOutC: hxColdOut,
        overallUWm2K: hxU,
        correctionFactorFt: hxFt,
      }),
    [hxHotMassKgH, hxHotCp, hxHotIn, hxHotOut, hxColdIn, hxColdOut, hxU, hxFt]
  );

  const vesselRes = useMemo(
    () =>
      calculateVesselSizing({
        volumetricFlowM3H: vesselFlowM3H,
        residenceTimeMin: vesselTauMin,
        liquidFillFraction: vesselFill,
        aspectRatioLD: vesselLd,
      }),
    [vesselFlowM3H, vesselTauMin, vesselFill, vesselLd]
  );

  if (!open) return null;

  const errorCount = findings.filter((f) => f.severity === 'error').length;
  const warnCount = findings.filter((f) => f.severity === 'warning').length;
  const massUnit = UNIT_SYSTEM_MAP[unitSystem].defaults.mass_flow;
  const fmtMass = (kgH: number) =>
    (convertMeasurementToSystem(kgH, 'kg/h', unitSystem).value ?? kgH).toLocaleString(undefined, {
      maximumFractionDigits: 1,
    });

  const handleAutoFillFromFlowsheet = () => {
    const activeSheet = sheets.find((s) => s.id === activeSheetId) ?? sheets[0];
    if (!activeSheet) return;
    const candidateEdges = selectedNodeId
      ? activeSheet.edges.filter(
          (e) =>
            (e.source === selectedNodeId || e.target === selectedNodeId) &&
            e.data?.stream?.massFlowKgH
        )
      : [];
    const fallbackEdge =
      candidateEdges[0] ?? activeSheet.edges.find((e) => typeof e.data?.stream?.massFlowKgH === 'number');
    const st = fallbackEdge?.data?.stream;
    if (!st) return;

    const massKgH = st.massFlowKgH ?? 12000;
    const volM3H = Number(Math.max(0.5, massKgH / 950).toFixed(2));
    const pressBar = st.pressureBar ?? 4.5;
    const tempC = st.temperatureC ?? 110;

    if (sizingTool === 'valve') {
      setValveFlowM3H(volM3H);
      setValveP1(Number(Math.max(1.5, pressBar).toFixed(2)));
      setValveP2(Number(Math.max(1.0, pressBar * 0.65).toFixed(2)));
    } else if (sizingTool === 'pump') {
      setPumpFlowM3H(volM3H);
      setPumpDpBar(Number(Math.max(1.5, pressBar * 0.8).toFixed(2)));
    } else if (sizingTool === 'pipe') {
      setPipeMassKgH(Number(massKgH.toFixed(1)));
    } else if (sizingTool === 'hx') {
      setHxHotMassKgH(Number(massKgH.toFixed(1)));
      setHxHotIn(Number(Math.max(60, tempC).toFixed(1)));
      setHxHotOut(Number(Math.max(35, tempC * 0.55).toFixed(1)));
    } else if (sizingTool === 'vessel') {
      setVesselFlowM3H(volM3H);
    }
  };

  const handleExportCurrentCsv = () => {
    if (tab === 'massBalance' && massAudit) {
      const csv = rowsToSafeCsv(
        [
          { key: 'sheetName', label: 'Sheet' },
          { key: 'tagId', label: 'Unit Tag' },
          { key: 'label', label: 'Description' },
          { key: 'inStreamsCount', label: 'Streams In' },
          { key: 'outStreamsCount', label: 'Streams Out' },
          { key: 'massInKgH', label: 'Mass In (kg/h)' },
          { key: 'massOutKgH', label: 'Mass Out (kg/h)' },
          { key: 'imbalanceKgH', label: 'Imbalance (kg/h)' },
          { key: 'imbalancePct', label: 'Error (%)' },
          { key: 'status', label: 'Status' },
        ],
        massAudit.units
      );
      triggerCsvDownload('procsense_mass_balance.csv', csv);
    } else if (tab === 'equipment') {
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
    <div className="flex h-72 shrink-0 flex-col border-t border-slate-200 bg-white text-xs shadow-lg">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <ClipboardCheck className="h-3.5 w-3.5 text-piw-accent" />
          <span className="font-semibold text-slate-900">Engineering Audit &amp; Process Calcs</span>
          <div className="ml-1 inline-flex flex-wrap rounded-md border border-slate-200 bg-white p-0.5 text-[11px]">
            {(
              [
                { id: 'drc', label: `ISA-5.1 Rules (${findings.length})` },
                {
                  id: 'massBalance',
                  label: `Mass Balance (${massAudit?.units.length ?? 0})`,
                },
                { id: 'sizing', label: 'Sizing Calcs' },
                { id: 'equipment', label: `Equipment (${equipmentRows.length})` },
                { id: 'instruments', label: `Instruments (${instrumentRows.length})` },
                { id: 'lines', label: `Lines (${lineRows.length})` },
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
          {tab !== 'drc' && tab !== 'sizing' && (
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

        {tab === 'massBalance' && massAudit && (
          <div className="space-y-2.5">
            {/* Plant Envelope Summary Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              <div className="flex flex-wrap items-center gap-4 text-[11px]">
                <div className="flex items-center gap-1.5 font-semibold text-slate-800">
                  <Scale className="h-3.5 w-3.5 text-blue-600" />
                  Plant Envelope
                </div>
                <div>
                  <span className="text-slate-500">Feeds ({massAudit.envelopeFeedsCount}): </span>
                  <span className="font-mono font-semibold text-slate-900">
                    {fmtMass(massAudit.envelopeMassInKgH)} {massUnit}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">
                    Products ({massAudit.envelopeProductsCount}):{' '}
                  </span>
                  <span className="font-mono font-semibold text-slate-900">
                    {fmtMass(massAudit.envelopeMassOutKgH)} {massUnit}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">Closure Δ: </span>
                  <span
                    className={`font-mono font-semibold ${
                      massAudit.envelopeStatus === 'balanced'
                        ? 'text-emerald-700'
                        : massAudit.envelopeStatus === 'unbalanced'
                          ? 'text-red-700'
                          : 'text-amber-700'
                    }`}
                  >
                    {massAudit.envelopeImbalanceKgH >= 0 ? '+' : ''}
                    {fmtMass(massAudit.envelopeImbalanceKgH)} {massUnit}
                    {massAudit.envelopeImbalancePct !== null
                      ? ` (${massAudit.envelopeImbalancePct}%)`
                      : ''}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2 text-[11px]">
                <span className="text-slate-500">Tolerance:</span>
                {[0.5, 1.0, 2.0, 5.0].map((tol) => (
                  <button
                    key={tol}
                    type="button"
                    onClick={() => setMassTolerancePct(tol)}
                    className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                      massTolerancePct === tol
                        ? 'bg-blue-600 text-white'
                        : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    ±{tol}%
                  </button>
                ))}
              </div>
            </div>

            {massAudit.units.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-4 text-center text-[11px] text-slate-500">
                No process units with both inlet and outlet process streams found on the flowsheet.
                Populate stream mass flows in the Stream Table to run live balance checks.
              </div>
            ) : (
              <table className="w-full text-left text-[11px]">
                <thead>
                  <tr className="border-b border-slate-200 text-[10px] uppercase text-slate-500">
                    <th className="py-1.5 pr-3">Unit Tag</th>
                    <th className="py-1.5 pr-3">Description</th>
                    <th className="py-1.5 pr-3">In / Out</th>
                    <th className="py-1.5 pr-3 text-right">Mass In ({massUnit})</th>
                    <th className="py-1.5 pr-3 text-right">Mass Out ({massUnit})</th>
                    <th className="py-1.5 pr-3 text-right">Imbalance</th>
                    <th className="py-1.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {massAudit.units.map((u) => (
                    <tr
                      key={`${u.sheetId}-${u.nodeId}`}
                      onClick={() => {
                        setActiveSheet(u.sheetId);
                        setSelectedNodeId(u.nodeId);
                      }}
                      className="cursor-pointer hover:bg-slate-50"
                    >
                      <td className="py-1.5 pr-3 font-mono font-semibold text-slate-900">
                        {u.tagId}
                      </td>
                      <td className="py-1.5 pr-3 text-slate-700">{u.label}</td>
                      <td className="py-1.5 pr-3 font-mono text-slate-500">
                        {u.inStreamsCount} → {u.outStreamsCount}
                        {u.missingFlowStreams > 0 && (
                          <span className="ml-1 text-amber-600">
                            ({u.missingFlowStreams} unspec)
                          </span>
                        )}
                      </td>
                      <td className="py-1.5 pr-3 text-right font-mono tabular-nums">
                        {fmtMass(u.massInKgH)}
                      </td>
                      <td className="py-1.5 pr-3 text-right font-mono tabular-nums">
                        {fmtMass(u.massOutKgH)}
                      </td>
                      <td className="py-1.5 pr-3 text-right font-mono tabular-nums">
                        {u.imbalanceKgH >= 0 ? '+' : ''}
                        {fmtMass(u.imbalanceKgH)}
                        {u.imbalancePct !== null ? ` (${u.imbalancePct}%)` : ''}
                      </td>
                      <td className="py-1.5">
                        <span
                          className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                            u.status === 'balanced'
                              ? 'bg-emerald-100 text-emerald-800'
                              : u.status === 'warning'
                                ? 'bg-amber-100 text-amber-800'
                                : u.status === 'unbalanced'
                                  ? 'bg-red-100 text-red-800'
                                  : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {u.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {tab === 'sizing' && (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex flex-wrap items-center gap-1 rounded-md border border-slate-200 bg-slate-50 p-0.5 text-[11px]">
                {(
                  [
                    { id: 'valve', label: 'Control Valve Cv' },
                    { id: 'pump', label: 'Pump Power & NPSH' },
                    { id: 'pipe', label: 'Pipe Hydraulics ΔP' },
                    { id: 'hx', label: 'Exchanger LMTD' },
                    { id: 'vessel', label: 'Vessel Residence τ' },
                  ] as const
                ).map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setSizingTool(s.id)}
                    className={`rounded px-2 py-0.5 font-medium transition ${
                      sizingTool === s.id
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:bg-white'
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={handleAutoFillFromFlowsheet}
                className="inline-flex items-center gap-1 rounded border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-100"
              >
                <Sparkles className="h-3 w-3" />
                Auto-Fill from Flowsheet Stream
              </button>
            </div>

            {sizingTool === 'valve' && (
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
                <div className="grid grid-cols-3 gap-2 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 lg:col-span-6">
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] font-semibold text-slate-600">Flow (m³/h)</span>
                    <input
                      type="number"
                      step="0.5"
                      value={valveFlowM3H}
                      onChange={(e) => setValveFlowM3H(Number(e.target.value))}
                      className="rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] font-semibold text-slate-600">Sp. Gravity</span>
                    <input
                      type="number"
                      step="0.05"
                      value={valveSg}
                      onChange={(e) => setValveSg(Number(e.target.value))}
                      className="rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] font-semibold text-slate-600">Recovery F_L</span>
                    <input
                      type="number"
                      step="0.05"
                      value={valveFl}
                      onChange={(e) => setValveFl(Number(e.target.value))}
                      className="rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] font-semibold text-slate-600">Inlet P₁ (bar)</span>
                    <input
                      type="number"
                      step="0.2"
                      value={valveP1}
                      onChange={(e) => setValveP1(Number(e.target.value))}
                      className="rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] font-semibold text-slate-600">Outlet P₂ (bar)</span>
                    <input
                      type="number"
                      step="0.2"
                      value={valveP2}
                      onChange={(e) => setValveP2(Number(e.target.value))}
                      className="rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] font-semibold text-slate-600">Vapor P_v (bar)</span>
                    <input
                      type="number"
                      step="0.05"
                      value={valvePv}
                      onChange={(e) => setValvePv(Number(e.target.value))}
                      className="rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                    />
                  </label>
                </div>
                <div className="flex flex-col justify-between rounded-lg border border-slate-200 bg-white p-2.5 lg:col-span-6">
                  <div className="grid grid-cols-3 gap-2">
                    <div className="rounded bg-blue-50/70 p-2">
                      <div className="text-[10px] text-slate-500">Required Cv (ISA-75.01)</div>
                      <div className="font-mono text-base font-bold text-blue-800">
                        {valveRes.requiredCv}
                      </div>
                      <div className="font-mono text-[10px] text-slate-500">
                        Kv = {valveRes.requiredKv}
                      </div>
                    </div>
                    <div className="rounded bg-slate-50 p-2">
                      <div className="text-[10px] text-slate-500">Rated Cv (@70% open)</div>
                      <div className="font-mono text-base font-bold text-slate-900">
                        {valveRes.recommendedRatedCv}
                      </div>
                      <div className="font-mono text-[10px] text-slate-500">
                        ΔP = {valveRes.deltaPBar} bar
                      </div>
                    </div>
                    <div
                      className={`rounded p-2 ${
                        valveRes.cavitationRisk === 'choked'
                          ? 'bg-red-50 text-red-800'
                          : valveRes.cavitationRisk === 'incipient'
                            ? 'bg-amber-50 text-amber-800'
                            : 'bg-emerald-50 text-emerald-800'
                      }`}
                    >
                      <div className="text-[10px] opacity-80">Cavitation Check</div>
                      <div className="font-mono text-sm font-bold uppercase">
                        {valveRes.cavitationRisk}
                      </div>
                      <div className="font-mono text-[10px]">
                        ΔP_max = {valveRes.chokedDeltaPBar} bar
                      </div>
                    </div>
                  </div>
                  {valveRes.warnings.length > 0 && (
                    <div className="mt-2 rounded bg-amber-50 px-2 py-1 text-[10.5px] text-amber-900">
                      {valveRes.warnings.join(' ')}
                    </div>
                  )}
                </div>
              </div>
            )}

            {sizingTool === 'pump' && (
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
                <div className="grid grid-cols-4 gap-2 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 lg:col-span-6">
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] font-semibold text-slate-600">Flow (m³/h)</span>
                    <input
                      type="number"
                      value={pumpFlowM3H}
                      onChange={(e) => setPumpFlowM3H(Number(e.target.value))}
                      className="rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] font-semibold text-slate-600">Density (kg/m³)</span>
                    <input
                      type="number"
                      value={pumpRho}
                      onChange={(e) => setPumpRho(Number(e.target.value))}
                      className="rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] font-semibold text-slate-600">ΔP (bar)</span>
                    <input
                      type="number"
                      step="0.2"
                      value={pumpDpBar}
                      onChange={(e) => setPumpDpBar(Number(e.target.value))}
                      className="rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] font-semibold text-slate-600">η Pump (%)</span>
                    <input
                      type="number"
                      value={pumpEffPct}
                      onChange={(e) => setPumpEffPct(Number(e.target.value))}
                      className="rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] font-semibold text-slate-600">P_suct (bar)</span>
                    <input
                      type="number"
                      step="0.1"
                      value={pumpSuctionBar}
                      onChange={(e) => setPumpSuctionBar(Number(e.target.value))}
                      className="rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] font-semibold text-slate-600">P_v (bar)</span>
                    <input
                      type="number"
                      step="0.05"
                      value={pumpPvBar}
                      onChange={(e) => setPumpPvBar(Number(e.target.value))}
                      className="rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                    />
                  </label>
                  <label className="col-span-2 flex flex-col gap-0.5">
                    <span className="text-[10px] font-semibold text-slate-600">NPSHr (m)</span>
                    <input
                      type="number"
                      step="0.2"
                      value={pumpNpshReqM}
                      onChange={(e) => setPumpNpshReqM(Number(e.target.value))}
                      className="rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                    />
                  </label>
                </div>
                <div className="flex flex-col justify-between rounded-lg border border-slate-200 bg-white p-2.5 lg:col-span-6">
                  <div className="grid grid-cols-3 gap-2">
                    <div className="rounded bg-blue-50/70 p-2">
                      <div className="text-[10px] text-slate-500">Shaft / Motor Power</div>
                      <div className="font-mono text-base font-bold text-blue-800">
                        {pumpRes.shaftPowerKw} kW
                      </div>
                      <div className="font-mono text-[10px] text-slate-500">
                        Elec: {pumpRes.electricalPowerKw} kW
                      </div>
                    </div>
                    <div className="rounded bg-slate-50 p-2">
                      <div className="text-[10px] text-slate-500">Differential Head</div>
                      <div className="font-mono text-base font-bold text-slate-900">
                        {pumpRes.differentialHeadM} m
                      </div>
                      <div className="font-mono text-[10px] text-slate-500">
                        Hyd: {pumpRes.hydraulicPowerKw} kW
                      </div>
                    </div>
                    <div
                      className={`rounded p-2 ${
                        pumpRes.npshMarginM !== null && pumpRes.npshMarginM < 0.6
                          ? 'bg-red-50 text-red-800'
                          : 'bg-emerald-50 text-emerald-800'
                      }`}
                    >
                      <div className="text-[10px] opacity-80">NPSHa / Margin</div>
                      <div className="font-mono text-base font-bold">
                        {pumpRes.npshAvailableM ?? '—'} m
                      </div>
                      <div className="font-mono text-[10px]">
                        Margin: {pumpRes.npshMarginM ?? '—'} m
                      </div>
                    </div>
                  </div>
                  {pumpRes.warnings.length > 0 && (
                    <div className="mt-2 rounded bg-amber-50 px-2 py-1 text-[10.5px] text-amber-900">
                      {pumpRes.warnings.join(' ')}
                    </div>
                  )}
                </div>
              </div>
            )}

            {sizingTool === 'pipe' && (
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
                <div className="grid grid-cols-3 gap-2 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 lg:col-span-6">
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] font-semibold text-slate-600">
                      Mass Flow (kg/h)
                    </span>
                    <input
                      type="number"
                      value={pipeMassKgH}
                      onChange={(e) => setPipeMassKgH(Number(e.target.value))}
                      className="rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] font-semibold text-slate-600">Density (kg/m³)</span>
                    <input
                      type="number"
                      value={pipeRho}
                      onChange={(e) => setPipeRho(Number(e.target.value))}
                      className="rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] font-semibold text-slate-600">Viscosity (cP)</span>
                    <input
                      type="number"
                      step="0.1"
                      value={pipeViscCp}
                      onChange={(e) => setPipeViscCp(Number(e.target.value))}
                      className="rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] font-semibold text-slate-600">Inner Dia (mm)</span>
                    <input
                      type="number"
                      step="1"
                      value={pipeIdMm}
                      onChange={(e) => setPipeIdMm(Number(e.target.value))}
                      className="rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                    />
                  </label>
                  <label className="col-span-2 flex flex-col gap-0.5">
                    <span className="text-[10px] font-semibold text-slate-600">
                      Equiv. Length (m)
                    </span>
                    <input
                      type="number"
                      value={pipeLenM}
                      onChange={(e) => setPipeLenM(Number(e.target.value))}
                      className="rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                    />
                  </label>
                </div>
                <div className="flex flex-col justify-between rounded-lg border border-slate-200 bg-white p-2.5 lg:col-span-6">
                  <div className="grid grid-cols-3 gap-2">
                    <div className="rounded bg-blue-50/70 p-2">
                      <div className="text-[10px] text-slate-500">Pressure Drop ΔP</div>
                      <div className="font-mono text-base font-bold text-blue-800">
                        {pipeRes.pressureDropBar} bar
                      </div>
                      <div className="font-mono text-[10px] text-slate-500">
                        {pipeRes.pressureDropBarPer100m} bar/100m
                      </div>
                    </div>
                    <div className="rounded bg-slate-50 p-2">
                      <div className="text-[10px] text-slate-500">Line Velocity</div>
                      <div className="font-mono text-base font-bold text-slate-900">
                        {pipeRes.velocityMS} m/s
                      </div>
                      <div className="font-mono text-[10px] uppercase text-slate-500">
                        {pipeRes.velocityStatus}
                      </div>
                    </div>
                    <div className="rounded bg-slate-50 p-2">
                      <div className="text-[10px] text-slate-500">Reynolds / f_D</div>
                      <div className="font-mono text-sm font-bold text-slate-900">
                        Re = {pipeRes.reynoldsNumber.toLocaleString()}
                      </div>
                      <div className="font-mono text-[10px] text-slate-500">
                        {pipeRes.flowRegime} · f={pipeRes.frictionFactor}
                      </div>
                    </div>
                  </div>
                  {pipeRes.warnings.length > 0 && (
                    <div className="mt-2 rounded bg-amber-50 px-2 py-1 text-[10.5px] text-amber-900">
                      {pipeRes.warnings.join(' ')}
                    </div>
                  )}
                </div>
              </div>
            )}

            {sizingTool === 'hx' && (
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
                <div className="grid grid-cols-4 gap-2 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 lg:col-span-6">
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] font-semibold text-slate-600">Hot Flow (kg/h)</span>
                    <input
                      type="number"
                      value={hxHotMassKgH}
                      onChange={(e) => setHxHotMassKgH(Number(e.target.value))}
                      className="rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] font-semibold text-slate-600">Cp (kJ/kg·K)</span>
                    <input
                      type="number"
                      step="0.1"
                      value={hxHotCp}
                      onChange={(e) => setHxHotCp(Number(e.target.value))}
                      className="rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] font-semibold text-slate-600">U (W/m²·K)</span>
                    <input
                      type="number"
                      value={hxU}
                      onChange={(e) => setHxU(Number(e.target.value))}
                      className="rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] font-semibold text-slate-600">F_t Factor</span>
                    <input
                      type="number"
                      step="0.05"
                      value={hxFt}
                      onChange={(e) => setHxFt(Number(e.target.value))}
                      className="rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] font-semibold text-slate-600">T_hot,in (°C)</span>
                    <input
                      type="number"
                      value={hxHotIn}
                      onChange={(e) => setHxHotIn(Number(e.target.value))}
                      className="rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] font-semibold text-slate-600">T_hot,out (°C)</span>
                    <input
                      type="number"
                      value={hxHotOut}
                      onChange={(e) => setHxHotOut(Number(e.target.value))}
                      className="rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] font-semibold text-slate-600">T_cold,in (°C)</span>
                    <input
                      type="number"
                      value={hxColdIn}
                      onChange={(e) => setHxColdIn(Number(e.target.value))}
                      className="rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] font-semibold text-slate-600">T_cold,out (°C)</span>
                    <input
                      type="number"
                      value={hxColdOut}
                      onChange={(e) => setHxColdOut(Number(e.target.value))}
                      className="rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                    />
                  </label>
                </div>
                <div className="flex flex-col justify-between rounded-lg border border-slate-200 bg-white p-2.5 lg:col-span-6">
                  <div className="grid grid-cols-3 gap-2">
                    <div className="rounded bg-blue-50/70 p-2">
                      <div className="text-[10px] text-slate-500">Required Area</div>
                      <div className="font-mono text-base font-bold text-blue-800">
                        {hxRes.requiredAreaM2} m²
                      </div>
                      <div className="font-mono text-[10px] text-slate-500">
                        Q = {hxRes.dutyKw} kW
                      </div>
                    </div>
                    <div className="rounded bg-slate-50 p-2">
                      <div className="text-[10px] text-slate-500">LMTD / Eff. ΔT</div>
                      <div className="font-mono text-base font-bold text-slate-900">
                        {hxRes.lmtdC} °C
                      </div>
                      <div className="font-mono text-[10px] text-slate-500">
                        Eff: {hxRes.effectiveDeltaTC} °C
                      </div>
                    </div>
                    <div
                      className={`rounded p-2 ${
                        hxRes.temperatureCross
                          ? 'bg-red-50 text-red-800'
                          : 'bg-emerald-50 text-emerald-800'
                      }`}
                    >
                      <div className="text-[10px] opacity-80">Pinch Check</div>
                      <div className="font-mono text-sm font-bold uppercase">
                        {hxRes.temperatureCross ? 'CROSS ERROR' : 'FEASIBLE'}
                      </div>
                    </div>
                  </div>
                  {hxRes.warnings.length > 0 && (
                    <div className="mt-2 rounded bg-amber-50 px-2 py-1 text-[10.5px] text-amber-900">
                      {hxRes.warnings.join(' ')}
                    </div>
                  )}
                </div>
              </div>
            )}

            {sizingTool === 'vessel' && (
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
                <div className="grid grid-cols-4 gap-2 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 lg:col-span-6">
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] font-semibold text-slate-600">Flow (m³/h)</span>
                    <input
                      type="number"
                      step="0.5"
                      value={vesselFlowM3H}
                      onChange={(e) => setVesselFlowM3H(Number(e.target.value))}
                      className="rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] font-semibold text-slate-600">
                      Residence τ (min)
                    </span>
                    <input
                      type="number"
                      value={vesselTauMin}
                      onChange={(e) => setVesselTauMin(Number(e.target.value))}
                      className="rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] font-semibold text-slate-600">Fill Frac</span>
                    <input
                      type="number"
                      step="0.05"
                      value={vesselFill}
                      onChange={(e) => setVesselFill(Number(e.target.value))}
                      className="rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] font-semibold text-slate-600">Aspect L/D</span>
                    <input
                      type="number"
                      step="0.2"
                      value={vesselLd}
                      onChange={(e) => setVesselLd(Number(e.target.value))}
                      className="rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                    />
                  </label>
                </div>
                <div className="flex flex-col justify-between rounded-lg border border-slate-200 bg-white p-2.5 lg:col-span-6">
                  <div className="grid grid-cols-3 gap-2">
                    <div className="rounded bg-blue-50/70 p-2">
                      <div className="text-[10px] text-slate-500">Total Vessel Volume</div>
                      <div className="font-mono text-base font-bold text-blue-800">
                        {vesselRes.totalVolumeM3} m³
                      </div>
                      <div className="font-mono text-[10px] text-slate-500">
                        Liquid: {vesselRes.liquidVolumeM3} m³
                      </div>
                    </div>
                    <div className="rounded bg-slate-50 p-2">
                      <div className="text-[10px] text-slate-500">Shell Dia × T/T Height</div>
                      <div className="font-mono text-base font-bold text-slate-900">
                        {vesselRes.diameterM} × {vesselRes.tangentHeightM} m
                      </div>
                    </div>
                    <div className="rounded bg-slate-50 p-2">
                      <div className="text-[10px] text-slate-500">Space Velocity (LHSV)</div>
                      <div className="font-mono text-base font-bold text-slate-900">
                        {vesselRes.spaceVelocityPerHr} h⁻¹
                      </div>
                    </div>
                  </div>
                  {vesselRes.warnings.length > 0 && (
                    <div className="mt-2 rounded bg-amber-50 px-2 py-1 text-[10.5px] text-amber-900">
                      {vesselRes.warnings.join(' ')}
                    </div>
                  )}
                </div>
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
