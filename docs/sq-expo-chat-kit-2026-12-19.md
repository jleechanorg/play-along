# /sq — PlayAlong Expo + react-native-ai-chat-kit v0.6.1 migration

## Goal / non-goals
One Expo codebase for iOS (Expo Go/native) + Web, preserving conversational flow,
one decision row (3 outcomes), free-form composer, child mode, safety local-only routing.
Non-goals: changing Rust game logic, quotas, Firestore rules, or provider model.

## Current state (verified 2026-12-19)
- Frontend: plain dist/index.html (+cloud.mjs/persistence.mjs), no package.json.
- Backend: Rust/axum Cloud Run. GET /api/capabilities, POST /api/chat (non-streaming
  JSON Ask{turn_id,message,age_months,track,rung,interest,note,history<=6} ->
  Answer{reply,card{title,play,watch_for}}), fallback ServeDir dist/.
- Auth/quota headers: X-PlayAlong-Mode: demo + X-PlayAlong-Guest-Id, or Firebase token.
  Cross-site sec-fetch-site is rejected; native apps send none (allowed), Expo Web
  same-origin in prod (served by axum) is fine, Expo Web dev on another origin needs
  a dev-only CORS allowance or a proxy — do NOT loosen prod cross-site check.
- react-native-ai-chat-kit@0.6.1 verified on npm: peer react>=18, react-native>=0.74,
  exports useChat, createStreamTransport, ChatView, toolRenderers, quickReplies,
  darkTheme/lightTheme, StreamingMarkdown, keyboardVerticalOffset.

## Design
1. Transport: createStreamTransport({url: API_BASE + '/api/chat', format:'text',
   headers: guest/demo, body: buildAsk(messages, session), parser: parseAnswer})
   where buildAsk maps last user msg + session {age,track,rung,interest} + last 6
   history turns (<=280 chars each) to Ask; parseAnswer turns the single JSON
   Answer into chunks: text(reply) + tool-call part name='game_card' args=card +
   quick-replies [Did it alone, With help, Not yet / not into it].
   Slice 2 (optional): Rust SSE endpoint /api/chat/stream emitting reply deltas
   then card event; transport switches format:'sse' with no UI change.
2. UI: ChatView + useChat; toolRenderers={game_card: GameCard, scene_choices,
   state_panel}; StreamingMarkdown default; quickReplies enabled (the 3 outcomes);
   ChatThemeProvider colorScheme system + darkTheme; keyboard-aware via ChatView
   keyboardVerticalOffset + SafeAreaView. Child mode = separate screen reusing
   session state, big taps, story variants (port logic, not DOM code).
3. State/logic port: extract pure logic from dist/index.html (parseFlex,
   localOnlySignal safety routing, adaptation, story variants) into app/src/logic.ts
   with the 100-story + held-out suites re-pointed at it; dist/ stays until parity.
4. Serving: `expo export --platform web` -> app/dist-web; Dockerfile multi-stage
   copies export into dist/ (keeping cloud.mjs/persistence.mjs until ported);
   axum ServeDir unchanged. iOS: Expo Go for dev, EAS build for TestFlight later.
   API_BASE via EXPO_PUBLIC_API_BASE, default same-origin on web, Cloud Run URL native.
5. Slices: (1) scaffold+transport+card renderer+tests [this slice];
   (2) logic port + eval parity; (3) child mode + persistence/cloud port;
   (4) web export in Dockerfile + deploy verify; (5) Expo Go device proof.
   Each slice: local tests/typecheck, push direct to main (NO PRs), deploy, verify live.
## Risks
Kit API drift (pin 0.6.1 exact), bundle size on web, Firebase auth in Expo
(needs expo-auth-session; guest demo first), quota identity per install vs browser.
