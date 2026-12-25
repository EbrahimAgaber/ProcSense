import React, { useEffect, useRef } from 'react';
import Plotly from 'plotly.js-dist-min';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import { FONT_STACK_MAP } from '../../utils/appearance';

interface PlotlyChartProps {
  data: Record<string, unknown>[];
  layout?: Record<string, unknown>;
  config?: Record<string, unknown>;
  className?: string;
  height?: number;
  enableSelection?: boolean;
  onPointClick?: (pointIndex: number, curveNumber: number, xVal: unknown, yVal: unknown) => void;
  onSelected?: (points: Array<{ pointIndex: number; curveNumber: number; customdata?: unknown }>) => void;
}

const DEFAULT_AXIS_STYLE = {
  gridcolor: '#E2E8F0',
  zerolinecolor: '#CBD5E1',
  linecolor: '#CBD5E1',
  tickfont: { color: '#475569', family: '"IBM Plex Mono", ui-monospace, monospace', size: 10 },
  titlefont: { color: '#334155', family: '"Plus Jakarta Sans", system-ui, sans-serif', size: 11 },
};

export const PlotlyChart: React.FC<PlotlyChartProps> = ({
  data,
  layout = {},
  config = {},
  className = '',
  height = 300,
  enableSelection = false,
  onPointClick,
  onSelected,
}) => {
  const fontFamily = useWorkbenchStore((s) => s.appearance.fontFamily);
  const fontSize = useWorkbenchStore((s) => s.appearance.fontSize);
  const textColor = useWorkbenchStore((s) => s.appearance.textColor);
  const numberDecimals = useWorkbenchStore((s) => s.appearance.numberDecimals);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const onClickRef = useRef(onPointClick);
  onClickRef.current = onPointClick;
  const onSelectedRef = useRef(onSelected);
  onSelectedRef.current = onSelected;

  // Mount-only ResizeObserver & unmount Plotly.purge
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const ro = new ResizeObserver(() => {
      if (containerRef.current && (containerRef.current as unknown as { data?: unknown }).data) {
        Plotly.Plots.resize(containerRef.current);
      }
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      Plotly.purge(el);
    };
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let cancelled = false;

    const layoutXAxis = (layout.xaxis as Record<string, unknown> | undefined) ?? {};
    const layoutYAxis = (layout.yaxis as Record<string, unknown> | undefined) ?? {};
    const layoutMargin = (layout.margin as Record<string, unknown> | undefined) ?? {};
    const layoutLegend = (layout.legend as Record<string, unknown> | undefined) ?? undefined;

    const fontStack = FONT_STACK_MAP[fontFamily] ?? FONT_STACK_MAP.jakarta;
    const baseSize = Math.max(9, fontSize - 1);
    const tickSize = Math.max(9, fontSize - 2);
    const resolvedTextColor =
      textColor.toUpperCase() === '#FFFFFF' ? '#334155' : textColor;

    const axisStyle = {
      ...DEFAULT_AXIS_STYLE,
      tickfont: { color: resolvedTextColor, family: fontStack, size: tickSize },
      titlefont: { color: resolvedTextColor, family: fontStack, size: baseSize },
    };

    const yHoverFormat =
      layoutYAxis.hoverformat !== undefined || layoutYAxis.tickformat !== undefined
        ? {}
        : { hoverformat: `.${numberDecimals}f` };

    const mergedLayout: Record<string, unknown> = {
      paper_bgcolor: '#FFFFFF',
      plot_bgcolor: '#FAFBFD',
      uirevision: 'keep',
      font: {
        color: resolvedTextColor,
        family: fontStack,
        size: baseSize,
      },
      hoverlabel: {
        bgcolor: '#0F172A',
        bordercolor: '#0F172A',
        font: { color: '#F8FAFC', family: FONT_STACK_MAP.mono, size: baseSize },
      },
      height,
      ...layout,
      margin: { t: 28, r: 18, b: 44, l: 54, ...layoutMargin },
      xaxis: { ...axisStyle, ...layoutXAxis },
      yaxis: { ...axisStyle, ...yHoverFormat, ...layoutYAxis },
    };

    if (layoutLegend) {
      mergedLayout.legend = {
        font: { color: resolvedTextColor, family: fontStack, size: baseSize },
        bgcolor: 'rgba(255, 255, 255, 0.85)',
        ...layoutLegend,
      };
    }

    const mergedConfig = {
      responsive: true,
      displaylogo: false,
      modeBarButtonsToRemove: enableSelection ? [] : ['lasso2d', 'select2d'],
      ...config,
    };

    const handleClick = (evt: {
      points?: Array<{ pointIndex: number; curveNumber: number; x: unknown; y: unknown }>;
    }) => {
      const pt = evt.points?.[0];
      if (pt && onClickRef.current) {
        onClickRef.current(pt.pointIndex, pt.curveNumber, pt.x, pt.y);
      }
    };

    const handleSelected = (evt?: {
      points?: Array<{ pointIndex: number; curveNumber: number; customdata?: unknown }>;
    }) => {
      if (onSelectedRef.current) {
        onSelectedRef.current(evt?.points ?? []);
      }
    };

    const handleDeselect = () => {
      if (onSelectedRef.current) {
        onSelectedRef.current([]);
      }
    };

    // Automatically upgrade large scatter traces (> 5,000 points) to WebGL scattergl for 60fps rendering
    const optimizedData = data.map((trace) => {
      const traceType = trace.type;
      if (traceType === undefined || traceType === 'scatter') {
        const xLen = Array.isArray(trace.x) ? trace.x.length : 0;
        const yLen = Array.isArray(trace.y) ? trace.y.length : 0;
        if (Math.max(xLen, yLen) > 5000) {
          return { ...trace, type: 'scattergl' };
        }
      }
      return trace;
    });

    // Await Plotly.react so listeners attach reliably after initial plot creation
    Promise.resolve(Plotly.react(el, optimizedData, mergedLayout, mergedConfig))
      .then(() => {
        if (cancelled) return;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const plotlyEl = el as any;
        if (plotlyEl.removeAllListeners) {
          plotlyEl.removeAllListeners('plotly_click');
          plotlyEl.removeAllListeners('plotly_selected');
          plotlyEl.removeAllListeners('plotly_deselect');
        }
        if (plotlyEl.on) {
          plotlyEl.on('plotly_click', handleClick);
          if (enableSelection) {
            plotlyEl.on('plotly_selected', handleSelected);
            plotlyEl.on('plotly_deselect', handleDeselect);
          }
        }
      })
      .catch(() => {
        // Ignore aborted render on rapid unmount
      });

    return () => {
      cancelled = true;
    };
  }, [data, layout, config, height, enableSelection, fontFamily, fontSize, textColor, numberDecimals]);

  return <div ref={containerRef} className={`w-full ${className}`} style={{ minHeight: height }} />;
};
