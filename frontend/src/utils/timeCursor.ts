/**
 * Pure synced time-cursor utilities shared across P&ID Replay, Live Trends,
 * FDD T²/SPE charts, and SPC Control Charts.
 */

export interface SyncedCursorOverlay {
  shape: Record<string, unknown>;
  annotation: Record<string, unknown>;
}

/**
 * Resolves the x-axis value matching `replayIndex` for a time-series chart.
 * Supports charts whose x-axis comes from an explicit `timestamps` array (e.g.
 * PCA/PLS/SPC results) or directly from the active `replayRows` array.
 */
export function resolveCursorXValue(params: {
  replayIndex: number;
  replayRows: readonly Record<string, unknown>[];
  chartTimestamps?: readonly (number | string)[];
  subgroupSize?: number;
}): number | string | null {
  const { replayIndex, replayRows, chartTimestamps, subgroupSize = 1 } = params;
  if (!Number.isFinite(replayIndex) || replayIndex < 0) return null;

  if (chartTimestamps && chartTimestamps.length > 0) {
    const idx =
      subgroupSize > 1
        ? Math.floor(replayIndex / subgroupSize)
        : replayIndex;
    const clamped = Math.max(0, Math.min(idx, chartTimestamps.length - 1));
    const val = chartTimestamps[clamped];
    return val !== undefined && val !== null ? val : null;
  }

  if (replayRows.length === 0) return null;
  const clamped = Math.max(0, Math.min(replayIndex, replayRows.length - 1));
  const row = replayRows[clamped];
  if (!row) return null;
  const ts = row.timestamp_min ?? row.timestamp ?? row.time ?? clamped;
  if (typeof ts === 'number' || typeof ts === 'string') return ts;
  return clamped;
}

/**
 * Builds a crisp, non-intrusive vertical Plotly hairline shape + subtle top
 * badge marking the synced replay cursor position on any Plotly time-series chart.
 */
export function buildSyncedCursorOverlay(
  xValue: number | string,
  label = 'Cursor'
): SyncedCursorOverlay {
  return {
    shape: {
      type: 'line',
      xref: 'x',
      yref: 'paper',
      x0: xValue,
      x1: xValue,
      y0: 0,
      y1: 1,
      line: {
        color: '#2563EB',
        width: 1.75,
        dash: 'dot',
      },
      layer: 'above',
    },
    annotation: {
      xref: 'x',
      yref: 'paper',
      x: xValue,
      y: 1.01,
      xanchor: 'center',
      yanchor: 'bottom',
      text: label,
      showarrow: false,
      font: {
        size: 9,
        color: '#FFFFFF',
        family: '"IBM Plex Mono", ui-monospace, monospace',
      },
      bgcolor: '#2563EB',
      borderpad: 2,
    },
  };
}
