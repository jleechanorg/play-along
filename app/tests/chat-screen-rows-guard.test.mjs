import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract only: the Node suite does not mount React Native.
const source = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');

function extractRowsHelpers() {
  const keyMatch = source.match(/const rowsKey = (messages\.map\([\s\S]*?\)\.join\('\|'\));/);
  assert.ok(keyMatch, 'ChatScreen rowsKey computation must exist in App.tsx');

  const bodyMatch = source.match(/props\.onRows\(messages\.flatMap\(m => \{([\s\S]*?)\n    \}\)\);/);
  assert.ok(bodyMatch, 'ChatScreen onRows mapper must exist in App.tsx');

  // Strip TypeScript `as ...` casts so plain Node can execute the extracted body.
  const jsBody = bodyMatch[1]
    .replace(/ as \{ text\?: unknown \}/g, '')
    .replace(/ as \{ text: string \}/g, '')
    .replace(/ as \{ args\?: \{ title\?: unknown \} \} \| undefined/g, '')
    .replace(/ as Row\['role'\]/g, '');

  const buildRowsKey = new Function('messages', `return (${keyMatch[1]});`);
  const mapRows = new Function('messages', `return messages.flatMap(m => {${jsBody}\n});`);
  return { buildRowsKey, mapRows };
}

test('ChatScreen rowsKey and onRows guard non-string text parts and malformed gameTitle values', () => {
  const { buildRowsKey, mapRows } = extractRowsHelpers();

  const messages = [
    {
      id: 'm1',
      role: 'user',
      content: [
        { type: 'text', text: undefined },
        { type: 'text', text: 123 },
        { type: 'text', text: '  Dino time  ' },
      ],
    },
    {
      id: 'm2',
      role: 'assistant',
      content: [
        { type: 'text', text: 'Let us stomp.' },
        { type: 'tool-call', args: { title: '   ' } },
      ],
    },
    {
      id: 'm3',
      role: 'assistant',
      content: [
        { type: 'text', text: 'Roar together.' },
        { type: 'tool-call', args: { title: 42 } },
      ],
    },
    {
      id: 'm4',
      role: 'assistant',
      content: [
        { type: 'text', text: 'Next round.' },
        { type: 'tool-call', args: { title: '  Dino Stomp  ' } },
      ],
    },
    {
      id: 'm5',
      role: 'assistant',
      content: [
        { type: 'text', text: null },
        { type: 'text', text: '   ' },
      ],
    },
  ];

  // rowsKey must not throw on non-string text parts
  assert.equal(
    buildRowsKey(messages),
    'm1:0,0,13|m2:13,tool-call|m3:14,tool-call|m4:11,tool-call|m5:0,3',
  );

  // onRows must drop non-string text parts, omit blank/non-string gameTitle, and trim valid gameTitle
  assert.deepEqual(mapRows(messages), [
    { role: 'user', text: 'Dino time' },
    { role: 'assistant', text: 'Let us stomp.' },
    { role: 'assistant', text: 'Roar together.' },
    { role: 'assistant', text: 'Next round.', gameTitle: 'Dino Stomp' },
  ]);
});
