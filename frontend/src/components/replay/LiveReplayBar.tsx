import React, { useEffect, useMemo } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Crosshair,
  Pause,
  Play,
  Radio,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
} from 'lucide-react';
import { api } from '../../api/client';
import { selectLiveOverlays, useWorkbenchStore } from '../../store/useWorkbenchStore';

export const LiveReplayBar: React.FC = () => {
  const monitorMode = useWorkbenchStore((s) => s.monitorMode);
  const setMonitorMode = useWorkbenchStore((s) => s.setMonitorMode);
  const liveDrawerOpen = useWorkbenchStore((s) => s.liveDrawerOpen);
  const setLiveDrawerOpen = useWorkbenchStore((s) => s.setLiveDrawerOpen);
  const liveStream = useWorkbenchStore((s) => s.liveStream);
  const liveConnected = useWorkbenchStore((s) => s.liveConnected);
  const liveLatestTick = useWorkbenchStore((s) => s.liveLatestTick);
  const liveAlarms = useWorkbenchStore((s) => s.liveAlarms);

  const replayRows = useWorkbenchStore((s) => s.replayRows);
  const replayIndex = useWorkbenchStore((s) => s.replayIndex);
  const setReplayIndex = useWorkbenchStore((s) => s.setReplayIndex);
  const isPlaying = useWorkbenchStore((s) => s.isPlaying);
  const setIsPlaying = useWorkbenchStore((s) => s.setIsPlaying);
  const playbackSpeed = useWorkbenchStore((s) => s.playbackSpeed);
  const setPlaybackSpeed = useWorkbenchStore((s) => s.setPlaybackSpeed);
  const replayBarOpen = useWorkbenchStore((s) => s.replayBarOpen);
  const setReplayBarOpen = useWorkbenchStore((s) => s.setReplayBarOpen);
  const syncedCursorEnabled = useWorkbenchStore((s) => s.syncedCursorEnabled);
  const setSyncedCursorEnabled = useWorkbenchStore((s) => s.setSyncedCursorEnabled);
  const supervisedResult = useWorkbenchStore((s) => s.supervisedResult);
  const pcaResult = useWorkbenchStore((s) => s.pcaResult);
  const setPcaContribution = useWorkbenchStore((s) => s.setPcaContribution);
  const overlays = useWorkbenchStore(selectLiveOverlays);

  useEffect(() => {
    if (monitorMode !== 'replay' || !isPlaying || replayRows.length === 0) return;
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
  }, [monitorMode, isPlaying, playbackSpeed, replayRows.length, setIsPlaying, setReplayIndex]);

  useEffect(() => {
    if (monitorMode !== 'replay' || !pcaResult || isPlaying) return;
    const controller = new AbortController();
    api
      .getPCAContributions(pcaResult.model_id, replayIndex, controller.signal)
      .then((c) => {
        if (!controller.signal.aborted) setPcaContribution(c);
      })
      .catch(() => {});
    return () => {
      controller.abort();
    };
  }, [monitorMode, pcaResult, replayIndex, isPlaying, setPcaContribution]);

  const activeAlarmCount = useMemo(() => {
    if (monitorMode === 'live') return liveAlarms.length;
    if (replayRows.length === 0) return 0;
    return Object.values(overlays).filter((o) => o.alarm !== 'normal' || o.isRootCause).length;
  }, [monitorMode, liveAlarms.length, replayRows.length, overlays]);

  const unackedCount = useMemo(
    () => liveAlarms.filter((a) => a.state === 'UNACK_ALARM' || a.state === 'RTN_UNACK').length,
    [liveAlarms]
  );

  const ModeToggle = (
    <div
      className="inline-flex items-center rounded-md bg-slate-100 p-0.5 text-[10.5px] shrink-0"
      role="group"
      aria-label="Monitoring mode"
    >
      <button
        type="button"
        onClick={() => setMonitorMode('replay')}
        className={`h-6 rounded px-2 font-medium transition-colors ${
          monitorMode === 'replay'
            ? 'bg-white font-semibold text-slate-900 shadow-xs'
            : 'text-slate-500 hover:text-slate-900'
        }`}
      >
        Replay
      </button>
      <button
        type="button"
        onClick={() => {
          setMonitorMode('live');
          if (!liveStream) setLiveDrawerOpen(true);
        }}
        className={`inline-flex h-6 items-center gap-1 rounded px-2 font-medium transition-colors ${
          monitorMode === 'live'
            ? 'bg-emerald-600 font-semibold text-white shadow-xs'
            : 'text-slate-600 hover:text-slate-900'
        }`}
      >
        <Radio className={`h-3 w-3 ${liveConnected ? 'animate-pulse' : ''}`} />
        <span>Live</span>
        {unackedCount > 0 && (
          <span className="rounded-full bg-red-500 px-1 text-[9px] font-bold text-white">
            {unackedCount}
          </span>
        )}
      </button>
    </div>
  );

  // Live Equipment Monitoring Status Bar
  if (monitorMode === 'live') {
    const liveFault = liveLatestTick?.fault ?? liveStream?.activeFault ?? 'Idle';
    const isLiveFaulted = liveFault !== 'Normal' && liveFault !== 'External_Live' && liveFault !== 'Idle';
    const pcaScore = liveLatestTick?.score?.pca;

    return (
      <div className="flex h-[42px] shrink-0 items-center justify-between gap-3 border-t border-slate-200/80 bg-white px-4 text-xs select-none">
        <div className="flex items-center gap-2.5 min-w-0">
          {ModeToggle}
          {liveStream ? (
            <>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-mono text-[10.5px] font-semibold ${
                  liveConnected ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    liveConnected ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'
                  }`}
                />
                {liveConnected ? 'STREAMING' : 'CONNECTING'}
              </span>
              <span className="truncate font-semibold text-slate-800">{liveStream.name}</span>
              <span className="font-mono tabular-nums text-[11px] text-slate-500 whitespace-nowrap">
                {liveStream.sampleCount.toLocaleString()} samples
              </span>
            </>
          ) : (
            <span className="text-[11px] text-slate-500">
              No live equipment stream active — open Live Console to start Distillation Column, CSTR, or HTTP Push.
            </span>
          )}
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {pcaScore && (
            <span
              className={`rounded-full px-2 py-0.5 font-mono text-[10.5px] font-semibold ${
                pcaScore.isAlarmed ? 'bg-red-50 text-red-700' : 'bg-blue-50 text-blue-700'
              }`}
            >
              T²={pcaScore.t2.toFixed(1)} · SPE={pcaScore.spe.toFixed(2)}
            </span>
          )}
          {liveStream && (
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold ${
                isLiveFaulted ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-emerald-700'
              }`}
            >
              <span>{isLiveFaulted ? '✖' : '●'}</span>
              <span>{liveFault.replace(/_/g, ' ')}</span>
            </span>
          )}
          {activeAlarmCount > 0 && (
            <span className="font-mono text-[11px] font-semibold text-amber-600">
              ▲ {activeAlarmCount} ({unackedCount} unack)
            </span>
          )}
          <button
            type="button"
            onClick={() => setLiveDrawerOpen(!liveDrawerOpen)}
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>{liveDrawerOpen ? 'Hide Console' : 'Live Console'}</span>
          </button>
        </div>
      </div>
    );
  }

  if (replayRows.length === 0) {
    return (
      <div className="flex h-9 shrink-0 items-center justify-between border-t border-slate-200/80 bg-white px-4 text-[11px] text-slate-500">
        <div className="flex items-center gap-3">
          {ModeToggle}
          <span>Timeline Replay — Load a dataset in Worksheet or switch to Live Monitor.</span>
        </div>
        <button
          type="button"
          onClick={() => {
            setMonitorMode('live');
            setLiveDrawerOpen(true);
          }}
          className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 hover:bg-emerald-100"
        >
          <Radio className="h-3 w-3" />
          Open Live Monitor
        </button>
      </div>
    );
  }

  const row = replayRows[replayIndex] ?? {};
  const timestampVal = row.timestamp_min ?? row.timestamp ?? replayIndex;
  const actualFault = typeof row.fault_label === 'string' ? row.fault_label : '—';
  const mlFault = supervisedResult?.predictions[replayIndex];
  const mlConf = supervisedResult?.prediction_confidence[replayIndex];
  const isTestSample = supervisedResult?.is_test?.[replayIndex];
  const isFaulted =
    (mlFault && mlFault !== 'Normal') || (!mlFault && actualFault !== 'Normal' && actualFault !== '—');

  const statusText = mlFault
    ? `ML: ${mlFault.replace(/_/g, ' ')} (${((mlConf ?? 0) * 100).toFixed(0)}%)`
    : actualFault.replace(/_/g, ' ');

  // Minimized ultra-slim 28px status strip
  if (!replayBarOpen) {
    return (
      <div className="flex h-7 shrink-0 items-center justify-between border-t border-slate-200/80 bg-white px-4 text-[11px] select-none">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setReplayBarOpen(true)}
            aria-expanded={false}
            aria-label="Expand timeline player"
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <ChevronUp className="h-3.5 w-3.5" />
            <span className="font-medium">Timeline</span>
          </button>
          <span className="font-mono tabular-nums text-slate-500">
            t = {String(timestampVal)} min · {replayIndex.toLocaleString()} / {(replayRows.length - 1).toLocaleString()}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setMonitorMode('live');
              setLiveDrawerOpen(true);
            }}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-semibold text-emerald-700 hover:bg-emerald-50"
          >
            <Radio className="h-3 w-3" />
            Live
          </button>
          <span className={`font-mono text-[11px] font-semibold ${isFaulted ? 'text-red-600' : 'text-emerald-600'}`}>
            {isFaulted ? '✖ ' : '● '}
            {statusText}
          </span>
        </div>
      </div>
    );
  }

  // Default sleek single-row 42px media player dock
  return (
    <div className="flex h-[42px] shrink-0 items-center gap-3 border-t border-slate-200/80 bg-white px-4 text-xs select-none">
      {ModeToggle}

      {/* Transport Controls */}
      <div className="flex items-center gap-1 shrink-0">
        <button
          type="button"
          onClick={() => setReplayIndex(Math.max(0, replayIndex - 10))}
          aria-label="Step back 10 rows"
          title="Back 10 steps"
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
        >
          <SkipBack className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => setIsPlaying(!isPlaying)}
          title="Play / Pause live replay (Space)"
          className="inline-flex h-7 items-center gap-1.5 rounded-md bg-piw-accent px-3 text-[11.5px] font-semibold text-white shadow-xs transition-colors hover:bg-piw-accentHover whitespace-nowrap"
        >
          {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          <span>{isPlaying ? 'Pause' : 'Play'}</span>
        </button>
        <button
          type="button"
          onClick={() => setReplayIndex(Math.min(replayRows.length - 1, replayIndex + 10))}
          aria-label="Step forward 10 rows"
          title="Forward 10 steps"
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
        >
          <SkipForward className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Time Readout */}
      <div className="font-mono tabular-nums text-[11px] text-slate-600 whitespace-nowrap shrink-0">
        <span className="font-semibold text-slate-900">t = {String(timestampVal)}m</span>
        <span className="mx-1.5 text-slate-300">·</span>
        <span className="text-slate-500">
          {replayIndex.toLocaleString()} / {(replayRows.length - 1).toLocaleString()}
        </span>
      </div>

      {/* Scrubber Slider */}
      <input
        type="range"
        aria-label="Replay timeline position"
        min={0}
        max={replayRows.length - 1}
        value={replayIndex}
        onChange={(e) => setReplayIndex(Number(e.target.value))}
        className="h-1.5 flex-1 cursor-pointer accent-piw-accent"
      />

      {/* Speed Selector */}
      <div
        className="inline-flex items-center rounded-md bg-slate-100 p-0.5 font-mono tabular-nums text-[10.5px] shrink-0"
        role="group"
        aria-label="Playback speed"
      >
        {[1, 2, 5, 10].map((spd) => (
          <button
            key={spd}
            type="button"
            onClick={() => setPlaybackSpeed(spd)}
            className={`h-6 rounded px-2 transition-colors ${
              playbackSpeed === spd
                ? 'bg-white font-semibold text-piw-accent shadow-xs'
                : 'text-slate-500 hover:text-slate-900'
            }`}
          >
            {spd}×
          </button>
        ))}
      </div>

      {/* Synced Time Cursor Toggle */}
      <button
        type="button"
        onClick={() => setSyncedCursorEnabled(!syncedCursorEnabled)}
        aria-pressed={syncedCursorEnabled}
        title="Sync vertical time cursor across P&ID Replay, FDD T²/SPE, Alarm Timeline, and SPC charts"
        className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition-colors whitespace-nowrap ${
          syncedCursorEnabled
            ? 'border-blue-200 bg-blue-50 text-blue-700'
            : 'border-slate-200 bg-white text-slate-500 hover:text-slate-800'
        }`}
      >
        <Crosshair className="h-3.5 w-3.5" />
        <span className="hidden xl:inline">Sync Cursor</span>
      </button>

      {/* Live Process Status */}
      <div className="flex items-center gap-2 font-mono tabular-nums text-[11px] whitespace-nowrap shrink-0">
        <span
          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold ${
            isFaulted
              ? 'bg-red-50 text-red-700'
              : 'bg-emerald-50 text-emerald-700'
          }`}
        >
          <span>{isFaulted ? '✖' : '●'}</span>
          <span>{statusText}</span>
        </span>
        {mlFault && isTestSample !== undefined && (
          <span
            className={`rounded px-1.5 py-0.5 text-[9.5px] font-semibold uppercase ${
              isTestSample ? 'bg-blue-50 text-piw-accent' : 'bg-slate-100 text-slate-500'
            }`}
            title={isTestSample ? 'Out-of-sample test row' : 'In-sample training row'}
          >
            {isTestSample ? 'TEST' : 'TRAIN'}
          </span>
        )}
        {activeAlarmCount > 0 && (
          <span className="font-semibold text-amber-600">
            ▲ {activeAlarmCount}
          </span>
        )}
      </div>

      {/* Collapse Button */}
      <button
        type="button"
        onClick={() => setReplayBarOpen(false)}
        aria-expanded={true}
        aria-label="Minimize timeline player"
        title="Minimize timeline bar"
        className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 shrink-0"
      >
        <ChevronDown className="h-3.5 w-3.5" />
      </button>
    </div>
  );
};
