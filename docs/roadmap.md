# PlayAlong roadmap — reconciled 2026-12-19

Live revision `playalong-00011-gsk` (main `38ef329`), verified
parent + child + share-link flows in a second browser.

Shipped slices 1-7: interest-led main card + easier calibration,
de-escalation on not-interested/stop, Different/Quieter replace and
persist, exact "Say this" scripts, child mode + real story, bounded
conversational memory + safety blocklist + eval fixtures, quota
refund + visible turns left, reset that actually clears, and the
Slotbound Step 6 no-install share link
(`?play=1&age=36&interest=...`, bead
bd-slotbound-step6-playalong-no-install-share-link-pljf).

## Slice 8 (this change)

- Real quota visible before the first coach turn (capabilities fetch
  with per-browser guest id, one retry, honest failure copy).
- Guest fair-share: 10 turns/day per browser inside the 120/day
  service cap; signed-in 20/day. Provider failures still refund.
- `firestore.rules` + `firebase.json` in repo (deploy is a separate
  operator action), operations/IaC notes in `docs/operations.md`.
- Evals expanded to parent/child/memory/safety/quota/share/control.

## Slice 9 conversational chat (bead bd-playalong-conversational-chat-lh6v)

- Every outcome tap and free-text message appends a user bubble, a new
  assistant reply (live guest coach via POST /api/chat, deterministic
  fallback never silence), and the next game inline under that reply.
- Composer textarea + Send always enabled, including while pending;
  Different/Quieter/interest updates also get live replies.
- Intake interest answer seeds the thread so first game is inline.
- Responsive conversational layout desktop 1280 / mobile 390, sticky
  composer. G1-G7 live evidence still owed after deploy.

## Next

1. Shared quota store (Firestore/Memorystore) before raising Cloud
   Run max instances above 1; auth-stall logging.
2. CI workflow (blocked earlier by integration 403 on
   `.github/workflows/`): JS check + harness + `cargo test --locked`.
3. Real-parent playtest; consent/retention decision before any real
   journal data. No public posting/outreach without Jeffrey's go.
4. Roadmap docs in jleechanorg/roadmap: reconcile stale ledger /
   live_ai / ownership against this file and AGENTS.md.
