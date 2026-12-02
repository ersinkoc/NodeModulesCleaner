import * as http from 'http';
import * as path from 'path';
import { Router } from './router';
import { SSEManager } from './sse';
import * as fs from 'fs';
import {
  type NodeModulesInfo,
  type RouteHandler,
  type RouteRequest,
  type RouteResponse,
} from '../types/index';

/** Fields read from a POST /api/analyze body. */
interface AnalyzeBody {
  path?: unknown;
  sizeThreshold?: number;
  ageThreshold?: number;
  findDuplicates?: unknown;
}

/** Fields read from a POST /api/clean body (checked before use). */
interface CleanBody {
  targets?: unknown;
  dryRun?: unknown;
  backup?: unknown;
}

function packageVersion(): string {
  try {
    return (
      JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'package.json'), 'utf8')) as {
        version: string;
      }
    ).version;
  } catch {
    return 'unknown';
  }
}

export class WebServer {
  private server: http.Server | null = null;
  private router = new Router();
  private sseManager = new SSEManager();
  private heartbeatInterval: NodeJS.Timeout | null = null;
  private host = 'localhost';
  /**
   * node_modules paths returned by a scan/analyze of this server process. The
   * clean endpoint only accepts these, so a request cannot name arbitrary paths.
   */
  private knownTargets = new Map<string, NodeModulesInfo>();

  constructor() {
    this.setupRoutes();
  }

  private setupRoutes(): void {
    this.router.addRoute('GET', '/api/health', this.handleHealth.bind(this));
    this.router.addRoute('GET', '/api/scan', this.handleScan.bind(this));
    this.router.addRoute('POST', '/api/analyze', this.handleAnalyze.bind(this));
    this.router.addRoute('POST', '/api/clean', this.handleClean.bind(this));
    this.router.addRoute('GET', '/api/projects', this.handleProjects.bind(this));
    this.router.addRoute('GET', '/api/events', this.handleSSE.bind(this));

    // Use __dirname to find web-ui relative to this file, works in both dev and production
    const publicDir = path.join(__dirname, '../../web-ui/public');
    this.router.addStaticRoute('/', publicDir);
  }

  addRoute(method: string, path: string, handler: RouteHandler): void {
    this.router.addRoute(method, path, handler);
  }

  addStaticRoute(prefix: string, directory: string): void {
    this.router.addStaticRoute(prefix, directory);
  }

  enableSSE(path: string): SSEManager {
    this.router.addRoute('GET', path, (_req: RouteRequest, res: RouteResponse) => {
      const clientId = Math.random().toString(36).substring(7);
      this.sseManager.addClient(clientId, res);
    });

    return this.sseManager;
  }

  /** Starts the server. It binds to `host` only (default: localhost, not all interfaces). */
  async start(port: number = 3000, host: string = 'localhost'): Promise<void> {
    this.host = host;
    return new Promise((resolve, reject) => {
      this.server = http.createServer((req, res) => {
        const rejection = this.checkRequest(req);
        if (rejection) {
          res.writeHead(rejection.status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: rejection.message }));
          return;
        }
        this.router.handle(req, res).catch((error: Error) => {
          if (!res.headersSent) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
          }
          res.end(JSON.stringify({ success: false, error: error.message }));
        });
      });

      this.server.listen(port, host, () => {
        this.heartbeatInterval = this.sseManager.startHeartbeat();
        this.heartbeatInterval.unref();
        resolve();
      });

      this.server.on('error', (error: NodeJS.ErrnoException) => {
        if (error.code === 'EADDRINUSE') {
          console.error(`Port ${port} is already in use`);
        } else {
          console.error('Server error:', error);
        }
        reject(error);
      });
    });
  }

  /** Address the server is listening on (null when stopped). */
  address(): ReturnType<http.Server['address']> {
    return this.server ? this.server.address() : null;
  }

  /**
   * Blocks cross-site and DNS-rebinding requests: the Host header must name a
   * loopback address (or the configured host), a browser Origin must match it,
   * and state-changing requests must be JSON (which browsers cannot send
   * cross-origin without a CORS preflight this server never grants).
   */
  private checkRequest(req: http.IncomingMessage): { status: number; message: string } | null {
    const hostHeader = req.headers.host || '';
    let hostname: string;
    try {
      hostname = new URL(`http://${hostHeader}`).hostname.replace(/^\[|\]$/g, '').toLowerCase();
    } catch {
      return { status: 400, message: 'Invalid Host header' };
    }
    const allowedHosts = new Set([
      'localhost',
      '127.0.0.1',
      '::1',
      this.host.replace(/^\[|\]$/g, '').toLowerCase(),
    ]);
    if (!allowedHosts.has(hostname)) {
      return { status: 403, message: 'Host not allowed' };
    }

    const origin = req.headers.origin;
    if (origin && origin !== `http://${hostHeader}`) {
      return { status: 403, message: 'Cross-origin requests are not allowed' };
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const contentType = String(req.headers['content-type'] || '');
      if (!contentType.toLowerCase().startsWith('application/json')) {
        return { status: 415, message: 'Content-Type must be application/json' };
      }
    }
    return null;
  }

  private remember(results: NodeModulesInfo[]): void {
    for (const info of results) {
      this.knownTargets.set(path.resolve(info.path), info);
    }
  }

  stop(): Promise<void> {
    return new Promise((resolve) => {
      if (this.heartbeatInterval) {
        clearInterval(this.heartbeatInterval);
        this.heartbeatInterval = null;
      }

      if (this.server) {
        const server = this.server;
        // SSE streams are long-lived; close them so close() can complete.
        server.closeAllConnections?.();
        server.close(() => {
          this.server = null;
          resolve();
        });
      } else {
        resolve();
      }
    });
  }

  // eslint-disable-next-line @typescript-eslint/require-await -- route handlers are async by contract
  private async handleHealth(_req: RouteRequest, res: RouteResponse): Promise<void> {
    res.json({ status: 'ok', timestamp: Date.now(), version: packageVersion() });
  }

  private async handleScan(req: RouteRequest, res: RouteResponse): Promise<void> {
    const { scanner } = await import('../core/scanner');
    const targetPath = req.query.path || process.cwd();

    try {
      this.sseManager.broadcast('scan:start', { path: targetPath });

      const results = await scanner.scan(targetPath, {
        maxDepth: parseInt(req.query.depth as string) || 10,
        includeHidden: req.query.hidden === 'true',
      });
      this.remember(results);

      this.sseManager.broadcast('scan:complete', { count: results.length });

      res.json({ success: true, results });
    } catch (caught) {
      const error = caught as Error;
      this.sseManager.broadcast('scan:error', { error: error.message });
      res.status(500).json({ success: false, error: error.message });
    }
  }

  private async handleAnalyze(req: RouteRequest, res: RouteResponse): Promise<void> {
    const { scanner } = await import('../core/scanner');
    const { analyzer } = await import('../core/analyzer');

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as AnalyzeBody;
    const targetPath = typeof body.path === 'string' && body.path ? body.path : process.cwd();

    try {
      this.sseManager.broadcast('analyze:start', { path: targetPath });

      const scanResults = await scanner.scan(targetPath);
      this.remember(scanResults);

      this.sseManager.broadcast('analyze:scanning', { count: scanResults.length });

      const analysis = await analyzer.analyze(scanResults, {
        sizeThreshold: body.sizeThreshold,
        ageThreshold: body.ageThreshold,
        findDuplicates: body.findDuplicates !== false,
      });

      this.sseManager.broadcast('analyze:complete', {
        totalSize: analysis.statistics.totalSize,
        duplicates: analysis.duplicates?.totalDuplicates || 0,
      });

      res.json({ success: true, analysis });
    } catch (caught) {
      const error = caught as Error;
      this.sseManager.broadcast('analyze:error', { error: error.message });
      res.status(500).json({ success: false, error: error.message });
    }
  }

  private async handleClean(req: RouteRequest, res: RouteResponse): Promise<void> {
    const { cleaner } = await import('../core/cleaner');

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as CleanBody;
    if (
      !Array.isArray(body.targets) ||
      !body.targets.every((t: unknown) => typeof t === 'string')
    ) {
      res.status(400).json({ success: false, error: 'targets must be an array of paths' });
      return;
    }
    const requested: string[] = body.targets;

    const unknown = requested.filter((t: string) => !this.knownTargets.has(path.resolve(t)));
    if (unknown.length > 0) {
      res.status(400).json({
        success: false,
        error: 'Only node_modules directories returned by a scan can be cleaned',
        unknown,
      });
      return;
    }

    const targets: NodeModulesInfo[] = requested.map((t: string) =>
      this.knownTargets.get(path.resolve(t))!
    );
    // `force` is deliberately not accepted from HTTP requests.
    const options = {
      dryRun: body.dryRun === true,
      backup: body.backup === true,
    };

    try {
      this.sseManager.broadcast('clean:start', { count: targets.length });

      const result = await cleaner.clean(targets, options);
      for (const cleanedPath of result.cleaned) {
        this.knownTargets.delete(path.resolve(cleanedPath));
      }

      this.sseManager.broadcast('clean:complete', result);

      res.json({ success: result.failed.length === 0, result });
    } catch (caught) {
      const error = caught as Error;
      this.sseManager.broadcast('clean:error', { error: error.message });
      res.status(500).json({ success: false, error: error.message });
    }
  }

  private async handleProjects(req: RouteRequest, res: RouteResponse): Promise<void> {
    const { scanner } = await import('../core/scanner');
    const targetPath = req.query.path || process.cwd();

    try {
      const projects = await scanner.findAllProjects(targetPath);
      res.json({ success: true, projects });
    } catch (caught) {
      const error = caught as Error;
      res.status(500).json({ success: false, error: error.message });
    }
  }

  // eslint-disable-next-line @typescript-eslint/require-await -- route handlers are async by contract
  private async handleSSE(_req: RouteRequest, res: RouteResponse): Promise<void> {
    const clientId = Math.random().toString(36).substring(7);
    this.sseManager.addClient(clientId, res);

    this.sseManager.send(clientId, 'connected', { clientId });
  }
}

export const webServer = new WebServer();
