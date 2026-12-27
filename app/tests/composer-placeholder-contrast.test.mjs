import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract only: the Node suite does not mount React Native.
const source = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');

function extractSelfClosingPrimitive(tag) {
  const openTag = `<${tag}`;
  const start = source.indexOf(openTag);
  assert.ok(start >= 0, `${tag} must exist in App.tsx`);
  const end = source.indexOf('/>', start);
  assert.ok(end > start, `${tag} must be self-closing`);
  return source.slice(start, end + 2);
}

function relativeLuminance(hex) {
  const clean = hex.replace('#', '');
  const rgb = [0, 2, 4].map(i => parseInt(clean.slice(i, i + 2), 16) / 255);
  const lin = rgb.map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

function contrastRatio(hexA, hexB) {
  const a = relativeLuminance(hexA);
  const b = relativeLuminance(hexB);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

test('ComposerPrimitive.Input sets readable placeholderTextColor in dark mode', () => {
  const input = extractSelfClosingPrimitive('ComposerPrimitive.Input');
  const match = input.match(/placeholderTextColor=\{dark \? '(#[0-9a-fA-F]{6})' : undefined\}/);
  assert.ok(match, 'Input must set placeholderTextColor when dark mode is active');

  const bgMatch = source.match(/rootDark:\s*\{\s*backgroundColor:\s*'(#[0-9a-fA-F]{6})'\s*\}/);
  assert.ok(bgMatch, 'rootDark backgroundColor must exist in styles');

  const ratio = contrastRatio(match[1], bgMatch[1]);
  assert.ok(ratio >= 4.5, `dark placeholder contrast ratio ${ratio.toFixed(2)} must be >= 4.5`);
});
