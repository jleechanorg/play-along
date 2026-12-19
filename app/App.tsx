import React, { useMemo, useRef, useState } from 'react';
import { SafeAreaView, Platform, Pressable, Text, View } from 'react-native';
import { ChatView, useChat, ChatThemeProvider } from 'react-native-ai-chat-kit';
import { createPlayAlongTransport, type Session } from './src/transport';
import { GameCard } from './src/GameCard';
import { CHILD_TAPS, childTap, enterChildMode, exitChildMode, loadGuestId, loadSession, saveSession, sessionProgress, type ChildState, type KV } from './src/state';

const API_BASE = process.env.EXPO_PUBLIC_API_BASE ?? (Platform.OS === 'web' ? '' : 'https://playalong-nuf24ayg7a-uc.a.run.app');
// Web: localStorage (guest id + session survive reload, dist parity).
// Native: in-memory for now — guest/session reset per launch until a native
// store (AsyncStorage/SecureStore) slice lands; no new native dep here.
const memory = new Map<string, string>();
const store: KV = Platform.OS === 'web' && typeof localStorage !== 'undefined' ? localStorage : {
  getItem: k => memory.get(k) ?? null, setItem: (k, v) => { memory.set(k, v); }, removeItem: k => { memory.delete(k); },
};

export default function App() {
  const session = useRef<Session>(loadSession(store));
  const guestId = useMemo(() => loadGuestId(store, () => 'expo-' + Math.random().toString(36).slice(2) + Date.now().toString(36)), []);
  const [child, setChild] = useState<ChildState>({ on: false, story: '', storyVariant: 0, againVariant: 0 });
  const transport = useMemo(
    () => createPlayAlongTransport({ apiBase: API_BASE, guestId, getSession: () => session.current, onSession: s => saveSession(store, s) }),
    [guestId],
  );
  const chat = useChat({ transport, backgroundRecovery: false });
  const turns = chat.messages.filter(m => m.role === 'user').length;
  if (child.on) {
    return (
      <ChatThemeProvider colorScheme="auto">
        <SafeAreaView style={{ flex: 1, padding: 24, gap: 16 }}>
          <Text style={{ fontSize: 28, lineHeight: 40 }}>{child.story}</Text>
          {CHILD_TAPS.map(t => (
            <Pressable key={t.prompt} accessibilityRole="button" onPress={() => setChild(c => childTap(c, t.prompt, session.current.interest))}
              style={{ minHeight: 84, borderRadius: 22, backgroundColor: '#f3efff', alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ fontSize: 24 }}>{t.label}</Text>
            </Pressable>
          ))}
          <Pressable accessibilityRole="button" onPress={() => setChild(exitChildMode)} style={{ minHeight: 56, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ fontSize: 18 }}>Grown-up view</Text>
          </Pressable>
        </SafeAreaView>
      </ChatThemeProvider>
    );
  }
  return (
    <ChatThemeProvider colorScheme="auto">
      <SafeAreaView style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: 16, paddingTop: 8, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Text accessibilityLiveRegion="polite" style={{ flex: 1 }}>{sessionProgress(turns)}</Text>
          <Pressable accessibilityRole="button" onPress={() => setChild(enterChildMode(session.current.interest))} style={{ padding: 10 }}>
            <Text>Child mode</Text>
          </Pressable>
        </View>
        <ChatView
          messages={chat.messages}
          send={chat.send}
          stop={chat.stop}
          retry={chat.retry}
          isStreaming={chat.isStreaming}
          rateMessage={chat.rateMessage}
          editMessage={chat.editMessage}
          deleteMessage={chat.deleteMessage}
          flushQueue={chat.flushQueue}
          allowContinue={false}
          selectBranch={chat.selectBranch}
          selectVersion={chat.selectVersion}
          respondToTool={chat.respondToTool}
          toolRenderers={{ game_card: GameCard }}
          quickReplies
          keyboardVerticalOffset={0}
          suggestions={['They love dinosaurs and blocks', 'We only have 5 minutes', 'They are ignoring the toy']}
          emptyState={(
            <View style={{ padding: 24, gap: 8 }}>
              <Text style={{ fontSize: 28, fontWeight: '700' }}>PlayAlong</Text>
              <Text>Tell me your child's age and what they love, in your own words. I'll give you one game at a time.</Text>
            </View>
          )}
          placeholder="Type anything — what happened, or ask for a different game, quieter, a story…"
        />
      </SafeAreaView>
    </ChatThemeProvider>
  );
}
