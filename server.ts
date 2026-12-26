import fs from 'node:fs';
import type http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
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
  if (process.env.TRUST_PROXY !== '0' && process.env.TRUST_PROXY !== 'false') {
    app.set('trust proxy', 1);
  }

  const isProd = process.env.NODE_ENV === 'production';
  app.use(
    helmet({
      contentSecurityPolicy: isProd
        ? {
            directives: {
              defaultSrc: ["'self'"],
              scriptSrc: ["'self'", "'unsafe-inline'", "'unsafe-eval'", 'blob:'],
              styleSrc: ["'self'", "'unsafe-inline'"],
              imgSrc: ["'self'", 'data:', 'blob:'],
              fontSrc: ["'self'", 'data:'],
              connectSrc: ["'self'", 'ws:', 'wss:'],
              workerSrc: ["'self'", 'blob:'],
              objectSrc: ["'none'"],
              baseUri: ["'self'"],
              frameAncestors: ["'self'"],
            },
          }
        : false,
      crossOriginEmbedderPolicy: false,
      frameguard: { action: 'sameorigin' },
    })
  );

  if (!options.disableRateLimit) {
    const classroomMode =
      process.env.CLASSROOM_MODE === '1' || process.env.CLASSROOM_MODE === 'true';
    const sessionRateLimit = Math.max(
      10,
      Number(process.env.SESSION_RATE_LIMIT) || (classroomMode ? 300 : 40)
    );
    const apiRateLimit = Math.max(
      60,
      Number(process.env.API_RATE_LIMIT) || (classroomMode ? 2000 : 400)
    );

    const rateLimitValidate = {
      xForwardedForHeader: false,
      forwardedHeader: false,
    } as const;

    app.use(
      '/api/session',
      rateLimit({
        windowMs: 60_000,
        limit: sessionRateLimit,
        standardHeaders: true,
        legacyHeaders: false,
        validate: rateLimitValidate,
        message: { detail: 'Too many session creation requests. Please try again shortly.' },
      })
    );
    app.use(
      '/api',
      rateLimit({
        windowMs: 60_000,
        limit: apiRateLimit,
        standardHeaders: true,
        legacyHeaders: false,
        validate: rateLimitValidate,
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
        validate: rateLimitValidate,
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

  // Support root execution (./dist), bundled Electron (../dist), and unpacked asar (app.asar/dist)
  const unpackedParent = path.resolve(__dirname, '..');
  const asarParent = unpackedParent.includes('app.asar.unpacked')
    ? unpackedParent.replace('app.asar.unpacked', 'app.asar')
    : null;
  const candidateDistDirs = [
    path.resolve(__dirname, 'dist'),
    path.resolve(unpackedParent, 'dist'),
    ...(asarParent ? [path.resolve(asarParent, 'dist')] : []),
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
        server.closeIdleConnections?.();
        server.closeAllConnections?.();
      }),
  };
}

async function startServer() {
  const started = await startApiServer();
  console.log(`Process Intelligence Workbench listening on ${started.url}`);

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}, shutting down ProcSense server cleanly...`);
    const forceTimer = setTimeout(() => process.exit(0), 3000);
    forceTimer.unref?.();
    started
      .close()
      .catch((err) => console.error('Error during server shutdown:', err))
      .finally(() => {
        clearTimeout(forceTimer);
        process.exit(0);
      });
  };
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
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
