from __future__ import annotations

import unittest
from unittest.mock import patch

from zeno.desktop_api import ZenoDesktopApi
from zeno.safety import notifications


class FakeWindow:
    def __init__(self) -> None:
        self.fullscreen_toggles = 0

    def toggle_fullscreen(self) -> None:
        self.fullscreen_toggles += 1


class TestStudyMode(unittest.TestCase):
    def tearDown(self) -> None:
        notifications.set_desktop_notifications_suppressed(False)

    def test_study_mode_toggles_fullscreen_and_suppresses_notifications(self) -> None:
        api = ZenoDesktopApi.__new__(ZenoDesktopApi)
        api._window = FakeWindow()
        api._study_mode_enabled = False

        self.assertEqual(api.set_study_mode({"enabled": True}), {"ok": True, "enabled": True})
        self.assertEqual(api._window.fullscreen_toggles, 1)
        self.assertTrue(notifications._notifications_suppressed.is_set())

        self.assertEqual(api.set_study_mode({"enabled": False}), {"ok": True, "enabled": False})
        self.assertEqual(api._window.fullscreen_toggles, 2)
        self.assertFalse(notifications._notifications_suppressed.is_set())

    def test_suppressed_desktop_notifications_do_not_attempt_delivery(self) -> None:
        notifications.set_desktop_notifications_suppressed(True)
        with patch.object(notifications.sys, "platform", "win32"), patch.object(
            notifications.subprocess, "run"
        ) as run:
            self.assertFalse(notifications.send_desktop_notification("Reminder", "Time to study"))
        run.assert_not_called()


if __name__ == "__main__":
    unittest.main()
