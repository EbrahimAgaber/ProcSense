import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { createApiRouter, type ApiRouterOptions } from './server/routes.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';

export function createApiApp(options: ApiRouterOptions = {}): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Security headers configured for iframe preview & Plotly/Vite compatibility
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
      frameguard: false,
    })
  );

  if (!options.disableRateLimit) {
    app.use(
      '/api',
      rateLimit({
        windowMs: 60_000,
        limit: 400,
        standardHeaders: true,
        legacyHeaders: false,
        skip: (req) => req.path === '/health' || req.path === '/session',
        message: { detail: 'Rate limit exceeded. Please try again shortly.' },
      })
    );
  }

  const maxJsonMb = Math.max(5, Math.min(200, Number(process.env.MAX_UPLOAD_MB) || 50));
  app.use(express.json({ limit: `${maxJsonMb}mb` }));

  // Cleanly convert malformed JSON body parser errors into HTTP 400
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (
      err instanceof SyntaxError &&
      'status' in err &&
      (err as SyntaxError & { status?: number }).status === 400
    ) {
      res.status(400).json({ detail: 'Malformed JSON request body.' });
      return;
    }
    if (
      err &&
      typeof err === 'object' &&
      'type' in err &&
      (err as { type?: string }).type === 'entity.too.large'
    ) {
      res.status(413).json({ detail: `Request body exceeds ${maxJsonMb} MB limit.` });
      return;
    }
    next(err);
  });

  app.use('/api', createApiRouter(options));
  return app;
}

async function startServer() {
  const app = createApiApp();

  const distDir = path.resolve(__dirname, 'dist');
  const isProd =
    process.env.NODE_ENV === 'production' && fs.existsSync(path.join(distDir, 'index.html'));

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      configFile: path.resolve(__dirname, 'vite.config.ts'),
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = app.listen(PORT, HOST, () => {
    console.log(`Process Intelligence Workbench listening on http://${HOST}:${PORT}`);
  });

  const trainingTimeoutMs = Math.max(60_000, Number(process.env.TRAINING_TIMEOUT_MS) || 60_000);
  server.requestTimeout = trainingTimeoutMs + 15_000;
  server.headersTimeout = 15_000;
  server.keepAliveTimeout = 10_000;
}

const isMainEntry =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainEntry) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
