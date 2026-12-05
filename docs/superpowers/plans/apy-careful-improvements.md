# Plan: APY Careful Improvements (Phase 1 — Repository Hygiene)

## Context
APY is a collegiate attendance tracker (FastAPI backend + React web + Capacitor Android + Vercel serverless bridge) with many real user records in SQLite. Phase 1 targets repository hygiene only: stop committing runtime DBs and build artifacts, without touching or risking user data. No schema/code logic changes.

## Global Constraints
- NEVER delete or modify any `.db` file's contents; untrack from Git only (`git rm --cached`), preserving working copies.
- Keep `APY.apk` tracked (README links to it); only untrack DBs and root `dist/`.
- Add ignore patterns for `*.db`, `*.db-*` (wal/shm/journal), and root `dist/`.
- Commit hygiene changes on `main`-derived work; do not push or open PR unless user asks (user data safety).

## Tasks
### Task 1: Harden .gitignore and untrack runtime DBs + root build output (data-preserving)

**Files:**
- Modify: `.gitignore`
- Git index only: untrack `backend/attendance.db`, `api/attendance.db`, `api/_backend/attendance.db`, `api/backups/attendance_pre_notif_backup_20260831_065217.db`, `backend/backups/attendance_backup_20260829_145858.db`, and the entire `dist/` directory.

**Step 1: Update .gitignore**
Append to `.gitignore` (do not remove existing entries):
```
# Runtime databases (never commit user data)
*.db
*.db-wal
*.db-shm
*.db-journal
# Vercel build output (regenerated on deploy)
/dist/
```

**Step 2: Untrack DBs and dist (preserve working copies)**
Run `git rm --cached` for each DB path and `git rm -r --cached dist` so files remain on disk but leave the index. Do NOT use `git rm` without --cached.

**Step 3: Verify**
- `git status --short` should show `D ` (cached deletions) for those paths and `M .gitignore`.
- Working-tree files must still exist: `ls backend/attendance.db api/attendance.db dist/index.html`.
- Commit message: "chore: stop tracking runtime DBs and build output (data-preserving)".


### Task 2: Sync Vercel api and api/_backend to latest backend (feature parity)

**Goal:** Production deployed API (Vercel) is missing the past-day attendance edit feature and reports an older APK version (1.4.2) in admin/update flows. Make `/api` and `/api/_backend` byte-identical to `backend` for all modules except serverless entrypoint, preserving local file DB paths/settings.

**Files:**
- Overwrite: `api/*.py`, `api/routers/*.py`, `api/_backend/*.py`, `api/_backend/routers/*.py` with contents from `backend/` counterparts.
- Preserve: `api/index.py` (serverless entrypoint), `api/_backend` directory structure.
- Must not touch any `*.db`.

**Constraints:**
- Do not alter DB schemas or delete user data.
- Only sync source files.
- Keep `api/requirements.txt`? Compare and sync if backend's is canonical? Keep api requirements maybe includes mangum. Sync main source only; leave api/requirements.txt unless identical? backend requirements 164 bytes same likely. Check.
- After sync, verify content equality for all mirrored py modules, version strings 1.4.5, past-day UPSERT present in api.

**Verify:** diff-clean source parity + tests? Just textual verification.


### Task 3: Add CI workflow + backend smoke test (safe, data-preserving)

**Goal:** Add minimal continuous integration to catch regressions without touching user data.

**Files:**
- Create: `.github/workflows/ci.yml`
- Create: `backend/tests/test_smoke.py` importing app and verifying it starts (with temp DB via env override if needed).
- Create: `backend/pytest.ini` maybe.

**Constraints:**
- Tests must not read/write production attendance.db; set DB path to temp or use in-memory. Inspect database.py to see env support; if no env override, tests only do import-level smoke and mocked calls.
- Frontend build step uses npm ci/build.
- CI must not run migrations on real DB.

**Verify:** Workflow YAML valid; local pytest passes (at least 1 test); no *.db changes.


### Task 4: Remove production-DB fallback copy in serverless path + lint fix

**Goal:** Stop Vercel/serverless import from copying local backend/attendance.db into /tmp, preventing production-user-data leakage into ephemeral state and test reads. Also add trailing newline to ci.yml.

**Files:**
- Modify: `backend/database.py`, `api/database.py`, `api/_backend/database.py` (remove shutil.copyfile fallback; keep /tmp dirs).
- Modify: `.github/workflows/ci.yml` (ensure trailing newline).

**Constraints:**
- Do not change Turso logic.
- Tests still pass.

