import fs from 'node:fs';
import type http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { createApiRouter, type ApiRouterOptions } from './server/routes.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';

export interface StartApiServerOptions extends ApiRouterOptions {
  port?: number;
  host?: string;
  serveStaticDist?: boolean;
}

export interface StartedApiServer {
  server: http.Server;
  port: number;
  url: string;
  close: () => Promise<void>;
}

export function createApiApp(options: ApiRouterOptions = {}): Express & { stopLiveStreams?: () => void } {
  const app = express() as Express & { stopLiveStreams?: () => void };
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
        skip: (req) =>
          req.path === '/health' ||
          req.path === '/session' ||
          req.path.endsWith('/events') ||
          req.path.endsWith('/ingest'),
        message: { detail: 'Rate limit exceeded. Please try again shortly.' },
      })
    );
    app.use(
      '/api/live/streams/:streamId/ingest',
      rateLimit({
        windowMs: 60_000,
        limit: 600,
        standardHeaders: true,
        legacyHeaders: false,
        message: { detail: 'Live telemetry ingest rate limit exceeded (max 600 req/min).' },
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

  const apiRouter = createApiRouter(options);
  app.stopLiveStreams = apiRouter.stopLiveStreams;
  app.use('/api', apiRouter);
  return app;
}

export async function startApiServer(
  options: StartApiServerOptions = {}
): Promise<StartedApiServer> {
  const app = createApiApp(options);
  const host = options.host ?? HOST;
  const requestedPort = options.port !== undefined ? options.port : PORT;

  // Support both root execution (server.ts -> ./dist) and bundled Electron (dist-electron/server.mjs -> ../dist)
  const candidateDistDirs = [
    path.resolve(__dirname, 'dist'),
    path.resolve(__dirname, '..', 'dist'),
  ];
  const distDir =
    candidateDistDirs.find((dir) => fs.existsSync(path.join(dir, 'index.html'))) ??
    candidateDistDirs[0];
  const hasDist = fs.existsSync(path.join(distDir, 'index.html'));
  const shouldServeStatic =
    options.serveStaticDist !== undefined
      ? options.serveStaticDist
      : process.env.NODE_ENV === 'production' && hasDist;

  if (shouldServeStatic) {
    if (hasDist) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  } else if (options.serveStaticDist === undefined) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      configFile: path.resolve(__dirname, 'vite.config.ts'),
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const server = await new Promise<http.Server>((resolve, reject) => {
    const srv = app.listen(requestedPort, host, () => resolve(srv));
    srv.once('error', reject);
  });

  const trainingTimeoutMs = Math.max(60_000, Number(process.env.TRAINING_TIMEOUT_MS) || 60_000);
  server.requestTimeout = trainingTimeoutMs + 15_000;
  server.headersTimeout = 15_000;
  server.keepAliveTimeout = 10_000;

  const addr = server.address() as AddressInfo | null;
  const actualPort = addr && typeof addr === 'object' ? addr.port : requestedPort;
  const url = `http://${host}:${actualPort}`;

  return {
    server,
    port: actualPort,
    url,
    close: () =>
      new Promise<void>((resolve, reject) => {
        app.stopLiveStreams?.();
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

async function startServer() {
  const started = await startApiServer();
  console.log(`Process Intelligence Workbench listening on ${started.url}`);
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
