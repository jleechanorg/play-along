import test from 'node:test'; import assert from 'node:assert';
import { buildAsk, parseAnswer, QUICK_REPLIES, outcomeOf } from '../src/transport.ts';
test('buildAsk maps session+history, clamps age/rung', () => {
  const a = buildAsk([{role:'user',content:'hi'},{role:'assistant',content:'hello'},{role:'user',content:'more'}],
    {ageMonths:99,track:'memory',rung:9,interest:'cats'}, 'turn-1234567890');
  assert.equal(a.age_months,36); assert.equal(a.rung,6); assert.equal(a.message,'more');
  assert.deepEqual(a.history,[{role:'user',text:'hi'},{role:'assistant',text:'hello'}]);
});
test('buildAsk reads assistant-ui message parts (no content field)', () => {
  const a = buildAsk([
    {role:'user',parts:[{type:'text',text:'soup please'}]},
    {role:'assistant',parts:[{type:'text',text:'Try this'},{type:'tool-call',toolCallId:'g',toolName:'game_card',args:{title:'T'}}]},
    {role:'user',parts:[{type:'text',text:'Did it alone'}]},
  ], {ageMonths:36,track:'social_pretend',rung:4}, 'turn-parts');
  assert.equal(a.message,'Did it alone');
  assert.deepEqual(a.history,[{role:'user',text:'soup please'},{role:'assistant',text:'Try this'}]);
});
test('parseAnswer returns reply + card object', () => {
  assert.deepEqual(parseAnswer(JSON.stringify({reply:'Try this',card:{title:'T',play:'P',watch_for:'W'}})),
    {reply:'Try this',card:{title:'T',play:'P',watch_for:'W',script:'“Your turn — what happens next?”'}});
});
test('parseAnswer rejects bad shape', () => assert.throws(() => parseAnswer('{"reply":"x","card":{"title":"T"}}')));

test('only four explicit per-message outcome intents authorize the wire enum', () => {
  assert.equal(QUICK_REPLIES.length,4);
  for (const [i,reply] of QUICK_REPLIES.entries()) {
    const typed={id:'typed',role:'user',content:reply.label};
    const tapped={...typed,id:'tap',metadata:{custom:{playAlongOutcome:reply.id}}};
    assert.equal(outcomeOf(typed),undefined);
    assert.equal(outcomeOf({...tapped,content:'a free note'}),undefined);
    assert.equal(outcomeOf({...tapped,id:undefined}),undefined);
    assert.equal(outcomeOf(tapped),['alone','help','notyet','notyet'][i]);
    const s={ageMonths:30,track:'memory',rung:4};
    assert.equal(buildAsk([tapped],s,'turn-id').outcome,['alone','help','notyet','notyet'][i]);
    assert.equal(buildAsk([tapped,typed],s,'turn-id').outcome,undefined);
  }
});