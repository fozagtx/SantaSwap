import { randomInt } from 'node:crypto';

export const MIN_PEOPLE = 3;
export const INTENTS = new Set([
  'start', 'add', 'remove', 'budget', 'claim', 'wishlist', 'who', 'draw', 'redraw', 'status', 'reset', 'unknown',
]);
const MAX_PEOPLE = 50;
const MAX_WISHES = 10;

const key = (name) => name.toLowerCase();

export function normName(raw) {
  const s = String(raw ?? '')
    .replace(/[^\p{L}\p{M}' .-]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 30);
  if (!s) return null;
  return s
    .split(' ')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function normItem(raw) {
  const s = String(raw ?? '').replace(/\s+/g, ' ').trim().replace(/^[-*•]\s*/, '').slice(0, 60);
  return s || null;
}

export function joinNames(names) {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

export function formatBudget(budget) {
  if (!budget) return null;
  const amount = Number.isInteger(budget.amount) ? String(budget.amount) : budget.amount.toFixed(2);
  return /^[$€£]$/.test(budget.currency) ? `${budget.currency}${amount}` : `${amount} ${budget.currency}`;
}

// Shuffle, then each person gives to the next one in the circle.
// One single loop: nobody draws themselves and no pair just swaps.
export function drawPairs(names, rand = randomInt) {
  const order = [...names];
  for (let i = order.length - 1; i > 0; i--) {
    const j = rand(i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  const pairs = {};
  order.forEach((giver, i) => {
    pairs[key(giver)] = order[(i + 1) % order.length];
  });
  return pairs;
}

export class SantaEngine {
  constructor(store) {
    this.store = store;
  }

  namesIn(chatId) {
    const g = this.store.get(chatId);
    return g ? g.people.map((p) => p.name) : [];
  }

  // ctx: { chatId, isGroup, sender } where sender is a hashed person id.
  // Returns the reply text, or null to stay quiet.
  handle(ctx, intent) {
    const g = this.store.ensure(ctx.chatId, ctx.isGroup);
    const name = INTENTS.has(intent?.intent) ? intent.intent : 'unknown';
    const reply = this[`on_${name}`](g, ctx, intent || {});
    this.store.save();
    return reply;
  }

  find(g, name) {
    const n = normName(name);
    return n ? g.people.find((p) => key(p.name) === key(n)) || null : null;
  }

  claimedIn(g, sender) {
    return g.people.find((p) => p.handle === sender) || null;
  }

  on_start(g, ctx) {
    if (g.people.length) return this.on_status(g, ctx);
    return [
      "Ho ho ho! I'm SantaSwap 🎅 I run your Secret Santa right here in iMessage.",
      '1. Send the names: Ana, Ben, Cara',
      '2. Set a budget: budget $30',
      '3. Say draw. Everyone sees their person privately.',
    ].join('\n');
  }

  on_add(g, ctx, intent) {
    const names = (intent.names || []).map(normName).filter(Boolean);
    if (!names.length) return 'Who should I add? Try: Ana, Ben, Cara';
    const added = [];
    for (const name of names) {
      if (g.people.length >= MAX_PEOPLE) break;
      if (this.find(g, name) || added.some((n) => key(n) === key(name))) continue;
      g.people.push({ name, handle: null, wishes: [] });
      added.push(name);
    }
    if (!added.length) return `${joinNames(names)} ${names.length > 1 ? 'are' : 'is'} already in.`;
    const wasDrawn = !!g.pairs;
    if (wasDrawn) this.clearDraw(g);
    const count = g.people.length;
    let reply = `Added ${joinNames(added)}. That's ${count} ${count === 1 ? 'person' : 'people'}.`;
    if (wasDrawn) reply += ' That changes the draw, so say draw again when everyone is in.';
    else if (count >= MIN_PEOPLE && !g.budget) reply += ' Set a budget (like "budget $30") or say draw.';
    else if (count >= MIN_PEOPLE) reply += ' Say draw when everyone is in.';
    else reply += ` I need at least ${MIN_PEOPLE} to draw.`;
    return reply;
  }

  on_remove(g, ctx, intent) {
    const person = this.find(g, intent.name);
    if (!person) return `I don't see ${normName(intent.name) || 'that name'} on the list.`;
    g.people = g.people.filter((p) => p !== person);
    const wasDrawn = !!g.pairs;
    if (wasDrawn) this.clearDraw(g);
    return `Removed ${person.name}.${wasDrawn ? ' That changes the draw, so say draw again.' : ''}`;
  }

  on_budget(g, ctx, intent) {
    const amount = Number(intent.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 100000) return 'What budget? Try: budget $30';
    g.budget = { amount: Math.round(amount * 100) / 100, currency: intent.currency || '$' };
    return `Budget set: ${formatBudget(g.budget)} per gift.`;
  }

  on_claim(g, ctx, intent) {
    const name = normName(intent.name);
    if (!name) return 'Who are you? Try: I\'m Ana';
    let person = this.find(g, name);
    if (!person) {
      if (g.pairs) return `Names are already drawn and ${name} isn't in this one.`;
      if (g.people.length >= MAX_PEOPLE) return 'This Secret Santa is full.';
      person = { name, handle: null, wishes: [] };
      g.people.push(person);
    }
    if (person.handle && person.handle !== ctx.sender) return `${person.name} is already taken by someone else here.`;
    for (const p of g.people) if (p.handle === ctx.sender && p !== person) p.handle = null;
    person.handle = ctx.sender;
    if (g.pairs) {
      return ctx.isGroup
        ? `Hi ${person.name}! Text me "who" in a private chat to see your person.`
        : `Hi ${person.name}! Text "who" to see your person.`;
    }
    return `Hi ${person.name}, you're in! Send your wishlist anytime: "my wishlist: cozy socks, a good book".`;
  }

  // People this sender has claimed: in this chat, or (in a private chat) in any chat.
  claimsFor(g, ctx) {
    const here = this.claimedIn(g, ctx.sender);
    if (here) return [{ g, person: here }];
    if (ctx.isGroup) return [];
    const out = [];
    for (const other of this.store.all()) {
      if (other === g) continue;
      const p = this.claimedIn(other, ctx.sender);
      if (p) out.push({ g: other, person: p });
    }
    return out;
  }

  on_wishlist(g, ctx, intent) {
    const items = (intent.items || []).map(normItem).filter(Boolean);
    if (!items.length) return 'What would you like? Try: my wishlist: cozy socks, a good book';
    const claims = this.claimsFor(g, ctx);
    if (!claims.length) return 'Tell me who you are first: "I\'m Ana". Then send your wishlist.';
    for (const { person } of claims) {
      for (const item of items) {
        if (person.wishes.length >= MAX_WISHES) break;
        if (!person.wishes.some((w) => w.toLowerCase() === item.toLowerCase())) person.wishes.push(item);
      }
    }
    const { person } = claims[0];
    return `Got it, ${person.name}. Your wishlist: ${person.wishes.join(', ')}.`;
  }

  on_who(g, ctx) {
    if (ctx.isGroup) return 'Let\'s keep it secret 🤫 Text me "who" in a private chat with this number.';
    const claims = this.claimsFor(g, ctx);
    if (!claims.length) {
      return g.people.length
        ? 'Tell me who you are first: "I\'m Ana". Then ask "who".'
        : 'I don\'t know you yet. Say "I\'m <your name>" in your group chat first, then text me "who" here.';
    }
    const lines = claims.map(({ g: game, person }) => {
      if (!game.pairs) return `${person.name}, names aren't drawn yet. I'll tell you once your group says draw.`;
      const receiverName = game.pairs[key(person.name)];
      const receiver = this.find(game, receiverName);
      const budget = formatBudget(game.budget);
      let line = `🎁 ${person.name}, you're Secret Santa for ${receiverName}!`;
      if (budget) line += ` Budget: ${budget}.`;
      line += receiver?.wishes.length
        ? ` ${receiverName}'s wishlist: ${receiver.wishes.join(', ')}.`
        : ` ${receiverName} hasn't sent a wishlist yet.`;
      return line;
    });
    return lines.join('\n\n');
  }

  on_draw(g, ctx, intent, redraw = false) {
    if (g.people.length < MIN_PEOPLE) {
      const so = g.people.length ? ` So far: ${joinNames(g.people.map((p) => p.name))}.` : '';
      return `I need at least ${MIN_PEOPLE} people to draw.${so}`;
    }
    if (g.pairs && !redraw) return 'Names are already drawn. Say "redraw" to shuffle again.';
    g.pairs = drawPairs(g.people.map((p) => p.name));
    g.drawnAt = Date.now();
    const budget = formatBudget(g.budget);
    const head = `🎁 Names ${redraw ? 'redrawn' : 'drawn'} for ${g.people.length} people!${budget ? ` Budget: ${budget}.` : ''}`;
    if (ctx.isGroup) return `${head} Say "I'm <your name>" here if you haven't yet, then text me "who" privately to see your person.`;
    const me = this.claimedIn(g, ctx.sender);
    if (me) return `${head} I keep every match secret. Text "who" to see yours.`;
    return `${head} I keep every match secret. Try it: say "I'm ${g.people[0].name}", then "who".`;
  }

  on_redraw(g, ctx, intent) {
    return this.on_draw(g, ctx, intent, true);
  }

  on_status(g) {
    if (!g.people.length) return 'Nobody is in yet. Send the names: Ana, Ben, Cara';
    const names = g.people.map((p) => (p.handle ? `${p.name} ✓` : p.name));
    const wishes = g.people.filter((p) => p.wishes.length).length;
    const budget = formatBudget(g.budget);
    return [
      `${g.people.length} in: ${names.join(', ')}.`,
      budget ? `Budget: ${budget}.` : 'No budget yet.',
      `Wishlists: ${wishes} of ${g.people.length}.`,
      g.pairs ? 'Names are drawn.' : 'Not drawn yet.',
    ].join(' ');
  }

  on_reset(g) {
    g.people = [];
    g.budget = null;
    this.clearDraw(g);
    return 'All cleared. Send the names to start a new Secret Santa.';
  }

  on_unknown(g, ctx) {
    // In a group chat, people talk to each other. Stay quiet unless spoken to.
    if (ctx.isGroup) return null;
    return 'I run your Secret Santa. Try "Ana, Ben, Cara", "budget $30", "draw" or "who".';
  }

  clearDraw(g) {
    g.pairs = null;
    g.drawnAt = null;
  }
}
