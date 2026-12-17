import { createHmac, randomBytes } from 'node:crypto';

// Phone numbers and emails never leave the server. People are stored and reported as u_<24 hex>.
export function makeHasher(secret) {
  const key = secret || randomBytes(32).toString('hex');
  return (handle) => {
    const norm = String(handle ?? '').trim().toLowerCase().replace(/[\s().-]/g, '');
    return `u_${createHmac('sha256', key).update(norm).digest('hex').slice(0, 24)}`;
  };
}

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const PHONE = /\+?\d[\d\s().-]{6,}\d/g;

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function redact(text, names = []) {
  let out = String(text ?? '').replace(EMAIL, '[email]').replace(PHONE, '[phone]');
  for (const name of names) {
    if (!name) continue;
    const re = new RegExp(`(?<![\\p{L}])${escapeRe(name)}(?![\\p{L}])`, 'giu');
    out = out.replace(re, `${name.charAt(0).toUpperCase()}•••`);
  }
  return out;
}

// Last five iMessage turns, already redacted, for the public mirror.
export class Mirror {
  constructor(size = 5) {
    this.size = size;
    this.turns = [];
  }

  push(turn) {
    this.turns.push(turn);
    if (this.turns.length > this.size) this.turns.shift();
  }

  list() {
    return [...this.turns].reverse();
  }
}
