import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BellOff,
  Camera,
  Check,
  CheckCheck,
  Copy,
  Download,
  Flame,
  Radio,
  Send,
  Square,
  X,
} from 'lucide-react';
import { api, type SavedModelMetadata } from '../../api/client';
import { SHEET_2_ID } from '../../data/defaultPlantFlowsheet';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import type { LiveAlarmRecord, LiveStreamKind, LiveTickEvent } from '../../types';

interface LiveMonitorDrawerProps {
  onNotify?: (kind: 'ok' | 'err', text: string) => void;
}

function buildTagAlarmLimitsFromRegistry() {
  const reg = useWorkbenchStore.getState().tagRegistry;
  return Object.values(reg)
    .filter((spec) => spec.lo !== undefined || spec.hi !== undefined || spec.lolo !== undefined || spec.hihi !== undefined)
    .map((spec) => ({
      column: spec.mappedColumn ?? spec.tagId,
      tag_id: spec.tagId,
      lo: spec.lo ?? null,
      hi: spec.hi ?? null,
      lolo: spec.lolo ?? null,
      hihi: spec.hihi ?? null,
    }));
}

function formatAlarmCsv(alarms: LiveAlarmRecord[]): string {
  const header = 'id,tagId,column,severity,state,value,limit,message,triggeredAt,acknowledgedAt,shelvedUntil';
  const formulaPrefixes = new Set(['=', '+', '-', '@', '\t', '\r']);
  const esc = (v: unknown) => {
    let s = v === null || v === undefined ? '' : String(v);
    if (s.length > 0 && formulaPrefixes.has(s[0])) {
      s = `'${s}`;
    }
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [
    header,
    ...alarms.map((a) =>
      [
        a.id,
        a.tagId,
        a.column,
        a.severity,
        a.state,
        a.value,
        a.limit,
        a.message,
        a.triggeredAt,
        a.acknowledgedAt,
        a.shelvedUntil,
      ]
        .map(esc)
        .join(',')
    ),
  ].join('\n');
}

const MiniSparkline: React.FC<{ values: number[]; color?: string }> = ({
  values,
  color = '#2563eb',
}) => {
  if (values.length < 2) {
    return <span className="text-[10px] text-slate-400">—</span>;
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(max - min, 1e-6);
  const w = 84;
  const h = 22;
  const pts = values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * w;
      const y = h - 2 - ((v - min) / span) * (h - 4);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return (
    <svg width={w} height={h} className="overflow-visible">
      <polyline fill="none" stroke={color} strokeWidth={1.6} points={pts} />
    </svg>
  );
};

export const LiveMonitorDrawer: React.FC<LiveMonitorDrawerProps> = ({ onNotify }) => {
  const liveDrawerOpen = useWorkbenchStore((s) => s.liveDrawerOpen);
  const setLiveDrawerOpen = useWorkbenchStore((s) => s.setLiveDrawerOpen);
  const setMonitorMode = useWorkbenchStore((s) => s.setMonitorMode);
  const liveStream = useWorkbenchStore((s) => s.liveStream);
  const setLiveStream = useWorkbenchStore((s) => s.setLiveStream);
  const liveConnected = useWorkbenchStore((s) => s.liveConnected);
  const setLiveConnected = useWorkbenchStore((s) => s.setLiveConnected);
  const liveBuffer = useWorkbenchStore((s) => s.liveBuffer);
  const setLiveBuffer = useWorkbenchStore((s) => s.setLiveBuffer);
  const liveLatestTick = useWorkbenchStore((s) => s.liveLatestTick);
  const pushLiveTick = useWorkbenchStore((s) => s.pushLiveTick);
  const liveAlarms = useWorkbenchStore((s) => s.liveAlarms);
  const setLiveAlarms = useWorkbenchStore((s) => s.setLiveAlarms);
  const clearLiveState = useWorkbenchStore((s) => s.clearLiveState);
  const setDataset = useWorkbenchStore((s) => s.setDataset);
  const setActiveModule = useWorkbenchStore((s) => s.setActiveModule);
  const loadTwoSheetPlantTemplate = useWorkbenchStore((s) => s.loadTwoSheetPlantTemplate);
  const setActiveSheet = useWorkbenchStore((s) => s.setActiveSheet);

  const [busy, setBusy] = useState(false);
  const [savedModels, setSavedModels] = useState<SavedModelMetadata[]>([]);
  const [apiBaseUrl, setApiBaseUrl] = useState<string>('/api');
  const [copiedCurl, setCopiedCurl] = useState(false);

  // Load saved PCA/PLS models when drawer opens
  useEffect(() => {
    if (!liveDrawerOpen) return;
    api
      .listSavedModels()
      .then((res) => setSavedModels(res.models ?? []))
      .catch(() => {});
  }, [liveDrawerOpen]);

  // Maintain live SSE subscription whenever a liveStream is active (even if drawer is collapsed)
  useEffect(() => {
    if (!liveStream?.streamId) {
      setLiveConnected(false);
      return;
    }
    let closed = false;
    let es: EventSource | null = null;

    api
      .getLiveEventsUrl(liveStream.streamId)
      .then(({ url, apiBase }) => {
        if (closed) return;
        setApiBaseUrl(apiBase);
        es = new EventSource(url);
        es.onopen = () => {
          if (!closed) setLiveConnected(true);
        };
        es.addEventListener('init', (ev) => {
          if (closed) return;
          try {
            const payload = JSON.parse((ev as MessageEvent).data) as {
              recentRows?: Record<string, unknown>[];
            };
            if (Array.isArray(payload.recentRows) && payload.recentRows.length > 0) {
              setLiveBuffer(payload.recentRows);
            }
            setLiveConnected(true);
          } catch {
            // ignore malformed init payload
          }
        });
        es.addEventListener('tick', (ev) => {
          if (closed) return;
          try {
            const tick = JSON.parse((ev as MessageEvent).data) as LiveTickEvent;
            pushLiveTick(tick);
          } catch {
            // ignore malformed tick
          }
        });
        es.onerror = () => {
          if (!closed) setLiveConnected(false);
        };
      })
      .catch(() => {
        if (!closed) setLiveConnected(false);
      });

    return () => {
      closed = true;
      es?.close();
      setLiveConnected(false);
    };
  }, [liveStream?.streamId, pushLiveTick, setLiveBuffer, setLiveConnected]);

  const startStream = useCallback(
    async (kind: LiveStreamKind) => {
      setBusy(true);
      try {
        // Stop existing stream if any
        const existing = useWorkbenchStore.getState().liveStream;
        if (existing) {
          await api.stopLiveStream(existing.streamId).catch(() => {});
        }

        // For Binary Distillation Column, ensure the 2-sheet plant template is loaded and focus Sheet 2 (T-201)
        if (kind === 'simulator_column') {
          const sheets = useWorkbenchStore.getState().sheets;
          const colSheet = sheets.find((s) => s.id === SHEET_2_ID);
          if (!colSheet) {
            loadTwoSheetPlantTemplate();
          }
          setActiveSheet(SHEET_2_ID);
        } else if (kind === 'simulator_cstr') {
          const sheets = useWorkbenchStore.getState().sheets;
          if (sheets.length > 0) setActiveSheet(sheets[0].id);
        }

        const alarmLimits = buildTagAlarmLimitsFromRegistry();
        const res = await api.createLiveStream({
          kind,
          interval_ms: 1000,
          max_buffer: 2000,
          alarm_limits: alarmLimits,
        });
        setLiveBuffer([]);
        setLiveAlarms([]);
        setLiveStream(res.stream);
        setMonitorMode('live');
        onNotify?.('ok', `Started ${res.stream.name} (live streaming at 1 Hz).`);
      } catch (err) {
        onNotify?.('err', err instanceof Error ? err.message : 'Failed to start live stream.');
      } finally {
        setBusy(false);
      }
    },
    [
      loadTwoSheetPlantTemplate,
      onNotify,
      setActiveSheet,
      setLiveAlarms,
      setLiveBuffer,
      setLiveStream,
      setMonitorMode,
    ]
  );

  const handleStopStream = async () => {
    if (!liveStream) return;
    setBusy(true);
    try {
      await api.stopLiveStream(liveStream.streamId);
      clearLiveState();
      onNotify?.('ok', 'Live monitoring stream stopped.');
    } catch (err) {
      onNotify?.('err', err instanceof Error ? err.message : 'Failed to stop stream.');
    } finally {
      setBusy(false);
    }
  };

  const handleInjectFault = async (fault: string) => {
    if (!liveStream) return;
    try {
      const res = await api.injectLiveFault(liveStream.streamId, fault);
      setLiveStream(res.stream);
      onNotify?.('ok', `Active equipment state set to: ${fault.replace(/_/g, ' ')}`);
    } catch (err) {
      onNotify?.('err', err instanceof Error ? err.message : 'Fault injection failed.');
    }
  };

  const handleBindModel = async (kind: 'pca' | 'pls', modelId: string) => {
    if (!liveStream) return;
    try {
      const patch =
        kind === 'pca'
          ? { pca_model_id: modelId || null }
          : { pls_model_id: modelId || null };
      const res = await api.bindLiveModels(liveStream.streamId, patch);
      setLiveStream(res.stream);
      onNotify?.('ok', modelId ? `Bound saved ${kind.toUpperCase()} model for live online scoring.` : `Cleared live ${kind.toUpperCase()} model.`);
    } catch (err) {
      onNotify?.('err', err instanceof Error ? err.message : 'Failed to bind model.');
    }
  };

  const handleAck = async (tagId?: string) => {
    if (!liveStream) return;
    try {
      const res = await api.ackLiveAlarm(liveStream.streamId, tagId);
      setLiveAlarms(res.active_alarms);
    } catch (err) {
      onNotify?.('err', err instanceof Error ? err.message : 'Failed to acknowledge alarm.');
    }
  };

  const handleShelve = async (tagId: string, minutes = 15) => {
    if (!liveStream) return;
    try {
      const res = await api.shelveLiveAlarm(liveStream.streamId, tagId, minutes);
      setLiveAlarms(res.active_alarms);
    } catch (err) {
      onNotify?.('err', err instanceof Error ? err.message : 'Failed to shelve alarm.');
    }
  };

  const handleSnapshot = async () => {
    if (!liveStream) return;
    setBusy(true);
    try {
      const res = await api.snapshotLiveStream(liveStream.streamId);
      setDataset(res.dataset_info, res.rows);
      setActiveModule('worksheet');
      onNotify?.(
        'ok',
        `Captured ${res.dataset_info.rows} live samples into Worksheet (${res.dataset_info.filename}).`
      );
    } catch (err) {
      onNotify?.('err', err instanceof Error ? err.message : 'Snapshot failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSendTestPulse = async () => {
    if (!liveStream) return;
    try {
      await api.ingestLiveSamples(liveStream.streamId, {
        tags: {
          'TT-101': +(350.0 + (Math.random() - 0.5) * 3.0).toFixed(2),
          'PT-201': +(22.4 + (Math.random() - 0.5) * 2.0).toFixed(2),
          'TT-201': +(68.5 + (Math.random() - 0.5) * 1.2).toFixed(2),
          'AT-201': +(98.3 + (Math.random() - 0.5) * 0.4).toFixed(2),
        },
      });
    } catch (err) {
      onNotify?.('err', err instanceof Error ? err.message : 'Test push failed.');
    }
  };

  const handleExportAlarms = () => {
    if (liveAlarms.length === 0) return;
    const csv = formatAlarmCsv(liveAlarms);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `procsense_alarms_${liveStream?.streamId ?? 'live'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const pcaModels = useMemo(() => savedModels.filter((m) => m.modelType === 'pca'), [savedModels]);
  const plsModels = useMemo(() => savedModels.filter((m) => m.modelType === 'pls'), [savedModels]);

  // Key tags to display in live sparkline strip
  const sparklineTags = useMemo(() => {
    if (!liveLatestTick) return [];
    const preferred =
      liveStream?.kind === 'simulator_column'
        ? ['PT-201', 'TT-201', 'TT-202', 'TT-203', 'AT-201', 'FT-202']
        : liveStream?.kind === 'simulator_cstr'
          ? ['TT-101', 'TT-102', 'LT-101', 'FT-101', 'AT-101', 'TC-101.OP']
          : Object.keys(liveLatestTick.tags).filter((k) => k !== 'timestamp' && k !== 'fault_label').slice(0, 6);

    return preferred
      .filter((k) => k in liveLatestTick.tags)
      .map((tag) => {
        const vals = liveBuffer
          .slice(-45)
          .map((r) => Number(r[tag]))
          .filter((n) => Number.isFinite(n));
        const latest = vals.length > 0 ? vals[vals.length - 1] : null;
        return { tag, vals, latest };
      });
  }, [liveBuffer, liveLatestTick, liveStream?.kind]);

  const curlSnippet = useMemo(() => {
    if (!liveStream) return '';
    const origin =
      typeof window !== 'undefined' && apiBaseUrl.startsWith('/')
        ? `${window.location.origin}${apiBaseUrl}`
        : apiBaseUrl;
    return `curl -X POST "${origin}/live/streams/${liveStream.streamId}/ingest" \\\n  -H "Content-Type: application/json" \\\n  -H "X-Stream-Key: ${liveStream.streamKey}" \\\n  -d '{"tags":{"TT-201":78.6,"PT-201":0.24,"AT-201":96.4}}'`;
  }, [apiBaseUrl, liveStream]);

  if (!liveDrawerOpen) return null;

  return (
    <div className="shrink-0 border-t border-slate-300 bg-slate-50/95 px-4 py-2.5 text-xs shadow-inner">
      {/* Drawer Header */}
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Radio className={`h-4 w-4 ${liveConnected ? 'text-emerald-600 animate-pulse' : 'text-slate-400'}`} />
          <span className="font-semibold text-slate-800">
            Live Equipment Monitoring &amp; Online FDD Console
          </span>
          {liveStream && (
            <span className="rounded-full bg-emerald-100 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-emerald-800">
              {liveStream.name} · {liveStream.sampleCount} pts
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {liveStream && (
            <>
              <button
                type="button"
                disabled={busy || liveStream.sampleCount === 0}
                onClick={handleSnapshot}
                className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-50"
                title="Capture live rolling buffer as a Worksheet dataset for offline PCA/PLS/SPC analysis"
              >
                <Camera className="h-3.5 w-3.5" />
                Snapshot → Worksheet
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleStopStream}
                className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-red-50 px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
              >
                <Square className="h-3 w-3 fill-current" />
                Stop Stream
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => setLiveDrawerOpen(false)}
            aria-label="Close live monitor drawer"
            className="rounded p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {!liveStream ? (
        /* Quick-Start Launchers */
        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-3">
          <button
            type="button"
            disabled={busy}
            onClick={() => startStream('simulator_column')}
            className="flex flex-col items-start rounded-lg border border-slate-200 bg-white p-3 text-left transition hover:border-blue-400 hover:shadow-xs disabled:opacity-50"
          >
            <div className="flex items-center gap-1.5 text-[12px] font-semibold text-slate-900">
              <Activity className="h-4 w-4 text-blue-600" />
              Live Distillation Column (T-201)
            </div>
            <p className="mt-1 text-[11px] text-slate-500">
              12 coupled column tags (tray temps, ΔP, reflux, purity) with live flooding, fouling &amp; pump trip injection.
            </p>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => startStream('simulator_cstr')}
            className="flex flex-col items-start rounded-lg border border-slate-200 bg-white p-3 text-left transition hover:border-emerald-400 hover:shadow-xs disabled:opacity-50"
          >
            <div className="flex items-center gap-1.5 text-[12px] font-semibold text-slate-900">
              <Flame className="h-4 w-4 text-emerald-600" />
              Live Exothermic CSTR (CSTR-101)
            </div>
            <p className="mt-1 text-[11px] text-slate-500">
              9 reactor tags (core/jacket T, level, flows, conversion) with live cooling failure &amp; runaway simulation.
            </p>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => startStream('http_push')}
            className="flex flex-col items-start rounded-lg border border-slate-200 bg-white p-3 text-left transition hover:border-violet-400 hover:shadow-xs disabled:opacity-50"
          >
            <div className="flex items-center gap-1.5 text-[12px] font-semibold text-slate-900">
              <Send className="h-4 w-4 text-violet-600" />
              External HTTP/JSON Push Receiver
            </div>
            <p className="mt-1 text-[11px] text-slate-500">
              Connect PLC, SCADA, Node-RED, or OPC-UA / MQTT edge bridges via authenticated REST push + live SSE.
            </p>
          </button>
        </div>
      ) : (
        /* Active Live Operations Console */
        <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-12">
          {/* Column 1: Live Telemetry & Fault Injector / Push Snippet */}
          <div className="flex flex-col gap-2 rounded-lg border border-slate-200 bg-white p-2.5 lg:col-span-5">
            {liveStream.availableFaults.length > 0 ? (
              <div>
                <div className="mb-1 text-[10.5px] font-semibold uppercase tracking-wide text-slate-500">
                  Live Equipment Fault Injector
                </div>
                <div className="flex flex-wrap gap-1">
                  {liveStream.availableFaults.map((f) => {
                    const active = liveStream.activeFault === f;
                    const isNormal = f === 'Normal';
                    return (
                      <button
                        key={f}
                        type="button"
                        onClick={() => handleInjectFault(f)}
                        className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                          active
                            ? isNormal
                              ? 'bg-emerald-600 text-white'
                              : 'bg-red-600 text-white'
                            : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        {f.replace(/_/g, ' ')}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <span className="text-[10.5px] font-semibold uppercase tracking-wide text-slate-500">
                    HTTP/JSON Telemetry Push Endpoint
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={handleSendTestPulse}
                      className="rounded border border-violet-200 bg-violet-50 px-2 py-0.5 text-[10.5px] font-semibold text-violet-700 hover:bg-violet-100"
                    >
                      Send Test Pulse
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(curlSnippet);
                        setCopiedCurl(true);
                        setTimeout(() => setCopiedCurl(false), 1500);
                      }}
                      className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-0.5 text-[10.5px] text-slate-600 hover:bg-slate-100"
                    >
                      {copiedCurl ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                      {copiedCurl ? 'Copied' : 'Copy cURL'}
                    </button>
                  </div>
                </div>
                <pre className="max-h-20 overflow-auto rounded bg-slate-900 p-2 font-mono text-[10px] text-emerald-300">
                  {curlSnippet}
                </pre>
              </div>
            )}

            {/* Live Tag Sparklines */}
            {sparklineTags.length > 0 && (
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                {sparklineTags.map(({ tag, vals, latest }) => (
                  <div
                    key={tag}
                    className="flex flex-col rounded border border-slate-100 bg-slate-50/70 px-2 py-1"
                  >
                    <div className="flex items-center justify-between text-[10.5px]">
                      <span className="font-mono font-semibold text-slate-700">{tag}</span>
                      <span className="font-mono tabular-nums text-slate-900">
                        {latest !== null ? latest.toFixed(2) : '—'}
                      </span>
                    </div>
                    <MiniSparkline values={vals} />
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Column 2: Online Saved PCA / PLS Model Scoring */}
          <div className="flex flex-col gap-2 rounded-lg border border-slate-200 bg-white p-2.5 lg:col-span-3">
            <div className="text-[10.5px] font-semibold uppercase tracking-wide text-slate-500">
              Online Multivariate Scoring
            </div>
            <div className="grid grid-cols-1 gap-1.5">
              <label className="flex flex-col gap-0.5 text-[10.5px] text-slate-600">
                <span>Saved PCA / DPCA Model</span>
                <select
                  value={liveStream.pcaModelId ?? ''}
                  onChange={(e) => handleBindModel('pca', e.target.value)}
                  className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-800"
                >
                  <option value="">None (Univariate Alarms Only)</option>
                  {pcaModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.nComponents} PCs)
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-0.5 text-[10.5px] text-slate-600">
                <span>Saved PLS Soft-Sensor Model</span>
                <select
                  value={liveStream.plsModelId ?? ''}
                  onChange={(e) => handleBindModel('pls', e.target.value)}
                  className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-800"
                >
                  <option value="">None</option>
                  {plsModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} → {m.targetCol}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {/* Live Score Readout */}
            <div className="mt-auto grid grid-cols-2 gap-1.5 font-mono text-[10.5px]">
              <div
                className={`rounded border px-2 py-1 ${
                  liveLatestTick?.score?.pca?.isAlarmed
                    ? 'border-red-300 bg-red-50 text-red-800'
                    : 'border-slate-200 bg-slate-50 text-slate-700'
                }`}
              >
                <div className="text-[9.5px] uppercase text-slate-500">PCA T² / SPE</div>
                {liveLatestTick?.score?.pca ? (
                  <div>
                    {liveLatestTick.score.pca.t2.toFixed(1)}/{liveLatestTick.score.pca.t2Limit.toFixed(1)} ·{' '}
                    {liveLatestTick.score.pca.spe.toFixed(2)}
                    {liveLatestTick.score.pca.topSensor && (
                      <div className="truncate text-[9.5px] font-semibold">
                        Top: {liveLatestTick.score.pca.topSensor}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="text-slate-400">Not bound</div>
                )}
              </div>

              <div
                className={`rounded border px-2 py-1 ${
                  liveLatestTick?.score?.pls?.extrapolating
                    ? 'border-amber-300 bg-amber-50 text-amber-900'
                    : 'border-slate-200 bg-slate-50 text-slate-700'
                }`}
              >
                <div className="text-[9.5px] uppercase text-slate-500">PLS Soft-Sensor</div>
                {liveLatestTick?.score?.pls ? (
                  <div>
                    ŷ = {liveLatestTick.score.pls.predicted.toFixed(3)}
                    {liveLatestTick.score.pls.extrapolating && (
                      <div className="text-[9.5px] font-semibold text-amber-700">Extrapolating</div>
                    )}
                  </div>
                ) : (
                  <div className="text-slate-400">Not bound</div>
                )}
              </div>
            </div>
          </div>

          {/* Column 3: ISA-18.2 Active Alarm Console */}
          <div className="flex flex-col gap-1.5 rounded-lg border border-slate-200 bg-white p-2.5 lg:col-span-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wide text-slate-500">
                <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                ISA-18.2 Active Alarms ({liveAlarms.length})
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={liveAlarms.length === 0}
                  onClick={() => handleAck()}
                  className="inline-flex items-center gap-1 rounded border border-slate-200 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                >
                  <CheckCheck className="h-3 w-3" />
                  Ack All
                </button>
                <button
                  type="button"
                  disabled={liveAlarms.length === 0}
                  onClick={handleExportAlarms}
                  className="inline-flex items-center gap-1 rounded border border-slate-200 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                  title="Export active alarms CSV"
                >
                  <Download className="h-3 w-3" />
                  CSV
                </button>
              </div>
            </div>

            {liveAlarms.length === 0 ? (
              <div className="flex flex-1 items-center justify-center rounded bg-emerald-50/60 py-4 text-[11px] font-medium text-emerald-700">
                All monitored tags within ISA-18.2 normal limits
              </div>
            ) : (
              <div className="max-h-36 overflow-auto rounded border border-slate-100">
                <table className="w-full border-collapse text-left text-[10.5px]">
                  <thead className="sticky top-0 bg-slate-100 text-[9.5px] uppercase text-slate-500">
                    <tr>
                      <th className="px-1.5 py-1">Tag</th>
                      <th className="px-1.5 py-1">State</th>
                      <th className="px-1.5 py-1">Val</th>
                      <th className="px-1.5 py-1 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {liveAlarms.map((a) => {
                      const isUnack = a.state === 'UNACK_ALARM' || a.state === 'RTN_UNACK';
                      const isCrit = a.severity === 'hihi' || a.severity === 'lolo' || a.severity === 'frozen';
                      const shelved = Boolean(a.shelvedUntil && new Date(a.shelvedUntil).getTime() > Date.now());
                      return (
                        <tr
                          key={a.tagId}
                          className={
                            shelved
                              ? 'bg-slate-50 text-slate-400'
                              : isUnack
                                ? isCrit
                                  ? 'bg-red-50/90 text-red-900'
                                  : 'bg-amber-50/90 text-amber-900'
                                : 'bg-white text-slate-700'
                          }
                        >
                          <td className="px-1.5 py-1 font-mono font-semibold">
                            {a.tagId}
                            <span className="ml-1 rounded bg-black/10 px-1 text-[9px] uppercase">
                              {a.severity}
                            </span>
                          </td>
                          <td className="px-1.5 py-1 font-mono text-[9.5px]">
                            {shelved ? 'SHELVED' : a.state}
                          </td>
                          <td className="px-1.5 py-1 font-mono tabular-nums">
                            {a.value !== null ? a.value.toFixed(2) : 'BAD'}
                          </td>
                          <td className="px-1.5 py-1 text-right whitespace-nowrap">
                            {isUnack && (
                              <button
                                type="button"
                                onClick={() => handleAck(a.tagId)}
                                className="mr-1 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[9.5px] font-semibold text-slate-800 hover:bg-slate-100"
                              >
                                Ack
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleShelve(a.tagId, shelved ? 0 : 15)}
                              title={shelved ? 'Unshelve alarm' : 'Shelve alarm for 15 minutes'}
                              className="inline-flex items-center gap-0.5 rounded border border-slate-300 bg-white px-1 py-0.5 text-[9.5px] text-slate-600 hover:bg-slate-100"
                            >
                              <BellOff className="h-2.5 w-2.5" />
                              {shelved ? 'Unsh' : '15m'}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
