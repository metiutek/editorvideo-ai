"""Cio' che l'utente indica col dito sull'inquadratura: punti, riquadri, elementi.

Un'indicazione e' un riferimento della chat (``kind`` ``point`` o ``area``) con
x/y in frazioni del quadro, l'istante e, quando c'e', la clip che sta sotto. Al
modello servono tre cose: *vedere* il punto (fotogramma con i segni numerati piu'
un ingrandimento pulito di ognuno, perche' un cerchio copre proprio cio' che
indica), sapere *su quale clip* agire, e avere le coordinate gia' nella forma che
vogliono gli strumenti: gli effetti lavorano sulla clip prima di spostarla e
scalarla, ``track_mask`` nelle frazioni della sorgente.
"""

from __future__ import annotations

import math
from typing import Any

from .keyframes import sample

SEGNI = ("point", "area")
LATO_PUNTO = 0.16          # lato dell'ingrandimento di un punto, in frazioni della larghezza
RIQUADRO = 280             # lato di un ingrandimento nel foglio, in pixel
MAX_INGRANDIMENTI = 6

DA_FARE = (
    "I segni rossi numerati sul fotogramma dicono DI COSA parla l'utente; sotto, l'ingrandimento "
    "pulito di ognuno. Prima capisci che cosa c'e' in quel punto (un titolo, un oggetto ripreso, "
    "un difetto), poi intervieni solo su quello e solo per il tempo che serve. Un oggetto ripreso "
    "che si muove si segue con track_mask e il suo box; un testo o una grafica si cambia sulla sua "
    "clip. Alla fine riguarda gli stessi istanti con preview_frame e controlla ogni segno.")
SOLO_NOTE = ("(L'utente non ha scritto altro: la richiesta sono le note dei riferimenti. Falle tutte, "
             "e rispondi nella lingua delle note.)")


def istante(progetto: Any, r: dict) -> float:
    """Il tempo in timeline di un riferimento.

    Se e' legato a una clip conta ``dt``, i secondi dall'inizio della clip: fra
    quando si indica e quando il messaggio parte la clip puo' essersi spostata.
    """
    trovata = progetto.find_clip(r["id"]) if r.get("id") else None
    if trovata and r.get("dt") is not None:
        c = trovata[1]
        return c.start + min(max(0.0, float(r["dt"])), max(0.0, c.duration - 0.02))
    return max(0.0, float(r.get("t") or 0))


def _riquadro(r: dict) -> tuple[float, float, float, float]:
    """x, y, w, h in frazioni, dentro il quadro; un punto ha lati a zero."""
    x, y = (min(1.0, max(0.0, float(r.get(k) or 0))) for k in ("x", "y"))
    if r.get("kind") == "point":
        return x, y, 0.0, 0.0
    return x, y, min(1 - x, max(0.0, float(r.get("w") or 0))), min(1 - y, max(0.0, float(r.get("h") or 0)))


def sulla_clip(clip: Any, t: float, r: dict, w: int, h: int) -> tuple[float, float, float, float]:
    """Il segno in pixel del quadro *prima* della trasformazione della clip:
    le coordinate di mask_*, crop e grade."""
    tr = clip.transform
    tx, ty = sample(tr.x, t), sample(tr.y, t)
    s = sample(tr.scale, t, 1.0) or 1.0
    a = math.radians(-sample(tr.rotation, t))
    x, y, lw, lh = _riquadro(r)
    punti = []
    for px, py in ((x, y), (x + lw, y), (x, y + lh), (x + lw, y + lh)):
        dx, dy = (px - .5) * w - tx, (py - .5) * h - ty
        punti.append(((dx * math.cos(a) - dy * math.sin(a)) / s + w / 2,
                      (dx * math.sin(a) + dy * math.cos(a)) / s + h / 2))
    x0, x1 = min(p[0] for p in punti), max(p[0] for p in punti)
    y0, y1 = min(p[1] for p in punti), max(p[1] for p in punti)
    return x0, y0, x1 - x0, y1 - y0


def nella_sorgente(clip: Any, media: Any, box: tuple, w: int, h: int) -> list[float] | None:
    """Lo stesso segno in frazioni del file ripreso, come lo vuole ``track_mask``."""
    sw, sh = getattr(media, "width", 0) or 0, getattr(media, "height", 0) or 0
    if not (sw and sh):
        return None
    if clip.fit == "stretch":
        kx, ky, ox, oy = w / sw, h / sh, 0.0, 0.0
    elif clip.fit == "none":
        kx, ky, ox, oy = 1.0, 1.0, 0.0, 0.0
    else:
        kx = ky = (max if clip.fit == "cover" else min)(w / sw, h / sh)
        ox, oy = w / 2 - sw * kx / 2, h / 2 - sh * ky / 2
    x, y, bw, bh = box
    f = [(x - ox) / kx / sw, (y - oy) / ky / sh, bw / kx / sw, bh / ky / sh]
    if not (0 <= f[0] <= 1 and 0 <= f[1] <= 1):
        return None        # cade su una banda nera, non sull'immagine
    f[2], f[3] = min(f[2], 1 - f[0]), min(f[3], 1 - f[1])
    return [round(v, 4) for v in f]


def riga(progetto: Any, i: int, r: dict, fmt: Any) -> str:
    """Il riferimento in parole: dove, su che clip, con che numeri."""
    w, h = progetto.settings.width, progetto.settings.height
    t = istante(progetto, r)
    x, y, lw, lh = _riquadro(r)
    if r["kind"] == "point":
        out = (f"[{i}] un punto dell'inquadratura al tempo {fmt(t)} ({t:.2f}s): cerchio rosso {i} "
               f"nell'immagine; in pixel di progetto x={round(x * w)} y={round(y * h)} (dal centro: "
               f"{round((x - .5) * w)}, {round((y - .5) * h)})")
    else:
        cosa = "un elemento" if r.get("elemento") else "un'area"
        out = (f"[{i}] {cosa} dell'inquadratura al tempo {fmt(t)}: riquadro rosso nell'immagine; "
               f"in pixel di progetto x={round(x * w)} y={round(y * h)} "
               f"larghezza={round(lw * w)} altezza={round(lh * h)} "
               f"(set_transform usa x/y dal centro: centro dell'area = "
               f"{round((x + lw / 2 - .5) * w)}, {round((y + lh / 2 - .5) * h)})")
    trovata = progetto.find_clip(r["id"]) if r.get("id") else None
    if not trovata:
        return out + ("; la clip che c'era sotto non esiste piu'" if r.get("id") else "")
    traccia, c = trovata
    dt = t - c.start
    out += f"; sta sulla clip {c.id} \"{c.name}\" ({c.type}, traccia {traccia.id}), a {dt:.2f}s dal suo inizio"
    if c.type != "media":
        return out
    box = sulla_clip(c, dt, r, w, h)
    out += f"; per i suoi effetti (mask_*, crop, grade) x={round(box[0])} y={round(box[1])}"
    if r["kind"] == "area":
        out += f" w={round(box[2])} h={round(box[3])}"
    f = nella_sorgente(c, progetto.media_by_id(c.media), box, w, h)
    if f and r["kind"] == "area":
        out += f"; per track_mask box={f} box_t={dt:.2f}"
    elif f:
        out += (f"; per track_mask il punto e' a {f[:2]} della sorgente (box_t={dt:.2f}): "
                "il box attorno all'oggetto ricavalo dall'immagine")
    return out


def _carattere(lato: int) -> Any:
    from PIL import ImageFont

    try:
        return ImageFont.load_default(lato)
    except TypeError:            # Pillow 10.0: solo la misura fissa
        return ImageFont.load_default()


def segna(percorso: str, segni: list[tuple[int, dict]]) -> None:
    """Disegna i segni numerati sul fotogramma e sotto mette gli ingrandimenti."""
    from PIL import Image, ImageDraw

    im = Image.open(percorso).convert("RGB")
    pulita = im.copy()
    w, h = im.size
    d = ImageDraw.Draw(im)
    rosso, corpo = (255, 70, 70), max(14, round(min(w, h) / 32))
    car = _carattere(corpo)

    def numero(dove: Any, n: int, x: float, y: float) -> None:
        x0, y0, x1, y1 = dove.textbbox((0, 0), str(n), font=car)
        lw, lh = x1 - x0 + corpo * .7, y1 - y0 + corpo * .5
        x, y = min(max(0, x), dove.im.size[0] - lw), min(max(0, y), dove.im.size[1] - lh)
        dove.rectangle([x, y, x + lw, y + lh], fill=(200, 30, 30))
        dove.text((x + corpo * .35 - x0, y + corpo * .25 - y0), str(n), fill="white", font=car)

    ritagli = []
    for n, r in segni:
        x, y, lw, lh = _riquadro(r)
        px, py = x * w, y * h
        if r["kind"] == "point":
            raggio = max(9, round(min(w, h) / 45))
            for k, colore in ((3, (0, 0, 0)), (2, rosso), (1, rosso), (0, rosso)):
                d.ellipse([px - raggio - k, py - raggio - k, px + raggio + k, py + raggio + k], outline=colore)
            numero(d, n, px + raggio + 5, py - raggio - corpo)
            lato = LATO_PUNTO * max(w, h) / 2
            zona = (px - lato, py - lato, px + lato, py + lato)
        else:
            x1, y1 = px + lw * w, py + lh * h
            for k in range(4):
                d.rectangle([px - k, py - k, x1 + k, y1 + k], outline=rosso)
            numero(d, n, px, py - corpo * 1.7)
            m = 0.12 * max(x1 - px, y1 - py) + 8
            zona = (px - m, py - m, x1 + m, y1 + m)
        zona = (max(0, zona[0]), max(0, zona[1]), min(w, zona[2]), min(h, zona[3]))
        # un'area grande quanto mezzo quadro si vede gia': ingrandirla non aggiunge niente
        if (zona[2] - zona[0]) * (zona[3] - zona[1]) < w * h * .4 and zona[2] - zona[0] > 4 and zona[3] - zona[1] > 4:
            ritagli.append((n, pulita.crop(tuple(round(v) for v in zona))))
    ritagli = ritagli[:MAX_INGRANDIMENTI]
    if ritagli:
        colonne = max(1, min(len(ritagli), w // (RIQUADRO + 8)))
        righe = math.ceil(len(ritagli) / colonne)
        foglio = Image.new("RGB", (w, h + righe * (RIQUADRO + 8)), (24, 24, 24))
        foglio.paste(im, (0, 0))
        d2 = ImageDraw.Draw(foglio)
        for j, (n, pezzo) in enumerate(ritagli):
            k = min(RIQUADRO / pezzo.width, RIQUADRO / pezzo.height)
            pezzo = pezzo.resize((max(1, round(pezzo.width * k)), max(1, round(pezzo.height * k))),
                                 Image.LANCZOS)
            px, py = (j % colonne) * (RIQUADRO + 8), h + 8 + (j // colonne) * (RIQUADRO + 8)
            foglio.paste(pezzo, (px, py))
            numero(d2, n, px, py)
        im = foglio
    im.save(percorso)
