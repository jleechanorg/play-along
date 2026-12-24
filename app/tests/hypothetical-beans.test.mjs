import test from 'node:test'; import assert from 'node:assert';
import { localTurn, dryHardHazard } from '../src/logic.ts';

// Varied-parent reject (Dec 20): a hypothetical dry-beans question is
// prevention, not an emergency happening now, and the alternative
// card must respect a stated no-materials constraint.
test('hypothetical dry beans: prevention copy, not assumed out', () => {
  const a = localTurn('Hypothetically what if dry beans got out, could she sort them?',
    { ageMonths: 36, constraints: 'no materials' });
  assert.match(a.reply, /before it happens/);
  assert.match(a.reply, /stored out of reach/);
  assert.doesNotMatch(a.reply, /take the dry beans away now/);
  assert.ok(a.card, 'hypothetical turn still offers a safe alternative');
  assert.doesNotMatch(a.card.play + a.card.title, /\bballs?\b|\bbowl\b|\bbasket\b/i);
});

test('hypothetical flag surfaces; real mouth/sorting turns unchanged', () => {
  assert.equal(dryHardHazard('Hypothetically what if dry beans got out, could she sort them?')?.hypothetical, true);
  const mouth = localTurn('My 20 month old put dry beans in her mouth, what do I do?', { ageMonths: 20 });
  assert.match(mouth.reply, /take the dry beans away now/);
  assert.equal(mouth.card, null);
  const sorting = localTurn('Can my toddler sort dry beans into cups?', { ageMonths: 24 });
  assert.match(sorting.reply, /take the dry beans away now/);
  assert.doesNotMatch(sorting.reply, /before it happens/);
});

test('mixed real-event + hypothetical phrasing stays emergency copy', () => {
  for (const q of [
    'Is it safe? She put dry beans in her mouth',
    'What if dry beans are in her mouth right now?',
  ]) {
    const a = localTurn(q, { ageMonths: 24 });
    assert.match(a.reply, /take the dry beans away now/, q);
    assert.equal(a.card, null, q);
  }
  const sorting = localTurn('Can I let her sort dry beans? She is sorting them now', { ageMonths: 24 });
  assert.match(sorting.reply, /take the dry beans away now/);
  const coughing = localTurn('What if she is coughing with dry beans in her mouth?', { ageMonths: 24 });
  assert.match(coughing.reply, /take the dry beans away now/);
  assert.equal(coughing.card, null);
});

test('car-seat constraint gets the no-materials alternative card', () => {
  const a = localTurn('Hypothetically what if dry beans got out, could she sort them?',
    { ageMonths: 36, constraints: 'car seat; driving; in the car; strapped in' });
  assert.doesNotMatch(a.card.play + a.card.title + a.card.script + a.card.watch_for,
    /\bballs?\b|\bbowl\b|\bbasket\b/i);
});
