"""Il microfono della chat: il processo col modello caldo e il suo endpoint."""

import importlib.util
import subprocess
import sys
import textwrap

import pytest
from fastapi.testclient import TestClient

from vedit import api as api_mod
from vedit import dettatura

# al posto del modello: stesso protocollo, risponde con la lunghezza del file
FINTO = textwrap.dedent('''
    import json, os, sys
    print("rumore di una libreria", flush=True)
    print("VEDIT " + json.dumps({"pronto": True}), flush=True)
    for riga in sys.stdin:
        r = json.loads(riga)
        n = os.path.getsize(r["path"])
        if n == 3: os._exit(3)
        print("VEDIT " + json.dumps({"errore": "rotto"} if n == 4 else
              {"testo": f"{n} byte perche' no", "lingua": ",".join(r["lingue"])}), flush=True)
''')


@pytest.fixture
def client(monkeypatch):
    vero = subprocess.Popen
    avviati = []

    def finto(args, **k):
        p = vero([sys.executable, "-c", FINTO] if "dettatura._figlio" in args[-1] else args, **k)
        avviati.append(p)
        return p

    op = dettatura._Operaio()
    monkeypatch.setattr(dettatura, "OPERAIO", op)
    monkeypatch.setattr(dettatura.subprocess, "Popen", finto)
    monkeypatch.setattr(dettatura, "disponibile", lambda: True)
    with TestClient(api_mod.app) as c:
        c.avviati = avviati
        yield c
    op.ferma()


def _manda(c, dati, lingue="it-IT,en"):
    return c.post("/api/dettatura", files={"file": ("voce.webm", dati, "audio/webm")}, data={"lingue": lingue})


def test_giro(client):
    assert client.post("/api/dettatura/prepara").json()["disponibile"]
    r = _manda(client, b"x" * 10).json()
    assert r["testo"] == "10 byte perche' no" and r["lingua"] == "it,en"
    assert _manda(client, b"x" * 11).json()["testo"].startswith("11")
    assert len(client.avviati) == 1                 # il modello si carica una volta sola
    assert client.get("/api/dettatura").json()["pronto"]


def test_errori_e_ripartenza(client):
    assert _manda(client, b"").status_code == 400
    assert _manda(client, b"xxxx").json()["detail"] == "rotto"
    r = _manda(client, b"xxx")                      # il processo cade: errore, non attesa
    assert r.status_code == 400 and "try again" in r.json()["detail"]
    assert _manda(client, b"x" * 9).json()["testo"].startswith("9")
    assert len(client.avviati) == 2


def test_troppo_lungo(client, monkeypatch):
    monkeypatch.setattr(api_mod, "MAX_DETTATURA", 8)
    assert _manda(client, b"x" * 9).status_code == 413


def test_senza_il_pacchetto_lo_dice(client, monkeypatch):
    monkeypatch.setattr(dettatura, "disponibile", lambda: False)
    r = client.post("/api/dettatura/prepara")
    assert r.status_code == 400 and "vedit-mcp[transcribe]" in r.json()["detail"]
    assert client.get("/api/dettatura").json()["disponibile"] is False


def test_lingue():
    assert dettatura.lingue_valide("it-IT, en-US,en,;rm -rf,zz9") == ["it", "en"]
    prob = [("gl", 0.4), ("it", 0.35), ("en", 0.05)]
    assert dettatura.scegli_lingua("gl", 0.4, prob, ["en", "it"]) == "it"
    assert dettatura.scegli_lingua("it", 0.4, prob, ["en", "it"]) is None
    assert dettatura.scegli_lingua("fr", 0.97, prob, ["it"]) is None      # parla davvero francese
    assert dettatura.scegli_lingua("gl", 0.4, prob, []) is None


@pytest.mark.slow
@pytest.mark.skipif(importlib.util.find_spec("faster_whisper") is None, reason="serve faster-whisper")
def test_col_modello_vero(tmp_path):
    """Una voce vera (sintesi di sistema) torna come testo; un file rotto non ferma il processo."""
    from vedit import tts

    voce = tmp_path / "v.wav"
    try:
        tts._sistema({}, {}, "Make the title smaller and cut the last clip.", "", 1.0, "", voce)
    except Exception as exc:  # noqa: BLE001
        pytest.skip(f"nessuna voce di sistema: {exc}")
    op = dettatura._Operaio()
    try:
        rotto = tmp_path / "rotto.webm"
        rotto.write_bytes(b"non e' audio")
        with pytest.raises(dettatura.DettaturaError, match="recording"):
            op.trascrivi(str(rotto), ["en"])
        t = op.trascrivi(str(voce), ["it", "en"])["testo"].lower()
        assert "title" in t and "clip" in t
    finally:
        op.ferma()
