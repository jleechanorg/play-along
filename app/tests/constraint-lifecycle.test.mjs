import test from 'node:test'; import assert from 'node:assert';
import { mergeConstraints, parseConstraints, parseFlex } from '../src/logic.ts';
import { createAssistantChatModel } from '../src/assistantAdapter.ts';

// Materials/constraint lifecycle: current materials and free hands clear
// stale constraints; negated/story mentions never invent inventory.

test('lifecycle: voices-only persists, blanket clears no-materials, free hands + blocks clear voices-only', () => {
  let c = mergeConstraints(undefined, 'no materials, voices only');
  assert.match(c, /no materials/); assert.match(c, /voices only/);
  c = mergeConstraints(c, 'Bedtime, we have a blanket now');
  assert.doesNotMatch(c, /no materials/);
  assert.match(c, /materials: blanket/);
  c = mergeConstraints(c, 'Both hands are free now, we have blocks');
  assert.doesNotMatch(c, /voices only/);
  assert.match(c, /materials: blocks/);
});

test('lifecycle: hands-free availability is not a restriction; negated voices-only clears', () => {
  assert.doesNotMatch(mergeConstraints('voices only', 'hands free now') || '', /voices only/);
  assert.doesNotMatch(mergeConstraints('voices only', 'Both hands free now, not voices only anymore') || '', /voices only/);
  const c = mergeConstraints(undefined, "I'm hands-free now, we have blocks");
  assert.doesNotMatch(c || '', /voices only/);
  assert.match(c, /materials: blocks/);
  assert.match(parseConstraints('voices only please'), /voices only/);
  assert.match(parseConstraints('hands-free game please'), /voices only/);
});

test('lifecycle: per-material negation drops only the negated item', () => {
  assert.equal(mergeConstraints(undefined, 'no blanket, we have pillows now'), 'materials: pillows');
  assert.equal(mergeConstraints(undefined, 'we have no blanket, only pillows now'), 'materials: pillows');
  const c = mergeConstraints('no materials', 'only blanket and pillows, no blocks');
  assert.doesNotMatch(c, /no materials/);
  assert.match(c, /materials: pillows and blanket/);
  assert.match(c, /no blocks/);
  assert.doesNotMatch(c, /materials:[^;]*blocks/);
});

test('lifecycle: positively named blocks clear no-blocks; only-blocks records materials', () => {
  const c = mergeConstraints('no blocks', 'only blocks now');
  assert.doesNotMatch(c, /no blocks/);
  assert.match(c, /materials: blocks/);
});

test('lifecycle: one hand free is capability, one hand only persists; doll is not hands-full', () => {
  const free = mergeConstraints(undefined, 'I have one hand free, we have blocks');
  assert.doesNotMatch(free || '', /one hand/);
  assert.match(free, /materials: blocks/);
  assert.match(parseConstraints('one hand only, she loves dinosaurs'), /one hand/);
  assert.match(parseConstraints('phone in one hand'), /one hand/);
  assert.doesNotMatch(parseConstraints("she's holding the baby doll, we have pillows"), /hands full/);
  assert.match(parseConstraints('my hands are full, holding the baby'), /hands full/);
  assert.doesNotMatch(parseConstraints('hands full of blocks'), /hands full/);
});

test('lifecycle: story/pretend mentions never clear or record materials', () => {
  assert.match(mergeConstraints('no materials', 'Tell a story about a blanket across the river'), /no materials/);
  assert.doesNotMatch(mergeConstraints(undefined, 'Pretend we have blocks') || '', /materials:/);
  assert.doesNotMatch(parseConstraints('just voices in the story please'), /voices only/);
});

test('lifecycle: driving context keeps voices-only and adds no materials until parked', () => {
  const c = mergeConstraints('car seat; driving; voices only', 'Both hands are free now, we have blocks');
  assert.match(c, /voices only/);
  assert.doesNotMatch(c, /materials:/);
  const parked = mergeConstraints(c, 'Parked now, both hands free, we have blocks');
  assert.doesNotMatch(parked, /voices only|driving|car seat/);
  assert.match(parked, /materials: blocks/);
});

test('lifecycle: safety turn does not flip its own card via same-turn merge', async () => {
  let session = { ageMonths: 36, ageKnown: true, interest: 'dinosaurs', constraints: 'no materials' };
  let fetches = 0;
  const model = createAssistantChatModel({
    apiBase: '', guestId: 'guest-1234567890', sleepFn: async () => {},
    getSession: () => session, onSession: (s) => { session = s; },
    fetchFn: async () => { fetches++; throw new Error('local turn must not fetch'); },
  });
  const out = [];
  for await (const x of model.run({
    messages: [{ id: 'u1', role: 'user', content: [{ type: 'text', text: 'Hypothetically what if dry beans got out, we have a blanket now' }] }],
    abortSignal: new AbortController().signal,
  })) out.push(x);
  assert.equal(fetches, 0);
  const last = out[out.length - 1].content;
  const card = last.find(p => p.type === 'tool-call')?.args ?? null;
  assert.ok(card, 'hypothetical beans gets alternative card');
  assert.doesNotMatch(card.play, /\bballs?\b|\bbowl\b|\bbasket\b/i);
  assert.match(session.constraints, /no materials/);
});

test('lifecycle follow-up: release variants, downgrade, negation, possession false-positives', () => {
  assert.doesNotMatch(mergeConstraints('hands full', 'my hands are free') || '', /hands full/);
  assert.doesNotMatch(mergeConstraints('voices only', 'hands free again') || '', /voices only/);
  assert.doesNotMatch(mergeConstraints('voices only', 'I can use both hands now') || '', /voices only/);
  assert.equal(mergeConstraints('hands full', 'one hand free now'), 'one hand');
  assert.doesNotMatch(parseConstraints('not voices only anymore'), /voices only/);
  assert.doesNotMatch(parseConstraints('no longer hands full'), /hands full/);
  assert.doesNotMatch(mergeConstraints(undefined, "we don't have blocks") || '', /materials:/);
  assert.doesNotMatch(mergeConstraints('no materials; no blocks', 'we have to put the blocks away') || '', /materials:/);
  assert.match(mergeConstraints('no materials; no blocks', 'we have to put the blocks away'), /no blocks/);
  const wash = mergeConstraints('no materials', 'bedtime, blanket is in the wash, voices only');
  assert.match(wash, /voices only/); assert.doesNotMatch(wash, /materials:/);
  assert.doesNotMatch(mergeConstraints('voices only', 'we have blocks') || '', /materials:/);
});

test('lifecycle follow-up: tier exclusivity and 160-char whole-label cap', () => {
  assert.equal(mergeConstraints(undefined, 'voices only, my hands are full, one hand only'), 'voices only');
  const big = mergeConstraints(
    'quieter; twins; both at the same time; no turn-taking; no full-sentence demands; counts to 20; 30 minutes; shy; wild energy; seated',
    'voices only, we have cushions and socks and pillows and blanket and blocks');
  assert.ok(big.length <= 160, big);
  assert.match(big, /voices only/);
  for (const part of big.split('; ')) assert.ok(part.trim().length > 1, big);
});

test('lifecycle: explicit quiet restrictions do not release quiet play', async () => {
  const { readFileSync } = await import('node:fs');
  const dist = readFileSync(new URL('../../dist/index.html', import.meta.url), 'utf8');
  const lines = dist.split('\n');
  const helper = lines.find(line => line.startsWith('function quietRestriction(')) || '';
  const energy = lines.filter(line => line.includes("flex.energy='big'") || line.includes("flex.energy='calm'"))
    .filter(line => line.startsWith(' if(') || line.startsWith(' else if(')).slice(0, 3);
  const classifyServedEnergy = new Function('low', helper + '\nconst flex={};\n' + energy.join('\n') + '\nreturn flex.energy;');
  for (const msg of ['Please keep it quiet, no loud sounds', 'No loud sounds please',
    'Avoid loud noises', 'No roaring please', 'No crashing please',
    'Not loud please', 'He is roaring but no loud sounds please']) {
    assert.match(parseConstraints(msg), /quieter/, msg);
    assert.match(mergeConstraints('quieter', msg) || '', /quieter/, msg);
    assert.equal(parseFlex(msg).energy, 'calm', msg);
    assert.equal(classifyServedEnergy(msg.toLowerCase()), 'calm', msg);
  }
  for (const louder of ['She is roaring with big energy', 'She is playing piano loudly']) {
    assert.doesNotMatch(mergeConstraints('quieter', louder) || '', /quieter/, louder);
    assert.equal(classifyServedEnergy(louder.toLowerCase()), 'big', louder);
  }
});
