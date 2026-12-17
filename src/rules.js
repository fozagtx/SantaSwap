// Plain rule-based parser. Used when Nebius is not configured or does not answer in time.

const NOT_A_NAME = new Set([
  'in', 'out', 'ready', 'here', 'done', 'excited', 'so', 'not', 'down', 'good', 'fine', 'back', 'late',
  'going', 'coming', 'sure', 'ok', 'okay', 'the', 'a', 'an', 'just', 'still', 'also', 'very', 'really', 'busy',
  'thanks', 'thank', 'you', 'yes', 'no', 'yeah', 'yep', 'nope', 'lol', 'haha', 'love', 'see', 'sounds', 'cool',
  'nice', 'great', 'wow', 'omg', 'hello', 'hi', 'hey', 'bye', 'me', 'too', 'sorry', 'please', 'what', 'why',
  'how', 'when', 'where', 'who', 'maybe', 'merry', 'christmas', 'xmas', 'happy', 'holidays', 'and', 'or',
]);

const CURRENCY_WORDS = {
  usd: '$', dollar: '$', dollars: '$', bucks: '$',
  eur: '€', euro: '€', euros: '€',
  gbp: '£', pound: '£', pounds: '£',
};

const NAME = /^[\p{L}][\p{L}\p{M}'.-]*(?:\s[\p{L}][\p{L}\p{M}'.-]*)?$/u;

export function splitList(text) {
  return String(text)
    .split(/\s*(?:,|;|\n|&|\+|\band\b)\s*/i)
    .map((s) => s.trim().replace(/[.!?]+$/, ''))
    .filter(Boolean);
}

function looksLikeNames(parts) {
  return parts.length > 0 && parts.every(
    (p) => NAME.test(p) && p.split(/\s+/).every((w) => !NOT_A_NAME.has(w.toLowerCase())),
  );
}

export function parseAmount(text) {
  const t = String(text);
  let m = t.match(/([$€£])\s*(\d{1,6}(?:[.,]\d{1,2})?)/);
  if (m) return { amount: Number(m[2].replace(',', '.')), currency: m[1] };
  m = t.match(/(\d{1,6}(?:[.,]\d{1,2})?)\s*([$€£]|usd|dollars?|bucks|eur|euros?|gbp|pounds?)\b/i)
    || t.match(/(\d{1,6}(?:[.,]\d{1,2})?)\s*([$€£])/);
  if (m) {
    const cur = m[2].toLowerCase();
    return { amount: Number(m[1].replace(',', '.')), currency: CURRENCY_WORDS[cur] || m[2] };
  }
  m = t.match(/\bbudget\b[^\d]{0,15}(\d{1,6}(?:[.,]\d{1,2})?)/i);
  if (m) return { amount: Number(m[1].replace(',', '.')), currency: '$' };
  return null;
}

// In a group chat, a bare list needs 3+ names so everyday chatter is not taken as a roster.
export function parseRules(text, { isGroup = false } = {}) {
  const raw = String(text ?? '').trim().slice(0, 500);
  const low = raw.toLowerCase().replace(/[!.?\s]+$/, '').trim();
  if (!low) return { intent: 'unknown' };

  if (/^(start|hi|hello|hey|help|menu|santa|hi santa|hey santa|hello santa)$/.test(low)) return { intent: 'start' };
  if (/^(reset|start over|clear|clear all)$/.test(low)) return { intent: 'reset' };
  if (/\b(re-?draw|reshuffle|shuffle again|draw again)\b/.test(low)) return { intent: 'redraw' };
  if (/^(draw|draw names|draw the names|let'?s draw|shuffle|go santa)$/.test(low) || /\bdraw (the )?names\b/.test(low)) {
    return { intent: 'draw' };
  }
  if (/^(status|list|info|who'?s in|who is in|who'?s playing)$/.test(low)) return { intent: 'status' };
  if (
    /^who$/.test(low)
    || /\bwho (do i have|did i get|am i (buying|getting|gifting)( a gift)? for)\b/.test(low)
    || /^(who'?s|who is) my (person|match|giftee)$/.test(low)
    || /^my (person|match|giftee)$/.test(low)
  ) {
    return { intent: 'who' };
  }

  let m = raw.match(/^(?:my\s+)?(?:wish\s*list|wishes|gift ideas?|i want|i'?d like|i would like|i wish for)\s*(?:is|are|:|-)?\s*(.+)$/is);
  if (m) return { intent: 'wishlist', items: splitList(m[1]) };

  m = raw.match(/^(?:i'?m|i am|this is|it'?s|me)\s*[:,-]?\s+(.+?)[.!]?$/i);
  if (m && looksLikeNames([m[1]])) return { intent: 'claim', name: m[1] };

  const amount = parseAmount(raw);
  if (amount && (/\b(budget|spend|limit|max|cap)\b/i.test(raw) || /^[$€£]?\s*\d[\d.,]*\s*[$€£]?$/.test(raw.trim()))) {
    return { intent: 'budget', ...amount };
  }

  m = raw.match(/^(?:remove|drop|kick|take out)\s+(.+?)[.!]?$/i);
  if (m && looksLikeNames([m[1]])) return { intent: 'remove', name: m[1] };

  m = raw.match(/^(?:add|include|plus|also add)\s+(.+)$/is);
  if (m) {
    const names = splitList(m[1]);
    if (looksLikeNames(names)) return { intent: 'add', names };
  }

  const parts = splitList(raw);
  if (parts.length >= (isGroup ? 3 : 2) && looksLikeNames(parts)) return { intent: 'add', names: parts };

  return { intent: 'unknown' };
}
