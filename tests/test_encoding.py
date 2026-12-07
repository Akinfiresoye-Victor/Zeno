from __future__ import annotations

import subprocess
import sys
import unittest

from zeno.utils.proc import decode_output, run_text


class TestSubprocessEncoding(unittest.TestCase):
    def test_decode_output_handles_utf8_and_empty_values(self) -> None:
        self.assertEqual(decode_output(""), "")
        self.assertEqual(decode_output(b""), "")
        self.assertEqual(decode_output("already decoded"), "already decoded")
        self.assertEqual(decode_output("café 😀".encode("utf-8")), "café 😀")

    def test_decode_output_falls_back_for_legacy_and_invalid_bytes(self) -> None:
        for sample in (b"caf\xe9", b"\x81", b"mixed \xf0\x9f\x98\x80 \x81"):
            self.assertIsInstance(decode_output(sample), str)

    def test_run_text_captures_utf8_and_invalid_bytes(self) -> None:
        utf8 = run_text(
            [sys.executable, "-c", "print('hello 😀')"],
            capture_output=True,
            timeout=10,
        )
        self.assertEqual(utf8.returncode, 0)
        self.assertEqual(utf8.stdout.strip(), "hello 😀")

        invalid = run_text(
            [sys.executable, "-c", "import sys; sys.stdout.buffer.write(bytes([98, 97, 100, 58, 32, 129]))"],
            capture_output=True,
            timeout=10,
        )
        self.assertEqual(invalid.returncode, 0)
        self.assertTrue(invalid.stdout.startswith("bad: "))

    def test_run_text_timeout_raises_after_terminating_child(self) -> None:
        with self.assertRaises(subprocess.TimeoutExpired):
            run_text(
                [sys.executable, "-c", "import time; time.sleep(10)"],
                capture_output=True,
                timeout=0.1,
            )


if __name__ == "__main__":
    unittest.main()
