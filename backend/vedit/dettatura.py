"""Parlare con l'assistente: la voce del microfono diventa il testo del messaggio.

Il browser registra, qui si trascrive **su questo computer** con faster-whisper:
l'audio non esce e non si salva. Il modello sta caldo in un processo a parte:

- caricarlo costa qualche secondo, e pagarlo a ogni frase renderebbe la voce piu'
  lenta della tastiera. Parte quando si preme il microfono, cosi' mentre si parla
  il modello e' gia' in arrivo;
- e' codice nativo: se cade, cade solo quel processo (come ``analyze._asr_isolata``);
- dopo ``RIPOSO`` secondi senza frasi si chiude e restituisce la memoria.

Di norma lavora la CPU: una frase dura pochi secondi, e la GPU serve all'anteprima e
all'export. ``VEDIT_DETTATURA_DEVICE=cuda`` e ``VEDIT_DETTATURA_MODELLO`` (small)
cambiano le scelte.
"""

from __future__ import annotations

import importlib.util
import json
import os
import subprocess
import sys
import threading
import time

RIPOSO = 600.0
ATTESA = 180.0            # una frase, modello gia' caricato
ATTESA_SCARICO = 1800.0   # la prima volta il modello (circa 500 MB) si scarica
_SEGNO = "VEDIT "         # le righe nostre fra quelle che le librerie possono stampare


class DettaturaError(RuntimeError):
    """Problema da dire all'utente: manca il pacchetto, l'audio non si legge."""


def disponibile() -> bool:
    return importlib.util.find_spec("faster_whisper") is not None


def _modello() -> str:
    return os.environ.get("VEDIT_DETTATURA_MODELLO") or "small"


class _Operaio:
    """Il processo col modello caldo. Una frase alla volta."""

    def __init__(self) -> None:
        self.lock = threading.Lock()         # una trascrizione alla volta
        self.avvio = threading.Lock()
        self.proc: subprocess.Popen | None = None
        self.pronto = threading.Event()
        self.risposta: dict | None = None
        self.arrivata = threading.Event()
        self.scarica = False
        self.usato = 0.0

    def vivo(self) -> bool:
        return self.proc is not None and self.proc.poll() is None

    def prepara(self) -> None:
        """Avvia il processo se non c'e': torna subito, il modello si carica da se'."""
        if not disponibile():
            raise DettaturaError("faster-whisper not installed: pip install \"vedit-mcp[transcribe]\"")
        with self.avvio:
            self.usato = time.monotonic()
            if self.vivo():
                return
            self.pronto.clear()
            self.arrivata.clear()
            self.risposta, self.scarica = None, False
            proc = self.proc = subprocess.Popen(
                [sys.executable, "-c", "from vedit import dettatura; dettatura._figlio()"],
                stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            threading.Thread(target=self._ascolta, args=(proc,), daemon=True,
                             name="dettatura").start()
            threading.Thread(target=self._riposa, args=(proc,), daemon=True,
                             name="dettatura-riposo").start()

    def _ascolta(self, proc: subprocess.Popen) -> None:
        assert proc.stdout is not None
        for grezza in proc.stdout:
            riga = grezza.decode("utf-8", "replace").strip()
            if not riga.startswith(_SEGNO):
                continue
            m = json.loads(riga[len(_SEGNO):])
            if proc is not self.proc:
                return
            if m.get("scarica"):
                self.scarica = True
            elif m.get("pronto"):
                self.scarica = False
                self.pronto.set()
            else:
                self.risposta = m
                self.arrivata.set()
        if proc is self.proc:                # morto: chi aspetta non resta appeso
            self.arrivata.set()

    def _riposa(self, proc: subprocess.Popen) -> None:
        while proc.poll() is None:
            time.sleep(min(15.0, RIPOSO / 4))
            if time.monotonic() - self.usato > RIPOSO and self.lock.acquire(blocking=False):
                try:
                    if time.monotonic() - self.usato > RIPOSO:
                        proc.kill()
                finally:
                    self.lock.release()

    def trascrivi(self, path: str, lingue: list[str]) -> dict:
        with self.lock:
            self.prepara()
            proc = self.proc
            assert proc is not None and proc.stdin is not None
            self.risposta = None
            self.arrivata.clear()
            if not self.vivo():
                raise DettaturaError("the speech engine did not start")
            try:
                proc.stdin.write((json.dumps({"path": path, "lingue": lingue}) + "\n").encode("utf-8"))
                proc.stdin.flush()
            except OSError as exc:
                raise DettaturaError("the speech engine stopped: try again") from exc
            inizio = time.monotonic()
            while not self.arrivata.wait(0.5):
                limite = ATTESA if self.pronto.is_set() else ATTESA_SCARICO
                if time.monotonic() - inizio > limite:
                    proc.kill()
                    raise DettaturaError("the speech engine took too long: try a shorter message")
            self.usato = time.monotonic()
            r = self.risposta
            if r is None:
                raise DettaturaError("the speech engine stopped: try again")
            if r.get("errore"):
                raise DettaturaError(r["errore"])
            return r

    def ferma(self) -> None:
        if self.vivo():
            assert self.proc is not None
            self.proc.kill()
            self.proc.wait(10)


OPERAIO = _Operaio()


def stato() -> dict:
    """``pronto``: il modello e' caldo. ``scarica``: si sta scaricando per la prima volta."""
    vivo = OPERAIO.vivo()
    return {"disponibile": disponibile(), "pronto": vivo and OPERAIO.pronto.is_set(),
            "scarica": vivo and OPERAIO.scarica, "modello": _modello()}


def lingue_valide(testo: str) -> list[str]:
    """``"it-IT,en-US,en"`` -> ``["it", "en"]``: le lingue del browser, senza doppioni."""
    out = []
    for x in (testo or "").split(","):
        c = x.strip().lower().split("-")[0]
        if len(c) in (2, 3) and c.isalpha() and c not in out:
            out.append(c)
    return out[:5]


def scegli_lingua(rilevata: str, sicurezza: float, tutte: list | None, lingue: list[str]) -> str | None:
    """La lingua da imporre, o None se va bene quella rilevata.

    Su due secondi di voce il rilevamento sbaglia spesso, e la lingua sbagliata
    *traduce* la frase. Quando non e' sicuro si guarda solo fra quelle dell'utente.
    """
    if not lingue or rilevata in lingue or sicurezza >= 0.8:
        return None
    prob = dict(tutte or [])
    return max(lingue, key=lambda x: prob.get(x, 0.0))


def _figlio() -> None:
    """Il processo del modello: richieste JSON su stdin, risposte su stdout."""
    def manda(x: dict) -> None:
        sys.stdout.buffer.write((_SEGNO + json.dumps(x) + "\n").encode("utf-8"))
        sys.stdout.buffer.flush()

    errore = None
    modello = None
    try:
        from faster_whisper import WhisperModel
        from faster_whisper.utils import download_model

        nome = _modello()
        if not os.path.isdir(nome):
            try:
                nome = download_model(nome, local_files_only=True)
            except Exception:  # noqa: BLE001 - non c'e' ancora: si scarica, e si dice
                manda({"scarica": True})
                nome = download_model(nome)
        device = os.environ.get("VEDIT_DETTATURA_DEVICE") or "cpu"
        modello = WhisperModel(nome, device=device,
                               compute_type="int8" if device == "cpu" else "auto",
                               cpu_threads=max(2, min(8, (os.cpu_count() or 4) // 2)))
    except Exception as exc:  # noqa: BLE001 - rete, disco, driver: arriva a chi parla
        errore = f"cannot load the speech model: {exc}"
    manda({"pronto": True})

    for riga in sys.stdin.buffer:
        try:
            r = json.loads(riga)
        except ValueError:
            continue
        if errore or modello is None:
            manda({"errore": errore})
            return                       # la prossima volta si riprova da capo
        try:
            # niente parole suggerite (hotwords): provate, tolgono la punteggiatura e
            # fanno sbagliare le altre ("disolvenza")
            opz = {"vad_filter": True, "beam_size": 5, "condition_on_previous_text": False}
            segmenti, info = modello.transcribe(r["path"], **opz)
            lingua = scegli_lingua(info.language, float(info.language_probability or 0),
                                   info.all_language_probs, r.get("lingue") or [])
            if lingua:
                segmenti, info = modello.transcribe(r["path"], language=lingua, **opz)
            testo = " ".join(s.text.strip() for s in segmenti).strip()
            manda({"testo": testo, "lingua": info.language})
        except Exception as exc:  # noqa: BLE001 - un audio rotto non chiude il processo
            manda({"errore": f"cannot read the recording: {exc}"})
