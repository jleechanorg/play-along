# PlayAlong

PlayAlong is a chat-first app for a grown-up and child to learn through play together. The caregiver chats, gets game cards, and records outcomes; the app adapts difficulty.

Live demo (Cloud Run, project `play-trails-demo`): https://playalong-nuf24ayg7a-uc.a.run.app

## Layout

- `rust-backend/` — Rust (axum) server `playalong-server`: serves `dist/`, verifies Firebase ID tokens, and calls OpenRouter (`deepseek/deepseek-v4.1-flash-1214`) for chat turns.
- `dist/` — static web app (`index.html`, `cloud.mjs` Google sign-in + Firestore save/restore, `persistence.mjs`).
- `Dockerfile` — multi-stage build; runs as non-root user 65532 on port 8080.
- `firestore.rules` / `firebase.json` — owner-only cloud-backup rules (deploy separately, see docs).
- `docs/operations.md` — deploy, quota fair-share model, IaC notes. `docs/roadmap.md` — reconciled roadmap.
- Guest coach quota is fair-share: 10 turns/day per browser inside a 120/day service cap, shown before the first turn; suggested games always work.

## Configuration

No secrets are stored in this repository.

- `PLAYALONG_OPENROUTER_API_KEY` — OpenRouter key, injected at runtime (e.g. from Secret Manager). Without it, chat returns "Live AI is not configured" and the rule-based game cards still work.
- `PLAYALONG_GUEST_AI` — set to `1` to allow bounded guest chat turns.
- The Firebase web configuration in `dist/cloud.mjs` is public client metadata; access is enforced by Firestore security rules, not by that identifier.

## Build and test

```sh
node scripts/check.mjs && node scripts/harness.mjs
cd rust-backend && cargo test --locked
docker build -t playalong .
docker run -p 8080:8080 playalong
```
