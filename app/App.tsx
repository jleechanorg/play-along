import React, { useMemo, useRef } from 'react';
import { SafeAreaView, Platform } from 'react-native';
import { ChatView, useChat, createStreamTransport, ChatThemeProvider } from 'react-native-ai-chat-kit';
import { buildAsk, parseAnswer, guestHeaders, Session } from './src/transport';
import { GameCard } from './src/GameCard';
const API_BASE = process.env.EXPO_PUBLIC_API_BASE ?? (Platform.OS === 'web' ? '' : 'https://playalong-nuf24ayg7a-uc.a.run.app');
export default function App() {
  const session = useRef<Session>({ ageMonths: 36, track: 'social_pretend', rung: 4, interest: 'dinosaurs, blocks, pretend soup' });
  const guestId = useMemo(() => 'expo-' + Math.random().toString(36).slice(2, 14), []);
  const transport = useMemo(() => createStreamTransport({
    url: API_BASE + '/api/chat', format: 'text',
    headers: () => guestHeaders(guestId),
    body: (messages: any) => buildAsk(messages, session.current, 'turn-' + Date.now().toString(36)),
    parser: (raw: string) => parseAnswer(raw) as any,
  }), [guestId]);
  const chat = useChat({ transport } as any);
  return (<ChatThemeProvider><SafeAreaView style={{ flex: 1 }}>
    <ChatView {...chat} toolRenderers={{ game_card: GameCard }} quickReplies keyboardVerticalOffset={0} />
  </SafeAreaView></ChatThemeProvider>);
}
