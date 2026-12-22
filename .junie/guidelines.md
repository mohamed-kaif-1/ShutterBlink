# SHUTTERBLINK — Junie & AI Agent Engineering Guidelines

## Project Identity
- **App Name:** SHUTTERBLINK
- **Hackathon:** Cloud9 x JetBrains: Sky's The Limit Hackathon 2026 (Category 3: Event Mini Game)
- **Target Hardware:** Windows 11, 8 GB RAM (keep builds, tests, and runtime ultra-lightweight).

## Non-Negotiable Coding Rules
1. **Pure Engine Separation:** All game rules, 60 Hz fixed-timestep math, hitboxes, Mulberry32 PRNG, 90-frame replay ring buffer, and AI logic MUST live in `src/engine/` with zero DOM, `window`, or Canvas imports.
2. **Zero Heavy Dependencies:** Use TypeScript + Vite + React + HTML5 Canvas 2D + procedural Web Audio API only. Do not add Three.js, Phaser, Unity, Docker, or external MP3/PNG asset packs.
3. **100% Original IP (Riot Games Policy Compliance):** Never use Riot Games game titles, agent/champion names, weapon names (e.g., no "Operator", "Vandal", "Jett", "Valorant", "League of Legends"), or map names in UI strings, code identifiers, or comments. Use SHUTTERBLINK's original terms: `Anchor`, `Runner`, `Rail-Beam`, `Jiggle Bait`, `Holo-Pulse`, `Full Swing`, `Shutter Gap`.
4. **Zero GRID Data Leaks:** Never commit `.zst`, `.jsonl`, `meta/*.csv`, or raw per-match/per-player rows. Only compact (<20 KB) aggregate timing curves or synthetic benchmarks are allowed in `src/data/`.
5. **Offline & Kiosk Resilience:** Every feature must run with zero network access and gracefully survive blocked or corrupted `localStorage`.
6. **Test-First Verification:** Every change to `src/engine/` must include or update Vitest unit tests in `tests/engine.test.ts`. Always verify `npm test` passes before concluding a task.
7. **Simple-English Git Commits:** Suggest short, plain-English commit messages (e.g., `"add slow motion replay when sniper shoots"`). Never use conventional-commit prefixes like `feat:` or `chore:`.
