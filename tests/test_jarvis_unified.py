from pathlib import Path
from unittest.mock import patch

from zeno.desktop_api import ZenoDesktopApi
from zeno.tools import JARVIS_TOOLS
from zeno.verification import verify_touched_files


def test_verify_touched_files_catches_syntax_and_placeholders(tmp_path: Path) -> None:
    good_py = tmp_path / "good.py"
    good_py.write_text("def add(a: int, b: int) -> int:\n    return a + b\n", encoding="utf-8")

    res_ok = verify_touched_files([good_py], mentality="Medium")
    assert res_ok["verified"] is True
    assert res_ok["checked_files"] == ["good.py"]

    bad_py = tmp_path / "bad.py"
    bad_py.write_text("def broken(:\n    pass\n", encoding="utf-8")
    res_bad = verify_touched_files([bad_py], mentality="Basic")
    assert res_bad["verified"] is False
    assert any("syntax error" in issue.lower() for issue in res_bad["issues"])

    stub_py = tmp_path / "stub.py"
    stub_py.write_text("def todo_fn():\n    # TODO: implement later\n    return None\n", encoding="utf-8")
    res_basic = verify_touched_files([stub_py], mentality="Basic")
    assert res_basic["verified"] is True
    res_expert = verify_touched_files([stub_py], mentality="Expert")
    assert res_expert["verified"] is False
    assert any("placeholder" in issue.lower() for issue in res_expert["issues"])


def test_jarvis_chat_uses_unified_tools_and_thinking_tiers() -> None:
    api = ZenoDesktopApi()
    captured_calls = []

    def fake_sdk_loop(self, **kwargs):
        captured_calls.append(kwargs)
        self.tools_used = ["system_info", "web_search"]
        self.last_verification = {"verified": True, "summary": "Verified 1 file(s) (Expert gate)", "checked_files": ["app.py"]}
        return "Done with Jarvis tools.", 120, 45

    with patch("zeno.agent.ZenoAgent._run_gemini_sdk_loop", new=fake_sdk_loop), patch.object(
        api, "_trigger_background_memory_extraction"
    ):
        res = api.chat(
            {
                "message": "Check my system and verify app.py",
                "history": [],
                "model": "gemini-3.5-flash-lite",
                "thinkingLevel": "Expert",
                "customApiKey": "test-key-123",
                "mode": "chat",
                "toolsEnabled": True,
                "attachments": [
                    {
                        "name": "screen.png",
                        "type": "image/png",
                        "base64": "data:image/png;base64,iVBORw0KGgo=",
                    }
                ],
            }
        )

    assert res["reply"] == "Done with Jarvis tools."
    assert res["thinkingLevel"] == "Expert"
    assert res["toolsUsed"] == ["system_info", "web_search"]
    assert res["verified"] is True
    assert len(captured_calls) == 1
    call = captured_calls[0]
    assert call["tool_catalog"] is JARVIS_TOOLS
    assert call["max_steps"] == 30
    assert call["max_output_tokens"] == 6144
    assert call["mentality"] == "Expert"
    assert call["extra_user_parts"] == [{"data": "iVBORw0KGgo=", "mime_type": "image/png"}]


def test_assistant_thread_crud_and_from_dict(tmp_path: Path, monkeypatch) -> None:
    import zeno.engine.storage as storage_mod

    chats_file = tmp_path / "assistant_chats.json"
    monkeypatch.setattr(storage_mod, "ASSISTANT_CHATS_PATH", chats_file)
    monkeypatch.setattr(storage_mod, "AGENT_RUNS_PATH", tmp_path / "agent_runs.json")

    api = ZenoDesktopApi()
    created = api.create_assistant_thread({"title": "Jarvis Test"})
    assert created["title"] == "Jarvis Test"
    assert created["id"].startswith("thread-")

    saved = api.save_assistant_threads(
        {
            "threads": [
                {
                    "id": created["id"],
                    "title": "Jarvis Test",
                    "messages": [{"id": "m1", "role": "user", "content": "hi", "timestamp": "12:00"}],
                    "extra_ui_field": "ignored",
                }
            ]
        }
    )
    assert saved["ok"] is True
    loaded = api.get_assistant_threads()
    assert len(loaded) == 1
    assert loaded[0]["messages"][0]["content"] == "hi"

    deleted = api.delete_assistant_thread({"thread_id": created["id"]})
    assert deleted["ok"] is True
    assert api.get_assistant_threads() == []


def test_sdk_loop_retries_without_thinking_config_when_unsupported() -> None:
    from types import SimpleNamespace
    from zeno.agent import ZenoAgent

    calls = []

    class FakeModels:
        def generate_content(self, model, contents, config):
            calls.append(getattr(config, "thinking_config", None))
            if len(calls) == 1 and getattr(config, "thinking_config", None) is not None:
                raise Exception("400 INVALID_ARGUMENT. {'error': {'code': 400, 'message': 'Thinking level is not supported for this model.'}}")
            return SimpleNamespace(
                text="Hello from Jarvis!",
                function_calls=[],
                candidates=[],
                usage_metadata=SimpleNamespace(prompt_token_count=10, candidates_token_count=5),
            )

    fake_client = SimpleNamespace(models=FakeModels())
    agent = ZenoAgent()
    agent.thinking_level = "HIGH"

    with patch("google.genai.Client", return_value=fake_client):
        reply, in_tok, out_tok = agent._run_gemini_sdk_loop(
            model_name="gemini-3.5-flash-lite",
            api_key="test-key",
            messages_history=[{"role": "user", "content": "hi"}],
            original_user_prompt="hi",
            is_agentic_mode=True,
        )

    assert reply == "Hello from Jarvis!"
    assert in_tok == 10
    assert out_tok == 5
    assert len(calls) == 2
    assert calls[0] is not None
    assert calls[1] is None


def test_stop_chat_generation_cancels_active_agent() -> None:
    from zeno.agent import AgentTaskCancelled

    api = ZenoDesktopApi()

    def slow_loop(self, **kwargs):
        api.stop_chat_generation()
        if self.is_stopped():
            raise AgentTaskCancelled()
        return "Should not reach", 0, 0

    with patch("zeno.agent.ZenoAgent._run_gemini_sdk_loop", new=slow_loop):
        res = api.chat(
            {
                "message": "Do something long",
                "history": [],
                "model": "gemini-3.5-flash-lite",
                "thinkingLevel": "Basic",
                "customApiKey": "test-key",
                "mode": "chat",
                "toolsEnabled": True,
            }
        )

    assert res["stopped"] is True
    assert "stopped" in res["reply"].lower()


def test_auto_thinking_tier_classification() -> None:
    assert ZenoDesktopApi.classify_thinking_tier("hey") == "Basic"
    assert ZenoDesktopApi.classify_thinking_tier("whats the time?") == "Basic"
    assert ZenoDesktopApi.classify_thinking_tier("how does python async await work?") == "Medium"
    assert ZenoDesktopApi.classify_thinking_tier("debug this error in my script") == "Medium"
    assert (
        ZenoDesktopApi.classify_thinking_tier(
            "Build a complete full-stack e-commerce app from scratch with database schema and frontend"
        )
        == "Expert"
    )
