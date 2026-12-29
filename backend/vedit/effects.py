"""Registro degli effetti: dichiarazione parametri + costruzione filtri ffmpeg.

Ogni effetto e' una funzione pura ``(params, ctx) -> [stringhe filtro]``.
I parametri marcati ``anim=True`` accettano keyframe, perche' il filtro ffmpeg
corrispondente rivaluta l'espressione a ogni frame; gli altri vengono
campionati a t=0.

Aggiungere un effetto = aggiungere una voce a EFFECTS. Il server MCP e la UI
si auto-descrivono da questo registro, non serve toccare altro.
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass, field
from typing import Any, Callable

from . import colore, keyframes as kf


@dataclass
class Ctx:
    """Contesto di compilazione di una catena di effetti."""

    width: int = 1920
    height: int = 1080
    fps: float = 30.0
    sample_rate: int = 48000
    tvar: str = "t"  # espressione del tempo locale alla clip
    duration: float = 0.0
    # rapporto tra risoluzione di render e risoluzione del progetto: in preview
    # vale <1 e i parametri espressi in pixel vanno riscalati di conseguenza
    scale: float = 1.0
    # tempo della clip al primo fotogramma (>0 nei segmenti di anteprima): serve
    # ai filtri che contano i fotogrammi invece di leggere t
    offset: float = 0.0
    profondo: bool = False  # il grafo lavora a 10 bit
    extra: dict = field(default_factory=dict)  # es. file .trf per la stabilizzazione
    _counter: list = field(default_factory=lambda: [0])

    def uid(self, prefix: str) -> str:
        """Etichetta univoca per gli effetti che aprono sotto-grafi."""
        self._counter[0] += 1
        return f"{prefix}{self._counter[0]}"


@dataclass
class Param:
    name: str
    default: Any = 0.0
    kind: str = "number"  # number | bool | string | color | file | enum
    min: float | None = None
    max: float | None = None
    anim: bool = False
    choices: tuple[str, ...] = ()
    desc: str = ""


@dataclass
class EffectDef:
    name: str
    kind: str  # video | audio
    label: str
    params: tuple[Param, ...]
    build: Callable[[dict, Ctx], list[str]]
    desc: str = ""

    def param(self, name: str) -> Param | None:
        return next((p for p in self.params if p.name == name), None)


# --------------------------------------------------------------------------
# helper
# --------------------------------------------------------------------------


def esc_str(s: str) -> str:
    """Escape di un valore stringa dentro un argomento di filtro."""
    return (
        str(s)
        .replace("\\", "\\\\")
        .replace("'", "\\'")
        .replace(":", "\\:")
        .replace(",", "\\,")
        .replace("[", "\\[")
        .replace("]", "\\]")
        .replace(";", "\\;")
    )


def esc_path(p: str) -> str:
    """Path Windows dentro un filtro: slash avanti e due punti protetti."""
    return str(p).replace("\\", "/").replace(":", "\\:")


def quoted(expr: str) -> str:
    """Espressione come argomento di filtro (virgole/duepunti al sicuro)."""
    return "'" + str(expr).replace("'", "") + "'"


def _spec(effect: str) -> EffectDef:
    if effect not in EFFECTS:
        raise KeyError(f"unknown effect: {effect!r}")
    return EFFECTS[effect]


def val(params: dict, name: str, default: Any = 0.0, t: float = 0.0) -> Any:
    """Valore statico (keyframe campionati a ``t``)."""
    v = params.get(name, default)
    if kf.is_kf(v):
        return kf.sample(v, t)
    return v


def num(params: dict, name: str, default: float = 0.0) -> float:
    try:
        return float(val(params, name, default))
    except (TypeError, ValueError):
        return float(default)


def anim(params: dict, name: str, default: float, ctx: Ctx) -> str:
    """Espressione animabile (gia' pronta per essere messa tra apici)."""
    return kf.expr(params.get(name, default), ctx.tvar, default)


def flag(params: dict, name: str, default: bool = False) -> bool:
    v = params.get(name, default)
    return bool(v) if not isinstance(v, str) else v.lower() in ("1", "true", "yes", "on")


def fnum(x: float) -> str:
    s = f"{float(x):.6f}".rstrip("0").rstrip(".")
    return s or "0"


# --------------------------------------------------------------------------
# effetti video
# --------------------------------------------------------------------------


def _f_color(p: dict, c: Ctx) -> list[str]:
    args = [
        f"brightness={quoted(anim(p, 'brightness', 0.0, c))}",
        f"contrast={quoted(anim(p, 'contrast', 1.0, c))}",
        f"saturation={quoted(anim(p, 'saturation', 1.0, c))}",
        f"gamma={quoted(anim(p, 'gamma', 1.0, c))}",
        "eval=frame",
    ]
    return ["eq=" + ":".join(args)]


def _f_colorbalance(p: dict, c: Ctx) -> list[str]:
    """Ombre, mezzitoni e luci per canale: lift, gamma e gain del color grading.

    Non usa il filtro colorbalance di ffmpeg: i suoi mezzitoni sono
    imprevedibili (+0.5 di rosso trasforma un grigio scuro in rosso pieno e
    lascia identico un grigio medio). Qui per ogni canale, con x fra 0 e 1:

        out = (x * gain + lift * (1 - x)) ^ (1 / gamma)

    lift sposta soprattutto le ombre, gain soprattutto le luci, gamma i toni
    di mezzo; a zero l'immagine resta identica.
    """
    if all(abs(num(p, f"{ch}{z}", 0.0)) < 1e-6 for ch in "rgb" for z in "smh"):
        return []
    args = []
    for ch in "rgb":
        lift = num(p, f"{ch}s", 0.0) * 0.3
        gamma = 1.0 + num(p, f"{ch}m", 0.0) * 0.6
        gain = 1.0 + num(p, f"{ch}h", 0.0) * 0.5
        x = "(val/maxval)"      # maxval, non 255: a 10 bit i valori arrivano a 1023
        espr = (f"maxval*pow(clip({x}*{fnum(gain)}+{fnum(lift)}*(1-{x}),0,1),"
                f"{fnum(1.0 / max(gamma, 0.05))})")
        args.append(f"{ch}='clip({espr},0,maxval)'")
    return ["lutrgb=" + ":".join(args)]


def _f_temperature(p: dict, c: Ctx) -> list[str]:
    return [f"colortemperature=temperature={fnum(num(p, 'temperature', 6500))}:mix={fnum(num(p, 'mix', 1.0))}"]


def _f_curves(p: dict, c: Ctx) -> list[str]:
    preset = str(val(p, "preset", "none"))
    if preset and preset != "none":
        return [f"curves=preset={preset}"]
    master = str(val(p, "master", "")).strip()
    return [f"curves=master={quoted(master)}"] if master else []


def _f_lut(p: dict, c: Ctx) -> list[str]:
    path = str(val(p, "file", "")).strip()
    if not path:
        return []
    return [f"lut3d=file='{esc_path(path)}':interp={val(p, 'interp', 'tetrahedral')}"]


def _f_grade(p: dict, c: Ctx) -> list[str]:
    """La correzione di ``colore.py`` come LUT, dentro o fuori una finestra sfumata.

    La finestra segue il soggetto coi keyframe di x e y (track_mask kind="grade"). Si
    fonde con ``maskedmerge`` in RGB, che regge i 10 bit e lascia stare la trasparenza.
    """
    if colore.neutro(p):
        return []
    lut = f"lut3d=file='{esc_path(colore.cubo(p, bool(c.extra.get('pieno'))))}':interp=tetrahedral"
    rgb = "gbrap10le" if c.profondo else "gbrap"
    forma = str(val(p, "window", "none"))
    if forma == "none":
        return [f"format={rgb}", lut]
    w, h, x, y = _box(p, c)
    png = colore.finestra(forma, w, h, max(0.0, min(1.0, num(p, "feather", 0.4))))
    a, b, m, g, q, f, k = (c.uid(n) for n in ("gra", "grb", "grm", "grg", "grq", "grf", "grk"))
    fuori = "negate," if flag(p, "window_invert") else ""
    return [
        f"format={rgb},split=3[{a}][{b}][{m}];"
        f"[{b}]{lut},format={rgb}[{g}];"
        f"movie='{esc_path(png)}'[{f}];"
        # un fondo nero largo quanto l'immagine, con lo stesso tempo, e sopra la forma
        f"[{m}]format=gray,lut=y=0[{q}];"
        f"[{q}][{f}]overlay=x='{x}':y='{y}':format=yuv444,format=gray,{fuori}format={rgb}[{k}];"
        f"[{a}][{g}][{k}]maskedmerge"
    ]


def _f_colormatch(p: dict, c: Ctx) -> list[str]:
    """Guadagno e offset per canale: la correzione lineare del color transfer.

    Si usa ``lutrgb`` con un'espressione invece di ``colorlevels`` perche'
    quest'ultimo accetta punti di uscita solo tra 0 e 1: un guadagno sotto 1 o
    un offset negativo non sarebbero rappresentabili.
    """
    args = []
    for ch in "rgb":
        gain = fnum(num(p, f"{ch}_gain", 1.0))
        off = num(p, f"{ch}_off", 0.0)
        segno = "+" if off >= 0 else "-"
        args.append(f"{ch}='clip(val*{gain}{segno}{fnum(abs(off))}*maxval,0,maxval)'")
    return ["lutrgb=" + ":".join(args)]


def _f_blur(p: dict, c: Ctx) -> list[str]:
    return [f"gblur=sigma={fnum(num(p, 'sigma', 8) * c.scale)}:steps={int(num(p, 'steps', 1))}"]


def _f_sharpen(p: dict, c: Ctx) -> list[str]:
    a = fnum(num(p, "amount", 1.0))
    return [f"unsharp=luma_msize_x=5:luma_msize_y=5:luma_amount={a}:chroma_amount={fnum(num(p, 'chroma', 0.0))}"]


def _f_glow(p: dict, c: Ctx) -> list[str]:
    """Sotto-grafo: split -> ramo sfocato -> blend screen.

    Restituisce un blocco con ``;`` interni: resta valido perche' il primo
    filtro riceve dalla virgola precedente e l'ultimo non ha etichetta di
    uscita, quindi la catena prosegue normalmente.

    In RGB: lo screen sui piani di colore YUV, dove il neutro e' 128, tingeva tutto di magenta.
    """
    rgb = "gbrap10le" if c.profondo else "gbrap"
    sigma = fnum(num(p, "sigma", 12) * c.scale)
    amount = fnum(num(p, "amount", 0.5))
    a, b, bb = c.uid("glwa"), c.uid("glwb"), c.uid("glwc")
    return [
        f"format={rgb},split[{a}][{b}];[{b}]gblur=sigma={sigma}[{bb}];"
        f"[{a}][{bb}]blend=all_mode=screen:all_opacity={amount}"
    ]


def _f_vignette(p: dict, c: Ctx) -> list[str]:
    angle = fnum(num(p, "angle", 0.8))
    return [f"vignette=angle={angle}:mode={val(p, 'mode', 'forward')}"]


def _f_grain(p: dict, c: Ctx) -> list[str]:
    return [f"noise=alls={int(num(p, 'strength', 12))}:allf=t+u"]


def _f_denoise(p: dict, c: Ctx) -> list[str]:
    s = num(p, "strength", 4)
    return [f"hqdn3d={fnum(s)}:{fnum(s * 0.75)}:{fnum(s * 1.5)}:{fnum(s * 1.5)}"]


def _chiave(filtri: str, p: dict, c: Ctx) -> list[str]:
    """Una chiave che toglie dalla trasparenza che c'e' gia', con la maschera ripulita.

    I filtri di ffmpeg riscrivono l'alpha da capo: due chiavi in fila si annullavano, e le bande
    trasparenti di una ripresa adattata al quadro tornavano nere. Qui la maschera nuova si
    moltiplica per quella di prima. Poi le stesse quattro rifiniture di ogni keyer: buchi neri e
    bianchi chiusi, bordo stretto o allargato, bordo sfumato.
    """
    rgb = "gbrap10le" if c.profondo else "gbrap"
    grigio = "gray10le" if c.profondo else "gray"
    a, b, q, m, k, o = (c.uid(n) for n in ("kya", "kyb", "kyq", "kym", "kyk", "kyo"))
    nero = max(0.0, min(99.0, num(p, "clean_black", 0))) / 100
    bianco = max(nero + 0.01, 1 - max(0.0, min(99.0, num(p, "clean_white", 0))) / 100)
    pulisci = []
    if nero > 0 or bianco < 1:
        pulisci.append(f"lut=y=clip((val-{fnum(nero)}*maxval)/{fnum(bianco - nero)}\\,0\\,maxval)")
    bordo = num(p, "shrink", 0) * c.scale
    pulisci += ["erosion" if bordo > 0 else "dilation"] * min(20, round(abs(bordo)))
    morbido = max(0.0, num(p, "soften", 0)) * c.scale
    if morbido > 0:
        pulisci.append(f"gblur=sigma={fnum(morbido)}")
    pulisci.append(f"format={grigio}")
    return [
        f"format={rgb},split=3[{a}][{b}][{q}];"
        f"[{b}]{filtri},extractplanes=a,{','.join(pulisci)}[{m}];"
        f"[{q}]extractplanes=a,format={grigio}[{o}];[{m}][{o}]blend=all_mode=multiply[{k}];"
        f"[{a}][{k}]mergeplanes=0x00010210:format={rgb}"
    ]


def _f_chromakey(p: dict, c: Ctx) -> list[str]:
    color = str(val(p, "color", "green"))
    # il filtro porta il colore in YUV con la matrice BT.601: i pixel devono fare la stessa strada
    out = _chiave(
        "scale=out_color_matrix=bt601:out_range=tv,format=yuva444p,"
        f"chromakey=color={esc_str(color)}:similarity={fnum(num(p, 'similarity', 0.20))}"
        f":blend={fnum(num(p, 'blend', 0.05))}", p, c)
    return out + _senza_riflesso(color, p)


def _f_colorkey(p: dict, c: Ctx) -> list[str]:
    color = str(val(p, "color", "#ff0000"))
    out = _chiave(f"format=rgba,colorkey=color={esc_str(color)}:similarity={fnum(num(p, 'similarity', 0.15))}"
                  f":blend={fnum(num(p, 'blend', 0.05))}", p, c)
    return out + _senza_riflesso(color, p)


def _f_lumakey(p: dict, c: Ctx) -> list[str]:
    return _chiave(f"format=yuva444p,lumakey=threshold={fnum(num(p, 'threshold', 0))}"
                   f":tolerance={fnum(num(p, 'tolerance', 0.1))}:softness={fnum(num(p, 'softness', 0.05))}", p, c)


def _f_channels(p: dict, c: Ctx) -> list[str]:
    solo = str(val(p, "show", "all"))
    if solo in ("red", "green", "blue"):
        k = solo[0]
        return ["colorchannelmixer=" + ":".join(f"{o}{i}={int(i == k)}" for o in "rgb" for i in "rgb")]
    return ["colorchannelmixer=" + ":".join(f"{k[0]}{k[0]}={fnum(num(p, k, 1))}" for k in ("red", "green", "blue"))]


def _f_alpha(p: dict, c: Ctx) -> list[str]:
    """La maschera da guardare: bianco cio' che resta, nero cio' che sparisce."""
    return ["extractplanes=a,format=gray,format=yuva420p"]


def _senza_riflesso(color: str, p: dict) -> list[str]:
    r, g, b = _rgb(color)
    if max(g, b) <= r + 0.1:
        return []       # un fondale rosso o grigio non lascia riflessi verdi o blu da togliere
    out = []
    quanto = max(0.0, min(100.0, num(p, "despill_amount", 100))) / 100
    if flag(p, "despill", True) and quanto > 0:
        # Il riflesso del fondale sui bordi del soggetto. Prima era chromanr,
        # che riduce il rumore di crominanza: costava il doppio del key e il
        # verde restava tutto. despill abbassa il canale del fondale dove
        # supera gli altri due, e i colori senza riflesso non li tocca.
        if _fondale_blu(color):
            out.append(f"despill=type=blue:green=0:blue={fnum(-quanto)}")
        else:
            out.append(f"despill=type=green:green={fnum(-quanto)}")
    return out


def _fondale_blu(color: str) -> bool:
    """Vero se il colore del key e' un blu (bluescreen); altrimenti e' verde."""
    c = color.strip().lower()
    if "blue" in c or "blu" in c:
        return True
    h = c.lstrip("#")[2:] if c.startswith("0x") else c.lstrip("#")
    if len(h) >= 6:
        try:
            r, g, b = int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)
        except ValueError:
            return False
        return b > g and b > r
    return False


def _f_crop(p: dict, c: Ctx) -> list[str]:
    """Ritaglia e riporta al canvas (zona tagliata trasparente)."""
    w = int(num(p, "w", c.width) * c.scale)
    h = int(num(p, "h", c.height) * c.scale)
    x = int(num(p, "x", 0) * c.scale)
    y = int(num(p, "y", 0) * c.scale)
    w = max(2, min(w, c.width))
    h = max(2, min(h, c.height))
    return [
        f"crop={w}:{h}:{x}:{y}",
        "format=yuva420p",
        f"pad={c.width}:{c.height}:{x}:{y}:color=black@0",
    ]


def _f_pixelate(p: dict, c: Ctx) -> list[str]:
    n = max(2, int(num(p, "size", 16) * c.scale))
    return [
        f"scale=iw/{n}:ih/{n}:flags=neighbor",
        f"scale={c.width}:{c.height}:flags=neighbor",
    ]


def parse_ranges(s: Any) -> list[tuple[float, float]]:
    """``"1.2-1.8;4-4.5"`` -> [(1.2, 1.8), (4.0, 4.5)]. Ordinati e senza vuoti."""
    out: list[tuple[float, float]] = []
    for chunk in str(s or "").replace(",", ";").split(";"):
        chunk = chunk.strip()
        if not chunk:
            continue
        a, _, b = chunk.partition("-")
        try:
            t0, t1 = float(a), float(b)
        except ValueError:
            continue
        if t1 > t0:
            out.append((t0, t1))
    return sorted(out)


def enable_expr(p: dict, c: Ctx) -> str:
    """``:enable='...'`` per gli intervalli dichiarati, stringa vuota se sempre."""
    r = parse_ranges(val(p, "ranges", ""))
    if not r:
        return ""
    cond = "+".join(f"between({c.tvar},{fnum(a)},{fnum(b)})" for a, b in r)
    return f":enable='{cond}'"


def _px(expr: str, c: Ctx) -> str:
    """Espressione in pixel di progetto -> pixel di render (preview ridotta)."""
    return expr if abs(c.scale - 1.0) < 1e-6 else f"(({expr})*{fnum(c.scale)})"


def _box(p: dict, c: Ctx) -> tuple[int, int, str, str]:
    """Rettangolo della maschera, sempre dentro il fotogramma.

    Il ritaglio non puo' eccedere il canvas (ffmpeg rifiuta un crop piu' grande
    dell'ingresso) e nemmeno uscirne muovendosi: x/y sono animabili, quindi il
    limite va messo nell'espressione, non nel valore.
    """
    w = max(2, min(int(num(p, "w", 300) * c.scale) // 2 * 2, c.width))
    h = max(2, min(int(num(p, "h", 300) * c.scale) // 2 * 2, c.height))
    x = f"min(max({_px(anim(p, 'x', 0, c), c)},0),{c.width - w})"
    y = f"min(max({_px(anim(p, 'y', 0, c), c)},0),{c.height - h})"
    return w, h, x, y


def _f_mask_blur(p: dict, c: Ctx) -> list[str]:
    """Sfoca solo un rettangolo: volto, targa, schermo, documento.

    x/y sono animabili, quindi la maschera segue il soggetto con i keyframe.
    """
    w, h, x, y = _box(p, c)
    sigma = fnum(max(0.1, num(p, "sigma", 20) * c.scale))
    a, b, m = c.uid("mka"), c.uid("mkb"), c.uid("mkm")
    return [
        f"split[{a}][{b}];"
        f"[{b}]crop=w={w}:h={h}:x='{x}':y='{y}',gblur=sigma={sigma}:steps=2[{m}];"
        f"[{a}][{m}]overlay=x='{x}':y='{y}'{enable_expr(p, c)}"
    ]


def _f_mask_pixelate(p: dict, c: Ctx) -> list[str]:
    """Come mask_blur ma a mosaico: censura riconoscibile come tale."""
    w, h, x, y = _box(p, c)
    n = max(2, int(num(p, "size", 16) * c.scale))
    a, b, m = c.uid("mpa"), c.uid("mpb"), c.uid("mpm")
    return [
        f"split[{a}][{b}];"
        f"[{b}]crop=w={w}:h={h}:x='{x}':y='{y}',"
        f"scale=iw/{n}:ih/{n}:flags=neighbor,scale={w}:{h}:flags=neighbor[{m}];"
        f"[{a}][{m}]overlay=x='{x}':y='{y}'{enable_expr(p, c)}"
    ]


def _f_mask_box(p: dict, c: Ctx) -> list[str]:
    """Rettangolo pieno: la censura piu' netta, o una barra grafica."""
    w, h, x, y = _box(p, c)
    color = esc_str(str(val(p, "color", "black")))
    alpha = fnum(max(0.0, min(1.0, num(p, "opacity", 1.0))))
    return [
        f"drawbox=x='{x}':y='{y}':w={w}:h={h}:color={color}@{alpha}:t=fill"
        + enable_expr(p, c)
    ]


def _f_mask_outline(p: dict, c: Ctx) -> list[str]:
    """Cornice colorata attorno a un oggetto: lo indica senza coprirlo."""
    w, h, x, y = _box(p, c)
    color = esc_str(str(val(p, "color", "yellow")))
    alpha = fnum(max(0.0, min(1.0, num(p, "opacity", 1.0))))
    spessore = max(1, int(num(p, "thickness", 6) * c.scale))
    return [
        f"drawbox=x='{x}':y='{y}':w={w}:h={h}:color={color}@{alpha}:t={spessore}"
        + enable_expr(p, c)
    ]


def _f_mask_spotlight(p: dict, c: Ctx) -> list[str]:
    """Abbassa e spegne tutto tranne il rettangolo: l'occhio va dove resta luce.

    Il rettangolo viene ritagliato dal fotogramma *prima* di scurirlo e
    rimesso sopra, quindi dentro resta identico all'originale.
    """
    w, h, x, y = _box(p, c)
    luce = fnum(-0.6 * max(0.0, min(1.0, num(p, "amount", 0.6))))
    sat = fnum(max(0.0, min(3.0, num(p, "saturation", 0.4))))
    a, b, d, m = c.uid("spa"), c.uid("spb"), c.uid("spd"), c.uid("spm")
    en = enable_expr(p, c)
    return [
        f"split[{a}][{b}];"
        f"[{a}]eq=brightness={luce}:saturation={sat}{en}[{d}];"
        f"[{b}]crop=w={w}:h={h}:x='{x}':y='{y}'[{m}];"
        f"[{d}][{m}]overlay=x='{x}':y='{y}'{en}"
    ]


def tint_matrix(color: str, amount: float) -> list[float]:
    """Matrice 3x3 di colorchannelmixer che porta l'immagine verso ``color``.

    Ogni pixel diventa la sua luminanza moltiplicata per il colore, mescolata
    all'originale secondo ``amount``: le luci restano luci e le ombre ombre,
    cambia solo la tinta. ``amount`` = 0 lascia tutto com'era.
    """
    r, g, b = _rgb(color)
    m = max(0.0, min(1.0, amount))
    luma = (0.299, 0.587, 0.114)
    out = []
    for i, ch in enumerate((r, g, b)):
        for j in range(3):
            out.append(round((1 - m) * (1.0 if i == j else 0.0) + m * ch * luma[j], 4))
    return out


def _rgb(color: str) -> tuple[float, float, float]:
    nomi = {"red": "ff0000", "green": "00ff00", "blue": "0000ff", "yellow": "ffff00",
            "cyan": "00ffff", "magenta": "ff00ff", "white": "ffffff", "black": "000000",
            "orange": "ff8000", "purple": "8000ff", "pink": "ff60c0"}
    s = str(color).strip().lower().split("@")[0]
    s = nomi.get(s, s).lstrip("#").removeprefix("0x")
    if len(s) == 3:
        s = "".join(ch * 2 for ch in s)
    try:
        return tuple(int(s[i:i + 2], 16) / 255 for i in (0, 2, 4))  # type: ignore[return-value]
    except ValueError:
        raise ValueError(f"colour not recognised: {color!r} (use a name or #rrggbb)") from None


def _f_tint(p: dict, c: Ctx) -> list[str]:
    """Colora l'immagine verso una tinta tenendo luci e ombre (evidenziare, duotono)."""
    m = tint_matrix(str(val(p, "color", "#ffcc00")), num(p, "amount", 0.6))
    nomi = ("rr", "rg", "rb", "gr", "gg", "gb", "br", "bg", "bb")
    return ["colorchannelmixer=" + ":".join(f"{k}={fnum(v)}" for k, v in zip(nomi, m))]


def _font_dei_sottotitoli(path: str) -> str | None:
    """Dove sta il font nominato in un .ass, se e' uno di vedit o aggiunto dall'utente."""
    if not path.lower().endswith((".ass", ".ssa")):
        return None
    from . import fonts

    try:
        with open(path, encoding="utf-8-sig", errors="replace") as f:
            testa = f.read(8000)
    except OSError:
        return None
    m = re.search(r"^Style:[^,]*,([^,]+),", testa, re.M)
    return fonts.cartella_per(m.group(1)) if m else None


def _f_subtitles(p: dict, c: Ctx) -> list[str]:
    """Imprime un file di sottotitoli (.ass, .srt, .vtt) nell'immagine.

    Con .ass lo stile e il karaoke arrivano dal file; con .srt si puo' forzare
    l'aspetto con ``force_style``. I tempi del file sono relativi alla clip.
    """
    path = str(val(p, "file", "")).strip()
    if not path:
        return []
    args = [f"filename='{esc_path(path)}'"]
    forza = str(val(p, "force_style", "")).strip()
    if forza:
        args.append(f"force_style='{esc_str(forza)}'")
    cartella = _font_dei_sottotitoli(path)
    if cartella:
        args.append(f"fontsdir='{esc_path(cartella)}'")
    if abs(c.scale - 1.0) > 1e-6:
        # in preview il fotogramma e' piu' piccolo: senza questo i sottotitoli
        # verrebbero disegnati alla dimensione del progetto e uscirebbero
        args.append(f"original_size={int(c.width / c.scale)}x{int(c.height / c.scale)}")
    return ["subtitles=" + ":".join(args)]


def _f_mirror(p: dict, c: Ctx) -> list[str]:
    out = []
    if flag(p, "horizontal", True):
        out.append("hflip")
    if flag(p, "vertical", False):
        out.append("vflip")
    return out


def _f_stabilize(p: dict, c: Ctx) -> list[str]:
    """Usa il file .trf se l'analisi e' gia' stata fatta, altrimenti deshake."""
    trf = c.extra.get("trf")
    if trf:
        return [
            f"vidstabtransform=input='{esc_path(trf)}':smoothing={int(num(p, 'smoothing', 15))}"
            f":zoom={fnum(num(p, 'zoom', 0))}:optzoom=1:interpol=bilinear",
            "unsharp=5:5:0.8:3:3:0.4",
        ]
    return ["deshake=rx=32:ry=32:edge=mirror"]


def _f_fps_blend(p: dict, c: Ctx) -> list[str]:
    """Motion blur/interpolazione per slow motion morbido."""
    mode = str(val(p, "mode", "blend"))
    if mode == "interpolate":
        return [f"minterpolate=fps={fnum(c.fps)}:mi_mode=mci:mc_mode=aobmc:vsbmc=1"]
    return [f"tmix=frames={int(num(p, 'frames', 3))}:weights='1 1 1'"]


def _f_exposure(p: dict, c: Ctx) -> list[str]:
    """Esposizione in stop, come in fotografia: +1 raddoppia la luce."""
    return [f"exposure=exposure={fnum(num(p, 'exposure', 0.0))}:black={fnum(num(p, 'black', 0.0))}"]


def _f_vibrance(p: dict, c: Ctx) -> list[str]:
    """Saturazione intelligente: spinge i colori spenti, risparmia quelli gia' carichi e la pelle."""
    return [f"vibrance=intensity={fnum(num(p, 'intensity', 0.3))}"]


def _f_whitebalance(p: dict, c: Ctx) -> list[str]:
    """Bilanciamento del bianco: temperatura (blu-arancio) e tinta (verde-magenta).

    colortemperature simula la luce di quella temperatura: sotto 6500 K
    l'immagine si scalda (arancio), sopra si raffredda (blu). La tinta sposta
    i mezzitoni: positiva verso il magenta, negativa verso il verde.
    """
    out = []
    k = num(p, "temperature", 6500)
    if abs(k - 6500) > 1:
        out.append(f"colortemperature=temperature={fnum(k)}")
    tinta = num(p, "tint", 0.0)
    if abs(tinta) > 1e-6:
        # magenta = piu' rosso e blu, meno verde; verde il contrario
        out.append(f"colorchannelmixer=rr={fnum(1 + tinta * 0.1)}:gg={fnum(1 - tinta * 0.2)}"
                   f":bb={fnum(1 + tinta * 0.1)}")
    return out


def _f_autowhite(p: dict, c: Ctx) -> list[str]:
    """Bilanciamento automatico: in media la scena dev'essere grigia (gray world)."""
    return ["format=gbrpf32le", "grayworld"]


def _f_hue(p: dict, c: Ctx) -> list[str]:
    return [f"hue=h={quoted(anim(p, 'hue', 0.0, c))}"]


_COLORI = {"rossi": "r", "gialli": "y", "verdi": "g", "ciano": "c", "blu": "b",
           "magenta": "m", "tutti": "a"}


def _f_hsl(p: dict, c: Ctx) -> list[str]:
    """Correzione secondaria: tocca una sola famiglia di colori (il cielo, l'erba, la pelle)."""
    colori = _COLORI.get(str(val(p, "colors", "blu")), "b")
    return [
        f"huesaturation=hue={fnum(num(p, 'hue', 0.0))}:saturation={fnum(num(p, 'saturation', 0.0))}"
        f":intensity={fnum(num(p, 'brightness', 0.0))}:colors={colori}"
        f":strength={fnum(num(p, 'softness', 5.0))}"
    ]


def _f_levels(p: dict, c: Ctx) -> list[str]:
    """Livelli: punto del nero e del bianco in ingresso e in uscita."""
    bi, wi = num(p, "black_in", 0.0), num(p, "white_in", 1.0)
    bo, wo = num(p, "black_out", 0.0), num(p, "white_out", 1.0)
    args = []
    for ch in "rgb":
        args += [f"{ch}imin={fnum(bi)}", f"{ch}imax={fnum(wi)}",
                 f"{ch}omin={fnum(bo)}", f"{ch}omax={fnum(wo)}"]
    return ["colorlevels=" + ":".join(args)]


# --------------------------------------------------------------------------
# effetti speciali: distorsioni, glitch, 3D, scontorni
# --------------------------------------------------------------------------


def _hash(x: str) -> str:
    """Pseudo-casuale in 0..1 da un'espressione: frac(sin(x)*43758.5453).

    Non si usa random() di ffmpeg: il render e' una funzione pura del progetto,
    e lo stesso glitch deve cadere sugli stessi fotogrammi a ogni render e
    nell'anteprima.
    """
    v = f"sin({x})*43758.5453"
    return f"(({v})-floor({v}))"


def _geq_rgba(sx: str, sy: str) -> list[str]:
    """Rimappa ogni pixel prendendolo da (sx, sy): la base di ogni distorsione.

    In RGB con alpha, cosi' una clip gia' scontornata resta scontornata; le
    coordinate fuori dall'immagine vengono limitate al bordo da geq stesso.
    """
    return [
        "format=gbrap",
        f"geq=r='r({sx},{sy})':g='g({sx},{sy})':b='b({sx},{sy})':a='alpha({sx},{sy})'",
    ]


# Spostamento massimo che displace sa rappresentare: la mappa e' un byte con
# 128 al centro. Oltre si torna a geq, che e' lento ma non ha limiti.
DISPLACE_MAX = 127


def _ha_filtri(*nomi: str) -> bool:
    try:
        from . import ffmpeg
        f = ffmpeg.filters()
    except Exception:  # noqa: BLE001 — senza ffmpeg la catena resta comunque scrivibile
        return False
    return all(n in f for n in nomi)


def _ha_displace() -> bool:
    return _ha_filtri("displace", "scale2ref")


def _ha_remap() -> bool:
    return _ha_filtri("remap", "scale2ref")


def _misura_rif() -> str:
    try:
        from . import ffmpeg
        return ffmpeg.misura_scale2ref()
    except Exception:  # noqa: BLE001 — senza ffmpeg la catena resta comunque scrivibile
        return "w=rw:h=rh"


def _piccola(k: int):
    """Coordinate dell'immagine intera viste da una mappa ``k`` volte piu' piccola."""
    return (f"crop=w=iw/{k}:h=ih/{k}:x=0:y=0", f"((X+0.5)*{k}-0.5)", f"((Y+0.5)*{k}-0.5)",
            f"(W*{k})", f"(H*{k})")


def _remap(c: Ctx, sx, sy, k: int = 4) -> list[str]:
    """Rimappatura senza limite di spostamento: vortici e lenti forti.

    Come ``_displace`` l'espressione gira su una mappa piccola, ma la mappa
    porta le coordinate *assolute* della sorgente a 16 bit, quindi nessun tetto
    di 127 px: e' ``remap`` di ffmpeg. Non conosce ``enable``, per questo il
    glitch (acceso solo a raffiche) resta su displace.
    """
    crop, X, Y, W, H = _piccola(k)
    rif = _misura_rif()
    a, b, d = c.uid("rma"), c.uid("rmb"), c.uid("rmc")
    mx, my, bx, by, r1, r2 = (c.uid(x) for x in ("rmx", "rmy", "rmbx", "rmby", "rmr", "rms"))
    return ["".join([
        f"format=gbrap,split=3[{a}][{b}][{d}];",
        f"[{b}]{crop},format=gray16,geq=lum='clip({sx(X, Y, W, H)},0,{W}-1)'[{mx}];",
        f"[{d}]{crop},format=gray16,geq=lum='clip({sy(X, Y, W, H)},0,{H}-1)'[{my}];",
        f"[{mx}][{a}]scale2ref={rif}:flags=bilinear[{bx}][{r1}];",
        f"[{my}][{r1}]scale2ref={rif}:flags=bilinear[{by}][{r2}];",
        f"[{r2}][{bx}][{by}]remap",
    ])]


def _displace(c: Ctx, dx, dy, k: int = 4, righe: bool = False, en: str = "") -> list[str]:
    """Rimappa i pixel come ``_geq_rgba``, ma una ventina di volte piu' in fretta.

    geq valuta l'espressione per ogni pixel e per ogni piano: su un 1080p sono
    otto milioni di valutazioni a fotogramma, e un warp andava a 3 fotogrammi
    al secondo. Qui l'espressione si calcola su una mappa piccola (``k`` volte
    piu' piccola per lato, o una colonna sola con ``righe=True`` quando lo
    spostamento dipende solo dalla riga, come onda e glitch), la mappa si
    ingrandisce bilineare alla misura vera e ``displace`` sposta i pixel.

    ``dx``/``dy`` sono funzioni ``(X, Y, W, H) -> espressione`` dello
    spostamento in pixel dell'immagine intera; ``None`` = nessuno spostamento.
    La mappa e' arrotondata: rispetto a geq resta al piu' mezzo pixel, che
    l'interpolazione di geq leviga e qui no.
    """
    if righe:
        crop = "crop=w=8:h=ih:x=0:y=0"
        X, Y, W, H = "X", "Y", "W", "H"   # in modalita' righe X e W non vanno usati
    else:
        crop, X, Y, W, H = _piccola(k)

    rif = _misura_rif()
    a, b, d = c.uid("dsa"), c.uid("dsb"), c.uid("dsc")
    parti = [f"format=gbrap,split=3[{a}][{b}][{d}];"]
    mappe = []
    for nome, f, src in (("x", dx, b), ("y", dy, d)):
        m = c.uid(f"ds{nome}")
        v = f"128+clip({f(X, Y, W, H)},-{DISPLACE_MAX},{DISPLACE_MAX})+0.5" if f else "128"
        parti.append(f"[{src}]{crop},geq=r='{v}':g='{v}':b='{v}':a='{v}'[{m}];")
        mappe.append(m)
    mx, my, r1, r2 = (c.uid(x) for x in ("dsmx", "dsmy", "dsr", "dss"))
    parti.append(f"[{mappe[0]}][{a}]scale2ref={rif}:flags=bilinear[{mx}][{r1}];")
    parti.append(f"[{mappe[1]}][{r1}]scale2ref={rif}:flags=bilinear[{my}][{r2}];")
    parti.append(f"[{r2}][{mx}][{my}]displace=edge=smear{en}")
    return ["".join(parti)]


def _f_rgb_split(p: dict, c: Ctx) -> list[str]:
    """Aberrazione cromatica: rosso e blu scivolano in direzioni opposte."""
    a = int(round(num(p, "amount", 6) * c.scale))
    if a == 0:
        return []
    ang = math.radians(num(p, "angle", 0.0))
    dx, dy = int(round(a * math.cos(ang))), int(round(a * math.sin(ang)))
    dx, dy = max(-255, min(255, dx)), max(-255, min(255, dy))
    return [f"rgbashift=rh={-dx}:rv={-dy}:bh={dx}:bv={dy}:edge=smear"]


def _f_glitch(p: dict, c: Ctx) -> list[str]:
    """Disturbo digitale a raffiche: fasce che scivolano e canali che si separano.

    Il tempo e' diviso in passi (``rate`` al secondo); per ogni passo un hash
    decide se c'e' una raffica (probabilita' ``intensity``) e, dentro la
    raffica, quali fasce orizzontali spostare e di quanto. Fuori dalle raffiche
    l'immagine passa intatta: ``enable`` spegne i filtri e geq non costa nulla.
    """
    inten = max(0.0, min(1.0, num(p, "intensity", 0.3)))
    if inten <= 0:
        return []
    amount = num(p, "amount", 40) * c.scale
    rate = max(1.0, num(p, "rate", 12))
    band = max(2.0, num(p, "band", 24) * c.scale)
    seed = num(p, "seed", 1)

    def raffica(tv: str) -> str:
        return f"lt({_hash(f'floor({tv}*{fnum(rate)})*91.345+{fnum(seed)}*7.13')},{fnum(inten)})"

    fascia = f"floor(Y/{fnum(band)})"
    passo = f"floor(T*{fnum(rate)})"
    h1 = _hash(f"{fascia}*12.9898+{passo}*78.233+{fnum(seed)}")
    h2 = _hash(f"{fascia}*4.1414+{passo}*3.7719+{fnum(seed)}")
    dx = f"gt({h1},0.72)*({h2}*2-1)*{fnum(amount)}"
    en = f":enable='{raffica('t')}'"
    split = max(1, int(round(amount * 0.25)))
    if amount <= DISPLACE_MAX and _ha_displace():
        # lo spostamento dipende solo dalla fascia, cioe' dalla riga
        sposta = _displace(c, lambda X, Y, W, H: dx, None, righe=True, en=en)
    else:
        sposta = ["format=gbrap",
                  f"geq=r='r(X+{dx},Y)':g='g(X+{dx},Y)':b='b(X+{dx},Y)':a='alpha(X+{dx},Y)'{en}"]
    return [*sposta, f"rgbashift=rh={-min(255, split)}:bh={min(255, split)}{en}"]


def _f_warp(p: dict, c: Ctx) -> list[str]:
    """Distorsioni geometriche: onda, increspatura, vortice, rigonfiamento.

    Ogni modo e' una rimappatura (da dove prendere il pixel in X, Y): l'onda,
    che dipende solo dalla riga e sposta poco, va con ``_displace``; il resto
    con ``_remap``; geq solo se ffmpeg non ha quei filtri. ``amount`` e' animabile: con i keyframe l'onda arriva e se ne va
    invece di restare accesa per tutta la clip.
    """
    mode = str(val(p, "mode", "wave"))
    amt = f"({kf.expr(p.get('amount', 20), 'T', 20)})"
    k = fnum(c.scale)
    lam = fnum(max(2.0, num(p, "wavelength", 120) * c.scale))
    spd = fnum(num(p, "speed", 1.0))
    fcx, fcy = num(p, "cx", 0.5), num(p, "cy", 0.5)
    radius = max(0.01, num(p, "radius", 0.5))

    def geom(W, H):
        cx, cy = f"({W}*{fnum(fcx)})", f"({H}*{fnum(fcy)})"
        return cx, cy, f"(hypot({W},{H})*{fnum(radius)})"

    if mode == "wave":
        def sx(X, Y, W, H):
            return f"{X}+{amt}*{k}*sin(2*PI*({Y}/{lam}+T*{spd}))"

        def sy(X, Y, W, H):
            return Y
    elif mode == "ripple":
        def _d(X, Y, W, H):
            cx, cy, _ = geom(W, H)
            r = f"hypot({X}-{cx},{Y}-{cy})"
            return cx, cy, f"{amt}*{k}*sin(2*PI*({r}/{lam}-T*{spd}))/max({r},1)"

        def sx(X, Y, W, H):
            cx, _, d = _d(X, Y, W, H)
            return f"{X}+({X}-{cx})*{d}"

        def sy(X, Y, W, H):
            _, cy, d = _d(X, Y, W, H)
            return f"{Y}+({Y}-{cy})*{d}"
    elif mode == "swirl":
        # angolo in gradi al centro, che si spegne al bordo del raggio
        def _a(X, Y, W, H):
            cx, cy, rad = geom(W, H)
            r = f"hypot({X}-{cx},{Y}-{cy})"
            return cx, cy, f"({amt}*PI/180*pow(max(0,1-{r}/{rad}),2))"

        def sx(X, Y, W, H):
            cx, cy, a = _a(X, Y, W, H)
            return f"{cx}+({X}-{cx})*cos({a})-({Y}-{cy})*sin({a})"

        def sy(X, Y, W, H):
            cx, cy, a = _a(X, Y, W, H)
            return f"{cy}+({X}-{cx})*sin({a})+({Y}-{cy})*cos({a})"
    else:
        # bulge: amount positivo gonfia il centro, negativo lo risucchia
        def _f(X, Y, W, H):
            cx, cy, rad = geom(W, H)
            r = f"hypot({X}-{cx},{Y}-{cy})"
            return cx, cy, f"if(lt({r},{rad}),pow({r}/{rad},{amt}/100),1)"

        def sx(X, Y, W, H):
            cx, _, f = _f(X, Y, W, H)
            return f"{cx}+({X}-{cx})*{f}"

        def sy(X, Y, W, H):
            _, cy, f = _f(X, Y, W, H)
            return f"{cy}+({Y}-{cy})*{f}"

    if kf.is_kf(p.get("amount")):
        # Un warp a keyframe di solito arriva e si smorza a zero in qualche
        # decimo di secondo, e la clip continua ferma. Con amount nullo la
        # mappa e' l'identita': ``if`` di ffmpeg valuta solo il ramo scelto,
        # quindi il resto della clip non paga l'espressione pixel per pixel.
        sx0, sy0 = sx, sy

        def sx(X, Y, W, H):
            return f"if(eq({amt},0),{X},{sx0(X, Y, W, H)})"

        def sy(X, Y, W, H):
            return f"if(eq({amt},0),{Y},{sy0(X, Y, W, H)})"

    if mode == "wave" and _spostamento_warp(mode, p, c) <= DISPLACE_MAX and _ha_displace():
        return _displace(c, lambda X, Y, W, H: f"({sx(X, Y, W, H)})-{X}", None, righe=True)
    if _ha_remap():
        # Vortice e rigonfiamento sono campi lisci: una mappa 8 volte piu'
        # piccola (a 1080p) da' lo stesso errore di una 4 volte e costa la
        # meta'. L'increspatura ha onde fitte e resta a 4. Il fattore segue la
        # risoluzione, cosi' la mappa ha lo stesso dettaglio a ogni misura.
        base = 4 if mode in ("ripple", "wave") else 8
        return _remap(c, sx, sy, k=max(4, round(base * c.width / 1920)))
    return _geq_rgba(sx("X", "Y", "W", "H"), sy("X", "Y", "W", "H"))


def _spostamento_warp(mode: str, p: dict, c: Ctx) -> float:
    """Spostamento massimo in pixel di onda e increspatura: ``amount`` scalato."""
    lo, hi = kf.bounds(p.get("amount", 20), 20)
    return max(abs(lo), abs(hi)) * c.scale


def _f_lens(p: dict, c: Ctx) -> list[str]:
    """Distorsione dell'obiettivo: barile (k1 > 0, fisheye) o cuscino (k1 < 0)."""
    k1, k2 = num(p, "k1", 0.3), num(p, "k2", 0.0)
    if abs(k1) < 1e-6 and abs(k2) < 1e-6:
        return []
    # lenscorrection corregge: per *ottenere* il barile il segno va invertito
    return ["format=yuva420p",
            f"lenscorrection=k1={fnum(-k1)}:k2={fnum(-k2)}:i=bilinear:fc=black@0"]


def _f_shake(p: dict, c: Ctx) -> list[str]:
    """Camera a mano o colpo: l'inquadratura trema senza mai mostrare i bordi.

    Si ritaglia un margine pari all'ampiezza massima e si sposta il ritaglio
    con una somma di sinusoidi a frequenze non multiple (rumore liscio e
    ripetibile); poi si riporta alla dimensione del canvas.
    """
    a_max = max(1, int(num(p, "amount", 12) * c.scale))
    if 2 * a_max >= min(c.width, c.height) // 2:
        a_max = min(c.width, c.height) // 4
    amt = kf.expr(p.get("amount", 12), c.tvar, 12)
    a = f"(min({amt},{a_max / max(c.scale, 1e-6):.6f})*{fnum(c.scale)})"
    f = fnum(max(0.1, num(p, "frequency", 6)))
    tv = c.tvar

    def rumore(fase: float) -> str:
        return (f"(0.6*sin(2*PI*{f}*{tv}+{fase})+0.3*sin(2*PI*{f}*2.31*{tv}+{fase * 1.7 + 1.3})"
                f"+0.1*sin(2*PI*{f}*5.13*{tv}+{fase * 2.9 + 2.1}))")

    w, h = c.width - 2 * a_max, c.height - 2 * a_max
    w -= w % 2
    h -= h % 2
    return [
        f"crop=w={w}:h={h}:x='{a_max}+{a}*{rumore(0.0)}':y='{a_max}+{a}*{rumore(4.7)}'",
        f"scale={c.width}:{c.height}:flags=bicubic",
    ]


def _f_tilt3d(p: dict, c: Ctx) -> list[str]:
    """La clip come una carta nello spazio: rotazione attorno agli assi X e Y.

    I quattro angoli vengono proiettati con una prospettiva vera (distanza
    focale ``depth`` volte la larghezza) e passati a ``perspective``; fuori
    dalla carta resta trasparente, quindi sotto si vede la traccia inferiore.
    yaw e pitch sono animabili: un giro su se stessa e' un keyframe da 0 a 360.
    """
    # perspective non conosce t: il tempo si ricava dal numero di fotogramma
    tv = f"(in/{fnum(c.fps)}+{fnum(c.offset)})"
    yaw = f"(({kf.expr(p.get('yaw', 25), tv, 25)})*PI/180)"
    pitch = f"(({kf.expr(p.get('pitch', 0), tv, 0)})*PI/180)"
    W, H = c.width + 4, c.height + 4
    foc = fnum(max(0.3, num(p, "depth", 2.0)) * W)
    angoli = []
    for (u, v) in ((-W / 2, -H / 2), (W / 2, -H / 2), (-W / 2, H / 2), (W / 2, H / 2)):
        x1 = f"({fnum(u)}*cos({yaw}))"
        z1 = f"({fnum(u)}*sin({yaw}))"
        y2 = f"({fnum(v)}*cos({pitch})-{z1}*sin({pitch}))"
        z2 = f"({fnum(v)}*sin({pitch})+{z1}*cos({pitch}))"
        s = f"({foc}/max({foc}+{z2},1))"
        angoli.append((f"{fnum(W / 2)}+{x1}*{s}", f"{fnum(H / 2)}+{y2}*{s}"))
    args = ":".join(f"x{i}='{x}':y{i}='{y}'" for i, (x, y) in enumerate(angoli))
    # il bordo trasparente evita che perspective stiri i pixel del contorno
    return [
        "format=yuva420p",
        f"pad={W}:{H}:2:2:color=black@0",
        f"perspective={args}:sense=destination:eval=frame:interpolation=linear",
        f"crop={c.width}:{c.height}:2:2",
    ]


def _f_sky_key(p: dict, c: Ctx) -> list[str]:
    """Rende trasparente il cielo: sotto, su un'altra traccia, va il cielo nuovo.

    Chiave di colore limitata alla parte alta del fotogramma: sotto
    ``horizon`` (frazione dell'altezza) niente diventa trasparente, cosi'
    un'auto blu o un lago non spariscono insieme al cielo. ``feather`` sfuma
    il confine per non vedere la linea.
    """
    color = esc_str(str(val(p, "color", "#7fb0e0")))
    oriz = max(0.05, min(1.0, num(p, "horizon", 0.6)))
    sfuma = max(1.0, num(p, "feather", 0.08) * c.height)
    a = f"max(alpha(X,Y),255*clip((Y-H*{fnum(oriz)})/{fnum(sfuma)}+1,0,1))"
    return [
        "format=yuva420p",      # l'espressione dell'alpha qui sotto ragiona a 255
        f"colorkey=color={color}:similarity={fnum(num(p, 'similarity', 0.3))}"
        f":blend={fnum(num(p, 'blend', 0.15))}",
        f"geq=lum='lum(X,Y)':cb='cb(X,Y)':cr='cr(X,Y)':a='{a}'",
    ]


def _f_remove_object(p: dict, c: Ctx) -> list[str]:
    """Cancella un oggetto ricostruendo il rettangolo dai pixel attorno.

    Funziona bene su loghi, scritte, cavi, piccoli oggetti su sfondi
    uniformi; su sfondi ricchi si vede una macchia morbida. x/y animabili per
    seguire un oggetto che si muove (track_mask calcola i keyframe).
    """
    w, h, x, y = _box(p, c)
    # delogo vuole il rettangolo strettamente dentro il fotogramma
    w = min(w, c.width - 4)
    h = min(h, c.height - 4)
    x = f"min(max({_px(anim(p, 'x', 0, c), c)},1),{c.width - w - 2})"
    y = f"min(max({_px(anim(p, 'y', 0, c), c)},1),{c.height - h - 2})"
    return [f"delogo=x='{x}':y='{y}':w={w}:h={h}{enable_expr(p, c)}"]


def _f_matte(p: dict, c: Ctx) -> list[str]:
    """Scontorno con l'IA: la maschera la calcola remove_background.

    Il file della maschera e' un video in scala di grigi che il grafo prepara
    allineato fotogramma per fotogramma alla clip (stesso attacco, velocita' e
    inquadratura) e passa qui come etichetta in ``ctx.extra["matte"]``.
    """
    lab = c.extra.get("matte")
    if not lab:
        return []
    m = c.uid("mtm")
    return [f"format=yuva420p[{m}];[{m}][{lab}]alphamerge"]


# --------------------------------------------------------------------------
# effetti audio
# --------------------------------------------------------------------------


def _a_eq3(p: dict, c: Ctx) -> list[str]:
    return [
        f"bass=g={fnum(num(p, 'bass', 0))}:f=110",
        f"equalizer=f=1000:width_type=o:width=2:g={fnum(num(p, 'mid', 0))}",
        f"treble=g={fnum(num(p, 'treble', 0))}:f=8000",
    ]


def _a_compressor(p: dict, c: Ctx) -> list[str]:
    return [
        f"acompressor=threshold={fnum(num(p, 'threshold', -18))}dB:ratio={fnum(num(p, 'ratio', 3))}"
        f":attack={fnum(num(p, 'attack', 20))}:release={fnum(num(p, 'release', 250))}"
        f":makeup={fnum(num(p, 'makeup', 1))}"
    ]


def _a_multiband(p: dict, c: Ctx) -> list[str]:
    """Tre compressori, uno per banda: i bassi che pompano non tirano giu' la voce."""
    f1 = num(p, "low_freq", 200)
    f2 = max(f1 * 1.5, num(p, "high_freq", 3000))
    bande = ("low", "mid", "high")
    ent, usc = [c.uid("mbi") for _ in bande], [c.uid("mbo") for _ in bande]
    rami = ";".join(
        f"[{i}]acompressor=threshold={fnum(num(p, f'{b}_threshold', -24))}dB"
        f":ratio={fnum(num(p, 'ratio', 3))}:attack={fnum(num(p, 'attack', 15))}"
        f":release={fnum(num(p, 'release', 180))},volume={fnum(num(p, f'{b}_gain', 0))}dB[{o}]"
        for b, i, o in zip(bande, ent, usc))
    return [f"acrossover=split={fnum(f1)} {fnum(f2)}:order=4th" + "".join(f"[{i}]" for i in ent)
            + f";{rami};" + "".join(f"[{o}]" for o in usc) + "amix=inputs=3:normalize=0"]


def _a_saturation(p: dict, c: Ctx) -> list[str]:
    """Armoniche da nastro: spinge nel limite morbido e riabbassa di altrettanto."""
    d = num(p, "drive", 6)
    if d <= 0:
        return []
    # il doppio dei campioni: le armoniche oltre la meta' tornerebbero indietro stonate
    return [f"volume={fnum(d)}dB", f"aresample={c.sample_rate * 2}", "asoftclip=type=tanh",
            f"aresample={c.sample_rate}", f"volume={fnum(-d * 0.6)}dB"]


def _a_width(p: dict, c: Ctx) -> list[str]:
    """Centro e lati: 0 = mono, 1 = com'era, 2 = lati al doppio."""
    k = max(0.0, min(2.0, num(p, "width", 1.3)))
    a, b = fnum((1 + k) / 2), fnum((1 - k) / 2)
    return [f"pan=stereo|c0={a}*c0+{b}*c1|c1={b}*c0+{a}*c1"]


def _a_limiter(p: dict, c: Ctx) -> list[str]:
    return [f"alimiter=limit={fnum(num(p, 'limit', 0.95))}:level=false"]


def _a_denoise(p: dict, c: Ctx) -> list[str]:
    return [f"afftdn=nr={fnum(num(p, 'reduction', 12))}:nf={fnum(num(p, 'floor', -40))}:tn=1"]


def _a_highpass(p: dict, c: Ctx) -> list[str]:
    return [f"highpass=f={fnum(num(p, 'freq', 80))}:poles=2"]


def _a_lowpass(p: dict, c: Ctx) -> list[str]:
    return [f"lowpass=f={fnum(num(p, 'freq', 16000))}:poles=2"]


def _a_echo(p: dict, c: Ctx) -> list[str]:
    d = int(num(p, "delay_ms", 300))
    dec = fnum(num(p, "decay", 0.4))
    return [f"aecho=0.8:0.85:{d}:{dec}"]


def _a_reverb(p: dict, c: Ctx) -> list[str]:
    amount = max(0.05, min(0.9, num(p, "amount", 0.3)))
    size = max(0.1, min(1.0, num(p, "size", 0.5)))
    d1 = int(30 + 90 * size)
    return [f"aecho=0.8:0.9:{d1}|{d1 * 2}|{d1 * 3}:{fnum(amount)}|{fnum(amount * 0.6)}|{fnum(amount * 0.35)}"]


def _a_pitch(p: dict, c: Ctx) -> list[str]:
    semitones = num(p, "semitones", 0)
    if abs(semitones) < 1e-6:
        return []
    return [f"rubberband=pitch={fnum(2 ** (semitones / 12.0))}"]


def _a_gate(p: dict, c: Ctx) -> list[str]:
    return [
        f"agate=threshold={fnum(num(p, 'threshold', 0.02))}:ratio={fnum(num(p, 'ratio', 4))}"
        f":attack={fnum(num(p, 'attack', 20))}:release={fnum(num(p, 'release', 250))}"
    ]


def _a_censor(p: dict, c: Ctx) -> list[str]:
    """Copre intervalli di parlato: muto o voce resa incomprensibile.

    Gli intervalli arrivano da ``analyze.censor_spans``, che li ricava dai
    timestamp per parola della trascrizione.
    """
    en = enable_expr(p, c)
    if not en:
        return []
    if str(val(p, "mode", "mute")) == "scramble":
        shift = fnum(num(p, "shift", 400))
        return [f"afreqshift=shift={shift}{en}"]
    return [f"volume=volume=0{en}"]


def _a_deesser(p: dict, c: Ctx) -> list[str]:
    """Smorza le "s" e le "z" sibilanti della voce senza spegnere il resto.

    Non usa il filtro deesser di ffmpeg: su questa versione non rileva mai
    niente e lascia l'audio identico. Si fa come in studio: il suono si divide
    in due bande (acrossover), si comprime solo quella acuta, dove stanno le
    sibilanti, e si rimettono insieme.
    """
    quanto = max(0.0, min(1.0, num(p, "amount", 0.6)))
    soglia = 10 ** ((-12 - 30 * quanto) / 20)
    rapporto = 2 + 10 * quanto
    f = fnum(max(2000.0, min(12000.0, num(p, "frequency", 5500))))
    lo, hi, hc = c.uid("dslo"), c.uid("dshi"), c.uid("dshc")
    return [
        f"acrossover=split={f}[{lo}][{hi}];"
        f"[{hi}]acompressor=threshold={fnum(soglia)}:ratio={fnum(rapporto)}:attack=1:release=60[{hc}];"
        f"[{lo}][{hc}]amix=inputs=2:normalize=0"
    ]


TIPI_BANDA = ("peak", "lowshelf", "highshelf", "highpass", "lowpass", "notch")
MAX_BANDE = 10
BANDE_DEFAULT = [
    {"type": "highpass", "freq": 70, "q": 0.7},
    {"type": "lowshelf", "freq": 200, "gain": 0, "q": 0.7},
    {"type": "peak", "freq": 1000, "gain": 0, "q": 1.0},
    {"type": "peak", "freq": 3500, "gain": 0, "q": 1.0},
    {"type": "highshelf", "freq": 9000, "gain": 0, "q": 0.7},
]


def bande_valide(bands) -> list[dict]:
    """Normalizza le bande dell'equalizzatore parametrico; ValueError se impossibili."""
    if isinstance(bands, str):
        import json

        bands = json.loads(bands or "[]")
    if not isinstance(bands, list):
        raise ValueError("bands must be a list of bands")
    if len(bands) > MAX_BANDE:
        raise ValueError(f"at most {MAX_BANDE} bands")
    out = []
    for b in bands:
        if not isinstance(b, dict):
            raise ValueError("each band is an object {type, freq, gain, q}")
        tipo = str(b.get("type", "peak"))
        if tipo not in TIPI_BANDA:
            raise ValueError(f"band type {tipo!r} not allowed: {list(TIPI_BANDA)}")
        freq = float(b.get("freq", 1000))
        gain = float(b.get("gain", 0))
        q = float(b.get("q", 1.0))
        if not 20 <= freq <= 20000:
            raise ValueError(f"frequency {freq} outside 20-20000 Hz")
        if not -24 <= gain <= 24:
            raise ValueError(f"gain {gain} outside -24..24 dB")
        if not 0.1 <= q <= 18:
            raise ValueError(f"Q {q} outside 0.1-18")
        out.append({"type": tipo, "freq": freq, "gain": gain, "q": q,
                    "on": bool(b.get("on", True))})
    return out


def _a_eqparam(p: dict, c: Ctx) -> list[str]:
    """Equalizzatore parametrico: fino a dieci bande, ognuna col suo filtro."""
    out = []
    for b in bande_valide(p.get("bands", BANDE_DEFAULT)):
        if not b["on"]:
            continue
        f, g, q = fnum(b["freq"]), fnum(b["gain"]), fnum(b["q"])
        if b["type"] == "peak":
            if abs(b["gain"]) > 1e-6:
                out.append(f"equalizer=f={f}:t=q:w={q}:g={g}")
        elif b["type"] in ("lowshelf", "highshelf"):
            if abs(b["gain"]) > 1e-6:
                out.append(f"{b['type']}=f={f}:g={g}:t=q:w={q}")
        elif b["type"] in ("highpass", "lowpass"):
            out.append(f"{b['type']}=f={f}:t=q:w={q}")
        else:  # notch
            out.append(f"bandreject=f={f}:t=q:w={q}")
    uscita = num(p, "output", 0.0)
    if abs(uscita) > 1e-6:
        out.append(f"volume={fnum(uscita)}dB")
    return out


def _a_vst(p: dict, c: Ctx) -> list[str]:
    """Il plugin non e' un filtro ffmpeg: il suono arriva gia' lavorato (plugins.py)."""
    return []


def _a_dynnorm(p: dict, c: Ctx) -> list[str]:
    return [f"dynaudnorm=f={int(num(p, 'frame_ms', 200))}:g={int(num(p, 'gauss', 15))}:p={fnum(num(p, 'peak', 0.9))}"]


# --------------------------------------------------------------------------
# registro
# --------------------------------------------------------------------------

# le rifiniture della maschera, uguali per ogni chiave (_chiave)
_BORDO_CHIAVE = (
    Param("clean_black", 0, min=0, max=60, desc="clears what is left of the background, in %"),
    Param("clean_white", 0, min=0, max=60, desc="fills the holes in the subject, in %"),
    Param("shrink", 0, min=-10, max=10, desc="edge in px: positive tightens, negative widens"),
    Param("soften", 0, min=0, max=20, desc="edge blur in px"),
)

_DEFS: tuple[EffectDef, ...] = (
    EffectDef(
        "grade", "video", "Colour grade",
        (
            Param("input", "rec709", kind="enum", choices=colore.INGRESSI,
                  desc="how the footage was shot: a camera log becomes normal colour first"),
            Param("exposure", 0.0, min=-5, max=5, desc="stops"),
            Param("temperature", 0.0, min=-1, max=1, desc="negative cooler, positive warmer"),
            Param("tint", 0.0, min=-1, max=1, desc="negative green, positive magenta"),
            Param("contrast", 0.0, min=-1, max=1),
            Param("pivot", 0.435, min=0.05, max=0.95, desc="tone the contrast turns around"),
            Param("saturation", 1.0, min=0, max=3),
            *(Param(n, {}, kind="wheel", desc=d) for n, d in (
                ("lift", "shadows: {r,g,b,y}, -1..1, y = level; 0.05-0.2 is already a lot"),
                ("gamma", "midtones: {r,g,b,y}"), ("gain", "highlights: {r,g,b,y}"),
                ("offset", "the whole picture: {r,g,b,y}"))),
            Param("curves", {}, kind="curves",
                  desc="{master|red|green|blue: [[x,y]...] 0..1, hue_hue|hue_sat|hue_lum: "
                       "[[degrees, shift]...]}"),
            Param("qualifier", {}, kind="qualifier",
                  desc="only some colours: {hue, width (degrees), sat_min, sat_max, lum_min, "
                       "lum_max, soft, invert}; skin is hue 20 width 40"),
            Param("window", "none", kind="enum", choices=("none", "ellipse", "rectangle"),
                  desc="only an area: x, y, w, h, feather"),
            Param("x", 0, anim=True), Param("y", 0, anim=True),
            Param("w", 600, min=2), Param("h", 600, min=2),
            Param("feather", 0.4, min=0, max=1),
            Param("window_invert", False, kind="bool", desc="grade outside the window"),
            Param("mix", 1.0, min=0, max=1),
        ),
        _f_grade,
        "Full grade in one pass: camera log, wheels, curves, single-colour selection and a soft "
        "window. Stack several for a node-like chain.",
    ),
    EffectDef(
        "color", "video", "Colour correction",
        (
            Param("brightness", 0.0, min=-1, max=1, anim=True, desc="-1..1"),
            Param("contrast", 1.0, min=0, max=4, anim=True),
            Param("saturation", 1.0, min=0, max=3, anim=True, desc="0 = black and white"),
            Param("gamma", 1.0, min=0.1, max=10, anim=True),
        ),
        _f_color, "Brightness, contrast, saturation, gamma. All animatable.",
    ),
    EffectDef(
        "colorbalance", "video", "Colour balance",
        tuple(Param(k, 0.0, min=-1, max=1) for k in ("rs", "gs", "bs", "rm", "gm", "bm", "rh", "gh", "bh")),
        _f_colorbalance, "Shadows (s), midtones (m), highlights (h) per RGB channel: lift, "
                         "gamma, gain.",
    ),
    EffectDef(
        "temperature", "video", "Colour temperature",
        (Param("temperature", 6500, min=1000, max=40000), Param("mix", 1.0, min=0, max=1)),
        _f_temperature, "Kelvin: below 6500 warms (orange), above cools (blue).",
    ),
    EffectDef(
        "curves", "video", "Curves",
        (
            Param("preset", "none", kind="enum",
                  choices=("none", "color_negative", "cross_process", "darker", "increase_contrast",
                           "lighter", "linear_contrast", "medium_contrast", "negative",
                           "strong_contrast", "vintage")),
            Param("master", "", kind="string", desc="points 'x0/y0 x1/y1' when preset=none"),
        ),
        _f_curves,
    ),
    EffectDef(
        "lut", "video", "LUT 3D",
        (Param("file", "", kind="file", desc=".cube file"),
         Param("interp", "tetrahedral", kind="enum", choices=("nearest", "trilinear", "tetrahedral"))),
        _f_lut, "Applies a .cube look-up table.",
    ),
    EffectDef(
        "colormatch", "video", "Colour match",
        tuple(Param(f"{ch}_{k}", 1.0 if k == "gain" else 0.0, min=-1, max=3)
              for ch in ("r", "g", "b") for k in ("gain", "off")),
        _f_colormatch,
        "Gain and offset per channel. Not set by hand: match_color computes them by comparing "
        "the clip with the reference one.",
    ),
    EffectDef(
        "blur", "video", "Blur",
        (Param("sigma", 8, min=0, max=100), Param("steps", 1, min=1, max=6)),
        _f_blur,
    ),
    EffectDef(
        "sharpen", "video", "Sharpen",
        (Param("amount", 1.0, min=-2, max=5), Param("chroma", 0.0, min=-2, max=2)),
        _f_sharpen,
    ),
    EffectDef(
        "glow", "video", "Glow",
        (Param("sigma", 12, min=1, max=60), Param("amount", 0.5, min=0, max=1)),
        _f_glow, "Soft glow on the highlights.",
    ),
    EffectDef(
        "vignette", "video", "Vignette",
        (Param("angle", 0.8, min=0, max=1.57),
         Param("mode", "forward", kind="enum", choices=("forward", "backward"))),
        _f_vignette,
    ),
    EffectDef("grain", "video", "Grain", (Param("strength", 12, min=0, max=100),), _f_grain),
    EffectDef("denoise", "video", "Noise reduction", (Param("strength", 4, min=0, max=20),), _f_denoise),
    EffectDef(
        "chromakey", "video", "Chroma key",
        (
            Param("color", "green", kind="color"),
            Param("similarity", 0.20, min=0.01, max=1),
            Param("blend", 0.05, min=0, max=1),
            *_BORDO_CHIAVE,
            Param("despill", True, kind="bool"),
            Param("despill_amount", 100, min=0, max=100,
                  desc="how much screen spill to remove from the edges, in %"),
        ),
        _f_chromakey, "Removes the green/blue screen, making it transparent.",
    ),
    EffectDef(
        "colorkey", "video", "Colour key (RGB)",
        (
            Param("color", "#ff0000", kind="color"),
            Param("similarity", 0.15, min=0.01, max=1),
            Param("blend", 0.05, min=0, max=1),
            *_BORDO_CHIAVE,
            Param("despill", True, kind="bool"),
            Param("despill_amount", 100, min=0, max=100, desc="green or blue spill to remove from the edges, in %"),
        ),
        _f_colorkey, "Removes any one colour, compared in RGB: red, white, a flat background.",
    ),
    EffectDef(
        "lumakey", "video", "Luma key",
        (
            Param("threshold", 0, min=0, max=1, desc="brightness to remove: 0 black, 1 white"),
            Param("tolerance", 0.1, min=0, max=1),
            Param("softness", 0.05, min=0, max=1),
            *_BORDO_CHIAVE,
        ),
        _f_lumakey, "Removes the dark or the bright part of the picture: smoke, fire, logos on black or white.",
    ),
    EffectDef(
        "channels", "video", "RGB channels",
        (
            Param("red", 1, min=0, max=2), Param("green", 1, min=0, max=2), Param("blue", 1, min=0, max=2),
            Param("show", "all", kind="enum", choices=("all", "red", "green", "blue"), desc="look at one channel alone, in grey"),
        ),
        _f_channels, "How much of the red, green and blue channel, or one alone.",
    ),
    EffectDef(
        "crop", "video", "Crop",
        (Param("w", 1920), Param("h", 1080), Param("x", 0), Param("y", 0)),
        _f_crop, "Crops a rectangle, the rest becomes transparent.",
    ),
    EffectDef("pixelate", "video", "Pixel", (Param("size", 16, min=2, max=200),), _f_pixelate),
    EffectDef(
        "mask_blur", "video", "Blur mask",
        (
            Param("x", 0, anim=True, desc="px, top-left corner"),
            Param("y", 0, anim=True),
            Param("w", 300, min=2), Param("h", 300, min=2),
            Param("sigma", 20, min=1, max=100),
            Param("ranges", "", kind="string", desc="'1.2-1.8;4-4.5' = only at those moments"),
        ),
        _f_mask_blur,
        "Blurs only a rectangle (face, number plate, screen). x/y animatable: with keyframes the "
        "mask follows the subject. Empty ranges = always on.",
    ),
    EffectDef(
        "mask_pixelate", "video", "Mosaic mask",
        (
            Param("x", 0, anim=True), Param("y", 0, anim=True),
            Param("w", 300, min=2), Param("h", 300, min=2),
            Param("size", 16, min=2, max=200),
            Param("ranges", "", kind="string"),
        ),
        _f_mask_pixelate, "Like mask_blur but as a mosaic: obvious censoring.",
    ),
    EffectDef(
        "mask_box", "video", "Solid bar",
        (
            Param("x", 0, anim=True), Param("y", 0, anim=True),
            Param("w", 300, min=2), Param("h", 120, min=2),
            Param("color", "black", kind="color"),
            Param("opacity", 1.0, min=0, max=1),
            Param("ranges", "", kind="string"),
        ),
        _f_mask_box, "Solid rectangle: hard censoring or a graphic bar.",
    ),
    EffectDef(
        "mask_outline", "video", "Object outline",
        (
            Param("x", 0, anim=True), Param("y", 0, anim=True),
            Param("w", 300, min=2), Param("h", 300, min=2),
            Param("color", "yellow", kind="color"),
            Param("thickness", 6, min=1, max=60),
            Param("opacity", 1.0, min=0, max=1),
            Param("ranges", "", kind="string"),
        ),
        _f_mask_outline,
        "Coloured frame pointing at an object. With track_mask it follows the object.",
    ),
    EffectDef(
        "mask_spotlight", "video", "Object spotlight",
        (
            Param("x", 0, anim=True), Param("y", 0, anim=True),
            Param("w", 300, min=2), Param("h", 300, min=2),
            Param("amount", 0.6, min=0, max=1, desc="how much to darken the rest"),
            Param("saturation", 0.4, min=0, max=3, desc="saturation of the rest"),
            Param("ranges", "", kind="string"),
        ),
        _f_mask_spotlight,
        "Darkens and desaturates everything but the rectangle: the object stays in the light.",
    ),
    EffectDef(
        "tint", "video", "Tint",
        (Param("color", "#ffcc00", kind="color"), Param("amount", 0.6, min=0, max=1)),
        _f_tint,
        "Pushes the picture towards a colour keeping highlights and shadows. On a cut-out clip "
        "it colours only the subject (highlight_subject).",
    ),
    EffectDef(
        "subtitles", "video", "Subtitles",
        (Param("file", "", kind="file", desc=".ass (karaoke) or .srt file"),
         Param("force_style", "", kind="string",
               desc="only for .srt, e.g. 'Fontsize=48,Bold=1'")),
        _f_subtitles,
        "Burns the subtitles into the picture. Make them with make_captions: the .ass format "
        "also carries word-by-word highlighting.",
    ),
    EffectDef(
        "mirror", "video", "Mirror",
        (Param("horizontal", True, kind="bool"), Param("vertical", False, kind="bool")),
        _f_mirror,
    ),
    EffectDef(
        "stabilize", "video", "Stabilise",
        (Param("smoothing", 15, min=1, max=100), Param("zoom", 0, min=-10, max=10)),
        _f_stabilize, "Needs a vidstab analysis (done automatically at render time); without it, "
                      "deshake is used.",
    ),
    EffectDef(
        "motionblur", "video", "Motion blur",
        (Param("mode", "blend", kind="enum", choices=("blend", "interpolate")), Param("frames", 3, min=2, max=9)),
        _f_fps_blend, "blend = soft trail; interpolate = interpolated frames (slow).",
    ),
    EffectDef(
        "exposure", "video", "Exposure",
        (Param("exposure", 0.0, min=-3, max=3, desc="stops: +1 = twice the light"),
         Param("black", 0.0, min=-0.1, max=0.1, desc="black level")),
        _f_exposure, "Brightens or darkens like the aperture, without flattening the contrast.",
    ),
    EffectDef(
        "vibrance", "video", "Vibrance",
        (Param("intensity", 0.3, min=-2, max=2),),
        _f_vibrance, "Saturates dull colours and spares the already rich ones and skin.",
    ),
    EffectDef(
        "whitebalance", "video", "White balance",
        (Param("temperature", 6500, min=2000, max=12000,
               desc="K: below 6500 warms (orange), above cools (blue)"),
         Param("tint", 0.0, min=-1, max=1, desc="negative towards green, positive towards magenta")),
        _f_whitebalance, "Temperature and tint: removes the cast of the wrong light.",
    ),
    EffectDef(
        "autowhite", "video", "Auto white balance", (),
        _f_autowhite, "Neutralises the colour cast on its own (gray world).",
    ),
    EffectDef(
        "hue", "video", "Hue",
        (Param("hue", 0.0, min=-180, max=180, anim=True, desc="degrees on the colour wheel"),),
        _f_hue, "Rotates every colour; animatable.",
    ),
    EffectDef(
        "hsl", "video", "Single-colour correction",
        (Param("colors", "blu", kind="enum", choices=tuple(_COLORI)),
         Param("hue", 0.0, min=-180, max=180, desc="shifts the hue of that colour"),
         Param("saturation", 0.0, min=-1, max=1),
         Param("brightness", 0.0, min=-1, max=1),
         Param("softness", 5.0, min=0, max=100,
               desc="selection strength: below 5 the effect only goes halfway")),
        _f_hsl, "Touches one family of colours only: bluer sky, less yellow grass, warmer skin.",
    ),
    EffectDef(
        "levels", "video", "Levels",
        (Param("black_in", 0.0, min=0, max=0.5), Param("white_in", 1.0, min=0.5, max=1),
         Param("black_out", 0.0, min=0, max=0.5), Param("white_out", 1.0, min=0.5, max=1)),
        _f_levels, "Black and white points: rescues a washed-out picture or crushes the blacks.",
    ),
    # ---- effetti speciali ----
    EffectDef(
        "rgb_split", "video", "Chromatic aberration",
        (Param("amount", 6, min=0, max=200, desc="px of separation between red and blue"),
         Param("angle", 0, min=-180, max=180, desc="direction, 0 = horizontal")),
        _f_rgb_split, "Red and blue split to the sides: cheap-lens or glitch look.",
    ),
    EffectDef(
        "glitch", "video", "Glitch",
        (Param("intensity", 0.3, min=0, max=1, desc="how much of the time is glitched"),
         Param("amount", 40, min=0, max=400, desc="px the bands slip by"),
         Param("rate", 12, min=1, max=60, desc="changes per second"),
         Param("band", 24, min=2, max=400, desc="band height in px"),
         Param("seed", 1, min=0, max=1000, desc="another number = other bursts")),
        _f_glitch,
        "Bursts of digital noise: slipping bands and split channels. Repeatable: same seed, same "
        "frames hit.",
    ),
    EffectDef(
        "warp", "video", "Warp",
        (Param("mode", "wave", kind="enum", choices=("wave", "ripple", "swirl", "bulge")),
         Param("amount", 20, min=-720, max=720, anim=True,
               desc="wave/ripple: px; swirl: degrees; bulge: -100..100"),
         Param("wavelength", 120, min=2, max=4000, desc="px between two crests (wave, ripple)"),
         Param("speed", 1.0, min=-20, max=20, desc="cycles per second (wave, ripple)"),
         Param("cx", 0.5, min=0, max=1), Param("cy", 0.5, min=0, max=1),
         Param("radius", 0.5, min=0.01, max=2, desc="fraction of the diagonal (swirl, bulge)")),
        _f_warp,
        "Wave, ripple from the centre, swirl, bulging lens. amount animatable. Computed on a "
        "reduced map (displace/remap), not pixel by pixel.",
    ),
    EffectDef(
        "lens", "video", "Lens",
        (Param("k1", 0.3, min=-1, max=1, desc=">0 barrel (fisheye), <0 pincushion"),
         Param("k2", 0.0, min=-1, max=1)),
        _f_lens, "Lens distortion: fisheye or pincushion; the uncovered corners stay transparent.",
    ),
    EffectDef(
        "shake", "video", "Camera shake",
        (Param("amount", 12, min=0, max=200, anim=True, desc="px of amplitude"),
         Param("frequency", 6, min=0.1, max=40, desc="oscillations per second")),
        _f_shake,
        "Handheld, impact, earthquake. Never any uncovered edges: zooms in just enough. Keyframe "
        "amount for a hit that dies away.",
    ),
    EffectDef(
        "tilt3d", "video", "3D rotation",
        (Param("yaw", 25, min=-360, max=360, anim=True, desc="degrees around the vertical axis"),
         Param("pitch", 0, min=-360, max=360, anim=True, desc="degrees around the horizontal axis"),
         Param("depth", 2.0, min=0.3, max=20, desc="camera distance: small = strong perspective")),
        _f_tilt3d,
        "The clip as a card in space, with true perspective. Animatable: a full turn is yaw from "
        "0 to 360. Outside the card the track below shows.",
    ),
    EffectDef(
        "sky_key", "video", "Sky replacement",
        (Param("color", "#7fb0e0", kind="color", desc="colour of the sky to remove"),
         Param("similarity", 0.3, min=0.01, max=1),
         Param("blend", 0.15, min=0, max=1),
         Param("horizon", 0.6, min=0.05, max=1, desc="below this height (fraction) nothing is "
                                                     "removed"),
         Param("feather", 0.08, min=0, max=0.5, desc="softness of the edge")),
        _f_sky_key,
        "Makes the sky above the horizon transparent; the new sky goes on a track below. Sample "
        "the colour with preview_frame or color_scopes.",
    ),
    EffectDef(
        "remove_object", "video", "Remove object",
        (Param("x", 0, anim=True, desc="px, top-left corner"), Param("y", 0, anim=True),
         Param("w", 120, min=4), Param("h", 80, min=4),
         Param("ranges", "", kind="string", desc="'1.2-1.8;4-4.5' = only at those moments")),
        _f_remove_object,
        "Erases a logo, text, cable or small object by rebuilding it from the edges. Great on "
        "plain backgrounds, on busy ones it leaves a soft smudge.",
    ),
    EffectDef(
        "matte", "video", "AI cut-out",
        (Param("file", "", kind="file", desc="matte video (white = keep)"),
         Param("t0", 0.0, min=0, desc="source second the matte starts at"),
         Param("feather", 2, min=0, max=40, desc="edge softness in px"),
         Param("invert", False, kind="bool", desc="remove the subject instead of the background")),
        _f_matte,
        "Removes the background without a green screen. Not set by hand: remove_background "
        "creates it by segmenting the subject frame by frame.",
    ),
    # ---- audio ----
    EffectDef(
        "eq3", "audio", "Equaliser",
        (Param("bass", 0, min=-20, max=20, desc="dB"), Param("mid", 0, min=-20, max=20),
         Param("treble", 0, min=-20, max=20)),
        _a_eq3,
    ),
    EffectDef(
        "compressor", "audio", "Compressor",
        (Param("threshold", -18, min=-60, max=0, desc="dB"), Param("ratio", 3, min=1, max=20),
         Param("attack", 20, min=0.01, max=2000), Param("release", 250, min=0.01, max=9000),
         Param("makeup", 1, min=1, max=64)),
        _a_compressor,
    ),
    EffectDef(
        "multiband", "audio", "Multiband",
        (Param("low_freq", 200, min=40, max=1000, desc="Hz between lows and mids"),
         Param("high_freq", 3000, min=1000, max=16000, desc="Hz between mids and highs"),
         *(Param(f"{b}_threshold", -24, min=-60, max=0, desc="dB") for b in ("low", "mid", "high")),
         *(Param(f"{b}_gain", 0, min=-18, max=18, desc="dB") for b in ("low", "mid", "high")),
         Param("ratio", 3, min=1, max=20), Param("attack", 15, min=0.1, max=500),
         Param("release", 180, min=5, max=3000)),
        _a_multiband, "Compresses lows, mids and highs separately: mastering, boomy voices.",
    ),
    EffectDef(
        "saturation", "audio", "Tape saturation",
        (Param("drive", 6, min=0, max=24, desc="dB pushed into the soft clip"),),
        _a_saturation, "Warm harmonics: presence and density without more peak level.",
    ),
    EffectDef(
        "width", "audio", "Stereo width",
        (Param("width", 1.3, min=0, max=2, desc="0 mono, 1 unchanged, 2 very wide"),),
        _a_width, "Narrows or widens the stereo image.",
    ),
    EffectDef("limiter", "audio", "Limiter", (Param("limit", 0.95, min=0.1, max=1),), _a_limiter),
    EffectDef(
        "adenoise", "audio", "Noise reduction",
        (Param("reduction", 12, min=0.01, max=97, desc="dB"), Param("floor", -40, min=-80, max=-20)),
        _a_denoise, "Removes background hiss/hum.",
    ),
    EffectDef("highpass", "audio", "High-pass", (Param("freq", 80, min=10, max=2000),), _a_highpass,
              "Cuts the lows: removes rumble and traffic noise."),
    EffectDef("lowpass", "audio", "Low-pass", (Param("freq", 16000, min=500, max=20000),), _a_lowpass),
    EffectDef("echo", "audio", "Echo", (Param("delay_ms", 300, min=10, max=5000), Param("decay", 0.4, min=0, max=1)), _a_echo),
    EffectDef("reverb", "audio", "Reverb", (Param("amount", 0.3, min=0, max=0.9), Param("size", 0.5, min=0.1, max=1)), _a_reverb),
    EffectDef("pitch", "audio", "Pitch", (Param("semitones", 0, min=-24, max=24),), _a_pitch,
              "Changes the pitch without changing the duration."),
    EffectDef(
        "gate", "audio", "Noise gate",
        (Param("threshold", 0.02, min=0, max=1), Param("ratio", 4, min=1, max=20),
         Param("attack", 20), Param("release", 250)),
        _a_gate,
    ),
    EffectDef(
        "censor", "audio", "Speech censor",
        (
            Param("ranges", "", kind="string", desc="'12.4-12.9;30.1-30.4' from the transcript"),
            Param("mode", "mute", kind="enum", choices=("mute", "scramble")),
            Param("shift", 400, min=50, max=2000, desc="Hz, only for scramble"),
        ),
        _a_censor,
        "Covers the given ranges: mute silences them, scramble shifts the frequencies and makes "
        "the voice unintelligible but present. The ranges come from analyze.censor_spans "
        "(per-word timestamps).",
    ),
    EffectDef(
        "deesser", "audio", "De-esser",
        (Param("amount", 0.6, min=0, max=1, desc="how much it tames: 0 nothing, 1 a lot"),
         Param("frequency", 5500, min=2000, max=12000,
               desc="Hz the sibilants start from: 5000-6000 male voice, 6000-8000 female")),
        _a_deesser, "Tames the sibilant 's' of the voice.",
    ),
    EffectDef(
        "eqparam", "audio", "Parametric equaliser",
        (Param("bands", BANDE_DEFAULT, kind="bands",
               desc="list of bands {type: peak|lowshelf|highshelf|highpass|lowpass|notch, freq: "
                    "Hz, gain: dB, q, on}"),
         Param("output", 0.0, min=-24, max=24, desc="output gain in dB")),
        _a_eqparam, "Up to ten bands with free frequency, gain and width.",
    ),
    EffectDef(
        "vst", "audio", "VST plugin",
        (Param("file", "", kind="file", desc=".vst3 plugin (or .component on Mac)"),
         Param("values", {}, kind="dict", desc="plugin parameter values, by name"),
         Param("mix", 1.0, min=0, max=1, desc="0 = original sound, 1 = plugin only")),
        _a_vst, "An external audio plugin (VST3/AU): applied before the other effects.",
    ),
    EffectDef(
        "dynnorm", "audio", "Dynamic normalisation",
        (Param("frame_ms", 200, min=10, max=8000), Param("gauss", 15, min=3, max=31), Param("peak", 0.9, min=0.1, max=1)),
        _a_dynnorm, "Evens out the volume over time (for uneven speech).",
    ),
)

EFFECTS: dict[str, EffectDef] = {d.name: d for d in _DEFS}
# solo per guardare un nodo (nodi.py, "a:"): fuori dal catalogo, nessuno lo puo' applicare
_INTERNI = {"_alpha": EffectDef("_alpha", "video", "Matte", (), _f_alpha)}


def build_chain(effects, ctx: Ctx, kind: str) -> list[str]:
    """Compila la lista di Effect del modello nella catena di filtri."""
    out: list[str] = []
    for e in effects:
        if not getattr(e, "enabled", True):
            continue
        d = EFFECTS.get(e.type) or _INTERNI.get(e.type)
        if d is None or d.kind != kind:
            continue
        filtri = [f for f in d.build(dict(e.params or {}), ctx) if f]
        if kind == "video" and filtri:
            filtri = _solo_dove(filtri, ctx, getattr(e, "mask", None), float(getattr(e, "mix", 1.0)))
        out.extend(filtri)
    return out


FORME_MASCHERA = ("ellipse", "rectangle")
_MASCHERA = {"shape": "ellipse", "x": 0, "y": 0, "w": 300, "h": 300, "feather": 0.3, "invert": False}


def valida_maschera(m: dict) -> dict:
    """La maschera di un effetto, con tutte le voci; x e y possono avere keyframe."""
    if not isinstance(m, dict):
        raise ValueError("mask needs an object: " + ", ".join(_MASCHERA))
    ignote = set(m) - set(_MASCHERA)
    if ignote:
        raise ValueError(f"unknown mask fields: {sorted(ignote)}; allowed: {sorted(_MASCHERA)}")
    out = {**_MASCHERA, **m}
    if out["shape"] not in FORME_MASCHERA:
        raise ValueError(f"mask shape {out['shape']!r} not allowed, choose from {list(FORME_MASCHERA)}")
    for k in ("x", "y"):
        if kf.is_kf(out[k]):
            kf.validate(out[k])
        else:
            out[k] = float(out[k])
    for k in ("w", "h"):
        out[k] = max(2.0, float(out[k]))
    out["feather"] = max(0.0, min(1.0, float(out["feather"])))
    out["invert"] = bool(out["invert"])
    return out


def _solo_dove(filtri: list[str], c: Ctx, maschera: dict | None, mix: float) -> list[str]:
    """L'effetto solo dentro una forma sfumata, o dosato, sopra l'immagine di partenza.

    La maschera vale anche per la trasparenza (``shuffleplanes`` la copia nel piano alpha):
    una chiave colore dentro un riquadro non deve bucare il resto. In RGB, come ``_f_grade``.
    """
    mix = max(0.0, min(1.0, mix))
    if mix <= 0:
        return []
    if not maschera and mix >= 1:
        return filtri
    rgb = "gbrap10le" if c.profondo else "gbrap"
    a, b, m, g, q, f, k = (c.uid(n) for n in ("fma", "fmb", "fmm", "fmg", "fmq", "fmf", "fmk"))
    if maschera:
        w, h, x, y = _box(maschera, c)
        png = colore.finestra(maschera["shape"], w, h, max(0.0, min(1.0, num(maschera, "feather", 0.3))))
        fuori = "negate," if maschera.get("invert") else ""
        forma = (f"movie='{esc_path(png)}'[{f}];[{m}]format=gray,lut=y=0[{q}];"
                 f"[{q}][{f}]overlay=x='{x}':y='{y}':format=yuv444,format=gray,{fuori}")
    else:
        forma = f"[{m}]format=gray,lut=y=maxval,"
    dose = f"lut=y=val*{fnum(mix)}," if mix < 1 else ""
    return [
        f"format={rgb},split=3[{a}][{b}][{m}];"
        f"[{b}]{','.join(filtri)},format={rgb}[{g}];"
        f"{forma}{dose}format={rgb},shuffleplanes=0:1:2:0[{k}];"
        f"[{a}][{g}][{k}]maskedmerge"
    ]


def describe(kind: str | None = None) -> list[dict]:
    """Descrizione JSON del registro (usata da MCP e UI)."""
    out = []
    for d in _DEFS:
        if kind and d.kind != kind:
            continue
        out.append({
            "name": d.name,
            "kind": d.kind,
            "label": d.label,
            "desc": d.desc,
            "params": [
                {
                    "name": p.name, "default": p.default, "type": p.kind,
                    "min": p.min, "max": p.max, "animatable": p.anim,
                    "choices": list(p.choices), "desc": p.desc,
                }
                for p in d.params
            ],
        })
    return out


def validate_effect(type_: str, params: dict) -> dict:
    """Verifica nome effetto e parametri, ritorna i parametri normalizzati."""
    d = _spec(type_)
    known = {p.name for p in d.params}
    unknown = set(params or {}) - known
    if unknown:
        raise ValueError(
            f"unknown parameters for {type_!r}: {sorted(unknown)}; allowed: {sorted(known)}"
        )
    clean = {}
    for p in d.params:
        if p.name not in (params or {}):
            continue
        v = params[p.name]
        if kf.is_kf(v):
            if not p.anim:
                raise ValueError(f"{type_}.{p.name} is not animatable")
            kf.validate(v)
        elif p.kind == "number" and (p.min is not None or p.max is not None):
            fv = float(v)
            if p.min is not None and fv < p.min:
                raise ValueError(f"{type_}.{p.name}={fv} below the minimum {p.min}")
            if p.max is not None and fv > p.max:
                raise ValueError(f"{type_}.{p.name}={fv} above the maximum {p.max}")
            v = fv
        elif p.kind == "bands":
            v = bande_valide(v)
        elif p.kind == "wheel":
            v = colore.valida_ruota(p.name, v)
        elif p.kind == "curves":
            v = colore.valida_curve(v)
        elif p.kind == "qualifier":
            v = colore.valida_qualificatore(v)
        elif p.kind == "dict":
            if not isinstance(v, dict) or not all(
                    isinstance(x, (int, float, str, bool)) for x in v.values()):
                raise ValueError(f"{type_}.{p.name} needs a name -> value object")
        elif p.kind == "enum" and p.choices and str(v) not in p.choices:
            raise ValueError(f"{type_}.{p.name}={v!r} not allowed, choose from {list(p.choices)}")
        clean[p.name] = v
    return clean
