"""Il tempo dentro una clip: fermo immagine e rampe di velocita'.

``Store.set_speed`` e' una velocita' costante. Qui ci sono i due gesti che gli
mancavano:

- **fermo immagine**: il fotogramma sotto la testina diventa un'immagine infilata
  nella clip, con lo stesso aspetto (posizione, effetti, fusione), e il seguito si
  sposta;
- **rampa**: la velocita' cambia *dentro* la clip. Il grafo conosce solo velocita'
  costanti, quindi la curva diventa una fila di tratti cosi' vicini fra loro (un
  gradino e' al massimo ``GRADINO``) che lo scatto non si vede. I confini cadono sui
  fotogrammi del progetto e ogni tratto consuma esattamente la sua parte di
  sorgente: niente fotogrammi persi o ripetuti alle giunzioni. Restano clip normali.

I punti d'ingresso sono ``Store.freeze_frame`` e ``Store.speed_ramp``.
"""

from __future__ import annotations

import copy
import hashlib
import math
import subprocess
from bisect import bisect_left
from pathlib import Path

from . import ffmpeg
from . import keyframes as kf
from .model import Clip, Transition

GRADINO = 1.14            # rapporto fra due tratti vicini: sotto, l'occhio non lo coglie
MAX_TRATTI = 80
VELOCITA = (0.1, 16.0)

# (frazione della clip, velocita'): 1 = normale
RAMPE: dict[str, tuple[str, tuple[tuple[float, float], ...]]] = {
    "speed_up": ("starts slow, ends fast: into a cut or a drop", ((0, 0.6), (0.35, 0.6), (1, 3.0))),
    "slow_down": ("starts fast, lands slow: on the subject or the reveal",
                  ((0, 3.0), (0.65, 0.6), (1, 0.6))),
    "hero": ("fast, slow motion on the key moment, fast again",
             ((0, 2.5), (0.3, 2.5), (0.45, 0.4), (0.6, 0.4), (0.75, 2.5), (1, 2.5))),
    "burst": ("normal, a fast stretch in the middle, normal again",
              ((0, 1.0), (0.25, 1.0), (0.45, 5.0), (0.55, 5.0), (0.75, 1.0), (1, 1.0))),
}


def _errore(msg: str):
    from .store import EditError

    return EditError(msg)


# --------------------------------------------------------------------------
# fermo immagine
# --------------------------------------------------------------------------


def _fotogramma(path: str, t: float, dest: Path, fps: float) -> Path:
    """Il fotogramma mostrato al secondo ``t`` della sorgente, in PNG."""
    if dest.is_file() and dest.stat().st_size:
        return dest
    tmp = dest.with_name(f"~{dest.name}")
    passo = 1.0 / (fps or 25)
    # vicino alla fine il seek puo' cadere oltre l'ultimo fotogramma: si torna indietro
    for indietro in (0.0, passo, 3 * passo):
        r = subprocess.run(
            [ffmpeg.binary("ffmpeg"), "-hide_banner", "-loglevel", "error", "-nostdin", "-y",
             "-ss", f"{max(0.0, t - indietro):.4f}", "-i", path, "-frames:v", "1", "-f", "image2",
             "-c:v", "png", str(tmp)], capture_output=True, timeout=120)
        if r.returncode == 0 and tmp.is_file() and tmp.stat().st_size:
            tmp.replace(dest)
            return dest
    tmp.unlink(missing_ok=True)
    raise _errore("cannot read that frame: " + r.stderr.decode("utf-8", "replace")[-200:])


def fermo(store, clip_id: str, at: float, duration: float = 1.0) -> Clip:
    """Ferma l'immagine al tempo di timeline ``at`` per ``duration`` secondi."""
    from . import effects as fx
    from . import generativo

    track, clip = store.clip_for_edit(clip_id)
    media = store.media_or_die(clip.media) if clip.type == "media" and clip.media else None
    if media is None or media.kind != "video":
        raise _errore("only a video clip can be frozen: the others are already still")
    duration = float(duration)
    if not 0.04 <= duration <= 600:
        raise _errore("the duration of a freeze frame is 0.04-600 seconds")
    at = float(at)
    if not clip.start - 1e-3 <= at <= clip.end + 1e-3:
        raise _errore(f"{at}s is outside the clip ({clip.start:.3f}-{clip.end:.3f}s)")
    if any(e.type == "matte" and e.enabled for e in clip.effects):
        raise _errore("freeze the frame before removing the background: the cut-out follows the footage")
    k, passo = abs(clip.speed or 1.0), 1.0 / (media.fps or 25)
    locale = min(max(at - clip.start, 0.0), clip.duration)
    # in fondo alla clip si ferma l'ultimo fotogramma visto, non quello dopo
    vista = min(locale, max(0.0, clip.duration - passo / k))
    # all'indietro ogni istante mostra il fotogramma che *finisce* li'
    sorgente = (clip.in_ + (clip.duration - vista) * k - passo) if clip.reverse else clip.in_ + vista * k
    sorgente = max(0.0, sorgente)
    impronta = hashlib.sha256(f"{media.path}|{sorgente:.3f}".encode()).hexdigest()[:10]
    png = _fotogramma(media.path, sorgente, generativo.cartella_progetto(store.path)
                      / f"freeze_{impronta}.png", media.fps)

    fermo_t = copy.deepcopy(clip.transform)
    for campo in ("x", "y", "scale", "rotation", "opacity"):
        setattr(fermo_t, campo, kf.sample(getattr(fermo_t, campo), vista))
    effetti = [copy.deepcopy(e) for e in clip.effects
               if e.type in fx.EFFECTS and fx.EFFECTS[e.type].kind == "video"]
    for e in effetti:
        e.params = {n: kf.sample(v, vista) if kf.is_kf(v) else v for n, v in e.params.items()}

    with store.batch():
        img = store.import_media([str(png)], folder="freeze frames")[0]
        dentro = clip.start + 1e-3 < at < clip.end - 1e-3
        in_testa = at <= clip.start + 1e-3
        coda_prima = clip.transition_out
        if dentro:
            store.split_clip(clip_id, at)
        elif not in_testa:
            at = clip.end
            # la transizione d'uscita appartiene a cio' che ora finisce per ultimo
            clip.transition_out = Transition()
        else:
            at = clip.start
        tracce = [track, *(t for t, _ in store.collegate(clip))]
        # in coda: anche la clip seguente sovrapposta per una transizione va spostata
        da = at if dentro or in_testa else clip.start + 2e-3
        dopo = {id(c): c for t in tracce for c in t.clips
                if c.start >= da - 1e-3 and (c is not clip or in_testa)}
        for c in list(dopo.values()):
            for _, altra in store.collegate(c):
                dopo.setdefault(id(altra), altra)
        for c in dopo.values():
            c.start += duration
        ferma = store.add_clip(img.id, track_id=track.id, start=at, duration=duration,
                               name=f"Freeze {clip.name}"[:60])
        ferma.start = at
        ferma.transform, ferma.effects = fermo_t, effetti
        ferma.fit, ferma.blend, ferma.enabled = clip.fit, clip.blend, clip.enabled
        if not dentro and not in_testa:
            ferma.transition_out = coda_prima
        for t in store.project.tracks:
            t.clips.sort(key=lambda c: c.start)
    return ferma


# --------------------------------------------------------------------------
# rampa
# --------------------------------------------------------------------------


def _curva(punti: list[tuple[float, float]], x: float) -> float:
    """La velocita' alla frazione ``x`` della sorgente: raccordi morbidi, in proporzione."""
    if x <= punti[0][0]:
        return punti[0][1]
    for (a, va), (b, vb) in zip(punti, punti[1:]):
        if x <= b:
            p = (x - a) / (b - a) if b > a else 1.0
            p = p * p * (3 - 2 * p)
            return math.exp(math.log(va) + (math.log(vb) - math.log(va)) * p)
    return punti[-1][1]


def tratti(sorgente: float, punti: list[tuple[float, float]], fps: float) -> list[tuple[float, float]]:
    """``(secondi di sorgente, secondi di timeline)`` di ogni tratto, sui fotogrammi.

    La curva si integra in una tabella tempo d'uscita -> sorgente e i confini si
    leggono li' ai fotogrammi interi: la velocita' di ogni tratto e' quella *media
    vera* della curva, non un arrotondamento che farebbe tremare il movimento.
    """
    n = max(200, min(20000, int(sorgente * 400)))
    ds = sorgente / n
    uscita, vel = [0.0], [_curva(punti, 0.0)]
    for i in range(n):
        uscita.append(uscita[-1] + ds / _curva(punti, (i + 0.5) / n))
        vel.append(_curva(punti, (i + 1) / n))
    totale = max(1, round(uscita[-1] * fps))
    scala = uscita[-1] / (totale / fps)      # l'ultimo confine cade su un fotogramma intero

    def a(f: int) -> tuple[float, float]:    # fotogramma d'uscita -> (sorgente, velocita')
        t = f / fps * scala
        i = min(max(bisect_left(uscita, t), 1), n)
        p = (t - uscita[i - 1]) / (uscita[i] - uscita[i - 1])
        return ds * (i - 1 + min(max(p, 0.0), 1.0)), vel[i]

    gradino = GRADINO
    while True:
        confini, v0 = [0], a(0)[1]
        for f in range(1, totale):
            v = a(f)[1]
            if max(v / v0, v0 / v) >= gradino:
                confini.append(f)
                v0 = v
        confini.append(totale)
        if len(confini) - 1 <= MAX_TRATTI:
            break
        gradino *= 1.1
    pos = [a(f)[0] for f in confini[:-1]] + [sorgente]
    return [(pos[i + 1] - pos[i], (confini[i + 1] - confini[i]) / fps) for i in range(len(pos) - 1)]


def rampa(store, clip_id: str, preset: str | None = None, points: list | None = None,
          keep_audio: bool = False) -> dict:
    """Fa variare la velocita' lungo la clip; il seguito della traccia si riallinea."""
    track, clip = store.clip_for_edit(clip_id)
    media = store.media_or_die(clip.media) if clip.type == "media" and clip.media else None
    if media is None or media.kind != "video":
        raise _errore("a speed ramp needs a video clip")
    if bool(preset) == bool(points):
        raise _errore(f"give preset ({', '.join(RAMPE)}) or points, not both")
    if preset:
        if preset not in RAMPE:
            raise _errore(f"unknown preset {preset!r}; allowed: {', '.join(RAMPE)}")
        punti = [(float(a), float(v)) for a, v in RAMPE[preset][1]]
    else:
        punti = []
        for p in points or []:
            if not isinstance(p, dict) or "t" not in p or "speed" not in p:
                raise _errore("every point is {'t': seconds from the start of the clip, 'speed': 2.0}")
            t, v = float(p["t"]), float(p["speed"])
            if not VELOCITA[0] <= v <= VELOCITA[1]:
                raise _errore(f"speed {v} out of range: {VELOCITA[0]}-{VELOCITA[1]}")
            if not -1e-3 <= t <= clip.duration + 1e-3:
                raise _errore(f"point at {t}s is outside the clip (0-{clip.duration:.3f}s)")
            punti.append((t / clip.duration, v))
        punti.sort()
        if len(punti) < 2:
            raise _errore("a ramp needs at least two points; for one speed use set_speed")

    fps = store.project.settings.fps or 25
    k, prima, inizio = abs(clip.speed or 1.0), clip.duration, clip.start
    pezzi = tratti(clip.source_duration(), punti, fps)
    if len(pezzi) < 2:
        raise _errore("the clip is too short for a ramp")
    dopo_tutto = sum(d for _, d in pezzi)

    with store.batch():
        seguito = {id(c): c for c in track.clips if c is not clip and c.start >= clip.end - 1e-3}
        for c in list(seguito.values()):
            for _, altra in store.collegate(c):
                seguito.setdefault(id(altra), altra)
        # una transizione tiene sovrapposta la clip seguente: resta sovrapposta uguale
        for c in track.clips:
            if c is not clip and clip.start + 1e-3 < c.start < clip.end - 1e-3:
                seguito[id(c)] = c
        fila, resto, t = [clip], clip, inizio
        for sorg, _ in pezzi[:-1]:
            t += sorg / k
            _, resto = store.split_clip(resto.id, t)
            fila.append(resto)
        t = inizio
        for c, (sorg, durata) in zip(fila, pezzi):
            gruppo = [c, *(x for _, x in store.collegate(c))]
            fattore = durata / c.duration
            for x in gruppo:
                x.start, x.duration, x.speed = t, durata, sorg / durata
                kf.trasforma_clip(x, 0.0, fattore)
                if not keep_audio:
                    x.audio.mute = True
            t += durata
        delta = dopo_tutto - prima
        for c in seguito.values():
            c.start = max(0.0, c.start + delta)
        for tr in store.project.tracks:
            tr.clips.sort(key=lambda c: c.start)
    out = {"clips": [c.id for c in fila], "duration_before": round(prima, 3),
           "duration": round(dopo_tutto, 3), "speeds": [round(min(c.speed for c in fila), 2),
                                                        round(max(c.speed for c in fila), 2)]}
    if not keep_audio and media.has_audio:
        out["note"] = "the sound of the clip is muted: speech or ambience on a ramp warbles (keep_audio=True to keep it)"
    return out
