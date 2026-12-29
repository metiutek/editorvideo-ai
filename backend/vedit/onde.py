"""Il suono vero attorno a un effetto: com'e' quando entra e com'e' quando esce.

Compressore, gate, limiter e tutti gli altri si regolano guardando l'onda. Le due onde
le fa ffmpeg con lo stesso grafo dell'export, tagliato subito prima e subito dopo
l'effetto: quello che si vede e' quello che si sentira'. Insieme ai livelli esce lo
spettro, per i grafici in frequenza. Un tratto corto costa un paio di decimi: il
browser chiede prima quello attorno alla testina e poi il resto.
"""

from __future__ import annotations

import base64
import copy
import hashlib
import json
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from . import effects as fx
from . import ffmpeg, proxy, spettro
from .graph import CompileOptions, _con_bus, compile_project
from .model import Effect, Master, Project
from .pigro import np

PASSO = 0.01            # un valore ogni 10 ms: il doppio dei pixel di una finestra di pochi secondi
FONDO_DB = -60.0        # 0; 255 = 0 dB
TRATTO = 30.0           # secondi per richiesta, al massimo
RINCORSA = 2.0          # suono prima del tratto: compressore e riverbero devono essere gia' a regime
CODA = 0.1              # e un po' dopo, perche' l'ultimo spettro abbia la finestra piena
SR = spettro.SR


def _fino_a(project: Project, dove: str | None, effetti: list[Effect]) -> Project:
    """Solo il suono che passa dall'effetto: la clip, la traccia, o tutto il mix (dove=None)."""
    p = copy.copy(project)
    p.settings = copy.copy(project.settings)
    p.settings.audio_layout = "stereo"
    p.master = Master(volume=project.master.volume, effects=effetti if dove is None else [])
    p.master.loudnorm = copy.copy(p.master.loudnorm)
    p.master.loudnorm.enabled = False
    if dove is None:
        return p
    p.master.volume = 1.0
    for t in project.tracks:
        clip = next((c for c in t.clips if c.id == dove), None)
        if t.id != dove and clip is None:
            continue
        sola = copy.copy(t)
        sola.muted, sola.solo, sola.sidechain = False, False, None
        if clip is None:
            sola.effects = effetti
            sola.volume = t.volume if isinstance(t.volume, dict) else 1.0      # il fader viene dopo
        else:
            if _con_bus(t) and not isinstance(t.volume, dict):
                sola.volume = 1.0
            sola.effects = []
            c = copy.copy(clip)
            c.enabled, c.effects = True, effetti
            c.audio = copy.copy(clip.audio)
            c.audio.mute, c.audio.fade_in, c.audio.fade_out = False, 0.0, 0.0
            sola.clips = [c]
        p.tracks = [sola]
        return p
    raise ValueError(f"unknown clip or track: {dove}")


def _suono(p: Project, da: float, a: float) -> tuple[bytes, bytes]:
    """Fra ``da`` e ``a``: il picco di ogni 10 ms e lo spettro di ogni fotogramma, in dB compressi in 0..255."""
    inizio = max(0.0, da - RINCORSA)
    quanti = max(1, round((a - da) / PASSO))
    istanti = max(1, round((a - da) / spettro.PASSO))
    g = compile_project(p, CompileOptions(video=False, start=inizio, end=min(p.duration(), a + CODA)))
    if not g.audio_label:
        return bytes(quanti), bytes(istanti * spettro.BANDE)
    firma = json.dumps([g.inputs, g.filtergraph, round(da, 3), round(a, 3), PASSO, spettro.PASSO, spettro.BANDE,
                        [Path(x).stat().st_mtime_ns for x in g.inputs if len(x) > 3 and Path(x).is_file()]])
    out = proxy.cache_dir("onde") / f"{hashlib.sha1(firma.encode()).hexdigest()[:24]}.bin"
    if out.exists():
        dati = out.read_bytes()
        return dati[:quanti], dati[quanti:]
    with tempfile.TemporaryDirectory(prefix="vedit_onde_", ignore_cleanup_errors=True) as wd:
        grafo = Path(wd) / "fg.txt"
        grafo.write_text(g.filtergraph, encoding="utf-8")
        r = subprocess.run(
            [*ffmpeg.base_cmd(), *g.inputs, "-filter_complex_script", str(grafo), "-map", f"[{g.audio_label}]",
             "-ac", "2", "-ar", str(SR), "-f", "f32le", "-"],
            capture_output=True, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0), timeout=120)
    if r.returncode != 0:
        raise ValueError("the sound of this part cannot be read: " + r.stderr.decode(errors="replace")[-200:])
    stereo = np.frombuffer(r.stdout, np.float32).reshape(-1, 2)
    salto = round((da - inizio) * SR)
    # il canale piu' forte, non la somma: in mono i livelli salgono di 3 dB e la soglia
    # disegnata sull'onda non sarebbe quella che l'effetto sente
    x = np.abs(stereo[salto:]).max(axis=1)
    bordi = np.minimum((np.arange(quanti + 1) * PASSO * SR).astype(int), len(x))
    picchi = np.array([x[i:j].max() if j > i else 0.0 for i, j in zip(bordi[:-1], bordi[1:])], np.float32)
    db = 20 * np.log10(np.maximum(picchi, 1e-6))
    livelli = np.clip((db - FONDO_DB) / -FONDO_DB * 255, 0, 255).astype(np.uint8).tobytes()
    mono = stereo.mean(axis=1)
    bande = spettro.calcola(mono[salto:], mono[:salto])[:istanti].tobytes().ljust(istanti * spettro.BANDE, b"\0")
    dati = livelli + bande
    tmp = out.with_name(f"{out.stem}_{id(dati)}.tmp")
    tmp.write_bytes(dati)
    tmp.replace(out)
    proxy.pota(out.parent, 32 * 2**20)
    return livelli, bande


def attorno(project: Project, dove: str | None, indice: int, da: float, params: dict | None = None,
            durata: float = TRATTO) -> dict:
    """Le onde prima e dopo l'effetto ``indice``, per ``durata`` secondi di timeline da ``da``.

    ``params`` prova valori non ancora confermati: il progetto non cambia.
    """
    lista = (project.master.effects if dove is None else
             next((x.effects for t in project.tracks for x in (t, *t.clips) if x.id == dove), None))
    if lista is None:
        raise ValueError(f"unknown clip or track: {dove}")
    if not 0 <= indice < len(lista):
        raise ValueError(f"effect index {indice} out of range")
    e = copy.copy(lista[indice])
    e.enabled = True
    if params:
        e.params = fx.validate_effect(e.type, {**e.params, **params})
    da = max(0.0, min(float(da), project.duration()))
    a = min(project.duration(), da + max(PASSO, min(float(durata), TRATTO)))
    if a - da < PASSO:
        return {"n": 0}
    with ThreadPoolExecutor(2) as ex:
        prima, dopo = ex.map(lambda l: _suono(_fino_a(project, dove, l), da, a), (lista[:indice], [*lista[:indice], e]))
    b64 = lambda x: base64.b64encode(x).decode()  # noqa: E731
    return {"da": da, "passo": PASSO, "fondo": FONDO_DB, "n": len(prima[0]), "prima": b64(prima[0]), "dopo": b64(dopo[0]),
            "spettro": {"passo": spettro.PASSO, "bande": spettro.BANDE, "fondo": spettro.FONDO_DB,
                        "prima": b64(prima[1]), "dopo": b64(dopo[1])}}
