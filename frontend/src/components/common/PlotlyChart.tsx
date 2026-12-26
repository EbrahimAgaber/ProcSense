import React, { useEffect, useRef } from 'react';
import Plotly from 'plotly.js-dist-min';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import { FONT_STACK_MAP } from '../../utils/appearance';
import { recordChartSnapshot } from '../../utils/chartSnapshotCache';
import { buildSyncedCursorOverlay } from '../../utils/timeCursor';

interface PlotlyChartProps {
  data: Record<string, unknown>[];
  layout?: Record<string, unknown>;
  config?: Record<string, unknown>;
  className?: string;
  height?: number;
  enableSelection?: boolean;
  syncedCursorX?: number | string | null;
  syncedCursorLabel?: string;
  onPointClick?: (pointIndex: number, curveNumber: number, xVal: unknown, yVal: unknown) => void;
  onSelected?: (points: Array<{ pointIndex: number; curveNumber: number; customdata?: unknown }>) => void;
}

const SVG_DOWNLOAD_ICON = {
  width: 24,
  height: 24,
  path: 'M12 3v12m0 0l-4-4m4 4l4-4M4 17v2a2 2 0 002 2h12a2 2 0 002-2v-2',
};

function extractChartTitle(layout: Record<string, unknown>): string {
  const raw = layout.title;
  const text =
    typeof raw === 'string'
      ? raw
      : raw && typeof raw === 'object' && 'text' in raw && typeof (raw as { text?: unknown }).text === 'string'
        ? (raw as { text: string }).text
        : '';
  return text.replace(/<[^>]+>/g, '').trim();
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
  syncedCursorX = null,
  syncedCursorLabel = 'Cursor',
  onPointClick,
  onSelected,
}) => {
  const fontFamily = useWorkbenchStore((s) => s.appearance.fontFamily);
  const fontSize = useWorkbenchStore((s) => s.appearance.fontSize);
  const textColor = useWorkbenchStore((s) => s.appearance.textColor);
  const numberDecimals = useWorkbenchStore((s) => s.appearance.numberDecimals);
  const syncedCursorEnabled = useWorkbenchStore((s) => s.syncedCursorEnabled);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const onClickRef = useRef(onPointClick);
  onClickRef.current = onPointClick;
  const onSelectedRef = useRef(onSelected);
  onSelectedRef.current = onSelected;

  // Mount-only ResizeObserver & unmount Plotly.purge
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    let rafId: number | null = null;
    const ro = new ResizeObserver(() => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        rafId = null;
        const target = containerRef.current;
        if (
          target &&
          target.clientWidth > 0 &&
          target.clientHeight > 0 &&
          (target as unknown as { data?: unknown }).data
        ) {
          try {
            Plotly.Plots.resize(target);
          } catch {
            // Ignore resize errors during unmount transitions
          }
        }
      });
    });
    ro.observe(el);

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      ro.disconnect();
      Plotly.purge(el);
    };
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let cancelled = false;
    let snapshotTimer: number | null = null;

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

    if (syncedCursorEnabled && syncedCursorX !== null && syncedCursorX !== undefined) {
      const overlay = buildSyncedCursorOverlay(syncedCursorX, syncedCursorLabel);
      const existingShapes = Array.isArray(mergedLayout.shapes) ? mergedLayout.shapes : [];
      const existingAnnotations = Array.isArray(mergedLayout.annotations)
        ? mergedLayout.annotations
        : [];
      mergedLayout.shapes = [...existingShapes, overlay.shape];
      mergedLayout.annotations = [...existingAnnotations, overlay.annotation];
    }

    const chartTitle = extractChartTitle(layout);
    const safeFilename = (chartTitle || 'procsense_chart')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '')
      .slice(0, 48) || 'procsense_chart';

    const existingToImage =
      config.toImageButtonOptions && typeof config.toImageButtonOptions === 'object'
        ? (config.toImageButtonOptions as Record<string, unknown>)
        : {};

    const existingButtonsToAdd = Array.isArray(config.modeBarButtonsToAdd)
      ? (config.modeBarButtonsToAdd as unknown[])
      : [];

    const vectorSvgButton = {
      name: 'Download publication Vector SVG',
      icon: SVG_DOWNLOAD_ICON,
      click: (gd: HTMLElement) => {
        void Plotly.downloadImage(gd, {
          format: 'svg',
          filename: safeFilename,
          width: 1100,
          height: 650,
        });
      },
    };

    const mergedConfig = {
      responsive: true,
      displaylogo: false,
      modeBarButtonsToRemove: enableSelection ? [] : ['lasso2d', 'select2d'],
      ...config,
      toImageButtonOptions: {
        format: 'png',
        filename: safeFilename,
        width: 1200,
        height: 700,
        scale: 3, // 300-DPI publication-grade PNG default
        ...existingToImage,
      },
      modeBarButtonsToAdd: [...existingButtonsToAdd, vectorSvgButton],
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
        if (chartTitle && optimizedData.length > 0 && typeof window !== 'undefined') {
          snapshotTimer = window.setTimeout(() => {
            if (cancelled || !containerRef.current) return;
            void Plotly.toImage(containerRef.current, {
              format: 'png',
              width: 960,
              height: 460,
              scale: 1.5,
            })
              .then((dataUrl: unknown) => {
                if (!cancelled && typeof dataUrl === 'string') {
                  recordChartSnapshot(chartTitle, dataUrl);
                }
              })
              .catch(() => {
                // Ignore transient capture errors on hidden/unmounted containers
              });
          }, 400);
        }
      })
      .catch(() => {
        // Ignore aborted render on rapid unmount
      });

    return () => {
      cancelled = true;
      if (snapshotTimer !== null && typeof window !== 'undefined') {
        window.clearTimeout(snapshotTimer);
      }
    };
  }, [
    data,
    layout,
    config,
    height,
    enableSelection,
    fontFamily,
    fontSize,
    textColor,
    numberDecimals,
    syncedCursorEnabled,
    syncedCursorX,
    syncedCursorLabel,
  ]);

  return <div ref={containerRef} className={`w-full ${className}`} style={{ minHeight: height }} />;
};
