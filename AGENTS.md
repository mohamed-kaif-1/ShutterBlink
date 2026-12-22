# AGENTS.md — Multi-Agent Orchestration Rules for SHUTTERBLINK

When running parallel agents in **JetBrains Air** (Junie, Claude, Codex), follow these workspace boundaries so Temporary Git Worktrees merge cleanly without conflicts:

- **Engine Agent (`src/engine/`, `tests/engine.test.ts`):** Owns deterministic 60 Hz physics, hitboxes, 90-frame slow-mo ring buffer, Pro-Tendency AI, and resilient storage. Zero DOM imports allowed.
- **Renderer & Audio Agent (`src/render/`, `src/audio/`):** Owns high-DPI Canvas 2D tactical visuals, hit-stop/shake effects, offline QR canvas, and procedural Web Audio synthesis. Zero external media files.
- **Booth & UI Agent (`src/booth/`, `src/ui/`):** Owns `GameView`, `?board` second-screen TV leaderboard (`BroadcastChannel`), 15s Idle Attract Bot, `Ctrl+Shift+P` Live Pro Capture, and Blitz queue toggle.
- **ETL & Compliance Agent (`etl/`, `scripts/`):** Owns optional offline streaming Python GRID extractor (`STL_DATA_DIR` outside Git) and `scripts/verify_no_data_leak.py`.

All agents must obey `.junie/guidelines.md` (100% original non-Riot IP, offline-first, simple-English git commits, and passing `npm test`).
