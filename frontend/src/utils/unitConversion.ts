export type UnitSystem = 'metric' | 'si' | 'field';

export type EngineeringDimension =
  | 'temperature'
  | 'pressure'
  | 'volumetric_flow'
  | 'mass_flow'
  | 'molar_flow'
  | 'concentration'
  | 'unknown';

export interface UnitSystemMeta {
  id: UnitSystem;
  label: string;
  shortLabel: string;
  summary: string;
  defaults: Record<Exclude<EngineeringDimension, 'unknown'>, string>;
}

export const UNIT_SYSTEM_LIST: UnitSystemMeta[] = [
  {
    id: 'metric',
    label: 'Metric (Process)',
    shortLabel: 'Metric',
    summary: '°C · bar · L/min · kg/h',
    defaults: {
      temperature: '°C',
      pressure: 'bar',
      volumetric_flow: 'L/min',
      mass_flow: 'kg/h',
      molar_flow: 'kmol/h',
      concentration: 'mol/L',
    },
  },
  {
    id: 'si',
    label: 'SI (Scientific)',
    shortLabel: 'SI',
    summary: 'K · kPa · m³/h · kg/s',
    defaults: {
      temperature: 'K',
      pressure: 'kPa',
      volumetric_flow: 'm³/h',
      mass_flow: 'kg/s',
      molar_flow: 'mol/s',
      concentration: 'mol/m³',
    },
  },
  {
    id: 'field',
    label: 'Field (US)',
    shortLabel: 'Field',
    summary: '°F · psia · gpm · lb/h',
    defaults: {
      temperature: '°F',
      pressure: 'psia',
      volumetric_flow: 'gpm',
      mass_flow: 'lb/h',
      molar_flow: 'lbmol/h',
      concentration: 'lbmol/ft³',
    },
  },
];

export const UNIT_SYSTEM_MAP: Record<UnitSystem, UnitSystemMeta> = {
  metric: UNIT_SYSTEM_LIST[0],
  si: UNIT_SYSTEM_LIST[1],
  field: UNIT_SYSTEM_LIST[2],
};

function normalizeUnitToken(raw: string): string {
  return raw
    .trim()
    .replace(/deg\s*c/gi, '°C')
    .replace(/deg\s*f/gi, '°F')
    .replace(/deg\s*k/gi, 'K')
    .replace(/m3/gi, 'm³')
    .replace(/ft3/gi, 'ft³')
    .replace(/\s+/g, '');
}

interface LinearUnitDef {
  dimension: Exclude<EngineeringDimension, 'unknown' | 'temperature'>;
  canonical: string;
  /** Multiply value in this unit by `toBase` to get canonical base unit (kPa, m³/h, kg/h, kmol/h, mol/L) */
  toBase: number;
}

const LINEAR_UNITS: Record<string, LinearUnitDef> = {
  // Pressure (base: kPa)
  kpa: { dimension: 'pressure', canonical: 'kPa', toBase: 1 },
  pa: { dimension: 'pressure', canonical: 'Pa', toBase: 0.001 },
  mpa: { dimension: 'pressure', canonical: 'MPa', toBase: 1000 },
  bar: { dimension: 'pressure', canonical: 'bar', toBase: 100 },
  barg: { dimension: 'pressure', canonical: 'barg', toBase: 100 },
  bara: { dimension: 'pressure', canonical: 'bara', toBase: 100 },
  atm: { dimension: 'pressure', canonical: 'atm', toBase: 101.325 },
  psi: { dimension: 'pressure', canonical: 'psia', toBase: 6.894757293 },
  psia: { dimension: 'pressure', canonical: 'psia', toBase: 6.894757293 },
  psig: { dimension: 'pressure', canonical: 'psig', toBase: 6.894757293 },
  mmhg: { dimension: 'pressure', canonical: 'mmHg', toBase: 0.133322368 },
  torr: { dimension: 'pressure', canonical: 'torr', toBase: 0.133322368 },

  // Volumetric Flow (base: m³/h)
  'm³/h': { dimension: 'volumetric_flow', canonical: 'm³/h', toBase: 1 },
  'm³/hr': { dimension: 'volumetric_flow', canonical: 'm³/h', toBase: 1 },
  'm³/s': { dimension: 'volumetric_flow', canonical: 'm³/s', toBase: 3600 },
  'l/min': { dimension: 'volumetric_flow', canonical: 'L/min', toBase: 0.06 },
  lpm: { dimension: 'volumetric_flow', canonical: 'L/min', toBase: 0.06 },
  'l/h': { dimension: 'volumetric_flow', canonical: 'L/h', toBase: 0.001 },
  'l/hr': { dimension: 'volumetric_flow', canonical: 'L/h', toBase: 0.001 },
  'l/s': { dimension: 'volumetric_flow', canonical: 'L/s', toBase: 3.6 },
  'ml/min': { dimension: 'volumetric_flow', canonical: 'mL/min', toBase: 0.00006 },
  gpm: { dimension: 'volumetric_flow', canonical: 'gpm', toBase: 0.227124707 },
  'gal/min': { dimension: 'volumetric_flow', canonical: 'gpm', toBase: 0.227124707 },
  'bbl/d': { dimension: 'volumetric_flow', canonical: 'bbl/d', toBase: 0.0066244706 },
  bpd: { dimension: 'volumetric_flow', canonical: 'bbl/d', toBase: 0.0066244706 },

  // Mass Flow (base: kg/h)
  'kg/h': { dimension: 'mass_flow', canonical: 'kg/h', toBase: 1 },
  'kg/hr': { dimension: 'mass_flow', canonical: 'kg/h', toBase: 1 },
  'kg/s': { dimension: 'mass_flow', canonical: 'kg/s', toBase: 3600 },
  'kg/min': { dimension: 'mass_flow', canonical: 'kg/min', toBase: 60 },
  'g/s': { dimension: 'mass_flow', canonical: 'g/s', toBase: 3.6 },
  't/h': { dimension: 'mass_flow', canonical: 't/h', toBase: 1000 },
  'mt/h': { dimension: 'mass_flow', canonical: 't/h', toBase: 1000 },
  'lb/h': { dimension: 'mass_flow', canonical: 'lb/h', toBase: 0.45359237 },
  'lb/hr': { dimension: 'mass_flow', canonical: 'lb/h', toBase: 0.45359237 },
  'lbm/h': { dimension: 'mass_flow', canonical: 'lb/h', toBase: 0.45359237 },
  'lb/min': { dimension: 'mass_flow', canonical: 'lb/min', toBase: 27.2155422 },

  // Molar Flow (base: kmol/h)
  'kmol/h': { dimension: 'molar_flow', canonical: 'kmol/h', toBase: 1 },
  'kmol/hr': { dimension: 'molar_flow', canonical: 'kmol/h', toBase: 1 },
  'mol/s': { dimension: 'molar_flow', canonical: 'mol/s', toBase: 3.6 },
  'mol/h': { dimension: 'molar_flow', canonical: 'mol/h', toBase: 0.001 },
  'lbmol/h': { dimension: 'molar_flow', canonical: 'lbmol/h', toBase: 0.45359237 },
  'lbmol/hr': { dimension: 'molar_flow', canonical: 'lbmol/h', toBase: 0.45359237 },

  // Concentration (base: mol/L)
  'mol/l': { dimension: 'concentration', canonical: 'mol/L', toBase: 1 },
  m: { dimension: 'concentration', canonical: 'mol/L', toBase: 1 },
  'kmol/m³': { dimension: 'concentration', canonical: 'kmol/m³', toBase: 1 },
  'mol/m³': { dimension: 'concentration', canonical: 'mol/m³', toBase: 0.001 },
  'mmol/l': { dimension: 'concentration', canonical: 'mmol/L', toBase: 0.001 },
  'lbmol/ft³': { dimension: 'concentration', canonical: 'lbmol/ft³', toBase: 16.0184634 },
};

const TEMP_KEYS: Record<string, 'K' | '°C' | '°F' | '°R'> = {
  k: 'K',
  kelvin: 'K',
  '°c': '°C',
  c: '°C',
  celsius: '°C',
  '°f': '°F',
  f: '°F',
  fahrenheit: '°F',
  '°r': '°R',
  rankine: '°R',
};

export function detectUnitDimension(rawUnit: string | undefined | null): EngineeringDimension {
  if (!rawUnit) return 'unknown';
  const key = normalizeUnitToken(rawUnit).toLowerCase();
  if (key in TEMP_KEYS) return 'temperature';
  if (key in LINEAR_UNITS) return LINEAR_UNITS[key].dimension;
  return 'unknown';
}

function temperatureToKelvin(val: number, from: 'K' | '°C' | '°F' | '°R'): number {
  switch (from) {
    case 'K':
      return val;
    case '°C':
      return val + 273.15;
    case '°F':
      return ((val - 32) * 5) / 9 + 273.15;
    case '°R':
      return (val * 5) / 9;
  }
}

function kelvinToTemperature(k: number, to: 'K' | '°C' | '°F' | '°R'): number {
  switch (to) {
    case 'K':
      return k;
    case '°C':
      return k - 273.15;
    case '°F':
      return ((k - 273.15) * 9) / 5 + 32;
    case '°R':
      return (k * 9) / 5;
  }
}

export function convertUnitValue(
  value: number,
  fromUnit: string,
  toUnit: string
): number | null {
  if (!Number.isFinite(value)) return null;
  const fromKey = normalizeUnitToken(fromUnit).toLowerCase();
  const toKey = normalizeUnitToken(toUnit).toLowerCase();
  if (fromKey === toKey) return value;

  if (fromKey in TEMP_KEYS && toKey in TEMP_KEYS) {
    const k = temperatureToKelvin(value, TEMP_KEYS[fromKey]);
    return kelvinToTemperature(k, TEMP_KEYS[toKey]);
  }

  const fromDef = LINEAR_UNITS[fromKey];
  const toDef = LINEAR_UNITS[toKey];
  if (fromDef && toDef && fromDef.dimension === toDef.dimension) {
    // Handle gauge vs absolute pressure offset cleanly when crossing psig/barg <-> psia/bar/kPa
    const isGauge = (k: string) => k === 'psig' || k === 'barg';
    let baseVal = value * fromDef.toBase;
    if (fromDef.dimension === 'pressure') {
      if (isGauge(fromKey) && !isGauge(toKey)) baseVal += 101.325;
      else if (!isGauge(fromKey) && isGauge(toKey)) baseVal -= 101.325;
    }
    return baseVal / toDef.toBase;
  }

  return null;
}

export function getTargetUnitForSystem(
  fromUnit: string | undefined | null,
  targetSystem: UnitSystem
): string {
  if (!fromUnit) return '';
  const dim = detectUnitDimension(fromUnit);
  if (dim === 'unknown') return fromUnit;
  return UNIT_SYSTEM_MAP[targetSystem].defaults[dim];
}

export function convertMeasurementToSystem(
  value: number | null | undefined,
  fromUnit: string | undefined | null,
  targetSystem: UnitSystem
): { value: number | null; unit: string; converted: boolean } {
  const unitStr = (fromUnit ?? '').trim();
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return { value: null, unit: getTargetUnitForSystem(unitStr, targetSystem) || unitStr, converted: false };
  }
  const dim = detectUnitDimension(unitStr);
  if (dim === 'unknown') {
    return { value, unit: unitStr, converted: false };
  }
  const targetUnit = UNIT_SYSTEM_MAP[targetSystem].defaults[dim];
  const converted = convertUnitValue(value, unitStr, targetUnit);
  if (converted === null || !Number.isFinite(converted)) {
    return { value, unit: unitStr, converted: false };
  }
  return {
    value: converted,
    unit: targetUnit,
    converted: normalizeUnitToken(unitStr).toLowerCase() !== normalizeUnitToken(targetUnit).toLowerCase(),
  };
}
