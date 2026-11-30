// A static server for the production build of the reference app (ADR 0010): the end-to-end tests
// in `fixtures/shop-e2e` use it, and so can a later script of the repository, such as the one
// that runs Lighthouse. Node runs it as it is, so it uses erasable syntax only.

import { readFile, stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, resolve, sep } from 'node:path';

/** The media type of each kind of file that an Angular build holds. */
const TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

/** A running server: its origin, such as `http://127.0.0.1:52345`, and a way to stop it. */
export interface StaticServer {
  readonly origin: string;
  close(): Promise<void>;
}

/**
 * The file that answers `path`: the file of the folder that it names, or the app's `index.html`
 * for any other path, such as `/cart/added`, which the app's router then reads. A path that leads
 * out of the folder gets `index.html` too. A symlink inside the folder is followed, wherever it
 * leads: a build holds none, so a script that serves another folder must trust its content.
 */
async function fileFor(root: string, path: string): Promise<string> {
  const index = join(root, 'index.html');
  let pathname: string;
  try {
    pathname = decodeURIComponent(new URL(path, 'http://localhost').pathname);
  } catch {
    return index;
  }
  const file = resolve(root, `.${pathname}`);
  if (!file.startsWith(root + sep)) return index;
  try {
    return (await stat(file)).isFile() ? file : index;
  } catch {
    return index;
  }
}

async function respond(root: string, request: IncomingMessage, response: ServerResponse) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { allow: 'GET, HEAD' }).end();
    return;
  }
  const file = await fileFor(root, request.url ?? '/');
  const body = await readFile(file);
  response.writeHead(200, {
    'content-type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
    'content-length': body.length,
    'cache-control': 'no-store',
  });
  response.end(request.method === 'HEAD' ? undefined : body);
}

/**
 * Serves the files of `folder` on 127.0.0.1, at a port that the system chooses, so that it never
 * clashes with a development server or with another run, as a single-page app needs: a path that
 * names no file gets `index.html`. It fails at once when the folder holds
 * no `index.html`, as when the app was not built.
 */
export async function serveStatic(folder: string): Promise<StaticServer> {
  const root = resolve(folder);
  const index = join(root, 'index.html');
  if (!(await stat(index).catch(() => null))?.isFile()) {
    throw new Error(`${index} does not exist: build the app first`);
  }
  const server = createServer((request, response) => {
    respond(root, request, response).catch(() => {
      if (!response.headersSent) response.writeHead(500);
      response.end();
    });
  });
  await new Promise<void>((done, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', () => {
      done();
    });
  });
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${String(port)}`,
    close: () =>
      new Promise<void>((done, fail) => {
        server.close((error) => {
          if (error === undefined) done();
          else fail(error);
        });
        server.closeAllConnections();
      }),
  };
}
