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

const EMPTY_LAYOUT: Record<string, unknown> = {};
const EMPTY_CONFIG: Record<string, unknown> = {};

const DEFAULT_AXIS_STYLE = {
  gridcolor: '#E2E8F0',
  zerolinecolor: '#CBD5E1',
  linecolor: '#CBD5E1',
  tickfont: { color: '#475569', family: '"IBM Plex Mono", ui-monospace, monospace', size: 10 },
  titlefont: { color: '#334155', family: '"Plus Jakarta Sans", system-ui, sans-serif', size: 11 },
};

export const PlotlyChart: React.FC<PlotlyChartProps> = ({
  data,
  layout = EMPTY_LAYOUT,
  config = EMPTY_CONFIG,
  className = '',
  height = 300,
  onPointClick,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const onClickRef = useRef(onPointClick);
  onClickRef.current = onPointClick;

  useEffect(() => {
    return () => {
      const el = containerRef.current;
      if (el) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const plotlyEl = el as any;
        if (plotlyEl.removeAllListeners) {
          plotlyEl.removeAllListeners('plotly_click');
        }
        Plotly.purge(el);
      }
    };
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const layoutXAxis = (layout.xaxis as Record<string, unknown> | undefined) ?? {};
    const layoutYAxis = (layout.yaxis as Record<string, unknown> | undefined) ?? {};
    const layoutMargin = (layout.margin as Record<string, unknown> | undefined) ?? {};
    const layoutLegend = (layout.legend as Record<string, unknown> | undefined) ?? undefined;

    const mergedLayout: Record<string, unknown> = {
      paper_bgcolor: '#FFFFFF',
      plot_bgcolor: '#FAFBFD',
      font: {
        color: '#334155',
        family: '"Plus Jakarta Sans", system-ui, -apple-system, sans-serif',
        size: 11,
      },
      hoverlabel: {
        bgcolor: '#0F172A',
        bordercolor: '#0F172A',
        font: { color: '#F8FAFC', family: '"IBM Plex Mono", ui-monospace, monospace', size: 11 },
      },
      height,
      ...layout,
      margin: { t: 28, r: 18, b: 44, l: 54, ...layoutMargin },
      xaxis: { ...DEFAULT_AXIS_STYLE, ...layoutXAxis },
      yaxis: { ...DEFAULT_AXIS_STYLE, ...layoutYAxis },
    };

    if (layoutLegend) {
      mergedLayout.legend = {
        font: { color: '#475569', size: 11 },
        bgcolor: 'rgba(255, 255, 255, 0.85)',
        ...layoutLegend,
      };
    }

    const mergedConfig = {
      responsive: true,
      displaylogo: false,
      modeBarButtonsToRemove: ['lasso2d', 'select2d'],
      ...config,
    };

    Promise.resolve(Plotly.react(el, data, mergedLayout, mergedConfig)).catch(() => {});

    const handleClick = (evt: {
      points?: Array<{ pointIndex: number; curveNumber: number; x: unknown; y: unknown }>;
    }) => {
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
      if (plotlyEl.removeAllListeners) {
        plotlyEl.removeAllListeners('plotly_click');
      }
    };
  }, [data, layout, config, height]);

  return <div ref={containerRef} className={`w-full ${className}`} style={{ minHeight: height }} />;
};
