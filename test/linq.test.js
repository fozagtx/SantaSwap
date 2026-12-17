import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { verifyWebhook, signWebhook, parseInbound } from '../src/linq.js';
import { makeHasher, redact, Mirror } from '../src/privacy.js';

const secret = `whsec_${randomBytes(24).toString('base64')}`;

function headersFor(body, { ts = Math.floor(Date.now() / 1000), id = 'msg_1', key = secret } = {}) {
  return { 'webhook-id': id, 'webhook-timestamp': String(ts), 'webhook-signature': signWebhook(key, id, ts, body) };
}

test('webhook signature: valid, tampered, wrong secret, stale, missing', () => {
  const body = JSON.stringify({ hello: 'world' });
  assert.deepEqual(verifyWebhook(secret, body, headersFor(body)), { ok: true });
  assert.equal(verifyWebhook(secret, body + ' ', headersFor(body)).ok, false);
  const other = `whsec_${randomBytes(24).toString('base64')}`;
  assert.equal(verifyWebhook(secret, body, headersFor(body, { key: other })).ok, false);
  const stale = headersFor(body, { ts: Math.floor(Date.now() / 1000) - 301 });
  assert.equal(verifyWebhook(secret, body, stale).reason, 'timestamp outside replay window');
  assert.equal(verifyWebhook(secret, body, {}).ok, false);
  assert.equal(verifyWebhook(null, body, headersFor(body)).ok, false);
  // Several signatures in one header: any valid v1 passes.
  const h = headersFor(body);
  h['webhook-signature'] = `v1,AAAA ${h['webhook-signature']}`;
  assert.equal(verifyWebhook(secret, body, h).ok, true);
});

test('parseInbound handles both webhook versions and skips our own messages', () => {
  const v2026 = {
    event_type: 'message.received', event_id: 'e1',
    data: {
      chat: { id: 'c1', is_group: true }, direction: 'inbound',
      sender_handle: { handle: '+12025559876', is_me: false },
      parts: [{ type: 'text', value: 'Ana, Ben, Cara' }, { type: 'media', url: 'x' }],
    },
  };
  assert.deepEqual(parseInbound(v2026), { eventId: 'e1', chatId: 'c1', isGroup: true, sender: '+12025559876', text: 'Ana, Ben, Cara' });

  const v2025 = {
    event_type: 'message.received', event_id: 'e2',
    data: { chat_id: 'c2', from: '+12025559876', is_from_me: false, is_group: false, message: { parts: [{ type: 'text', value: 'draw' }] } },
  };
  assert.deepEqual(parseInbound(v2025), { eventId: 'e2', chatId: 'c2', isGroup: false, sender: '+12025559876', text: 'draw' });

  assert.equal(parseInbound({ ...v2026, event_type: 'message.sent' }), null);
  assert.equal(parseInbound({ ...v2026, data: { ...v2026.data, sender_handle: { handle: '+1', is_me: true } } }), null);
});

test('hashed ids and redaction', () => {
  const hash = makeHasher('test-secret');
  const id = hash('+1 (202) 555-9876');
  assert.match(id, /^u_[0-9a-f]{24}$/);
  assert.equal(hash('+12025559876'), id);
  assert.notEqual(makeHasher('other')('+12025559876'), id);

  const out = redact('Call +1 (202) 555-9876 or mail ana@example.com. Ana gives to Ben.', ['Ana', 'Ben']);
  assert.equal(out, 'Call [phone] or mail [email]. A••• gives to B•••.');

  const m = new Mirror(5);
  for (let i = 0; i < 7; i++) m.push({ n: i });
  assert.deepEqual(m.list().map((t) => t.n), [6, 5, 4, 3, 2]);
});
