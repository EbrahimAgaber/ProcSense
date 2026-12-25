import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Download,
  FlaskConical,
  Layers,
  Play,
  Plus,
  Sliders,
  Sparkles,
  Table2,
  Trash2,
  Upload,
} from 'lucide-react';
import { api } from '../../api/client';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import type {
  DOEDesignType,
  DOEFactorSpec,
  DOERunRow,
  MultiResponseSpec,
  OptimizationGoal,
  RSMModelOrder,
} from '../../types';
import { PlotlyChart } from '../common/PlotlyChart';
import { MonteCarloRsmPanel } from './MonteCarloRsmPanel';

type DOETab = 'design' | 'anova' | 'surface';

const LIGHT_INPUT_CLASS =
  'rounded-md border border-piw-borderStrong bg-piw-surface px-2.5 py-1.5 font-mono text-xs text-piw-ink transition-colors focus:border-piw-accent focus:outline-none';

const SURFACE_COLORSCALE: Array<[number, string]> = [
  [0, '#F8FAFC'],
  [0.25, '#E0F2FE'],
  [0.55, '#93C5FD'],
  [0.82, '#60A5FA'],
  [1, '#2563EB'],
];

const SERIES_COLORS = ['#1D4ED8', '#0F766E', '#B45309', '#7C3AED'];
const SERIES_FILLS = [
  'rgba(29, 78, 216, 0.07)',
  'rgba(15, 118, 110, 0.07)',
  'rgba(180, 83, 9, 0.07)',
  'rgba(124, 58, 237, 0.07)',
];

const DESIGN_LABELS: Record<DOEDesignType, string> = {
  ccd_rotatable: 'Central Composite (Rotatable)',
  ccd_face: 'Central Composite (Face-Centered)',
  box_behnken: 'Box-Behnken Design (3–7 Factors)',
  full_factorial: '2ᵏ Full Factorial (2–6 Factors)',
  fractional_factorial: '2ᵏ⁻ᵖ Fractional Factorial (3–8 Factors)',
  plackett_burman: 'Plackett-Burman Screening (3–8 Factors)',
  definitive_screening: 'Definitive Screening Design — DSD (3–8 Factors)',
  mixture_simplex: 'Simplex-Centroid Mixture (3–5 Components)',
};

const FACTOR_IDS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

function formatPValue(p: number | null | undefined): string {
  if (p === null || p === undefined || !Number.isFinite(p)) return '—';
  if (p < 0.0001) return '< 0.0001';
  return p.toFixed(4);
}

function formatPLabel(p: number | null | undefined): string {
  if (p === null || p === undefined || !Number.isFinite(p)) return 'p = —';
  if (p < 0.0001) return 'p < 0.0001';
  return `p = ${p.toFixed(4)}`;
}

function codedToNaturalVal(coded: number, f: DOEFactorSpec): number {
  const center = 0.5 * (f.low + f.high);
  const halfSpan = 0.5 * (f.high - f.low);
  return center + coded * halfSpan;
}

function naturalToCodedVal(natural: number, f: DOEFactorSpec): number {
  const center = 0.5 * (f.low + f.high);
  const halfSpan = 0.5 * (f.high - f.low);
  if (halfSpan === 0) return 0;
  return Number(((natural - center) / halfSpan).toFixed(4));
}

function csvEscape(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function parseCsvLines(text: string): string[][] {
  const cleaned = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      if (cleaned[i + 1] === '\n') i += 1;
      row.push(field.trim());
      if (row.some((cell) => cell !== '')) rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some((cell) => cell !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((cell) => cell !== '')) rows.push(row);
  return rows;
}

export const DOERSMView: React.FC = () => {
  const splitView = useWorkbenchStore((s) => s.splitView);
  const tagRegistry = useWorkbenchStore((s) => s.tagRegistry);
  const updateTagSpec = useWorkbenchStore((s) => s.updateTagSpec);

  const designType = useWorkbenchStore((s) => s.doeDesignType);
  const setDesignType = useWorkbenchStore((s) => s.setDoeDesignType);
  const factors = useWorkbenchStore((s) => s.doeFactors);
  const setFactors = useWorkbenchStore((s) => s.setDoeFactors);
  const runs = useWorkbenchStore((s) => s.doeRuns);
  const setRuns = useWorkbenchStore((s) => s.setDoeRuns);
  const alpha = useWorkbenchStore((s) => s.doeAlpha);
  const setAlpha = useWorkbenchStore((s) => s.setDoeAlpha);
  const responseName = useWorkbenchStore((s) => s.doeResponseName);
  const setResponseName = useWorkbenchStore((s) => s.setDoeResponseName);
  const rsmResult = useWorkbenchStore((s) => s.rsmResult);
  const setRsmResult = useWorkbenchStore((s) => s.setRsmResult);
  const multiResponses = useWorkbenchStore((s) => s.doeMultiResponses);
  const setMultiResponses = useWorkbenchStore((s) => s.setDoeMultiResponses);
  const multiRsmResult = useWorkbenchStore((s) => s.multiRsmResult);
  const setMultiRsmResult = useWorkbenchStore((s) => s.setMultiRsmResult);

  const tab = useWorkbenchStore((s) => s.doeActiveTab);
  const setTab = useWorkbenchStore((s) => s.setDoeActiveTab);
  const [surfaceMode, setSurfaceMode] = useState<'single' | 'multi'>(() =>
    multiRsmResult ? 'multi' : 'single'
  );
  const [centerPoints, setCenterPoints] = useState<number>(4);
  const [randomize, setRandomize] = useState<boolean>(true);
  const [modelOrder, setModelOrder] = useState<RSMModelOrder>('quadratic');
  const [goal, setGoal] = useState<OptimizationGoal>('maximize');
  const [targetValue, setTargetValue] = useState<number>(85);
  const [surfaceX, setSurfaceX] = useState<string>(() => rsmResult?.surface_x_id ?? factors[0]?.id ?? 'A');
  const [surfaceY, setSurfaceY] = useState<string>(() => rsmResult?.surface_y_id ?? factors[1]?.id ?? 'B');
  const [holdValues, setHoldValues] = useState<Record<string, number>>({});

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const [setpointNotice, setSetpointNotice] = useState<string | null>(null);
  const csvInputRef = useRef<HTMLInputElement | null>(null);
  const autoBootedRef = useRef(false);
  const holdValuesRef = useRef<Record<string, number>>(holdValues);
  holdValuesRef.current = holdValues;
  const holdDebounceRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (holdDebounceRef.current !== null) {
        window.clearTimeout(holdDebounceRef.current);
      }
    };
  }, []);

  // Ensure surfaceX & surfaceY stay valid and distinct when factor list changes
  useEffect(() => {
    const ids = factors.map((f) => f.id);
    if (ids.length >= 2) {
      if (!ids.includes(surfaceX)) setSurfaceX(ids[0]);
      if (!ids.includes(surfaceY) || surfaceY === surfaceX) {
        const nextY = ids.find((id) => id !== (ids.includes(surfaceX) ? surfaceX : ids[0])) ?? ids[1];
        setSurfaceY(nextY);
      }
    }
  }, [factors, surfaceX, surfaceY]);

  const minRuns = factors.length + 2;

  const populatedCount = useMemo(
    () => runs.filter((r) => r.response !== null && Number.isFinite(r.response)).length,
    [runs]
  );

  const sliderCodedBound = useMemo(() => {
    let maxAbs = 1;
    for (const r of runs) {
      for (const val of Object.values(r.coded)) {
        if (Number.isFinite(val)) {
          maxAbs = Math.max(maxAbs, Math.abs(val));
        }
      }
    }
    if (rsmResult?.optimization?.optimal_coded) {
      for (const val of Object.values(rsmResult.optimization.optimal_coded)) {
        if (Number.isFinite(val)) {
          maxAbs = Math.max(maxAbs, Math.abs(val));
        }
      }
    }
    return Math.ceil(maxAbs * 20) / 20;
  }, [runs, rsmResult]);

  const runAnalysis = useCallback(
    async (opts?: {
      customRuns?: DOERunRow[];
      customFactors?: DOEFactorSpec[];
      customOrder?: RSMModelOrder;
      customGoal?: OptimizationGoal;
      customTarget?: number;
      customX?: string;
      customY?: string;
      customHold?: Record<string, number>;
      customResponseName?: string;
      jumpToTab?: DOETab;
    }) => {
      const activeRuns = opts?.customRuns ?? runs;
      const activeFactors = opts?.customFactors ?? factors;
      const activeOrder = opts?.customOrder ?? modelOrder;
      const activeGoal = opts?.customGoal ?? goal;
      const activeTarget = opts?.customTarget ?? targetValue;
      const activeX = opts?.customX ?? surfaceX;
      const activeY = opts?.customY ?? surfaceY;
      const activeHold = opts?.customHold ?? holdValues;
      const activeResp = opts?.customResponseName ?? responseName;

      setLoading(true);
      setError(null);
      try {
        const res = await api.analyzeRsm({
          factors: activeFactors,
          runs: activeRuns,
          response_name: activeResp,
          model_order: activeOrder,
          goal: activeGoal,
          target_value: activeGoal === 'target' ? activeTarget : null,
          surface_x_factor: activeX,
          surface_y_factor: activeY,
          hold_values: activeHold,
        });
        setRsmResult(res);
        setSurfaceX(res.surface_x_id);
        setSurfaceY(res.surface_y_id);
        if (!opts?.customHold) {
          setHoldValues(res.optimization.optimal_coded);
        }
        if (opts?.jumpToTab) setTab(opts.jumpToTab);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [factors, goal, holdValues, modelOrder, responseName, runs, setRsmResult, setTab, surfaceX, surfaceY, targetValue]
  );

  const triggerHoldAnalysis = useCallback(
    (nextHold: Record<string, number>, debounceMs = 0) => {
      if (holdDebounceRef.current !== null) {
        window.clearTimeout(holdDebounceRef.current);
        holdDebounceRef.current = null;
      }
      if (populatedCount < minRuns) return;
      if (debounceMs > 0) {
        holdDebounceRef.current = window.setTimeout(() => {
          holdDebounceRef.current = null;
          void runAnalysis({ customHold: nextHold });
        }, debounceMs);
      } else {
        void runAnalysis({ customHold: nextHold });
      }
    },
    [minRuns, populatedCount, runAnalysis]
  );

  const handleGenerateDesign = useCallback(
    async (opts?: { alsoSimulateAndFit?: boolean }) => {
      setLoading(true);
      setError(null);
      try {
        // Validate factor bounds
        for (const f of factors) {
          if (!Number.isFinite(f.low) || !Number.isFinite(f.high) || f.high <= f.low) {
            throw new Error(`Factor ${f.id} (${f.name}): High must be strictly greater than Low.`);
          }
        }
        let nextDesignType = designType;
        if (factors.length < 3 && (designType === 'box_behnken' || designType === 'fractional_factorial')) {
          nextDesignType = 'ccd_rotatable';
          setDesignType(nextDesignType);
        }

        const gen = await api.generateDoe({
          design_type: nextDesignType,
          factors,
          center_points: centerPoints,
          randomize,
          seed: 42,
        });
        setAlpha(gen.alpha);

        if (opts?.alsoSimulateAndFit) {
          const sim = await api.simulateDoe({
            factors: gen.factors,
            runs: gen.runs,
            noise_std: 0.45,
            seed: 137,
          });
          setRuns(sim.runs);
          setResponseName(sim.response_name);
          const res = await api.analyzeRsm({
            factors: gen.factors,
            runs: sim.runs,
            response_name: sim.response_name,
            model_order: gen.supports_quadratic ? 'quadratic' : '2fi',
            goal,
            target_value: goal === 'target' ? targetValue : null,
            surface_x_factor: gen.factors[0]?.id,
            surface_y_factor: gen.factors[1]?.id,
          });
          setModelOrder(res.model_order);
          setRsmResult(res);
          setSurfaceX(res.surface_x_id);
          setSurfaceY(res.surface_y_id);
          setHoldValues(res.optimization.optimal_coded);
        } else {
          setRuns(gen.runs);
          setRsmResult(null);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [
      centerPoints,
      designType,
      factors,
      goal,
      randomize,
      setAlpha,
      setDesignType,
      setResponseName,
      setRsmResult,
      setRuns,
      targetValue,
    ]
  );

  const [customOptimalMeta, setCustomOptimalMeta] = useState<{
    criterion: 'D' | 'I';
    d_efficiency_pct: number;
    avg_pred_variance: number;
  } | null>(null);

  const handleGenerateCustomOptimal = async (criterion: 'D' | 'I') => {
    setLoading(true);
    setError(null);
    try {
      const k = factors.length;
      const minRuns = Math.max(12, Math.ceil(((k + 1) * (k + 2)) / 2) + 4);
      const res = await api.generateCustomOptimalDoe({
        factors,
        n_runs: minRuns,
        model_order: modelOrder,
        criterion,
        n_starts: 4,
      });
      setRuns(res.runs);
      setRsmResult(null);
      setCustomOptimalMeta({
        criterion: res.criterion,
        d_efficiency_pct: res.d_efficiency_pct,
        avg_pred_variance: res.avg_pred_variance,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleSimulatePilot = async () => {
    if (runs.length === 0) {
      await handleGenerateDesign({ alsoSimulateAndFit: true });
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const sim = await api.simulateDoe({
        factors,
        runs,
        noise_std: 0.45,
        seed: Math.floor(Date.now() % 10000),
      });
      setRuns(sim.runs);
      setResponseName(sim.response_name);
      await runAnalysis({
        customRuns: sim.runs,
        customResponseName: sim.response_name,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setLoading(false);
    }
  };

  const runMultiAnalysis = useCallback(
    async (opts?: {
      customRuns?: DOERunRow[];
      customSpecs?: MultiResponseSpec[];
      customX?: string;
      customY?: string;
      customHold?: Record<string, number>;
      jumpToSurface?: boolean;
    }) => {
      const activeRuns = opts?.customRuns ?? runs;
      const activeSpecs = opts?.customSpecs ?? multiResponses;
      if (activeSpecs.length < 2) {
        setError('Define at least 2 competing responses for Multi-Response Desirability optimization.');
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const res = await api.analyzeMultiRsm({
          factors,
          runs: activeRuns,
          responses: activeSpecs,
          model_order: modelOrder,
          surface_x_factor: opts?.customX ?? surfaceX,
          surface_y_factor: opts?.customY ?? surfaceY,
          hold_values: opts?.customHold ?? holdValues,
        });
        setMultiRsmResult(res);
        setSurfaceMode('multi');
        setSurfaceX(res.surface_x_id);
        setSurfaceY(res.surface_y_id);
        if (!opts?.customHold) {
          setHoldValues(res.optimal_coded);
        }
        if (opts?.jumpToSurface) setTab('surface');
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [factors, holdValues, modelOrder, multiResponses, runs, setMultiRsmResult, setTab, surfaceX, surfaceY]
  );

  const handleSimulateMultiPilot = async () => {
    setLoading(true);
    setError(null);
    try {
      let activeRuns = runs;
      if (activeRuns.length === 0) {
        const gen = await api.generateDoe({
          design_type: designType,
          factors,
          center_points: centerPoints,
          randomize,
          seed: 42,
        });
        setAlpha(gen.alpha);
        activeRuns = gen.runs;
      }
      const sim = await api.simulateMultiDoe({
        factors,
        runs: activeRuns,
        noise_std: 0.35,
        seed: 137,
      });
      setRuns(sim.runs);
      setMultiResponses(sim.response_specs);
      await runMultiAnalysis({
        customRuns: sim.runs,
        customSpecs: sim.response_specs,
        jumpToSurface: false,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setLoading(false);
    }
  };

  const updateMultiResponseSpec = (idx: number, patch: Partial<MultiResponseSpec>) => {
    setMultiResponses(multiResponses.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  };

  const addMultiResponseSpec = () => {
    if (multiResponses.length >= 4) return;
    const nextIdx = multiResponses.length + 1;
    const id = `resp_${nextIdx}`;
    const nextSpec: MultiResponseSpec = {
      id,
      name: `Response ${nextIdx}`,
      goal: 'maximize',
      lower: 0,
      upper: 100,
      weight: 1,
    };
    setMultiResponses([...multiResponses, nextSpec]);
  };

  const removeMultiResponseSpec = (idx: number) => {
    if (multiResponses.length <= 2) return;
    setMultiResponses(multiResponses.filter((_, i) => i !== idx));
  };

  const updateRunMultiResponse = (runOrder: number, respId: string, raw: string) => {
    const trimmed = raw.trim();
    const parsed = trimmed === '' ? null : Number(trimmed);
    const val = parsed !== null && Number.isFinite(parsed) ? parsed : null;
    setRuns(
      runs.map((r) => {
        if (r.run_order !== runOrder) return r;
        const nextMap = { ...(r.responses ?? {}), [respId]: val };
        return {
          ...r,
          responses: nextMap,
          response: respId === multiResponses[0]?.id ? val : r.response,
        };
      })
    );
  };

  // Auto-bootstrap a realistic 3-factor CSTR Rotatable CCD on first visit
  useEffect(() => {
    if (!autoBootedRef.current && runs.length === 0) {
      autoBootedRef.current = true;
      void handleGenerateDesign({ alsoSimulateAndFit: true });
    }
  }, [handleGenerateDesign, runs.length]);

  const updateFactorField = (idx: number, patch: Partial<DOEFactorSpec>) => {
    const next = factors.map((f, i) => (i === idx ? { ...f, ...patch } : f));
    setFactors(next);
    if (patch.low !== undefined || patch.high !== undefined) {
      const updated = next[idx];
      if (updated && runs.length > 0 && Number.isFinite(updated.low) && Number.isFinite(updated.high)) {
        setRuns(
          runs.map((r) => {
            const cod = r.coded[updated.id] ?? 0;
            return {
              ...r,
              natural: {
                ...r.natural,
                [updated.id]: codedToNaturalVal(cod, updated),
              },
            };
          })
        );
      }
    }
  };

  const addFactor = () => {
    if (factors.length >= 8) return;
    const nextId = FACTOR_IDS[factors.length];
    const presets: Record<string, DOEFactorSpec> = {
      C: { id: 'C', name: 'Coolant Flow (FT-102)', units: 'L/min', low: 60, high: 100 },
      D: { id: 'D', name: 'Catalyst Conc (AT-101)', units: 'mol/L', low: 0.4, high: 1.2 },
    };
    const newFactor = presets[nextId] ?? {
      id: nextId,
      name: `Factor ${nextId}`,
      units: 'units',
      low: 10,
      high: 50,
    };
    const midNat = (newFactor.low + newFactor.high) / 2;
    setFactors([...factors, newFactor]);
    if (runs.length > 0) {
      setRuns(
        runs.map((r) => ({
          ...r,
          coded: { ...r.coded, [newFactor.id]: 0 },
          natural: { ...r.natural, [newFactor.id]: midNat },
        }))
      );
    }
    setRsmResult(null);
  };

  const removeFactor = (idx: number) => {
    if (factors.length <= 2) return;
    const kept = factors.filter((_, i) => i !== idx);
    const remaining = kept.map((f, i) => ({ ...f, id: FACTOR_IDS[i] }));
    setFactors(remaining);
    if (runs.length > 0) {
      setRuns(
        runs.map((r) => {
          const nextCoded: Record<string, number> = {};
          const nextNatural: Record<string, number> = {};
          kept.forEach((oldFactor, newIdx) => {
            const newId = FACTOR_IDS[newIdx];
            const oldCoded = r.coded[oldFactor.id] ?? 0;
            nextCoded[newId] = oldCoded;
            nextNatural[newId] =
              r.natural[oldFactor.id] ?? codedToNaturalVal(oldCoded, remaining[newIdx]);
          });
          return {
            ...r,
            coded: nextCoded,
            natural: nextNatural,
          };
        })
      );
    }
    setRsmResult(null);
  };

  const updateRunResponse = (runOrder: number, raw: string) => {
    const trimmed = raw.trim();
    const parsed = trimmed === '' ? null : Number(trimmed);
    const nextRuns = runs.map((r) =>
      r.run_order === runOrder
        ? { ...r, response: parsed !== null && Number.isFinite(parsed) ? parsed : null }
        : r
    );
    setRuns(nextRuns);
  };

  const exportRunSheetCsv = () => {
    if (runs.length === 0) return;
    const headers = [
      'StdOrder',
      'RunOrder',
      'PointType',
      ...factors.map((f) => `${f.id}_${f.name}${f.units ? ` (${f.units})` : ''}`),
      responseName,
    ];
    const lines = [
      headers.map(csvEscape).join(','),
      ...runs.map((r) =>
        [
          r.std_order,
          r.run_order,
          r.point_type,
          ...factors.map((f) => r.natural[f.id] ?? ''),
          r.response ?? '',
        ]
          .map(csvEscape)
          .join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `doe_run_sheet_${designType}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportRunSheetCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    setImportNotice(null);
    try {
      const text = await file.text();
      const rows = parseCsvLines(text);
      if (rows.length < 2) {
        throw new Error('CSV must include a header row and at least one run row.');
      }
      const headers = rows[0];
      const lowerHeaders = headers.map((h) => h.toLowerCase());

      const stdCol = lowerHeaders.findIndex((h) => h === 'stdorder' || h === 'std' || h === 'std_order');
      const runCol = lowerHeaders.findIndex((h) => h === 'runorder' || h === 'run' || h === 'run_order');
      const typeCol = lowerHeaders.findIndex((h) => h === 'pointtype' || h === 'point_type' || h === 'type');

      const usedCols = new Set<number>([stdCol, runCol, typeCol].filter((i) => i >= 0));
      const factorCols: Record<string, number> = {};
      const missingFactors: string[] = [];

      for (const f of factors) {
        const fid = f.id.toLowerCase();
        const fname = f.name.toLowerCase();
        const baseName = f.name.split('(')[0].trim().toLowerCase();
        const exportedHeader = `${f.id}_${f.name}${f.units ? ` (${f.units})` : ''}`.toLowerCase();

        const colIdx = lowerHeaders.findIndex((h, idx) => {
          if (usedCols.has(idx)) return false;
          return (
            h === exportedHeader ||
            h === fid ||
            h === fname ||
            h.startsWith(`${fid}_`) ||
            h.startsWith(`${fid}:`) ||
            (baseName.length >= 2 && h.includes(baseName))
          );
        });

        if (colIdx < 0) {
          missingFactors.push(`${f.id} (${f.name})`);
        } else {
          factorCols[f.id] = colIdx;
          usedCols.add(colIdx);
        }
      }

      if (missingFactors.length > 0) {
        throw new Error(
          `CSV is missing columns matching current factors: ${missingFactors.join(', ')}.`
        );
      }

      const respLower = responseName.trim().toLowerCase();
      let respCol = lowerHeaders.findIndex(
        (h, idx) =>
          !usedCols.has(idx) &&
          (h === respLower ||
            (respLower.length > 0 && h.includes(respLower)) ||
            h === 'response' ||
            h === 'y')
      );
      if (respCol < 0) {
        const remaining = headers.map((_, idx) => idx).filter((idx) => !usedCols.has(idx));
        if (remaining.length === 1) {
          respCol = remaining[0];
        }
      }

      const parsedRuns: DOERunRow[] = [];
      for (let rIdx = 1; rIdx < rows.length; rIdx++) {
        const cells = rows[rIdx];
        const natural: Record<string, number> = {};
        const coded: Record<string, number> = {};

        for (const f of factors) {
          const rawVal = cells[factorCols[f.id]] ?? '';
          const numVal = Number(rawVal);
          if (rawVal === '' || !Number.isFinite(numVal)) {
            throw new Error(`Row ${rIdx + 1}: invalid numeric value "${rawVal}" for factor ${f.id}.`);
          }
          natural[f.id] = numVal;
          coded[f.id] = naturalToCodedVal(numVal, f);
        }

        let responseVal: number | null = null;
        if (respCol >= 0) {
          const rawResp = (cells[respCol] ?? '').trim();
          if (rawResp !== '') {
            const parsedResp = Number(rawResp);
            if (!Number.isFinite(parsedResp)) {
              throw new Error(`Row ${rIdx + 1}: invalid response value "${rawResp}".`);
            }
            responseVal = parsedResp;
          }
        }

        const parsedStd = stdCol >= 0 ? Number(cells[stdCol]) : NaN;
        const parsedRun = runCol >= 0 ? Number(cells[runCol]) : NaN;
        const rawType = typeCol >= 0 ? (cells[typeCol] ?? '').toLowerCase() : '';
        let pointType: 'Corner' | 'Axial' | 'Center';
        if (rawType.includes('center')) {
          pointType = 'Center';
        } else if (rawType.includes('axial') || rawType.includes('star')) {
          pointType = 'Axial';
        } else if (rawType.includes('corner') || rawType.includes('fact')) {
          pointType = 'Corner';
        } else {
          const codedVals = Object.values(coded);
          if (codedVals.every((v) => Math.abs(v) < 1e-3)) {
            pointType = 'Center';
          } else if (codedVals.some((v) => Math.abs(v) > 1.05)) {
            pointType = 'Axial';
          } else {
            pointType = 'Corner';
          }
        }

        parsedRuns.push({
          std_order: Number.isFinite(parsedStd) && parsedStd > 0 ? Math.round(parsedStd) : rIdx,
          run_order: Number.isFinite(parsedRun) && parsedRun > 0 ? Math.round(parsedRun) : rIdx,
          point_type: pointType,
          coded,
          natural,
          response: responseVal,
        });
      }

      if (parsedRuns.length === 0) {
        throw new Error('No valid experimental runs found in CSV.');
      }

      setRuns(parsedRuns);
      setRsmResult(null);
      setImportNotice(`Imported ${parsedRuns.length} runs from ${file.name}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to parse CSV run sheet.');
    }
  };

  const handleApplyOptimalSetpointsToPid = (overrideNatural?: Record<string, number>) => {
    const sourceNatural =
      overrideNatural ??
      (surfaceMode === 'multi'
        ? multiRsmResult?.optimal_natural
        : rsmResult?.optimization.optimal_natural);
    if (!sourceNatural) return;
    const allSpecs = Object.values(tagRegistry);
    const updatedTagIds: string[] = [];

    for (const f of factors) {
      const optNat = sourceNatural[f.id];
      if (optNat === undefined || !Number.isFinite(optNat)) continue;

      const fIdLower = f.id.toLowerCase();
      const fNameLower = f.name.toLowerCase();
      const parenMatch = f.name.match(/\(([^)]+)\)/);
      const parenToken = parenMatch ? parenMatch[1].trim().toLowerCase() : '';
      const baseName = f.name.split('(')[0].trim().toLowerCase();

      const matched = allSpecs.find((spec) => {
        const tagLower = spec.tagId.toLowerCase();
        const colLower = (spec.mappedColumn ?? '').toLowerCase();
        const descLower = spec.description.toLowerCase();
        if (
          tagLower === fIdLower ||
          (parenToken && tagLower === parenToken) ||
          fNameLower.includes(tagLower)
        ) {
          return true;
        }
        if (
          colLower &&
          (colLower === fIdLower || (parenToken && colLower === parenToken) || fNameLower.includes(colLower))
        ) {
          return true;
        }
        if (baseName.length >= 3 && (descLower.includes(baseName) || baseName.includes(descLower))) {
          return true;
        }
        return false;
      });

      if (matched) {
        const halfBand =
          matched.normalMin !== undefined &&
          matched.normalMax !== undefined &&
          matched.normalMax > matched.normalMin
            ? (matched.normalMax - matched.normalMin) / 2
            : Math.max(Math.abs(f.high - f.low) * 0.1, 0.5);
        updateTagSpec(matched.tagId, {
          normalMin: Number((optNat - halfBand).toFixed(3)),
          normalMax: Number((optNat + halfBand).toFixed(3)),
        });
        updatedTagIds.push(matched.tagId);
      }
    }

    if (updatedTagIds.length > 0) {
      setSetpointNotice(
        `Updated normal operating targets for ${updatedTagIds.length} P&ID tag${
          updatedTagIds.length === 1 ? '' : 's'
        }: ${updatedTagIds.join(', ')}.`
      );
    } else {
      setSetpointNotice(
        'No matching P&ID tags found. Include tag IDs (e.g. TT-101) in factor names to link setpoints.'
      );
    }
  };

  const holdFactors = useMemo(
    () => factors.filter((f) => f.id !== surfaceX && f.id !== surfaceY),
    [factors, surfaceX, surfaceY]
  );

  // Pareto chart sorted ascending so highest |t| appears at top
  const paretoTerms = useMemo(() => {
    if (!rsmResult) return [];
    return rsmResult.terms
      .filter((t) => t.kind !== 'intercept')
      .slice()
      .sort((a, b) => Math.abs(a.t_stat) - Math.abs(b.t_stat));
  }, [rsmResult]);

  const xFactorSpec = useMemo(
    () => factors.find((f) => f.id === (rsmResult?.surface_x_id ?? surfaceX)) ?? factors[0],
    [factors, rsmResult?.surface_x_id, surfaceX]
  );
  const yFactorSpec = useMemo(
    () => factors.find((f) => f.id === (rsmResult?.surface_y_id ?? surfaceY)) ?? factors[1],
    [factors, rsmResult?.surface_y_id, surfaceY]
  );

  const lofStatus = useMemo(() => {
    if (!rsmResult) return null;
    if (rsmResult.lack_of_fit_p === null) {
      return {
        label: `Model ${formatPLabel(rsmResult.f_pvalue)}`,
        ok: rsmResult.f_pvalue < 0.05,
        hasLof: false,
      };
    }
    const adequate = rsmResult.lack_of_fit_p >= 0.05;
    return {
      label: adequate ? 'Adequate (p ≥ 0.05)' : 'Significant LOF',
      ok: adequate,
      hasLof: true,
    };
  }, [rsmResult]);

  return (
    <div className="flex h-full flex-col overflow-hidden bg-piw-canvas">
      {/* Sub-Navigation Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-piw-border bg-piw-surface px-4 py-2.5">
        <div className="inline-flex items-center rounded-lg border border-piw-border bg-piw-subtle p-0.5">
          {[
            { id: 'design' as const, label: 'Design Matrix', icon: Table2 },
            { id: 'anova' as const, label: 'RSM & ANOVA', icon: BarChart3 },
            { id: 'surface' as const, label: 'Response Surface & Optimizer', icon: Layers },
          ].map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                tab === id
                  ? 'bg-piw-surface font-semibold text-piw-ink shadow-sm'
                  : 'text-piw-inkMuted hover:text-piw-ink'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3 text-xs text-piw-inkMuted">
          <span className="font-mono tabular-nums text-piw-inkSecondary">
            {DESIGN_LABELS[designType]} · {factors.length} factors · {runs.length} runs
          </span>
          {rsmResult && (
            <span className="hidden font-mono tabular-nums text-piw-nominal sm:inline">
              ● R² = {(rsmResult.r_squared * 100).toFixed(1)}%
            </span>
          )}
        </div>
      </div>

      {error && (
        <div className="mx-4 mt-3 rounded-lg border border-piw-critBorder bg-piw-critSoft px-3.5 py-2 text-xs text-piw-crit">
          {error}
        </div>
      )}

      {/* Scrollable Workspace Content */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {/* ================= TAB 1: DESIGN MATRIX & RUN SHEET ================= */}
        {tab === 'design' && (
          <>
            {/* Design Generator Controls */}
            <div className="rounded-lg border border-piw-border bg-piw-surface p-4 shadow-card">
              <div className="flex flex-wrap items-end gap-3">
                <label className="text-[11px] font-medium text-piw-inkSecondary">
                  Experimental Design
                  <select
                    value={designType}
                    onChange={(e) => setDesignType(e.target.value as DOEDesignType)}
                    className={`mt-1 block ${LIGHT_INPUT_CLASS}`}
                  >
                    <option value="ccd_rotatable" disabled={factors.length > 6}>
                      Central Composite (Rotatable, α = 2^(k/4), 2–6 Factors)
                    </option>
                    <option value="ccd_face" disabled={factors.length > 6}>
                      Central Composite (Face-Centered, α = 1, 2–6 Factors)
                    </option>
                    <option value="box_behnken" disabled={factors.length < 3 || factors.length > 7}>
                      Box-Behnken Design (3–7 Factors)
                    </option>
                    <option value="full_factorial" disabled={factors.length > 6}>
                      2ᵏ Full Factorial (2–6 Factors)
                    </option>
                    <option value="fractional_factorial" disabled={factors.length < 3}>
                      Fractional Factorial (3–8 Factors)
                    </option>
                    <option value="plackett_burman" disabled={factors.length < 3}>
                      Plackett-Burman Screening (3–8 Factors)
                    </option>
                    <option value="definitive_screening" disabled={factors.length < 3}>
                      Definitive Screening Design — DSD (3–8 Factors)
                    </option>
                    <option value="mixture_simplex" disabled={factors.length < 3 || factors.length > 5}>
                      Simplex-Centroid Mixture Design (3–5 Components, Σx = 1)
                    </option>
                  </select>
                </label>

                <label className="text-[11px] font-medium text-piw-inkSecondary">
                  Center Points
                  <input
                    type="number"
                    min={1}
                    max={8}
                    value={centerPoints}
                    onChange={(e) => setCenterPoints(Math.max(1, Math.min(8, Number(e.target.value) || 3)))}
                    className={`mt-1 block w-20 ${LIGHT_INPUT_CLASS}`}
                  />
                </label>

                <label className="text-[11px] font-medium text-piw-inkSecondary">
                  Response Variable (Y)
                  <input
                    type="text"
                    value={responseName}
                    onChange={(e) => setResponseName(e.target.value)}
                    className={`mt-1 block w-44 ${LIGHT_INPUT_CLASS}`}
                  />
                </label>

                <label className="flex items-center gap-1.5 pb-2 text-xs text-piw-inkSecondary cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={randomize}
                    onChange={(e) => setRandomize(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-piw-borderStrong text-piw-accent focus:ring-piw-accent"
                  />
                  Randomize Run Order
                </label>

                <div className="ml-auto flex flex-wrap items-center gap-2">
                  <button
                    onClick={() => void handleGenerateDesign({ alsoSimulateAndFit: false })}
                    disabled={loading}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-piw-borderStrong bg-piw-surface px-3 py-1.5 text-xs font-medium text-piw-ink transition-colors hover:bg-piw-subtle disabled:opacity-50 whitespace-nowrap"
                  >
                    <FlaskConical className="h-3.5 w-3.5" />
                    Generate Matrix
                  </button>

                  <button
                    onClick={() => void handleGenerateCustomOptimal('D')}
                    disabled={loading}
                    title="JMP-style Coordinate-Exchange D-Optimal Custom Design"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-300 bg-indigo-50 px-2.5 py-1.5 text-xs font-semibold text-indigo-800 transition-colors hover:bg-indigo-100 disabled:opacity-50 whitespace-nowrap"
                  >
                    Custom D-Optimal
                  </button>

                  <button
                    onClick={() => void handleGenerateCustomOptimal('I')}
                    disabled={loading}
                    title="JMP-style Coordinate-Exchange I-Optimal Custom Design (minimizes prediction variance)"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-300 bg-indigo-50 px-2.5 py-1.5 text-xs font-semibold text-indigo-800 transition-colors hover:bg-indigo-100 disabled:opacity-50 whitespace-nowrap"
                  >
                    Custom I-Optimal
                  </button>

                  {customOptimalMeta && (
                    <span className="rounded-md border border-indigo-200 bg-indigo-50/70 px-2 py-1 font-mono text-[10px] font-semibold text-indigo-900">
                      {customOptimalMeta.criterion}-Opt · D-Eff {customOptimalMeta.d_efficiency_pct.toFixed(1)}% · Avg Pred Var {customOptimalMeta.avg_pred_variance.toFixed(3)}
                    </span>
                  )}

                  <button
                    onClick={() => void handleSimulatePilot()}
                    disabled={loading}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-piw-borderStrong bg-piw-surface px-3 py-1.5 text-xs font-medium text-piw-ink transition-colors hover:bg-piw-subtle disabled:opacity-50 whitespace-nowrap"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-piw-accent" />
                    Simulate CSTR Pilot Runs
                  </button>

                  <button
                    onClick={() => void handleSimulateMultiPilot()}
                    disabled={loading}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-piw-accentBorder bg-piw-accentSoft px-3 py-1.5 text-xs font-semibold text-piw-accent transition-colors hover:bg-piw-accent hover:text-white disabled:opacity-50 whitespace-nowrap"
                  >
                    <Layers className="h-3.5 w-3.5" />
                    Simulate Multi-Response CSTR
                  </button>

                  <button
                    onClick={() => void runAnalysis({ jumpToTab: 'anova' })}
                    disabled={loading || populatedCount < factors.length + 2}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-piw-accent px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-piw-accentHover disabled:opacity-50 whitespace-nowrap"
                  >
                    <Play className="h-3.5 w-3.5" />
                    {loading ? 'Fitting...' : 'Fit RSM & Optimize'}
                  </button>
                </div>
              </div>
            </div>

            {/* Process Factor Definitions */}
            <div className="rounded-lg border border-piw-border bg-piw-surface p-4 shadow-card">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-semibold text-piw-ink">
                    {designType === 'mixture_simplex'
                      ? 'Mixture Component Proportions (Simplex 0 to 1, Σxᵢ = 1)'
                      : 'Process Factor Bounds (Coded −1 to +1)'}
                  </h3>
                  <p className="mt-0.5 text-[11px] text-piw-inkMuted">
                    {designType === 'mixture_simplex'
                      ? 'Define 3–5 mixture components (fitted via canonical Scheffé no-intercept model).'
                      : 'Define 2–8 operating variables.'}
                    {designType === 'ccd_rotatable' && (
                      <span className="ml-1 font-mono text-piw-inkSecondary">
                        Axial star points placed at ±α = ±{alpha.toFixed(4)}.
                      </span>
                    )}
                  </p>
                </div>

                <button
                  onClick={addFactor}
                  disabled={factors.length >= 8}
                  className="inline-flex items-center gap-1 rounded-md border border-piw-borderStrong bg-piw-surface px-2.5 py-1 text-xs font-medium text-piw-ink transition-colors hover:bg-piw-subtle disabled:opacity-40 whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Factor
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-piw-border text-[11px] font-semibold text-piw-inkSecondary">
                      <th className="py-2 pr-3 w-12">ID</th>
                      <th className="py-2 pr-3">Factor Name / Tag</th>
                      <th className="py-2 pr-3 w-28">Low (−1)</th>
                      <th className="py-2 pr-3 w-28">High (+1)</th>
                      <th className="py-2 pr-3 w-28">Center (0)</th>
                      <th className="py-2 pr-3 w-24">Units</th>
                      <th className="py-2 w-10 text-right"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-piw-border/60">
                    {factors.map((f, idx) => (
                      <tr key={f.id}>
                        <td className="py-1.5 pr-3 font-mono font-semibold text-piw-accent">{f.id}</td>
                        <td className="py-1.5 pr-3">
                          <input
                            type="text"
                            value={f.name}
                            onChange={(e) => updateFactorField(idx, { name: e.target.value })}
                            className={`w-full min-w-[160px] ${LIGHT_INPUT_CLASS} font-sans`}
                          />
                        </td>
                        <td className="py-1.5 pr-3">
                          <input
                            type="number"
                            step="any"
                            value={f.low}
                            onChange={(e) => updateFactorField(idx, { low: Number(e.target.value) })}
                            className={`w-full tabular-nums ${LIGHT_INPUT_CLASS}`}
                          />
                        </td>
                        <td className="py-1.5 pr-3">
                          <input
                            type="number"
                            step="any"
                            value={f.high}
                            onChange={(e) => updateFactorField(idx, { high: Number(e.target.value) })}
                            className={`w-full tabular-nums ${LIGHT_INPUT_CLASS}`}
                          />
                        </td>
                        <td className="py-1.5 pr-3 font-mono tabular-nums text-piw-inkSecondary">
                          {((f.low + f.high) / 2).toFixed(2)}
                        </td>
                        <td className="py-1.5 pr-3">
                          <input
                            type="text"
                            value={f.units}
                            onChange={(e) => updateFactorField(idx, { units: e.target.value })}
                            className={`w-full ${LIGHT_INPUT_CLASS}`}
                          />
                        </td>
                        <td className="py-1.5 text-right">
                          <button
                            onClick={() => removeFactor(idx)}
                            disabled={factors.length <= 2}
                            title="Remove factor"
                            className="rounded p-1 text-piw-inkMuted hover:bg-piw-critSoft hover:text-piw-crit disabled:opacity-30"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Multi-Response Desirability Specification Card (P1-1) */}
            {multiResponses.length >= 2 && (
              <div className="rounded-lg border border-piw-border bg-piw-surface p-4 shadow-card">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-semibold text-piw-ink">
                      Multi-Response Derringer–Suich Desirability Goals ({multiResponses.length} Responses)
                    </h3>
                    <p className="mt-0.5 text-[11px] text-piw-inkMuted">
                      Optimize competing chemical engineering objectives (e.g., Yield vs. Impurity vs. Cooling Duty) simultaneously via composite desirability D = (∏ dᵢ^wᵢ)^(1/Σwᵢ).
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={addMultiResponseSpec}
                      disabled={multiResponses.length >= 4}
                      className="inline-flex items-center gap-1 rounded-md border border-piw-borderStrong bg-piw-surface px-2.5 py-1 text-xs font-medium text-piw-ink hover:bg-piw-subtle disabled:opacity-40"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add Response
                    </button>
                    <button
                      type="button"
                      onClick={() => void runMultiAnalysis({ jumpToSurface: true })}
                      disabled={loading || runs.length < factors.length + 2}
                      className="inline-flex items-center gap-1.5 rounded-md bg-piw-accent px-3 py-1.5 text-xs font-semibold text-white hover:bg-piw-accentHover disabled:opacity-50"
                    >
                      <Play className="h-3.5 w-3.5" />
                      Optimize Composite Desirability
                    </button>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-piw-border text-[11px] font-semibold text-piw-inkSecondary">
                        <th className="py-1.5 pr-3">Response</th>
                        <th className="py-1.5 pr-3 w-32">Goal</th>
                        <th className="py-1.5 pr-3 w-24">Lower (L)</th>
                        <th className="py-1.5 pr-3 w-24">Target (T)</th>
                        <th className="py-1.5 pr-3 w-24">Upper (U)</th>
                        <th className="py-1.5 pr-3 w-20">Weight</th>
                        <th className="py-1.5 w-8"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-piw-border/60">
                      {multiResponses.map((spec, idx) => (
                        <tr key={spec.id}>
                          <td className="py-1.5 pr-3">
                            <input
                              type="text"
                              value={spec.name}
                              onChange={(e) => updateMultiResponseSpec(idx, { name: e.target.value })}
                              className={`w-full min-w-[150px] ${LIGHT_INPUT_CLASS} font-sans`}
                            />
                          </td>
                          <td className="py-1.5 pr-3">
                            <select
                              value={spec.goal}
                              onChange={(e) =>
                                updateMultiResponseSpec(idx, {
                                  goal: e.target.value as OptimizationGoal,
                                })
                              }
                              className={`w-full ${LIGHT_INPUT_CLASS}`}
                            >
                              <option value="maximize">Maximize</option>
                              <option value="minimize">Minimize</option>
                              <option value="target">Target</option>
                            </select>
                          </td>
                          <td className="py-1.5 pr-3">
                            <input
                              type="number"
                              step="any"
                              value={spec.lower}
                              onChange={(e) =>
                                updateMultiResponseSpec(idx, { lower: Number(e.target.value) })
                              }
                              className={`w-full tabular-nums ${LIGHT_INPUT_CLASS}`}
                            />
                          </td>
                          <td className="py-1.5 pr-3">
                            <input
                              type="number"
                              step="any"
                              disabled={spec.goal !== 'target'}
                              value={spec.goal === 'target' ? (spec.target ?? (spec.lower + spec.upper) / 2) : ''}
                              placeholder="—"
                              onChange={(e) =>
                                updateMultiResponseSpec(idx, { target: Number(e.target.value) })
                              }
                              className={`w-full tabular-nums disabled:opacity-40 ${LIGHT_INPUT_CLASS}`}
                            />
                          </td>
                          <td className="py-1.5 pr-3">
                            <input
                              type="number"
                              step="any"
                              value={spec.upper}
                              onChange={(e) =>
                                updateMultiResponseSpec(idx, { upper: Number(e.target.value) })
                              }
                              className={`w-full tabular-nums ${LIGHT_INPUT_CLASS}`}
                            />
                          </td>
                          <td className="py-1.5 pr-3">
                            <input
                              type="number"
                              step="0.5"
                              min="0.1"
                              max="10"
                              value={spec.weight ?? 1}
                              onChange={(e) =>
                                updateMultiResponseSpec(idx, {
                                  weight: Math.max(0.1, Number(e.target.value) || 1),
                                })
                              }
                              className={`w-full tabular-nums ${LIGHT_INPUT_CLASS}`}
                            />
                          </td>
                          <td className="py-1.5 text-right">
                            <button
                              type="button"
                              onClick={() => removeMultiResponseSpec(idx)}
                              disabled={multiResponses.length <= 2}
                              title="Remove response"
                              className="rounded p-1 text-piw-inkMuted hover:bg-piw-critSoft hover:text-piw-crit disabled:opacity-30"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Experimental Run Sheet */}
            <div className="rounded-lg border border-piw-border bg-piw-surface p-4 shadow-card">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-semibold text-piw-ink">Experimental Run Sheet</h3>
                  <p className="mt-0.5 text-[11px] text-piw-inkMuted">
                    Enter measured laboratory or pilot-plant responses directly in the rightmost column(s), or click{' '}
                    <span className="font-medium text-piw-inkSecondary">Simulate CSTR Pilot Runs</span> /{' '}
                    <span className="font-medium text-piw-accent">Simulate Multi-Response CSTR</span>.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[11px] tabular-nums text-piw-inkSecondary">
                    {populatedCount}/{runs.length} runs recorded
                  </span>
                  <input
                    ref={csvInputRef}
                    type="file"
                    accept=".csv"
                    onChange={(e) => void handleImportRunSheetCsv(e)}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => csvInputRef.current?.click()}
                    className="inline-flex items-center gap-1 rounded-md border border-piw-borderStrong bg-piw-surface px-2.5 py-1 text-xs font-medium text-piw-ink transition-colors hover:bg-piw-subtle whitespace-nowrap"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    Import CSV
                  </button>
                  <button
                    type="button"
                    onClick={exportRunSheetCsv}
                    disabled={runs.length === 0}
                    className="inline-flex items-center gap-1 rounded-md border border-piw-borderStrong bg-piw-surface px-2.5 py-1 text-xs font-medium text-piw-ink transition-colors hover:bg-piw-subtle disabled:opacity-40 whitespace-nowrap"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Export CSV
                  </button>
                </div>
              </div>

              {importNotice && (
                <div className="mb-3 flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-[11px] font-medium text-piw-nominal">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span>{importNotice}</span>
                </div>
              )}

              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-piw-border bg-piw-subtle/70 text-[11px] font-semibold text-piw-inkSecondary">
                      <th className="px-2.5 py-2 font-mono">Run</th>
                      <th className="px-2.5 py-2 font-mono">Std</th>
                      <th className="px-2.5 py-2 whitespace-nowrap">Point Type</th>
                      {factors.map((f) => (
                        <th key={f.id} className="px-2.5 py-2 text-right whitespace-nowrap">
                          {f.id}: {f.name.split('(')[0].trim()}
                          {f.units ? ` (${f.units})` : ''}
                        </th>
                      ))}
                      {multiResponses.length >= 2 ? (
                        multiResponses.map((spec) => (
                          <th key={spec.id} className="px-2.5 py-2 text-right whitespace-nowrap text-piw-accent">
                            {spec.name}
                          </th>
                        ))
                      ) : (
                        <th className="px-2.5 py-2 text-right whitespace-nowrap">{responseName}</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-piw-border/60 font-mono tabular-nums">
                    {runs.map((r) => (
                      <tr key={r.run_order} className="hover:bg-piw-subtle/50">
                        <td className="px-2.5 py-1.5 font-semibold text-piw-ink">{r.run_order}</td>
                        <td className="px-2.5 py-1.5 text-piw-inkMuted">{r.std_order}</td>
                        <td className="px-2.5 py-1.5 font-sans text-[11px] whitespace-nowrap">
                          <span
                            className={
                              r.point_type === 'Center'
                                ? 'font-medium text-piw-nominal'
                                : r.point_type === 'Axial'
                                  ? 'font-medium text-piw-accent'
                                  : 'text-piw-inkSecondary'
                            }
                          >
                            {r.point_type === 'Center'
                              ? '● Center'
                              : r.point_type === 'Axial'
                                ? '◆ Axial'
                                : '■ Corner'}
                          </span>
                        </td>
                        {factors.map((f) => {
                          const nat = r.natural[f.id];
                          const cod = r.coded[f.id];
                          return (
                            <td key={f.id} className="px-2.5 py-1.5 text-right text-piw-ink">
                              <span>{nat !== undefined && Number.isFinite(nat) ? nat.toFixed(2) : '—'}</span>
                              <span className="ml-1.5 text-[10px] text-piw-inkMuted">
                                (
                                {cod !== undefined && Number.isFinite(cod)
                                  ? cod > 0
                                    ? `+${cod.toFixed(2).replace(/\.00$/, '')}`
                                    : cod.toFixed(2).replace(/\.00$/, '')
                                  : '—'}
                                )
                              </span>
                            </td>
                          );
                        })}
                        {multiResponses.length >= 2 ? (
                          multiResponses.map((spec) => (
                            <td key={spec.id} className="px-2.5 py-1 text-right">
                              <input
                                type="number"
                                step="any"
                                value={r.responses?.[spec.id] ?? ''}
                                placeholder="—"
                                onChange={(e) =>
                                  updateRunMultiResponse(r.run_order, spec.id, e.target.value)
                                }
                                className="w-20 rounded border border-piw-borderStrong bg-piw-surface px-1.5 py-1 text-right font-mono text-xs text-piw-ink focus:border-piw-accent focus:outline-none"
                              />
                            </td>
                          ))
                        ) : (
                          <td className="px-2.5 py-1 text-right">
                            <input
                              type="number"
                              step="any"
                              value={r.response ?? ''}
                              placeholder="—"
                              onChange={(e) => updateRunResponse(r.run_order, e.target.value)}
                              className="w-24 rounded border border-piw-borderStrong bg-piw-surface px-2 py-1 text-right font-mono text-xs text-piw-ink focus:border-piw-accent focus:outline-none"
                            />
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}

        {/* ================= TAB 2: RSM ANALYSIS & ANOVA ================= */}
        {tab === 'anova' && (
          <>
            {/* Model Order Control Bar */}
            <div className="rounded-lg border border-piw-border bg-piw-surface p-4 shadow-card">
              <div className="flex flex-wrap items-end gap-3">
                <label className="text-[11px] font-medium text-piw-inkSecondary">
                  RSM Model Order
                  <select
                    value={modelOrder}
                    onChange={(e) => {
                      const next = e.target.value as RSMModelOrder;
                      setModelOrder(next);
                      if (populatedCount >= minRuns) {
                        void runAnalysis({ customOrder: next });
                      }
                    }}
                    className={`mt-1 block ${LIGHT_INPUT_CLASS}`}
                  >
                    <option value="quadratic">Quadratic (Linear + Squares + 2FI)</option>
                    <option value="2fi">Two-Factor Interactions (Linear + 2FI)</option>
                    <option value="linear">Linear (Main Effects Only)</option>
                  </select>
                </label>

                <button
                  onClick={() => void runAnalysis()}
                  disabled={loading || populatedCount < minRuns}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-piw-accent px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-piw-accentHover disabled:opacity-50 whitespace-nowrap"
                >
                  <Play className="h-3.5 w-3.5" />
                  {loading ? 'Refitting...' : 'Refit RSM Model'}
                </button>

                {rsmResult && rsmResult.model_order !== modelOrder && (
                  <span className="pb-1.5 text-[11px] text-piw-warn">
                    ▲ Auto-stepped down to <strong className="font-mono">{rsmResult.model_order}</strong> because this design lacks estimable curvature degrees of freedom.
                  </span>
                )}

                <button
                  onClick={() => setTab('surface')}
                  disabled={!rsmResult}
                  className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-piw-borderStrong bg-piw-surface px-3 py-1.5 text-xs font-medium text-piw-ink transition-colors hover:bg-piw-subtle disabled:opacity-40 whitespace-nowrap"
                >
                  <Layers className="h-3.5 w-3.5 text-piw-accent" />
                  Explore 3D Surface &amp; Optimum
                </button>
              </div>
            </div>

            {!rsmResult && (
              <div className="rounded-lg border border-piw-border bg-piw-surface p-8 text-center shadow-card">
                <BarChart3 className="mx-auto mb-2.5 h-8 w-8 text-piw-inkMuted" />
                <h3 className="text-sm font-semibold text-piw-ink">No RSM Model Fitted Yet</h3>
                <p className="mx-auto mt-1 max-w-md text-xs text-piw-inkSecondary">
                  {populatedCount < minRuns
                    ? `Record at least ${minRuns} experimental responses in the Design Matrix (${populatedCount}/${runs.length} recorded) or simulate CSTR pilot runs to compute ANOVA and regression diagnostics.`
                    : `${populatedCount}/${runs.length} responses are recorded. Click "Refit RSM Model" above to run ANOVA and regression analysis.`}
                </p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  <button
                    onClick={() => setTab('design')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-piw-borderStrong bg-piw-surface px-3 py-1.5 text-xs font-medium text-piw-ink transition-colors hover:bg-piw-subtle"
                  >
                    <Table2 className="h-3.5 w-3.5" />
                    Go to Design Matrix
                  </button>
                  <button
                    onClick={() => void handleSimulatePilot()}
                    disabled={loading}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-piw-accent px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-piw-accentHover disabled:opacity-50"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Simulate CSTR Pilot Runs
                  </button>
                </div>
              </div>
            )}

            {rsmResult && (
              <>
                {/* 4-Column Hairline KPI Strip */}
                <div
                  className={`grid grid-cols-1 divide-y divide-piw-border rounded-lg border border-piw-border bg-piw-surface shadow-card ${
                    splitView ? 'sm:grid-cols-2 sm:divide-x' : 'md:grid-cols-4 md:divide-x md:divide-y-0'
                  }`}
                >
                  <div className="p-4">
                    <div className="text-[11px] font-medium text-piw-inkMuted">R² (Explained Variance)</div>
                    <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-piw-ink">
                      {(rsmResult.r_squared * 100).toFixed(2)}%
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-piw-inkSecondary">
                      RMSE = {rsmResult.rmse.toFixed(4)}
                    </div>
                  </div>

                  <div className="p-4">
                    <div className="text-[11px] font-medium text-piw-inkMuted">Adjusted R²</div>
                    <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-piw-ink">
                      {(rsmResult.adj_r_squared * 100).toFixed(2)}%
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-piw-inkSecondary">
                      {rsmResult.n_runs} runs · {rsmResult.model_order.toUpperCase()}
                    </div>
                  </div>

                  <div className="p-4">
                    <div className="text-[11px] font-medium text-piw-inkMuted">Predicted R² (PRESS)</div>
                    <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-piw-accent">
                      {(rsmResult.pred_r_squared * 100).toFixed(2)}%
                    </div>
                    <div className="mt-1 text-[11px] text-piw-inkSecondary">
                      Leave-one-out cross-validation
                    </div>
                  </div>

                  <div className="p-4">
                    <div className="text-[11px] font-medium text-piw-inkMuted">Lack-of-Fit Diagnostics</div>
                    <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-piw-ink">
                      {rsmResult.lack_of_fit_p !== null ? formatPLabel(rsmResult.lack_of_fit_p) : 'No Reps'}
                    </div>
                    {lofStatus && (
                      <div
                        className={`mt-1 text-[11px] font-medium ${
                          lofStatus.ok ? 'text-piw-nominal' : 'text-piw-crit'
                        }`}
                      >
                        {lofStatus.ok ? '● ' : '▲ '}
                        {lofStatus.label}
                      </div>
                    )}
                  </div>
                </div>

                {/* Aliasing / Confounding Info Callout */}
                {rsmResult.aliasing_note && (
                  <div className="flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50/80 px-4 py-3 text-xs text-amber-900 shadow-card">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                    <div>
                      <div className="font-semibold text-amber-950">Design Aliasing &amp; Resolution Note</div>
                      <p className="mt-0.5 leading-relaxed text-amber-900/90">{rsmResult.aliasing_note}</p>
                    </div>
                  </div>
                )}

                {/* Fitted Coded Equation */}
                <div className="rounded-lg border border-piw-border bg-piw-surface p-4 shadow-card">
                  <div className="mb-1.5 text-[11px] font-semibold text-piw-inkSecondary">
                    Fitted RSM Equation (Coded Factor Units, −1 to +1)
                  </div>
                  <div className="overflow-x-auto rounded-md border border-piw-border bg-piw-subtle/70 px-3.5 py-2.5 font-mono text-xs text-piw-ink">
                    {rsmResult.coded_equation}
                  </div>
                </div>

                {/* Pareto + Main Effects Plots */}
                <div className={`grid grid-cols-1 gap-4 ${splitView ? '' : 'xl:grid-cols-2'}`}>
                  <div className="rounded-lg border border-piw-border bg-piw-surface p-4 shadow-card">
                    <div className="mb-2 flex items-center justify-between">
                      <h3 className="text-xs font-semibold text-piw-ink">
                        Pareto Chart of Standardized Effects (|t|)
                      </h3>
                      <span className="font-mono text-[11px] text-piw-crit">
                        t_crit (α=0.05) = {rsmResult.t_critical_05.toFixed(2)}
                      </span>
                    </div>
                    <PlotlyChart
                      height={300}
                      data={[
                        {
                          type: 'bar',
                          orientation: 'h',
                          y: paretoTerms.map((t) => t.term),
                          x: paretoTerms.map((t) => Math.abs(t.t_stat)),
                          marker: {
                            color: paretoTerms.map((t) => (t.significant ? '#1D4ED8' : '#94A3B8')),
                          },
                          hovertemplate: '%{y}: |t| = %{x:.2f}<extra></extra>',
                        },
                      ]}
                      layout={{
                        xaxis: { title: { text: 'Standardized Effect |t|' } },
                        yaxis: { automargin: true },
                        margin: { l: 64, r: 24, t: 18, b: 44 },
                        shapes: [
                          {
                            type: 'line',
                            x0: rsmResult.t_critical_05,
                            x1: rsmResult.t_critical_05,
                            y0: -0.5,
                            y1: Math.max(0.5, paretoTerms.length - 0.5),
                            line: { color: '#B91C1C', width: 1.5, dash: 'dash' },
                          },
                        ],
                        annotations: [
                          {
                            x: rsmResult.t_critical_05,
                            y: paretoTerms.length - 0.5,
                            text: `α=0.05 (${rsmResult.t_critical_05.toFixed(2)})`,
                            showarrow: false,
                            xanchor: 'left',
                            yanchor: 'bottom',
                            xshift: 4,
                            font: { size: 10, color: '#B91C1C', family: 'IBM Plex Mono, monospace' },
                          },
                        ],
                      }}
                    />
                  </div>

                  <div className="rounded-lg border border-piw-border bg-piw-surface p-4 shadow-card">
                    <div className="mb-2 flex items-center justify-between">
                      <h3 className="text-xs font-semibold text-piw-ink">
                        Main Effects Plot (Mean {rsmResult.response_name})
                      </h3>
                      <span className="font-mono text-[11px] text-piw-inkMuted">Coded Factor Levels</span>
                    </div>
                    <PlotlyChart
                      height={300}
                      data={rsmResult.main_effects.map((me, idx) => ({
                        type: 'scatter',
                        mode: 'lines+markers',
                        name: `${me.factor_id}: ${me.factor_name.split('(')[0].trim()}`,
                        x: me.levels_coded,
                        y: me.means,
                        line: { color: SERIES_COLORS[idx % SERIES_COLORS.length], width: 2 },
                        marker: { size: 6 },
                      }))}
                      layout={{
                        xaxis: { title: { text: 'Coded Level' } },
                        yaxis: { title: { text: rsmResult.response_name } },
                        margin: { l: 56, r: 20, t: 32, b: 44 },
                        legend: { orientation: 'h', y: 1.15, x: 0 },
                      }}
                    />
                  </div>
                </div>

                {/* Diagnostic Plots: Actual vs Predicted + Residuals vs Run Order */}
                <div className={`grid grid-cols-1 gap-4 ${splitView ? '' : 'xl:grid-cols-2'}`}>
                  <div className="rounded-lg border border-piw-border bg-piw-surface p-4 shadow-card">
                    <h3 className="mb-2 text-xs font-semibold text-piw-ink">Actual vs. Predicted Response</h3>
                    <PlotlyChart
                      height={260}
                      data={[
                        {
                          type: 'scatter',
                          mode: 'markers',
                          name: 'Design Runs',
                          x: rsmResult.predicted,
                          y: rsmResult.actual,
                          marker: { color: '#1D4ED8', size: 7, line: { color: '#FFFFFF', width: 1 } },
                        },
                        {
                          type: 'scatter',
                          mode: 'lines',
                          name: 'Ideal 45° Fit',
                          x: [
                            Math.min(...rsmResult.actual, ...rsmResult.predicted),
                            Math.max(...rsmResult.actual, ...rsmResult.predicted),
                          ],
                          y: [
                            Math.min(...rsmResult.actual, ...rsmResult.predicted),
                            Math.max(...rsmResult.actual, ...rsmResult.predicted),
                          ],
                          line: { color: '#64748B', width: 1.5, dash: 'dash' },
                        },
                      ]}
                      layout={{
                        xaxis: { title: { text: `Predicted ${rsmResult.response_name}` } },
                        yaxis: { title: { text: `Observed ${rsmResult.response_name}` } },
                        margin: { l: 56, r: 20, t: 28, b: 44 },
                        legend: { orientation: 'h', y: 1.14, x: 0 },
                      }}
                    />
                  </div>

                  <div className="rounded-lg border border-piw-border bg-piw-surface p-4 shadow-card">
                    <h3 className="mb-2 text-xs font-semibold text-piw-ink">Residuals vs. Run Order</h3>
                    <PlotlyChart
                      height={260}
                      data={[
                        {
                          type: 'scatter',
                          mode: 'lines+markers',
                          name: 'Residual',
                          x: rsmResult.run_orders,
                          y: rsmResult.residuals,
                          line: { color: '#0F766E', width: 1.5 },
                          marker: { color: '#0F766E', size: 6 },
                        },
                      ]}
                      layout={{
                        xaxis: { title: { text: 'Experimental Run Order' } },
                        yaxis: { title: { text: 'Residual (Observed − Predicted)' } },
                        margin: { l: 56, r: 20, t: 18, b: 44 },
                        shapes: [
                          {
                            type: 'line',
                            x0: Math.min(...rsmResult.run_orders),
                            x1: Math.max(...rsmResult.run_orders),
                            y0: 0,
                            y1: 0,
                            line: { color: '#94A3B8', width: 1.2, dash: 'dot' },
                          },
                        ],
                      }}
                    />
                  </div>
                </div>

                {/* Coded Coefficients & ANOVA Tables */}
                <div className={`grid grid-cols-1 gap-4 ${splitView ? '' : 'xl:grid-cols-2'}`}>
                  <div className="rounded-lg border border-piw-border bg-piw-surface p-4 shadow-card">
                    <h3 className="mb-3 text-xs font-semibold text-piw-ink">Coded Regression Coefficients</h3>
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-left text-xs">
                        <thead>
                          <tr className="border-b border-piw-border bg-piw-subtle/70 text-[11px] font-semibold text-piw-inkSecondary">
                            <th className="px-2.5 py-2">Term</th>
                            <th className="px-2.5 py-2 text-right">Effect</th>
                            <th className="px-2.5 py-2 text-right">Coef</th>
                            <th className="px-2.5 py-2 text-right">SE</th>
                            <th className="px-2.5 py-2 text-right">t-Stat</th>
                            <th className="px-2.5 py-2 text-right">p-Value</th>
                            <th className="px-2.5 py-2 text-right">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-piw-border/60 font-mono tabular-nums">
                          {rsmResult.terms.map((t) => (
                            <tr key={t.term} className="hover:bg-piw-subtle/50">
                              <td className="px-2.5 py-1.5 font-semibold text-piw-ink" title={t.label}>
                                {t.term}
                              </td>
                              <td className="px-2.5 py-1.5 text-right text-piw-inkSecondary">
                                {t.effect !== null ? t.effect.toFixed(3) : '—'}
                              </td>
                              <td className="px-2.5 py-1.5 text-right text-piw-ink">{t.coef.toFixed(4)}</td>
                              <td className="px-2.5 py-1.5 text-right text-piw-inkMuted">{t.std_error.toFixed(4)}</td>
                              <td className="px-2.5 py-1.5 text-right text-piw-ink">{t.t_stat.toFixed(2)}</td>
                              <td className="px-2.5 py-1.5 text-right text-piw-ink">{formatPValue(t.p_value)}</td>
                              <td className="px-2.5 py-1.5 text-right font-sans text-[11px]">
                                {t.kind === 'intercept' ? (
                                  <span className="text-piw-inkMuted">—</span>
                                ) : t.significant ? (
                                  <span className="font-medium text-piw-nominal">● Sig.</span>
                                ) : (
                                  <span className="text-piw-inkMuted">Not sig.</span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className="rounded-lg border border-piw-border bg-piw-surface p-4 shadow-card">
                    <h3 className="mb-3 text-xs font-semibold text-piw-ink">
                      Analysis of Variance (ANOVA &amp; Lack-of-Fit)
                    </h3>
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-left text-xs">
                        <thead>
                          <tr className="border-b border-piw-border bg-piw-subtle/70 text-[11px] font-semibold text-piw-inkSecondary">
                            <th className="px-2.5 py-2">Source</th>
                            <th className="px-2.5 py-2 text-right">DF</th>
                            <th className="px-2.5 py-2 text-right">Adj SS</th>
                            <th className="px-2.5 py-2 text-right">Adj MS</th>
                            <th className="px-2.5 py-2 text-right">F-Value</th>
                            <th className="px-2.5 py-2 text-right">p-Value</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-piw-border/60 font-mono tabular-nums">
                          {rsmResult.anova.map((row) => {
                            const isSub = row.source.startsWith('  ');
                            const isTotal = row.source === 'Total';
                            return (
                              <tr
                                key={row.source}
                                className={`${isTotal ? 'bg-piw-subtle/50 font-semibold' : 'hover:bg-piw-subtle/40'}`}
                              >
                                <td
                                  className={`px-2.5 py-1.5 font-sans ${
                                    isSub ? 'pl-6 text-piw-inkSecondary' : 'font-medium text-piw-ink'
                                  }`}
                                >
                                  {row.source.trim()}
                                </td>
                                <td className="px-2.5 py-1.5 text-right text-piw-ink">{row.df}</td>
                                <td className="px-2.5 py-1.5 text-right text-piw-ink">{row.ss.toFixed(3)}</td>
                                <td className="px-2.5 py-1.5 text-right text-piw-inkSecondary">
                                  {row.ms !== null ? row.ms.toFixed(3) : '—'}
                                </td>
                                <td className="px-2.5 py-1.5 text-right text-piw-ink">
                                  {row.f_stat !== null ? row.f_stat.toFixed(2) : '—'}
                                </td>
                                <td className="px-2.5 py-1.5 text-right text-piw-ink">
                                  {row.p_value !== null ? formatPValue(row.p_value) : '—'}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              </>
            )}
          </>
        )}

        {/* ================= TAB 3: RESPONSE SURFACE & OPTIMIZER ================= */}
        {tab === 'surface' && (
          <>
            {/* Mode Switcher when Multi-Response results or specs exist */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-piw-border bg-piw-surface px-4 py-2.5 shadow-card">
              <div className="inline-flex items-center rounded-md border border-piw-border bg-piw-subtle p-0.5">
                <button
                  type="button"
                  onClick={() => setSurfaceMode('single')}
                  className={`rounded px-3 py-1 text-xs font-medium transition-colors ${
                    surfaceMode === 'single'
                      ? 'bg-piw-surface font-semibold text-piw-ink shadow-xs'
                      : 'text-piw-inkMuted hover:text-piw-ink'
                  }`}
                >
                  Single-Response Surface
                </button>
                <button
                  type="button"
                  onClick={() => setSurfaceMode('multi')}
                  className={`rounded px-3 py-1 text-xs font-medium transition-colors ${
                    surfaceMode === 'multi'
                      ? 'bg-piw-surface font-semibold text-piw-accent shadow-xs'
                      : 'text-piw-inkMuted hover:text-piw-ink'
                  }`}
                >
                  Multi-Response Desirability &amp; Overlaid Contour
                </button>
              </div>
              {surfaceMode === 'multi' && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleSimulateMultiPilot()}
                    disabled={loading}
                    className="inline-flex items-center gap-1.5 rounded-md border border-piw-borderStrong bg-piw-surface px-2.5 py-1 text-xs font-medium text-piw-ink hover:bg-piw-subtle disabled:opacity-50"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-piw-accent" />
                    Simulate 3-Response CSTR
                  </button>
                  <button
                    type="button"
                    onClick={() => void runMultiAnalysis()}
                    disabled={loading || multiResponses.length < 2}
                    className="inline-flex items-center gap-1.5 rounded-md bg-piw-accent px-3 py-1 text-xs font-semibold text-white hover:bg-piw-accentHover disabled:opacity-50"
                  >
                    <Play className="h-3.5 w-3.5" />
                    {loading ? 'Optimizing...' : 'Optimize Composite D'}
                  </button>
                </div>
              )}
            </div>

            {surfaceMode === 'multi' && (
              <>
                {!multiRsmResult ? (
                  <div className="rounded-lg border border-piw-border bg-piw-surface p-8 text-center shadow-card">
                    <Layers className="mx-auto mb-2.5 h-8 w-8 text-piw-accent" />
                    <h3 className="text-sm font-semibold text-piw-ink">
                      Multi-Response Derringer–Suich Optimization
                    </h3>
                    <p className="mx-auto mt-1 max-w-lg text-xs text-piw-inkSecondary">
                      Simultaneously optimize 2–4 competing responses (e.g., Maximize Yield, Minimize Impurity, Minimize Cooling Duty) and visualize the feasible sweet-spot overlaid contour region.
                    </p>
                    <div className="mt-4 flex justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleSimulateMultiPilot()}
                        disabled={loading}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-piw-accent px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-piw-accentHover disabled:opacity-50"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        Simulate Multi-Response CSTR &amp; Optimize
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {/* Axis & Slice Selector for Overlaid Contour */}
                    <div className="flex flex-wrap items-end gap-3 rounded-lg border border-piw-border bg-piw-surface p-4 shadow-card">
                      <label className="text-[11px] font-medium text-piw-inkSecondary">
                        Contour X-Axis
                        <select
                          value={surfaceX}
                          onChange={(e) => {
                            const nextX = e.target.value;
                            const nextY =
                              nextX === surfaceY
                                ? factors.find((f) => f.id !== nextX)?.id ?? surfaceY
                                : surfaceY;
                            setSurfaceX(nextX);
                            setSurfaceY(nextY);
                            void runMultiAnalysis({ customX: nextX, customY: nextY });
                          }}
                          className={`mt-1 block ${LIGHT_INPUT_CLASS}`}
                        >
                          {factors.map((f) => (
                            <option key={f.id} value={f.id}>
                              {f.id}: {f.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="text-[11px] font-medium text-piw-inkSecondary">
                        Contour Y-Axis
                        <select
                          value={surfaceY}
                          onChange={(e) => {
                            const nextY = e.target.value;
                            const nextX =
                              nextY === surfaceX
                                ? factors.find((f) => f.id !== nextY)?.id ?? surfaceX
                                : surfaceX;
                            setSurfaceX(nextX);
                            setSurfaceY(nextY);
                            void runMultiAnalysis({ customX: nextX, customY: nextY });
                          }}
                          className={`mt-1 block ${LIGHT_INPUT_CLASS}`}
                        >
                          {factors.map((f) => (
                            <option key={f.id} value={f.id}>
                              {f.id}: {f.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <div className="ml-auto font-mono text-[11px] text-piw-inkMuted">
                        Feasible Sweet-Spot Grid Coverage:{' '}
                        <strong className="text-piw-ink">
                          {(multiRsmResult.feasible_fraction * 100).toFixed(1)}%
                        </strong>
                      </div>
                    </div>

                    {!multiRsmResult.feasible && (
                      <div
                        role="alert"
                        className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950"
                      >
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                        <div>
                          <div className="font-semibold">No Feasible Sweet-Spot Region Found</div>
                          <p className="mt-0.5 text-[11px] text-amber-900">
                            {multiRsmResult.feasibility_message}
                          </p>
                        </div>
                      </div>
                    )}

                    {/* Composite Desirability KPI + Setpoints */}
                    <div
                      className={`grid grid-cols-1 divide-y divide-piw-border rounded-lg border border-piw-border bg-piw-surface shadow-card ${
                        splitView ? '' : 'lg:grid-cols-12 lg:divide-x lg:divide-y-0'
                      }`}
                    >
                      <div className={`p-4 ${splitView ? '' : 'lg:col-span-5'}`}>
                        <div className="text-[11px] font-semibold text-piw-inkSecondary">
                          Composite Derringer–Suich Desirability (D)
                        </div>
                        <div className="mt-2 flex items-baseline gap-3">
                          <span
                            className={`font-mono text-3xl font-semibold tabular-nums ${
                              multiRsmResult.feasible ? 'text-piw-nominal' : 'text-piw-warn'
                            }`}
                          >
                            {multiRsmResult.composite_desirability.toFixed(3)}
                          </span>
                          <span className="text-xs font-medium text-piw-inkSecondary">
                            {multiRsmResult.feasible ? '● Feasible Optimum' : '▲ Infeasible Bounds'}
                          </span>
                        </div>
                        <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-piw-subtle">
                          <div
                            className={`h-full rounded-full transition-all ${
                              multiRsmResult.feasible ? 'bg-piw-nominal' : 'bg-piw-warn'
                            }`}
                            style={{
                              width: `${Math.min(100, Math.max(0, multiRsmResult.composite_desirability * 100))}%`,
                            }}
                          />
                        </div>
                        <p className="mt-2 text-[11px] text-piw-inkMuted">
                          {multiRsmResult.feasibility_message}
                        </p>
                      </div>

                      <div className={`p-4 ${splitView ? '' : 'lg:col-span-7'}`}>
                        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold text-piw-inkSecondary">
                            Joint Optimal Operating Setpoints
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              handleApplyOptimalSetpointsToPid(multiRsmResult.optimal_natural)
                            }
                            className="inline-flex items-center gap-1.5 rounded-md border border-piw-accentBorder bg-piw-accentSoft px-2.5 py-1 text-[11px] font-semibold text-piw-accent hover:bg-piw-accent hover:text-white"
                          >
                            <Sliders className="h-3.5 w-3.5" />
                            Apply Optimal Setpoints to P&amp;ID
                          </button>
                        </div>
                        {setpointNotice && (
                          <div className="mb-2 flex items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-medium text-piw-nominal">
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                            <span>{setpointNotice}</span>
                          </div>
                        )}
                        <table className="w-full border-collapse text-left text-xs">
                          <thead>
                            <tr className="border-b border-piw-border text-[11px] font-semibold text-piw-inkMuted">
                              <th className="py-1 pr-3">Factor</th>
                              <th className="py-1 pr-3 text-right">Optimal Setting</th>
                              <th className="py-1 text-right">Coded</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-piw-border/60 font-mono tabular-nums">
                            {factors.map((f) => {
                              const optNat = multiRsmResult.optimal_natural[f.id];
                              const optCod = multiRsmResult.optimal_coded[f.id];
                              return (
                                <tr key={f.id}>
                                  <td className="py-1 pr-3 font-sans font-medium text-piw-ink">
                                    <span className="mr-1.5 font-mono font-semibold text-piw-accent">
                                      {f.id}
                                    </span>
                                    {f.name}
                                  </td>
                                  <td className="py-1 pr-3 text-right font-semibold text-piw-nominal">
                                    {optNat !== undefined ? `${optNat.toFixed(2)} ${f.units}` : '—'}
                                  </td>
                                  <td className="py-1 text-right text-piw-inkSecondary">
                                    {optCod !== undefined
                                      ? optCod >= 0
                                        ? `+${optCod.toFixed(2)}`
                                        : optCod.toFixed(2)
                                      : '—'}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    {/* Overlaid Sweet-Spot Contour Plot + Response Tradeoff Summary */}
                    <div className={`grid grid-cols-1 gap-4 ${splitView ? '' : 'xl:grid-cols-12'}`}>
                      <div className={`rounded-lg border border-piw-border bg-piw-surface p-4 shadow-card ${splitView ? '' : 'xl:col-span-7'}`}>
                        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <h3 className="text-xs font-semibold text-piw-ink">
                              Overlaid Sweet-Spot Desirability Contour ({multiRsmResult.surface_x_id} vs.{' '}
                              {multiRsmResult.surface_y_id})
                            </h3>
                            <p className="text-[11px] text-piw-inkMuted">
                              Shaded region shows Composite Desirability D &gt; 0; dashed iso-lines mark individual response spec boundaries.
                            </p>
                          </div>
                          <span className="font-mono text-[11px] text-piw-nominal">
                            ★ Joint Optimum (D={multiRsmResult.composite_desirability.toFixed(2)})
                          </span>
                        </div>
                        <PlotlyChart
                          height={370}
                          data={[
                            {
                              type: 'contour',
                              name: 'Composite D',
                              x: multiRsmResult.surface_x_natural,
                              y: multiRsmResult.surface_y_natural,
                              z: multiRsmResult.desirability_grid,
                              zmin: 0,
                              zmax: 1,
                              colorscale: [
                                [0, '#F1F5F9'],
                                [0.01, '#DCFCE7'],
                                [0.35, '#86EFAC'],
                                [0.7, '#22C55E'],
                                [1, '#15803D'],
                              ],
                              contours: {
                                coloring: 'heatmap',
                                showlabels: true,
                                labelfont: { family: 'IBM Plex Mono, monospace', size: 10, color: '#0F172A' },
                              },
                              line: { color: 'rgba(21,128,61,0.35)', width: 1 },
                              colorbar: {
                                title: { text: 'Desirability D', side: 'right', font: { size: 10 } },
                                thickness: 12,
                                tickfont: { size: 10, family: 'IBM Plex Mono, monospace' },
                              },
                            },
                            ...multiRsmResult.models
                              .filter((m) => Boolean(multiRsmResult.response_grids[m.response_id]))
                              .map((m, idx) => {
                                const boundVal =
                                  m.goal === 'minimize'
                                    ? m.upper
                                    : m.goal === 'maximize'
                                      ? m.lower
                                      : m.target ?? m.lower;
                                return {
                                  type: 'contour',
                                  name: `${m.response_name} limit (${boundVal})`,
                                  x: multiRsmResult.surface_x_natural,
                                  y: multiRsmResult.surface_y_natural,
                                  z: multiRsmResult.response_grids[m.response_id],
                                  showscale: false,
                                  contours: {
                                    coloring: 'lines',
                                    start: boundVal,
                                    end: boundVal,
                                    size: 1,
                                    showlabels: true,
                                    labelfont: {
                                      family: 'IBM Plex Mono, monospace',
                                      size: 10,
                                      color: SERIES_COLORS[idx % SERIES_COLORS.length],
                                    },
                                  },
                                  line: {
                                    color: SERIES_COLORS[idx % SERIES_COLORS.length],
                                    width: 2,
                                    dash: idx % 2 === 0 ? 'dash' : 'dot',
                                  },
                                };
                              }),
                            {
                              type: 'scatter',
                              mode: 'markers',
                              name: 'Composite Optimum',
                              x: [multiRsmResult.optimal_natural[multiRsmResult.surface_x_id]],
                              y: [multiRsmResult.optimal_natural[multiRsmResult.surface_y_id]],
                              marker: {
                                symbol: 'star',
                                size: 14,
                                color: '#DC2626',
                                line: { color: '#FFFFFF', width: 1.8 },
                              },
                            },
                          ]}
                          layout={{
                            xaxis: {
                              title: {
                                text: `${factors.find((f) => f.id === multiRsmResult.surface_x_id)?.name ?? multiRsmResult.surface_x_id}`,
                              },
                            },
                            yaxis: {
                              title: {
                                text: `${factors.find((f) => f.id === multiRsmResult.surface_y_id)?.name ?? multiRsmResult.surface_y_id}`,
                              },
                            },
                            margin: { l: 58, r: 24, t: 16, b: 48 },
                            showlegend: true,
                            legend: { orientation: 'h', y: 1.14, font: { size: 10 } },
                          }}
                        />
                      </div>

                      <div className={`rounded-lg border border-piw-border bg-piw-surface p-4 shadow-card ${splitView ? '' : 'xl:col-span-5'}`}>
                        <h3 className="mb-3 text-xs font-semibold text-piw-ink">
                          Individual Response Trade-Off Summary
                        </h3>
                        <div className="overflow-x-auto">
                          <table className="w-full border-collapse text-left text-xs">
                            <thead>
                              <tr className="border-b border-piw-border bg-piw-subtle/70 text-[10px] font-semibold uppercase tracking-wide text-piw-inkMuted">
                                <th className="px-2 py-1.5">Response</th>
                                <th className="px-2 py-1.5">Goal / Bounds</th>
                                <th className="px-2 py-1.5 text-right">R²</th>
                                <th className="px-2 py-1.5 text-right">Ŷ* (95% CI)</th>
                                <th className="px-2 py-1.5 text-right">dᵢ</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-piw-border/60 font-mono tabular-nums text-[11px]">
                              {multiRsmResult.models.map((m, idx) => (
                                <tr key={m.response_id}>
                                  <td className="px-2 py-2 font-sans font-semibold text-piw-ink">
                                    <span
                                      className="mr-1.5 inline-block h-2 w-2 rounded-full"
                                      style={{ backgroundColor: SERIES_COLORS[idx % SERIES_COLORS.length] }}
                                    />
                                    {m.response_name}
                                  </td>
                                  <td className="px-2 py-2 text-piw-inkSecondary">
                                    {m.goal} [{m.lower}, {m.upper}]
                                  </td>
                                  <td className="px-2 py-2 text-right text-piw-ink">
                                    {(m.r_squared * 100).toFixed(1)}%
                                  </td>
                                  <td className="px-2 py-2 text-right text-piw-ink">
                                    <div className="font-semibold">
                                      {m.predicted_at_optimum.toFixed(2)} {m.units}
                                    </div>
                                    <div className="text-[10px] text-piw-inkMuted">
                                      [{m.ci_low_95.toFixed(1)}, {m.ci_high_95.toFixed(1)}]
                                    </div>
                                  </td>
                                  <td
                                    className={`px-2 py-2 text-right font-semibold ${
                                      m.individual_desirability > 0 ? 'text-piw-nominal' : 'text-piw-crit'
                                    }`}
                                  >
                                    {m.individual_desirability.toFixed(3)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </>
            )}

            {surfaceMode === 'single' && (
              <>
            {/* Optimization & Surface Axis Controls */}
            <div className="rounded-lg border border-piw-border bg-piw-surface p-4 shadow-card space-y-3">
              <div className="flex flex-wrap items-end gap-3">
                <label className="text-[11px] font-medium text-piw-inkSecondary">
                  Optimization Goal
                  <select
                    value={goal}
                    onChange={(e) => {
                      const nextGoal = e.target.value as OptimizationGoal;
                      setGoal(nextGoal);
                      if (populatedCount >= minRuns) {
                        void runAnalysis({ customGoal: nextGoal });
                      }
                    }}
                    className={`mt-1 block ${LIGHT_INPUT_CLASS}`}
                  >
                    <option value="maximize">Maximize Response</option>
                    <option value="minimize">Minimize Response</option>
                    <option value="target">Hit Target Value</option>
                  </select>
                </label>

                {goal === 'target' && (
                  <label className="text-[11px] font-medium text-piw-inkSecondary">
                    Target Value
                    <input
                      type="number"
                      step="any"
                      value={targetValue}
                      onChange={(e) => setTargetValue(Number(e.target.value))}
                      className={`mt-1 block w-28 ${LIGHT_INPUT_CLASS}`}
                    />
                  </label>
                )}

                <label className="text-[11px] font-medium text-piw-inkSecondary">
                  Surface X-Axis
                  <select
                    value={surfaceX}
                    onChange={(e) => {
                      const nextX = e.target.value;
                      const nextY = nextX === surfaceY ? factors.find((f) => f.id !== nextX)?.id ?? surfaceY : surfaceY;
                      setSurfaceX(nextX);
                      setSurfaceY(nextY);
                      if (populatedCount >= minRuns) {
                        void runAnalysis({ customX: nextX, customY: nextY });
                      }
                    }}
                    className={`mt-1 block ${LIGHT_INPUT_CLASS}`}
                  >
                    {factors.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.id}: {f.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="text-[11px] font-medium text-piw-inkSecondary">
                  Surface Y-Axis
                  <select
                    value={surfaceY}
                    onChange={(e) => {
                      const nextY = e.target.value;
                      const nextX = nextY === surfaceX ? factors.find((f) => f.id !== nextY)?.id ?? surfaceX : surfaceX;
                      setSurfaceX(nextX);
                      setSurfaceY(nextY);
                      if (populatedCount >= minRuns) {
                        void runAnalysis({ customX: nextX, customY: nextY });
                      }
                    }}
                    className={`mt-1 block ${LIGHT_INPUT_CLASS}`}
                  >
                    {factors.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.id}: {f.name}
                      </option>
                    ))}
                  </select>
                </label>

                <button
                  onClick={() => void runAnalysis()}
                  disabled={loading || populatedCount < minRuns}
                  className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-piw-accent px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-piw-accentHover disabled:opacity-50 whitespace-nowrap"
                >
                  <Play className="h-3.5 w-3.5" />
                  {loading ? 'Optimizing...' : 'Optimize Surface'}
                </button>
              </div>

              {/* Hold-value sliders for non-plotted factors */}
              {holdFactors.length > 0 && (
                <div className="flex flex-wrap items-center gap-5 border-t border-piw-border pt-3">
                  <span className="text-[11px] font-semibold text-piw-inkSecondary">Hold Values (Slice):</span>
                  {holdFactors.map((hf) => {
                    const codedVal = holdValues[hf.id] ?? rsmResult?.optimization.optimal_coded[hf.id] ?? 0;
                    const natVal = codedToNaturalVal(codedVal, hf);
                    return (
                      <label key={hf.id} className="flex items-center gap-2.5 text-xs text-piw-inkSecondary">
                        <span className="font-medium text-piw-ink">
                          {hf.id}: {hf.name.split('(')[0].trim()}
                        </span>
                        <input
                          type="range"
                          min={-sliderCodedBound}
                          max={sliderCodedBound}
                          step={0.05}
                          value={codedVal}
                          onChange={(e) => {
                            const nextHold = { ...holdValuesRef.current, [hf.id]: Number(e.target.value) };
                            holdValuesRef.current = nextHold;
                            setHoldValues(nextHold);
                          }}
                          onMouseUp={() => triggerHoldAnalysis(holdValuesRef.current)}
                          onTouchEnd={() => triggerHoldAnalysis(holdValuesRef.current)}
                          onKeyUp={() => triggerHoldAnalysis(holdValuesRef.current, 180)}
                          className="w-28 accent-piw-accent"
                        />
                        <span className="w-24 font-mono text-[11px] tabular-nums text-piw-ink">
                          {natVal.toFixed(1)} {hf.units}
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            {!rsmResult && (
              <div className="rounded-lg border border-piw-border bg-piw-surface p-8 text-center shadow-card">
                <Layers className="mx-auto mb-2.5 h-8 w-8 text-piw-inkMuted" />
                <h3 className="text-sm font-semibold text-piw-ink">No Response Surface Available Yet</h3>
                <p className="mx-auto mt-1 max-w-md text-xs text-piw-inkSecondary">
                  {populatedCount < minRuns
                    ? `Record at least ${minRuns} experimental responses in the Design Matrix (${populatedCount}/${runs.length} recorded) or simulate CSTR pilot runs to explore the 2D/3D response surface and Derringer–Suich optimum.`
                    : `${populatedCount}/${runs.length} responses are recorded. Click "Optimize Surface" above to compute the response surface and optimal operating setpoints.`}
                </p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  <button
                    onClick={() => setTab('design')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-piw-borderStrong bg-piw-surface px-3 py-1.5 text-xs font-medium text-piw-ink transition-colors hover:bg-piw-subtle"
                  >
                    <Table2 className="h-3.5 w-3.5" />
                    Go to Design Matrix
                  </button>
                  <button
                    onClick={() => void handleSimulatePilot()}
                    disabled={loading}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-piw-accent px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-piw-accentHover disabled:opacity-50"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Simulate CSTR Pilot Runs
                  </button>
                </div>
              </div>
            )}

            {rsmResult && (
              <>
                {/* Optimal Operating Point Card */}
                <div
                  className={`grid grid-cols-1 divide-y divide-piw-border rounded-lg border border-piw-border bg-piw-surface shadow-card ${
                    splitView ? '' : 'lg:grid-cols-12 lg:divide-x lg:divide-y-0'
                  }`}
                >
                  <div className={`p-4 ${splitView ? '' : 'lg:col-span-5'}`}>
                    <div className="text-[11px] font-semibold text-piw-inkSecondary">
                      Derringer–Suich Optimal Operating Point
                    </div>
                    <div className="mt-2 flex items-baseline gap-3">
                      <span className="font-mono text-3xl font-semibold tabular-nums text-piw-nominal">
                        {rsmResult.optimization.predicted_response.toFixed(2)}
                      </span>
                      <span className="text-xs font-medium text-piw-inkSecondary">{rsmResult.response_name}</span>
                    </div>
                    <div className="mt-1 font-mono text-[11px] tabular-nums text-piw-inkMuted">
                      95% CI: [{rsmResult.optimization.ci_low_95.toFixed(2)}, {rsmResult.optimization.ci_high_95.toFixed(2)}]
                    </div>

                    <div className="mt-3">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-medium text-piw-inkSecondary">Composite Desirability (D)</span>
                        <span className="font-mono font-semibold tabular-nums text-piw-accent">
                          {rsmResult.optimization.desirability.toFixed(3)}
                        </span>
                      </div>
                      <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-piw-subtle">
                        <div
                          className="h-full rounded-full bg-piw-accent transition-all"
                          style={{ width: `${Math.min(100, Math.max(0, rsmResult.optimization.desirability * 100))}%` }}
                        />
                      </div>
                    </div>
                  </div>

                  <div className={`p-4 ${splitView ? '' : 'lg:col-span-7'}`}>
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <div className="text-[11px] font-semibold text-piw-inkSecondary">
                        Recommended Process Setpoints
                      </div>
                      <button
                        type="button"
                        onClick={() => handleApplyOptimalSetpointsToPid()}
                        className="inline-flex items-center gap-1.5 rounded-md border border-piw-accentBorder bg-piw-accentSoft px-2.5 py-1 text-[11px] font-semibold text-piw-accent transition-colors hover:bg-piw-accent hover:text-white whitespace-nowrap"
                      >
                        <Sliders className="h-3.5 w-3.5" />
                        Apply Optimal Setpoints to P&amp;ID
                      </button>
                    </div>
                    {setpointNotice && (
                      <div className="mb-2.5 flex items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-medium text-piw-nominal">
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        <span>{setpointNotice}</span>
                      </div>
                    )}
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-left text-xs">
                        <thead>
                          <tr className="border-b border-piw-border text-[11px] font-semibold text-piw-inkMuted">
                            <th className="py-1.5 pr-3">Factor</th>
                            <th className="py-1.5 pr-3 text-right">Optimal Setting</th>
                            <th className="py-1.5 pr-3 text-right">Design Range</th>
                            <th className="py-1.5 text-right">Coded</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-piw-border/60 font-mono tabular-nums">
                          {factors.map((f) => {
                            const optNat = rsmResult.optimization.optimal_natural[f.id];
                            const optCod = rsmResult.optimization.optimal_coded[f.id];
                            return (
                              <tr key={f.id}>
                                <td className="py-1.5 pr-3 font-sans font-medium text-piw-ink">
                                  <span className="mr-1.5 font-mono font-semibold text-piw-accent">{f.id}</span>
                                  {f.name}
                                </td>
                                <td className="py-1.5 pr-3 text-right font-semibold text-piw-nominal">
                                  {optNat !== undefined ? `${optNat.toFixed(2)} ${f.units}` : '—'}
                                </td>
                                <td className="py-1.5 pr-3 text-right text-piw-inkMuted">
                                  [{f.low}, {f.high}] {f.units}
                                </td>
                                <td className="py-1.5 text-right text-piw-inkSecondary">
                                  {optCod !== undefined ? (optCod >= 0 ? `+${optCod.toFixed(2)}` : optCod.toFixed(2)) : '—'}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>

                {/* 2D Contour + 3D Surface Plots */}
                <div className={`grid grid-cols-1 gap-4 ${splitView ? '' : 'xl:grid-cols-2'}`}>
                  <div className="rounded-lg border border-piw-border bg-piw-surface p-4 shadow-card">
                    <div className="mb-2 flex items-center justify-between">
                      <h3 className="text-xs font-semibold text-piw-ink">
                        2D Response Contour ({xFactorSpec?.id} vs. {yFactorSpec?.id})
                      </h3>
                      <span className="font-mono text-[11px] text-piw-nominal">★ Optimal Point</span>
                    </div>
                    <PlotlyChart
                      height={360}
                      data={[
                        {
                          type: 'contour',
                          x: rsmResult.surface_x_natural,
                          y: rsmResult.surface_y_natural,
                          z: rsmResult.surface_z,
                          colorscale: SURFACE_COLORSCALE,
                          contours: {
                            coloring: 'heatmap',
                            showlabels: true,
                            labelfont: {
                              family: 'IBM Plex Mono, monospace',
                              size: 10,
                              color: '#0F172A',
                            },
                          },
                          line: { color: 'rgba(15, 23, 42, 0.35)', width: 1 },
                          colorbar: {
                            title: { text: rsmResult.response_name, side: 'right', font: { size: 10 } },
                            thickness: 12,
                            tickfont: { size: 10, family: 'IBM Plex Mono, monospace' },
                          },
                        },
                        {
                          type: 'scatter',
                          mode: 'markers',
                          name: 'Optimum',
                          x: [rsmResult.optimization.optimal_natural[rsmResult.surface_x_id]],
                          y: [rsmResult.optimization.optimal_natural[rsmResult.surface_y_id]],
                          marker: {
                            symbol: 'star',
                            size: 13,
                            color: '#15803D',
                            line: { color: '#FFFFFF', width: 1.5 },
                          },
                          hovertemplate: `Optimum<br>${xFactorSpec?.id}: %{x:.2f}<br>${yFactorSpec?.id}: %{y:.2f}<extra></extra>`,
                        },
                      ]}
                      layout={{
                        xaxis: {
                          title: { text: `${xFactorSpec?.name ?? rsmResult.surface_x_id} (${xFactorSpec?.units ?? ''})` },
                        },
                        yaxis: {
                          title: { text: `${yFactorSpec?.name ?? rsmResult.surface_y_id} (${yFactorSpec?.units ?? ''})` },
                        },
                        margin: { l: 58, r: 24, t: 16, b: 48 },
                        showlegend: false,
                      }}
                    />
                  </div>

                  <div className="rounded-lg border border-piw-border bg-piw-surface p-4 shadow-card">
                    <div className="mb-2 flex items-center justify-between">
                      <h3 className="text-xs font-semibold text-piw-ink">
                        3D Response Surface ({rsmResult.response_name})
                      </h3>
                      <span className="text-[11px] text-piw-inkMuted">Drag to orbit · Scroll to zoom</span>
                    </div>
                    <PlotlyChart
                      height={360}
                      data={[
                        {
                          type: 'surface',
                          x: rsmResult.surface_x_natural,
                          y: rsmResult.surface_y_natural,
                          z: rsmResult.surface_z,
                          colorscale: SURFACE_COLORSCALE,
                          showscale: false,
                          contours: {
                            z: {
                              show: true,
                              usecolormap: true,
                              highlightcolor: '#1D4ED8',
                              project: { z: true },
                            },
                          },
                        },
                        {
                          type: 'scatter3d',
                          mode: 'markers',
                          name: 'Optimum',
                          x: [rsmResult.optimization.optimal_natural[rsmResult.surface_x_id]],
                          y: [rsmResult.optimization.optimal_natural[rsmResult.surface_y_id]],
                          z: [rsmResult.optimization.predicted_response],
                          marker: {
                            size: 6,
                            color: '#15803D',
                            line: { color: '#FFFFFF', width: 2 },
                          },
                        },
                      ]}
                      layout={{
                        margin: { l: 0, r: 0, t: 4, b: 4 },
                        showlegend: false,
                        scene: {
                          bgcolor: '#FFFFFF',
                          aspectmode: 'manual',
                          aspectratio: { x: 1.05, y: 1.05, z: 0.78 },
                          xaxis: {
                            title: { text: xFactorSpec?.id ?? 'X', font: { size: 11, color: '#0F172A' } },
                            backgroundcolor: '#FAFBFD',
                            showbackground: true,
                            gridcolor: '#CBD5E1',
                            zerolinecolor: '#94A3B8',
                            tickfont: { size: 9, color: '#475569' },
                          },
                          yaxis: {
                            title: { text: yFactorSpec?.id ?? 'Y', font: { size: 11, color: '#0F172A' } },
                            backgroundcolor: '#FAFBFD',
                            showbackground: true,
                            gridcolor: '#CBD5E1',
                            zerolinecolor: '#94A3B8',
                            tickfont: { size: 9, color: '#475569' },
                          },
                          zaxis: {
                            title: { text: 'Y', font: { size: 11, color: '#0F172A' } },
                            backgroundcolor: '#F8FAFC',
                            showbackground: true,
                            gridcolor: '#CBD5E1',
                            zerolinecolor: '#94A3B8',
                            tickfont: { size: 9, color: '#475569' },
                          },
                          camera: {
                            eye: { x: 1.38, y: 1.32, z: 0.92 },
                          },
                        },
                      }}
                    />
                  </div>
                </div>

                {/* Prediction Profiler (1xK Sensitivity Slices) */}
                <div className="rounded-lg border border-piw-border bg-piw-surface p-4 shadow-card">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-xs font-semibold text-piw-ink">
                        Prediction Profiler (Single-Factor Sensitivity at Optimum)
                      </h3>
                      <p className="mt-0.5 text-[11px] text-piw-inkMuted">
                        Response trajectory across each factor’s operating range while all other factors are held at their optimal setpoints.
                      </p>
                    </div>
                    <span className="font-mono text-[11px] text-piw-nominal">
                      Dashed line = Optimal Setpoint
                    </span>
                  </div>

                  <div
                    className={`grid grid-cols-1 gap-3 ${
                      splitView
                        ? ''
                        : rsmResult.profiler_slices.length === 3
                          ? 'md:grid-cols-3'
                          : 'md:grid-cols-2'
                    }`}
                  >
                    {rsmResult.profiler_slices.map((slice, idx) => {
                      const allY = [
                        ...slice.y_pred,
                        rsmResult.optimization.predicted_response,
                      ].filter(Number.isFinite);
                      const minY = allY.length > 0 ? Math.min(...allY) : 0;
                      const maxY = allY.length > 0 ? Math.max(...allY) : 1;
                      const padY = Math.max((maxY - minY) * 0.15, 0.05);
                      const yLo = minY - padY;
                      const yHi = maxY + padY;
                      return (
                        <div
                          key={slice.factor_id}
                          className="rounded-md border border-piw-border bg-piw-canvas/40 p-2.5"
                        >
                          <div className="mb-1 flex items-center justify-between text-[11px]">
                            <span className="font-semibold text-piw-ink">
                              {slice.factor_id}: {slice.factor_name.split('(')[0].trim()}
                            </span>
                            <span className="font-mono tabular-nums text-piw-nominal">
                              x* = {slice.opt_natural.toFixed(1)} {slice.units}
                            </span>
                          </div>
                          <PlotlyChart
                            height={180}
                            data={[
                              {
                                type: 'scatter',
                                mode: 'lines',
                                x: slice.x_natural,
                                y: slice.y_pred,
                                line: { color: SERIES_COLORS[idx % SERIES_COLORS.length], width: 2.2 },
                                fill: 'tozeroy',
                                fillcolor: SERIES_FILLS[idx % SERIES_FILLS.length],
                                hovertemplate: `${slice.factor_id}: %{x:.2f} ${slice.units}<br>Ŷ: %{y:.2f}<extra></extra>`,
                              },
                              {
                                type: 'scatter',
                                mode: 'markers',
                                x: [slice.opt_natural],
                                y: [rsmResult.optimization.predicted_response],
                                marker: { color: '#15803D', size: 8, line: { color: '#FFFFFF', width: 1.5 } },
                              },
                            ]}
                            layout={{
                              xaxis: { title: { text: slice.units, font: { size: 10 } } },
                              yaxis: {
                                range: [yLo, yHi],
                              },
                              margin: { l: 44, r: 12, t: 10, b: 36 },
                              showlegend: false,
                              shapes: [
                                {
                                  type: 'line',
                                  x0: slice.opt_natural,
                                  x1: slice.opt_natural,
                                  y0: yLo,
                                  y1: yHi,
                                  line: { color: '#15803D', width: 1.3, dash: 'dash' },
                                },
                              ],
                            }}
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>

                <MonteCarloRsmPanel factors={factors} rsmResult={rsmResult} />
              </>
            )}
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
};
