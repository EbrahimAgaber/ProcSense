import React, { useMemo, useState } from 'react';
import { BarChart3 } from 'lucide-react';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import { PlotlyChart } from '../common/PlotlyChart';

type ChartKind = 'box' | 'violin' | 'scatter' | 'histogram';

export const GraphBuilderView: React.FC = () => {
  const dataset = useWorkbenchStore((s) => s.dataset);
  const replayRows = useWorkbenchStore((s) => s.replayRows);

  const allCols = useMemo(() => dataset?.columns ?? [], [dataset]);
  const numericCols = useMemo(() => allCols.filter((c) => c.is_numeric).map((c) => c.name), [allCols]);
  const catCols = useMemo(() => allCols.filter((c) => !c.is_numeric).map((c) => c.name), [allCols]);

  const [chartKind, setChartKind] = useState<ChartKind>('box');
  const [yCol, setYCol] = useState<string>(numericCols[1] || numericCols[0] || '');
  const [xCol, setXCol] = useState<string>(numericCols[2] || numericCols[0] || '');
  const [groupCol, setGroupCol] = useState<string>(catCols[0] || '');
  const [showTrendline, setShowTrendline] = useState(true);

  const effY = yCol && numericCols.includes(yCol) ? yCol : numericCols[0] || '';
  const effX = xCol && numericCols.includes(xCol) ? xCol : numericCols[1] || numericCols[0] || '';

  const plotData = useMemo(() => {
    if (!effY || replayRows.length === 0) return [];
    const grouped = new Map<string, { x: number[]; y: number[] }>();
    for (const r of replayRows) {
      const yv = Number(r[effY]);
      if (!Number.isFinite(yv)) continue;
      const xv = chartKind === 'scatter' ? Number(r[effX]) : 0;
      if (chartKind === 'scatter' && !Number.isFinite(xv)) continue;
      const gKey = groupCol ? String(r[groupCol] ?? 'Missing') : effY;
      if (!grouped.has(gKey)) grouped.set(gKey, { x: [], y: [] });
      const bucket = grouped.get(gKey)!;
      bucket.x.push(xv);
      bucket.y.push(yv);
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
        traces.push({
          type: 'scattergl',
          mode: 'markers',
          name,
          x: b.x,
          y: b.y,
          marker: { size: 5, opacity: 0.72 },
        });
        if (showTrendline && b.x.length >= 3) {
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
        }
      }
    }
    return traces;
  }, [replayRows, chartKind, effY, effX, groupCol, showTrendline]);

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-piw-border bg-piw-surface p-3.5">
        <div className="mb-3 flex items-center gap-2">
          <BarChart3 className="h-4 w-4 text-piw-accent" />
          <div>
            <h3 className="text-[13px] font-bold text-piw-ink">
              Exploratory Graph Builder (JMP-Style Visual Analytics)
            </h3>
            <p className="text-[11px] text-piw-inkMuted">
              Compare distributions and relationships across operating regimes with Boxplots, Violin plots, Grouped Scatter + OLS Trendlines &amp; Overlaid Densities
            </p>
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
              <option value="box">Boxplot (Mean ± SD &amp; Outliers)</option>
              <option value="violin">Violin Distribution Plot</option>
              <option value="scatter">Grouped Scatter + OLS Trendline</option>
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

        {chartKind === 'scatter' && (
          <label className="mt-2 inline-flex items-center gap-1.5 text-[11px] text-piw-inkSecondary">
            <input
              type="checkbox"
              checked={showTrendline}
              onChange={(e) => setShowTrendline(e.target.checked)}
            />
            Overlay per-group OLS linear trendlines
          </label>
        )}
      </div>

      <div className="rounded-xl border border-piw-border bg-piw-surface p-3">
        <PlotlyChart
          height={420}
          data={plotData}
          layout={{
            title: {
              text:
                chartKind === 'scatter'
                  ? `${effY} vs. ${effX}${groupCol ? ` grouped by ${groupCol}` : ''}`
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
