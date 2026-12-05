import zlib from 'node:zlib';

// CAL-5: MergeDelta's static server (CAL-4 copy) with an opt-in Brotli switch (opts.brotli). Copied server M, copied from packages/action/src/localBuild.ts at
// shipguard main 985420e (startStaticServer + contentTypeOf). Only TypeScript annotations were removed.

export async function startStaticServer(opts) {
  const http = await import('node:http');
  const fs = await import('node:fs/promises');
  const path = await import('node:path');
  const root = path.resolve(opts.root);
  const server = http.createServer((req, res) => {
    const send = (status, body, type) => {
      // CAL-5 arm C: the only change to the copied server. Brotli (Node zlib, default quality 11)
      // for text types when the client accepts br; images and other types are sent unchanged.
      if (opts.brotli && /\bbr\b/.test(String(req.headers['accept-encoding'] ?? ''))
          && /^(text\/html|text\/css|application\/javascript|application\/json|image\/svg\+xml|text\/plain)/.test(type)) {
        const zipped = zlib.brotliCompressSync(typeof body === 'string' ? Buffer.from(body) : body);
        res.writeHead(status, { 'Content-Type': type, 'Content-Length': zipped.length, 'Content-Encoding': 'br', Vary: 'Accept-Encoding' });
        res.end(req.method === 'HEAD' ? undefined : zipped);
        return;
      }
      res.writeHead(status, { 'Content-Type': type, 'Content-Length': typeof body === 'string' ? Buffer.byteLength(body) : body.length });
      res.end(req.method === 'HEAD' ? undefined : body);
    };
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://127.0.0.1').pathname);
    } catch {
      send(400, 'bad request', 'text/plain; charset=utf-8');
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      send(405, 'method not allowed', 'text/plain; charset=utf-8');
      return;
    }
    const stripped = pathname.replace(/^\/+/, '');
    const rel = stripped === '' || stripped.endsWith('/') ? `${stripped}index.html` : stripped;
    if (rel.split('/').includes('..') || pathname.includes('\\') || pathname.includes('\0')) {
      send(404, 'not found', 'text/plain; charset=utf-8');
      return;
    }
    const file = path.resolve(root, rel);
    if (!file.startsWith(root + path.sep)) {
      send(404, 'not found', 'text/plain; charset=utf-8');
      return;
    }
    // a directory without a trailing slash (EISDIR) or a missing file is a plain 404: no listing
    fs.readFile(file).then(
      (body) => send(200, body, contentTypeOf(file)),
      () => send(404, 'not found', 'text/plain; charset=utf-8'),
    );
  });
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ port, stop: () => server.close() });
    });
  });
}

export function contentTypeOf(name) {
  const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
  const map = {
    html: 'text/html; charset=utf-8',
    htm: 'text/html; charset=utf-8',
    js: 'application/javascript',
    mjs: 'application/javascript',
    css: 'text/css; charset=utf-8',
    json: 'application/json',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    gif: 'image/gif',
    svg: 'image/svg+xml',
    webp: 'image/webp',
    avif: 'image/avif',
    ico: 'image/x-icon',
    woff: 'font/woff',
    woff2: 'font/woff2',
    ttf: 'font/ttf',
    otf: 'font/otf',
    txt: 'text/plain; charset=utf-8',
    map: 'application/json',
    webmanifest: 'application/manifest+json',
    xml: 'application/xml',
    pdf: 'application/pdf',
    wasm: 'application/wasm',
  };
  return map[ext] ?? 'application/octet-stream';
}
