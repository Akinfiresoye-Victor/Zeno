"""Tests for desktop HTTP fallbacks used when the pywebview bridge is unavailable."""

from __future__ import annotations

import json
import tempfile
import threading
from http.server import ThreadingHTTPServer
from pathlib import Path
import unittest
from urllib.request import Request, urlopen

from zeno.main import QuietStaticFileHandler


class FakePersistenceApi:
    def __init__(self) -> None:
        self.permissions = {"file_read": True}
        self.threads = [{"id": "thread-1", "messages": []}]
        self.memory = "# Saved memory"

    def get_permissions(self):
        return self.permissions

    def get_assistant_threads(self):
        return self.threads

    def get_user_memory(self):
        return {"memory": self.memory}

    def save_all_permissions(self, payload):
        self.permissions = payload["permissions"]
        return {"ok": True}

    def save_assistant_threads(self, payload):
        self.threads = payload["threads"]
        return {"ok": True}

    def save_user_memory(self, payload):
        self.memory = payload["content"]
        return {"ok": True}


class TestDesktopPersistenceRoutes(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory()
        self.api = FakePersistenceApi()
        handler_factory = lambda *args, **kwargs: QuietStaticFileHandler(
            *args, directory=self.temp_dir.name, api=self.api, **kwargs
        )
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), handler_factory)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base_url = f"http://127.0.0.1:{self.server.server_port}"

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()
        self.temp_dir.cleanup()

    def request_json(self, path: str, payload: dict | None = None):
        body = json.dumps(payload).encode("utf-8") if payload is not None else None
        request = Request(
            f"{self.base_url}{path}",
            data=body,
            headers={"Content-Type": "application/json"} if body is not None else {},
        )
        with urlopen(request) as response:
            return json.loads(response.read().decode("utf-8"))

    def test_persistence_get_and_post_routes(self) -> None:
        self.assertEqual(self.request_json("/api/permissions"), {"file_read": True})
        self.assertEqual(self.request_json("/api/threads"), self.api.threads)
        self.assertEqual(self.request_json("/api/memory"), {"memory": "# Saved memory"})

        updated_permissions = {"file_read": False, "file_write": True}
        updated_threads = [{"id": "thread-2", "messages": []}]
        updated_memory = "# Updated memory"
        self.request_json("/api/permissions", {"permissions": updated_permissions})
        self.request_json("/api/threads", {"threads": updated_threads})
        self.request_json("/api/memory", {"content": updated_memory})

        self.assertEqual(self.api.permissions, updated_permissions)
        self.assertEqual(self.api.threads, updated_threads)
        self.assertEqual(self.api.memory, updated_memory)

    def test_html_is_not_cached_even_with_build_query(self) -> None:
        Path(self.temp_dir.name, "index.html").write_text("<html>latest</html>", encoding="utf-8")
        with urlopen(f"{self.base_url}/index.html?v=build-123") as response:
            self.assertEqual(response.read(), b"<html>latest</html>")
            self.assertIn("no-store", response.headers["Cache-Control"])


if __name__ == "__main__":
    unittest.main()
