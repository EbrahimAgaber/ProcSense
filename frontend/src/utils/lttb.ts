/**
 * Largest-Triangle-Three-Buckets (LTTB) visual downsampling for large historian time-series (>3,000 rows).
 * Preserves sharp fault spikes and excursions visually while keeping browser Plotly rendering smooth;
 * all statistical limits and models are ALWAYS computed on 100% full-precision server data.
 */
export function lttbIndices(y: number[], threshold = 3000): number[] {
  const n = y.length;
  const validIndices: number[] = [];
  for (let i = 0; i < n; i++) {
    if (Number.isFinite(y[i])) validIndices.push(i);
  }
  const m = validIndices.length;
  if (m === 0) return [];
  if (threshold >= m || threshold <= 2) {
    return validIndices;
  }

  const sampled: number[] = [validIndices[0]];
  const every = (m - 2) / (threshold - 2);
  let aPos = 0;

  for (let i = 0; i < threshold - 2; i++) {
    const avgRangeStart = Math.floor((i + 1) * every) + 1;
    const avgRangeEnd = Math.min(Math.floor((i + 2) * every) + 1, m);
    const avgRangeLength = Math.max(1, avgRangeEnd - avgRangeStart);

    let avgX = 0;
    let avgY = 0;
    for (let k = avgRangeStart; k < avgRangeEnd; k++) {
      const idx = validIndices[k];
      avgX += idx;
      avgY += y[idx];
    }
    avgX /= avgRangeLength;
    avgY /= avgRangeLength;

    const rangeOffs = Math.floor(i * every) + 1;
    const rangeTo = Math.min(Math.floor((i + 1) * every) + 1, m - 1);

    const pointAX = validIndices[aPos];
    const pointAY = y[pointAX];

    let maxArea = -1;
    let maxAreaPos = rangeOffs;

    for (let k = rangeOffs; k < rangeTo; k++) {
      const idx = validIndices[k];
      const area =
        Math.abs((pointAX - avgX) * (y[idx] - pointAY) - (pointAX - idx) * (avgY - pointAY)) * 0.5;
      if (area > maxArea) {
        maxArea = area;
        maxAreaPos = k;
      }
    }

    sampled.push(validIndices[maxAreaPos]);
    aPos = maxAreaPos;
  }

  sampled.push(validIndices[m - 1]);
  return sampled;
}
