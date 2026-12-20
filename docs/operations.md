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
- Provider failures refund the reserved turn. Suggested games are
  deterministic/local and always work when quota is exhausted.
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
  a violating model answer is rejected and refunded. Unsafe
  instructions (furniture climbing/standing, jumping down/off, small
  beads/marbles/coins/small parts) are likewise rejected server-side
  (negation-aware, so plain refusals pass), every card carries exact
  Say-this script words, and watch_for stays specific to the game.
  Concern/safety/stop turns are answered locally with no game card.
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

## Safety / data

Fictional demo data only; no real child personal info. Concern
messages are intercepted locally, never sent or saved. Coach memory
is bounded (interest/note/history caps server-side) and model output
passes a deterministic blocklist before display.
