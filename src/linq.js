import { createHmac, timingSafeEqual } from 'node:crypto';

export const REPLAY_WINDOW_SEC = 300;

// Standard Webhooks verification, as Linq documents it.
export function verifyWebhook(secret, rawBody, headers, nowSec = Math.floor(Date.now() / 1000)) {
  if (!secret) return { ok: false, reason: 'webhook secret not configured' };
  const id = headers['webhook-id'];
  const ts = headers['webhook-timestamp'];
  const sig = headers['webhook-signature'];
  if (!id || !ts || !sig) return { ok: false, reason: 'missing signature headers' };
  const tsNum = Number(ts);
  if (!Number.isFinite(tsNum) || Math.abs(nowSec - tsNum) > REPLAY_WINDOW_SEC) return { ok: false, reason: 'timestamp outside replay window' };
  const key = Buffer.from(secret.startsWith('whsec_') ? secret.slice(6) : secret, 'base64');
  const expected = createHmac('sha256', key).update(`${id}.${ts}.${rawBody}`).digest();
  const match = String(sig).split(' ').some((part) => {
    if (!part.startsWith('v1,')) return false;
    const given = Buffer.from(part.slice(3), 'base64');
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
  return match ? { ok: true } : { ok: false, reason: 'bad signature' };
}

export function signWebhook(secret, id, ts, rawBody) {
  const key = Buffer.from(secret.startsWith('whsec_') ? secret.slice(6) : secret, 'base64');
  return `v1,${createHmac('sha256', key).update(`${id}.${ts}.${rawBody}`).digest('base64')}`;
}

function textOf(parts) {
  return (parts || [])
    .filter((p) => p?.type === 'text' && typeof p.value === 'string')
    .map((p) => p.value)
    .join('\n')
    .trim();
}

// Turns a message.received event (webhook version 2026-02-03 or 2025-01-01) into what we need.
export function parseInbound(event) {
  if (event?.event_type !== 'message.received') return null;
  const d = event.data || {};
  if (d.chat) {
    if (d.direction && d.direction !== 'inbound') return null;
    if (d.sender_handle?.is_me) return null;
    return {
      eventId: event.event_id,
      chatId: d.chat.id,
      isGroup: !!d.chat.is_group,
      sender: d.sender_handle?.handle || null,
      text: textOf(d.parts),
    };
  }
  if (d.is_from_me) return null;
  return {
    eventId: event.event_id,
    chatId: d.chat_id,
    isGroup: !!d.is_group,
    sender: d.from || d.from_handle?.handle || null,
    text: textOf(d.message?.parts),
  };
}

export class LinqClient {
  constructor(linq, { fetchImpl = globalThis.fetch } = {}) {
    this.linq = linq;
    this.fetch = fetchImpl;
  }

  get ready() {
    return !!this.linq?.apiKey;
  }

  async sendText(chatId, text) {
    if (!this.ready) return { ok: false, status: 0, error: 'LINQ_API_KEY not set' };
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    try {
      const resp = await this.fetch(`${this.linq.baseUrl}/chats/${encodeURIComponent(chatId)}/messages`, {
        method: 'POST',
        signal: ctrl.signal,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.linq.apiKey}` },
        body: JSON.stringify({ message: { parts: [{ type: 'text', value: text }] } }),
      });
      if (!resp.ok) {
        const body = await resp.text().catch(() => '');
        return { ok: false, status: resp.status, error: body.slice(0, 300) };
      }
      return { ok: true, status: resp.status };
    } catch (err) {
      return { ok: false, status: 0, error: err.message };
    } finally {
      clearTimeout(timer);
    }
  }
}
