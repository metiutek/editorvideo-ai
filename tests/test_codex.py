"""Codex senza credenziali reali o rete."""

import json
import sys
from types import SimpleNamespace

import pytest

from vedit import chat, codex, llm
from vedit.store import Store


@pytest.fixture(autouse=True)
def isolato(monkeypatch, tmp_path):
    monkeypatch.setenv("VEDIT_CACHE", str(tmp_path))
    monkeypatch.setenv("CODEX_HOME", str(tmp_path))
    monkeypatch.setattr(codex, "eseguibile", lambda: sys.executable)


def test_provider(monkeypatch):
    st = llm.imposta("codex")
    assert [p["id"] for p in st["providers"][:2]] == ["claude_code", "codex"]
    assert st["ok"] and not st["providers"][1]["vuole_chiave"]
    assert "max" not in st["sforzi"]
    monkeypatch.setattr(codex, "eseguibile", lambda: None)
    assert not llm.stato()["ok"]


def test_login_api_rifiutato(monkeypatch):
    monkeypatch.setattr(codex.subprocess, "run", lambda *a, **k: SimpleNamespace(
        returncode=0, stdout=b"", stderr=b"Logged in using an API key"))
    assert "codex login" in list(codex.esegui([]))[0]["message"]


@pytest.fixture
def cli(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "fake")
    monkeypatch.setattr(codex.subprocess, "run", lambda *a, **k: SimpleNamespace(
        returncode=0, stdout=b"", stderr=b"Logged in using ChatGPT"))
    popen = codex.subprocess.Popen
    visto = {}

    def avvia(args, **kw):
        assert "OPENAI_API_KEY" not in kw["env"]
        visto["args"] = args
        return popen([sys.executable, "-c", visto["script"]], **kw)

    monkeypatch.setattr(codex.subprocess, "Popen", avvia)
    return visto


def test_chat(cli, tmp_path):
    llm.imposta("codex", modello="test-model")
    store = Store.create("v", path=str(tmp_path / "v.json"))
    item = {"type": "mcp_tool_call", "tool": "project_info"}
    eventi = [{"type": "item.started", "item": item}, {"type": "item.completed", "item": item},
              {"type": "item.completed", "item": {"type": "agent_message", "text": "ok"}},
              {"type": "turn.completed"}]
    cli["script"] = ("import sys; assert b'precedente' in sys.stdin.buffer.read(); "
                     + "; ".join(f"print({json.dumps(ev)!r})" for ev in eventi))
    eventi = list(chat.run(store, {}, "continua", lambda *a: "", mcp_url="http://localhost/mcp/",
                           precedente="testo precedente"))
    assert [e["type"] for e in eventi] == ["thinking", "tool", "tool_done", "text", "done"]
    assert "test-model" in cli["args"]
    assert 'mcp_servers.vedit.default_tools_approval_mode="approve"' in cli["args"]
    assert 'mcp_servers.vedit.url="http://localhost/mcp/"' in cli["args"]


def test_immagini(cli, tmp_path):
    llm.imposta("codex")
    f = tmp_path / "test image.png"
    f.write_bytes(b"test")
    cli["script"] = """print('{"type":"item.completed","item":{"type":"agent_message","text":"ok"}}')
print('{"type":"turn.completed"}')"""
    assert llm.chiedi_con_immagini("guarda", [str(f)]) == "ok"
    assert cli["args"][cli["args"].index("--image") + 1] == str(f)


def test_stop(cli):
    cli["script"] = "import time; time.sleep(20)"
    assert list(codex.esegui([], fermo=lambda: True))[-1]["type"] == "stopped"


def test_catalogo_e_scelta_rapida(tmp_path):
    assert llm.imposta("codex")["modelli"] == [""]
    cache = tmp_path / "models_cache.json"
    cache.write_text(json.dumps({"models": [
        {"slug": "one", "visibility": "list"}, {"slug": "internal", "visibility": "hide"},
        {"slug": "two", "visibility": "list"}, {"slug": "one", "visibility": "list"}]}))
    st = llm.stato()
    assert st["providers"][1]["modelli"] == st["modelli"] == ["", "one", "two"]
    llm.imposta_rapido(modello="two")
    assert llm.stato()["model"] == "two"
    cache.write_text("{")
    assert llm.stato()["modelli"] == [""]
    assert llm.imposta_rapido(modello="")["model"] == ""
