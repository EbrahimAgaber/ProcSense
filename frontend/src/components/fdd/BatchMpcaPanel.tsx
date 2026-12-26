import React, { useMemo, useState } from 'react';
import { Layers, Play } from 'lucide-react';
import { api } from '../../api/client';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import { PlotlyChart } from '../common/PlotlyChart';

export const BatchMpcaPanel: React.FC = () => {
  const dataset = useWorkbenchStore((s) => s.dataset);
  const result = useWorkbenchStore((s) => s.batchMpcaResult);
  const setResult = useWorkbenchStore((s) => s.setBatchMpcaResult);
  const allCols = useMemo(() => dataset?.columns ?? [], [dataset]);
  const numericCols = useMemo(() => allCols.filter((c) => c.is_numeric).map((c) => c.name), [allCols]);
  const catCols = useMemo(() => allCols.filter((c) => !c.is_numeric).map((c) => c.name), [allCols]);

  const [batchIdCol, setBatchIdCol] = useState<string>(catCols[0] || allCols[0]?.name || '');
  const [timeCol, setTimeCol] = useState<string>('');
  const [selectedTags, setSelectedTags] = useState<string[]>(() => numericCols.slice(0, 4));
  const [nSlices, setNSlices] = useState<number>(25);
  const [nComp, setNComp] = useState<number>(2);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [corridorTag, setCorridorTag] = useState<string>('');

  const effBatchCol = batchIdCol && allCols.some((c) => c.name === batchIdCol)
    ? batchIdCol
    : catCols[0] || allCols[0]?.name || '';

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]));
  };

  const handleRun = async () => {
    if (!dataset || !effBatchCol) return;
    const tags = selectedTags.filter((t) => numericCols.includes(t));
    if (tags.length < 1) {
      setError('Select at least 1 numeric sensor tag for Batch MPCA.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await api.runBatchMpca({
        dataset_id: dataset.dataset_id,
        batch_id_column: effBatchCol,
        feature_columns: tags,
        time_column: timeCol || undefined,
        n_time_slices: nSlices,
        n_components: nComp,
      });
      setResult(res);
      setCorridorTag(res.corridors[0]?.tag || '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Batch MPCA failed.');
    } finally {
      setBusy(false);
    }
  };

  const activeCorridor = useMemo(() => {
    if (!result || result.corridors.length === 0) return null;
    return result.corridors.find((c) => c.tag === corridorTag) ?? result.corridors[0];
  }, [result, corridorTag]);

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs">
        <div className="mb-3 flex items-center gap-2">
          <Layers className="h-4 w-4 text-piw-accent" />
          <div>
            <h3 className="text-[13px] font-bold text-piw-ink">
              Batch Multi-Way PCA (MPCA) &amp; Golden-Batch ±3σ Trajectory Corridors
            </h3>
            <p className="text-[11px] text-piw-inkMuted">
              Nomikos–MacGregor batch-wise unfolding across aligned batch progress slices with Hotelling&apos;s T², SPE (Q), and ±3σ golden envelopes
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
          <label>
            <span className="mb-1 block text-[11px] font-semibold text-piw-inkSecondary">Batch ID Column</span>
            <select
              value={effBatchCol}
              onChange={(e) => setBatchIdCol(e.target.value)}
              className="w-full rounded-md border border-piw-borderStrong bg-white px-2.5 py-1.5 font-mono text-xs"
            >
              {allCols.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="mb-1 block text-[11px] font-semibold text-piw-inkSecondary">Time Column (Optional)</span>
            <select
              value={timeCol}
              onChange={(e) => setTimeCol(e.target.value)}
              className="w-full rounded-md border border-piw-borderStrong bg-white px-2.5 py-1.5 font-mono text-xs"
            >
              <option value="">Row order within batch</option>
              {numericCols.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="mb-1 block text-[11px] font-semibold text-piw-inkSecondary">Progress Slices (K)</span>
            <input
              type="number"
              min={10}
              max={60}
              value={nSlices}
              onChange={(e) => setNSlices(Math.max(10, Math.min(60, Number(e.target.value) || 25)))}
              className="w-full rounded-md border border-piw-borderStrong bg-white px-2.5 py-1.5 font-mono text-xs"
            />
          </label>
          <label>
            <span className="mb-1 block text-[11px] font-semibold text-piw-inkSecondary">MPCA Components (A)</span>
            <input
              type="number"
              min={1}
              max={5}
              value={nComp}
              onChange={(e) => setNComp(Math.max(1, Math.min(5, Number(e.target.value) || 2)))}
              className="w-full rounded-md border border-piw-borderStrong bg-white px-2.5 py-1.5 font-mono text-xs"
            />
          </label>
        </div>

        <div className="mt-3">
          <div className="mb-1 text-[11px] font-semibold text-piw-inkSecondary">
            Batch Sensor Tags ({selectedTags.length} selected)
          </div>
          <div className="flex flex-wrap gap-1.5">
            {numericCols.slice(0, 24).map((col) => {
              const active = selectedTags.includes(col);
              return (
                <button
                  key={col}
                  type="button"
                  onClick={() => toggleTag(col)}
                  className={`rounded-md border px-2 py-1 font-mono text-[11px] transition-colors ${
                    active
                      ? 'border-piw-accent bg-piw-accentSoft font-semibold text-piw-accent'
                      : 'border-piw-borderStrong bg-white text-piw-inkSecondary hover:bg-piw-hover'
                  }`}
                >
                  {col}
                </button>
              );
            })}
          </div>
        </div>

        <div className="mt-3 flex items-center gap-3">
          <button
            type="button"
            onClick={handleRun}
            disabled={busy || !dataset}
            className="flex items-center gap-1.5 rounded-md bg-piw-accent px-4 py-1.5 text-xs font-semibold text-white hover:bg-piw-accentHover disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5" />
            {busy ? 'Unfolding Batches…' : 'Run Batch MPCA'}
          </button>
          {error && <span className="text-xs text-red-600">{error}</span>}
        </div>
      </div>

      {result && (
        <div className="space-y-4">
          <div className="rounded-xl border border-piw-border bg-piw-surface p-3.5 text-xs text-piw-inkSecondary">
            <span className="font-semibold text-piw-ink">Summary: </span>
            {result.interpretation}
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="rounded-xl border border-piw-border bg-piw-surface p-3">
              <PlotlyChart
                height={300}
                data={[
                  {
                    type: 'bar',
                    name: 'Batch T²',
                    x: result.batches.map((b) => b.batch_id),
                    y: result.batches.map((b) => b.t2),
                    marker: {
                      color: result.batches.map((b) => (b.t2_alarm ? '#DC2626' : '#2563EB')),
                    },
                  },
                  {
                    type: 'scatter',
                    mode: 'lines',
                    name: `T² UCL (${result.t2_ucl.toFixed(2)})`,
                    x: result.batches.map((b) => b.batch_id),
                    y: result.batches.map(() => result.t2_ucl),
                    line: { color: '#DC2626', dash: 'dash', width: 2 },
                  },
                ]}
                layout={{
                  title: { text: "Batch Hotelling's T²", font: { size: 12 } },
                  yaxis: { title: { text: 'T²' } },
                }}
              />
            </div>

            <div className="rounded-xl border border-piw-border bg-piw-surface p-3">
              <PlotlyChart
                height={300}
                data={[
                  {
                    type: 'bar',
                    name: 'Batch SPE (Q)',
                    x: result.batches.map((b) => b.batch_id),
                    y: result.batches.map((b) => b.spe),
                    marker: {
                      color: result.batches.map((b) => (b.spe_alarm ? '#DC2626' : '#059669')),
                    },
                  },
                  {
                    type: 'scatter',
                    mode: 'lines',
                    name: `SPE UCL (${result.spe_ucl.toFixed(2)})`,
                    x: result.batches.map((b) => b.batch_id),
                    y: result.batches.map(() => result.spe_ucl),
                    line: { color: '#DC2626', dash: 'dash', width: 2 },
                  },
                ]}
                layout={{
                  title: { text: 'Batch Residual SPE (Q-Statistic)', font: { size: 12 } },
                  yaxis: { title: { text: 'SPE (Q)' } },
                }}
              />
            </div>
          </div>

          {activeCorridor && (
            <div className="rounded-xl border border-piw-border bg-piw-surface p-3.5">
              <div className="mb-2 flex items-center justify-between">
                <h4 className="text-xs font-bold text-piw-ink">
                  Golden-Batch ±3σ Trajectory Corridor
                </h4>
                <select
                  value={activeCorridor.tag}
                  onChange={(e) => setCorridorTag(e.target.value)}
                  className="rounded border border-piw-borderStrong bg-white px-2 py-1 font-mono text-xs"
                >
                  {result.corridors.map((c) => (
                    <option key={c.tag} value={c.tag}>
                      {c.tag}
                    </option>
                  ))}
                </select>
              </div>
              <PlotlyChart
                height={340}
                data={[
                  {
                    type: 'scatter',
                    mode: 'lines',
                    name: 'Golden +3σ',
                    x: activeCorridor.progress_pct,
                    y: activeCorridor.upper_3sigma,
                    line: { color: 'rgba(37,99,235,0.45)', dash: 'dot', width: 1.5 },
                  },
                  {
                    type: 'scatter',
                    mode: 'lines',
                    name: 'Golden −3σ',
                    x: activeCorridor.progress_pct,
                    y: activeCorridor.lower_3sigma,
                    fill: 'tonexty',
                    fillcolor: 'rgba(37,99,235,0.10)',
                    line: { color: 'rgba(37,99,235,0.45)', dash: 'dot', width: 1.5 },
                  },
                  {
                    type: 'scatter',
                    mode: 'lines',
                    name: 'Golden Mean',
                    x: activeCorridor.progress_pct,
                    y: activeCorridor.mean,
                    line: { color: '#1D4ED8', width: 2.5 },
                  },
                  ...Object.entries(activeCorridor.batch_trajectories).map(([bid, traj]) => {
                    const isAnom = result.anomalous_batches.includes(bid);
                    return {
                      type: 'scatter',
                      mode: 'lines',
                      name: isAnom ? `${bid} (ANOMALOUS)` : bid,
                      x: activeCorridor.progress_pct,
                      y: traj,
                      line: {
                        color: isAnom ? '#DC2626' : 'rgba(100,116,139,0.4)',
                        width: isAnom ? 2.2 : 1,
                      },
                    };
                  }),
                ]}
                layout={{
                  title: { text: `${activeCorridor.tag} — Batch Progress Trajectory`, font: { size: 12 } },
                  xaxis: { title: { text: 'Batch Completion (%)' } },
                  yaxis: { title: { text: activeCorridor.tag } },
                }}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
};
