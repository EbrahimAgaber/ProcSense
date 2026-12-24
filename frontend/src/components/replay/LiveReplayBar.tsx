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
  const dataset = useWorkbenchStore((s) => s.dataset);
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

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const state = useWorkbenchStore.getState();
      if (state.replayRows.length === 0) return;

      if (e.code === 'Space' || e.key === ' ') {
        e.preventDefault();
        if (!state.isPlaying && state.replayIndex >= state.replayRows.length - 1) {
          state.setReplayIndex(0);
        }
        state.setIsPlaying(!state.isPlaying);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        state.setReplayIndex(Math.max(0, state.replayIndex - 1));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        state.setReplayIndex(Math.min(state.replayRows.length - 1, state.replayIndex + 1));
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  useEffect(() => {
    if (!pcaResult || isPlaying) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      api
        .getPCAContributions(pcaResult.model_id, replayIndex)
        .then((c) => {
          if (!cancelled) setPcaContribution(c);
        })
        .catch(() => {});
    }, 150);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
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
      <div className="flex items-center justify-between border-t border-piw-border bg-piw-surface px-5 py-2 text-xs text-piw-inkMuted">
        <span>Live P&amp;ID Replay — Load a dataset in Worksheet or FDD Lab to scrub process states.</span>
      </div>
    );
  }

  const row = replayRows[replayIndex] ?? {};
  const timestampVal = row.timestamp_min ?? row.timestamp ?? replayIndex;
  const actualFault = typeof row.fault_label === 'string' ? row.fault_label : '—';
  const mlFault = supervisedResult?.predictions[replayIndex];
  const mlConf = supervisedResult?.prediction_confidence[replayIndex];
  const isNormalLabel = (lbl: string | undefined) => !lbl || lbl === 'Normal' || lbl === '0' || lbl === '—';
  const isFaulted = mlFault ? !isNormalLabel(mlFault) : !isNormalLabel(actualFault);
  const isTruncated = Boolean(dataset && dataset.rows > replayRows.length);

  const handleTogglePlay = () => {
    if (!isPlaying && replayIndex >= replayRows.length - 1) {
      setReplayIndex(0);
    }
    setIsPlaying(!isPlaying);
  };

  return (
    <div className="border-t border-piw-border bg-piw-surface text-xs">
      <div className="flex items-center justify-between gap-4 px-5 py-2">
        <div className="flex items-center gap-3 min-w-0">
          <button
            onClick={() => setReplayBarOpen(!replayBarOpen)}
            aria-expanded={replayBarOpen}
            aria-label={replayBarOpen ? 'Collapse Live Replay controls' : 'Expand Live Replay controls'}
            className="rounded-md p-1 text-piw-inkMuted transition-colors hover:bg-piw-subtle hover:text-piw-ink"
          >
            {replayBarOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
          </button>
          <span className="font-semibold text-piw-ink whitespace-nowrap">Live Replay</span>
          <span className="text-piw-borderStrong" aria-hidden="true">/</span>
          <span className="font-mono tabular-nums text-[11px] text-piw-inkSecondary whitespace-nowrap">
            t = {String(timestampVal)} min · Row {replayIndex.toLocaleString()} / {(replayRows.length - 1).toLocaleString()}
          </span>
          {isTruncated && dataset && (
            <span
              className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 font-mono tabular-nums text-[10px] font-medium text-amber-900 whitespace-nowrap"
              title="Live replay buffers up to the first 5,000 rows; backend models still run on the full dataset"
            >
              First {replayRows.length.toLocaleString()} of {dataset.rows.toLocaleString()} rows
            </span>
          )}
        </div>

        <div className="flex items-center gap-3 font-mono tabular-nums text-[11px] whitespace-nowrap shrink-0">
          <span
            className={`font-semibold ${
              isFaulted ? 'text-piw-crit' : 'text-piw-nominal'
            }`}
          >
            {isFaulted ? '✖ ' : '● '}
            {mlFault
              ? `ML: ${mlFault.replace(/_/g, ' ')} (${((mlConf ?? 0) * 100).toFixed(0)}%)`
              : actualFault.replace(/_/g, ' ')}
          </span>
          {activeAlarmCount > 0 && (
            <>
              <span className="text-piw-borderStrong" aria-hidden="true">·</span>
              <span className="font-semibold text-piw-warn">
                ▲ {activeAlarmCount} {activeAlarmCount === 1 ? 'Alert' : 'Alerts'}
              </span>
            </>
          )}
        </div>
      </div>

      {replayBarOpen && (
        <div className="flex items-center gap-3.5 border-t border-piw-border bg-piw-canvas px-5 py-2">
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setReplayIndex(Math.max(0, replayIndex - 10))}
              aria-label="Step back 10 rows"
              className="rounded-md border border-piw-borderStrong bg-piw-surface p-1.5 text-piw-inkSecondary transition-colors hover:bg-piw-subtle hover:text-piw-ink"
              title="Back 10 steps"
            >
              <SkipBack className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={handleTogglePlay}
              className="inline-flex items-center gap-1.5 rounded-md bg-piw-accent px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-piw-accentHover whitespace-nowrap shrink-0"
            >
              {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              {isPlaying ? 'Pause' : 'Play'}
            </button>
            <button
              onClick={() => setReplayIndex(Math.min(replayRows.length - 1, replayIndex + 10))}
              aria-label="Step forward 10 rows"
              className="rounded-md border border-piw-borderStrong bg-piw-surface p-1.5 text-piw-inkSecondary transition-colors hover:bg-piw-subtle hover:text-piw-ink"
              title="Forward 10 steps"
            >
              <SkipForward className="h-3.5 w-3.5" />
            </button>
          </div>

          <input
            type="range"
            aria-label="Replay timeline position"
            min={0}
            max={replayRows.length - 1}
            value={replayIndex}
            onChange={(e) => setReplayIndex(Number(e.target.value))}
            className="flex-1 cursor-pointer accent-piw-accent"
          />

          <div
            className="flex items-center gap-0.5 rounded-md border border-piw-border bg-piw-surface p-0.5 font-mono tabular-nums text-[11px]"
            role="group"
            aria-label="Playback speed"
          >
            {[1, 2, 5, 10].map((spd) => (
              <button
                key={spd}
                onClick={() => setPlaybackSpeed(spd)}
                className={`rounded px-2 py-0.5 transition-colors ${
                  playbackSpeed === spd
                    ? 'bg-piw-accentSoft font-semibold text-piw-accent'
                    : 'text-piw-inkMuted hover:text-piw-ink'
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
