from __future__ import annotations

from pathlib import Path
import tempfile
import threading
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from zeno.agent import ZenoAgent
from zeno.desktop_api import ZenoDesktopApi
from zeno.tools import CHAT_AGENT_TOOLS
from zeno.tools.file_tools import (
    get_active_project_dir,
    set_active_project_dir,
    validate_and_resolve_path,
)


class FakeWindow:
    def __init__(self) -> None:
        self.dialogs: list[tuple[str, str]] = []

    def create_confirmation_dialog(self, title: str, message: str) -> bool:
        self.dialogs.append((title, message))
        return True


class FakeAgent:
    last_instance: "FakeAgent | None" = None

    def __init__(self, **callbacks) -> None:
        self.callbacks = callbacks
        self.tools_used = ["write_file"]
        self.call: dict | None = None
        FakeAgent.last_instance = self

    def _run_gemini_sdk_loop(self, **kwargs):
        self.call = kwargs
        self.workspace_during_run = get_active_project_dir()
        self.workspace_read_guarded = validate_and_resolve_path("report.txt")
        return "Created the requested report.", 12, 8


class TestChatAgenticMode(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp_dir.cleanup)
        previous_workspace = get_active_project_dir()
        set_active_project_dir(None)
        self.addCleanup(set_active_project_dir, previous_workspace)

    def test_agentic_chat_runs_tool_loop_in_isolated_thread_workspace(self) -> None:
        api = ZenoDesktopApi.__new__(ZenoDesktopApi)
        api._window = FakeWindow()
        with (
            patch("zeno.desktop_api.DEFAULT_WORKSPACE_DIR", Path(self.temp_dir.name)),
            patch("zeno.desktop_api.ZenoAgent", FakeAgent),
            patch("zeno.desktop_api.load_dotenv"),
        ):
            result = api.chat({
                "message": "Create a short report.",
                "mode": "agentic",
                "model": "gemini-2.5-flash",
                "customApiKey": "test-key",
                "threadId": "thread-123",
                "history": [{"role": "user", "content": "Earlier request"}],
            })

        agent = FakeAgent.last_instance
        self.assertIsNotNone(agent)
        assert agent is not None
        self.assertEqual(result["reply"], "Created the requested report.")
        self.assertEqual(result["toolsUsed"], ["write_file"])
        self.assertEqual(agent.call["api_key"], "test-key")
        self.assertEqual(agent.call["max_steps"], 24)
        self.assertEqual(agent.call["max_output_tokens"], 1280)
        self.assertEqual(agent.call["tool_catalog"], CHAT_AGENT_TOOLS)
        self.assertNotIn("shell_run", {tool.__name__ for tool in agent.call["tool_catalog"]})
        self.assertTrue(agent.workspace_during_run.is_relative_to(Path(self.temp_dir.name)))
        self.assertEqual(agent.workspace_read_guarded, agent.workspace_during_run / "report.txt")
        self.assertIsNone(get_active_project_dir())
        self.assertEqual(agent.callbacks["permission_dialog_callback"]("file_write", "Write files"), True)
        self.assertEqual(agent.callbacks["confirm_dialog_callback"]("existing.txt"), True)

    def test_agentic_chat_rejects_non_gemini_models(self) -> None:
        api = ZenoDesktopApi.__new__(ZenoDesktopApi)
        result = api._chat_agentic({"model": "gpt-4o"})
        self.assertEqual(result["error"], "AGENT_MODEL_UNSUPPORTED")

    def test_native_window_is_not_exposed_as_a_javascript_api_member(self) -> None:
        api = ZenoDesktopApi.__new__(ZenoDesktopApi)
        api._window = FakeWindow()
        public_members = {name for name in dir(api) if not name.startswith("_")}

        self.assertNotIn("window", public_members)
        self.assertIsInstance(api._window, FakeWindow)

    def test_agent_loop_uses_chat_tool_catalog_and_token_caps(self) -> None:
        class FakeModels:
            config = None

            def generate_content(self, **kwargs):
                self.config = kwargs["config"]
                return SimpleNamespace(text="Done.", usage_metadata=None, function_calls=None, candidates=[])

        models = FakeModels()
        agent = ZenoAgent()
        with patch("google.genai.Client", return_value=SimpleNamespace(models=models)):
            reply, input_tokens, output_tokens = agent._run_gemini_sdk_loop(
                model_name="gemini-2.5-flash",
                api_key="test-key",
                messages_history=[{"role": "user", "content": "Create a report."}],
                original_user_prompt="Create a report.",
                is_agentic_mode=True,
                tool_catalog=CHAT_AGENT_TOOLS,
                agentic_instructions="Use only the supplied chat tools.",
                max_steps=6,
                max_output_tokens=1536,
            )

        self.assertEqual((reply, input_tokens, output_tokens), ("Done.", 0, 0))
        self.assertEqual(models.config.max_output_tokens, 1536)
        self.assertEqual(models.config.tools, CHAT_AGENT_TOOLS)
        self.assertIn("Use only the supplied chat tools.", models.config.system_instruction)

    def test_agent_synthesizes_results_after_action_budget_is_reached(self) -> None:
        from google.genai import types

        class FakeModels:
            def __init__(self) -> None:
                self.configs = []
                self.responses = [
                    SimpleNamespace(
                        text=None,
                        usage_metadata=None,
                        function_calls=[
                            SimpleNamespace(name="web_search", args={"query": "topic"})
                        ],
                        candidates=[
                            SimpleNamespace(
                                content=types.Content(
                                    role="model",
                                    parts=[types.Part.from_text(text="searching")],
                                )
                            )
                        ],
                    ),
                    SimpleNamespace(
                        text="I searched and found sources. Further work remains.",
                        usage_metadata=None,
                        function_calls=None,
                        candidates=[],
                    ),
                ]

            def generate_content(self, **kwargs):
                self.configs.append(kwargs["config"])
                return self.responses.pop(0)

        models = FakeModels()
        agent = ZenoAgent()
        with (
            patch("google.genai.Client", return_value=SimpleNamespace(models=models)),
            patch.object(agent, "_execute_single_tool", return_value=([{"url": "https://example.com"}], "1 result")) as execute_tool,
        ):
            reply, _, _ = agent._run_gemini_sdk_loop(
                model_name="gemini-2.5-flash",
                api_key="test-key",
                messages_history=[{"role": "user", "content": "Research this topic."}],
                original_user_prompt="Research this topic.",
                is_agentic_mode=True,
                tool_catalog=CHAT_AGENT_TOOLS,
                agentic_instructions="Use supplied tools.",
                max_steps=1,
                max_output_tokens=256,
            )

        self.assertEqual(execute_tool.call_count, 1)
        self.assertEqual(reply, "I searched and found sources. Further work remains.")
        self.assertEqual(models.configs[0].tools, CHAT_AGENT_TOOLS)
        self.assertEqual(models.configs[1].tools, [])
        self.assertIn("budget for this request has been reached", models.configs[1].system_instruction)

    def test_chat_workspace_context_is_thread_local_and_restricts_reads(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir).resolve()
            outside = root.parent / "outside.txt"
            set_active_project_dir(root, restrict_reads=True)
            self.addCleanup(set_active_project_dir, None)

            self.assertEqual(validate_and_resolve_path("inside.txt"), root / "inside.txt")
            with self.assertRaises(PermissionError):
                validate_and_resolve_path(outside)

            worker_result: list[Path | None] = []
            worker = threading.Thread(target=lambda: worker_result.append(get_active_project_dir()))
            worker.start()
            worker.join()
            self.assertEqual(worker_result, [None])
            self.assertEqual(get_active_project_dir(), root)


if __name__ == "__main__":
    unittest.main()
