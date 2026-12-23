"""Correzione colore da sala: log camera, ruote, curve, qualificatore, in un LUT solo.

L'effetto ``grade`` non e' una catena di filtri: tutti i suoi passaggi si calcolano
qui in virgola mobile su un cubo di colori e diventano un file .cube, che ffmpeg
applica in un colpo a 8 o 10 bit. Cosi' dieci correzioni costano quanto una e non
c'e' un arrotondamento per passaggio. Il file ha per nome l'impronta dei parametri:
il render resta una funzione pura del progetto.

Ordine dei passaggi (come in un nodo di Resolve): log -> esposizione -> bilanciamento
-> lift/gamma/gain/offset -> contrasto -> saturazione -> curve -> curve per tinta,
poi il qualificatore decide *su quali colori* vale tutto questo.
"""

from __future__ import annotations

import hashlib
import json
import os
from functools import lru_cache
from pathlib import Path
from typing import Any

from .pigro import np

# --------------------------------------------------------------------------
# log delle camere: dal codice (0..1 su 1023) alla luce lineare, 0.18 = grigio medio
# --------------------------------------------------------------------------


def _slog3(x):
    c = x * 1023.0
    return np.where(c >= 171.2102946929, 10 ** ((c - 420.0) / 261.5) * 0.19 - 0.01,
                    (c - 95.0) * 0.01125 / (171.2102946929 - 95.0))


def _vlog(x):
    return np.where(x < 0.181, (x - 0.125) / 5.6, 10 ** ((x - 0.598206) / 0.241514) - 0.00873)


def _flog2(x):
    return np.where(x >= 0.100686685370811,
                    10 ** ((x - 0.384316) / 0.245281) / 5.555556 - 0.064829 / 5.555556,
                    (x - 0.092864) / 8.799461)


def _nlog(x):
    c = x * 1023.0
    return np.where(c < 452.0, (np.maximum(c, 0) / 650.0) ** 3 - 0.0075, np.exp((c - 619.0) / 150.0))


def _logc3(x):
    # EI 800
    return np.where(x > 0.1496582, (10 ** ((x - 0.385537) / 0.247190) - 0.052272) / 5.555556,
                    (x - 0.092809) / 5.367655)


def _clog3(x):
    giu = -(10 ** ((0.12783901 - x) / 0.36726845) - 1) / 14.98325
    mezzo = (x - 0.12512219) / 1.9754798
    su = (10 ** ((x - 0.12240537) / 0.36726845) - 1) / 14.98325
    # la curva di Canon e' in riflettanza divisa per 0.9
    return np.where(x < 0.097465473, giu, np.where(x <= 0.15277891, mezzo, su)) * 0.9


def _applelog(x):
    r0, rt = -0.05641088, 0.01
    c, beta, gamma, delta = 47.28711236, 0.00964052, 0.08550479, 0.69336945
    pt = c * (rt - r0) ** 2
    return np.where(x >= pt, 2 ** ((x - delta) / gamma) - beta,
                    np.sqrt(np.maximum(x, 0) / c) + r0)


# primarie (rosso, verde, blu) in xy; bianco D65 per tutte
_REC709 = ((0.64, 0.33), (0.30, 0.60), (0.15, 0.06))
_REC2020 = ((0.708, 0.292), (0.170, 0.797), (0.131, 0.046))

# nome -> (etichetta, curva, primarie, la curva parla di codici a 10 bit). Sony,
# Panasonic, Fujifilm e Nikon pubblicano i codici del segnale video (nero a 64):
# ffmpeg pero' ci da' il valore gia' espanso, e va riportato indietro.
LOG: dict[str, tuple] = {
    "slog3": ("Sony S-Log3 / S-Gamut3.Cine", _slog3, ((0.766, 0.275), (0.225, 0.800), (0.089, -0.087)), True),
    "vlog": ("Panasonic V-Log / V-Gamut", _vlog, ((0.730, 0.280), (0.165, 0.840), (0.100, -0.030)), True),
    "flog2": ("Fujifilm F-Log2", _flog2, _REC2020, True),
    "nlog": ("Nikon N-Log", _nlog, _REC2020, True),
    "logc3": ("ARRI LogC3 / AWG3 (EI 800)", _logc3, ((0.6840, 0.3130), (0.2210, 0.8480), (0.0861, -0.1020)), False),
    "clog3": ("Canon Log 3 / Cinema Gamut", _clog3, ((0.740, 0.270), (0.170, 1.140), (0.080, -0.100)), False),
    "applelog": ("Apple Log (iPhone)", _applelog, _REC2020, False),
}
INGRESSI = ("rec709", *LOG)


def _xyz(primarie) -> np.ndarray:
    bianco = np.array([0.3127 / 0.3290, 1.0, (1 - 0.3127 - 0.3290) / 0.3290])
    m = np.array([[x / y, 1.0, (1 - x - y) / y] for x, y in primarie]).T
    return m * np.linalg.solve(m, bianco)


def _spalla(x, da=0.5):
    """Le alte luci oltre il bianco si comprimono invece di tagliarsi di netto."""
    return np.where(x > da, da + (1 - da) * (1 - np.exp(-(np.maximum(x, da) - da) / (1 - da))), x)


def _oetf(x):
    x = np.maximum(x, 0)
    return np.where(x < 0.018, 4.5 * x, 1.099 * x ** 0.45 - 0.099)


def _eotf(v):
    v = np.maximum(v, 0)
    return np.where(v < 0.081, v / 4.5, ((v + 0.099) / 1.099) ** (1 / 0.45))


# --------------------------------------------------------------------------
# curve
# --------------------------------------------------------------------------


def interpola(punti: list, x: np.ndarray) -> np.ndarray:
    """Curva morbida per i punti dati, che non supera mai i punti vicini (Fritsch-Carlson).

    Una spline comune fra due punti vicini fa la gobba, e nei toni la gobba si vede
    come un'inversione. La UI disegna la curva con la stessa formula (util.js).
    """
    p = sorted((float(a), float(b)) for a, b in punti)
    px, py = np.array([a for a, _ in p]), np.array([b for _, b in p])
    if len(p) == 1:
        return np.full_like(x, py[0])
    h = np.diff(px)
    d = np.diff(py) / h
    m = np.empty(len(p))
    m[0], m[-1] = d[0], d[-1]
    for i in range(1, len(p) - 1):
        if d[i - 1] * d[i] <= 0:
            m[i] = 0.0
        else:
            a, b = 2 * h[i] + h[i - 1], h[i] + 2 * h[i - 1]
            m[i] = (a + b) / (a / d[i - 1] + b / d[i])
    k = np.clip(np.searchsorted(px, x, side="right") - 1, 0, len(h) - 1)
    t = np.clip((x - px[k]) / h[k], 0, 1)
    return ((1 + 2 * t) * (1 - t) ** 2 * py[k] + t * (1 - t) ** 2 * h[k] * m[k]
            + t * t * (3 - 2 * t) * py[k + 1] + t * t * (t - 1) * h[k] * m[k + 1])


def _per_tinta(punti: list, tinta: np.ndarray) -> np.ndarray:
    """Curva sulla ruota dei colori: 360 gradi si riattacca a 0."""
    p = sorted((float(a) % 360, float(b)) for a, b in punti)
    giro = [(a - 360, b) for a, b in p] + p + [(a + 360, b) for a, b in p]
    return interpola(giro, tinta)


TONI = ("master", "red", "green", "blue")
TINTE = ("hue_hue", "hue_sat", "hue_lum")
RUOTE = ("lift", "gamma", "gain", "offset")
_QUAL = {"hue": 0.0, "width": 60.0, "sat_min": 0.1, "sat_max": 1.0, "lum_min": 0.0, "lum_max": 1.0,
         "soft": 0.1}


def valida_ruota(nome: str, v: Any) -> dict:
    if not isinstance(v, dict) or set(v) - set("rgby"):
        raise ValueError(f"grade.{nome} must be {{r, g, b, y}} (y = level, all channels), each -1..1")
    out = {k: float(x) for k, x in v.items()}
    if any(not -1 <= x <= 1 for x in out.values()):
        raise ValueError(f"grade.{nome}: values go from -1 to 1")
    return {k: x for k, x in out.items() if x}


def valida_curve(v: Any) -> dict:
    if not isinstance(v, dict) or set(v) - set(TONI + TINTE):
        raise ValueError(f"grade.curves must be an object with {', '.join(TONI + TINTE)}")
    out = {}
    for nome, punti in v.items():
        if not punti:
            continue
        try:
            p = sorted([float(a), float(b)] for a, b in punti)
        except (TypeError, ValueError):
            raise ValueError(f"grade.curves.{nome} is a list of [x, y] points") from None
        if len(p) > 32 or any(b[0] - a[0] < 1e-4 for a, b in zip(p, p[1:])):
            raise ValueError(f"grade.curves.{nome}: up to 32 points, each at a different x")
        alto = 1 if nome in TONI else 360
        basso_y, alto_y = {"hue_hue": (-180, 180)}.get(nome, (0, 1) if nome in TONI else (-1, 1))
        if any(not (0 <= a <= alto and basso_y <= b <= alto_y) for a, b in p):
            raise ValueError(f"grade.curves.{nome}: x from 0 to {alto}, y from {basso_y} to {alto_y}")
        out[nome] = p
    return out


def valida_qualificatore(v: Any) -> dict:
    if not v:
        return {}
    if not isinstance(v, dict) or set(v) - set(_QUAL) - {"invert"}:
        raise ValueError(f"grade.qualifier must be an object with {', '.join(_QUAL)}, invert")
    out: dict = {k: float(v.get(k, d)) for k, d in _QUAL.items()}
    if v.get("invert"):
        out["invert"] = True
    return out


# --------------------------------------------------------------------------
# il calcolo
# --------------------------------------------------------------------------


def _luma(c):
    return c @ np.array([0.2126, 0.7152, 0.0722])


def _tsl(c):
    """Tinta in gradi, saturazione e luce (HSV) di un elenco di colori."""
    alto, basso = c.max(-1), c.min(-1)
    d = alto - basso
    s = np.where(d > 1e-9, d, 1.0)
    r, g, b = c[..., 0], c[..., 1], c[..., 2]
    t = np.where(alto == r, ((g - b) / s) % 6, np.where(alto == g, (b - r) / s + 2, (r - g) / s + 4))
    return np.where(d > 1e-9, t * 60, 0.0), np.where(alto > 1e-9, d / np.maximum(alto, 1e-9), 0.0), alto


def _da_tsl(t, s, v):
    def f(n):
        k = (n + t / 60) % 6
        return v - v * s * np.clip(np.minimum(k, 4 - k), 0, 1)
    return np.stack([f(5), f(3), f(1)], -1)


def applica(c: np.ndarray, p: dict, pieno: bool = False) -> np.ndarray:
    """I colori ``c`` (…x3, 0..1) dopo la correzione. ``pieno``: sorgente full range."""
    g = lambda k, d=0.0: float(p.get(k, d) or 0.0)  # noqa: E731
    ingresso = p.get("input") or "rec709"
    stop = 2.0 ** g("exposure")
    if ingresso in LOG:
        _, curva, primarie, codici = LOG[ingresso]
        x = (64 + 876 * c) / 1023 if codici and not pieno else c
        m = np.linalg.inv(_xyz(_REC709)) @ _xyz(primarie)
        base = _oetf(_spalla(curva(x) @ m.T))
        v = _oetf(_spalla(curva(x) @ m.T * stop)) if stop != 1 else base
    else:
        base = c
        v = c if stop == 1 else _oetf(_spalla(_eotf(c) * stop, 0.8) if stop > 1 else _eotf(c) * stop)
    base, v = np.clip(base, 0, 1), np.clip(v, 0, 1)

    if g("temperature") or g("tint"):
        k = np.array([1 + 0.25 * g("temperature"), 1 - 0.2 * g("tint"), 1 - 0.25 * g("temperature")])
        v = v * (k / _luma(k))
    ruota = {n: np.array([float((p.get(n) or {}).get(k, 0)) + float((p.get(n) or {}).get("y", 0))
                          for k in "rgb"]) for n in RUOTE}
    if ruota["gain"].any():
        v = v * np.maximum(0, 1 + ruota["gain"])
    if ruota["lift"].any():
        v = v + 0.5 * ruota["lift"] * (1 - v)
    if ruota["gamma"].any():
        v = np.clip(v, 0, None) ** (2.0 ** (-1.5 * ruota["gamma"]))
    if ruota["offset"].any():
        v = v + 0.5 * ruota["offset"]
    if g("contrast"):
        perno = float(p.get("pivot", 0.435))
        v = np.clip(v, 0, 1)
        # a S, con la pendenza che cresce attorno al perno: neri e bianchi non si tagliano
        e = 2.0 ** g("contrast")
        v = np.where(v < perno, perno * (v / perno) ** e, 1 - (1 - perno) * ((1 - v) / (1 - perno)) ** e)
    if abs(g("saturation", 1.0) - 1) > 1e-9:
        y = _luma(v)[..., None]
        v = y + (v - y) * g("saturation", 1.0)
    v = np.clip(v, 0, 1)

    curve = p.get("curves") or {}
    if curve.get("master"):
        v = interpola(curve["master"], v)
    for i, nome in enumerate(TONI[1:]):
        if curve.get(nome):
            v = np.concatenate([v[..., :i], interpola(curve[nome], v[..., i:i + 1]), v[..., i + 1:]], -1)
    v = np.clip(v, 0, 1)
    if any(curve.get(n) for n in TINTE):
        t, s, luce = _tsl(v)
        presa = np.clip(s / 0.15, 0, 1)      # i grigi non hanno tinta: restano fermi
        nt, ns, nl = t, s, luce
        if curve.get("hue_hue"):
            nt = t + _per_tinta(curve["hue_hue"], t) * presa
        if curve.get("hue_sat"):
            ns = np.clip(s * (1 + _per_tinta(curve["hue_sat"], t) * presa), 0, 1)
        if curve.get("hue_lum"):
            nl = np.clip(luce * (1 + _per_tinta(curve["hue_lum"], t) * presa), 0, 1)
        v = _da_tsl(nt, ns, nl)

    q = p.get("qualifier") or {}
    peso: Any = float(p.get("mix", 1.0))
    if q:
        peso = peso * qualifica(base, q)[..., None]
    return np.clip(base + (v - base) * peso, 0, 1)


def qualifica(c: np.ndarray, q: dict) -> np.ndarray:
    """Quanto ogni colore e' dentro la selezione (0..1), con i bordi sfumati."""
    q = {**_QUAL, **q}
    t, s, _ = _tsl(c)
    morbido = max(1e-3, q["soft"])

    def fascia(x, a, b, f):
        return np.clip((x - a) / f + 1, 0, 1) * np.clip((b - x) / f + 1, 0, 1)

    m = fascia(s, q["sat_min"], q["sat_max"], morbido) * fascia(_luma(c), q["lum_min"], q["lum_max"], morbido)
    if q["width"] < 360:
        d = np.abs((t - q["hue"] + 180) % 360 - 180)
        m = m * np.clip((q["width"] / 2 - d) / (morbido * 90) + 1, 0, 1) * np.clip(s / 0.05, 0, 1)
    return 1 - m if q.get("invert") else m


def neutro(p: dict) -> bool:
    """Niente da correggere: l'effetto non deve toccare i pixel."""
    if (p.get("input") or "rec709") != "rec709":
        return False
    return not (any(p.get(k) for k in ("exposure", "temperature", "tint", "contrast"))
                or abs(float(p.get("saturation", 1.0)) - 1) > 1e-9
                or any(any((p.get(n) or {}).values()) for n in RUOTE) or p.get("curves"))


_CAMPI = ("input", "exposure", "temperature", "tint", "contrast", "pivot", "saturation", *RUOTE,
          "curves", "qualifier", "mix")


def _scrivi(f: Path, fai) -> str:
    if not f.is_file():
        tmp = f.with_name(f"{f.stem}.{os.getpid()}{f.suffix}")
        fai(tmp)
        os.replace(tmp, f)      # due render insieme non leggono un file a meta'
    return str(f)


@lru_cache(maxsize=1)
def _cifre() -> np.ndarray:
    return np.array([f"{i / 100000:.5f} " for i in range(100001)], dtype="S8")


def cubo(p: dict, pieno: bool = False) -> str:
    """Il file .cube della correzione, dalla cache se c'e' gia'."""
    from .proxy import cache_dir

    usati = {k: p[k] for k in _CAMPI if k in p}
    lato = 65 if (p.get("input") or "rec709") != "rec709" or p.get("qualifier") else 33
    firma = hashlib.sha1(json.dumps([2, lato, pieno, usati], sort_keys=True).encode()).hexdigest()[:20]

    def fai(tmp: Path) -> None:
        asse = np.linspace(0, 1, lato)
        b, g, r = np.meshgrid(asse, asse, asse, indexing="ij")
        out = applica(np.stack([r, g, b], -1).reshape(-1, 3), p, pieno)
        # 275.000 righe: formattarle una per una costa secondi. I numeri possibili a
        # cinque decimali sono centomila, larghi uguali: si pescano da una tabella
        cifre = _cifre()[np.round(out * 100000).astype(np.int32)]
        cifre = np.concatenate([cifre, np.full((len(cifre), 1), b"\n", "S1").astype("S8")], 1)
        righe = cifre.view("S1").reshape(len(cifre), -1)[:, :25]
        tmp.write_bytes(f"LUT_3D_SIZE {lato}\n".encode() + righe.tobytes())

    return _scrivi(cache_dir("grade") / f"{firma}.cube", fai)


def finestra(forma: str, w: int, h: int, sfuma: float) -> str:
    """La finestra come PNG: bianca dove la correzione vale, sfumata verso i bordi."""
    from PIL import Image

    from .proxy import cache_dir

    def fai(tmp: Path) -> None:
        y, x = np.mgrid[0:h, 0:w]
        x, y = np.abs((x + 0.5) / w * 2 - 1), np.abs((y + 0.5) / h * 2 - 1)
        # distanza dal centro: 1 = bordo della forma
        d = np.hypot(x, y) if forma == "ellipse" else np.maximum(x, y)
        a = np.clip((1 - d) / max(sfuma, 1e-3), 0, 1)
        a = a * a * (3 - 2 * a)
        im = np.full((h, w, 4), 255, np.uint8)
        im[..., 3] = np.round(a * 255)
        Image.fromarray(im, "RGBA").save(tmp)

    nome = f"{forma}_{w}x{h}_{int(round(sfuma * 1000))}.png"
    return _scrivi(cache_dir("grade") / nome, fai)
