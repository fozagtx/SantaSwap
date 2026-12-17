import { performance } from 'node:perf_hooks';
import { INTENTS } from './engine.js';
import { parseRules } from './rules.js';

const SYSTEM_PROMPT = `You read one text message sent to SantaSwap, a Secret Santa bot in an iMessage chat, and return JSON only.
Shape: {"intent": "...", "names": ["..."], "name": "...", "amount": 0, "currency": "$", "items": ["..."]}
Intents:
- start: hello, help, START
- add: the message lists people taking part. names = their names.
- remove: one person is out. name.
- budget: a spending limit per gift. amount (number) and currency ("$", "€", "£" or an ISO code).
- claim: the sender says who they are, like "I'm Ana". name.
- wishlist: the sender lists gifts they would like. items = short gift phrases.
- who: the sender asks who they are buying for.
- draw: draw the names now. redraw: shuffle again.
- status: who is in, or a summary. reset: start over.
- unknown: chatter that is not for the bot.
Only include the fields the intent needs. Never invent names.`;

function sanitize(obj) {
  if (!obj || typeof obj !== 'object') return null;
  const intent = INTENTS.has(obj.intent) ? obj.intent : null;
  if (!intent) return null;
  const out = { intent };
  const strList = (v, max) => (Array.isArray(v) ? v.filter((s) => typeof s === 'string' && s.trim()).slice(0, max).map((s) => s.trim().slice(0, 60)) : []);
  if (intent === 'add') out.names = strList(obj.names, 50);
  if (intent === 'wishlist') out.items = strList(obj.items, 10);
  if (intent === 'remove' || intent === 'claim') out.name = typeof obj.name === 'string' ? obj.name.trim().slice(0, 30) : '';
  if (intent === 'budget') {
    out.amount = Number(obj.amount);
    out.currency = typeof obj.currency === 'string' && obj.currency.trim() ? obj.currency.trim().slice(0, 4) : '$';
  }
  return out;
}

export function extractJson(text) {
  const s = String(text || '');
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(s.slice(start, end + 1));
  } catch {
    return null;
  }
}

export class Brain {
  constructor(nebius, { fetchImpl = globalThis.fetch } = {}) {
    this.nebius = nebius;
    this.fetch = fetchImpl;
  }

  get modelReady() {
    return !!(this.nebius?.apiKey && this.nebius?.model);
  }

  // Returns { intent fields..., brain: { engine, model, latencyMs, tokensPerSec, note } }
  async understand(text, { isGroup = false } = {}) {
    const clean = String(text ?? '').slice(0, 500);
    if (this.modelReady) {
      try {
        const res = await this.askNebius(clean, isGroup);
        if (res) return res;
      } catch (err) {
        console.error('[brain] Nebius call failed, using rules:', err.message);
        return { ...parseRules(clean, { isGroup }), brain: { engine: 'rules', note: 'Nebius did not answer in time' } };
      }
    }
    return {
      ...parseRules(clean, { isGroup }),
      brain: { engine: 'rules', note: this.modelReady ? 'Nebius reply was not valid JSON' : 'Nebius not configured' },
    };
  }

  async askNebius(text, isGroup) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.nebius.timeoutMs || 8000);
    const t0 = performance.now();
    let data;
    try {
      const resp = await this.fetch(`${this.nebius.baseUrl}/chat/completions`, {
        method: 'POST',
        signal: ctrl.signal,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.nebius.apiKey}` },
        body: JSON.stringify({
          model: this.nebius.model,
          temperature: 0,
          max_tokens: 200,
          messages: [
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: `${isGroup ? '[group chat]' : '[private chat]'} ${text}` },
          ],
        }),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      data = await resp.json();
    } finally {
      clearTimeout(timer);
    }
    const latencyMs = Math.round(performance.now() - t0);
    const completionTokens = data?.usage?.completion_tokens;
    const tokensPerSec = completionTokens && latencyMs ? Math.round((completionTokens / (latencyMs / 1000)) * 10) / 10 : null;
    const parsed = sanitize(extractJson(data?.choices?.[0]?.message?.content));
    if (!parsed) return null;
    return {
      ...parsed,
      brain: { engine: 'nebius', model: data?.model || this.nebius.model, latencyMs, tokensPerSec },
    };
  }
}
