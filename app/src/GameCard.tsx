import React from 'react';
import { View, Text, StyleSheet, useColorScheme } from 'react-native';
import type { ToolRendererProps } from 'react-native-ai-chat-kit';
import type { GameCardData } from './transport';

// Kit 0.6.1 passes { part, args, result, state, message, send, defaultCard };
// `args` is the card the transport put on the tool-call-start chunk.
// The kit invokes the renderer as a plain function call, so hooks must live in
// a child component returned as an element (direct hooks crash React #310).
export function GameCard(props: ToolRendererProps<GameCardData, GameCardData>) {
  return <GameCardInner {...props} />;
}
function GameCardInner({ args }: ToolRendererProps<GameCardData, GameCardData>) {
  const dark = useColorScheme() === 'dark';
  const c: Partial<GameCardData> = args ?? {};
  return (
    <View style={[styles.card, dark && styles.dark]}>
      <Text style={[styles.title, dark && styles.textDark]}>{c.title}</Text>
      <Text style={dark && styles.textDark}>{c.play}</Text>
      <Text style={[styles.watch, dark && styles.textDark]}>Watch for: {c.watch_for}</Text>
    </View>
  );
}
const styles = StyleSheet.create({
  card: { padding: 16, borderRadius: 16, backgroundColor: '#f3efff', gap: 8, marginVertical: 6 },
  dark: { backgroundColor: '#241b3a' },
  title: { fontSize: 20, fontWeight: '700' },
  watch: { opacity: 0.85 },
  textDark: { color: '#fff' },
});
