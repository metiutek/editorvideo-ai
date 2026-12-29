"""Il monitor esatto: la timeline renderizzata a pezzi in sottofondo, pronta da riprodurre.

L'anteprima deve essere il video che uscira', e deve partire subito. Le due cose
insieme si hanno solo se il lavoro e' gia' fatto quando si preme play: la timeline
e' divisa in pezzi fissi di due secondi, ognuno renderizzato dallo stesso grafo
dell'export appena il montaggio cambia, a partire da quello sotto la testina. Il
browser li attacca in un ``<video>`` solo (MediaSource), dove il secondo 12 del
video e' il secondo 12 della timeline: play, salti e scrub sono quelli nativi.

Il nome di un pezzo e' l'impronta di cio' che ci si vede dentro. Una modifica
rifa' i pezzi che tocca, gli altri restano pronti; annullare li ritrova tutti.

Le grafiche HTML che stanno sopra a tutto non si renderizzano: il browser disegna
la stessa pagina, con lo stesso motore che la fotografa all'export, sopra al video
di cio' che ha sotto (``dal_vivo``). Fotografarle costava 200-350 ms a fotogramma,
cioe' mai in tempo reale. Un pezzo si consegna mentre nasce (``Flusso``): il play
parte dal primo quarto di secondo, non aspetta la fine del pezzo.

L'audio va a parte, in FLAC: cambiare un volume non rifa' le immagini, e il FLAC
attacca al campione (l'AAC mette un silenzio in testa a ogni file, e a ogni
giunta si sentirebbe un clic).
"""

from __future__ import annotations

import copy
import functools
import hashlib
import json
import math
import os
import subprocess
import tempfile
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Iterator

from . import effects, ffmpeg, fonts, keyframes, proxy, render
from .graph import GRAFICA, slice_project
from .model import Project, to_dict

PASSO = 2.0          # secondi di un pezzo di video
PASSO_SUONO = 10.0   # e di uno di audio, che costa molto meno
# l'audio parte un po' prima e quel tratto si butta: compressori, riverberi e
# sidechain arrivano alla giunta gia' caldi, come nell'export
RINCORSA = 2.0
LATO = 720           # lato corto dell'immagine
FPS_MAX = 60.0
PAZIENZA = 1.5       # quanto gli altri pezzi lasciano la macchina a quello che si guarda
AVANTI, INDIETRO = 60.0, 24.0   # quanto si prepara attorno alla testina

# x264 e non la GPU: su due secondi l'avvio di NVENC costa piu' della codifica
# (misurato: 0,31 s contro 0,52). Fotogrammi chiave ogni quarto di secondo: lo scrub salta
# dentro il pezzo senza decodificarlo tutto, e ogni quarto e' un frammento gia' da guardare.
CODEC_VIDEO = ["-c:v", "libx264", "-preset", "ultrafast", "-tune", "fastdecode", "-crf", "20",
               "-bf", "0", "-pix_fmt", "yuv420p",
               "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
               "-color_range", "tv"]
CODEC_AUDIO = ["-c:a", "flac", "-compression_level", "0", "-ar", "48000", "-ac", "2"]
FRAMMENTI = ["-movflags", "+frag_keyframe+empty_moov+default_base_moof", "-flush_packets", "1"]
VERSIONE = 3         # cambia quando cambia il modo di fare un pezzo

_SENZA_FINESTRA = getattr(subprocess, "CREATE_NO_WINDOW", 0)
_BASSA = getattr(subprocess, "BELOW_NORMAL_PRIORITY_CLASS", 0) | _SENZA_FINESTRA


class Superato(Exception):
    """Il montaggio e' cambiato: quel pezzo non serve piu'."""


@dataclass(frozen=True)
class Pezzo:
    tipo: str        # video | audio
    i: int
    a: float
    b: float
    chiave: str
    vivi: tuple[str, ...] = ()      # clip html che qui disegna il browser: nel pezzo non ci sono


class Flusso:
    """I byte di un pezzo mentre ffmpeg li scrive: chi lo guarda non ne aspetta la fine."""

    def __init__(self) -> None:
        self.dati = bytearray()
        self.fine = False
        self.rotto = False
        self._visto = False

    @property
    def si_vede(self) -> bool:
        """Vero da quando c'e' un'immagine: l'intestazione dell'mp4 arriva molto prima."""
        self._visto = self._visto or b"mdat" in self.dati
        return self._visto


def griglia(durata: float, fps: float, passo: float) -> list[tuple[float, float]]:
    """Tratti da ``passo`` secondi arrotondati al fotogramma: nessuno cade a meta' di uno."""
    n = max(1, round(passo * fps)) / fps
    tratti = []
    for i in range(max(0, math.ceil(durata / n - 1e-6))):
        tratti.append((round(i * n, 6), round(min(durata, (i + 1) * n), 6)))
    return tratti


def misure(project: Project) -> tuple[int, int, float]:
    """Larghezza, altezza e cadenza del monitor per questo progetto."""
    s = project.settings
    k = min(1.0, LATO / max(1, min(s.width, s.height)))
    w, h = (max(2, 2 * round(x * k / 2)) for x in (s.width, s.height))
    return w, h, min(float(s.fps or 30.0), FPS_MAX)


def _file(x: Any, trovati: list[str]) -> None:
    """I file nominati dai parametri (LUT, maschere): contano anche se cambiano sul disco."""
    if isinstance(x, dict):
        for v in x.values():
            _file(v, trovati)
    elif isinstance(x, list):
        for v in x:
            _file(v, trovati)
    elif isinstance(x, str) and 4 < len(x) < 400 and ("/" in x or "\\" in x):
        trovati.append(x)


def _data(percorso: str | None) -> list:
    try:
        st = os.stat(percorso or "")
        return [percorso, st.st_size, st.st_mtime_ns]
    except (OSError, ValueError):
        return [percorso]


# del progetto non si vede e non si sente: cambiarlo non deve rifare niente
_CLIP_MUTI = ("name", "link", "id")
_SOLO_VIDEO = ("transform", "fit", "blend", "text", "color", "html", "html_base",
               "fade_in", "fade_out", "transition_out")


def _effetti(d: dict, tipo: str) -> None:
    d["effects"] = [e for e in d.get("effects", []) if e.get("enabled", True)
                    and (e["type"] not in effects.EFFECTS or effects.EFFECTS[e["type"]].kind == tipo)]


def _intervallo(project: Project, a: float, b: float) -> Project:
    """Vista in sola lettura, senza copiare il bin intero per ogni frammento."""
    locale = copy.copy(project)
    locale.tracks = []
    usati = set()
    for track in project.tracks:
        t = copy.copy(track)
        t.clips = [c for c in track.clips if c.end > a and c.start < b]
        usati.update(c.media for c in t.clips if c.media)
        locale.tracks.append(t)
    locale.media = [m for m in project.media if m.id in usati]
    return locale


def _come_nel_render(clip, largo: float, alto: float) -> bool:
    """Vero se il browser mette questa clip html dove e come la mette il grafo."""
    if (clip.blend or "normal") != "normal" or clip.transition_out.duration > 0 or clip.reverse:
        return False
    if abs((clip.speed or 1.0) - 1.0) > 1e-9 or any(e.enabled for e in clip.effects):
        return False
    tr = clip.transform
    if not keyframes.is_kf(tr.scale):
        return True
    # con la scala animata lo spostamento sta dentro zoompan, che non esce mai dall'immagine:
    # e' uguale al CSS solo finche' l'immagine copre il quadro (camera_move lo garantisce)
    for i in range(41):
        t = clip.duration * i / 40
        s, x, y = (keyframes.sample(v, t, d) for v, d in ((tr.scale, 1.0), (tr.x, 0.0), (tr.y, 0.0)))
        if s < 1 - 1e-6 or abs(x) > largo / 2 * (s - 1) + 1 or abs(y) > alto / 2 * (s - 1) + 1:
            if abs(x) > 1e-6 or abs(y) > 1e-6:
                return False
    return True


def dal_vivo(project: Project, a: float, b: float) -> tuple[str, ...]:
    """Le clip html che fra ``a`` e ``b`` stanno sopra a tutto il resto, dal basso in alto.

    Sopra a una grafica dal vivo puo' starci solo un'altra grafica dal vivo: appena
    c'e' un titolo, una ripresa o un effetto generale, quella clip torna nel render.
    """
    if any(e.enabled and (e.type not in effects.EFFECTS or effects.EFFECTS[e.type].kind == "video")
           for e in project.master.effects):
        return ()
    fuori: list[str] = []
    for track in reversed(project.live_tracks("video")):
        # stesso ordine di graph.build_video, visto dall'alto
        for c in reversed(sorted(track.clips, key=lambda c: (c.type in GRAFICA, -c.start))):
            if not c.enabled or c.duration <= 0 or c.end <= a or c.start >= b:
                continue
            if c.type != "html" or not _come_nel_render(c, project.settings.width, project.settings.height):
                return tuple(reversed(fuori))
            fuori.append(c.id)
    return tuple(reversed(fuori))


def _senza(project: Project, vivi: tuple[str, ...]) -> Project:
    """Il progetto senza le clip che disegna il browser (vista: le altre clip sono le stesse)."""
    if not vivi:
        return project
    locale = copy.copy(project)
    locale.tracks = []
    for track in project.tracks:
        t = copy.copy(track)
        t.clips = [c for c in track.clips if c.id not in vivi]
        locale.tracks.append(t)
    return locale


@functools.lru_cache(maxsize=1)
def motore() -> str:
    """Firma del codice che disegna: aggiornato vedit, un fotogramma fatto dal motore di prima non vale piu'."""
    qui = Path(__file__).parent
    return hashlib.sha1(b"".join((qui / f"{m}.py").read_bytes() for m in (
        "effects", "graph", "colore", "keyframes", "vision", "htmlclip"))).hexdigest()[:12]


def impronta(project: Project, tipo: str, a: float, b: float, extra: Any = None) -> str:
    """Firma di cio' che si vede (o si sente) fra ``a`` e ``b``.

    Si prende la fetta di progetto che riceve il compilatore, quindi non puo'
    mancare niente; poi si toglie cio' che per quel mezzo non conta.
    """
    prima = min(RINCORSA, a) if tipo == "audio" else 0.0
    fetta = slice_project(_intervallo(project, a - prima, b), a - prima, b)
    usati: set[str] = set()
    tracce = []
    for t in fetta.tracks:
        if tipo == "video" and t.kind != "video":
            continue
        clip = []
        for c in t.clips:
            if tipo == "audio" and c.type != "media":
                continue
            d = to_dict(c)
            _effetti(d, tipo)
            for k in _CLIP_MUTI:
                d.pop(k, None)
            if tipo == "audio":
                for k in _SOLO_VIDEO:
                    d.pop(k, None)
            else:
                d.pop("audio", None)
                if c.text:       # lo stesso nome puo' trovare un file diverso, se il font arriva dopo
                    d["font"] = _data(fonts.trova(c.text.font))
            d["_"] = {k: v for k, v in vars(c).items() if k.startswith("_")}
            if c.media:
                usati.add(c.media)
            clip.append(d)
        td = {k: to_dict(v) for k, v in vars(t).items() if k not in ("clips", "name", "locked")}
        if tipo == "video":
            for k in ("volume", "muted", "surround", "sidechain", "effects"):
                td.pop(k, None)
        # una traccia senza clip qui non si vede, ma il suo "solo" spegne le altre
        if clip or td.get("solo"):
            tracce.append([td, clip])
    m = to_dict(fetta.master)
    _effetti(m, tipo)
    if tipo == "video":
        m = {"effects": m.get("effects")}
    corpo: dict[str, Any] = {
        "v": [VERSIONE, motore()], "tipo": tipo, "durata": round(b - a, 6), "prima": prima, "extra": extra,
        "settings": to_dict(project.settings), "tracks": tracce, "master": m,
        "media": [[_data(x.path), _data(x.proxy) if x.proxy else None, x.kind, x.hdr, x.full_range,
                   x.width, x.height, x.fps]
                  for x in fetta.media if x.id in usati],
    }
    # gli effetti del master e il volume generale leggono il tempo della timeline
    if (m.get("effects")) or (tipo == "audio" and isinstance(m.get("volume"), dict)):
        corpo["da"] = round(a, 6)
    file: list[str] = []
    _file([tracce, m], file)
    corpo["file"] = [_data(f) for f in file]
    return hashlib.sha1(json.dumps(corpo, sort_keys=True, default=str).encode()).hexdigest()[:24]


class Monitor:
    """Prepara i pezzi del progetto aperto, prima quelli che servono prima."""

    def __init__(self, cartella: Callable[[], Path], avvisa: Callable[[dict], None] = lambda e: None,
                 occupato: Callable[[], bool] = lambda: False, operai: int | None = None):
        self._cartella = cartella
        self._avvisa = avvisa
        self._occupato = occupato     # un export in corso: si fa solo cio' che si guarda
        self._n = operai or max(1, min(3, (os.cpu_count() or 2) // 4))
        self._cond = threading.Condition()
        self._coda: list[Pezzo] = []
        self._corso: dict[str, subprocess.Popen | None] = {}
        self._errori: dict[str, str] = {}
        self._chiesti: list[str] = []
        self._voluti: dict[str, Pezzo] = {}
        self._progetto: Project | None = None
        self._impronte: dict[tuple, tuple[str, tuple[str, ...]]] = {}
        self._flussi: dict[str, Flusso] = {}
        self._partiti: dict[str, float] = {}
        self._revisione = ""
        self._vivi = 0
        self._potatura = 0.0
        self._richiesta = 0

    # ---- cosa serve ----------------------------------------------------------
    def percorso(self, chiave: str) -> Path:
        return self._cartella() / f"m_{chiave}.mp4"

    def _pronto(self, chiave: str) -> bool:
        try:
            return self.percorso(chiave).stat().st_size > 0
        except OSError:
            return False

    def prepara(self, project: Project, revisione: str, t: float) -> dict:
        """Mappa dei pezzi attorno a ``t`` e lavoro in coda per quelli che mancano.

        ``project`` e' una copia: il montaggio continua mentre si renderizza.
        """
        durata = project.duration()
        w, h, fps = misure(project)
        ln = project.master.loudnorm
        # senza le misure del primo passaggio loudnorm si adatta strada facendo:
        # a pezzi partirebbe da capo a ogni giunta, quindi il mix si fa intero
        suono = durata if ln.enabled and not ln.measured else PASSO_SUONO
        with self._cond:
            self._richiesta += 1
            richiesta = self._richiesta
            if revisione != self._revisione:
                impronte = {}
            else:
                impronte = self._impronte.copy()
        mappa: dict[str, list] = {"video": [], "audio": []}
        vive: dict[str, list[str]] = {}
        pezzi: list[tuple[float, Pezzo]] = []
        # Le maschere di tendine e iris sono costose. Avviale con qualche
        # secondo di anticipo, sempre dopo il suono e il quadro correnti.
        maschere = [(c.end - c.transition_out.duration, c.end)
                    for track in project.video_tracks() for c in track.clips
                    if c.enabled and c.transition_out.duration > 0
                    and c.transition_out.type.startswith(("wipe_", "iris"))]
        for tipo, passo in (("video", PASSO), ("audio", max(suono, 0.1))):
            for i, (a, b) in enumerate(griglia(durata, fps, passo)):
                if b < t - INDIETRO or a > t + AVANTI:
                    continue
                k = (tipo, i)
                if k not in impronte:
                    vivi = dal_vivo(project, a, b) if tipo == "video" else ()
                    impronte[k] = (impronta(_senza(project, vivi), tipo, a, b,
                                            [w, h, fps] if tipo == "video" else None), vivi)
                chiave, vivi = impronte[k]
                if vivi:
                    vive[str(i)] = list(vivi)
                p = Pezzo(tipo, i, a, b, chiave, vivi)
                # prima cio' che si sta guardando, poi il seguito; indietro si va di rado
                lontano = 0.0 if a <= t < b else (a - t if a > t else (t - b) * 3 + PASSO)
                if tipo == "video" and t < a <= t + 8 and any(x < b and y > a for x, y in maschere):
                    lontano = max(0.01, lontano - 5)
                pezzi.append((lontano, p))
                mappa[tipo].append([i, a, b, chiave, self._pronto(chiave)])
        pezzi.sort(key=lambda x: (x[0], x[1].tipo))
        risultato = {"revision": revisione, "durata": durata, "fps": fps, "largo": w, "alto": h, **mappa,
                     "dal_vivo": vive}
        with self._cond:
            if richiesta != self._richiesta:
                return risultato
            self._impronte = impronte
            self._revisione, self._progetto = revisione, project
            self._voluti = {p.chiave: p for _, p in pezzi}
            self._coda = [p for _, p in pezzi]
            # un pezzo del montaggio di prima non serve piu' a nessuno: libera il posto
            for chiave, proc in self._corso.items():
                if chiave not in self._voluti and proc is not None:
                    _ferma(proc)
            while self._vivi < self._n:
                self._vivi += 1
                threading.Thread(target=self._lavora, daemon=True, name="monitor").start()
            self._cond.notify_all()
        return risultato

    def gia_fatto(self, chiave: str) -> Path | None:
        """Il file di un pezzo, se c'e'."""
        if not self._pronto(chiave):
            return None
        p = self.percorso(chiave)
        try:
            os.utime(p)      # usato adesso: la potatura lo tiene
        except OSError:
            pass
        return p

    def segui(self, chiave: str, scadenza: float = 120.0) -> Iterator[bytes]:
        """I byte di un pezzo man mano che ffmpeg li scrive. Il primo ``next`` aspetta l'inizio.

        Solleva prima di aver dato qualcosa (``Superato``, ``RuntimeError``) come ``aspetta``;
        dopo, un pezzo interrotto a meta' solleva ``Superato``: chi leggeva butta quello che ha.
        """
        fine = time.monotonic() + scadenza
        letti = 0
        flusso: Flusso | None = None
        with self._cond:
            self._errori.pop(chiave, None)
            self._chiesti.append(chiave)
            self._cond.notify_all()
        try:
            while True:
                with self._cond:
                    while True:
                        flusso = flusso or self._flussi.get(chiave)
                        if flusso and (len(flusso.dati) > letti or flusso.fine or flusso.rotto):
                            break
                        if flusso is None:
                            if self._pronto(chiave):
                                break
                            if chiave in self._errori:
                                raise RuntimeError(self._errori[chiave])
                            if chiave not in self._voluti:
                                raise Superato(chiave)
                        resta = fine - time.monotonic()
                        if resta <= 0:
                            raise TimeoutError("the preview is taking too long")
                        self._cond.wait(min(resta, 1.0))
                    if flusso is None:
                        dati, ultimo = self.percorso(chiave).read_bytes(), True
                    elif flusso.rotto:
                        if letti == 0 and chiave in self._errori:
                            raise RuntimeError(self._errori[chiave])
                        raise Superato(chiave)
                    else:
                        dati, ultimo = bytes(flusso.dati[letti:]), flusso.fine
                letti += len(dati)
                if dati:
                    yield dati
                if ultimo:
                    return
        finally:
            with self._cond:
                self._chiesti.remove(chiave)

    def ferma(self) -> None:
        """Progetto chiuso o cambiato: niente piu' lavoro in sottofondo."""
        with self._cond:
            self._richiesta += 1
            self._coda, self._voluti, self._progetto = [], {}, None
            for proc in self._corso.values():
                if proc is not None:
                    _ferma(proc)
            self._cond.notify_all()

    # ---- gli operai ----------------------------------------------------------
    def _urgente(self) -> str | None:
        """Il pezzo che si sta guardando, finche' non ha niente da mostrare."""
        def muto(p: Pezzo) -> bool:
            flusso = self._flussi.get(p.chiave)
            return p.chiave not in self._errori and not self._pronto(p.chiave) and not (flusso and flusso.si_vede)

        chiesti = [self._voluti[c] for c in self._chiesti if c in self._voluti]
        p = next((p for p in chiesti if p.tipo == "video" and muto(p)), None)
        if p is None:
            p = next((p for p in self._coda if p.tipo == "video"), None)
            if p is None or not muto(p):
                return None
        # chi ci mette tanto (fotografie html) non deve tenere fermi tutti gli altri
        partito = self._partiti.get(p.chiave)
        return None if partito and time.monotonic() - partito > PAZIENZA else p.chiave

    def _prossimo(self) -> Pezzo | None:
        chiesti = [self._voluti[c] for c in self._chiesti if c in self._voluti]
        # finche' il pezzo sotto la testina non ha dato la prima immagine la macchina e' sua:
        # insieme agli altri ci metteva il triplo, ed e' il tempo fra il play e il video
        attesa = self._urgente()
        lista = chiesti if self._occupato() else chiesti + self._coda
        for p in lista:
            if attesa and p.tipo == "video" and p.chiave != attesa:
                continue
            if p.chiave not in self._corso and p.chiave not in self._errori and not self._pronto(p.chiave):
                return p
        return None

    def _lavora(self) -> None:
        fermo = 0.0
        while True:
            with self._cond:
                p = self._prossimo()
                if p is None:
                    if fermo > 30:          # niente da fare da un pezzo: il thread se ne va
                        self._vivi -= 1
                        return
                    prima = time.monotonic()
                    self._cond.wait(1.0)
                    fermo += time.monotonic() - prima
                    continue
                fermo = 0.0
                self._corso[p.chiave] = None
                self._partiti[p.chiave] = time.monotonic()
                progetto = self._progetto
            errore = None
            try:
                self._fai(p, progetto)
            except Superato:
                pass
            except Exception as exc:  # noqa: BLE001 - l'errore va a chi aspetta il pezzo
                errore = str(exc)
            with self._cond:
                self._corso.pop(p.chiave, None)
                self._partiti.pop(p.chiave, None)
                if errore and p.chiave in self._voluti:
                    if len(self._errori) > 200:
                        self._errori.clear()
                    self._errori[p.chiave] = errore
                flusso = self._flussi.pop(p.chiave, None)
                if flusso and not flusso.fine:
                    flusso.rotto = True
                self._cond.notify_all()
            if not errore and self._pronto(p.chiave):
                self._avvisa({"type": "monitor", "chiave": p.chiave})

    def _fai(self, p: Pezzo, progetto: Project) -> None:
        out = self.percorso(p.chiave)
        tmp = out.with_name(f"~{os.getpid()}_{threading.get_ident()}_{out.name}")
        flusso = Flusso()

        def serve_ancora(*_: Any) -> None:
            # le fotografie html non sono un ffmpeg da chiudere: si fermano da sole al fotogramma dopo
            if p.chiave not in self._voluti:
                raise Superato(p.chiave)

        with tempfile.TemporaryDirectory(prefix="vedit_mon_", ignore_cleanup_errors=True) as wd:
            args = comando(progetto, p, Path(wd), "pipe:1", serve_ancora)
            log = Path(wd) / "errori.txt"
            with open(log, "wb") as scritto:
                with self._cond:
                    serve_ancora()
                    urgente = p.tipo == "audio" or self._urgente() == p.chiave
                    proc = subprocess.Popen(args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                            stderr=scritto, creationflags=_SENZA_FINESTRA if urgente else _BASSA)
                    self._corso[p.chiave] = proc
                    self._flussi[p.chiave] = flusso
                with proc.stdout as uscita:
                    while dati := uscita.read1(1 << 18):
                        with self._cond:
                            flusso.dati += dati
                            self._cond.notify_all()
                proc.wait()
            err = log.read_text(encoding="utf-8", errors="replace")
        if proc.returncode != 0 or not flusso.dati:
            serve_ancora()
            raise ffmpeg.FFmpegError(args, proc.returncode, err[-2000:])
        try:
            tmp.write_bytes(flusso.dati)
            os.replace(tmp, out)
        finally:
            tmp.unlink(missing_ok=True)
        with self._cond:
            flusso.fine = True
            self._cond.notify_all()
        # La scansione di tutta la cache non deve ritardare la consegna di ogni pezzo.
        with self._cond:
            adesso = time.monotonic()
            if adesso < self._potatura:
                return
            self._potatura = adesso + 60
        proxy.pota(out.parent, proxy.tetto_mb("VEDIT_CACHE_ANTEPRIMA_MB", 2048))


def _ferma(proc: subprocess.Popen) -> None:
    try:
        proc.kill()
    except OSError:
        pass


def comando(project: Project, p: Pezzo, wd: Path, out: Path | str,
            avanza: Callable[..., None] | None = None) -> list[str]:
    """Il comando ffmpeg di un pezzo: il grafo dell'export, con l'uscita per il browser."""
    w, h, fps = misure(project)
    durata = p.b - p.a
    video = p.tipo == "video"
    prima = 0.0 if video else min(RINCORSA, p.a)
    opts = render.RenderOptions(
        output=str(wd / "p.mp4"), quality="draft", start=p.a - prima, end=p.b,
        width=w, height=h, fps=fps, use_proxy=True, prefer_hw=False, video=video, audio=not video)
    # Limita il lavoro preparatorio alle clip del segmento, lasciando intatti
    # tempi e punti di ingresso per il taglio del compilatore.
    locale = copy.deepcopy(_intervallo(_senza(project, p.vivi), p.a - prima, p.b))
    args, *_ = render.build_command(locale, opts, wd, render._preparativi(locale, opts, video, not video, avanza))
    i = args.index("-filter_complex_script")
    script, testa = Path(args[i + 1]), args[:i]
    etichetta = args[args.index("-map") + 1] if "-map" in args else ""
    grafo = script.read_text(encoding="utf-8")
    if video:
        coda = f"{etichetta}null[mon]"
        uscita = [*CODEC_VIDEO, "-g", str(max(1, round(fps / 4))), "-fps_mode", "cfr", "-r", str(fps)]
    else:
        # un tratto senza suono e' silenzio, non un buco: il <video> si fermerebbe ad aspettarlo
        sorgente = etichetta or "anullsrc=r=48000:cl=stereo,"
        coda = (f"{sorgente}atrim=start={prima:.6f},asetpts=PTS-STARTPTS,"
                f"aresample=48000,apad=whole_dur={durata:.6f},atrim=end={durata:.6f}[mon]")
        uscita = CODEC_AUDIO
    script.write_text(";\n".join(x for x in (grafo.strip().rstrip(";"), coda) if x), encoding="utf-8")
    # Più segmenti procedono insieme. Evita che ogni decoder, filtro e
    # codificatore chieda tutti i core mentre il browser riproduce il video.
    budget = max(1, (os.cpu_count() or 2) // 4)
    filtri = min(12, budget * 2) if "geq=" in grafo else min(5, budget)
    return [testa[0], "-filter_complex_threads", str(filtri), "-threads", str(min(3, budget)),
            *testa[1:], "-filter_complex_script", str(script), "-map", "[mon]", *uscita,
            "-threads", str(min(4, budget)),
            "-t", f"{durata:.6f}", *FRAMMENTI, "-f", "mp4", str(out)]
