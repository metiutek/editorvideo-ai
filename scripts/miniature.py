"""Le miniature del browser degli effetti: ogni voce applicata davvero alla stessa scena.

    python scripts/miniature.py                 # rifa' frontend/public/miniature
    python scripts/miniature.py --solo glitch   # solo queste

Un effetto si riconosce guardandolo, non leggendone il nome. La scena e' disegnata qui (niente foto
di terzi), l'effetto lo fa il motore di vedit: la miniatura e' cio' che esce. Vuole l'extra ``html``.
Un effetto, un look o un blocco nuovo senza miniatura mostra la sua icona, e tests/test_chiave.py lo segnala.
"""

from __future__ import annotations

import argparse
import sys
import tempfile
from pathlib import Path

RADICE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(RADICE / "backend"))

from PIL import Image, ImageChops, ImageDraw  # noqa: E402

from vedit import blocchi, particelle, presets, render  # noqa: E402
from vedit import effects as fx  # noqa: E402
from vedit.store import Store  # noqa: E402

DEST = RADICE / "frontend" / "public" / "miniature"
W, H = 640, 360
PICCOLA = (192, 108)

PERSONA = """
<g>
  <path d="M255 360c0-62 22-98 65-98s65 36 65 98z" fill="#d8453e"/>
  <path d="M320 262c-14 0-24 5-33 13l33 34 33-34c-9-8-19-13-33-13z" fill="#f3efe6"/>
  <rect x="305" y="226" width="30" height="44" rx="13" fill="#d79a78"/>
  <ellipse cx="320" cy="196" rx="36" ry="43" fill="#e8b08c"/>
  <path d="M281 200c-6-52 20-70 42-68 30 0 42 26 36 66-4-22-14-34-28-38-16 10-38 10-50 40z" fill="#3a2620"/>
  <circle cx="307" cy="198" r="3.4" fill="#2a1c18"/><circle cx="334" cy="198" r="3.4" fill="#2a1c18"/>
  <path d="M308 217q12 9 24 0" stroke="#a4553f" stroke-width="3" fill="none" stroke-linecap="round"/>
</g>"""
PAESAGGIO = """
<defs><linearGradient id="c" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4f93cf"/>
<stop offset=".55" stop-color="#a9cfe6"/><stop offset="1" stop-color="#f3d9ae"/></linearGradient></defs>
<rect width="640" height="360" fill="url(#c)"/><circle cx="508" cy="92" r="34" fill="#fff1c4"/>
<path d="M0 236 110 128l72 66 74-98 118 128 82-66 184 92v110H0z" fill="#7d93b4"/>
<path d="M0 262 84 206l92 40 120-52 130 58 90-34 124 48v94H0z" fill="#4c7a5c"/>
<path d="M0 300q160-34 320-8t320-10v78H0z" fill="#6fa653"/>
<g fill="#2f5b41"><path d="M66 306l26-92 26 92z"/><path d="M112 316l20-70 20 70z"/><path d="M540 306l28-104 28 104z"/></g>"""


def svg(*parti: str) -> str:
    return (f'<body style="margin:0"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360" '
            f'style="width:100vw;height:100vh;display:block">{"".join(parti)}</svg></body>')


SCENA = svg(PAESAGGIO, PERSONA)
VERDE = svg('<rect width="640" height="360" fill="#3cb054"/>', PERSONA)
NERO = svg('<rect width="640" height="360" fill="#000"/><g fill="none" stroke="#ffb14a" stroke-width="9">'
           '<circle cx="320" cy="180" r="110"/><circle cx="320" cy="180" r="66" stroke="#fff0cf"/></g>')

VOLTO = {"x": 262, "y": 122, "w": 116, "h": 124}
# valori che si riconoscono in un francobollo: quelli di serie sono neutri o troppo fini
PARAMETRI = {
    "color": {"saturation": 1.5, "contrast": 1.2}, "exposure": {"exposure": 0.8}, "levels": {"black_in": 0.18, "white_in": 0.8},
    "curves": {"preset": "strong_contrast"}, "whitebalance": {"temperature": 4300}, "temperature": {"temperature": 3300},
    "colorbalance": {"bs": 0.45, "rh": 0.35, "bh": -0.3}, "hue": {"hue": 120}, "hsl": {"colors": "blu", "saturation": 0.8, "hue": 40},
    "vibrance": {"intensity": 0.7}, "colormatch": {"r_gain": 1.15, "b_gain": 0.72}, "channels": {"red": 1.5, "blue": 0.6},
    "blur": {"sigma": 9}, "sharpen": {"amount": 4}, "glow": {"sigma": 16, "amount": 0.9}, "motionblur": {}, "grain": {"strength": 60},
    "vignette": {"angle": 1.15}, "pixelate": {"size": 22}, "rgb_split": {"amount": 13}, "glitch": {"intensity": 1, "amount": 70, "rate": 8},
    "crop": {"w": 330, "h": 270, "x": 155, "y": 45}, "tilt3d": {"yaw": 38}, "lens": {"k1": 0.6}, "warp": {"mode": "swirl", "amount": 60},
    "mask_blur": {**VOLTO, "sigma": 16}, "mask_pixelate": {**VOLTO, "size": 18}, "mask_box": {**VOLTO}, "mask_outline": {**VOLTO, "thickness": 7},
    "mask_spotlight": {**VOLTO, "amount": 0.75}, "sky_key": {"color": "#8fbfdf", "similarity": 0.24, "horizon": 0.55},
    "remove_object": {"x": 470, "y": 54, "w": 76, "h": 76}, "tint": {"color": "#ff9a3c", "amount": 0.8}, "shake": {"amount": 26},
}


def scacchi() -> Image.Image:
    im = Image.new("RGB", (W, H), (70, 70, 74))
    d = ImageDraw.Draw(im)
    for y in range(0, H, 32):
        for x in range(0, W, 32):
            if (x + y) // 32 % 2:
                d.rectangle((x, y, x + 31, y + 31), fill=(104, 104, 110))
    return im


def progetto(html: str, sotto: str | None = None) -> tuple[Store, str]:
    s = Store.create("miniature", width=W, height=H, fps=25)
    if sotto:
        m = s.import_media([sotto])[0]
        s.add_clip(m.id, duration=2)
    c = s.add_html(html, track_id=s.add_track("video").id, start=0, duration=2)
    return s, c.id


def scatta(s: Store, dove: Path, t: float = 1.0, zona: bool = False) -> None:
    with tempfile.TemporaryDirectory() as d:
        f = Path(d) / "m.png"
        render.render_frame(s.project, t, str(f), W, use_proxy=False)
        dove.parent.mkdir(parents=True, exist_ok=True)
        im = Image.open(f).convert("RGB")
        if zona:
            # una scritta piccola in un quadro grande non si legge: si guarda da vicino
            sfondo = Image.new("RGB", im.size, im.getpixel((im.width // 2, im.height - 30)))
            b = ImageChops.difference(im, sfondo).convert("L").point(lambda v: 255 if v > 24 else 0).getbbox() or (0, 0, W, H)
            w = min(W, max(230, (b[2] - b[0]) * 1.25, (b[3] - b[1]) * 1.25 * W / H))
            h = w * H / W
            x = min(max(0, (b[0] + b[2] - w) / 2), W - w)
            y = min(max(0, (b[1] + b[3] - h) / 2), H - h)
            im = im.crop((int(x), int(y), int(x + w), int(y + h)))
        im.resize(PICCOLA, Image.LANCZOS).save(dove, quality=80, optimize=True)


def effetto(nome: str, sotto: str) -> Store:
    if nome in ("chromakey", "matte", "colorkey", "lumakey"):
        s, c = progetto(NERO if nome == "lumakey" else VERDE, sotto)
        s.auto_key(c, effect="chromakey" if nome in ("chromakey", "matte") else nome, t=1,
                   point=[0.5, 0.93] if nome == "colorkey" else None)
        return s
    s, c = progetto(SCENA, sotto if nome == "sky_key" else None)
    if nome == "subtitles":
        s.add_text("Hello there", start=0, duration=2, font_size=52)
    elif nome == "grade":
        s.add_effects(c, presets.find("cinema_teal_orange")["effects"])
    elif nome == "denoise":
        s.add_effect(c, "grain", {"strength": 60}, mask={"shape": "rectangle", "x": 0, "y": 0, "w": W // 2, "h": H, "feather": 0})
    elif nome == "stabilize":
        s.set_transform(c, rotation=5, scale=0.86)
    elif nome not in ("lut",):
        s.add_effect(c, nome, PARAMETRI.get(nome, {}))
    else:
        s.add_effect(c, "colormatch", {"r_gain": 1.2, "g_gain": 0.95, "b_gain": 0.8})
    return s


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--solo", nargs="*", help="solo questi nomi")
    ap.add_argument("--parte", default="0/1", help="i/n: una parte dell'elenco, per farne girare piu' insieme")
    a = ap.parse_args()
    i, n = map(int, a.parte.split("/"))
    with tempfile.TemporaryDirectory() as d:
        sotto = str(Path(d) / "scacchi.png")
        scacchi().save(sotto)
        lavori = [("effect", k, lambda k=k: effetto(k, sotto)) for k, v in fx.EFFECTS.items() if v.kind == "video"]

        def look(p):
            s, c = progetto(SCENA)
            s.add_effects(c, p["effects"])
            return s
        lavori += [("preset", p["id"], lambda p=p: look(p)) for p in presets.LOOKS]

        def polvere(k):
            s, _ = progetto(svg('<rect width="640" height="360" fill="#1d2430"/>'))
            s.add_particles(k, start=0, duration=2, density=1.6, size=1.8)
            return s
        lavori += [("particles", k, lambda k=k: polvere(k)) for k in particelle.KINDS]

        def blocco(k):
            s = Store.create("miniature", "720p")
            cat = categorie[k]
            if cat in ("titles", "text", "data"):
                s.add_color("#33475c", duration=12)
            else:
                s.add_html(SCENA, start=0, duration=12)
            s.add_block(k, None, track_id=s.add_track("video").id)
            # un passaggio a meta' strada copre tutto: si riconosce quando ha coperto meta' quadro
            return s, 0.24 if cat == "transitions" and k != "flash_frame" else blocchi.istante_vetrina(k), cat in ("titles", "text", "data")
        categorie = {b["id"]: b["categoria"] for b in blocchi.elenco()}
        lavori += [("block", k, lambda k=k: blocco(k)) for k in blocchi.BLOCCHI]
        lavori.append(("", "scena", lambda: progetto(SCENA)[0]))

        falliti = 0
        for tipo, nome, fai in lavori[i::n]:
            if a.solo and nome not in a.solo:
                continue
            try:
                r = fai()
                s, t, zona = r if isinstance(r, tuple) else (r, 1.0, False)
                scatta(s, DEST / tipo / f"{nome}.jpg", t, zona)
            except Exception as exc:  # una miniatura mancante mostra l'icona: le altre vanno avanti
                falliti += 1
                print(f"  {tipo}/{nome}: {exc}")
    return 1 if falliti else 0


if __name__ == "__main__":
    raise SystemExit(main())
