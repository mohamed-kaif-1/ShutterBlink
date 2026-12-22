# SHUTTERBLINK — AI-Powered Workflow Story (Bonus Prize Submission)

> **Built on:** Windows 11 laptop with 8 GB RAM  
> **Tools Used:** JetBrains WebStorm (`-Xmx1536m`), JetBrains Air worktree boundaries (`AGENTS.md`), `.idea/runConfigurations/`, Junie guidelines (`.junie/guidelines.md`)

---

## 1. The Challenge
Building a booth-ready, 60 FPS esports mini-game on an **8 GB RAM laptop**—complete with deterministic slow-mo replay, procedural Web Audio synthesis, dual-screen `?board` TV leaderboard sync, offline QR scorecards, and automated unit + browser tests—required strict module isolation and zero heavy runtime dependencies.

## 2. Contract-First Guardrails (`.junie/guidelines.md` & `AGENTS.md`)
Before writing application code, `.junie/guidelines.md` and `AGENTS.md` locked four non-negotiable boundaries:
1. Keep all game rules, 60 Hz physics, Mulberry32 PRNG, 90-frame replay ring buffer, Pro AI, and resilient storage in pure TypeScript (`src/engine/`) with zero `window`, `document`, or Canvas imports.
2. Zero external media assets (`.mp3`/`.wav`/`.png`) or heavy 3D engines—only TypeScript, React, Tailwind CSS, Canvas 2D, procedural Web Audio API, Vitest, Playwright, and `vite-plugin-singlefile`.
3. 100% original non-Riot IP wording enforced by `scripts/verify_no_data_leak.py`.
4. Zero raw GRID archives (`.zst`, `.jsonl`, `meta/*.csv`, or JSON `> 100 KB`) in Git.

## 3. Parallel Workspace Boundaries (`AGENTS.md`)
Work was partitioned cleanly across four non-overlapping directory ownership boundaries so parallel sessions merged without conflicts:
- **Engine Boundary (`src/engine/`, `tests/engine.test.ts`):** Pure 60 Hz simulation (`constants.ts`, `types.ts`, `prng.ts`, `simulation.ts`), 90-frame slow-mo ring buffer (`replayBuffer.ts`), quantile-driven `proAi.ts`, resilient `storage.ts`, and 68 Vitest unit tests.
- **Renderer & Audio Boundary (`src/render/`, `src/audio/`):** High-DPI Canvas 2D tactical arena (`canvasRenderer.ts`), 60 ms hit-stop & spark effects (`effects.ts`), pure Byte-mode Reed-Solomon QR matrix generator (`qrCanvas.ts`), and headless-safe procedural Web Audio synthesizer (`synthAudio.ts`).
- **Booth & UI Boundary (`src/booth/`, `src/ui/`):** Ref-driven `requestAnimationFrame` accumulator (`GameView.tsx`), `?board` second-screen TV leaderboard (`BoardView.tsx`, `broadcastSync.ts`), 15 s Idle Attract Bot (`attractBot.ts`), and `Ctrl+Shift+P` Live Pro Capture (`proCapture.ts`).
- **ETL & Infra Boundary (`etl/`, `scripts/`, `vite.config.ts`, `.idea/`):** Streaming Python GRID extractor (`etl/extract_pro_timings.py`, `etl/test_extract_pro_timings.py`), automated leak/IP scanner (`scripts/verify_no_data_leak.py`), cross-platform single-file offline Vite config, and portable WebStorm run configs.

## 4. Real Bugs Caught by Automated Verification
Static checks, Playwright browser runs, and Windows CLI testing caught concrete issues before submission:
- **Catch #1 (Playwright `/favicon.ico` 404 Console Error):** Running `tests/booth.spec.ts` with zero-console-error assertions surfaced a browser 404 request for `/favicon.ico`. Fixed in `index.html` by embedding an inline `data:image/svg+xml` SHUTTERBLINK icon so both `vite preview` and offline single-file HTML runs emit zero console/network errors.
- **Catch #2 (Windows `cmd.exe` Offline Build Failure):** `VITE_SINGLEFILE=1 vite build` fails under Windows `cmd.exe` (used by npm scripts). Replaced with `"build:offline": "vite build --mode offline --outDir dist-offline"` in `package.json` plus a `closeBundle()` hook in `vite.config.ts` so both `dist-offline/index.html` and `dist-offline/shutterblink-booth.html` build cleanly on Windows, macOS, and Linux.
- **Catch #3 (Clean-Room & Storage Guardrails):** `scripts/verify_no_data_leak.py` enforced raw substring IP checks and JSON size caps (`< 100 KB`), while `tests/engine.test.ts` and `tests/booth.spec.ts` verified graceful fallback when `localStorage` throws `SecurityError` or holds corrupted JSON.

## 5. Honest Task & Verification Ledger

| Stage | Task | Ownership Boundary | Verification Run | Real Outcome / Catch |
| :--- | :--- | :--- | :--- | :--- |
| **Phase 1** | Repo rules, Vite/TS/Tailwind scaffold, 60 Hz rules, Canvas 2D duel | Infra + Engine + Render/UI | `npm test`, `npm run build`, `verify_no_data_leak.py` | Enforced zero DOM imports in `src/engine/` and clean-room IP checks |
| **Phase 2** | 90-frame slow-mo killcam, 6 Web Audio synths, Bo5 role swaps | Engine + Render/Audio + UI | `npm test`, `npm run build` | Verified ring-buffer wrap-around clamping and headless `AudioContext` no-op |
| **Phase 3** | Streaming GRID Python ETL, 1P Pro AI, `Ctrl+Shift+P` Live Pro Capture | ETL + Engine + Booth/UI | `python -m unittest etl/test_extract_pro_timings.py`, `npm test` | Passed 5 Python `unittest` cases; modal suppresses global game hotkeys |
| **Phase 4** | `?board` sync, 15s Attract Bot, Blitz Bo3, QR canvas, `build:offline` | Booth/UI + Render + Infra | `npm test`, `npm run build:offline` | Fixed Windows `build:offline` script and generated dual offline HTML bundles |
| **Phase 5** | 68 Vitest tests, 5 Playwright E2E checks, `README.md`, final audit | Tests + Infra/Docs | `npx tsc --noEmit`, `npm test` (68), `npx playwright test` (5), `unittest` (5) | Caught & fixed `/favicon.ico` 404 via inline SVG data URI; all suites green |

## 6. Key Takeaway for Developers on Modest Hardware
Combining strict directory boundaries (`AGENTS.md`), zero-asset procedural rendering/audio, portable `.idea/runConfigurations/`, and fast automated verification (`Vitest` + `Playwright` + `unittest` + `verify_no_data_leak.py`) lets an 8 GB RAM Windows laptop build and verify a dual-screen offline esports booth game cleanly without Docker or heavy game engines.
