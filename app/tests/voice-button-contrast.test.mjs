import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract only: the Node suite does not mount React Native.
const source = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');

function extractVoiceButtonBody() {
  const fnIdx = source.indexOf('function VoiceButton(');
  assert.ok(fnIdx >= 0, 'VoiceButton component must exist');
  const endIdx = source.indexOf('\nconst styles =', fnIdx);
  assert.ok(endIdx > fnIdx, 'VoiceButton body boundary must exist');
  return source.slice(fnIdx, endIdx);
}

test('VoiceButton reads dark color scheme before early returns and applies textDark to indicator', () => {
  const body = extractVoiceButtonBody();
  const darkHookIdx = body.indexOf("const dark = useColorScheme() === 'dark';");
  const firstReturnIdx = body.indexOf('if (Platform.OS');
  assert.ok(darkHookIdx >= 0, 'VoiceButton must read useColorScheme() === \'dark\'');
  assert.ok(
    firstReturnIdx > darkHookIdx,
    'useColorScheme() hook must run before early returns',
  );
  assert.match(
    body,
    /<Text\s+style=\{\[\{\s*fontSize:\s*18\s*\},\s*dark && styles\.textDark\]\}>\{listening \? '●' : '🎤'\}<\/Text>/,
  );
  assert.match(source, /textDark:\s*\{\s*color:\s*'#fff'\s*\}/);
});
