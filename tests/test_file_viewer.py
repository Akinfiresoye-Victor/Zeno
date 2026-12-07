from __future__ import annotations

import base64
from pathlib import Path
import tempfile
import unittest

from pypdf import PdfWriter

from zeno.tools.file_viewer import read_file_rich


class TestRichFileViewer(unittest.TestCase):
    def test_pdf_returns_viewer_metadata_and_embeddable_bytes(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            path = Path(temp_dir) / "study.pdf"
            writer = PdfWriter()
            writer.add_blank_page(width=72, height=72)
            writer.write(path)

            result = read_file_rich(str(path))

        self.assertTrue(result["ok"])
        self.assertEqual(result["viewer_kind"], "pdf")
        self.assertEqual(result["mime_type"], "application/pdf")
        self.assertEqual(result["page_count"], 1)
        self.assertTrue(base64.b64decode(result["base64"]).startswith(b"%PDF-"))


if __name__ == "__main__":
    unittest.main()
