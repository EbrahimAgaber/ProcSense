import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronDown,
  CopyCheck,
  PaintBucket,
  PenTool,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import type { FontFamilyKey, PIDNodeVisualStyle } from '../../types';
import {
  DEFAULT_APPEARANCE,
  FILL_SWATCHES,
  FONT_OPTIONS,
  FONT_SIZE_OPTIONS,
  FONT_STACK_MAP,
  LINE_WEIGHT_OPTIONS,
  QUICK_STYLE_PRESETS,
  TEXT_SWATCHES,
  type QuickStylePreset,
} from '../../utils/appearance';
import { ColorSwatchPicker } from './ColorSwatchPicker';

const POPOVER_WIDTH = 244;
const POPOVER_HEIGHT = 276;

function useActiveStyleTarget() {
  const activeModule = useWorkbenchStore((s) => s.activeModule);
  const splitView = useWorkbenchStore((s) => s.splitView);
  const selectedNodeId = useWorkbenchStore((s) => s.selectedNodeId);
  const nodes = useWorkbenchStore((s) => s.nodes);
  const appearance = useWorkbenchStore((s) => s.appearance);
  const setAppearance = useWorkbenchStore((s) => s.setAppearance);
  const resetAppearance = useWorkbenchStore((s) => s.resetAppearance);
  const updateNodeVisualStyle = useWorkbenchStore((s) => s.updateNodeVisualStyle);
  const clearNodeVisualStyle = useWorkbenchStore((s) => s.clearNodeVisualStyle);
  const applyStyleToAllNodes = useWorkbenchStore((s) => s.applyStyleToAllNodes);

  const pidVisible = activeModule === 'pid' || splitView;
  const selectedNode = useMemo(
    () => (pidVisible && selectedNodeId ? nodes.find((n) => n.id === selectedNodeId) ?? null : null),
    [pidVisible, selectedNodeId, nodes]
  );

  const isNodeTarget = Boolean(selectedNode);
  const nodeStyle = selectedNode?.data.visualStyle;

  const effective = {
    fontFamily: nodeStyle?.fontFamily ?? appearance.fontFamily,
    fontSize: nodeStyle?.fontSize ?? appearance.fontSize,
    bold: nodeStyle?.bold ?? appearance.bold,
    italic: nodeStyle?.italic ?? appearance.italic,
    underline: nodeStyle?.underline ?? appearance.underline,
    textColor: nodeStyle?.textColor ?? appearance.textColor,
    fillColor: nodeStyle?.fillColor ?? appearance.fillColor,
    strokeColor: nodeStyle?.strokeColor ?? appearance.strokeColor,
    strokeWidth: nodeStyle?.strokeWidth ?? appearance.strokeWidth,
  };

  const applyPatch = useCallback(
    (patch: Partial<PIDNodeVisualStyle>) => {
      if (selectedNode) {
        updateNodeVisualStyle(selectedNode.id, patch);
      } else {
        setAppearance(patch);
      }
    },
    [selectedNode, updateNodeVisualStyle, setAppearance]
  );

  return {
    selectedNode,
    isNodeTarget,
    effective,
    applyPatch,
    resetAppearance,
    clearNodeVisualStyle,
    applyStyleToAllNodes,
  };
}

/**
 * Sleek, borderless EdrawMax/Keynote-style inline Font controls.
 * Automatically targets the selected P&ID symbol or global app & chart typography.
 */
export const InlineFontControls: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const { effective, applyPatch } = useActiveStyleTarget();

  const stepFontSize = (delta: number) => {
    const next = Math.max(10, Math.min(18, effective.fontSize + delta));
    applyPatch({ fontSize: next });
  };

  const toggleBtnClass = (active: boolean) =>
    `inline-flex h-7 w-7 items-center justify-center rounded-md text-[11.5px] transition-colors shrink-0 ${
      active
        ? 'bg-blue-50 text-piw-accent font-semibold ring-1 ring-blue-200/80'
        : 'text-slate-600 hover:bg-slate-200/70 hover:text-slate-900'
    }`;

  return (
    <div className="flex items-center gap-1" role="group" aria-label="Font and typography">
      <select
        aria-label="Font family"
        title="Font family"
        value={effective.fontFamily}
        onChange={(e) => applyPatch({ fontFamily: e.target.value as FontFamilyKey })}
        className="h-7 w-[122px] cursor-pointer rounded-md border border-transparent bg-slate-200/55 px-2 text-[11.5px] font-medium text-slate-800 transition-colors hover:bg-slate-200/80 focus:border-piw-accent focus:bg-white focus:outline-none"
      >
        {FONT_OPTIONS.map((opt) => (
          <option key={opt.key} value={opt.key}>
            {opt.label}
          </option>
        ))}
      </select>

      <div className="inline-flex h-7 items-center rounded-md bg-slate-200/55 p-0.5">
        <button
          type="button"
          onClick={() => stepFontSize(-1)}
          disabled={effective.fontSize <= 10}
          title="Decrease font size"
          aria-label="Decrease font size"
          className="flex h-6 w-5 items-center justify-center rounded text-[11px] font-semibold text-slate-600 hover:bg-white hover:text-slate-900 disabled:opacity-35"
        >
          −
        </button>
        <select
          aria-label="Font size"
          title="Font size"
          value={effective.fontSize}
          onChange={(e) => applyPatch({ fontSize: Number(e.target.value) })}
          className="h-6 w-10 cursor-pointer bg-transparent text-center font-mono text-[11px] font-semibold text-slate-800 focus:outline-none"
        >
          {FONT_SIZE_OPTIONS.map((sz) => (
            <option key={sz} value={sz}>
              {sz}
            </option>
          ))}
          {!(FONT_SIZE_OPTIONS as readonly number[]).includes(effective.fontSize) && (
            <option value={effective.fontSize}>{effective.fontSize}</option>
          )}
        </select>
        <button
          type="button"
          onClick={() => stepFontSize(1)}
          disabled={effective.fontSize >= 18}
          title="Increase font size"
          aria-label="Increase font size"
          className="flex h-6 w-5 items-center justify-center rounded text-[11px] font-semibold text-slate-600 hover:bg-white hover:text-slate-900 disabled:opacity-35"
        >
          +
        </button>
      </div>

      {!compact && (
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            aria-pressed={effective.bold}
            aria-label="Bold"
            title="Bold"
            onClick={() => applyPatch({ bold: !effective.bold })}
            className={toggleBtnClass(effective.bold)}
          >
            <span className="font-bold">B</span>
          </button>
          <button
            type="button"
            aria-pressed={effective.italic}
            aria-label="Italic"
            title="Italic"
            onClick={() => applyPatch({ italic: !effective.italic })}
            className={toggleBtnClass(effective.italic)}
          >
            <span className="italic font-serif">I</span>
          </button>
          <button
            type="button"
            aria-pressed={effective.underline}
            aria-label="Underline"
            title="Underline"
            onClick={() => applyPatch({ underline: !effective.underline })}
            className={toggleBtnClass(effective.underline)}
          >
            <span className="underline">U</span>
          </button>
        </div>
      )}

      <ColorSwatchPicker
        label="Text Color"
        value={effective.textColor}
        defaultValue={DEFAULT_APPEARANCE.textColor}
        swatches={TEXT_SWATCHES}
        icon={<span className="text-[11px] font-bold leading-none">A</span>}
        onChange={(color) => applyPatch({ textColor: color })}
        onReset={() => applyPatch({ textColor: DEFAULT_APPEARANCE.textColor })}
      />
    </div>
  );
};

/**
 * Sleek, borderless Shape Fill, Stroke, Line Weight, Quick Presets, and Target Scope controls.
 */
export const InlineStyleControls: React.FC<{
  onNotify?: (kind: 'ok' | 'err', text: string) => void;
}> = ({ onNotify }) => {
  const {
    selectedNode,
    isNodeTarget,
    effective,
    applyPatch,
    resetAppearance,
    clearNodeVisualStyle,
    applyStyleToAllNodes,
  } = useActiveStyleTarget();

  const edgeStrokeWidth = useWorkbenchStore((s) => s.appearance.edgeStrokeWidth);
  const setAppearance = useWorkbenchStore((s) => s.setAppearance);

  const [presetsOpen, setPresetsOpen] = useState(false);
  const [presetPos, setPresetPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const presetBtnRef = useRef<HTMLButtonElement | null>(null);
  const presetPopoverRef = useRef<HTMLDivElement | null>(null);

  const updatePopoverPos = useCallback(() => {
    const btn = presetBtnRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left = rect.left;
    if (left + POPOVER_WIDTH > vw - 8) left = Math.max(8, vw - POPOVER_WIDTH - 8);
    let top = rect.bottom + 6;
    if (top + POPOVER_HEIGHT > vh - 8 && rect.top - POPOVER_HEIGHT - 6 > 8) {
      top = rect.top - POPOVER_HEIGHT - 6;
    }
    setPresetPos({ top, left });
  }, []);

  useEffect(() => {
    if (!presetsOpen) return;
    updatePopoverPos();
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (target && (presetBtnRef.current?.contains(target) || presetPopoverRef.current?.contains(target))) {
        return;
      }
      setPresetsOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setPresetsOpen(false);
      }
    };
    const onDismiss = () => setPresetsOpen(false);

    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', onDismiss);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onDismiss);
    };
  }, [presetsOpen, updatePopoverPos]);

  const applyPreset = (preset: QuickStylePreset) => {
    applyPatch(preset.style);
    setPresetsOpen(false);
    onNotify?.(
      'ok',
      isNodeTarget
        ? `Applied "${preset.name}" style to ${selectedNode?.data.tagId}.`
        : `Applied "${preset.name}" style across workspace.`
    );
  };

  const handleApplyAll = () => {
    applyStyleToAllNodes({ ...effective });
    onNotify?.('ok', 'Applied style to all flowsheet symbols.');
  };

  const handleReset = () => {
    if (selectedNode) {
      clearNodeVisualStyle(selectedNode.id);
      onNotify?.('ok', `Reset ${selectedNode.data.tagId} to default style.`);
    } else {
      resetAppearance();
      onNotify?.('ok', 'Reset workspace appearance to defaults.');
    }
  };

  return (
    <div className="flex items-center gap-1" role="group" aria-label="Symbol and line style">
      <ColorSwatchPicker
        label="Fill Color"
        value={effective.fillColor}
        defaultValue={DEFAULT_APPEARANCE.fillColor}
        swatches={FILL_SWATCHES}
        icon={<PaintBucket className="h-3.5 w-3.5" />}
        onChange={(color) => applyPatch({ fillColor: color })}
        onReset={() => applyPatch({ fillColor: DEFAULT_APPEARANCE.fillColor })}
      />

      <ColorSwatchPicker
        label="Outline Color"
        value={effective.strokeColor}
        defaultValue={DEFAULT_APPEARANCE.strokeColor}
        swatches={TEXT_SWATCHES}
        icon={<PenTool className="h-3.5 w-3.5" />}
        onChange={(color) => applyPatch({ strokeColor: color })}
        onReset={() => applyPatch({ strokeColor: DEFAULT_APPEARANCE.strokeColor })}
      />

      <select
        aria-label="Line thickness"
        title="Line & outline thickness"
        value={isNodeTarget ? effective.strokeWidth : edgeStrokeWidth}
        onChange={(e) => {
          const val = Number(e.target.value);
          if (isNodeTarget) {
            applyPatch({ strokeWidth: val });
          } else {
            setAppearance({ strokeWidth: val, edgeStrokeWidth: val });
          }
        }}
        className="h-7 w-[58px] cursor-pointer rounded-md border border-transparent bg-slate-200/55 px-1.5 font-mono text-[11px] font-medium text-slate-700 hover:bg-slate-200/80 focus:border-piw-accent focus:bg-white focus:outline-none"
      >
        {LINE_WEIGHT_OPTIONS.map((w) => (
          <option key={w.value} value={w.value}>
            {w.value}px
          </option>
        ))}
      </select>

      <button
        ref={presetBtnRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={presetsOpen}
        onClick={() => {
          if (!presetsOpen) updatePopoverPos();
          setPresetsOpen((p) => !p);
        }}
        title="Choose a clean engineering style preset"
        className={`inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11.5px] font-medium transition-colors whitespace-nowrap shrink-0 ${
          presetsOpen
            ? 'bg-blue-50 text-piw-accent ring-1 ring-blue-200'
            : 'text-slate-700 hover:bg-slate-200/70 hover:text-slate-900'
        }`}
      >
        <Sparkles className="h-3.5 w-3.5 text-piw-accent" />
        <span>Styles</span>
        <ChevronDown className="h-3 w-3 text-slate-400" />
      </button>

      {isNodeTarget && (
        <span
          title={`Style changes apply to ${selectedNode?.data.tagId}`}
          className="ml-0.5 inline-flex h-6 items-center rounded-full bg-blue-50 px-2 font-mono text-[10px] font-semibold text-piw-accent"
        >
          {selectedNode?.data.tagId}
        </span>
      )}

      {isNodeTarget && (
        <button
          type="button"
          onClick={handleApplyAll}
          title="Apply this symbol's style to all symbols on the flowsheet"
          aria-label="Apply style to all symbols"
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-slate-900"
        >
          <CopyCheck className="h-3.5 w-3.5" />
        </button>
      )}

      <button
        type="button"
        onClick={handleReset}
        title={isNodeTarget ? `Reset ${selectedNode?.data.tagId} style` : 'Reset appearance to defaults'}
        aria-label="Reset style"
        className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-slate-900"
      >
        <RotateCcw className="h-3.5 w-3.5" />
      </button>

      {presetsOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={presetPopoverRef}
            role="dialog"
            aria-label="Engineering Style Presets"
            style={{ top: presetPos.top, left: presetPos.left, width: POPOVER_WIDTH }}
            className="fixed z-[60] rounded-xl border border-slate-200 bg-white p-2 shadow-xl"
          >
            <div className="mb-1.5 flex items-center justify-between px-1.5 py-0.5">
              <span className="text-[11px] font-semibold text-slate-800">Quick Style Presets</span>
              <span className="font-mono text-[10px] text-slate-400">
                {isNodeTarget ? selectedNode?.data.tagId : 'All'}
              </span>
            </div>
            <div className="space-y-1">
              {QUICK_STYLE_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyPreset(preset)}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-slate-100"
                >
                  <span
                    className="flex h-6 w-9 shrink-0 items-center justify-center rounded text-[10px] font-bold"
                    style={{
                      backgroundColor: preset.style.fillColor,
                      border: `${Math.min(2, preset.style.strokeWidth)}px solid ${preset.style.strokeColor}`,
                      color: preset.style.textColor,
                      fontFamily: FONT_STACK_MAP[preset.style.fontFamily],
                    }}
                  >
                    Aa
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[11.5px] font-semibold text-slate-800">{preset.name}</div>
                    <div className="truncate text-[10px] text-slate-500">{preset.description}</div>
                  </div>
                </button>
              ))}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
