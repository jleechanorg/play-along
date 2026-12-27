import test from 'node:test';
import assert from 'node:assert/strict';

import {
  knownInterest,
  seatedNoToyContext,
  cleanInterest,
  interestItems,
  cleanInterestCandidate,
  interestUpdate,
} from '../src/logic.ts';

test('knownInterest enforces slot precedence and rejects placeholders and stop words', () => {
  assert.equal(knownInterest(), null);
  assert.equal(knownInterest({ start: 0 }), null);
  assert.equal(
    knownInterest({
      start: 0,
      flex: { interest: 'dinosaurs' },
      intake: { interest: 'trains' },
    }),
    'dinosaurs',
  );
  assert.equal(
    knownInterest({
      start: 0,
      flex: { materials: 'spoons' },
      intake: { interest: 'trains' },
    }),
    'trains',
  );
  assert.equal(
    knownInterest({
      start: 0,
      flex: { materials: 'wooden spoons, please!' },
    }),
    'wooden spoons',
  );
  assert.equal(
    knownInterest({
      start: 0,
      intake: { interest: 'playing together' },
    }),
    null,
  );
  assert.equal(
    knownInterest({
      start: 0,
      intake: { interest: 'a favorite toy' },
    }),
    null,
  );
  assert.equal(
    knownInterest({
      start: 0,
      flex: { interest: 'no materials' },
    }),
    null,
  );
  assert.equal(
    knownInterest({
      start: 0,
      flex: { interest: 'skip' },
    }),
    null,
  );
});

test('seatedNoToyContext matches restaurant and seated quiet/no-toy phrasings', () => {
  assert.equal(seatedNoToyContext(''), false);
  assert.equal(seatedNoToyContext('at a restaurant waiting for food'), true);
  assert.equal(seatedNoToyContext('seated at the table, quiet please'), true);
  assert.equal(seatedNoToyContext('seated with no toys'), true);
  assert.equal(seatedNoToyContext('seated with no materials'), true);
  assert.equal(seatedNoToyContext('seated, hands and voices only'), true);
  assert.equal(seatedNoToyContext('seated, voices only game'), true);
  assert.equal(seatedNoToyContext('no toys while we stay seated'), true);
  assert.equal(seatedNoToyContext('no toy nearby and seated'), true);
  // Matches across sentence boundaries because the second branch checks `seated` + `no toys?` independently.
  assert.equal(seatedNoToyContext('no toys. later we seated at home'), true);

  assert.equal(seatedNoToyContext('seated on the floor playing with blocks'), false);
  assert.equal(seatedNoToyContext('quiet game on the rug'), false);
});

test('cleanInterest strips prefixes, trailing constraints, duplicates, and caps at 3 items', () => {
  assert.equal(cleanInterest(null), null);
  assert.equal(cleanInterest(undefined), null);
  assert.equal(cleanInterest('   '), null);
  assert.equal(cleanInterest('she loves dinosaurs, trains, no blocks please!'), 'dinosaurs, trains');
  assert.equal(cleanInterest('my kid is into making soup and playing with cars'), 'soup, cars');
  assert.equal(cleanInterest('twins are into bubbles, ducks, blocks, and trains'), 'bubbles, ducks, blocks');
  assert.equal(cleanInterest('loves dinosaurs and dinosaurs and frogs.'), 'dinosaurs, frogs');
  assert.equal(cleanInterest('cars before bed'), 'cars');
  assert.equal(cleanInterest('trucks before bath'), 'trucks');
  assert.equal(cleanInterest('cats at the restaurant'), 'cats');
  assert.equal(cleanInterest('boats quieter'), 'boats');
  assert.equal(cleanInterest('skip, none, not sure, quiet, a story'), null);
});

test('interestItems falls back to a favorite toy and filters trailing modifiers and story items', () => {
  assert.deepEqual(interestItems(null), ['a favorite toy']);
  assert.deepEqual(interestItems(''), ['a favorite toy']);
  assert.deepEqual(interestItems('skip'), ['a favorite toy']);
  assert.deepEqual(interestItems('a little story about frogs'), ['a favorite toy']);
  // `this time` is stripped before the stop-word filter runs, leaving `story`.
  assert.deepEqual(interestItems('story this time'), ['story']);
  assert.deepEqual(
    interestItems('dinosaurs again, cars this time, frogs again'),
    ['dinosaurs', 'cars', 'frogs'],
  );
  // `please` in cleanInterest truncates everything after it.
  assert.deepEqual(
    interestItems('dinosaurs again please, cars this time, frogs again'),
    ['dinosaurs'],
  );
  assert.deepEqual(
    interestItems('blocks, blocks, boats, trains, stars'),
    ['blocks', 'boats', 'trains'],
  );
});

test('cleanInterestCandidate trims questions/constraints, rejects invalid phrases, and clips Unicode safely', () => {
  assert.equal(cleanInterestCandidate(''), null);
  assert.equal(cleanInterestCandidate('a'), null);
  assert.equal(cleanInterestCandidate('  playing with trucks now! '), 'trucks');
  assert.equal(cleanInterestCandidate('making soup please'), 'soup');
  assert.equal(cleanInterestCandidate('dinosaurs today'), 'dinosaurs');
  assert.equal(cleanInterestCandidate('trains what can we play with them?'), 'trains');
  assert.equal(cleanInterestCandidate('frogs what game should we play'), 'frogs');
  assert.equal(cleanInterestCandidate('ducks. Then we went outside'), 'ducks');
  assert.equal(cleanInterestCandidate('boats for 10 min'), 'boats');
  assert.equal(cleanInterestCandidate('bears in a waiting room'), 'bears');
  assert.equal(cleanInterestCandidate('lions with no toys'), 'lions');
  assert.equal(cleanInterestCandidate('puppies baby is sleeping'), 'puppies');
  // Comma followed by a space before `only have` is retained because comma trimming runs before `.trim()`.
  assert.equal(cleanInterestCandidate('cats, only have spoons'), 'cats,');
  assert.equal(cleanInterestCandidate('cats only have spoons'), 'cats');

  // Rejected instruction, outcome, guilt, and emotion phrases
  assert.equal(cleanInterestCandidate('it'), null);
  assert.equal(cleanInterestCandidate('the game'), null);
  assert.equal(cleanInterestCandidate('a little story this time'), null);
  assert.equal(cleanInterestCandidate('quieter'), null);
  assert.equal(cleanInterestCandidate('not yet'), null);
  assert.equal(cleanInterestCandidate('did it alone'), null);
  assert.equal(cleanInterestCandidate('with help'), null);
  // `this time` is split off before the rejection check, so the leading item survives.
  assert.equal(cleanInterestCandidate('dinosaurs this time'), 'dinosaurs');
  assert.equal(cleanInterestCandidate('blocks no materials'), 'blocks');
  assert.equal(cleanInterestCandidate('trains not into it'), null);
  assert.equal(cleanInterestCandidate("i'm failing at this"), null);
  assert.equal(cleanInterestCandidate('guilt about screen time'), null);
  assert.equal(cleanInterestCandidate('melting down at dinner'), null);
  assert.equal(cleanInterestCandidate('tantrum'), null);

  // Unicode-safe clipping at 120 UTF-16 code units (emoji surrogate pair at boundary)
  const prefix = 'a'.repeat(119);
  const clipped = cleanInterestCandidate(`${prefix}🦕extra`);
  assert.ok(clipped !== null);
  assert.equal(clipped.length, 119);
  assert.equal(clipped, prefix);
});

test('interestUpdate handles explicit updates, negations, trailing time/material clauses, and dangers', () => {
  assert.equal(interestUpdate(''), null);
  assert.equal(interestUpdate('random chat message'), null);

  // Explicit update/change/set patterns
  assert.equal(interestUpdate('update her interest to dinosaurs'), 'dinosaurs');
  assert.equal(interestUpdate('change his interest is fire trucks'), 'fire trucks');
  assert.equal(interestUpdate('set their interest to wooden trains'), 'wooden trains');
  assert.equal(interestUpdate('set interest bubbles'), 'bubbles');

  // Subject + love/like/into/obsessed patterns
  assert.equal(interestUpdate('she now loves rockets'), 'rockets');
  assert.equal(interestUpdate('my toddler is really into farm animals'), 'farm animals');
  assert.equal(interestUpdate('my 2-year-old daughter likes stickers'), 'stickers');
  assert.equal(interestUpdate('twins are into trains, we only have 5 minutes'), 'trains');
  assert.equal(interestUpdate('twins obsessed with trains, we only have 5 minutes'), 'trains');
  assert.equal(interestUpdate('twins are obsessed with trains, we only have 5 minutes'), null);
  assert.equal(interestUpdate('he loves dinosaurs and 10 min left'), 'dinosaurs');
  assert.equal(interestUpdate('is into ducks'), 'ducks');
  assert.equal(interestUpdate('now likes boats'), 'boats');

  // Negations must be rejected
  assert.equal(interestUpdate('she is not into dinosaurs anymore'), null);
  assert.equal(interestUpdate('he no longer loves trucks'), null);
  assert.equal(interestUpdate("they don't like trains"), null);
  assert.equal(interestUpdate('never interested in blocks'), null);
  assert.equal(interestUpdate("my child isn't really into puzzles"), null);

  // Dangerous items must be rejected
  assert.equal(interestUpdate('she loves coins'), null);
  assert.equal(interestUpdate('update interest to small beads'), null);
  assert.equal(interestUpdate('he is obsessed with marbles'), null);
});
