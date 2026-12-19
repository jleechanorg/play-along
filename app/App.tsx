import React, { useMemo, useRef } from 'react';
import { SafeAreaView, Platform, Text, View } from 'react-native';
import { ChatView, useChat, ChatThemeProvider } from 'react-native-ai-chat-kit';
import { createPlayAlongTransport, type Session } from './src/transport';
import { GameCard } from './src/GameCard';

const API_BASE = process.env.EXPO_PUBLIC_API_BASE ?? (Platform.OS === 'web' ? '' : 'https://playalong-nuf24ayg7a-uc.a.run.app');

export default function App() {
  const session = useRef<Session>({ ageMonths: 36, track: 'social_pretend', rung: 4, interest: 'dinosaurs, blocks, pretend soup' });
  const guestId = useMemo(() => 'expo-' + Math.random().toString(36).slice(2, 14), []);
  const transport = useMemo(
    () => createPlayAlongTransport({ apiBase: API_BASE, guestId, getSession: () => session.current }),
    [guestId],
  );
  const chat = useChat({ transport, backgroundRecovery: false });
  return (
    <ChatThemeProvider colorScheme="auto">
      <SafeAreaView style={{ flex: 1 }}>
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
