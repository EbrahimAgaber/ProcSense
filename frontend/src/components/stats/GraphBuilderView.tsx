import React, { useMemo, useState } from 'react';
import { BarChart3, Brush, X } from 'lucide-react';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import { tCritical95 } from '../../utils/studentT';
import { PlotlyChart } from '../common/PlotlyChart';

type ChartKind = 'box' | 'violin' | 'scatter' | 'histogram' | 'error_bar';
type SmootherKind = 'none' | 'linear' | 'loess';
type ErrorBarKind = 'sd' | 'ci95';

function computeLoessCurve(xs: number[], ys: number[], bandwidth = 0.45, gridPoints = 40): { x: number[]; y: number[] } | null {
  const n = xs.length;
  if (n < 5) return null;
  const pairs = xs.map((x, i) => ({ x, y: ys[i] })).sort((a, b) => a.x - b.x);
  const xMin = pairs[0].x;
  const xMax = pairs[n - 1].x;
  if (xMax - xMin <= 1e-12) return null;

  const k = Math.max(3, Math.min(n, Math.round(n * bandwidth)));
  const outX: number[] = [];
  const outY: number[] = [];

  for (let g = 0; g < gridPoints; g++) {
    const x0 = xMin + (g / (gridPoints - 1)) * (xMax - xMin);
    const dists = pairs.map((p) => ({ ...p, d: Math.abs(p.x - x0) })).sort((a, b) => a.d - b.d);
    const maxD = Math.max(dists[k - 1].d, 1e-12);
    let sw = 0;
    let swx = 0;
    let swy = 0;
    let swxx = 0;
    let swxy = 0;
    for (let i = 0; i < k; i++) {
      const u = dists[i].d / maxD;
      const w = u < 1 ? (1 - u * u * u) ** 3 : 0;
      sw += w;
      swx += w * dists[i].x;
      swy += w * dists[i].y;
      swxx += w * dists[i].x * dists[i].x;
      swxy += w * dists[i].x * dists[i].y;
    }
    if (sw <= 1e-12) continue;
    const mx = swx / sw;
    const my = swy / sw;
    const denom = swxx - sw * mx * mx;
    const slope = denom > 1e-12 ? (swxy - sw * mx * my) / denom : 0;
    const yHat = my + slope * (x0 - mx);
    outX.push(x0);
    outY.push(yHat);
  }
  return outX.length >= 2 ? { x: outX, y: outY } : null;
}

export const GraphBuilderView: React.FC = () => {
  const dataset = useWorkbenchStore((s) => s.dataset);
  const replayRows = useWorkbenchStore((s) => s.replayRows);
  const brushedRowIndices = useWorkbenchStore((s) => s.brushedRowIndices);
  const setBrushedRowIndices = useWorkbenchStore((s) => s.setBrushedRowIndices);
  const clearBrushedRows = useWorkbenchStore((s) => s.clearBrushedRows);

  const allCols = useMemo(() => dataset?.columns ?? [], [dataset]);
  const numericCols = useMemo(() => allCols.filter((c) => c.is_numeric).map((c) => c.name), [allCols]);
  const catCols = useMemo(() => allCols.filter((c) => !c.is_numeric).map((c) => c.name), [allCols]);

  const [chartKind, setChartKind] = useState<ChartKind>('scatter');
  const [yCol, setYCol] = useState<string>(numericCols[1] || numericCols[0] || '');
  const [xCol, setXCol] = useState<string>(numericCols[2] || numericCols[0] || '');
  const [groupCol, setGroupCol] = useState<string>(catCols[0] || '');
  const [smoother, setSmoother] = useState<SmootherKind>('linear');
  const [errorBarKind, setErrorBarKind] = useState<ErrorBarKind>('ci95');

  const effY = yCol && numericCols.includes(yCol) ? yCol : numericCols[0] || '';
  const effX = xCol && numericCols.includes(xCol) ? xCol : numericCols[1] || numericCols[0] || '';
  const allColNames = useMemo(() => allCols.map((c) => c.name), [allCols]);
  const effGroup = groupCol && allColNames.includes(groupCol) ? groupCol : '';
  const brushedSet = useMemo(() => new Set(brushedRowIndices), [brushedRowIndices]);

  const plotData = useMemo(() => {
    if (!effY || replayRows.length === 0) return [];
    const grouped = new Map<string, { x: number[]; y: number[]; rowIdx: number[] }>();
    for (let idx = 0; idx < replayRows.length; idx++) {
      const r = replayRows[idx];
      const yv = Number(r[effY]);
      if (!Number.isFinite(yv)) continue;
      const xv = chartKind === 'scatter' ? Number(r[effX]) : 0;
      if (chartKind === 'scatter' && !Number.isFinite(xv)) continue;
      const gKey = effGroup ? String(r[effGroup] ?? 'Missing') : effY;
      if (!grouped.has(gKey)) grouped.set(gKey, { x: [], y: [], rowIdx: [] });
      const bucket = grouped.get(gKey)!;
      bucket.x.push(xv);
      bucket.y.push(yv);
      bucket.rowIdx.push(idx);
    }

    const traces: Array<Record<string, unknown>> = [];
    const entries = Array.from(grouped.entries()).slice(0, 12);

    if (chartKind === 'box') {
      for (const [name, b] of entries) {
        traces.push({
          type: 'box',
          name,
          y: b.y,
          boxmean: 'sd',
          boxpoints: 'outliers',
        });
      }
    } else if (chartKind === 'violin') {
      for (const [name, b] of entries) {
        traces.push({
          type: 'violin',
          name,
          y: b.y,
          box: { visible: true },
          meanline: { visible: true },
        });
      }
    } else if (chartKind === 'error_bar') {
      const names: string[] = [];
      const means: number[] = [];
      const errors: number[] = [];
      for (const [name, b] of entries) {
        if (b.y.length === 0) continue;
        const mean = b.y.reduce((s, v) => s + v, 0) / b.y.length;
        const sd =
          b.y.length > 1
            ? Math.sqrt(b.y.reduce((s, v) => s + (v - mean) ** 2, 0) / (b.y.length - 1))
            : 0;
        const tCrit = b.y.length > 1 ? tCritical95(b.y.length - 1) : 0;
        const err = errorBarKind === 'ci95' ? (tCrit * sd) / Math.sqrt(b.y.length) : sd;
        names.push(name);
        means.push(mean);
        errors.push(err);
      }
      traces.push({
        type: 'scatter',
        mode: 'markers+lines',
        name: errorBarKind === 'ci95' ? 'Mean ± 95% CI' : 'Mean ± 1 SD',
        x: names,
        y: means,
        error_y: {
          type: 'data',
          array: errors,
          visible: true,
          thickness: 1.8,
          width: 6,
        },
        marker: { size: 9, color: '#2563EB' },
        line: { width: 1.8, color: '#2563EB' },
      });
    } else if (chartKind === 'histogram') {
      for (const [name, b] of entries) {
        traces.push({
          type: 'histogram',
          name,
          x: b.y,
          opacity: 0.65,
          histnorm: 'probability density',
        });
      }
    } else {
      for (const [name, b] of entries) {
        const selectedPoints =
          brushedSet.size > 0
            ? b.rowIdx
                .map((ri, localI) => (brushedSet.has(ri) ? localI : -1))
                .filter((v) => v >= 0)
            : undefined;
        traces.push({
          type: b.x.length > 4000 ? 'scattergl' : 'scatter',
          mode: 'markers',
          name,
          x: b.x,
          y: b.y,
          customdata: b.rowIdx,
          selectedpoints: selectedPoints,
          selected: { marker: { opacity: 1, size: 7 } },
          unselected: { marker: { opacity: 0.22 } },
          marker: { size: 5.5, opacity: 0.78 },
        });
        if (smoother === 'linear' && b.x.length >= 3) {
          const mx = b.x.reduce((s, v) => s + v, 0) / b.x.length;
          const my = b.y.reduce((s, v) => s + v, 0) / b.y.length;
          let num = 0;
          let den = 0;
          for (let i = 0; i < b.x.length; i++) {
            num += (b.x[i] - mx) * (b.y[i] - my);
            den += (b.x[i] - mx) ** 2;
          }
          if (den > 1e-12) {
            const slope = num / den;
            const intercept = my - slope * mx;
            const xMin = Math.min(...b.x);
            const xMax = Math.max(...b.x);
            traces.push({
              type: 'scatter',
              mode: 'lines',
              name: `${name} OLS Fit`,
              x: [xMin, xMax],
              y: [intercept + slope * xMin, intercept + slope * xMax],
              line: { width: 2, dash: 'dash' },
              showlegend: entries.length <= 4,
            });
          }
        } else if (smoother === 'loess' && b.x.length >= 5) {
          const curve = computeLoessCurve(b.x, b.y);
          if (curve) {
            traces.push({
              type: 'scatter',
              mode: 'lines',
              name: `${name} LOESS`,
              x: curve.x,
              y: curve.y,
              line: { width: 2.4 },
              showlegend: entries.length <= 4,
            });
          }
        }
      }
    }
    return traces;
  }, [replayRows, chartKind, effY, effX, groupCol, smoother, errorBarKind, brushedSet]);

  const handleSelection = (
    points: Array<{ pointIndex: number; curveNumber: number; customdata?: unknown }>
  ) => {
    const indices = points
      .map((p) => (typeof p.customdata === 'number' ? p.customdata : -1))
      .filter((i) => i >= 0);
    setBrushedRowIndices(Array.from(new Set(indices)).sort((a, b) => a - b));
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-piw-border bg-piw-surface p-3.5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BarChart3 className="h-4 w-4 text-piw-accent" />
            <div>
              <h3 className="text-[13px] font-bold text-piw-ink">
                Exploratory Graph Builder (JMP-Style Visual Analytics)
              </h3>
              <p className="text-[11px] text-piw-inkMuted">
                Boxplots, Violins, Mean ± 95% CI Error Bars, Grouped Scatter + LOESS/OLS Smoothers, Box/Lasso Linked Row Brushing &amp; Vector SVG Export
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {dataset && dataset.rows > replayRows.length && (
              <div className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-medium text-amber-800">
                Showing first {replayRows.length.toLocaleString()} of {dataset.rows.toLocaleString()} rows
              </div>
            )}
            {brushedRowIndices.length > 0 && (
              <div className="flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800">
                <Brush className="h-3 w-3" />
                <span>{brushedRowIndices.length} rows brushed (linked to Worksheet)</span>
                <button
                  onClick={clearBrushedRows}
                  className="ml-1 rounded p-0.5 hover:bg-amber-200/70"
                  title="Clear linked selection"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
          <label>
            <span className="mb-1 block text-[11px] font-semibold text-piw-inkSecondary">Plot Type</span>
            <select
              value={chartKind}
              onChange={(e) => setChartKind(e.target.value as ChartKind)}
              className="w-full rounded-md border border-piw-borderStrong bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="scatter">Grouped Scatter + Smoother (Brushable)</option>
              <option value="box">Boxplot (Mean ± SD &amp; Outliers)</option>
              <option value="violin">Violin Distribution Plot</option>
              <option value="error_bar">Interval / Error Bar Plot (Mean ± CI / SD)</option>
              <option value="histogram">Overlaid Density Histogram</option>
            </select>
          </label>

          <label>
            <span className="mb-1 block text-[11px] font-semibold text-piw-inkSecondary">
              Y / Variable Column
            </span>
            <select
              value={effY}
              onChange={(e) => setYCol(e.target.value)}
              className="w-full rounded-md border border-piw-borderStrong bg-white px-2.5 py-1.5 font-mono text-xs"
            >
              {numericCols.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>

          {chartKind === 'scatter' && (
            <label>
              <span className="mb-1 block text-[11px] font-semibold text-piw-inkSecondary">X Column</span>
              <select
                value={effX}
                onChange={(e) => setXCol(e.target.value)}
                className="w-full rounded-md border border-piw-borderStrong bg-white px-2.5 py-1.5 font-mono text-xs"
              >
                {numericCols.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
          )}

          <label>
            <span className="mb-1 block text-[11px] font-semibold text-piw-inkSecondary">
              Group / Color Overlay
            </span>
            <select
              value={groupCol}
              onChange={(e) => setGroupCol(e.target.value)}
              className="w-full rounded-md border border-piw-borderStrong bg-white px-2.5 py-1.5 font-mono text-xs"
            >
              <option value="">None (All rows)</option>
              {allCols.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-4 text-[11px] text-piw-inkSecondary">
          {chartKind === 'scatter' && (
            <>
              <label className="inline-flex items-center gap-1.5">
                <span className="font-semibold">Smoother:</span>
                <select
                  value={smoother}
                  onChange={(e) => setSmoother(e.target.value as SmootherKind)}
                  className="rounded border border-piw-borderStrong bg-white px-2 py-0.5 text-[11px]"
                >
                  <option value="linear">Linear OLS Fit</option>
                  <option value="loess">LOESS Local Smoother</option>
                  <option value="none">None</option>
                </select>
              </label>
              <span className="text-piw-inkMuted">
                Tip: Use Box Select or Lasso in the chart toolbar to brush rows across Worksheet &amp; Graph Builder; click the camera icon to export Vector SVG.
              </span>
            </>
          )}
          {chartKind === 'error_bar' && (
            <label className="inline-flex items-center gap-1.5">
              <span className="font-semibold">Error Bar Band:</span>
              <select
                value={errorBarKind}
                onChange={(e) => setErrorBarKind(e.target.value as ErrorBarKind)}
                className="rounded border border-piw-borderStrong bg-white px-2 py-0.5 text-[11px]"
              >
                <option value="ci95">Mean ± 95% Confidence Interval</option>
                <option value="sd">Mean ± 1 Standard Deviation</option>
              </select>
            </label>
          )}
        </div>
      </div>

      <div className="rounded-xl border border-piw-border bg-piw-surface p-3">
        <PlotlyChart
          height={430}
          data={plotData}
          enableSelection={chartKind === 'scatter'}
          onSelected={chartKind === 'scatter' ? handleSelection : undefined}
          config={{
            toImageButtonOptions: {
              format: 'svg',
              filename: `procsense_${chartKind}_${effY || 'chart'}`,
              height: 600,
              width: 960,
              scale: 1,
            },
          }}
          layout={{
            dragmode: chartKind === 'scatter' ? 'select' : 'zoom',
            title: {
              text:
                chartKind === 'scatter'
                  ? `${effY} vs. ${effX}${groupCol ? ` grouped by ${groupCol}` : ''}`
                  : chartKind === 'error_bar'
                    ? `${effY} (${errorBarKind === 'ci95' ? 'Mean ± 95% CI' : 'Mean ± 1 SD'})${groupCol ? ` by ${groupCol}` : ''}`
                    : `${effY} Distribution${groupCol ? ` by ${groupCol}` : ''}`,
              font: { size: 13 },
            },
            barmode: chartKind === 'histogram' ? 'overlay' : undefined,
            xaxis: { title: { text: chartKind === 'scatter' ? effX : chartKind === 'histogram' ? effY : groupCol || effY } },
            yaxis: { title: { text: chartKind === 'histogram' ? 'Density' : effY } },
            margin: { t: 40, r: 24, b: 50, l: 58 },
          }}
        />
      </div>
    </div>
  );
};
