"""Allineare due riprese dello stesso momento ascoltandole.

Microfono esterno e camera, o due camere: lo stesso suono registrato due volte. Si
confrontano gli *inviluppi* (come sale e scende l'energia, 100 volte al secondo),
che si somigliano anche quando un microfono e' in mano e l'altro in fondo alla
sala; la forma d'onda, che dipende da microfono e distanza, serve solo a rifinire.

``confronta`` dice di quanto e con quanta sicurezza. Sotto soglia non si sposta
niente: un sincrono sbagliato e' peggio di nessuno, perche' sembra fatto.
"""

from __future__ import annotations

import subprocess

from . import ffmpeg
from .analyze import AnalysisError
from .pigro import np

SR = 8000
PASSO = 80                 # campioni per punto d'inviluppo: 100 al secondo
SOMIGLIANZA = 0.30         # correlazione minima perche' sia lo stesso suono
STACCO = 1.25              # quanto il picco supera il secondo candidato
MIN_COMUNE = 2.0           # secondi di suono in comune


def _suono(path: str):
    r = subprocess.run([ffmpeg.binary("ffmpeg"), "-hide_banner", "-nostdin", "-loglevel", "error",
                        "-i", str(path), "-vn", "-ac", "1", "-ar", str(SR), "-f", "s16le", "-"],
                       capture_output=True, timeout=3600)
    x = np.frombuffer(r.stdout or b"", dtype=np.int16).astype(np.float32) / 32768.0
    if x.size < SR * MIN_COMUNE:
        raise AnalysisError(f"no usable sound in {path}")
    return x


def _inviluppo(x):
    n = x.size // PASSO
    e = np.sqrt((x[: n * PASSO].reshape(n, PASSO) ** 2).mean(axis=1))
    e = np.log(e + max(1e-4, float(e.max()) * 1e-3))
    # via il livello medio del momento: conta come si muove, non quanto e' forte
    largo = min(101, n | 1)
    somma = np.cumsum(np.concatenate([[0.0], np.pad(e, largo // 2, mode="edge")]))
    return (e - (somma[largo:] - somma[:-largo]) / largo).astype(np.float32)


def _correla(a, b, minimo: int):
    """Correlazione normalizzata per ogni scarto ``l``: ``b[i + l]`` contro ``a[i]``."""
    na, nb = a.size, b.size
    n = 1 << int(np.ceil(np.log2(na + nb)))

    def incrocia(x, y):
        c = np.fft.irfft(np.conj(np.fft.rfft(x, n)) * np.fft.rfft(y, n), n)
        return np.concatenate([c[-(na - 1):] if na > 1 else c[:0], c[:nb]])

    su = incrocia(a, b)
    ea = incrocia(a * a, np.ones(nb, dtype=np.float32))
    eb = incrocia(np.ones(na, dtype=np.float32), b * b)
    scarti = np.arange(-(na - 1), nb)
    comune = np.minimum(na, nb - scarti) - np.maximum(0, -scarti)
    r = su / np.sqrt(np.maximum(ea, 1e-9) * np.maximum(eb, 1e-9))
    r[comune < minimo] = 0.0
    # poco materiale in comune somiglia per caso: pesa meno
    return scarti, r * np.sqrt(np.minimum(1.0, comune / (8 * 100)))


def _rifinisci(a, b, scarto: float, dove: float, finestra: float, raggio: float) -> tuple[float, float]:
    """Lo scarto preciso attorno a ``scarto``, sulla forma d'onda (GCC-PHAT).

    Ritorna ``(scarto, forza)``: forza bassa = i due microfoni sono troppo diversi.
    """
    i = int(dove * SR)
    n = int(finestra * SR)
    j = i + int(round(scarto * SR))
    i, j = (i, j) if j >= 0 else (i - j, 0)
    n = min(n, a.size - i, b.size - j)
    if n < SR // 2:
        return scarto, 0.0
    x, y = a[i:i + n] * np.hanning(n), b[j:j + n] * np.hanning(n)
    m = 1 << int(np.ceil(np.log2(2 * n)))
    g = np.conj(np.fft.rfft(x, m)) * np.fft.rfft(y, m)
    c = np.fft.irfft(g / np.maximum(np.abs(g), 1e-9), m)
    k = int(raggio * SR)
    v = np.concatenate([c[-k:], c[: k + 1]])
    p = int(np.argmax(v))
    forza = float(v[p] / (np.std(v) + 1e-12))
    return (j - i + p - k) / SR, forza


def confronta(riferimento: str, altro: str) -> dict:
    """``offset``: un suono al secondo ``t`` del riferimento sta a ``t + offset`` nell'altro."""
    a, b = _suono(riferimento), _suono(altro)
    ea, eb = _inviluppo(a), _inviluppo(b)
    scarti, r = _correla(ea, eb, int(MIN_COMUNE * 100))
    p = int(np.argmax(r))
    picco = float(r[p])
    lontano = np.abs(scarti - scarti[p]) > 30
    secondo = float(r[lontano].max()) if lontano.any() else 0.0
    stacco = picco / max(secondo, 1e-3)
    offset = float(scarti[p]) / 100
    # il tratto in comune, nei secondi del riferimento
    da, fino = max(0.0, -offset), min(a.size / SR, b.size / SR - offset)
    lungo = fino - da
    forte = da
    if lungo > 20:                      # si rifinisce dove c'e' piu' suono
        fin = ea[int(da * 100):int(fino * 100)]
        somma = np.cumsum(np.concatenate([[0.0], np.abs(fin)]))
        forte = da + float(np.argmax(somma[2000:] - somma[:-2000])) / 100
    fine, forza = _rifinisci(a, b, offset, forte, min(20.0, lungo), 0.04)
    if forza >= 6:
        offset = fine
    out = {"offset": round(offset, 4), "similarity": round(min(1.0, picco), 3),
           "margin": round(min(99.0, stacco), 2),
           "sure": picco >= SOMIGLIANZA and stacco >= STACCO, "common_seconds": round(lungo, 2)}
    if lungo >= 120:
        # due orologi non vanno mai uguali: su un'ora la voce esce dal labbro
        testa, ft = _rifinisci(a, b, offset, da, 30.0, 0.5)
        coda, fc = _rifinisci(a, b, offset, fino - 31.0, 30.0, 0.5)
        if min(ft, fc) >= 6 and abs(coda - testa) > 0.02:
            out["drift_ms"] = round(1000 * (coda - testa))
    return out


def sincronizza(store, reference: str, clips: list[str], mute: str | None = None,
                apply: bool = True) -> dict:
    """Porta ``clips`` a sincrono con la clip ``reference`` spostandole in timeline.

    ``mute``: "reference" (la camera, quando le altre sono il microfono buono) o
    "others" (camere aggiunte: resta il suono del riferimento).
    """
    from .store import EditError

    if mute not in (None, "reference", "others"):
        raise EditError("mute is 'reference' or 'others'")
    clips = [c for c in dict.fromkeys([clips] if isinstance(clips, str) else clips or []) if c != reference]
    if not clips:
        raise EditError("give the clips to align with the reference")

    def suona(cid: str):
        _, c = store.clip_for_edit(cid)
        m = store.media_or_die(c.media) if c.type == "media" and c.media else None
        if m is None or not m.has_audio:
            raise EditError(f"clip {cid} has no sound to compare")
        if abs(abs(c.speed or 1.0) - 1.0) > 1e-3 or c.reverse:
            raise EditError(f"clip {cid} changes speed: sync first, then change the speed")
        return c, m

    rif, mr = suona(reference)
    coppie = [suona(c) for c in clips]
    esiti = []
    for c, m in coppie:
        esiti.append({"clip": c.id, **(confronta(mr.path, m.path) if m.path != mr.path else
                                       {"offset": 0.0, "similarity": 1.0, "margin": 99.0, "sure": True})})
    if apply:
        with store.batch():
            mosse = 0
            for (c, _), e in zip(coppie, esiti):
                if not e["sure"]:
                    e["moved"] = False
                    e["note"] = ("not sure they recorded the same moment: left where it was. "
                                 "Check with audio_waveform, or align by hand")
                    continue
                prima = c.start
                nuovo = rif.start - rif.in_ - e["offset"] + c.in_
                if nuovo < 0:            # comincia prima della timeline: si entra piu' tardi
                    if -nuovo >= c.duration - 0.05:
                        raise EditError(f"clip {c.id} would end before the start of the timeline: "
                                        "move the reference to the right first")
                    store.set_clip(c.id, start=0.0, in_=c.in_ - nuovo, duration=c.duration + nuovo)
                else:
                    store.move_clip(c.id, start=nuovo)
                mosse += 1
                e["moved"], e["shift"] = True, round(c.start - prima, 3)
            da_zittire = ([rif] if mute == "reference" and mosse else
                          [c for (c, _), e in zip(coppie, esiti) if e.get("moved")]
                          if mute == "others" else [])
            for c in da_zittire:
                for x in (c, *(y for _, y in store.collegate(c))):
                    store.set_audio(x.id, mute=True)
    if any(abs(e.get("drift_ms", 0)) >= 40 for e in esiti):
        return {"clips": esiti, "note": "the two recorders drift apart: split long takes and sync each piece"}
    return {"clips": esiti}
