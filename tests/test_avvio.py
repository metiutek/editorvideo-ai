"""Avvio dell'editor: il browser arriva dopo il server, e niente import pesanti prima."""
from __future__ import annotations

import subprocess
import sys
import threading
import time
from types import SimpleNamespace

from fastapi.testclient import TestClient

from vedit import api as api_mod
from vedit import figli


def test_browser_solo_quando_il_server_risponde(monkeypatch):
    aperti = []
    monkeypatch.setattr(figli, "apri_nel_browser", aperti.append)
    server = SimpleNamespace(started=False, should_exit=False)
    t = threading.Thread(target=api_mod._apri_quando_risponde, args=(server, "http://x"))
    t.start()
    time.sleep(0.3)
    assert aperti == []
    server.started = True
    t.join(5)
    assert aperti == ["http://x"]


def test_porta_occupata_niente_browser(monkeypatch):
    aperti = []
    monkeypatch.setattr(figli, "apri_nel_browser", aperti.append)
    api_mod._apri_quando_risponde(SimpleNamespace(started=False, should_exit=True), "http://x")
    assert aperti == []


def test_lo_stato_non_importa_librerie_pesanti():
    """La prima schermata non paga anthropic, mcp, numpy e torch: secondi di attesa per niente."""
    codice = ("import sys, vedit.api as a; a.state(); "
              "print([m for m in ('anthropic', 'mcp', 'numpy', 'torch', 'faster_whisper') if m in sys.modules])")
    r = subprocess.run([sys.executable, "-c", codice], capture_output=True, text=True, timeout=120)
    assert r.stdout.strip().endswith("[]"), r.stdout + r.stderr


def test_mcp_chiesto_subito_aspetta_e_risponde(monkeypatch):
    monkeypatch.setattr(api_mod, "ATTESA_MCP", 600)   # deve svegliarlo la richiesta
    with TestClient(api_mod.app) as c:
        assert api_mod._mcp.app is None and api_mod.MCP_ATTIVO
        r = c.post("/mcp/", headers={"Accept": "application/json, text/event-stream"}, json={
            "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {
                "protocolVersion": "2025-03-26", "capabilities": {},
                "clientInfo": {"name": "t", "version": "1"}}})
        assert r.status_code == 200
    assert api_mod._mcp.app is None and not api_mod.MCP_ATTIVO
