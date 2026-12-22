# SHUTTERBLINK

**SHUTTERBLINK** is a 60 FPS, asymmetrical 1v1 "One Bullet" tactical mind game built for the **Cloud9 x JetBrains: Sky's The Limit Hackathon 2026 (Category 3: Event Mini Game)**. One player holds the **Shutter Gap** as the **Anchor** with a single Rail-Beam charge per round, while the **Runner** mixes **Jiggle Bait**, **Holo-Pulse Decoy**, and **Full Swing** bursts to bait the shot or sprint across the lane. Every shot triggers a 1.5-second `0.15x` slow-motion killcam showing exact reaction speed (ms) and pixel miss distance across Best-of-5 role-swapping rounds, 1P Pro-Tendency AI, and dual-screen booth leaderboards.

---

## Controls

| Role / Context | Key / Input | Action |
| :--- | :--- | :--- |
| **Anchor** | `[SPACE]` or **Anchor Touch Pad** | Fire the single Rail-Beam charge for the round |
| **Runner** | `[A]` / `[J]` or **Jiggle Pad** | **Jiggle Bait** (120 ms outward peek, 260 ms total, 700 ms cooldown) |
| **Runner** | `[S]` / `[K]` or **Holo Pad** | **Holo-Pulse Decoy** (420 ms holographic transit + optic scramble, 1/round) |
| **Runner** | `[D]` / `[L]` or **Swing Pad** | **Full Swing** (320 ms non-cancelable sprint across the Shutter Gap) |
| **Match / Booth** | `[M]` | Toggle procedural Web Audio mute (persisted safely) |
| **Title Screen** | `[B]` | Toggle **Rapid-Queue Blitz** (Best-of-3, 6.0 s rounds) |
| **Title Screen** | `Ctrl+Shift+P` | Open **Live Pro Capture** (3-round benchmark calibration modal) |
| **Match Over** | `[R]` / `[ENTER]` | Instant 1-key rematch |

---

## Quick Start & Commands

```bash
npm install
npm run dev
```

| Command | Purpose | Verified Scope |
| :--- | :--- | :--- |
| `npm run dev` | Start local Vite dev server | Interactive booth & browser play |
| `npm test` | Run deterministic engine, replay, AI, QR, and storage tests | **68 Vitest unit tests** (`tests/engine.test.ts`) |
| `npx playwright test` | Run browser E2E checks across desktop & tablet viewports | **5 Playwright E2E checks** (`tests/booth.spec.ts`) |
| `npm run build` | Build standard production bundle into `dist/` | Vite + TypeScript + Tailwind CSS |
| `npm run build:offline` | Build self-contained single-file HTML into `dist-offline/` | Emits `dist-offline/index.html` & `dist-offline/shutterblink-booth.html` |

---

## Offline Booth & Dual-Screen `?board` Setup

1. **Zero-Wi-Fi Kiosk Bundle:** Run `npm run build:offline` and open `dist-offline/shutterblink-booth.html` (or `dist-offline/index.html`) directly in a browser with Wi-Fi disabled. All TypeScript, React, Tailwind styles, Canvas 2D visuals, procedural Web Audio synthesis, and QR generation run 100% locally with zero network requests.
2. **Second-Screen Overhead TV (`/?board`):** Open a second browser tab or window pointing to `/?board` (for example `http://localhost:4173/?board` or `index.html?board`) on the booth display. Match completions and `PRO vs CROWD` tug-of-war results sync live via `BroadcastChannel('shutterblink_booth_v1')` with a `storage` event fallback.
3. **15s Idle Attract Bot:** Leaving the kiosk idle for 15 seconds on the title or match-over screen automatically launches an AI-vs-AI showcase duel (`PRESS ANY KEY TO PLAY`) without touching leaderboard stats; any key press or pointer click returns control immediately.
4. **Offline QR Scorecard:** At match end, `src/render/qrCanvas.ts` encodes a compact scorecard string (`SHUTTERBLINK|{winner}|{fastestMs}ms|BAITS:{n}`) directly onto an HTML5 Canvas using pure Byte-mode Reed-Solomon QR generation (Versions 2–4, ECC-L).
5. **Live Pro Capture (`Ctrl+Shift+P`):** On the title screen, press `Ctrl+Shift+P` to let a visiting pro enter a tag and play a 3-round calibration run against the default AI, saving a local `LIVE PRO GHOST` quantile curve (or resetting back to defaults).

---

## Safe GRID Timing Curves (`etl/`)

`etl/extract_pro_timings.py` optionally extracts anonymized opening-duel reaction quantiles (`p10`, `p25`, `p50`, `p75`, `p90`), bait resistance, and Runner move pacing weights from external `.jsonl.zst` archives using `STL_DATA_DIR` **outside** this Git repository:

- Streams archives line-by-line via `zstandard` into a fixed-memory histogram (never loads raw files into RAM and refuses paths inside the repo).
- Never writes player IDs, team IDs, match IDs, or raw per-round rows, and enforces `< 20 KB` aggregate JSON output in `src/data/pro_timing_curves.json`.
- Includes a `--synthetic` mode so the project builds and runs out-of-the-box without external archives:

```bash
python etl/extract_pro_timings.py --synthetic
python -m unittest etl/test_extract_pro_timings.py
python scripts/verify_no_data_leak.py
```

---

## JetBrains Tooling & Engineering Docs

- **Portable Run Configurations:** `.idea/runConfigurations/` (`Dev_Server.xml`, `Run_Tests.xml`, `Build_Offline.xml`) using `$PROJECT_DIR$` macros, plus `.idea/inspectionProfiles/Project_Default.xml`.
- **Agent & Architecture Guardrails:** `.junie/guidelines.md` and `AGENTS.md` enforce pure DOM-free simulation in `src/engine/`, zero heavy 3D/asset dependencies for 8 GB RAM hardware, clean-room IP boundaries, and plain-English commit history.
- **AI Engineering Writeup:** See [`AI_SHOWCASE.md`](./AI_SHOWCASE.md) for the full 8 GB RAM multi-agent workflow, real catches, and verified task ledger.

---

## Disclaimer

SHUTTERBLINK is an independent fan/hackathon project and is not endorsed by Riot Games.
