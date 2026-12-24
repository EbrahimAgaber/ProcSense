import React, { useEffect, useRef } from 'react';
import Plotly from 'plotly.js-dist-min';

interface PlotlyChartProps {
  data: Record<string, unknown>[];
  layout?: Record<string, unknown>;
  config?: Record<string, unknown>;
  className?: string;
  height?: number;
  onPointClick?: (pointIndex: number, curveNumber: number, xVal: unknown, yVal: unknown) => void;
}

export const PlotlyChart: React.FC<PlotlyChartProps> = ({
  data,
  layout = {},
  config = {},
  className = '',
  height = 300,
  onPointClick,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const onClickRef = useRef(onPointClick);
  onClickRef.current = onPointClick;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const mergedLayout = {
      paper_bgcolor: 'rgba(17, 25, 39, 0)',
      plot_bgcolor: 'rgba(11, 17, 27, 0.85)',
      font: { color: '#cbd5e1', family: 'Inter, system-ui, sans-serif', size: 11 },
      margin: { t: 34, r: 20, b: 42, l: 52 },
      height,
      xaxis: { gridcolor: '#1e293b', zerolinecolor: '#334155' },
      yaxis: { gridcolor: '#1e293b', zerolinecolor: '#334155' },
      ...layout,
    };

    const mergedConfig = {
      responsive: true,
      displaylogo: false,
      modeBarButtonsToRemove: ['lasso2d', 'select2d'],
      ...config,
    };

    Plotly.react(el, data, mergedLayout, mergedConfig);

    const handleClick = (evt: { points?: Array<{ pointIndex: number; curveNumber: number; x: unknown; y: unknown }> }) => {
      const pt = evt.points?.[0];
      if (pt && onClickRef.current) {
        onClickRef.current(pt.pointIndex, pt.curveNumber, pt.x, pt.y);
      }
    };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const plotlyEl = el as any;
    if (plotlyEl.removeAllListeners) {
      plotlyEl.removeAllListeners('plotly_click');
    }
    if (plotlyEl.on) {
      plotlyEl.on('plotly_click', handleClick);
    }

    const ro = new ResizeObserver(() => {
      if (containerRef.current) {
        Plotly.Plots.resize(containerRef.current);
      }
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
    };
  }, [data, layout, config, height]);

  return <div ref={containerRef} className={`w-full ${className}`} style={{ minHeight: height }} />;
};
