from __future__ import annotations

import os
import unittest
from unittest.mock import patch

from zeno import perf_mode
from zeno.ultra.attachment_cache import clear_cache, extract_with_cache
from zeno.ultra import flags


class TestUltraMode(unittest.TestCase):
    def tearDown(self) -> None:
        perf_mode.set_mode("high")
        clear_cache()

    def test_modes_retain_existing_values_and_accept_ultra(self) -> None:
        for mode in ("low", "medium", "high", "ultra"):
            self.assertEqual(perf_mode.set_mode(mode), mode)
            self.assertEqual(perf_mode.get_mode(), mode)
            self.assertEqual(perf_mode.is_ultra(), mode == "ultra")

    def test_unknown_mode_keeps_current_value(self) -> None:
        perf_mode.set_mode("medium")
        self.assertEqual(perf_mode.set_mode("unknown"), "medium")

    def test_ultra_flags_default_on_only_in_ultra_and_are_configurable(self) -> None:
        perf_mode.set_mode("high")
        self.assertFalse(flags.enabled("attachment_cache"))
        perf_mode.set_mode("ultra")
        self.assertTrue(flags.enabled("attachment_cache"))
        with patch.dict(os.environ, {"ZENO_ULTRA_ATTACHMENT_CACHE": "false"}):
            self.assertFalse(flags.enabled("attachment_cache"))
        self.assertFalse(flags.enabled("not_a_feature"))

    def test_attachment_cache_hits_and_invalidates_when_content_changes(self) -> None:
        perf_mode.set_mode("ultra")
        attachment = {"name": "notes.txt", "type": "text/plain", "content": "first"}
        calls = []

        def extract() -> str:
            calls.append(True)
            return f"extracted-{attachment['content']}"

        self.assertEqual(extract_with_cache(attachment, 100, extract), "extracted-first")
        self.assertEqual(extract_with_cache(attachment, 100, extract), "extracted-first")
        attachment["content"] = "second"
        self.assertEqual(extract_with_cache(attachment, 100, extract), "extracted-second")
        self.assertEqual(len(calls), 2)

    def test_attachment_cache_is_bypassed_outside_ultra(self) -> None:
        perf_mode.set_mode("high")
        calls = []
        extract_with_cache({"content": "same"}, 100, lambda: calls.append(True) or "result")
        extract_with_cache({"content": "same"}, 100, lambda: calls.append(True) or "result")
        self.assertEqual(len(calls), 2)

    def test_attachment_cache_evicts_old_entries_to_stay_bounded(self) -> None:
        perf_mode.set_mode("ultra")
        calls = []

        def extract(value: str) -> str:
            return lambda: calls.append(value) or value

        with patch.dict(os.environ, {"ZENO_ULTRA_CACHE_MAX_BYTES": "4"}):
            extract_with_cache({"content": "one"}, 100, extract("1234"))
            extract_with_cache({"content": "two"}, 100, extract("5678"))
            extract_with_cache({"content": "one"}, 100, extract("1234"))
        self.assertEqual(calls, ["1234", "5678", "1234"])

    def test_attachment_cache_errors_fall_back_to_original_extractor(self) -> None:
        perf_mode.set_mode("ultra")
        with patch("zeno.ultra.attachment_cache._attachment_key", side_effect=RuntimeError("cache error")):
            self.assertEqual(extract_with_cache({"content": "safe"}, 100, lambda: "original"), "original")


if __name__ == "__main__":
    unittest.main()
