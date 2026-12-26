import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BellRing,
  CheckCircle2,
  Crosshair,
  Download,
  Play,
  Radio,
  ShieldAlert,
} from 'lucide-react';
import { api } from '../../api/client';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import type { AlarmRationalizationReport } from '../../types';
import { rowsToSafeCsv } from '../../utils/pidEngineeringAudit';
import { PlotlyChart } from '../common/PlotlyChart';

const GRADE_STYLES: Record<AlarmRationalizationReport['eemua_191_grade'], string> = {
  Predictable: 'border-emerald-300 bg-emerald-50 text-emerald-800',
  Robust: 'border-teal-300 bg-teal-50 text-teal-800',
  Stable: 'border-blue-300 bg-blue-50 text-blue-800',
  Reactive: 'border-amber-300 bg-amber-50 text-amber-800',
  Overloaded: 'border-red-300 bg-red-50 text-red-800',
};

export const AlarmRationalizationPanel: React.FC = () => {
  const dataset = useWorkbenchStore((s) => s.dataset);
  const tagRegistry = useWorkbenchStore((s) => s.tagRegistry);
  const liveStream = useWorkbenchStore((s) => s.liveStream);
  const replayIndex = useWorkbenchStore((s) => s.replayIndex);
  const setReplayIndex = useWorkbenchStore((s) => s.setReplayIndex);
  const setSplitView = useWorkbenchStore((s) => s.setSplitView);

  const [sourceMode, setSourceMode] = useState<'dataset' | 'live_stream'>('dataset');
  const [deadbandPct, setDeadbandPct] = useState(1.0);
  const [staleMinutes, setStaleMinutes] = useState(60);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<
    (AlarmRationalizationReport & {
      source?: 'dataset' | 'live_stream';
      auto_limits_derived?: boolean;
      evaluated_tags?: number;
    }) | null
  >(null);
  const autoRanDatasetRef = useRef<string | null>(null);

  const tagLimitsPayload = useMemo(
    () =>
      Object.values(tagRegistry)
        .filter(
          (spec) =>
            spec.mappedColumn &&
            (spec.lo !== undefined ||
              spec.hi !== undefined ||
              spec.lolo !== undefined ||
              spec.hihi !== undefined)
        )
        .map((spec) => ({
          tag_id: spec.tagId,
          column: spec.mappedColumn!,
          lo: spec.lo ?? null,
          hi: spec.hi ?? null,
          lolo: spec.lolo ?? null,
          hihi: spec.hihi ?? null,
        })),
    [tagRegistry]
  );

  const runAudit = useCallback(
    async (overrideSource?: 'dataset' | 'live_stream') => {
      const mode = overrideSource ?? sourceMode;
      setLoading(true);
      setError(null);
      try {
        if (mode === 'live_stream') {
          if (!liveStream) {
            setError('No active live stream running. Open Live Monitor or audit the loaded dataset.');
            setLoading(false);
            return;
          }
          const res = await api.runAlarmAudit({
            stream_id: liveStream.streamId,
            stale_minutes: staleMinutes,
          });
          setReport(res);
        } else {
          if (!dataset) {
            setError('Load a historian dataset first to run ISA-18.2 alarm rationalization.');
            setLoading(false);
            return;
          }
          const res = await api.runAlarmAudit({
            dataset_id: dataset.dataset_id,
            tag_limits: tagLimitsPayload,
            deadband_pct: deadbandPct,
            stale_minutes: staleMinutes,
          });
          setReport(res);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'ISA-18.2 alarm audit failed.');
      } finally {
        setLoading(false);
      }
    },
    [dataset, deadbandPct, liveStream, sourceMode, staleMinutes, tagLimitsPayload]
  );

  useEffect(() => {
    if (!dataset) return;
    if (autoRanDatasetRef.current === dataset.dataset_id) return;
    autoRanDatasetRef.current = dataset.dataset_id;
    void runAudit('dataset');
  }, [dataset, runAudit]);

  const handleExportParetoCsv = () => {
    if (!report) return;
    const csv = rowsToSafeCsv(
      [
        { key: 'tagId', label: 'Tag ID' },
        { key: 'count', label: 'Alarm Count' },
        { key: 'pct_of_total', label: 'Share (%)' },
        { key: 'cumulative_pct', label: 'Cumulative (%)' },
        { key: 'chattering', label: 'Chattering' },
      ],
      report.top_bad_actors
    );
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'procsense_isa182_bad_actors.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  // Match active replay cursor onto 10-min alarm timeline bucket
  const activeTimelineBucketLabel = useMemo(() => {
    const timeline = report?.alarm_rate_timeline;
    if (!timeline || timeline.length === 0) return null;
    let best = timeline[0];
    for (const b of timeline) {
      if (typeof b.row_index === 'number' && b.row_index <= replayIndex) {
        best = b;
      }
    }
    return best?.window_label ?? null;
  }, [report?.alarm_rate_timeline, replayIndex]);

  const timeline = report?.alarm_rate_timeline ?? [];
  const badActors = report?.top_bad_actors ?? [];
  const priority = report?.priority_distribution;
  const recentEvents = report?.recent_events ?? [];

  return (
    <div className="space-y-5">
      {/* Control Bar */}
      <div className="flex flex-wrap items-end justify-between gap-4 rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="mb-1 block text-[11px] font-medium text-piw-inkSecondary">
              Alarm Audit Source
            </label>
            <div className="inline-flex rounded-md border border-piw-borderStrong bg-piw-canvas p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setSourceMode('dataset')}
                className={`rounded px-2.5 py-1 font-medium transition ${
                  sourceMode === 'dataset'
                    ? 'bg-piw-accent text-white shadow-xs'
                    : 'text-piw-inkSecondary hover:text-piw-ink'
                }`}
              >
                Historian Dataset
              </button>
              <button
                type="button"
                disabled={!liveStream}
                onClick={() => setSourceMode('live_stream')}
                className={`inline-flex items-center gap-1 rounded px-2.5 py-1 font-medium transition disabled:opacity-40 ${
                  sourceMode === 'live_stream'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-piw-inkSecondary hover:text-piw-ink'
                }`}
              >
                <Radio className="h-3 w-3" />
                Live Stream
              </button>
            </div>
          </div>

          {sourceMode === 'dataset' && (
            <div>
              <label
                htmlFor="alarm-deadband"
                className="mb-1 block text-[11px] font-medium text-piw-inkSecondary"
              >
                Hysteresis Deadband (%)
              </label>
              <input
                id="alarm-deadband"
                type="number"
                step="0.5"
                min={0}
                max={15}
                value={deadbandPct}
                onChange={(e) => setDeadbandPct(Math.max(0, Math.min(15, Number(e.target.value) || 0)))}
                className="w-24 rounded-md border border-piw-borderStrong bg-piw-surface px-2.5 py-1.5 font-mono text-xs text-piw-ink"
              />
            </div>
          )}

          <div>
            <label
              htmlFor="alarm-stale-min"
              className="mb-1 block text-[11px] font-medium text-piw-inkSecondary"
            >
              Standing Threshold (min)
            </label>
            <input
              id="alarm-stale-min"
              type="number"
              min={5}
              max={1440}
              value={staleMinutes}
              onChange={(e) => setStaleMinutes(Math.max(5, Number(e.target.value) || 60))}
              className="w-24 rounded-md border border-piw-borderStrong bg-piw-surface px-2.5 py-1.5 font-mono text-xs text-piw-ink"
            />
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={() => void runAudit()}
            className="inline-flex items-center gap-1.5 rounded-md bg-piw-accent px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-piw-accentHover disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5" />
            {loading ? 'Auditing ISA-18.2...' : 'Run ISA-18.2 Alarm Audit'}
          </button>
        </div>

        <div className="flex items-center gap-2">
          {report && (
            <button
              type="button"
              onClick={handleExportParetoCsv}
              className="inline-flex items-center gap-1.5 rounded-md border border-piw-borderStrong bg-piw-surface px-3 py-1.5 text-xs font-medium text-piw-ink hover:bg-piw-subtle"
            >
              <Download className="h-3.5 w-3.5" />
              Export Pareto CSV
            </button>
          )}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-piw-critSoft px-4 py-2 text-xs font-medium text-piw-crit"
        >
          {error}
        </div>
      )}

      {report?.auto_limits_derived && (
        <div className="rounded-lg border border-blue-200 bg-blue-50/70 px-3.5 py-2 text-[11px] text-blue-900">
          No explicit P&amp;ID alarm limits matched the loaded dataset columns — ProcSense automatically
          derived ISA-18.2 statistical screening bounds (±2.5σ Warning / ±3.5σ Critical) across{' '}
          <strong>{report.evaluated_tags}</strong> tags.
        </div>
      )}

      {report && (
        <>
          {/* ISA-18.2 / EEMUA 191 KPI Strip */}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
            <div className="rounded-xl border border-piw-border bg-piw-surface p-3.5 shadow-xs">
              <div className="text-[10.5px] font-medium text-piw-inkMuted">EEMUA 191 Grade</div>
              <div className="mt-1.5">
                <span
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-xs font-bold uppercase ${GRADE_STYLES[report.eemua_191_grade]}`}
                >
                  {report.eemua_191_grade}
                </span>
              </div>
              <div className="mt-1 font-mono text-[10px] text-piw-inkMuted">
                {report.total_events.toLocaleString()} events · {report.observation_minutes}m
              </div>
            </div>

            <div className="rounded-xl border border-piw-border bg-piw-surface p-3.5 shadow-xs">
              <div className="text-[10.5px] font-medium text-piw-inkMuted">Avg Alarms / 10m</div>
              <div
                className={`mt-1 font-mono text-xl font-bold tabular-nums ${
                  report.alarms_per_10min <= 1.0
                    ? 'text-emerald-700'
                    : report.alarms_per_10min <= 2.0
                      ? 'text-amber-700'
                      : 'text-red-700'
                }`}
              >
                {report.alarms_per_10min.toFixed(2)}
              </div>
              <div className="font-mono text-[10px] text-piw-inkMuted">
                ISA target ≤ 1.0 · {Math.round(report.alarms_per_day_projected)}/day
              </div>
            </div>

            <div className="rounded-xl border border-piw-border bg-piw-surface p-3.5 shadow-xs">
              <div className="text-[10.5px] font-medium text-piw-inkMuted">Peak 10-Min Rate</div>
              <div
                className={`mt-1 font-mono text-xl font-bold tabular-nums ${
                  report.peak_10min_count > 10 ? 'text-red-700' : 'text-piw-ink'
                }`}
              >
                {report.peak_10min_count}
              </div>
              <div className="font-mono text-[10px] text-piw-inkMuted">
                Flood threshold &gt; 10
              </div>
            </div>

            <div className="rounded-xl border border-piw-border bg-piw-surface p-3.5 shadow-xs">
              <div className="text-[10.5px] font-medium text-piw-inkMuted">Flood Exposure</div>
              <div
                className={`mt-1 font-mono text-xl font-bold tabular-nums ${
                  report.pct_time_in_flood >= 1.0 ? 'text-red-700' : 'text-emerald-700'
                }`}
              >
                {report.pct_time_in_flood.toFixed(1)}%
              </div>
              <div className="font-mono text-[10px] text-piw-inkMuted">
                {report.flood_episodes} episode{report.flood_episodes === 1 ? '' : 's'} (target &lt;1%)
              </div>
            </div>

            <div className="rounded-xl border border-piw-border bg-piw-surface p-3.5 shadow-xs">
              <div className="text-[10.5px] font-medium text-piw-inkMuted">Chattering Tags</div>
              <div
                className={`mt-1 font-mono text-xl font-bold tabular-nums ${
                  report.chattering_tags.length > 0 ? 'text-amber-700' : 'text-emerald-700'
                }`}
              >
                {report.chattering_tags.length}
              </div>
              <div className="truncate font-mono text-[10px] text-piw-inkMuted">
                {report.chattering_tags.length > 0 ? report.chattering_tags.join(', ') : 'None ≥3/min'}
              </div>
            </div>

            <div className="rounded-xl border border-piw-border bg-piw-surface p-3.5 shadow-xs">
              <div className="text-[10.5px] font-medium text-piw-inkMuted">Standing Alarms</div>
              <div
                className={`mt-1 font-mono text-xl font-bold tabular-nums ${
                  report.standing_alarm_count > 0 ? 'text-amber-700' : 'text-emerald-700'
                }`}
              >
                {report.standing_alarm_count}
              </div>
              <div className="truncate font-mono text-[10px] text-piw-inkMuted">
                {report.standing_tags.length > 0 ? report.standing_tags.join(', ') : 'No stale tags'}
              </div>
            </div>
          </div>

          {/* Primary Charts: Bad-Actor Pareto + 10-Min Flood Timeline */}
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
            <div className="rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs">
              <div className="mb-2 flex items-baseline justify-between gap-2">
                <div>
                  <h3 className="text-[13px] font-semibold text-piw-ink">
                    Bad-Actor Alarm Pareto (ISA-18.2 Top Contributors)
                  </h3>
                  <p className="text-[11px] text-piw-inkMuted">
                    Red bars indicate chattering tags (≥3 transitions/min); orange line shows cumulative %
                  </p>
                </div>
                <span className="font-mono text-[11px] text-piw-inkMuted">
                  Top {badActors.length} tags
                </span>
              </div>
              {badActors.length === 0 ? (
                <div className="flex h-[265px] items-center justify-center rounded-lg border border-emerald-200 bg-emerald-50/50 text-xs font-medium text-emerald-800">
                  <CheckCircle2 className="mr-2 h-4 w-4" />
                  Zero alarm transitions triggered during the audited window.
                </div>
              ) : (
                <PlotlyChart
                  height={265}
                  data={[
                    {
                      x: badActors.map((b) => b.tagId),
                      y: badActors.map((b) => b.count),
                      type: 'bar',
                      name: 'Alarm Count',
                      marker: {
                        color: badActors.map((b) => (b.chattering ? '#DC2626' : '#2563EB')),
                      },
                    },
                    {
                      x: badActors.map((b) => b.tagId),
                      y: badActors.map((b) => b.cumulative_pct ?? b.pct_of_total),
                      type: 'scatter',
                      mode: 'lines+markers',
                      name: 'Cumulative %',
                      yaxis: 'y2',
                      line: { color: '#D97706', width: 2 },
                      marker: { size: 6, color: '#D97706' },
                    },
                  ]}
                  layout={{
                    xaxis: { title: 'Instrumented Tag' },
                    yaxis: { title: 'Alarm Activations' },
                    yaxis2: {
                      title: 'Cumulative %',
                      overlaying: 'y',
                      side: 'right',
                      range: [0, 105],
                      showgrid: false,
                    },
                    legend: { orientation: 'h', y: 1.14 },
                    margin: { r: 48 },
                  }}
                />
              )}
            </div>

            <div className="rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs">
              <div className="mb-2 flex items-baseline justify-between gap-2">
                <div>
                  <h3 className="text-[13px] font-semibold text-piw-ink">
                    10-Minute Rolling Alarm Rate &amp; Flood Timeline
                  </h3>
                  <p className="text-[11px] text-piw-inkMuted">
                    Click any time bucket to scrub the P&amp;ID replay cursor directly to that alarm flood
                  </p>
                </div>
                <span className="font-mono text-[11px] font-semibold text-red-700">
                  Flood Limit = 10 / 10m
                </span>
              </div>
              {timeline.length === 0 ? (
                <div className="flex h-[265px] items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-500">
                  No time-bucketed alarm activity to plot.
                </div>
              ) : (
                <PlotlyChart
                  height={265}
                  syncedCursorX={activeTimelineBucketLabel}
                  syncedCursorLabel={`Row #${replayIndex}`}
                  data={[
                    {
                      x: timeline.map((b) => b.window_label),
                      y: timeline.map((b) => b.count_10min),
                      type: 'bar',
                      name: 'Alarms / 10 min',
                      marker: {
                        color: timeline.map((b) => (b.is_flood ? '#DC2626' : '#0284C7')),
                      },
                    },
                  ]}
                  layout={{
                    xaxis: {
                      title: '10-Minute Window',
                      nticks: 10,
                      tickangle: 0,
                      automargin: true,
                    },
                    yaxis: {
                      title: 'Alarm Count',
                      rangemode: 'tozero',
                      range: [0, Math.max(12, (report.peak_10min_count ?? 10) + 2)],
                    },
                    margin: { l: 48, r: 16, t: 24, b: 48 },
                    showlegend: false,
                    shapes: [
                      {
                        type: 'line',
                        xref: 'paper',
                        x0: 0,
                        x1: 1,
                        y0: 10,
                        y1: 10,
                        line: { color: '#DC2626', width: 1.5, dash: 'dash' },
                      },
                    ],
                  }}
                  onPointClick={(idx) => {
                    const bucket = timeline[idx];
                    if (bucket && typeof bucket.row_index === 'number') {
                      setReplayIndex(bucket.row_index);
                    }
                  }}
                />
              )}
            </div>
          </div>

          {/* Priority Distribution & Actionable Rationalization Recommendations */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <div className="rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs lg:col-span-5">
              <div className="mb-3 flex items-center gap-2">
                <BellRing className="h-4 w-4 text-piw-accent" />
                <h3 className="text-[13px] font-semibold text-piw-ink">
                  Alarm Priority Mix vs. ISA-18.2 Benchmark
                </h3>
              </div>
              {priority ? (
                <div className="space-y-2.5">
                  <div>
                    <div className="mb-1 flex justify-between text-[11px]">
                      <span className="font-semibold text-red-700">
                        Critical (HiHi / LoLo) · Target ~5%
                      </span>
                      <span className="font-mono font-semibold tabular-nums">
                        {priority.critical} ({priority.critical_pct}%)
                      </span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full bg-red-600"
                        style={{ width: `${Math.min(100, priority.critical_pct)}%` }}
                      />
                    </div>
                  </div>

                  <div>
                    <div className="mb-1 flex justify-between text-[11px]">
                      <span className="font-semibold text-amber-700">
                        Warning (Hi / Lo) · Target ~15–80%
                      </span>
                      <span className="font-mono font-semibold tabular-nums">
                        {priority.warning} ({priority.warning_pct}%)
                      </span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full bg-amber-500"
                        style={{ width: `${Math.min(100, priority.warning_pct)}%` }}
                      />
                    </div>
                  </div>

                  <div>
                    <div className="mb-1 flex justify-between text-[11px]">
                      <span className="font-semibold text-violet-700">
                        Bad Quality / Frozen Sensor
                      </span>
                      <span className="font-mono font-semibold tabular-nums">
                        {priority.bad_quality} ({priority.bad_quality_pct}%)
                      </span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full bg-violet-600"
                        style={{ width: `${Math.min(100, priority.bad_quality_pct)}%` }}
                      />
                    </div>
                  </div>
                </div>
              ) : (
                <div className="text-xs text-slate-500">Priority breakdown unavailable.</div>
              )}
            </div>

            <div className="rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs lg:col-span-7">
              <div className="mb-2.5 flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 text-amber-600" />
                <h3 className="text-[13px] font-semibold text-piw-ink">
                  Actionable ISA-18.2 Rationalization Recommendations
                </h3>
              </div>
              <ul className="space-y-1.5 text-[11.5px] leading-relaxed text-piw-inkSecondary">
                {report.recommendations.map((rec, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                    <span>{rec}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {/* Clickable Alarm Event Journal */}
          {recentEvents.length > 0 && (
            <div className="rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs">
              <div className="mb-2 flex items-center justify-between">
                <div>
                  <h3 className="text-[13px] font-semibold text-piw-ink">
                    Alarm Activation Log (Latest {recentEvents.length} Events)
                  </h3>
                  <p className="text-[11px] text-piw-inkMuted">
                    Click any row to jump P&amp;ID Split-View &amp; Synced Time Cursor directly to the alarm activation
                  </p>
                </div>
              </div>
              <div className="max-h-56 overflow-auto">
                <table className="w-full text-left font-mono text-[11px]">
                  <thead className="sticky top-0 border-b border-piw-border bg-piw-surface text-[10px] uppercase text-piw-inkMuted">
                    <tr>
                      <th className="py-1.5 pr-3">Time / Row</th>
                      <th className="py-1.5 pr-3">Tag</th>
                      <th className="py-1.5 pr-3">Severity</th>
                      <th className="py-1.5 pr-3 text-right">Reading</th>
                      <th className="py-1.5 pr-3 text-right">Limit</th>
                      <th className="py-1.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-piw-border">
                    {recentEvents.slice(0, 60).map((ev, i) => (
                      <tr
                        key={`${ev.tagId}-${ev.timestamp}-${i}`}
                        onClick={() => {
                          if (typeof ev.row_index === 'number') {
                            setReplayIndex(ev.row_index);
                          }
                        }}
                        className="cursor-pointer hover:bg-piw-canvas"
                      >
                        <td className="py-1.5 pr-3 text-piw-inkMuted">
                          {ev.timestamp}
                          {typeof ev.row_index === 'number' ? ` (#${ev.row_index})` : ''}
                        </td>
                        <td className="py-1.5 pr-3 font-semibold text-piw-ink">{ev.tagId}</td>
                        <td className="py-1.5 pr-3">
                          <span
                            className={`rounded px-1.5 py-0.5 text-[9.5px] font-bold uppercase ${
                              ev.severity === 'hihi' || ev.severity === 'lolo'
                                ? 'bg-red-100 text-red-800'
                                : ev.severity === 'bad_quality'
                                  ? 'bg-violet-100 text-violet-800'
                                  : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {ev.severity}
                          </span>
                        </td>
                        <td className="py-1.5 pr-3 text-right tabular-nums">
                          {ev.value !== null && ev.value !== undefined ? ev.value.toFixed(3) : 'BAD'}
                        </td>
                        <td className="py-1.5 pr-3 text-right tabular-nums text-piw-inkMuted">
                          {ev.limit !== null && ev.limit !== undefined ? ev.limit.toFixed(3) : '—'}
                        </td>
                        <td className="py-1.5 text-right">
                          {typeof ev.row_index === 'number' && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setReplayIndex(ev.row_index!);
                                setSplitView(true);
                              }}
                              className="inline-flex items-center gap-1 rounded border border-piw-accentBorder bg-piw-accentSoft px-2 py-0.5 font-sans text-[10px] font-semibold text-piw-accent hover:bg-blue-100"
                            >
                              <Crosshair className="h-2.5 w-2.5" />
                              Inspect P&amp;ID
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};
