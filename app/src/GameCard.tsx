import React from 'react';
import { View, Text, StyleSheet, useColorScheme } from 'react-native';
import type { GameCardData } from './transport';

// assistant-ui tool-call part renderer target: plain props, hooks are fine
// (assistant-ui renders this as a real component, unlike kit 0.6.1 which
// invoked tool renderers as plain function calls and crashed on hooks).
export function GameCard({ card }: { card: Partial<GameCardData> }) {
  const dark = useColorScheme() === 'dark';
  const play = typeof card.play === 'string' ? card.play.trim() : '';
  const script = typeof card.script === 'string' ? card.script.trim() : '';
  const notice = typeof card.watch_for === 'string' ? card.watch_for.trim().replace(/^Notice(?:\s*:\s*|\s+|$)/i, '').trim() : '';
  return (
    <View style={[styles.card, dark && styles.dark]}>
      <Text style={[styles.eyebrow, dark && styles.textDark]}>▶ Play this next</Text>
      {card.title?.trim() ? <Text accessibilityRole="header" style={[styles.title, dark && styles.textDark]}>{card.title}</Text> : null}
      {play ? <Text style={[styles.body, dark && styles.textDark]}>{play}</Text> : null}
      {script ? <Text style={[styles.script, dark && styles.textDark]}>Say this: {script}</Text> : null}
      {notice ? <Text style={[styles.watch, dark && styles.textDark]}>Notice: {notice}</Text> : null}
    </View>
  );
}
const styles = StyleSheet.create({
  card: { padding: 16, borderRadius: 16, backgroundColor: '#f3efff', gap: 8, marginVertical: 6 },
  dark: { backgroundColor: '#241b3a' },
  eyebrow: { fontSize: 12, fontWeight: '700', letterSpacing: 0.6, textTransform: 'uppercase', opacity: 0.75 },
  title: { fontSize: 20, fontWeight: '700' },
  body: { fontSize: 16, lineHeight: 23 },
  script: { fontSize: 16, lineHeight: 23, fontStyle: 'italic' },
  watch: { fontSize: 14, lineHeight: 20, opacity: 0.85 },
  textDark: { color: '#fff' },
});
