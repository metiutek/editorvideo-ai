"""Trovare da soli il colore da togliere, e quanto togliere.

Un keying a mano sono quattro numeri da indovinare. Il fondale pero' si vede: sta ai bordi
del quadro ed e' (quasi) di un colore solo. Qui si guarda il fotogramma che entra nella
chiave, si prende quel colore e si misura quanto si allontanano il fondale e il soggetto,
con le stesse distanze che usa ffmpeg: la soglia va in mezzo.
"""

from __future__ import annotations

import tempfile
from pathlib import Path

from .pigro import np

CHIAVI = ("chromakey", "colorkey", "lumakey")
LATO = 320


def _fotogramma(project, clip_id: str, indice: int, t: float):
    from PIL import Image

    from . import nodi, render

    with tempfile.TemporaryDirectory() as d:
        f = Path(d) / "k.png"
        render.render_frame(nodi.fino_a(project, f"c:{clip_id}:{indice}"), t, str(f), LATO, use_proxy=False)
        return np.asarray(Image.open(f).convert("RGB"), dtype=np.float32)


def _uv(rgb):
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    return np.stack([-0.148 * r - 0.291 * g + 0.439 * b, 0.439 * r - 0.368 * g - 0.071 * b], -1)


def distanze(rgb, colore, tipo: str):
    """Quanto ogni pixel e' lontano dal colore, da 0 a 1, come lo misura il filtro."""
    c = np.asarray(colore, dtype=np.float32)
    if tipo == "chromakey":
        return np.sqrt(((_uv(rgb) - _uv(c)) ** 2).sum(-1) / (255.0**2 * 2))
    return np.sqrt(((rgb - c) ** 2).sum(-1) / (255.0**2 * 3))


def _bordo(rgb):
    """I pixel attorno al quadro, senza il basso: li' di solito c'e' il soggetto."""
    h, w = rgb.shape[:2]
    s = max(2, int(min(h, w) * 0.08))
    pieno = rgb[s:, :].reshape(-1, 3)
    # le bande nere di una ripresa adattata al quadro non sono il fondale
    vivi = np.concatenate([rgb[:s].reshape(-1, 3), rgb[: int(h * 0.7), :s].reshape(-1, 3), rgb[: int(h * 0.7), -s:].reshape(-1, 3)])
    vivi = vivi[vivi.max(-1) > 12]
    return vivi if len(vivi) > 50 else pieno


def _dominante(px):
    """Il colore piu' presente: la casella piu' piena, poi la mediana di chi le sta vicino."""
    q = (px // 24).astype(np.int64)
    codici = q[:, 0] * 256 + q[:, 1] * 16 + q[:, 2]
    n = np.bincount(codici)
    centro = np.array([(n.argmax() // 256) % 16, (n.argmax() // 16) % 16, n.argmax() % 16]) * 24 + 12
    vicini = px[np.abs(px - centro).max(-1) < 40]
    return np.median(vicini, 0), len(vicini) / len(px)


def _soglie(d, vicino: float):
    """Fin dove arriva il fondale e dove comincia il soggetto.

    Il fondale e' il primo mucchio di distanze, largo quanto la luce e' irregolare: finisce dove
    i pixel si diradano. Una distanza fissa prenderebbe anche la pelle, se si toglie un rosso.
    """
    passo = 0.004
    n = np.bincount((d.ravel() / passo).astype(np.int64), minlength=int(vicino / passo) + 3).astype(np.float64)
    n = np.convolve(n, [1 / 3] * 3, "same")
    ultimo = int(vicino / passo)
    fine, colmo = ultimo, n[0]
    for i in range(1, ultimo):
        colmo = max(colmo, n[i])
        if n[i] < colmo * 0.04:
            fine = i
            break
    sim = fine * passo + 0.008
    oltre = d[d > sim]
    # nel vuoto dopo il fondale passano i bordi e i capelli
    salto = float(np.percentile(oltre, 10)) - sim if len(oltre) > d.size * 0.02 else 0.1
    return round(max(0.01, min(0.6, sim)), 3), round(max(0.02, min(0.2, salto * 0.5)), 3)


def misura(project, clip_id: str, indice: int, t: float, tipo: str, punto=None) -> dict:
    """I parametri della chiave: dal bordo del quadro, o dal ``punto`` (frazioni del quadro)."""
    rgb = _fotogramma(project, clip_id, indice, t)
    h, w = rgb.shape[:2]
    if punto is not None:
        x, y = int(min(w - 1, max(0, punto[0] * w))), int(min(h - 1, max(0, punto[1] * h)))
        colore = np.median(rgb[max(0, y - 2): y + 3, max(0, x - 2): x + 3].reshape(-1, 3), 0)
    else:
        colore, quota = _dominante(_bordo(rgb))
        saturo = float(colore.max() - colore.min())
        if tipo == "chromakey" and (saturo < 45 or quota < 0.3):
            raise ValueError("no green or blue screen around the edges: click the colour to remove on the picture")
    if tipo == "lumakey":
        y = float(colore @ np.array([0.299, 0.587, 0.114])) / 255
        tutto = (rgb @ np.array([0.299, 0.587, 0.114], dtype=np.float32)) / 255
        sim, blend = _soglie(np.abs(tutto - y), 0.15)
        # nero e bianco sono la fine della scala: oltre non c'e' piu' niente da salvare
        soglia = 0.0 if y < 0.12 else 1.0 if y > 0.88 else y
        return {"threshold": round(soglia, 3), "tolerance": round(min(1.0, sim + abs(y - soglia)), 3), "softness": blend}
    sim, blend = _soglie(distanze(rgb, colore, tipo), 0.12 if tipo == "chromakey" else 0.16)
    return {"color": "#" + "".join(f"{int(round(v)):02x}" for v in colore), "similarity": sim, "blend": blend}
