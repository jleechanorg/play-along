import React, { useEffect, useMemo, useRef, useState } from 'react';
import { SafeAreaView, Platform, Pressable, ScrollView, Share, Text, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ChatView, useChat, ChatThemeProvider } from 'react-native-ai-chat-kit';
import { createPlayAlongTransport, type Session } from './src/transport';
import { GameCard } from './src/GameCard';
import { CHILD_TAPS, childTap, enterChildMode, exitChildMode, loadGuestId, loadSession, saveSession, sessionProgress, parseShareLink, shareMessage, shareBaseUrl, resetAll, resetTap, type ChildState, createResilientStore, type KV } from './src/state';

const API_BASE = process.env.EXPO_PUBLIC_API_BASE ?? (Platform.OS === 'web' ? '' : 'https://playalong-nuf24ayg7a-uc.a.run.app');
// Web: localStorage (guest id + session survive reload, dist parity).
// Native: AsyncStorage (in Expo Go) behind a resilient sync cache — guest
// id + session survive relaunch; any backend failure falls back to
// memory-only for the session instead of crashing.
const nativeStore = Platform.OS === 'web' ? null : createResilientStore(AsyncStorage);
const store: KV = Platform.OS === 'web' && typeof localStorage !== 'undefined' ? localStorage : nativeStore!;
// Share/deep link straight into child mode on web (?child=1).
const startInChild = Platform.OS === 'web' && typeof location !== 'undefined' && /[?&]child=1\b/.test(location.search);

export default function App() {
  const session = useRef<Session>(loadSession(store));
  // Inbound share link (?play=1&age=&interest=) overrides age/interest once,
  // matching dist; the result is persisted so a reload keeps playing it.
  if (Platform.OS === 'web' && typeof location !== 'undefined') {
    const shared = parseShareLink(location.search, session.current);
    if (shared && (shared.ageMonths !== session.current.ageMonths || shared.interest !== session.current.interest)) {
      session.current = shared; saveSession(store, shared);
    }
  }
  const [guestId, setGuestId] = useState(() => loadGuestId(store, () => 'expo-' + Math.random().toString(36).slice(2) + Date.now().toString(36)));
  const [ready, setReady] = useState(Platform.OS === 'web');
  useEffect(() => { // native: hydrate cache, then adopt persisted guest/session
    if (!nativeStore) return;
    let live = true;
    nativeStore.hydrate().then(() => {
      if (!live) return;
      session.current = loadSession(store);
      setGuestId(loadGuestId(store, () => guestId));
      setReady(true);
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [child, setChild] = useState<ChildState>(() => startInChild ? enterChildMode(session.current.interest) : { on: false, story: '', storyVariant: 0, againVariant: 0 });
  const transport = useMemo(
    () => createPlayAlongTransport({ apiBase: API_BASE, guestId, getSession: () => session.current, onSession: s => saveSession(store, s) }),
    [guestId],
  );
  const chat = useChat({ transport, backgroundRecovery: false });
  const turns = chat.messages.filter(m => m.role === 'user').length;
  const [shareNote, setShareNote] = useState('');
  const [resetArmedAt, setResetArmedAt] = useState<number | null>(null);
  const onStartOver = () => {
    const r = resetTap(resetArmedAt, Date.now());
    setResetArmedAt(r.armedAt);
    if (!r.confirmed) return;
    session.current = resetAll(store);
    chat.clear();
    setShareNote('Started over — tell me your child\'s age and what they love.');
  };
  const onShare = async () => {
    const msg = shareMessage(session.current, shareBaseUrl(Platform.OS, Platform.OS === 'web' && typeof location !== 'undefined' ? location.origin : undefined));
    try {
      if (Platform.OS === 'web') {
        const nav = navigator as Navigator & { share?: (d: { title: string; text: string; url: string }) => Promise<void> };
        if (nav.share) { await nav.share(msg); setShareNote('Shared — they land straight in this round.'); return; }
        await navigator.clipboard.writeText(msg.url);
        setShareNote('Link copied — send it to another caregiver; no install needed.');
        return;
      }
      await Share.share({ title: msg.title, message: msg.text + ' ' + msg.url, url: msg.url });
    } catch { setShareNote(msg.url); } // never dead-end: show the link itself
  };
  if (!ready) return (<ChatThemeProvider colorScheme="auto"><SafeAreaView style={{ flex: 1, padding: 24 }}><Text>PlayAlong…</Text></SafeAreaView></ChatThemeProvider>);
  if (child.on) {
    return (
      <ChatThemeProvider colorScheme="auto">
        <SafeAreaView style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ padding: 24, gap: 16, maxWidth: 560, width: '100%', alignSelf: 'center' }}>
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
        </ScrollView>
        </SafeAreaView>
      </ChatThemeProvider>
    );
  }
  return (
    <ChatThemeProvider colorScheme="auto">
      <SafeAreaView style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: 16, paddingTop: 8, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Text accessibilityLiveRegion="polite" style={{ flex: 1 }}>{sessionProgress(turns)}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Share this round" onPress={onShare} style={{ padding: 10 }}>
            <Text>Share</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={() => setChild(enterChildMode(session.current.interest))} style={{ padding: 10 }}>
            <Text>Child mode</Text>
          </Pressable>
        </View>
        {shareNote ? <Text accessibilityLiveRegion="polite" selectable style={{ paddingHorizontal: 16, paddingBottom: 4 }}>{shareNote}</Text> : null}
        {turns > 0 ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Start over" onPress={onStartOver} style={{ paddingHorizontal: 16, paddingVertical: 6, alignSelf: 'flex-start' }}>
            <Text>{resetArmedAt ? 'Tap again to start over — clears age, interests, and this chat' : 'Start over'}</Text>
          </Pressable>
        ) : null}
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
