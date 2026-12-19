import React from 'react';
import { View, Text, StyleSheet, useColorScheme } from 'react-native';
export function GameCard({ part }: any) {
  const dark = useColorScheme() === 'dark';
  const c = part?.args ?? {};
  return (<View style={[styles.card, dark && styles.dark]}>
    <Text style={[styles.title, dark && styles.textDark]}>{c.title}</Text>
    <Text style={dark && styles.textDark}>{c.play}</Text>
    <Text style={[styles.watch, dark && styles.textDark]}>Watch for: {c.watch_for}</Text>
  </View>);
}
const styles = StyleSheet.create({
  card:{padding:16,borderRadius:16,backgroundColor:'#f3efff',gap:8,marginVertical:6},
  dark:{backgroundColor:'#241b3a'}, title:{fontSize:20,fontWeight:'700'},
  watch:{opacity:0.85}, textDark:{color:'#fff'}});
