import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: path.resolve(__dirname, 'frontend'),
  plugins: [react()],
  server: {
    host: process.env.HOST || '127.0.0.1',
    port: Number(process.env.PORT) || 3000,
    allowedHosts: process.env.ALLOWED_HOSTS
      ? process.env.ALLOWED_HOSTS.split(',').map((h) => h.trim()).filter(Boolean)
      : undefined,
    hmr: process.env.DISABLE_HMR !== 'true',
  },
  build: {
    outDir: path.resolve(__dirname, 'dist'),
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return;
          if (id.includes('plotly.js-dist-min') || id.includes('plotly.js')) {
            return 'vendor-plotly';
          }
          if (id.includes('@xyflow/react') || id.includes('@xyflow/system')) {
            return 'vendor-xyflow';
          }
          if (
            id.includes('jspdf') ||
            id.includes('html2canvas') ||
            id.includes('html-to-image')
          ) {
            return 'vendor-export';
          }
          if (id.includes('lucide-react')) {
            return 'vendor-icons';
          }
          if (id.includes('@tanstack/react-table') || id.includes('@tanstack/table-core')) {
            return 'vendor-table';
          }
        },
      },
    },
  },
});
