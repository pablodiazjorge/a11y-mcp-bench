import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { serveStatic, type StaticServer } from './static-server.ts';

let folder: string;
let server: StaticServer;

beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), 'static-server-'));
  writeFileSync(join(folder, 'index.html'), '<title>app</title>');
  writeFileSync(join(folder, 'main.js'), 'export {};');
  mkdirSync(join(folder, 'images'));
  writeFileSync(join(folder, 'images', 'shirt.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  writeFileSync(join(folder, 'data.bin'), 'raw');
  server = await serveStatic(folder);
});

afterAll(async () => {
  await server.close();
  rmSync(folder, { recursive: true, force: true });
});

/** A request with the path as written, which `fetch` would normalize first. */
function send(
  path: string,
  method = 'GET',
): Promise<{ status: number; type: string | undefined; body: string }> {
  return new Promise((done, fail) => {
    const sent = request(`${server.origin}${path}`, { method }, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk: string) => (body += chunk));
      response.on('end', () => {
        done({ status: response.statusCode ?? 0, type: response.headers['content-type'], body });
      });
    });
    sent.on('error', fail);
    sent.end();
  });
}

describe('serveStatic', () => {
  it('listens on 127.0.0.1, at a port that the system chose', () => {
    expect(server.origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  });

  it.each([
    ['/', 'text/html; charset=utf-8', '<title>app</title>'],
    ['/main.js', 'text/javascript; charset=utf-8', 'export {};'],
    ['/images/shirt.svg', 'image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg"/>'],
    ['/data.bin', 'application/octet-stream', 'raw'],
  ])('serves %s with its media type', async (path, type, body) => {
    expect(await send(path)).toEqual({ status: 200, type, body });
  });

  it.each(['/cart/added', '/catalog?category=shoes', '/images/missing.svg', '/images'])(
    'answers %s, which names no file, with index.html',
    async (path) => {
      expect(await send(path)).toEqual({
        status: 200,
        type: 'text/html; charset=utf-8',
        body: '<title>app</title>',
      });
    },
  );

  it.each(['/../secret.txt', '/%2e%2e/secret.txt', '/images/%2e%2e%2f%2e%2e%2fsecret.txt', '/%E0'])(
    'keeps %s inside its folder',
    async (path) => {
      expect((await send(path)).body).toBe('<title>app</title>');
    },
  );

  it('answers HEAD with no body, and refuses a write', async () => {
    expect(await send('/main.js', 'HEAD')).toMatchObject({ status: 200, body: '' });
    expect((await send('/', 'POST')).status).toBe(405);
  });

  it('fails at once on a folder with no index.html, as an app not built', async () => {
    const empty = mkdtempSync(join(tmpdir(), 'static-server-empty-'));
    try {
      await expect(serveStatic(empty)).rejects.toThrow(/build the app first/);
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });
});
