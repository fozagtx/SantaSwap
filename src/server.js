import http from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { loadConfig } from './config.js';
import { Store } from './store.js';
import { SantaEngine } from './engine.js';
import { Brain } from './brain.js';
import { LinqClient, verifyWebhook, parseInbound } from './linq.js';
import { makeHasher, redact, Mirror } from './privacy.js';
import { UserReporter } from './telemetry.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PAGE = readFileSync(join(ROOT, 'public', 'index.html'), 'utf8');

const E164 = /^\+[1-9]\d{7,14}$/;

export function formatPhone(e164) {
  const us = e164.match(/^\+1(\d{3})(\d{3})(\d{4})$/);
  return us ? `+1 (${us[1]}) ${us[2]}-${us[3]}` : e164;
}

function send(res, status, body, type) {
  res.writeHead(status, {
    'content-type': type,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
  });
  res.end(res.req.method === 'HEAD' ? undefined : body);
}

const json = (res, status, obj) => send(res, status, JSON.stringify(obj), 'application/json; charset=utf-8');

function readBody(req, limit) {
  return new Promise((resolveBody, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(Object.assign(new Error('body too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolveBody(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export function createApp(config = loadConfig(), deps = {}) {
  const fetchImpl = deps.fetchImpl || globalThis.fetch;
  const store = new Store({ file: config.dataFile });
  const engine = new SantaEngine(store);
  const webEngine = new SantaEngine(new Store({ maxEntries: 500 }));
  const brain = new Brain(config.nebius, { fetchImpl });
  const linq = new LinqClient(config.linq, { fetchImpl });
  const reporter = new UserReporter(config.ms, { fetchImpl });
  const hash = makeHasher(config.personHashSecret);
  const mirror = new Mirror(5);
  const seenEvents = new Map();
  const rate = new Map();
  const pending = new Set();
  const startedAt = Date.now();

  if (!config.personHashSecret) console.warn('[santaswap] PERSON_HASH_SECRET is not set; who-is-who resets on restart.');
  const phone = config.linq.phone && E164.test(config.linq.phone) ? config.linq.phone : null;
  if (config.linq.phone && !phone) console.warn('[santaswap] LINQ_PHONE_E164 is not a valid E.164 number; hiding the text button.');
  const page = PAGE
    .replaceAll('{{SMS_HREF}}', phone ? `sms:${phone}?&body=START` : '#try')
    .replaceAll('{{PHONE_DISPLAY}}', phone ? formatPhone(phone) : 'Number coming soon')
    .replaceAll('{{PHONE_STATE}}', phone ? 'ready' : 'pending');

  function limited(ip) {
    const now = Date.now();
    const entry = rate.get(ip);
    if (!entry || entry.resetAt < now) {
      rate.set(ip, { count: 1, resetAt: now + 60_000 });
      if (rate.size > 10_000) rate.clear();
      return false;
    }
    entry.count += 1;
    return entry.count > 20;
  }

  function rememberEvent(id) {
    if (seenEvents.has(id)) return false;
    seenEvents.set(id, Date.now());
    if (seenEvents.size > 5000) {
      const cutoff = Date.now() - 2 * 60 * 60 * 1000;
      for (const [k, t] of seenEvents) if (t < cutoff) seenEvents.delete(k);
    }
    return true;
  }

  async function processInbound(msg, receivedAt) {
    const sender = hash(msg.sender);
    const ctx = { chatId: `linq:${msg.chatId}`, isGroup: msg.isGroup, sender };
    const reported = reporter.report(sender);
    const intent = await brain.understand(msg.text, { isGroup: msg.isGroup });
    const reply = engine.handle(ctx, intent);
    const sent = reply ? await linq.sendText(msg.chatId, reply) : null;
    if (sent && !sent.ok) console.error('[linq] send failed:', sent.status, sent.error);
    const names = engine.namesIn(ctx.chatId);
    mirror.push({
      at: new Date().toISOString(),
      chat: `c_${hash(`chat:${msg.chatId}`).slice(2, 8)}`,
      group: msg.isGroup,
      in: redact(msg.text, names),
      out: reply ? redact(reply, names) : null,
      intent: intent.intent,
      replyMs: Math.round(performance.now() - receivedAt),
      delivered: reply ? !!sent?.ok : null,
      brain: intent.brain,
    });
    await reported;
  }

  async function onWebhook(req, res) {
    const receivedAt = performance.now();
    const raw = (await readBody(req, 1_000_000)).toString('utf8');
    const check = verifyWebhook(config.linq.webhookSecret, raw, req.headers);
    if (!check.ok) return json(res, 401, { ok: false, error: check.reason });
    let event;
    try {
      event = JSON.parse(raw);
    } catch {
      return json(res, 400, { ok: false, error: 'invalid JSON' });
    }
    const eventId = event.event_id || req.headers['webhook-id'];
    if (!rememberEvent(eventId)) return json(res, 200, { ok: true, duplicate: true });
    json(res, 200, { ok: true });
    const msg = parseInbound(event);
    if (!msg?.chatId || !msg.sender || !msg.text) return;
    const job = processInbound(msg, receivedAt)
      .catch((err) => console.error('[webhook] processing failed:', err))
      .finally(() => pending.delete(job));
    pending.add(job);
  }

  async function onBrain(req, res) {
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    if (limited(ip)) return json(res, 429, { error: 'Slow down a little and try again in a minute.' });
    let body;
    try {
      body = JSON.parse((await readBody(req, 10_000)).toString('utf8') || '{}');
    } catch {
      return json(res, 400, { error: 'Send JSON like {"text": "Ana, Ben, Cara"}' });
    }
    const text = String(body.text ?? '').trim().slice(0, 500);
    if (!text) return json(res, 400, { error: 'text is required' });
    const session = /^[A-Za-z0-9_-]{6,64}$/.test(body.session || '') ? body.session : 'demo';
    const t0 = performance.now();
    const intent = await brain.understand(text, { isGroup: false });
    const reply = webEngine.handle({ chatId: `web:${session}`, isGroup: false, sender: `web:${session}` }, intent);
    return json(res, 200, {
      reply,
      intent: intent.intent,
      brain: intent.brain,
      replyMs: Math.round(performance.now() - t0),
    });
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const route = `${req.method === 'HEAD' ? 'GET' : req.method} ${url.pathname}`;
    try {
      switch (route) {
        case 'GET /':
          return send(res, 200, page, 'text/html; charset=utf-8');
        case 'GET /api/health':
          return json(res, 200, {
            ok: true,
            service: 'santaswap',
            uptimeSec: Math.round((Date.now() - startedAt) / 1000),
            imessage: { number: !!phone, webhookVerified: !!config.linq.webhookSecret, sending: linq.ready },
            brain: brain.modelReady ? { engine: 'nebius', model: config.nebius.model } : { engine: 'rules' },
          });
        case 'GET /api/turns':
          return json(res, 200, {
            note: 'Last 5 iMessage turns. Phone numbers, emails and names are masked.',
            turns: mirror.list(),
          });
        case 'POST /api/brain':
          return await onBrain(req, res);
        case 'POST /webhooks/linq':
          return await onWebhook(req, res);
        case 'GET /favicon.ico':
          res.writeHead(204);
          return res.end();
        default:
          return json(res, 404, { error: 'not found' });
      }
    } catch (err) {
      if (res.headersSent) return undefined;
      if (err.status === 413) return json(res, 413, { error: 'request too large' });
      console.error('[server] error:', err);
      return json(res, 500, { error: 'something went wrong' });
    }
  });

  // Tests wait for background webhook work with this.
  server.idle = () => Promise.all([...pending]);
  server.store = store;
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const config = loadConfig();
  const server = createApp(config);
  server.listen(config.port, () => console.log(`[santaswap] listening on :${config.port}`));
  const stop = () => {
    server.store.flush();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
