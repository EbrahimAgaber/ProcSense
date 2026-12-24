import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { createApiRouter } from './server/routes.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.basename(__dirname) === 'dist-server' ? path.resolve(__dirname, '..') : __dirname;
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '20mb' }));
  app.use('/api', createApiRouter());
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ detail: 'API endpoint not found' });
  });

  const distDir = path.resolve(projectRoot, 'dist');
  const indexHtmlPath = path.join(distDir, 'index.html');
  const isProd = process.env.NODE_ENV === 'production';

  if (isProd) {
    if (!fs.existsSync(indexHtmlPath)) {
      throw new Error(
        `Production frontend build not found at ${indexHtmlPath}. Run "npm run build" before starting in production mode.`
      );
    }
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(indexHtmlPath);
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      configFile: path.resolve(projectRoot, 'vite.config.ts'),
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  // Centralized error-handling middleware
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) return;

    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({ detail: 'Uploaded file exceeds maximum allowed size.' });
        return;
      }
      res.status(400).json({ detail: err.message });
      return;
    }

    const errObj = err as { type?: string; status?: number; statusCode?: number } | null;
    if (errObj?.type === 'entity.too.large' || errObj?.status === 413) {
      res.status(413).json({ detail: 'Request payload too large.' });
      return;
    }

    if (
      err instanceof SyntaxError &&
      (errObj?.type === 'entity.parse.failed' || errObj?.status === 400 || 'body' in err)
    ) {
      res.status(400).json({ detail: 'Malformed JSON in request body.' });
      return;
    }

    console.error('Unhandled server error:', err);
    res.status(500).json({ detail: 'Internal server error.' });
  });

  const server = app.listen(PORT, HOST, () => {
    console.log(`Process Intelligence Workbench listening on http://${HOST}:${PORT}`);
  });

  let shuttingDown = false;
  const shutdown = (signal: NodeJS.Signals) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}, shutting down gracefully...`);
    server.close((err) => {
      if (err) {
        console.error('Error while closing HTTP server:', err);
        process.exit(1);
      }
      process.exit(0);
    });
    setTimeout(() => {
      console.error('Graceful shutdown timed out; forcing exit.');
      process.exit(1);
    }, 10_000).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
