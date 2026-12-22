#!/usr/bin/env python3
"""Pre-push safety check for SHUTTERBLINK.
Blocks:
1. Raw GRID data files (.zst, .jsonl, meta/*.csv) from entering Git.
2. Oversized JSON files (> 100 KB) inside src/data/.
3. Accidental Riot Games IP terms inside src/ UI/game code.
"""
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SKIP_DIRS = {".git", "node_modules", "dist", "dist-offline", ".venv", "__pycache__"}
FORBIDDEN_EXTS = {".zst", ".jsonl"}
FORBIDDEN_RIOT_TERMS = [
    "valorant",
    "league of legends",
    "jett",
    "reyna",
    "sova",
    "omen",
    "raze",
    "vandal",
    "phantom",
    "riot games",
]

def main() -> int:
    errors = []

    for dirpath, dirnames, filenames in os.walk(ROOT):
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
        for fname in filenames:
            fpath = Path(dirpath) / fname
            rel = fpath.relative_to(ROOT)

            # 1. Check forbidden GRID raw extensions
            if fpath.suffix.lower() in FORBIDDEN_EXTS or str(rel).endswith(".jsonl.zst"):
                errors.append(f"[DATA LEAK] Raw GRID archive found in repo: {rel}")

            if rel.parts[:1] == ("meta",) and fpath.suffix.lower() == ".csv":
                errors.append(f"[DATA LEAK] Raw GRID metadata CSV found in repo: {rel}")

            # 2. Check src/data/ JSON size limit (100 KB max)
            if rel.parts[:2] == ("src", "data") and fpath.suffix.lower() == ".json":
                size_kb = fpath.stat().st_size / 1024
                if size_kb > 100:
                    errors.append(f"[DATA SIZE] {rel} is {size_kb:.1f} KB (limit 100 KB for aggregate curves)")

            # 3. Check Riot IP clean-room inside src/ (allow only disclaimer line)
            if rel.parts[:1] == ("src",) and fpath.suffix.lower() in {".ts", ".tsx", ".js", ".jsx", ".html", ".css"}:
                text = fpath.read_text(encoding="utf-8", errors="ignore").lower()
                for line_no, line in enumerate(text.splitlines(), start=1):
                    if "not endorsed by riot games" in line:
                        continue
                    for term in FORBIDDEN_RIOT_TERMS:
                        if term in line:
                            errors.append(f"[RIOT IP] Found '{term}' in {rel}:{line_no}")

    if errors:
        print("SAFETY CHECK FAILED:")
        for e in errors:
            print("  -", e)
        return 1

    print("SAFETY CHECK PASSED: Zero GRID data leaks and zero Riot IP issues found.")
    return 0

if __name__ == "__main__":
    sys.exit(main())
