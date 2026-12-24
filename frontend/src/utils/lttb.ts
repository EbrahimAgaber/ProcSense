/**
 * Largest-Triangle-Three-Buckets (LTTB) visual downsampling for large historian time-series (>3,000 rows).
 * Preserves sharp fault spikes and excursions visually while keeping browser Plotly rendering smooth;
 * all statistical limits and models are ALWAYS computed on 100% full-precision server data.
 */
export function lttbIndices(y: number[], threshold = 3000): number[] {
  const n = y.length;
  if (threshold >= n || threshold <= 2) {
    return Array.from({ length: n }, (_, i) => i);
  }

  const sampled: number[] = [0];
  const every = (n - 2) / (threshold - 2);
  let a = 0;

  for (let i = 0; i < threshold - 2; i++) {
    const avgRangeStart = Math.floor((i + 1) * every) + 1;
    const avgRangeEnd = Math.min(Math.floor((i + 2) * every) + 1, n);
    const avgRangeLength = Math.max(1, avgRangeEnd - avgRangeStart);

    let avgX = 0;
    let avgY = 0;
    for (let j = avgRangeStart; j < avgRangeEnd; j++) {
      avgX += j;
      avgY += Number.isFinite(y[j]) ? y[j] : 0;
    }
    avgX /= avgRangeLength;
    avgY /= avgRangeLength;

    const rangeOffs = Math.floor(i * every) + 1;
    const rangeTo = Math.min(Math.floor((i + 1) * every) + 1, n - 1);

    const pointAX = a;
    const pointAY = Number.isFinite(y[a]) ? y[a] : 0;

    let maxArea = -1;
    let maxAreaPoint = rangeOffs;

    for (let j = rangeOffs; j < rangeTo; j++) {
      const yj = Number.isFinite(y[j]) ? y[j] : 0;
      const area =
        Math.abs((pointAX - avgX) * (yj - pointAY) - (pointAX - j) * (avgY - pointAY)) * 0.5;
      if (area > maxArea) {
        maxArea = area;
        maxAreaPoint = j;
      }
    }

    sampled.push(maxAreaPoint);
    a = maxAreaPoint;
  }

  sampled.push(n - 1);
  return sampled;
}
