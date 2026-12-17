import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRules } from '../src/rules.js';

const cases = [
  ['START', { intent: 'start' }],
  ['Ana, Ben, Cara', { intent: 'add', names: ['Ana', 'Ben', 'Cara'] }],
  ['Mom, Dad and Uncle Joe', { intent: 'add', names: ['Mom', 'Dad', 'Uncle Joe'] }],
  ['add Dan', { intent: 'add', names: ['Dan'] }],
  ['remove Ben', { intent: 'remove', name: 'Ben' }],
  ['budget $30', { intent: 'budget', amount: 30, currency: '$' }],
  ["let's keep it under 25 euros max", { intent: 'budget', amount: 25, currency: '€' }],
  ['$40', { intent: 'budget', amount: 40, currency: '$' }],
  ["I'm Ana", { intent: 'claim', name: 'Ana' }],
  ['my wishlist: cozy socks, a good book', { intent: 'wishlist', items: ['cozy socks', 'a good book'] }],
  ['who', { intent: 'who' }],
  ['who do I have?', { intent: 'who' }],
  ["who's in", { intent: 'status' }],
  ['draw', { intent: 'draw' }],
  ['redraw', { intent: 'redraw' }],
  ['reset', { intent: 'reset' }],
];

for (const [text, expected] of cases) {
  test(`parses: ${text}`, () => assert.deepEqual(parseRules(text), expected));
}

test('everyday chatter is not taken as a command', () => {
  for (const text of ["I'm in", "I'm so excited", 'Thanks, Mom', 'Sounds good, see you', 'lol yes', 'see you at 30']) {
    assert.equal(parseRules(text, { isGroup: true }).intent, 'unknown', text);
  }
  // Two names alone are a roster in a private chat but not in a busy group chat.
  assert.equal(parseRules('Ana and Ben', { isGroup: true }).intent, 'unknown');
  assert.equal(parseRules('Ana and Ben').intent, 'add');
});
