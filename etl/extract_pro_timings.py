#!/usr/bin/env python3
"""Optional streaming GRID timing curve extractor for SHUTTERBLINK.

Streams line-delimited JSON / Zstandard archives ONLY from an external
STL_DATA_DIR path outside this repository, or emits deterministic synthetic
benchmark curves when invoked with --synthetic.

Outputs strictly < 20 KB aggregate quantiles matching ProTimingProfile with
zero player IDs, team IDs, match IDs, or raw per-round rows.
"""

from __future__ import annotations

import argparse
import io
import json
import math
import os
import sys
from pathlib import Path
from typing import Iterable

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_OUT_PATH = REPO_ROOT / "src" / "data" / "pro_timing_curves.json"
MAX_OUTPUT_BYTES = 20 * 1024

FORBIDDEN_RAW_KEYS = {
    "player_id",
    "team_id",
    "match_id",
    "series_id",
    "raw_events",
    "playerid",
    "teamid",
    "matchid",
    "seriesid",
}

MIN_REACTION_MS = 90
MAX_REACTION_MS = 600

DEFAULT_SYNTHETIC_PROFILE = {
    "schemaVersion": 1,
    "source": "synthetic",
    "tag": "DEFAULT PRO BENCHMARK",
    "isLiveCapture": False,
    "anchorReactionMs": {
        "p10": 158,
        "p25": 172,
        "p50": 185,
        "p75": 208,
        "p90": 236,
    },
    "anchorBaitResistance": 0.78,
    "runnerPacing": {
        "jiggleWeight": 0.48,
        "decoyWeight": 0.22,
        "swingWeight": 0.30,
        "lateClockSwingBoost": 0.35,
    },
}


class AggregateAccumulator:
    """Fixed-memory O(1) histogram and counter accumulator for streaming ETL."""

    def __init__(self) -> None:
        self.reaction_histogram: dict[int, int] = {}
        self.reaction_count = 0
        self.jiggle_count = 0
        self.decoy_count = 0
        self.swing_count = 0
        self.late_swing_count = 0
        self.bait_resisted_count = 0
        self.bait_total_count = 0

    def add_reaction_ms(self, value: float) -> None:
        if not math.isfinite(value):
            return
        bucket = int(round(value))
        if MIN_REACTION_MS <= bucket <= MAX_REACTION_MS:
            self.reaction_histogram[bucket] = self.reaction_histogram.get(bucket, 0) + 1
            self.reaction_count += 1

    def add_event_record(self, record: dict) -> None:
        # Extract only numeric opening-duel timing & pacing buckets; ignore all IDs.
        for key in ("reactionMs", "reaction_ms", "openingDuelReactionMs", "duelReactionMs"):
            raw_val = record.get(key)
            if isinstance(raw_val, (int, float)) and not isinstance(raw_val, bool):
                self.add_reaction_ms(float(raw_val))
                break

        action = record.get("action") or record.get("moveType") or record.get("runnerAction")
        if isinstance(action, str):
            norm = action.strip().lower()
            if norm in {"jiggle", "jiggle_bait", "peek", "shoulder_peek"}:
                self.jiggle_count += 1
            elif norm in {"decoy", "holo", "holo_decoy", "holo_pulse"}:
                self.decoy_count += 1
            elif norm in {"swing", "full_swing", "commit", "wide_swing"}:
                self.swing_count += 1
                if bool(record.get("lateClock") or record.get("late_clock")):
                    self.late_swing_count += 1

        if "baitResisted" in record or "bait_resisted" in record:
            resisted = record.get("baitResisted", record.get("bait_resisted"))
            if isinstance(resisted, bool):
                self.bait_total_count += 1
                if resisted:
                    self.bait_resisted_count += 1

    def quantile_ms(self, q: float) -> int:
        if self.reaction_count <= 0:
            return DEFAULT_SYNTHETIC_PROFILE["anchorReactionMs"][
                {0.10: "p10", 0.25: "p25", 0.50: "p50", 0.75: "p75", 0.90: "p90"}[q]
            ]

        sorted_buckets = sorted(self.reaction_histogram.items())
        target_pos = q * (self.reaction_count - 1)
        lower_idx = int(math.floor(target_pos))
        upper_idx = int(math.ceil(target_pos))
        frac = target_pos - lower_idx

        lower_val = _bucket_at_index(sorted_buckets, lower_idx)
        upper_val = _bucket_at_index(sorted_buckets, upper_idx)
        interpolated = lower_val + (upper_val - lower_val) * frac
        return int(round(max(MIN_REACTION_MS, min(420, interpolated))))

    def to_profile(self, source: str = "grid_stream") -> dict:
        if self.reaction_count == 0:
            profile = json.loads(json.dumps(DEFAULT_SYNTHETIC_PROFILE))
            profile["source"] = source
            return profile

        p10 = self.quantile_ms(0.10)
        p25 = max(p10, self.quantile_ms(0.25))
        p50 = max(p25, self.quantile_ms(0.50))
        p75 = max(p50, self.quantile_ms(0.75))
        p90 = max(p75, self.quantile_ms(0.90))

        if self.bait_total_count > 0:
            resistance = round(
                max(0.45, min(0.95, self.bait_resisted_count / self.bait_total_count)), 2
            )
        else:
            resistance = DEFAULT_SYNTHETIC_PROFILE["anchorBaitResistance"]

        total_moves = self.jiggle_count + self.decoy_count + self.swing_count
        if total_moves > 0:
            raw_j = max(0.05, self.jiggle_count / total_moves)
            raw_d = max(0.05, self.decoy_count / total_moves)
            raw_s = max(0.05, self.swing_count / total_moves)
            norm = raw_j + raw_d + raw_s
            j_w = round(raw_j / norm, 2)
            d_w = round(raw_d / norm, 2)
            s_w = round(max(0.05, 1.0 - j_w - d_w), 2)
        else:
            defaults = DEFAULT_SYNTHETIC_PROFILE["runnerPacing"]
            j_w = defaults["jiggleWeight"]
            d_w = defaults["decoyWeight"]
            s_w = defaults["swingWeight"]

        if self.swing_count > 0:
            late_boost = round(
                max(0.10, min(0.65, self.late_swing_count / self.swing_count)), 2
            )
        else:
            late_boost = DEFAULT_SYNTHETIC_PROFILE["runnerPacing"]["lateClockSwingBoost"]

        return {
            "schemaVersion": 1,
            "source": source,
            "tag": "DEFAULT PRO BENCHMARK",
            "isLiveCapture": False,
            "anchorReactionMs": {
                "p10": p10,
                "p25": p25,
                "p50": p50,
                "p75": p75,
                "p90": p90,
            },
            "anchorBaitResistance": resistance,
            "runnerPacing": {
                "jiggleWeight": j_w,
                "decoyWeight": d_w,
                "swingWeight": s_w,
                "lateClockSwingBoost": late_boost,
            },
        }


def _bucket_at_index(sorted_buckets: list[tuple[int, int]], index: int) -> int:
    seen = 0
    for bucket_val, count in sorted_buckets:
        if index < seen + count:
            return bucket_val
        seen += count
    return sorted_buckets[-1][0]


def process_jsonl_lines(lines: Iterable[str], accumulator: AggregateAccumulator) -> int:
    processed = 0
    for raw_line in lines:
        line = raw_line.strip()
        if not line:
            continue
        try:
            payload = json.loads(line)
        except json.JSONDecodeError:
            continue
        if isinstance(payload, dict):
            accumulator.add_event_record(payload)
            processed += 1
    return processed


def is_path_inside_repo(candidate: Path) -> bool:
    try:
        candidate.resolve().relative_to(REPO_ROOT.resolve())
        return True
    except ValueError:
        return False


def stream_stl_data_dir(data_dir: Path) -> dict:
    if not data_dir.exists() or not data_dir.is_dir():
        raise FileNotFoundError(
            f"STL_DATA_DIR '{data_dir}' does not exist or is not a directory."
        )
    if is_path_inside_repo(data_dir):
        raise ValueError(
            f"Refusing to read raw archives from inside repository path: {data_dir}"
        )

    zst_files = sorted(data_dir.rglob("*.jsonl.zst"))
    jsonl_files = sorted(data_dir.rglob("*.jsonl"))
    if not zst_files and not jsonl_files:
        raise FileNotFoundError(
            f"No .jsonl.zst or .jsonl files found in STL_DATA_DIR '{data_dir}'."
        )

    accumulator = AggregateAccumulator()

    if zst_files:
        try:
            import zstandard as zstd  # Lazy import only when streaming .jsonl.zst
        except ImportError as exc:
            raise RuntimeError(
                "zstandard package is required to stream .jsonl.zst files. "
                "Install it in an isolated environment or run with --synthetic."
            ) from exc

        decompressor = zstd.ZstdDecompressor()
        for zst_path in zst_files:
            with zst_path.open("rb") as raw_fh:
                with decompressor.stream_reader(raw_fh) as stream:
                    text_stream = io.TextIOWrapper(stream, encoding="utf-8", errors="ignore")
                    process_jsonl_lines(text_stream, accumulator)

    for jsonl_path in jsonl_files:
        with jsonl_path.open("r", encoding="utf-8", errors="ignore") as fh:
            process_jsonl_lines(fh, accumulator)

    return accumulator.to_profile(source="grid_stream")


def assert_clean_output(profile: dict) -> str:
    def _walk(node: object) -> None:
        if isinstance(node, dict):
            for key, val in node.items():
                if str(key).lower() in FORBIDDEN_RAW_KEYS:
                    raise ValueError(f"Forbidden raw key detected in output: {key}")
                _walk(val)
        elif isinstance(node, list):
            for item in node:
                _walk(item)

    _walk(profile)
    encoded = json.dumps(profile, indent=2) + "\n"
    byte_len = len(encoded.encode("utf-8"))
    if byte_len >= MAX_OUTPUT_BYTES:
        raise ValueError(
            f"Output JSON size {byte_len} bytes exceeds limit ({MAX_OUTPUT_BYTES} bytes)."
        )
    return encoded


def write_profile(profile: dict, out_path: Path) -> Path:
    encoded = assert_clean_output(profile)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(encoded, encoding="utf-8")
    return out_path


def build_synthetic_profile() -> dict:
    return json.loads(json.dumps(DEFAULT_SYNTHETIC_PROFILE))


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Extract aggregate SHUTTERBLINK pro timing curves."
    )
    parser.add_argument(
        "--synthetic",
        action="store_true",
        help="Generate deterministic synthetic default pro curves without STL_DATA_DIR.",
    )
    parser.add_argument(
        "--out",
        type=Path,
        default=DEFAULT_OUT_PATH,
        help="Output JSON path (default: src/data/pro_timing_curves.json).",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)

    if args.synthetic:
        profile = build_synthetic_profile()
    else:
        raw_dir = os.environ.get("STL_DATA_DIR", "").strip()
        if not raw_dir:
            print(
                "Error: STL_DATA_DIR environment variable is not set. "
                "Set STL_DATA_DIR to an external directory outside this repo, "
                "or pass --synthetic to generate default benchmark curves.",
                file=sys.stderr,
            )
            return 1
        try:
            profile = stream_stl_data_dir(Path(raw_dir))
        except Exception as exc:
            print(f"Error streaming STL_DATA_DIR: {exc}", file=sys.stderr)
            return 1

    written = write_profile(profile, args.out)
    size_bytes = written.stat().st_size
    print(f"Wrote {written} ({size_bytes} bytes, source={profile['source']}).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
