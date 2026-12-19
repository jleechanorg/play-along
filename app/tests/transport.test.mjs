import test from 'node:test'; import assert from 'node:assert';
import { buildAsk, parseAnswer, QUICK_REPLIES } from '../src/transport.ts';
test('buildAsk maps session+history, clamps age/rung', () => {
  const a = buildAsk([{role:'user',content:'hi'},{role:'assistant',content:'hello'},{role:'user',content:'more'}],
    {ageMonths:99,track:'memory',rung:9,interest:'cats'}, 'turn-1234567890');
  assert.equal(a.age_months,36); assert.equal(a.rung,6); assert.equal(a.message,'more');
  assert.deepEqual(a.history,[{role:'user',text:'hi'},{role:'assistant',text:'hello'}]);
});
test('parseAnswer emits text+game_card+quick replies', () => {
  const c = parseAnswer(JSON.stringify({reply:'Try this',card:{title:'T',play:'P',watch_for:'W'}}));
  assert.equal(c[0].text,'Try this'); assert.equal(c[1].name,'game_card');
  assert.deepEqual(c[2].quickReplies, QUICK_REPLIES);
});
test('parseAnswer rejects bad shape', () => assert.throws(() => parseAnswer('{"reply":"x"}')));
