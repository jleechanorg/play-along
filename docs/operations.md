# PlayAlong operations (IaC notes)

Live: Cloud Run service `playalong`, project `play-trails-demo`,
region `us-central1`, https://playalong-nuf24ayg7a-uc.a.run.app/
Owner: Muse (see AGENTS.md). Standing merge approved, PlayAlong only.

## Deploy (operator/agent action, not automatic)

```sh
# from a clean checkout of main; verify head first
node scripts/check.mjs && node scripts/harness.mjs
gcloud run deploy playalong --source . --project play-trails-demo \
  --region us-central1 --allow-unauthenticated
# deploys have left traffic pinned before: always shift + verify
gcloud run services update-traffic playalong --project play-trails-demo \
  --region us-central1 --to-latest
curl -s https://playalong-nuf24ayg7a-uc.a.run.app/ | grep -c 'Share play link'
```

Runtime config (names only, no values in repo):
`PLAYALONG_OPENROUTER_API_KEY` (Secret Manager), `PLAYALONG_GUEST_AI=1`
(bounded guest coach), `PORT` (Cloud Run). Firebase web config in
`dist/cloud.mjs` is public client metadata; access is enforced by
Firestore rules + server-side Firebase ID-token verification.

## Quota model (fair-share)

- Guest coach: 10 turns/day per browser (random per-browser id in
  localStorage, `X-PlayAlong-Guest-Id`, no personal info), inside a
  global service cap of 120 live turns/day. One browser cannot
  exhaust the whole demo pool; rotating ids still hits the service cap.
- Signed-in: 20 turns/day per account, same service cap.
- Provider failures attempt to refund the reserved turn. Suggested games are
  deterministic/local and always work when quota is exhausted.
- On any model, validation, or provider failure (before or after a
  streamed sentence) the server attempts the same reversal and serves
  a deterministic constraint-aware local fallback answer+card in JSON
  or the normal answer event (`fallback:true`, plus `retract:true` when
  a sentence was already shown). `refunded:true` and the quota snapshot
  mean the reversal completed or the exact turn ID was observed absent.
  `refunded:false, quota:null` means the reversal could not be confirmed,
  not proof of a charge or refund. Only confirmed reversals release the
  turn ID with certainty; no automatic resend or additional quota action
  is introduced. The browser does not infer a refund from a timeout,
  generic HTTP error, or aggregate quota count. Expo selects JSON before
  dispatch on unverified native streaming; web SSE interruption uses
  the local game, never an automatic JSON resend. Ball/object sizing (under 36
  months or mouthing: any ball explicitly large, soft, clean, too big
  to fit in their mouth; no finger-mouthing substitutes) and
  hands-free turns (one hand / voice only / cooking: voice, whisper,
  looking only; nothing near the stove means no stove/stir/pot) are
  validated server-side and take the same playable fallback.
- Adversarial-parent round 1 (2026-12-19): meltdown/big-feelings,
  bedtime, guilt/self-blame, disengaged/not-yet, sibling pushing,
  minute-by-minute plans, and driving/car-seat turns are answered
  locally on the server before quota admission (instant, gender-
  neutral, no quota burn, no retract); meltdown uses the exact words
  "You feel mad. I am here." with stay-close/keep-safe/wait. Bedtime
  is calm/quiet with no wake-up game or blanket over head/face;
  car-seat games are parked/passenger only, never driver interaction
  while driving, and teaching questions name the skill practiced.
  Model answers are validated against parent-blame titles, gendered
  pronouns, repeated sleepy/goodnight themes (unless bedtime),
  repeated card titles/themes, invented colors/materials/arches/toy
  versions, forced demands (lie still, say aloud, repeat back,
  tap-clap-freeze after refusal), forced turn-taking after a
  not-ready-to-share statement, sibling/twin answers without a job
  for each child, and With-help answers that are not the same game
  scaffolded easier. A rejected model answer gets one repair retry
  naming only the rejection category, then the playable fallback
  with refund; watch_for is parent-friendly "Notice...". Safety-mouth
  guidance is object-aware (grapes: visible pieces only, no blind
  sweep, cut lengthwise into quarters, emergency guidance for
  coughing/choking) and never suggests a prop the parent said they
  do not have. Interest extraction rejects emotional/first-person/
  lap phrases and sanitizes persisted interest, so parent self-blame
  never becomes a card title.
- Concurrency: 12 model turns at once; further turns queue up to 5s
  before a busy 429 (returned before any quota reservation, so never
  charged). The client also retries busy with backoff on the same
  turn_id, then serves an instant local game instead of a bare error.
- Developmental-concern turns are answered deterministically on the
  server too (pediatrician + developmental screening/early
  intervention referral, then a gentle game), with no model call and
  the quota reservation refunded. Stated constraints (zero prep, one
  hand, quiet/meltdown), failure pivots, and transition completion
  (e.g. hand washing must soap and rinse) are validated server-side;
  a violating model answer is rejected, refunded, and replaced with
  the playable local fallback (never an error dead-end). Unsafe
  instructions (furniture climbing/standing, jumping down/off, small
  beads/marbles/coins/small parts) are likewise rejected server-side
  (negation-aware, so plain refusals pass), every card carries exact
  Say-this script words, and watch_for stays specific to the game.
  Concern/safety/stop turns are answered locally with no game card.
- Face-covering/suffocation and window-fall turns are answered
  locally before quota/capacity and before bath/water, interest,
  context, and resolved-safety routes (live 00075 retest: towel over
  head/face peekaboo leave-alone, and a quiet baby alone in a crib
  after a bath with a towel over the face, previously got a game /
  the bath script). Remove the covering immediately, never cover
  the face or leave them alone with it, check breathing and
  responsiveness, emergency help if unresponsive/struggling/limp/
  blue/not breathing normally, then hands-only peekaboo with the
  child's face uncovered. Window turns (second-story sofa by an
  open window, windowsill, leaning/pushing the screen): bring them
  down feet-first, close and lock, a screen is not a fall guard,
  install window guards/stops, move furniture away from the window.
  Hands-only peekaboo, towel over shoulders/legs, resolved removal
  with breathing/responsive confirmed, and looking through a closed
  window stay ordinary turns. Model output suggesting a cloth over
  a face/head or climbing a windowsill fails validation.
- Dry/dried beans, lentils, chickpeas, uncooked rice, and small
  hard items in the mouth or proposed for sorting/play are answered
  locally before quota/capacity (live 00077 retest: both fell into
  the generic capacity fallback): stop and take them away now,
  remove only visible pieces with no blind finger sweep, watch
  breathing/coughing, emergency help for cough/gag/choke, no
  sorting at toddler age, large soft sort instead. Cooked-food
  meals, large soft bean bags, pretend beans, and resolved
  put-away turns stay ordinary. Scoop/bin-only asks keep the
  large-scoop answer.
- `GET /api/capabilities` returns this browser's real remaining quota
  before the first coach turn; the UI shows it and retries once.
- Quota state is in-memory per instance: keep **max instances 1**
  until quota moves to a shared store (Firestore transaction or
  Memorystore), otherwise each instance grants its own pool.
  Shared-store migration is the next quota slice; do not raise
  max instances before it.

## Firestore rules

`firestore.rules` (wired in `firebase.json`) restricts
`demoKid/{uid}` to its owner, exact `{revision,payload,deleted}`
shape, payload <= 80000, revision increments by 1, no list/delete.
Deploying rules is a separate operator action and is NOT done by a
Cloud Run deploy:

```sh
firebase deploy --only firestore:rules --project play-trails-demo
```

Verify after deploy: signed-in save/restore/delete-progress still
work, and a second account cannot read the first account's document.

The Expo web client keeps guest and account views separate. Only a guest
copy captured after signed-out auth may seed an empty account on a
subsequent sign-in. Account restores stay in that account's view; unsaved
account progress is kept in the UID-scoped pending key. Sign-out restores
the verified guest copy (or a clean start), never the prior account.
Legacy unscoped Expo session/conversation keys lack ownership provenance
and are not imported. A newer server tombstone supersedes stale pending
content. Native local-only play is unchanged.

## Safety / data

Fictional demo data only; no real child personal info. Concern
messages are intercepted locally, never sent or saved. Coach memory
is bounded (interest/note/history caps server-side) and model output
passes a deterministic blocklist before display.
