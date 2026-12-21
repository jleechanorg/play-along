# AGENTS.md — PlayAlong

Keep `AGENTS.md` <= 200 lines and < 24,000 bytes (extract overflow detail into repo-local `.claude/skills/<name>/SKILL.md`), and keep `CLAUDE.md` and `GEMINI.md` directly symlinked to `AGENTS.md`. Edit `AGENTS.md` only; never replace either symlink with a copy.

## Git Workflow — Direct to `main` ONLY (NO Pull Requests)
- **NEVER open pull requests (draft or ready) in this repository.**
- After local tests pass, commit and push verified slices directly to `main` (`git push origin main`).
- If `origin/main` moved while you worked, `git pull --rebase origin main`, re-run tests, and `git push origin main`.
- Never force-push (`--force`) or `git reset --hard`.
- This section overrides the older standing-merge-for-PRs note below: there are no PRs to merge anymore.

Owner: Muse drives jleechanorg/play-along end to end (Jeffrey, 2026-12-18).
Standing merge approved for PlayAlong (Jeffrey, 2026-12-18): Muse may merge PlayAlong PRs without per-PR MERGE APPROVED. This does not extend to other repos.
Deploy: Cloud Run service playalong, GCP project play-trails-demo, live https://playalong-nuf24ayg7a-uc.a.run.app/ — verify live after deploy, report revision.
Roadmap docs: jleechanorg/roadmap sq-playalong-conversational-chat-2026-12-18.md, play-trails-requirements-2026-12-18.md, ironclad-playalong-2026-12-18.md, bead bd-playalong-conversational-chat-lh6v.
Rules: test parent+child flows live, fictional data only, no real child personal info. Interest-led, de-escalate on not-interested/stop, exact scripts, story mode, safety blocklist, bounded memory. Run node scripts/check.mjs; Rust cargo test in CI.
Keep driving parallel slices, report shipped vs blocked, exact heads.
