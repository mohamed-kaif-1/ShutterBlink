#!/usr/bin/env python3
"""Unit tests for SHUTTERBLINK's optional GRID timing curve extractor."""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from etl.extract_pro_timings import (
    DEFAULT_OUT_PATH,
    FORBIDDEN_RAW_KEYS,
    MAX_OUTPUT_BYTES,
    AggregateAccumulator,
    assert_clean_output,
    main,
    process_jsonl_lines,
    stream_stl_data_dir,
)


def _collect_keys(node: object) -> set[str]:
    keys: set[str] = set()
    if isinstance(node, dict):
        for k, v in node.items():
            keys.add(str(k))
            keys.update(_collect_keys(v))
    elif isinstance(node, list):
        for item in node:
            keys.update(_collect_keys(item))
    return keys


class ExtractProTimingsTests(unittest.TestCase):
    def test_synthetic_writes_valid_compact_profile(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            out_file = Path(tmpdir) / "pro_timing_curves.json"
            exit_code = main(["--synthetic", "--out", str(out_file)])
            self.assertEqual(exit_code, 0)
            self.assertTrue(out_file.exists())

            raw_bytes = out_file.read_bytes()
            self.assertLess(len(raw_bytes), MAX_OUTPUT_BYTES)

            data = json.loads(raw_bytes.decode("utf-8"))
            self.assertEqual(data["tag"], "DEFAULT PRO BENCHMARK")
            self.assertIs(data["isLiveCapture"], False)

            q = data["anchorReactionMs"]
            self.assertLessEqual(q["p10"], q["p25"])
            self.assertLessEqual(q["p25"], q["p50"])
            self.assertLessEqual(q["p50"], q["p75"])
            self.assertLessEqual(q["p75"], q["p90"])
            self.assertGreaterEqual(q["p10"], 90)
            self.assertLessEqual(q["p90"], 420)

            self.assertGreaterEqual(data["anchorBaitResistance"], 0.0)
            self.assertLessEqual(data["anchorBaitResistance"], 1.0)

            pacing = data["runnerPacing"]
            self.assertGreater(pacing["jiggleWeight"], 0.0)
            self.assertGreater(pacing["decoyWeight"], 0.0)
            self.assertGreater(pacing["swingWeight"], 0.0)
            self.assertGreater(
                pacing["jiggleWeight"] + pacing["decoyWeight"] + pacing["swingWeight"],
                0.0,
            )

            all_keys = {k.lower() for k in _collect_keys(data)}
            self.assertTrue(all_keys.isdisjoint(FORBIDDEN_RAW_KEYS))

    def test_bundled_default_json_matches_constraints(self) -> None:
        self.assertTrue(DEFAULT_OUT_PATH.exists())
        self.assertLess(DEFAULT_OUT_PATH.stat().st_size, MAX_OUTPUT_BYTES)
        data = json.loads(DEFAULT_OUT_PATH.read_text(encoding="utf-8"))
        all_keys = {k.lower() for k in _collect_keys(data)}
        self.assertTrue(all_keys.isdisjoint(FORBIDDEN_RAW_KEYS))

    def test_streaming_quantile_aggregation_on_temp_jsonl(self) -> None:
        sample_lines = [
            json.dumps({
                "player_id": "secret-p1",
                "team_id": "secret-t1",
                "reactionMs": 150,
                "action": "jiggle",
                "baitResisted": True,
            }),
            json.dumps({
                "match_id": "secret-m1",
                "reactionMs": 175,
                "action": "swing",
                "lateClock": True,
                "baitResisted": True,
            }),
            json.dumps({
                "series_id": "secret-s1",
                "reactionMs": 190,
                "action": "decoy",
                "baitResisted": False,
            }),
            json.dumps({"reactionMs": 220, "action": "jiggle"}),
            json.dumps({"reactionMs": 250, "action": "swing", "lateClock": False}),
            "not-valid-json",
            "",
        ]

        acc = AggregateAccumulator()
        count = process_jsonl_lines(sample_lines, acc)
        self.assertEqual(count, 5)

        profile = acc.to_profile(source="grid_stream")
        q = profile["anchorReactionMs"]
        self.assertLessEqual(q["p10"], q["p25"])
        self.assertLessEqual(q["p25"], q["p50"])
        self.assertLessEqual(q["p50"], q["p75"])
        self.assertLessEqual(q["p75"], q["p90"])
        self.assertEqual(q["p50"], 190)

        all_keys = {k.lower() for k in _collect_keys(profile)}
        self.assertTrue(all_keys.isdisjoint(FORBIDDEN_RAW_KEYS))
        encoded = assert_clean_output(profile)
        self.assertNotIn("secret-p1", encoded)
        self.assertNotIn("secret-m1", encoded)

    def test_stream_stl_data_dir_reads_external_jsonl(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            sample_file = Path(tmpdir) / "sample_duels.jsonl"
            sample_file.write_text(
                "\n".join([
                    json.dumps({"reactionMs": 160, "action": "jiggle", "baitResisted": True}),
                    json.dumps({"reactionMs": 180, "action": "decoy", "baitResisted": True}),
                    json.dumps({"reactionMs": 200, "action": "swing", "lateClock": True}),
                ])
                + "\n",
                encoding="utf-8",
            )
            profile = stream_stl_data_dir(Path(tmpdir))
            self.assertEqual(profile["source"], "grid_stream")
            self.assertEqual(profile["anchorReactionMs"]["p50"], 180)
            all_keys = {k.lower() for k in _collect_keys(profile)}
            self.assertTrue(all_keys.isdisjoint(FORBIDDEN_RAW_KEYS))

    def test_missing_stl_data_dir_fails_cleanly_without_synthetic(self) -> None:
        import os
        prev = os.environ.pop("STL_DATA_DIR", None)
        try:
            exit_code = main([])
            self.assertEqual(exit_code, 1)
        finally:
            if prev is not None:
                os.environ["STL_DATA_DIR"] = prev


if __name__ == "__main__":
    unittest.main()
