import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { createApp } from '../src/server.js';
import { loadConfig } from '../src/config.js';
import { signWebhook } from '../src/linq.js';

const secret = `whsec_${randomBytes(24).toString('base64')}`;
const calls = { linq: [], ingest: [], nebius: [] };
let mock;
let app;
let base;

function listen(server) {
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${server.address().port}`)));
}

before(async () => {
  // Stand-ins for the Linq API, the Merry Shipmas user ingest and Nebius Token Factory.
  mock = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const entry = { url: req.url, headers: req.headers, body: body ? JSON.parse(body) : null };
      res.setHeader('content-type', 'application/json');
      if (req.url.startsWith('/v3/chats/')) {
        calls.linq.push(entry);
        return res.end('{"id":"m1"}');
      }
      if (req.url === '/ingest') {
        calls.ingest.push(entry);
        return res.end('{"ok":true}');
      }
      if (req.url === '/nebius/chat/completions') {
        calls.nebius.push(entry);
        return res.end(JSON.stringify({
          model: entry.body.model,
          choices: [{ message: { content: '{"intent":"add","names":["Ana","Ben","Cara"]}' } }],
          usage: { completion_tokens: 18 },
        }));
      }
      res.statusCode = 404;
      return res.end('{}');
    });
  });
  const mockBase = await listen(mock);

  app = createApp(loadConfig({
    LINQ_API_KEY: 'test-linq-key',
    LINQ_WEBHOOK_SECRET: secret,
    LINQ_PHONE_E164: '+14155550123',
    LINQ_BASE_URL: `${mockBase}/v3`,
    PERSON_HASH_SECRET: 'test-hash-secret',
    MS_INGEST_KEY: 'test-ingest-key',
    MS_PROJECT_ID: 'santa-swap',
    MS_INGEST_URL: `${mockBase}/ingest`,
  }));
  base = await listen(app);

  app.nebiusApp = createApp(loadConfig({
    NEBIUS_API_KEY: 'test-nebius-key',
    NEBIUS_MODEL_ID: 'test-model',
    NEBIUS_BASE_URL: `${mockBase}/nebius`,
  }));
  app.nebiusBase = await listen(app.nebiusApp);
});

after(() => {
  app.close();
  app.nebiusApp.close();
  mock.close();
});

function inbound(eventId, text, { chatId = 'chat-test', from = '+12025559876', isGroup = false } = {}) {
  return JSON.stringify({
    api_version: 'v3',
    webhook_version: '2026-02-03',
    event_type: 'message.received',
    event_id: eventId,
    created_at: new Date().toISOString(),
    data: {
      chat: { id: chatId, is_group: isGroup },
      id: `msg-${eventId}`,
      direction: 'inbound',
      sender_handle: { handle: from, is_me: false },
      parts: [{ type: 'text', value: text }],
    },
  });
}

async function deliver(body, { sign = true, id = 'wh_' + randomBytes(4).toString('hex') } = {}) {
  const ts = Math.floor(Date.now() / 1000);
  const headers = { 'content-type': 'application/json' };
  if (sign) Object.assign(headers, { 'webhook-id': id, 'webhook-timestamp': String(ts), 'webhook-signature': signWebhook(secret, id, ts, body) });
  const r = await fetch(`${base}/webhooks/linq`, { method: 'POST', headers, body });
  await app.idle();
  return r;
}

test('companion page and health answer 200 with no login', async () => {
  let r = await fetch(`${base}/`);
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.ok(html.includes('href="sms:+14155550123?&amp;body=START"') || html.includes('href="sms:+14155550123?&body=START"'));
  assert.ok(html.includes('+1 (415) 555-0123'));
  r = await fetch(`${base}/api/health`);
  assert.equal(r.status, 200);
  const health = await r.json();
  assert.equal(health.ok, true);
  assert.deepEqual(health.imessage, { number: true, webhookVerified: true, sending: true });
});

test('unsigned webhook is rejected', async () => {
  const r = await deliver(inbound('evt-bad', 'draw'), { sign: false });
  assert.equal(r.status, 401);
  assert.equal(calls.linq.length, 0);
});

test('three made-up names over iMessage come back as a draw in the same chat', async () => {
  let r = await deliver(inbound('evt-1', 'Ana, Ben, Cara'));
  assert.equal(r.status, 200);
  assert.equal(calls.linq.length, 1);
  assert.equal(calls.linq[0].url, '/v3/chats/chat-test/messages');
  assert.equal(calls.linq[0].headers.authorization, 'Bearer test-linq-key');
  assert.match(calls.linq[0].body.message.parts[0].value, /Added Ana, Ben and Cara/);

  r = await deliver(inbound('evt-2', 'draw'));
  assert.equal(r.status, 200);
  assert.equal(calls.linq.length, 2);
  assert.match(calls.linq[1].body.message.parts[0].value, /Names drawn for 3 people!/);

  // Linq can deliver the same event twice. We answer once.
  r = await deliver(inbound('evt-2', 'draw'));
  assert.deepEqual(await r.json(), { ok: true, duplicate: true });
  assert.equal(calls.linq.length, 2);
});

test('the real user is reported once, as a hash only', () => {
  assert.equal(calls.ingest.length, 1);
  const { headers, body } = calls.ingest[0];
  assert.equal(headers['x-ms-ingest-key'], 'test-ingest-key');
  assert.equal(body.project_id, 'santa-swap');
  assert.equal(body.channel, 'linq');
  assert.match(body.hashed_person_id, /^u_[0-9a-f]{24}$/);
  assert.ok(!JSON.stringify(body).includes('2025559876'));
});

test('mirror shows the last turns with names and numbers masked', async () => {
  await deliver(inbound('evt-3', 'my number is +1 202 555 0199, Ana here'));
  const { turns } = await (await fetch(`${base}/api/turns`)).json();
  assert.equal(turns.length, 3);
  const all = JSON.stringify(turns);
  assert.ok(!all.includes('555'));
  assert.ok(!/\bAna\b|\bBen\b|\bCara\b/.test(all));
  assert.ok(all.includes('A•••'));
  assert.equal(turns[1].intent, 'draw');
  assert.equal(turns[1].delivered, true);
});

test('web tester runs the same brain without touching iMessage users', async () => {
  const ingestBefore = calls.ingest.length;
  const r = await fetch(`${base}/api/brain`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text: 'Ana, Ben, Cara', session: 'test-session-1' }),
  });
  assert.equal(r.status, 200);
  const data = await r.json();
  assert.match(data.reply, /Added Ana, Ben and Cara/);
  assert.equal(data.brain.engine, 'rules');
  assert.equal(calls.ingest.length, ingestBefore);
});

test('with Nebius configured, the model reads the message and the badge shows real numbers', async () => {
  const r = await fetch(`${app.nebiusBase}/api/brain`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text: "it's me, Ben and Cara this year, plus Ana", session: 'test-session-2' }),
  });
  const data = await r.json();
  assert.match(data.reply, /Added Ana, Ben and Cara/);
  assert.equal(data.brain.engine, 'nebius');
  assert.equal(data.brain.model, 'test-model');
  assert.equal(typeof data.brain.latencyMs, 'number');
  assert.equal(typeof data.brain.tokensPerSec, 'number');
  assert.equal(calls.nebius[0].headers.authorization, 'Bearer test-nebius-key');
  assert.equal(calls.nebius[0].body.model, 'test-model');
});
