import React, { useEffect, useMemo, useRef, useState } from 'react';
import { SafeAreaView, Platform, Pressable, ScrollView, Share, StyleSheet, Text, View, useColorScheme, type FlatList } from 'react-native';
import type { ThreadMessage } from '@assistant-ui/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  AssistantRuntimeProvider, ComposerPrimitive, MessagePrimitive, ThreadPrimitive,
  useAuiState, useLocalRuntime,
} from '@assistant-ui/react-native';
import { createAssistantChatModel } from './src/assistantAdapter';
import { QUICK_REPLIES, type GameCardData, type Session } from './src/transport';
import { GameCard } from './src/GameCard';
import { CHILD_TAPS, childTap, enterChildMode, exitChildMode, loadGuestId, hydrateNativeSession, saveSession, parseShareLink, DEFAULT_SESSION, shareMessage, shareBaseUrl, resetTap, thinkingLabel, retainConversationTitles, saveNativeConversation, type NativeBootstrap, type ChildState, type Row, createResilientStore, type KV } from './src/state';
import { createCloudSync, CLOUD_STATUS_TEXT, type CloudStatus, type CloudSync, type LocalCopy } from './src/cloudSync';

const API_BASE = process.env.EXPO_PUBLIC_API_BASE ?? (Platform.OS === 'web' ? '' : 'https://playalong-nuf24ayg7a-uc.a.run.app');
const nativeStore = Platform.OS === 'web' ? null : createResilientStore(AsyncStorage);
const store: KV = Platform.OS === 'web' && typeof localStorage !== 'undefined' ? localStorage : nativeStore!;
const startInChild = Platform.OS === 'web' && typeof location !== 'undefined' && /[?&]child=1\b/.test(location.search);
const SUGGESTIONS = ['They love dinosaurs and blocks', 'We only have 5 minutes', 'They are ignoring the toy'];

interface WebView { copy: LocalCopy | null; generation: number; mountId: number; guest: boolean }
interface WebSession {
  view: WebView;
  status: CloudStatus;
  current: () => boolean;
  canPlay: () => boolean;
  capture: (copy: LocalCopy) => void;
  action: (fn: (sync: CloudSync) => void) => void;
}

export default function App() {
  return Platform.OS === 'web' ? <WebPlayAlong /> : <NativePlayAlong />;
}

const makeGuestId = () => 'expo-' + Math.random().toString(36).slice(2) + Date.now().toString(36);

function NativePlayAlong() {
  const [attempt, setAttempt] = useState(0);
  const [generation,setGeneration] = useState(0);
  const [result, setResult] = useState<NativeBootstrap | null | undefined>(undefined);
  const request = useRef<{ attempt: number; promise: Promise<NativeBootstrap | null> } | null>(null);
  useEffect(() => {
    let live = true;
    // Strict-mode effect replay shares one read/mint for this attempt.
    if (request.current?.attempt !== attempt) {
      request.current = { attempt, promise: hydrateNativeSession(nativeStore!, makeGuestId) };
    }
    request.current.promise.then(copy => { if (live) setResult(copy); }, () => { if (live) setResult(null); });
    return () => { live = false; };
  }, [attempt]);
  if (!result) return (
    <SafeAreaView style={{ flex: 1, padding: 24, gap: 12 }}>
      <Text accessibilityLiveRegion="polite">{result === null
        ? 'Could not read your saved play on this device. Retry before playing.'
        : 'PlayAlong…'}</Text>
      {result === null ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Retry" onPress={() => { setResult(undefined); setAttempt(n => n + 1); }}>
          <Text>Retry</Text>
        </Pressable>
      ) : null}
    </SafeAreaView>
  );
  return <PlaySession key={generation} native={result} onNativeResetComplete={()=>{
    setResult({guestId:result.guestId,session:{...DEFAULT_SESSION},conversation:[]});setGeneration(n=>n+1);
  }} />;
}

function WebPlayAlong() {
  const [view, setView] = useState<WebView>({ copy: null, generation: 0, mountId: 0, guest: false });
  const activeMount = useRef(0);
  const [cloudStatus, setCloudStatus] = useState<CloudStatus>('checking');
  const cloudRef = useRef<CloudSync | null>(null);
  useEffect(() => {
    let stop: (() => void) | undefined; let live = true;
    import('./src/cloud').then(({ createWebCloudBackend }) => {
      if (!live) return;
      const sync = createCloudSync({
        backend: createWebCloudBackend(), store,
        applyRemote: (copy, token, guest) => {
          // Scope change invalidates every callback from the old runtime
          // before React renders the new, separately mounted session.
          const mountId = ++activeMount.current;
          if (guest && token === 1 && typeof location !== 'undefined') {
            const shared = parseShareLink(location.search, copy?.session ?? DEFAULT_SESSION);
            if (shared) copy = { session: shared, conversation: copy?.conversation ?? [] };
          }
          setView({ copy, generation: token, mountId, guest });
        },
        onStatus: status => { if (live) setCloudStatus(status); },
      });
      cloudRef.current = sync;
      stop = sync.start();
    }).catch(() => { if (live) setCloudStatus('failed'); });
    return () => { live = false; activeMount.current++; stop?.(); cloudRef.current = null; };
  }, []);
  useEffect(()=>{
    if(typeof window==='undefined'||typeof document==='undefined')return;
    const refresh=()=>cloudRef.current?.refreshEraseScope();
    window.addEventListener('storage',refresh);document.addEventListener('visibilitychange',refresh);
    return ()=>{window.removeEventListener('storage',refresh);document.removeEventListener('visibilitychange',refresh);};
  },[]);
  const current = () => activeMount.current === view.mountId;
  const scopeReady = () => current() && cloudRef.current?.viewReady(view.generation) === true;
  const canPlay = () => current() && cloudRef.current?.ready(view.generation) === true;
  // Do not mount a playable runtime while identity/restore is unknown.
  // The synchronous predicate also fences stale callbacks before React remounts.
  if (!scopeReady()) return (
    <SafeAreaView style={{ flex: 1, padding: 24, gap: 12 }}>
      <Text accessibilityLiveRegion="polite">{cloudStatus === 'failed'
        ? 'Could not check your saved progress. Wait to play until it is restored.'
        : CLOUD_STATUS_TEXT[cloudStatus]}</Text>
      {['failed','erase-refresh','erase-pending','erase-local-pending','guest-erase-pending'].includes(cloudStatus) && cloudRef.current ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Retry" onPress={() => { if (current()) void cloudRef.current?.retry(); }}>
          <Text>Retry</Text>
        </Pressable>
      ) : null}
      {['erase-pending','erase-local-pending','guest-erase-pending','erase-keep-pending'].includes(cloudStatus)&&cloudRef.current?(
        <Pressable accessibilityRole="button" accessibilityLabel="Keep recovery and reload" onPress={()=>{const token=cloudRef.current?.eraseIntentToken();if(token&&typeof confirm==='function'&&confirm('Keep remaining local recovery copies and abandon this erase request? Then reload the current saved play.'))void cloudRef.current?.abandonEraseIntent(view.generation,token);}}>
          <Text>Keep recovery and reload</Text>
        </Pressable>
      ):null}
      {cloudStatus==='failed'&&cloudRef.current?.canEraseProgress()?(
        <Pressable accessibilityRole="button" accessibilityLabel="Erase saved play and local recovery" onPress={()=>{if(typeof confirm==='function'&&confirm('Erase this account’s saved play and all local recovery copies? Other accounts stay unchanged.'))void cloudRef.current?.eraseProgress(view.generation);}}><Text>Erase saved play and local recovery</Text></Pressable>
      ):null}
      {cloudStatus==='failed'&&cloudRef.current&&!cloudRef.current.signedIn()?(
        <Pressable accessibilityRole="button" accessibilityLabel="Erase guest saved play" onPress={()=>{if(typeof confirm==='function'&&confirm('Erase guest saved play and recovery in this browser? Your guest identity stays the same.'))void cloudRef.current?.eraseGuestProgress(view.generation);}}><Text>Erase guest saved play</Text></Pressable>
      ):null}
      {cloudRef.current?.signedIn() ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Sign out" onPress={() => { if (current()) void cloudRef.current?.signOut(); }}>
          <Text>Sign out</Text>
        </Pressable>
      ) : null}
    </SafeAreaView>
  );
  return <PlaySession key={view.mountId} web={{
    view, status: cloudStatus, current: scopeReady, canPlay,
    capture: copy => { if (canPlay()) cloudRef.current?.capture(copy, view.generation); },
    action: fn => { if (scopeReady() && cloudRef.current) fn(cloudRef.current); },
  }} />;
}

function PlaySession({ web, native, onNativeResetComplete }: { web?: WebSession; native?: NativeBootstrap; onNativeResetComplete?: () => void }) {
  // Web never reads generic legacy session keys: they may hold a previous
  // account. The controller supplies only verified guest or current UID data.
  const session = useRef<Session>(web ? web.view.copy?.session ?? { ...DEFAULT_SESSION } : native!.session);
  const nativeResetGuard = useRef<'idle' | 'working' | 'failed'>('idle');
  const [nativeReset, setNativeReset] = useState<'idle' | 'working' | 'failed'>('idle');
  const active = () => web ? web.canPlay() : nativeResetGuard.current === 'idle';
  const rowsRef = useRef<Row[]>(web?.view.copy?.conversation ?? native?.conversation ?? []);
  const capture = () => {
    if (active()) web?.capture({ session: session.current, conversation: rowsRef.current });
  };
  const [guestId] = useState(() => native ? native.guestId : loadGuestId(store, makeGuestId));
  const [ready, setReady] = useState(false);
  const lastCard = useRef<GameCardData | null>(null);
  const [hasCard, setHasCard] = useState(false); // restored text has no active game card
  const [child, setChild] = useState<ChildState>(() => startInChild && web?.view.guest && web.view.generation === 1 ? enterChildMode(session.current.interest) : { on: false, story: '', storyVariant: 0, againVariant: 0 });
  const adapter = useMemo(
    () => createAssistantChatModel({
      apiBase: API_BASE, guestId,
      streamingSupported: Platform.OS === 'web',
      getSession: () => session.current,
      canRun: active,
      fetchFn: (input, init) => active()
        ? fetch(input, init) : Promise.reject(new Error('inactive play scope')),
      onSession: s => {
        if (!active()) return;
        session.current = s;
        if (web) capture(); else saveSession(store, s);
      },
      onCard: c => { if (active()) { lastCard.current = c; setHasCard(c != null); } },
    }),
    [guestId],
  );
  const runtime = useLocalRuntime(adapter);
  useEffect(() => {
    if (web && !web.current()) return;
    // Mount restored rows into this generation's new runtime before
    // ChatScreen can capture them; old runtime messages are detached.
    runtime.thread.reset(rowsRef.current.map(r => ({ role: r.role, content: [{ type: 'text' as const, text: r.text }] })));
    if (web?.view.guest) capture();
    setReady(true);
    // This runs only on the keyed scope mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const cloudStatus = web?.status ?? 'signed-out';
  const [shareNote, setShareNote] = useState('');
  const [resetArmedAt, setResetArmedAt] = useState<number | null>(null);
  const onStartOver = async () => {
    if (web && !active() || !web && nativeResetGuard.current === 'working') return;
    if (web || nativeResetGuard.current === 'idle') {
      const r = resetTap(resetArmedAt, Date.now());
      setResetArmedAt(r.armedAt);
      if (!r.confirmed || !active()) return;
    }
    if (web) web.action(sync => sync.resetRecovery(web.view.generation));
    else {
      nativeResetGuard.current = 'working';setNativeReset('working');
      if (!await nativeStore!.resetProgress()) {
        nativeResetGuard.current = 'failed';setNativeReset('failed');return;
      }
      // Remount only after verified durable reset. The old adapter's guard
      // stays closed forever, so any late callback cannot repopulate storage.
      onNativeResetComplete?.();return;
    }
    session.current = { ...DEFAULT_SESSION };
    lastCard.current = null; setHasCard(false);
    rowsRef.current = [];
    runtime.thread.reset();
    capture();
    setShareNote('Started over — tell me your child\'s age and what they love.');
  };
  const onShare = async () => {
    if (!active()) return;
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
    } catch { setShareNote(msg.url); }
  };
  if (!ready) return (<SafeAreaView style={{ flex: 1, padding: 24 }}><Text accessibilityLiveRegion="polite">PlayAlong…</Text></SafeAreaView>);
  if (child.on) {
    // Provider stays mounted: unmounting it resets the assistant-ui thread,
    // so returning from child mode would lose the parent conversation.
    return (
    <AssistantRuntimeProvider runtime={runtime}>
      <SafeAreaView style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ padding: 24, gap: 16, maxWidth: 560, width: '100%', alignSelf: 'center' }}>
          <Text accessibilityLiveRegion="polite" style={{ fontSize: 28, lineHeight: 40 }}>{child.story}</Text>
          {CHILD_TAPS.map(t => (
            <Pressable key={t.prompt} accessibilityRole="button" accessibilityLabel={t.label} onPress={() => { if (active()) setChild(c => childTap(c, t.prompt, session.current.interest)); }}
              style={{ minHeight: 84, borderRadius: 22, backgroundColor: '#f3efff', alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ fontSize: 24 }}>{t.label}</Text>
            </Pressable>
          ))}
          <Pressable accessibilityRole="button" accessibilityLabel="Grown-up view" onPress={() => { if (active()) setChild(exitChildMode); }} style={{ minHeight: 56, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ fontSize: 18 }}>Grown-up view</Text>
          </Pressable>
        </ScrollView>
      </SafeAreaView>
    </AssistantRuntimeProvider>
    );
  }
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <SafeAreaView style={{ flex: 1 }}>
        <ChatScreen
          shareNote={shareNote} resetArmedAt={resetArmedAt} nativeReset={nativeReset}
          onShare={onShare} onStartOver={onStartOver}
          onChild={() => {
            if (!active()) return;
            const c = lastCard.current;
            const currentGame = c ? [
              typeof c.title === 'string' ? c.title.trim() : '',
              typeof c.play === 'string' ? c.play.trim() : '',
              typeof c.script === 'string' && c.script.trim() ? `Say this: ${c.script.trim()}` : '',
            ].filter(Boolean).join('\n') || undefined : undefined;
            setChild(enterChildMode(session.current.interest, currentGame));
          }}
          onDictate={text => { if (active()) runtime.thread.composer.setText(text); }}
          cloudStatus={cloudStatus}
          onCloudSignIn={() => web?.action(sync => void sync.signIn())}
          onCloudSignOut={() => web?.action(sync => void sync.signOut())}
          onCloudDelete={() => { if (typeof confirm === 'undefined' || confirm('Delete your saved progress from your Google account backup? This does not delete your Google account.')) web?.action(sync => void sync.deleteProgress()); }}
          onEraseAccount={() => web&&web.action(sync=>{
            if(!sync.canEraseProgress()){alert('Wait for the current save to finish or reload saved play before erasing.');return;}
            if(typeof confirm==='function'&&confirm('Erase this account’s saved play and all its local recovery copies in this browser? Other accounts and your Google account will not be deleted.'))void sync.eraseProgress(web.view.generation);
          })}
          onEraseGuest={() => { if(web&&typeof confirm==='function'&&confirm('Erase guest saved play and all guest recovery copies in this browser? Your guest identity and other accounts are unchanged.')) web.action(sync=>{void sync.eraseGuestProgress(web.view.generation);}); }}
          onCloudLoad={() => web?.action(sync => void sync.loadCloud())}
          onCloudKeepMine={() => web?.action(sync => void sync.keepMine())}
          onCloudRetry={() => web?.action(sync => void sync.retry())}
          hasCard={hasCard}
          onRows={rows => {
            if (!active()) return;
            if (!web) {
              rowsRef.current = saveNativeConversation(store, rowsRef.current, rows);
              return;
            }
            const nextRows = retainConversationTitles(rowsRef.current, rows);
            if (JSON.stringify(nextRows) === JSON.stringify(rowsRef.current)) return;
            rowsRef.current = nextRows;
            capture();
          }}
        />
      </SafeAreaView>
    </AssistantRuntimeProvider>
  );
}

function ChatScreen(props: {
  shareNote: string; resetArmedAt: number | null; nativeReset: 'idle' | 'working' | 'failed';
  onShare: () => void; onStartOver: () => void; onChild: () => void;
  onDictate: (text: string) => void;
  cloudStatus: CloudStatus;
  onCloudSignIn: () => void; onCloudSignOut: () => void; onCloudDelete: () => void;
  onCloudLoad: () => void; onCloudKeepMine: () => void; onCloudRetry: () => void;
  onEraseAccount: () => void; onEraseGuest: () => void;
  onRows: (rows: Row[]) => void;
  hasCard: boolean;
}) {
  const dark = useColorScheme() === 'dark';
  const pendingReview = props.cloudStatus === 'pending-review';
  const turns = useAuiState(s => s.thread.messages.filter(m => m.role === 'user').length);
  const isRunning = useAuiState(s => s.thread.isRunning);
  const messages = useAuiState(s => s.thread.messages);
  const rowsKey = messages.map(m => m.id + ':' + m.content.map(p => p.type === 'text' ? (typeof p.text === 'string' ? p.text.length : 0) : p.type).join(',')).join('|');
  useEffect(() => {
    if (isRunning) return; // capture settled turns only, not streaming partials
    props.onRows(messages.flatMap(m => {
      const text = m.content.filter(p => p.type === 'text' && typeof (p as { text?: unknown }).text === 'string').map(p => (p as { text: string }).text).join('').trim();
      const card = m.content.find(p => p.type === 'tool-call') as { args?: { title?: unknown } } | undefined;
      const gameTitle = typeof card?.args?.title === 'string' ? card.args.title.trim() : '';
      return text ? [{ role: m.role as Row['role'], text, ...(gameTitle ? { gameTitle } : {}) }] : [];
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rowsKey, isRunning]);
  const [picked, setPicked] = useState<string | null>(null);
  const [thinkingMs, setThinkingMs] = useState(0);
  useEffect(() => {
    if (!isRunning) { setThinkingMs(0); return; }
    const started = Date.now();
    const id = setInterval(() => setThinkingMs(Date.now() - started), 450);
    return () => clearInterval(id);
  }, [isRunning]);
  const listRef = useRef<FlatList<ThreadMessage>>(null);
  useEffect(() => { if (!isRunning) setPicked(null); }, [isRunning, turns]);
  const banner = props.nativeReset === 'working' ? 'Confirming that saved play is cleared…' : props.nativeReset === 'failed' ? 'Could not confirm that saved play was cleared. Retry start over before playing.' : isRunning ? thinkingLabel(thinkingMs)
    : turns > 0 && props.hasCard ? '✓ Next game ready below — play it, then tap what happened.'
    : turns > 0 ? 'Type anything when you are ready — no rush.'
    : props.shareNote;
  const startOverLabel = props.nativeReset === 'failed' ? 'Retry start over' : props.nativeReset === 'working' ? 'Clearing saved play…' : props.resetArmedAt ? 'Tap again to start over — clears age, interests, and this chat' : 'Start over';
  return (
    <ThreadPrimitive.Root style={[styles.root, dark && styles.rootDark]}>
      <View style={styles.header}>
        <Text accessibilityRole="header" accessibilityLiveRegion="polite" numberOfLines={1} style={[styles.progress, dark && styles.textDark]}>
          {turns > 0 ? `PlayAlong · ${turns} turn${turns === 1 ? '' : 's'} played` : 'PlayAlong'}
        </Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Share this round" accessibilityState={{ disabled: pendingReview || props.nativeReset !== 'idle' }} disabled={pendingReview || props.nativeReset !== 'idle'} onPress={props.onShare} style={styles.headerBtn}>
          <Text style={dark && styles.textDark}>Share</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Child mode" accessibilityState={{ disabled: pendingReview || props.nativeReset !== 'idle' }} disabled={pendingReview || props.nativeReset !== 'idle'} onPress={props.onChild} style={styles.headerBtn}>
          <Text style={dark && styles.textDark}>Child mode</Text>
        </Pressable>
      </View>
      <View style={styles.bannerRow}>
        <Text accessibilityLiveRegion="polite" selectable numberOfLines={2} style={[styles.banner, dark && styles.textDark]}>{banner}</Text>
      </View>
      <View style={styles.cloudRow}>
        <Text accessibilityLiveRegion="polite" numberOfLines={2} style={[styles.cloudText, dark && styles.textDark]}>
          {Platform.OS === 'web' ? CLOUD_STATUS_TEXT[props.cloudStatus] : ''}
        </Text>
        {Platform.OS === 'web' && props.cloudStatus === 'signed-out' ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Sign in to cloud backup" onPress={props.onCloudSignIn} style={styles.headerBtn}><Text style={dark && styles.textDark}>Sign in</Text></Pressable>
        ) : null}
        {Platform.OS === 'web' && (props.cloudStatus === 'conflict'||props.cloudStatus==='pending-review') ? (<>
          <Pressable accessibilityRole="button" accessibilityLabel="Load saved play from cloud" onPress={props.onCloudLoad} style={styles.headerBtn}><Text style={dark && styles.textDark}>Load cloud</Text></Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Keep local saved play" onPress={props.onCloudKeepMine} style={styles.headerBtn}><Text style={dark && styles.textDark}>Keep mine</Text></Pressable>
        </>) : null}
        {Platform.OS === 'web' && props.cloudStatus === 'failed' ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Retry cloud sync" onPress={props.onCloudRetry} style={styles.headerBtn}><Text style={dark && styles.textDark}>Retry</Text></Pressable>
        ) : null}
        {Platform.OS === 'web' && props.cloudStatus !== 'signed-out' && props.cloudStatus !== 'checking' ? (<>
          {!pendingReview?<Pressable accessibilityRole="button" accessibilityLabel="Delete saved progress from cloud" onPress={props.onCloudDelete} style={styles.headerBtn}><Text style={dark && styles.textDark}>Delete saved</Text></Pressable>:null}
          <Pressable accessibilityRole="button" accessibilityLabel="Sign out of cloud backup" onPress={props.onCloudSignOut} style={styles.headerBtn}><Text style={dark && styles.textDark}>Sign out</Text></Pressable>
        </>) : null}
      </View>
      <View style={styles.startOverRow}>
        {Platform.OS === 'web' && props.cloudStatus === 'signed-out' ? <Pressable accessibilityRole="button" accessibilityLabel="Erase guest saved play" onPress={props.onEraseGuest}><Text style={[styles.startOver,dark&&styles.textDark]}>Erase guest saved play</Text></Pressable> : null}
        {Platform.OS === 'web' && props.cloudStatus !== 'signed-out' && props.cloudStatus !== 'checking' ? <Pressable accessibilityRole="button" accessibilityLabel="Erase saved play and local recovery" onPress={props.onEraseAccount}><Text style={[styles.startOver,dark&&styles.textDark]}>Erase saved play and local recovery</Text></Pressable> : null}
        {turns > 0 || props.nativeReset !== 'idle' ? (
          <Pressable accessibilityRole="button" accessibilityLabel={startOverLabel} accessibilityState={{ disabled: isRunning || props.nativeReset === 'working' || pendingReview }} disabled={isRunning || props.nativeReset === 'working' || pendingReview} onPress={props.onStartOver}>
            <Text style={[styles.startOver, dark && styles.textDark]}>{startOverLabel}</Text>
          </Pressable>
        ) : null}
      </View>
      {turns === 0 ? (
        <View style={styles.empty}>
          <Text accessibilityRole="header" style={[styles.emptyTitle, dark && styles.textDark]}>PlayAlong</Text>
          <Text style={[styles.emptyBody, dark && styles.textDark]}>
            Hi! I'm PlayAlong. Tell me your child's age and what they love, in your own words. I'll give you one game at a time.
          </Text>
          <View style={styles.suggestions}>
            {SUGGESTIONS.map(s => (
              <ThreadPrimitive.Suggestion
                key={s} prompt={s} send disabled={props.nativeReset !== 'idle' || pendingReview}
                accessibilityRole="button" accessibilityLabel={s}
                accessibilityState={{ disabled: props.nativeReset !== 'idle' || pendingReview }}
                style={[styles.chip, dark && styles.chipDark]}
              >
                <Text style={dark && styles.textDark}>{s}</Text>
              </ThreadPrimitive.Suggestion>
            ))}
          </View>
        </View>
      ) : null}
      <ThreadPrimitive.MessagesFlatList
        ref={listRef}
        autoScroll scrollToBottomOnRunStart scrollToBottomOnInitialize
        onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: true })}
        style={styles.list} contentContainerStyle={styles.listContent}
      >
        {({ message }) => (
          <MessagePrimitive.Root style={message.role === 'user' ? styles.userRow : styles.assistantRow}>
            <Text style={styles.srOnly}>{message.role === 'user' ? 'You said' : 'Assistant said'}</Text>
            <View style={message.role === 'user' ? styles.userBubble : styles.assistantBubble}>
              <MessagePrimitive.Content
                renderText={({ part }) => (
                  <Text style={[styles.msgText, message.role === 'user' && styles.userText, dark && message.role !== 'user' && styles.textDark]}>{part.text}</Text>
                )}
                renderToolCall={({ part }) => part.toolName === 'game_card'
                  ? <GameCard card={(part.args ?? {}) as Partial<GameCardData>} />
                  : <Text style={dark && styles.textDark}>{part.toolName}</Text>}
              />
            </View>
          </MessagePrimitive.Root>
        )}
      </ThreadPrimitive.MessagesFlatList>
      <View style={styles.decisionRow}>
        {turns > 0 && props.hasCard ? QUICK_REPLIES.map(({ id, label }) => (
          <ThreadPrimitive.Suggestion
            key={id} prompt={label} custom={{ playAlongOutcome: id }} send disabled={isRunning || props.nativeReset !== 'idle' || pendingReview}
            accessibilityRole="button" accessibilityLabel={label}
            accessibilityState={{ selected: picked === label, disabled: isRunning || props.nativeReset !== 'idle' || pendingReview }}
            onPressIn={() => setPicked(label)}
            style={[styles.decision, picked === label && styles.decisionPicked, isRunning && styles.decisionDisabled]}
          >
            <Text numberOfLines={2} style={[styles.decisionText, picked === label && styles.decisionTextPicked]}>
              {picked === label ? `✓ ${label}` : label}
            </Text>
          </ThreadPrimitive.Suggestion>
        )) : null}
      </View>
      {props.nativeReset === 'idle' && !pendingReview ? <ComposerPrimitive.Root style={[styles.composer, dark && styles.composerDark]}>
        <ComposerPrimitive.Input
          placeholder="Type anything…"
          placeholderTextColor={dark ? '#b9b2d8' : undefined}
          accessibilityLabel="Message"
          accessibilityHint="Type a message and press Enter to send"
          multiline submitMode="enter"
          style={[styles.input, dark && styles.textDark]}
        />
        <VoiceButton onDictate={props.onDictate} />
        {isRunning ? (
          <ComposerPrimitive.Cancel
            accessibilityRole="button"
            accessibilityLabel="Stop response"
            accessibilityState={{ busy: isRunning, disabled: !isRunning }}
            style={styles.sendBtn}
          >
            <Text style={styles.sendText}>Stop</Text>
          </ComposerPrimitive.Cancel>
        ) : (
          <ComposerPrimitive.Send
            accessibilityRole="button"
            accessibilityLabel="Send message"
            accessibilityState={{ disabled: isRunning }}
            style={styles.sendBtn}
          >
            <Text style={styles.sendText}>Send</Text>
          </ComposerPrimitive.Send>
        )}
      </ComposerPrimitive.Root> : null}
    </ThreadPrimitive.Root>
  );
}

function VoiceButton({ onDictate }: { onDictate: (text: string) => void }) {
  const [listening, setListening] = useState(false);
  const dark = useColorScheme() === 'dark';
  if (Platform.OS !== 'web' || typeof window === 'undefined') return null;
  const SR = (window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown }).SpeechRecognition
    ?? (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition;
  if (!SR) return null;
  const start = () => {
    try {
      const rec = new (SR as new () => {
        lang: string; interimResults: boolean;
        onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
        onend: (() => void) | null; onerror: (() => void) | null; start: () => void;
      })();
      rec.lang = 'en-US'; rec.interimResults = true;
      rec.onresult = e => {
        let t = '';
        for (let i = 0; i < (e.results?.length ?? 0); i++) {
          const transcript = e.results[i]?.[0]?.transcript;
          if (typeof transcript === 'string') t += transcript;
        }
        if (t) onDictate(t);
      };
      rec.onend = () => setListening(false);
      rec.onerror = () => setListening(false);
      setListening(true); rec.start();
    } catch { setListening(false); }
  };
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={listening ? 'Listening for voice input' : 'Dictate with voice'} accessibilityState={{ busy: listening, disabled: listening }} disabled={listening} onPress={start} style={styles.micBtn}>
      <Text style={[{ fontSize: 18 }, dark && styles.textDark]}>{listening ? '●' : '🎤'}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#fff' },
  rootDark: { backgroundColor: '#12101c' },
  textDark: { color: '#fff' },
  header: { paddingHorizontal: 16, paddingTop: 8, minHeight: 44, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  progress: { flex: 1, fontWeight: '600' },
  headerBtn: { padding: 10 },
  bannerRow: { minHeight: 24, paddingHorizontal: 16, justifyContent: 'center' },
  banner: { fontSize: 13, opacity: 0.85 },
  cloudRow: { minHeight: 36, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 4 },
  cloudText: { flex: 1, fontSize: 12, opacity: 0.8 },
  startOverRow: { minHeight: 28, paddingHorizontal: 16, justifyContent: 'center' },
  startOver: { fontSize: 13, opacity: 0.8 },
  empty: { padding: 24, gap: 10 },
  emptyTitle: { fontSize: 28, fontWeight: '700' },
  emptyBody: { fontSize: 16, lineHeight: 23 },
  suggestions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6 },
  chip: { borderWidth: 1, borderColor: '#c9bfff', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 8 },
  chipDark: { borderColor: '#4a3f7a' },
  list: { flex: 1 },
  listContent: { paddingHorizontal: 16, paddingBottom: 12, gap: 10, maxWidth: 720, width: '100%', alignSelf: 'center' },
  srOnly: { position: 'absolute', width: 1, height: 1, opacity: 0 },
  userRow: { alignItems: 'flex-end' },
  assistantRow: { alignItems: 'stretch' },
  userBubble: { backgroundColor: '#6d4bd8', borderRadius: 18, paddingHorizontal: 14, paddingVertical: 10, maxWidth: '85%' },
  assistantBubble: { maxWidth: '100%' },
  msgText: { fontSize: 16, lineHeight: 23 },
  userText: { color: '#fff' },
  decisionRow: { minHeight: 56, flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingVertical: 6, maxWidth: 720, width: '100%', alignSelf: 'center' },
  decision: { flex: 1, minWidth: 44, minHeight: 44, borderWidth: 1, borderColor: '#c9bfff', borderRadius: 14, paddingHorizontal: 6, paddingVertical: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: '#f7f4ff' },
  decisionPicked: { backgroundColor: '#6d4bd8', borderColor: '#6d4bd8' },
  decisionDisabled: { opacity: 0.55 },
  decisionText: { fontSize: 14, fontWeight: '600', textAlign: 'center' },
  decisionTextPicked: { color: '#fff' },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, paddingHorizontal: 12, paddingVertical: 10, borderTopWidth: 1, borderTopColor: '#e6e1f5', maxWidth: 720, width: '100%', alignSelf: 'center' },
  composerDark: { borderTopColor: '#2c2745' },
  input: { flex: 1, minWidth: 0, fontSize: 16, lineHeight: 22, maxHeight: 120, paddingHorizontal: 12, paddingVertical: 10, borderWidth: 1, borderColor: '#d9d2f2', borderRadius: 18 },
  micBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  sendBtn: { minHeight: 44, paddingHorizontal: 16, borderRadius: 999, backgroundColor: '#6d4bd8', alignItems: 'center', justifyContent: 'center' },
  sendText: { color: '#fff', fontWeight: '700' },
});
