import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/store.js';
import { SantaEngine, drawPairs, normName, formatBudget } from '../src/engine.js';

const dm = (sender = 'u_me') => ({ chatId: 'chat-dm', isGroup: false, sender });
const group = (sender) => ({ chatId: 'chat-group', isGroup: true, sender });

test('drawPairs: one loop, nobody draws themselves, everyone gives and gets once', () => {
  const names = ['Ana', 'Ben', 'Cara', 'Dan', 'Eve'];
  for (let run = 0; run < 500; run++) {
    const pairs = drawPairs(names);
    const givers = Object.keys(pairs);
    const receivers = Object.values(pairs);
    assert.equal(givers.length, names.length);
    assert.deepEqual([...receivers].sort(), [...names].sort());
    for (const n of names) assert.notEqual(pairs[n.toLowerCase()], n);
  }
  for (let run = 0; run < 200; run++) {
    const pairs = drawPairs(['Ana', 'Ben', 'Cara']);
    // With 3 people in one loop, no two people simply swap.
    assert.notEqual(pairs[pairs.ana.toLowerCase()], 'Ana');
  }
});

test('normName and formatBudget', () => {
  assert.equal(normName('  ana   maria '), 'Ana Maria');
  assert.equal(normName('<script>'), 'Script');
  assert.equal(normName('!!!'), null);
  assert.equal(formatBudget({ amount: 30, currency: '$' }), '$30');
  assert.equal(formatBudget({ amount: 25.5, currency: 'CHF' }), '25.50 CHF');
});

test('three made-up names in a private chat, then draw, then each match', () => {
  const engine = new SantaEngine(new Store());
  let r = engine.handle(dm(), { intent: 'add', names: ['Ana', 'Ben', 'Cara'] });
  assert.match(r, /Added Ana, Ben and Cara\. That's 3 people\./);
  r = engine.handle(dm(), { intent: 'budget', amount: 30, currency: '$' });
  assert.equal(r, 'Budget set: $30 per gift.');
  r = engine.handle(dm(), { intent: 'draw' });
  assert.match(r, /Names drawn for 3 people! Budget: \$30\./);
  assert.match(r, /say "I'm Ana", then "who"/);

  const g = engine.store.get('chat-dm');
  for (const name of ['Ana', 'Ben', 'Cara']) {
    r = engine.handle(dm(), { intent: 'claim', name });
    assert.match(r, new RegExp(`Hi ${name}!`));
    r = engine.handle(dm(), { intent: 'who' });
    const expected = g.pairs[name.toLowerCase()];
    assert.match(r, new RegExp(`${name}, you're Secret Santa for ${expected}!`));
    assert.match(r, /Budget: \$30\./);
  }
});

test('group chat keeps matches secret; reveal only in a private chat', () => {
  const store = new Store();
  const engine = new SantaEngine(store);
  engine.handle(group('u_ana'), { intent: 'add', names: ['Ana', 'Ben', 'Cara', 'Dan'] });
  engine.handle(group('u_ana'), { intent: 'claim', name: 'Ana' });
  engine.handle(group('u_ben'), { intent: 'claim', name: 'Ben' });
  engine.handle(group('u_ben'), { intent: 'wishlist', items: ['cozy socks', 'a good book'] });

  let r = engine.handle(group('u_ana'), { intent: 'draw' });
  assert.match(r, /Names drawn for 4 people!/);
  assert.match(r, /text me "who" privately/);

  r = engine.handle(group('u_ana'), { intent: 'who' });
  assert.match(r, /keep it secret/);
  const pairs = store.get('chat-group').pairs;
  for (const name of Object.values(pairs)) assert.ok(!r.includes(name));

  // Ana texts "who" from her own private chat with the number.
  r = engine.handle({ chatId: 'chat-ana-dm', isGroup: false, sender: 'u_ana' }, { intent: 'who' });
  assert.match(r, new RegExp(`Ana, you're Secret Santa for ${pairs.ana}!`));
  if (pairs.ana === 'Ben') assert.match(r, /Ben's wishlist: cozy socks, a good book\./);

  // A stranger cannot see anything.
  r = engine.handle({ chatId: 'chat-stranger', isGroup: false, sender: 'u_x' }, { intent: 'who' });
  assert.match(r, /don't know you yet/);
});

test('a name cannot be taken by two people', () => {
  const engine = new SantaEngine(new Store());
  engine.handle(group('u_1'), { intent: 'add', names: ['Ana', 'Ben', 'Cara'] });
  engine.handle(group('u_1'), { intent: 'claim', name: 'Ana' });
  const r = engine.handle(group('u_2'), { intent: 'claim', name: 'ana' });
  assert.match(r, /Ana is already taken/);
});

test('draw needs 3 people; adding after a draw resets it', () => {
  const engine = new SantaEngine(new Store());
  engine.handle(dm(), { intent: 'add', names: ['Ana', 'Ben'] });
  let r = engine.handle(dm(), { intent: 'draw' });
  assert.match(r, /at least 3 people.*So far: Ana and Ben\./);
  engine.handle(dm(), { intent: 'add', names: ['Cara'] });
  engine.handle(dm(), { intent: 'draw' });
  r = engine.handle(dm(), { intent: 'draw' });
  assert.match(r, /already drawn/);
  r = engine.handle(dm(), { intent: 'add', names: ['Dan'] });
  assert.match(r, /changes the draw/);
  assert.equal(engine.store.get('chat-dm').pairs, null);
});

test('group chatter gets no reply; private chat gets help', () => {
  const engine = new SantaEngine(new Store());
  assert.equal(engine.handle(group('u_1'), { intent: 'unknown' }), null);
  assert.match(engine.handle(dm(), { intent: 'unknown' }), /Try "Ana, Ben, Cara"/);
  assert.match(engine.handle(dm(), { intent: 'not-a-real-intent' }), /Try/);
});
