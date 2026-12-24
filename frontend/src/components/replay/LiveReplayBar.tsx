import React, { useEffect, useMemo } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Pause,
  Play,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import { api } from '../../api/client';
import { computeLiveOverlays, useWorkbenchStore } from '../../store/useWorkbenchStore';

export const LiveReplayBar: React.FC = () => {
  const replayRows = useWorkbenchStore((s) => s.replayRows);
  const replayIndex = useWorkbenchStore((s) => s.replayIndex);
  const setReplayIndex = useWorkbenchStore((s) => s.setReplayIndex);
  const isPlaying = useWorkbenchStore((s) => s.isPlaying);
  const setIsPlaying = useWorkbenchStore((s) => s.setIsPlaying);
  const playbackSpeed = useWorkbenchStore((s) => s.playbackSpeed);
  const setPlaybackSpeed = useWorkbenchStore((s) => s.setPlaybackSpeed);
  const replayBarOpen = useWorkbenchStore((s) => s.replayBarOpen);
  const setReplayBarOpen = useWorkbenchStore((s) => s.setReplayBarOpen);
  const supervisedResult = useWorkbenchStore((s) => s.supervisedResult);
  const pcaResult = useWorkbenchStore((s) => s.pcaResult);
  const setPcaContribution = useWorkbenchStore((s) => s.setPcaContribution);
  const tagRegistry = useWorkbenchStore((s) => s.tagRegistry);
  const edges = useWorkbenchStore((s) => s.edges);
  const faultNodeMap = useWorkbenchStore((s) => s.faultNodeMap);
  const pcaContribution = useWorkbenchStore((s) => s.pcaContribution);

  // Playback timer
  useEffect(() => {
    if (!isPlaying || replayRows.length === 0) return;
    const intervalMs = Math.max(60, Math.round(500 / playbackSpeed));
    const timer = window.setInterval(() => {
      const curr = useWorkbenchStore.getState().replayIndex;
      const maxIdx = useWorkbenchStore.getState().replayRows.length - 1;
      if (curr >= maxIdx) {
        setIsPlaying(false);
      } else {
        setReplayIndex(curr + 1);
      }
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [isPlaying, playbackSpeed, replayRows.length, setIsPlaying, setReplayIndex]);

  // Keep PCA contribution synced when scrubbing if PCA is fitted
  useEffect(() => {
    if (!pcaResult || isPlaying) return;
    let cancelled = false;
    api
      .getPCAContributions(pcaResult.model_id, replayIndex)
      .then((c) => {
        if (!cancelled) setPcaContribution(c);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [pcaResult, replayIndex, isPlaying, setPcaContribution]);

  const activeAlarmCount = useMemo(() => {
    if (replayRows.length === 0) return 0;
    const overlays = computeLiveOverlays({
      replayRows,
      replayIndex,
      tagRegistry,
      edges,
      faultNodeMap,
      pcaContribution,
      supervisedResult,
    } as Parameters<typeof computeLiveOverlays>[0]);
    return Object.values(overlays).filter((o) => o.alarm !== 'normal' || o.isRootCause).length;
  }, [replayRows, replayIndex, tagRegistry, edges, faultNodeMap, pcaContribution, supervisedResult]);

  if (replayRows.length === 0) {
    return (
      <div className="flex items-center justify-between border-t border-dcs-border bg-dcs-surface px-4 py-1.5 text-[11px] text-slate-500">
        <span>Live P&amp;ID Replay: Load a dataset in the Worksheet or FDD Lab to animate tags &amp; fault alerts.</span>
      </div>
    );
  }

  const row = replayRows[replayIndex] ?? {};
  const timestampVal = row.timestamp_min ?? row.timestamp ?? replayIndex;
  const actualFault = typeof row.fault_label === 'string' ? row.fault_label : '—';
  const mlFault = supervisedResult?.predictions[replayIndex];
  const mlConf = supervisedResult?.prediction_confidence[replayIndex];
  const isFaulted =
    (mlFault && mlFault !== 'Normal') || (!mlFault && actualFault !== 'Normal' && actualFault !== '—');

  return (
    <div className="border-t border-dcs-border bg-dcs-surface text-xs">
      <div className="flex items-center justify-between px-4 py-1.5">
        <div className="flex items-center gap-2">
          <button
            onClick={() => setReplayBarOpen(!replayBarOpen)}
            className="rounded p-0.5 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
            title="Collapse/Expand Live Replay"
          >
            {replayBarOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
          </button>
          <span className="font-semibold text-slate-200">Live P&amp;ID Replay</span>
          <span className="rounded bg-dcs-panel px-2 py-0.5 font-mono text-[10px] text-sky-300">
            t = {String(timestampVal)} min (Row {replayIndex}/{replayRows.length - 1})
          </span>
        </div>

        <div className="flex items-center gap-2">
          <span
            className={`rounded px-2 py-0.5 font-mono text-[10px] font-bold ${
              isFaulted ? 'bg-red-600/90 text-white' : 'bg-emerald-500/20 text-emerald-300'
            }`}
          >
            {mlFault
              ? `ML: ${mlFault} (${((mlConf ?? 0) * 100).toFixed(0)}%)`
              : `State: ${actualFault}`}
          </span>
          {activeAlarmCount > 0 && (
            <span className="rounded bg-amber-500/20 px-2 py-0.5 font-mono text-[10px] font-bold text-amber-300">
              {activeAlarmCount} Active Alerts
            </span>
          )}
        </div>
      </div>

      {replayBarOpen && (
        <div className="flex items-center gap-3 border-t border-dcs-border/60 bg-dcs-bg/60 px-4 py-2">
          <div className="flex items-center gap-1">
            <button
              onClick={() => setReplayIndex(Math.max(0, replayIndex - 10))}
              className="rounded border border-dcs-border bg-dcs-panel p-1 text-slate-200 hover:border-sky-400"
              title="Back 10 steps"
            >
              <SkipBack className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={() => setIsPlaying(!isPlaying)}
              className="flex items-center gap-1 rounded bg-sky-600 px-2.5 py-1 font-semibold text-white hover:bg-sky-500"
            >
              {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              {isPlaying ? 'Pause' : 'Play'}
            </button>
            <button
              onClick={() => setReplayIndex(Math.min(replayRows.length - 1, replayIndex + 10))}
              className="rounded border border-dcs-border bg-dcs-panel p-1 text-slate-200 hover:border-sky-400"
              title="Forward 10 steps"
            >
              <SkipForward className="h-3.5 w-3.5" />
            </button>
          </div>

          <input
            type="range"
            min={0}
            max={replayRows.length - 1}
            value={replayIndex}
            onChange={(e) => setReplayIndex(Number(e.target.value))}
            className="flex-1 accent-sky-400"
          />

          <div className="flex items-center gap-1 font-mono text-[10px]">
            {[1, 2, 5, 10].map((spd) => (
              <button
                key={spd}
                onClick={() => setPlaybackSpeed(spd)}
                className={`rounded px-1.5 py-0.5 ${
                  playbackSpeed === spd
                    ? 'bg-sky-500/25 text-sky-300 ring-1 ring-sky-400/60'
                    : 'bg-dcs-panel text-slate-400 hover:text-slate-200'
                }`}
              >
                {spd}×
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
