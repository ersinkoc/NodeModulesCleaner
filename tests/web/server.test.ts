import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs/promises';
import * as http from 'http';
import * as path from 'path';
import { WebServer } from '../../src/web/server';
import { TEST_FIXTURES_DIR } from '../setup';

interface Reply {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

function request(
  port: number,
  method: string,
  urlPath: string,
  headers: Record<string, string> = {},
  body?: string
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: urlPath, headers }, (res) => {
      let data = '';
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () =>
        resolve({ status: res.statusCode || 0, headers: res.headers, body: data })
      );
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

const json = (
  port: number,
  urlPath: string,
  payload: unknown,
  headers: Record<string, string> = {}
) =>
  request(
    port,
    'POST',
    urlPath,
    { 'Content-Type': 'application/json', ...headers },
    JSON.stringify(payload)
  );

const exists = (p: string) =>
  fs.lstat(p).then(
    () => true,
    () => false
  );

// The server only ever sees paths under a fresh TEST_FIXTURES_DIR subdirectory.
describe('WebServer', () => {
  let server: WebServer;
  let port: number;
  let root: string;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(TEST_FIXTURES_DIR, 'web-'));
    server = new WebServer();
    await server.start(0, '127.0.0.1');
    port = (server.address() as { port: number }).port;
  });

  afterEach(async () => {
    await server.stop();
  });

  async function project(name: string): Promise<string> {
    const nm = path.join(root, name, 'node_modules');
    await fs.mkdir(path.join(nm, 'dep'), { recursive: true });
    await fs.writeFile(path.join(root, name, 'package.json'), JSON.stringify({ name }));
    await fs.writeFile(
      path.join(nm, 'dep', 'package.json'),
      JSON.stringify({ name: 'dep', version: '1.0.0' })
    );
    return nm;
  }

  it('binds to the requested host only', () => {
    expect((server.address() as { address: string }).address).toBe('127.0.0.1');
  });

  it('serves health with the package version and the UI script', async () => {
    const health = await request(port, 'GET', '/api/health');
    expect(health.status).toBe(200);
    expect(JSON.parse(health.body).version).toMatch(/^\d+\.\d+\.\d+/);

    const app = await request(port, 'GET', '/app.js');
    expect(app.status).toBe(200);
    expect(app.headers['content-type']).toBe('application/javascript');
    expect(app.body).not.toMatch(/\.innerHTML\s*=/);
  });

  it('rejects foreign Host headers (DNS rebinding)', async () => {
    const res = await request(port, 'GET', '/api/health', { Host: 'evil.example' });
    expect(res.status).toBe(403);
  });

  it('rejects cross-origin requests', async () => {
    const res = await json(port, '/api/clean', { targets: [] }, { Origin: 'http://evil.example' });
    expect(res.status).toBe(403);
  });

  it('rejects non-JSON POSTs (no CSRF via HTML forms)', async () => {
    const dir = path.join(root, 'x');
    await fs.mkdir(dir);
    const res = await request(
      port,
      'POST',
      '/api/clean',
      { 'Content-Type': 'application/x-www-form-urlencoded' },
      'targets=x&force=1'
    );
    expect(res.status).toBe(415);
    expect(await exists(dir)).toBe(true);
  });

  it('only cleans paths returned by an earlier scan and never honours force', async () => {
    const nm = await project('app');
    const precious = path.join(root, 'precious');
    await fs.mkdir(precious);

    const before = await json(port, '/api/clean', { targets: [nm], force: true });
    expect(before.status).toBe(400);
    expect(await exists(nm)).toBe(true);

    const scan = await request(port, 'GET', `/api/scan?path=${encodeURIComponent(root)}`);
    expect(JSON.parse(scan.body).results).toHaveLength(1);

    const arbitrary = await json(port, '/api/clean', { targets: [precious], force: true });
    expect(arbitrary.status).toBe(400);
    expect(await exists(precious)).toBe(true);

    const notArray = await json(port, '/api/clean', { targets: nm });
    expect(notArray.status).toBe(400);

    const dry = await json(port, '/api/clean', { targets: [nm], dryRun: true });
    expect(JSON.parse(dry.body).result.wouldClean).toEqual([nm]);
    expect(await exists(nm)).toBe(true);

    const real = await json(port, '/api/clean', { targets: [nm] });
    expect(real.status).toBe(200);
    expect(JSON.parse(real.body).result.cleaned).toEqual([nm]);
    expect(await exists(nm)).toBe(false);

    // Once cleaned, a path is no longer accepted.
    const again = await json(port, '/api/clean', { targets: [nm] });
    expect(again.status).toBe(400);
  });

  it('analyze registers targets too', async () => {
    const nm = await project('app');
    const res = await json(port, '/api/analyze', { path: root });
    expect(JSON.parse(res.body).analysis.statistics.totalNodeModules).toBe(1);

    const dry = await json(port, '/api/clean', { targets: [nm], dryRun: true });
    expect(dry.status).toBe(200);
  });

  it('survives malformed JSON', async () => {
    const res = await request(
      port,
      'POST',
      '/api/analyze',
      { 'Content-Type': 'application/json' },
      '{not json'
    );
    expect(res.status).toBe(400);
    const health = await request(port, 'GET', '/api/health');
    expect(health.status).toBe(200);
  });

  it('lists projects', async () => {
    await project('app');
    const res = await request(port, 'GET', `/api/projects?path=${encodeURIComponent(root)}`);
    expect(JSON.parse(res.body).projects).toEqual([path.join(root, 'app')]);
  });

  it('streams events without a wildcard CORS header', async () => {
    const headers = await new Promise<http.IncomingHttpHeaders>((resolve, reject) => {
      const req = http.get({ host: '127.0.0.1', port, path: '/api/events' }, (res) => {
        resolve(res.headers);
        res.destroy();
      });
      req.on('error', reject);
    });
    expect(headers['content-type']).toBe('text/event-stream');
    expect(headers['access-control-allow-origin']).toBeUndefined();
  });

  it('does not serve files outside the UI directory', async () => {
    const res = await request(port, 'GET', '/../../package.json');
    expect([403, 404]).toContain(res.status);
    expect(res.body).not.toContain('"name": "@oxog/nmc"');
  });
});

describe('Router', () => {
  let server: WebServer;
  let port: number;

  beforeEach(async () => {
    server = new WebServer();
    server.addRoute('GET', '/api/items/:id', (req: any, res: any) =>
      res.json({ id: req.params.id, q: req.query.q })
    );
    server.addRoute('GET', '/api/go', (_req: any, res: any) => res.redirect('/'));
    server.addRoute('GET', '/api/html', (_req: any, res: any) =>
      res.setCookie('a', 'b').send('<p>x</p>')
    );
    server.addRoute('GET', '/api/throws', () => {
      throw new Error('boom');
    });
    await server.start(0, '127.0.0.1');
    port = (server.address() as { port: number }).port;
  });

  afterEach(() => server.stop());

  it('extracts route params and query strings', async () => {
    const res = await request(port, 'GET', '/api/items/42?q=x');
    expect(JSON.parse(res.body)).toEqual({ id: '42', q: 'x' });
  });

  it('supports redirect, cookies and html responses', async () => {
    expect((await request(port, 'GET', '/api/go')).status).toBe(302);
    const html = await request(port, 'GET', '/api/html');
    expect(html.headers['content-type']).toBe('text/html');
    expect(String(html.headers['set-cookie'])).toContain('HttpOnly');
  });

  it('turns handler errors into 500 responses', async () => {
    expect((await request(port, 'GET', '/api/throws')).status).toBe(500);
  });

  it('serves index.html for / and 404 for missing files', async () => {
    const index = await request(port, 'GET', '/');
    expect(index.status).toBe(200);
    expect(index.body).toContain('<script src="/app.js">');
    expect((await request(port, 'GET', '/missing.css')).status).toBe(404);
  });

  it('accepts a configured non-loopback host name in the Host header', async () => {
    const other = new WebServer();
    await other.start(0, '127.0.0.1');
    const otherPort = (other.address() as { port: number }).port;
    try {
      expect(
        (await request(otherPort, 'GET', '/api/health', { Host: `localhost:${otherPort}` })).status
      ).toBe(200);
      expect((await request(otherPort, 'GET', '/api/health', { Host: '[::1]' })).status).toBe(200);
    } finally {
      await other.stop();
    }
  });
});
