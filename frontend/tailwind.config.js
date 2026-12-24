import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** @type {import('tailwindcss').Config} */
export default {
  content: [
    path.join(__dirname, 'index.html'),
    path.join(__dirname, 'src/**/*.{js,ts,jsx,tsx}'),
  ],
  theme: {
    extend: {
      colors: {
        // Unified Swiss-Engineering Light Design System Tokens
        piw: {
          canvas: '#F7F8FA',
          surface: '#FFFFFF',
          subtle: '#F1F4F8',
          hover: '#EEF2F6',
          border: '#E2E6EC',
          borderStrong: '#CBD2DC',
          ink: '#0F172A',
          inkSecondary: '#475569',
          inkMuted: '#64748B',
          accent: '#1D4ED8',
          accentHover: '#1E40AF',
          accentSoft: '#EFF6FF',
          accentBorder: '#BFDBFE',
          nominal: '#15803D',
          nominalSoft: '#F0FDF4',
          warn: '#B45309',
          warnSoft: '#FFFBEB',
          crit: '#B91C1C',
          critSoft: '#FEF2F2',
        },
        // Legacy aliases remapped cleanly to the light system so no dark remnants leak
        dcs: {
          bg: '#F7F8FA',
          surface: '#FFFFFF',
          panel: '#F1F4F8',
          border: '#E2E6EC',
          accent: '#1D4ED8',
          emerald: '#15803D',
          amber: '#B45309',
          crimson: '#B91C1C',
        },
      },
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', 'system-ui', '-apple-system', 'sans-serif'],
        display: ['"Plus Jakarta Sans"', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['"IBM Plex Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      boxShadow: {
        xs: '0 1px 2px rgba(15, 23, 42, 0.04)',
        card: '0 1px 3px rgba(15, 23, 42, 0.05), 0 1px 2px rgba(15, 23, 42, 0.03)',
      },
    },
  },
  plugins: [],
};
