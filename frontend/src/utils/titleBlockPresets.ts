import type { DrawingTitleBlock } from '../types';

export interface CompanyBrandingConfig {
  companyName: string;
  siteLocation: string;
  defaultDrawnBy: string;
  defaultCheckedBy: string;
  defaultApprovedBy: string;
  accentColor: string;
  logoDataUrl: string | null;
  activePresetId: string;
}

export interface TitleBlockPreset {
  id: string;
  name: string;
  standard: 'ISO 7200' | 'ASME Y14.1' | 'ISA-5.1' | 'GMP' | 'Academic' | 'Custom';
  description: string;
  plantName: string;
  drawingPrefix: string;
  revision: string;
  drawnBy: string;
  checkedBy: string;
  approvedBy: string;
  accentColor: string;
  isBuiltIn?: boolean;
}

export const DEFAULT_COMPANY_BRANDING: CompanyBrandingConfig = {
  companyName: 'ProcSense Process Engineering',
  siteLocation: 'Plant Complex — Unit 100',
  defaultDrawnBy: 'Process Eng.',
  defaultCheckedBy: 'Lead Control Eng.',
  defaultApprovedBy: 'Plant Operations',
  accentColor: '#1E40AF',
  logoDataUrl: null,
  activePresetId: 'iso-7200-epc',
};

export const BUILTIN_TITLE_BLOCK_PRESETS: TitleBlockPreset[] = [
  {
    id: 'iso-7200-epc',
    name: 'ISO 7200 EPC Process',
    standard: 'ISO 7200',
    description: 'International EPC drawing block with alphabetic revisions & IFR/IFC sign-off.',
    plantName: 'Process Complex — Unit 100',
    drawingPrefix: 'PID-100',
    revision: 'Rev A',
    drawnBy: 'Process Eng.',
    checkedBy: 'Lead Process Eng.',
    approvedBy: 'Engineering Mgr.',
    accentColor: '#1E40AF',
    isBuiltIn: true,
  },
  {
    id: 'asme-y14-us',
    name: 'ASME Y14.1 Gulf Coast',
    standard: 'ASME Y14.1',
    description: 'North American refining & petrochemical conventions with numeric revision control.',
    plantName: 'Gulf Coast Refinery — Area 10',
    drawingPrefix: 'DWG-10',
    revision: 'Rev 0',
    drawnBy: 'Sr. Process Eng.',
    checkedBy: 'Area Lead',
    approvedBy: 'Chief Engineer',
    accentColor: '#0F766E',
    isBuiltIn: true,
  },
  {
    id: 'isa-51-control',
    name: 'ISA-5.1 Instrumentation & Control',
    standard: 'ISA-5.1',
    description: 'Control systems & SIS instrumentation package with loop verification sign-off.',
    plantName: 'Automated Control Unit 100',
    drawingPrefix: 'IC-100',
    revision: 'Rev 1',
    drawnBy: 'Control Systems Eng.',
    checkedBy: 'SIS Lead',
    approvedBy: 'Automation Mgr.',
    accentColor: '#1D4ED8',
    isBuiltIn: true,
  },
  {
    id: 'gmp-pharma',
    name: 'GMP Bio/Pharma Validation',
    standard: 'GMP',
    description: 'cGMP cleanroom & batch reactor documentation with QA/Validation sign-off.',
    plantName: 'GMP API Manufacturing Suite B',
    drawingPrefix: 'VAL-PID',
    revision: 'Rev 1.0',
    drawnBy: 'MSAT Engineer',
    checkedBy: 'Validation Lead',
    approvedBy: 'Quality Assurance',
    accentColor: '#4338CA',
    isBuiltIn: true,
  },
  {
    id: 'academic-pilot',
    name: 'Pilot Plant & Academic Lab',
    standard: 'Academic',
    description: 'University unit-operations lab and pilot-scale experimental rig title block.',
    plantName: 'Chemical Engineering Pilot Lab',
    drawingPrefix: 'LAB-01',
    revision: 'Rev 1',
    drawnBy: 'Researcher',
    checkedBy: 'Lab Safety Officer',
    approvedBy: 'Principal Investigator',
    accentColor: '#334155',
    isBuiltIn: true,
  },
];

export const MAX_LOGO_DATA_URL_BYTES = 520_000;

/**
 * Validates that an uploaded company logo is strictly a raster data URL
 * (PNG, JPEG, or WebP) within size bounds. Explicitly blocks SVG and scripts
 * to prevent stored XSS and maintain air-gapped PDF/HTML report safety.
 */
export function validateSafeLogoDataUrl(raw: string | null | undefined): {
  ok: boolean;
  sanitized: string | null;
  error?: string;
} {
  if (!raw || !raw.trim()) {
    return { ok: true, sanitized: null };
  }
  const trimmed = raw.trim();
  if (trimmed.length > MAX_LOGO_DATA_URL_BYTES) {
    return {
      ok: false,
      sanitized: null,
      error: 'Logo image is too large. Please upload a PNG, JPEG, or WebP under 350 KB.',
    };
  }
  const match = /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.exec(trimmed);
  if (!match) {
    return {
      ok: false,
      sanitized: null,
      error: 'Only PNG, JPEG, or WebP raster logos are allowed (SVG is blocked for security).',
    };
  }
  return { ok: true, sanitized: trimmed };
}

export function buildTitleBlockFromPreset(
  preset: TitleBlockPreset,
  branding: CompanyBrandingConfig,
  sheetIndex: number,
  currentTitleBlock?: Partial<DrawingTitleBlock>
): Partial<DrawingTitleBlock> {
  const numSuffix = String(sheetIndex + 1).padStart(3, '0');
  return {
    plantName: branding.siteLocation.trim() || preset.plantName,
    drawingNumber: `${preset.drawingPrefix}-${numSuffix}`,
    revision: preset.revision,
    drawnBy: branding.defaultDrawnBy.trim() || preset.drawnBy,
    checkedBy: branding.defaultCheckedBy.trim() || preset.checkedBy,
    approvedBy: branding.defaultApprovedBy.trim() || preset.approvedBy,
    issueDate: currentTitleBlock?.issueDate || new Date().toISOString().slice(0, 10),
  };
}

/** Parses a 6-digit hex color into [r, g, b] for jsPDF rendering. */
export function hexToRgbTuple(hex: string): [number, number, number] {
  const clean = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!clean) return [30, 64, 175]; // fallback engineering royal blue
  const intVal = parseInt(clean[1], 16);
  return [(intVal >> 16) & 255, (intVal >> 8) & 255, intVal & 255];
}
