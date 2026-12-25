import type { AppearanceSettings, FontFamilyKey, PIDNodeVisualStyle } from '../types';

export interface FontOption {
  key: FontFamilyKey;
  label: string;
  shortLabel: string;
  stack: string;
}

export const FONT_STACK_MAP: Record<FontFamilyKey, string> = {
  jakarta: '"Plus Jakarta Sans", "Segoe UI", system-ui, -apple-system, sans-serif',
  inter: '"Inter", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  mono: '"IBM Plex Mono", "Cascadia Mono", Consolas, ui-monospace, monospace',
  arial: 'Arial, Helvetica, sans-serif',
  georgia: 'Georgia, "Times New Roman", serif',
};

export const FONT_OPTIONS: readonly FontOption[] = [
  { key: 'jakarta', label: 'Plus Jakarta Sans', shortLabel: 'Jakarta', stack: FONT_STACK_MAP.jakarta },
  { key: 'inter', label: 'Inter', shortLabel: 'Inter', stack: FONT_STACK_MAP.inter },
  { key: 'mono', label: 'IBM Plex Mono', shortLabel: 'Plex Mono', stack: FONT_STACK_MAP.mono },
  { key: 'arial', label: 'Arial', shortLabel: 'Arial', stack: FONT_STACK_MAP.arial },
  { key: 'georgia', label: 'Georgia', shortLabel: 'Georgia', stack: FONT_STACK_MAP.georgia },
] as const;

export const FONT_SIZE_OPTIONS = [10, 11, 12, 13, 14, 16, 18] as const;

export const LINE_WEIGHT_OPTIONS = [
  { value: 1.5, label: '1.5 pt' },
  { value: 2.0, label: '2.0 pt' },
  { value: 2.2, label: '2.2 pt (ISA)' },
  { value: 2.5, label: '2.5 pt' },
  { value: 3.5, label: '3.5 pt' },
] as const;

export const TEXT_SWATCHES: readonly string[] = [
  '#0F172A',
  '#334155',
  '#1D4ED8',
  '#0369A1',
  '#0F766E',
  '#15803D',
  '#B45309',
  '#B91C1C',
  '#7C3AED',
  '#475569',
  '#000000',
  '#FFFFFF',
] as const;

export const FILL_SWATCHES: readonly string[] = [
  '#FFFFFF',
  '#FAFBFD',
  '#EFF6FF',
  '#ECFEFF',
  '#F0FDF4',
  '#FFFBEB',
  '#FEF2F2',
  '#F5F3FF',
  '#F1F5F9',
  '#E2E8F0',
  '#1E293B',
  '#0F172A',
] as const;

export interface QuickStylePreset {
  id: 'isa-standard' | 'blueprint-contrast' | 'safety-sis' | 'process-primary' | 'dcs-slate';
  name: string;
  description: string;
  style: Required<PIDNodeVisualStyle>;
}

export const QUICK_STYLE_PRESETS: readonly QuickStylePreset[] = [
  {
    id: 'isa-standard',
    name: 'ISA Standard',
    description: 'Clean white drafting fill with slate engineering linework',
    style: {
      fillColor: '#FFFFFF',
      strokeColor: '#1E293B',
      strokeWidth: 2.2,
      textColor: '#0F172A',
      fontFamily: 'jakarta',
      fontSize: 12,
      bold: false,
      italic: false,
      underline: false,
    },
  },
  {
    id: 'blueprint-contrast',
    name: 'Blueprint High-Contrast',
    description: 'CAD blue fill & stroke with bold monospace callouts',
    style: {
      fillColor: '#EFF6FF',
      strokeColor: '#1D4ED8',
      strokeWidth: 2.5,
      textColor: '#1E3A8A',
      fontFamily: 'mono',
      fontSize: 12,
      bold: true,
      italic: false,
      underline: false,
    },
  },
  {
    id: 'safety-sis',
    name: 'Safety / SIS Highlight',
    description: 'High-visibility crimson safety instrumented emphasis',
    style: {
      fillColor: '#FEF2F2',
      strokeColor: '#B91C1C',
      strokeWidth: 2.5,
      textColor: '#991B1B',
      fontFamily: 'mono',
      fontSize: 12,
      bold: true,
      italic: false,
      underline: false,
    },
  },
  {
    id: 'process-primary',
    name: 'Process Primary',
    description: 'Cyan-tinted primary process unit emphasis',
    style: {
      fillColor: '#ECFEFF',
      strokeColor: '#0369A1',
      strokeWidth: 2.5,
      textColor: '#0C4A6E',
      fontFamily: 'jakarta',
      fontSize: 12,
      bold: true,
      italic: false,
      underline: false,
    },
  },
  {
    id: 'dcs-slate',
    name: 'Dark DCS Slate',
    description: 'Control-room slate fill with crisp light monospace text',
    style: {
      fillColor: '#1E293B',
      strokeColor: '#64748B',
      strokeWidth: 2.2,
      textColor: '#F8FAFC',
      fontFamily: 'mono',
      fontSize: 12,
      bold: false,
      italic: false,
      underline: false,
    },
  },
] as const;

export const DEFAULT_APPEARANCE: AppearanceSettings = {
  fontFamily: 'jakarta',
  fontSize: 12,
  bold: false,
  italic: false,
  underline: false,
  textColor: '#0F172A',
  fillColor: '#FFFFFF',
  strokeColor: '#1E293B',
  strokeWidth: 2.2,
  edgeStrokeWidth: 2.25,
  density: 'comfortable',
  numberDecimals: 2,
  showGrid: true,
  snapToGrid: true,
  showMinimap: true,
  showTelemetryBadges: true,
  showPalette: true,
  showInspector: true,
  ribbonCollapsed: false,
};

export interface ResolvedNodeVisualStyle {
  fontFamily: FontFamilyKey;
  fontStack: string;
  fontSize: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  textColor: string;
  fillColor: string;
  strokeColor: string;
  strokeWidth: number;
  hasCustomFill: boolean;
  hasCustomText: boolean;
}

export function resolveNodeVisualStyle(
  nodeStyle: PIDNodeVisualStyle | undefined,
  globalAppearance: AppearanceSettings,
  isBlueprint: boolean
): ResolvedNodeVisualStyle {
  const fontFamily = nodeStyle?.fontFamily ?? globalAppearance.fontFamily ?? DEFAULT_APPEARANCE.fontFamily;
  const fontSize = nodeStyle?.fontSize ?? globalAppearance.fontSize ?? DEFAULT_APPEARANCE.fontSize;
  const bold = nodeStyle?.bold ?? globalAppearance.bold ?? DEFAULT_APPEARANCE.bold;
  const italic = nodeStyle?.italic ?? globalAppearance.italic ?? DEFAULT_APPEARANCE.italic;
  const underline = nodeStyle?.underline ?? globalAppearance.underline ?? DEFAULT_APPEARANCE.underline;
  const strokeWidth = nodeStyle?.strokeWidth ?? globalAppearance.strokeWidth ?? DEFAULT_APPEARANCE.strokeWidth;

  const rawFill = nodeStyle?.fillColor ?? globalAppearance.fillColor;
  const rawStroke = nodeStyle?.strokeColor ?? globalAppearance.strokeColor;
  const rawText = nodeStyle?.textColor ?? globalAppearance.textColor;

  const isDefaultFill =
    nodeStyle?.fillColor === undefined &&
    rawFill.toUpperCase() === DEFAULT_APPEARANCE.fillColor.toUpperCase();
  const isDefaultStroke =
    nodeStyle?.strokeColor === undefined &&
    rawStroke.toUpperCase() === DEFAULT_APPEARANCE.strokeColor.toUpperCase();
  const isDefaultText =
    nodeStyle?.textColor === undefined &&
    rawText.toUpperCase() === DEFAULT_APPEARANCE.textColor.toUpperCase();

  const fillColor = !isBlueprint && isDefaultFill ? '#1E293B' : rawFill;
  const strokeColor = !isBlueprint && isDefaultStroke ? '#CBD5E1' : rawStroke;
  const textColor = !isBlueprint && isDefaultText ? '#F1F5F9' : rawText;

  return {
    fontFamily,
    fontStack: FONT_STACK_MAP[fontFamily] ?? FONT_STACK_MAP.jakarta,
    fontSize,
    bold,
    italic,
    underline,
    textColor,
    fillColor,
    strokeColor,
    strokeWidth,
    hasCustomFill: !isDefaultFill,
    hasCustomText: !isDefaultText,
  };
}
