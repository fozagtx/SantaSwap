// Live check against the real Nebius Token Factory and Linq APIs. No stand-ins.
// Usage: npm run live
// Keys come from NEBIUS_API_KEY and LINQ_API_KEY. In a Claude cloud session they can instead be
// saved as network secrets, and the proxy adds them to each request.
import { loadConfig } from '../src/config.js';
import { Brain } from '../src/brain.js';

const cfg = loadConfig();
const FROM_PROXY = 'added-by-proxy';

const SAMPLES = [
  ['Ana, Ben, Cara', false],
  ["let's keep it under 30 bucks each", true],
  ["hey it's Ana", true],
  ['my wishlist: cozy socks and a good book', false],
  ['who did I get?', false],
  ['lol see you all on sunday', true],
];

// Prefer fast instruct models for quick replies in iMessage.
function pickModel(ids) {
  const prefs = [/llama-3\.3-70b-instruct-fast/i, /llama-3\.1-8b-instruct-fast/i, /qwen.*instruct.*fast/i, /instruct-fast/i, /instruct/i];
  for (const re of prefs) {
    const hit = ids.find((id) => re.test(id));
    if (hit) return hit;
  }
  return ids[0] || null;
}

async function checkNebius() {
  const key = cfg.nebius.apiKey || FROM_PROXY;
  const r = await fetch(`${cfg.nebius.baseUrl}/models`, { headers: { authorization: `Bearer ${key}` } });
  if (!r.ok) {
    console.log(`Nebius: listing models failed with HTTP ${r.status}${r.status === 401 ? ' (no valid key yet)' : ''}`);
    return false;
  }
  const ids = ((await r.json()).data || []).map((m) => m.id).sort();
  console.log(`Nebius: ${ids.length} live models`);
  for (const id of ids) console.log(`  ${id}`);
  const model = cfg.nebius.model || pickModel(ids);
  if (!model) return false;
  if (cfg.nebius.model && !ids.includes(cfg.nebius.model)) console.log(`  Warning: NEBIUS_MODEL_ID ${cfg.nebius.model} is not in the live catalog.`);
  console.log(`\nUsing ${model}${cfg.nebius.model ? '' : ' (picked automatically; set NEBIUS_MODEL_ID to choose)'}\n`);
  const brain = new Brain({ ...cfg.nebius, apiKey: key, model });
  let ok = true;
  for (const [text, isGroup] of SAMPLES) {
    const res = await brain.understand(text, { isGroup });
    const { brain: b, ...intent } = res;
    if (b.engine !== 'nebius') ok = false;
    const badge = b.engine === 'nebius' ? `${b.model} · ${b.latencyMs} ms · ${b.tokensPerSec ?? '?'} tok/s` : `rules (${b.note})`;
    console.log(`${isGroup ? '[group]  ' : '[private]'} ${JSON.stringify(text)}\n    -> ${JSON.stringify(intent)}\n    ${badge}`);
  }
  return ok;
}

async function checkLinq() {
  const key = cfg.linq.apiKey || FROM_PROXY;
  const r = await fetch(`${cfg.linq.baseUrl}/phone_numbers`, { headers: { authorization: `Bearer ${key}` } });
  if (!r.ok) {
    console.log(`Linq: listing phone numbers failed with HTTP ${r.status}${r.status === 401 ? ' (no valid key yet)' : ''}`);
    return false;
  }
  const numbers = (await r.json()).phone_numbers || [];
  console.log(`Linq: ${numbers.length} phone number(s)`);
  for (const n of numbers) {
    console.log(`  ${n.phone_number} · ${n.line_type || 'line'} · ${n.line_status} · reputation ${n.reputation?.state || 'n/a'}`);
  }
  return numbers.length > 0;
}

console.log('— Nebius Token Factory —');
const nebiusOk = await checkNebius().catch((err) => (console.log(`Nebius: ${err.message}`), false));
console.log('\n— Linq —');
const linqOk = await checkLinq().catch((err) => (console.log(`Linq: ${err.message}`), false));
console.log(`\nNebius ${nebiusOk ? 'OK' : 'NOT READY'} · Linq ${linqOk ? 'OK' : 'NOT READY'}`);
process.exitCode = nebiusOk && linqOk ? 0 : 1;
