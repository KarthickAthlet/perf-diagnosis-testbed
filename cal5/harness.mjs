// CAL-5 harness (the CAL-4 harness, arms U/C): MergeDelta's server without (U) or with (C) Brotli,
// always MergeDelta's invocation. Plan: shipguard docs/calibration/PLAN-CAL-5-COMPRESSION.md.
// (CAL-4 header follows.)
// CAL-4 harness: one job = one cell (server S × invocation I) on the unchanged page.
// Plan: shipguard docs/calibration/PLAN-CAL-4-LCP-LEVELS.md. Prints one "CAL4 " + JSON line per
// record to stdout (job, runs, requests); the collection machine reads them from the job log.
//
// usage: node cal4/harness.mjs <cell>   cell = MM | ML | LM | LL (server first, invocation second)
import http from 'node:http';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const cell = process.argv[2];
if (!/^[UC]$/.test(cell ?? '')) throw new Error(`arm must be U or C (got ${cell})`);
const S = 'M'; const I = 'M'; const BROTLI = cell === 'C';
const SITE = resolve('site');
const LHCI_DIR = process.env.CAL4_LHCI_DIR; // a directory where @lhci/cli@0.16.1 is installed
const CHROME_PATH = process.env.CHROME_PATH;
if (!CHROME_PATH) throw new Error('CHROME_PATH must be set (both invocations use it).');
const emit = (kind, obj) => process.stdout.write(`CAL4 ${JSON.stringify({ kind, cell, ...obj })}\n`);
const now = () => Date.now();

// ---- page checksum (site/ must be byte-identical in every cell) ----
async function siteSha() {
  const h = createHash('sha256');
  async function walk(dir) {
    for (const name of (await readdir(dir)).sort()) {
      const p = join(dir, name);
      if ((await stat(p)).isDirectory()) await walk(p);
      else h.update(p.slice(SITE.length)).update('\0').update(await readFile(p)).update('\0');
    }
  }
  await walk(SITE);
  return h.digest('hex');
}

// ---- server-side request log: captured by wrapping http.createServer, identical for both servers ----
const requests = [];
let connSeq = 0;
const origCreateServer = http.createServer;
http.createServer = function patched(...args) {
  const server = origCreateServer.apply(this, args);
  server.on('connection', (socket) => {
    socket.__cal4 = { id: ++connSeq, opened: now(), served: 0 };
  });
  server.on('request', (req, res) => {
    const sock = req.socket;
    const meta = sock.__cal4 ?? { id: -1, served: 0 };
    const rec = {
      t: now(), method: req.method, path: req.url, connId: meta.id, reused: meta.served > 0,
      connOpened: meta.opened ?? null, status: null, contentEncoding: null, contentType: null,
      firstByteMs: null, bytesWritten: null, doneMs: null,
    };
    meta.served += 1;
    const startBytes = sock.bytesWritten;
    const markFirst = () => { if (rec.firstByteMs === null) rec.firstByteMs = now() - rec.t; };
    // headers passed to writeHead(status, headers) aren't visible to getHeader(): capture them here
    const owh = res.writeHead.bind(res);
    res.writeHead = (st, ...a) => {
      const h = a.find((x) => x && typeof x === 'object' && !Array.isArray(x));
      if (h) for (const [k, v] of Object.entries(h)) rec[`h_${k.toLowerCase()}`] = v;
      return owh(st, ...a);
    };
    const ow = res.write.bind(res);
    const oe = res.end.bind(res);
    res.write = (...a) => { markFirst(); return ow(...a); };
    res.end = (...a) => { markFirst(); return oe(...a); };
    res.on('finish', () => {
      rec.status = res.statusCode;
      rec.contentEncoding = res.getHeader('content-encoding') ?? rec['h_content-encoding'] ?? null;
      rec.contentType = res.getHeader('content-type') ?? rec['h_content-type'] ?? null;
      for (const k of Object.keys(rec)) if (k.startsWith('h_')) delete rec[k];
      rec.bytesWritten = sock.bytesWritten - startBytes;
      rec.doneMs = now() - rec.t;
    });
    requests.push(rec);
  });
  return server;
};
// make `import('node:http')` (used by server M) see the wrapped createServer too
syncBuiltinESMExports();

async function startServer() {
  if (S === 'M') {
    const { startStaticServer } = await import('./md-static-server.mjs');
    const s = await startStaticServer({ root: SITE, brotli: BROTLI });
    return { port: s.port, stop: async () => s.stop() };
  }
  const require = createRequire(join(LHCI_DIR, 'package.json'));
  const FallbackServer = require('@lhci/cli/src/collect/fallback-server.js');
  const s = new FallbackServer(SITE, false);
  await s.listen();
  return { port: s.port, stop: () => s.close() };
}

function run(cmd, args, env) {
  return new Promise((res, rej) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, ...env } });
    let err = '';
    child.stderr.on('data', (c) => { err = (err + c).slice(-4000); });
    const timer = setTimeout(() => { child.kill('SIGKILL'); rej(new Error(`timeout: ${cmd} ${args.join(' ')}`)); }, 300_000);
    child.on('error', (e) => { clearTimeout(timer); rej(e); });
    child.on('close', (code) => { clearTimeout(timer); code === 0 ? res() : rej(new Error(`${cmd} exited ${code}: ${err.trim().slice(-800)}`)); });
  });
}

// Invocation M: MergeDelta's exact command line (action v1.5.1 main.ts runLighthouse), one
// discarded warm-up, then 3 runs. Returns the LHRs with their process windows.
async function invokeM(url) {
  const out = [];
  for (let k = -1; k < 3; k++) {
    const dir = await mkdtemp(join(tmpdir(), 'cal4-'));
    const outPath = join(dir, 'report.json');
    const start = now();
    let lhr = null; let error = null;
    try {
      await run('npx', ['--yes', 'lighthouse@13.6.0', url, '--output=json', `--output-path=${outPath}`, '--save-assets',
        '--chrome-flags=--headless=new --no-sandbox', '--only-categories=performance'], {});
      lhr = JSON.parse(await readFile(outPath, 'utf8'));
    } catch (e) { error = String(e.message ?? e).slice(0, 500); }
    await rm(dir, { recursive: true, force: true }).catch(() => {});
    out.push({ index: k, warmup: k < 0, start, end: now(), lhr, error });
  }
  return out;
}

// Invocation L: `lhci collect` against the already-running server (no --staticDistDir).
async function invokeL(url) {
  const start = now();
  let error = null;
  try {
    await run(join(LHCI_DIR, 'node_modules', '.bin', 'lhci'), ['collect', `--url=${url}`, '--numberOfRuns=3'], {});
  } catch (e) { error = String(e.message ?? e).slice(0, 500); }
  const end = now();
  const lhrs = [];
  try {
    const d = join(process.cwd(), '.lighthouseci');
    for (const f of (await readdir(d)).filter((x) => /^lhr-.*\.json$/.test(x))) lhrs.push(JSON.parse(await readFile(join(d, f), 'utf8')));
  } catch { /* none */ }
  lhrs.sort((a, b) => Date.parse(a.fetchTime) - Date.parse(b.fetchTime));
  const out = lhrs.map((lhr, i) => ({ index: i, warmup: false, start: null, end: null, lhr, error: null }));
  if (out.length < 3) out.push(...Array.from({ length: 3 - out.length }, (_, i) => ({ index: out.length + i, warmup: false, start: null, end: null, lhr: null, error: error ?? 'missing report' })));
  return { runs: out, start, end, error };
}

function runFields(lhr, origin) {
  if (!lhr) return null;
  const a = lhr.audits ?? {};
  const metrics = a.metrics?.details?.items?.[0] ?? {};
  // Lighthouse 13.6: the LCP element is the `node` item of lcp-breakdown-insight (as MergeDelta reads it)
  const bd = a['lcp-breakdown-insight']?.details?.items ?? [];
  const elItem = bd.find((it) => it && typeof it.selector === 'string') ?? null;
  const subparts = Object.fromEntries((bd.find((it) => it && Array.isArray(it.items))?.items ?? []).map((x) => [x.subpart, x.duration]));
  const reqs = a['network-requests']?.details?.items ?? [];
  const hero = reqs.find((r) => String(r.url).endsWith('/hero-small.jpg')) ?? null;
  const doc = reqs.find((r) => r.url === origin + '/' || r.resourceType === 'Document') ?? null;
  const cs = lhr.configSettings ?? {};
  return {
    lighthouseVersion: lhr.lighthouseVersion, fetchTime: lhr.fetchTime, finalUrl: lhr.finalDisplayedUrl ?? lhr.finalUrl,
    chrome: lhr.environment?.hostUserAgent ?? null,
    settings: { formFactor: cs.formFactor, throttlingMethod: cs.throttlingMethod, throttling: cs.throttling,
      screenEmulation: cs.screenEmulation, onlyCategories: cs.onlyCategories ?? null },
    simulated: { lcp: a['largest-contentful-paint']?.numericValue ?? null, fcp: a['first-contentful-paint']?.numericValue ?? null },
    observed: { lcp: metrics.observedLargestContentfulPaint ?? null, fcp: metrics.observedFirstContentfulPaint ?? null },
    lcpElement: elItem ? { selector: elItem.selector ?? null, label: elItem.nodeLabel ?? null } : null,
    lcpBreakdown: subparts,
    hero: hero ? { transferSize: hero.transferSize, resourceSize: hero.resourceSize, networkRequestTime: hero.networkRequestTime,
      networkEndTime: hero.networkEndTime, priority: hero.priority, protocol: hero.protocol } : null,
    document: doc ? { transferSize: doc.transferSize, networkRequestTime: doc.networkRequestTime,
      responseHeadersEndTime: doc.responseHeadersEndTime ?? null, networkEndTime: doc.networkEndTime } : null,
    lhTtfbMs: a['server-response-time']?.numericValue ?? null,
  };
}

const jobStart = now();
const sha = await siteSha();
const server = await startServer();
const origin = `http://127.0.0.1:${server.port}`;
const url = `${origin}/`;
let runs; let invokeError = null;
if (I === 'M') runs = await invokeM(url);
else { const r = await invokeL(url); runs = r.runs; invokeError = r.error; }
await server.stop();

// Assign each server request to a run: by the run's process window (I = M), else by the
// reports' fetchTime order (I = L: run k = [fetchTime_k, fetchTime_k+1)).
const bounds = runs.map((r, i) => {
  const s = r.start ?? (r.lhr ? Date.parse(r.lhr.fetchTime) : null);
  const next = runs[i + 1];
  const e = r.end ?? (next?.lhr ? Date.parse(next.lhr.fetchTime) : Infinity);
  return { s, e };
});
for (const q of requests) {
  const k = bounds.findIndex((b) => b.s !== null && q.t >= b.s && q.t < b.e);
  q.run = k === -1 ? null : runs[k].index;
}

emit('job', {
  server: S, invocation: I, brotli: BROTLI, siteSha256: sha, chromePath: CHROME_PATH, start: jobStart, end: now(),
  runnerImage: `${process.env.ImageOS ?? '?'}/${process.env.ImageVersion ?? '?'}`, invokeError,
  gapsMs: runs.slice(1).map((r, i) => (r.start && runs[i].end ? r.start - runs[i].end : null)),
});
for (const r of runs) emit('run', { index: r.index, warmup: r.warmup, start: r.start, end: r.end, error: r.error, ...(runFields(r.lhr, origin) ?? { missing: true }) });
for (const q of requests) emit('request', q);
