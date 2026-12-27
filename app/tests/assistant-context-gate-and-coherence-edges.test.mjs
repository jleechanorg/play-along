import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyContextGate,
  cleanCardText,
  coherentAnswer,
  stripInventedContext,
  stripInventedTitle,
} from '../src/assistantAdapter.ts';

test('stripInventedContext drops unstated hands, walking, and exhaustion claims', () => {
  const reply = [
    'Since your hands are full, try singing.',
    'No walking needed for this round.',
    'You sound exhausted today.',
    'Watch for a bright smile.',
  ].join(' ');
  assert.equal(stripInventedContext(reply, 'He likes dinosaurs.'), 'Watch for a bright smile.');
});

test('stripInventedContext keeps stated claims and honors negations and rewrites', () => {
  const reply = 'Hands are full right now. No walking needed here. You sound exhausted tonight.';
  assert.equal(
    stripInventedContext(reply, 'My hands are full and I am exhausted.'),
    reply,
  );
  // Hands full implies seated / no-walking is allowed.
  assert.equal(
    stripInventedContext('No walking needed for this one.', 'In the car seat'),
    'No walking needed for this one.',
  );
  // Released hands negate prior hands-full constraint.
  assert.equal(
    stripInventedContext('Hands are full right now. Watch for eye contact.', 'hands are free now', 'hands full'),
    'Watch for eye contact.',
  );
  // "hands full of <noun>" means carrying things, not hands-free constraint.
  assert.equal(
    stripInventedContext('Hands are full right now. Try clapping.', 'hands full of groceries'),
    'Try clapping.',
  );
  // Child being exhausted does not imply parent exhaustion.
  assert.equal(
    stripInventedContext('You must be exhausted. Keep it soft.', "She's exhausted after daycare."),
    'Keep it soft.',
  );
  // Negated tiredness drops exhaustion claim.
  assert.equal(
    stripInventedContext('You sound exhausted. Try peeking.', 'not tired anymore', 'exhausted'),
    'Try peeking.',
  );
  // Smart apostrophes are normalized for contractions.
  assert.equal(
    stripInventedContext('Since you’re tired, keep it seated.', 'I’m tired'),
    'Since you’re tired, keep it seated.',
  );
});

test('stripInventedContext scope differentiates reply vs card and always keeps safety', () => {
  const cardLine = 'Hold them while holding the baby and use voices only.';
  assert.equal(stripInventedContext(cardLine, 'Loves trucks.', undefined, 'reply'), '');
  assert.equal(stripInventedContext(cardLine, 'Loves trucks.', undefined, 'card'), cardLine);

  const safetyLine = 'Hands are full or not, keep small parts out of reach and call 911 if choking.';
  assert.equal(stripInventedContext(safetyLine, ''), safetyLine);
  assert.equal(stripInventedContext('Contact your pediatrician since you sound exhausted.', ''), 'Contact your pediatrician since you sound exhausted.');
});

test('stripInventedTitle cleans invented phrases and falls back to Play together', () => {
  assert.equal(stripInventedTitle('Dino Peekaboo', 'Loves dinos.'), 'Dino Peekaboo');
  assert.equal(
    stripInventedTitle('Dino Peekaboo — with your hands full', 'Loves dinos.'),
    'Dino Peekaboo',
  );
  assert.equal(
    stripInventedTitle('No walking needed — Dino Wave', 'Loves dinos.'),
    'Dino Wave',
  );
  assert.equal(stripInventedTitle('Hands are full', 'Loves dinos.'), 'Play together');
  assert.equal(
    stripInventedTitle('Hands are full game', 'my hands are full'),
    'Hands are full game',
  );
});

test('applyContextGate repairs emptied fields and deduplicates context acks', () => {
  const stripped = applyContextGate(
    {
      reply: 'Your hands are full. No walking needed.',
      card: {
        title: 'No walking needed',
        play: 'No walking needed.',
        watch_for: 'Hands are full so watch closely.',
        script: '“Peek!”',
      },
    },
    { note: 'He likes trucks.' },
  );
  assert.equal(stripped.card.title, 'Play together');
  assert.equal(
    stripped.card.play,
    'Show the first small move yourself, then wait and copy what they offer.',
  );
  assert.equal(stripped.card.watch_for, 'Notice a look, gesture, sound, or choice to stop.');
  assert.match(stripped.reply, /^Try Play together below — /);

  // When reply is null-card, returns clean stripped reply without inventing a card.
  const noCard = applyContextGate({ reply: 'You sound exhausted. Pause here.', card: null }, { note: '' });
  assert.equal(noCard.card, null);
  assert.equal(noCard.reply, 'Pause here.');

  // Does not duplicate an already-acknowledged exhausted / hands-full part.
  const deduped = applyContextGate(
    {
      reply: 'You sound exhausted already. Try this calm game.',
      card: {
        title: 'Calm Wave',
        play: 'Wave slowly together and pause for their turn.',
        watch_for: 'Watch for a small hand raise.',
        script: '“Bye-bye.”',
      },
    },
    { note: 'I am exhausted and skeptical this works.' },
  );
  const exhaustedCount = (deduped.reply.toLowerCase().match(/exhaust/g) || []).length;
  assert.equal(exhaustedCount, 1);
  assert.match(deduped.reply.toLowerCase(), /skeptic/);
});

test('coherentAnswer handles null cards, short play repair, quiet softening, and pronouns', () => {
  const nullCard = coherentAnswer({ reply: 'they walks over and smile.', card: null });
  assert.equal(nullCard.card, null);
  assert.equal(nullCard.reply, 'they walk over and smile.');

  // Too-short play triggers replacement or safe fallback card.
  const repaired = coherentAnswer(
    {
      reply: 'Try this.',
      card: { title: 'Short Card', play: 'Too short', watch_for: 'A smile.', script: '“Hi.”' },
    },
    'dinosaurs',
    { note: 'She loves dinosaurs.' },
  );
  assert.ok(repaired.card.play.length >= 12);
  assert.ok(repaired.reply.length > 0);

  // Quiet mode with keepsMechanic softens loud words in place instead of swapping card family.
  const quiet = coherentAnswer(
    {
      reply: 'Keep it calm. Try Loud Stomp.',
      card: {
        title: 'Loud Stomp',
        play: 'Stomp loudly and shout roar together.',
        watch_for: 'Watch for a loud bang.',
        script: '“Roar!”',
      },
    },
    'dinosaurs',
    { note: 'Please keep it quiet, baby is sleeping.' },
  );
  assert.match(quiet.card.play, /whisper softly/i);
  assert.doesNotMatch(quiet.card.play, /\bshout\b|\bloud\b|\bstomp\b/i);
  assert.match(quiet.card.script, /Shhh…/);

  // Explicit pronoun in constraints mirrors pronouns; "twins" skips mirroring.
  const mirrored = coherentAnswer(
    {
      reply: 'Watch their smile and little a dinosaurs is happy.',
      card: {
        title: 'Peek Fun',
        play: 'Hide the cup and let them find it right away.',
        watch_for: 'Notice their laugh.',
        script: '“Where did it go?”',
      },
    },
    'dinosaurs',
    { note: 'playing together', constraints: 'pronoun: she' },
  );
  assert.match(mirrored.reply, /her smile/i);
  assert.match(mirrored.reply, /dinosaurs are/i);
  assert.match(mirrored.reply, /little friend/i);
  assert.match(mirrored.card.play, /let her find it/i);

  const twins = coherentAnswer(
    {
      reply: 'Watch their smile.',
      card: {
        title: 'Share Ball',
        play: 'Roll the ball and wait for them to push it back.',
        watch_for: 'Notice their turn.',
        script: '“Your turn!”',
      },
    },
    'ball',
    { note: 'The twins want to play, she leads.' },
  );
  assert.match(twins.reply, /their smile/i);
});

test('coherentAnswer rewrites reply on mechanic mismatch while keeping first ack sentence', () => {
  const out = coherentAnswer(
    {
      reply: 'Sounds like a busy afternoon. Let us play peekaboo behind the couch now.',
      card: {
        title: 'Drum Beat',
        play: 'Tap a wooden spoon on a pot twice, then pause for their beat.',
        watch_for: 'Watch for a tap back.',
        script: '“Tap, tap!”',
      },
    },
    'music',
    { note: 'playing in the kitchen' },
  );
  assert.match(out.reply, /^Sounds like a busy afternoon\./);
  assert.match(out.reply, /Drum Beat below — /);
});

test('cleanCardText normalizes boilerplate, verb agreement, and punctuation artifacts', () => {
  assert.equal(
    cleanCardText('Call Poison Control and follow their instructions.'),
    "Call Poison Control and follow Poison Control's instructions.",
  );
  assert.equal(
    cleanCardText('Stay on the line and follow his instructions.'),
    "Stay on the line and follow the dispatcher's instructions.",
  );
  assert.equal(
    cleanCardText('Same mission game as last time, add one two-step demand now.'),
    'Play it again together, stretch it once: first clap once together, then freeze.',
  );
  assert.equal(
    cleanCardText('two-part instruction: . Keep the same mechanic forever.'),
    'First clap once together, then freeze. Play it again together, a little slower.',
  );
  assert.equal(
    cleanCardText('they tries and they pushes while she walk and he push and he supply.'),
    'they try and they push while she walks and he pushes and he supplies.',
  );
  assert.equal(
    cleanCardText('Notice them breathing softly —. Ready : .'),
    'Notice their breathing softly. Ready.',
  );
});
