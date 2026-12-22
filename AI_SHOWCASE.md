# SHUTTERBLINK — AI-Powered Workflow Story (Bonus Prize Submission)

> **Built on:** Windows 11 laptop with 8 GB RAM  
> **Tools Used:** JetBrains WebStorm 2026.3 (`-Xmx1536m`), JetBrains Air (Temporary Git Worktrees + Code Notes), AI Coding Agent Junie, Air Mobile App

---

## 1. The Challenge
Building a booth-ready, 60 FPS esports mini-game solo in 3 weeks on an **8 GB RAM laptop**—complete with deterministic slow-mo replay, procedural audio, dual-screen TV leaderboard sync, and 50+ automated tests—required tight architecture and zero wasted RAM.

## 2. Contract-First Guardrails (`.junie/guidelines.md` & `AGENTS.md`)
Before writing application code, I committed `.junie/guidelines.md` and `AGENTS.md` to enforce four strict boundaries:
1. Keep all game rules in pure TypeScript (`src/engine/`) with zero DOM imports.
2. Zero external media assets or heavy 3D engines (staying under 6.25 GB peak RAM).
3. 100% original non-Riot art and wording.
4. Zero raw GRID files in Git.

## 3. Parallel Multi-Agent Worktrees in JetBrains Air
Instead of waiting sequentially, I used **JetBrains Air** inside WebStorm to run parallel agent sessions in isolated Temporary Git Worktrees:
- **Worktree A (Junie):** *(Fill in: e.g., built `?board` BroadcastChannel sync and 50+ Vitest unit tests)*
- **Worktree B (Claude/Codex via Air):** *(Fill in: e.g., built procedural Web Audio synthesizer and Canvas slow-mo overlay)*

*(Insert 1–2 screenshots of JetBrains Air parallel sessions here)*

## 4. Real Bugs Caught by IDE Verification & Code Notes
AI accelerated boilerplate, but **WebStorm remained the verification layer**:
- **Catch #1 (Code Notes Diff Review):** *(Fill in a real bug you caught—e.g., slow-mo ring buffer off-by-one wrap-around or blocked `localStorage` crash—and how you left a Code Note for the agent to fix it.)*
- **Catch #2 (Headless WebStorm Inspections):** *(Fill in how many warnings WebStorm Inspections flagged and how you resolved them.)*

## 5. Honest Agent Task Ledger
| Stage | Task | Agent / Tool | Verification | Real Issue Caught? |
| :--- | :--- | :--- | :--- | :--- |
| Phase 1 | Pure 60 Hz engine & hitboxes | Junie + WebStorm | `npm test` (15 tests) | *(Fill in)* |
| Phase 2 | 1.5s Slow-Mo Killcam & Audio | Air Parallel Worktrees | `npm test` + playtest | *(Fill in)* |
| Phase 3 | Pro-Tendency AI & ETL guard | PyCharm/WebStorm + Junie | `verify_no_data_leak.py` | *(Fill in)* |
| Phase 4 | `?board` TV sync & Offline HTML | Junie + Air Mobile | Playwright + offline check | *(Fill in)* |

## 6. Key Takeaway for Developers on Modest Hardware
Combining a tuned `-Xmx1536m` WebStorm setup with cloud-backed **JetBrains Air** worktrees let an 8 GB RAM laptop run a multi-agent engineering workflow smoothly without Docker or local GPU models.
