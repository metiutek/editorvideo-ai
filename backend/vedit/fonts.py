"""I font dei titoli: quelli liberi che viaggiano con vedit, quelli dell'utente, quelli del computer.

Un titolo dice il *nome* del font ("Montserrat Black"), non un percorso: il progetto si
apre su un altro computer e i titoli restano quelli. Lo stesso file disegna l'anteprima
del browser (``/api/font/{id}``), il render (``drawtext``) e le grafiche html, quindi cio'
che si sceglie e' cio' che esce.
"""

from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import sys
import threading
from functools import lru_cache
from pathlib import Path
from typing import Any

from . import proxy

CARTELLA = Path(__file__).resolve().parent / "font_inclusi"
PREDEFINITO = "Montserrat Bold"
CATEGORIE = ("bold", "clean", "elegant", "handwritten", "fun", "tech")
ESTENSIONI = (".ttf", ".otf", ".ttc")
MAX_FILE = 30 * 2**20

_PESI = {100: "Thin", 200: "ExtraLight", 300: "Light", 400: "Regular", 500: "Medium", 600: "SemiBold",
         700: "Bold", 800: "ExtraBold", 900: "Black"}
_NOMI_PESO = {"thin": 100, "hairline": 100, "extralight": 200, "ultralight": 200, "light": 300, "semilight": 350,
              "regular": 400, "normal": 400, "book": 400, "roman": 400, "medium": 500, "semibold": 600,
              "demibold": 600, "demi": 600, "bold": 700, "extrabold": 800, "ultrabold": 800, "heavy": 900, "black": 900}

# Titoli gia' vestiti, come i preset di testo degli altri editor. Bordo, ombra e margini
# sono per un corpo 64: si ingrandiscono col testo.
_NUDO: dict[str, Any] = {"color": "#ffffff", "box": False, "box_color": "black", "box_opacity": 0.5, "box_padding": 20,
                         "border_width": 0, "border_color": "black", "shadow_x": 0, "shadow_y": 0, "shadow_color": "black"}
STILI: dict[str, tuple[str, dict]] = {
    "clean": ("Clean", {"font": "Montserrat Bold"}),
    "pop": ("Caption pop", {"font": "Montserrat Black", "border_width": 6}),
    "yellow": ("Yellow punch", {"font": "Anton", "color": "#ffe100", "border_width": 5}),
    "impact": ("Headline", {"font": "Bebas Neue", "shadow_x": 4, "shadow_y": 4}),
    "label": ("Label", {"font": "Poppins Bold", "color": "#111111", "box": True, "box_color": "#ffffff", "box_opacity": 1.0, "box_padding": 16}),
    "tag": ("Colour tag", {"font": "Rubik ExtraBold", "box": True, "box_color": "#e5484d", "box_opacity": 1.0, "box_padding": 16}),
    "subtitle": ("Subtitle", {"font": "Inter SemiBold", "box": True, "box_opacity": 0.6, "box_padding": 14}),
    "comic": ("Comic", {"font": "Bangers", "color": "#ffcf33", "border_width": 5, "shadow_x": 5, "shadow_y": 5}),
    "sticker": ("Sticker", {"font": "Luckiest Guy", "color": "#ff5fa2", "border_width": 7, "border_color": "#ffffff"}),
    "elegant": ("Elegant", {"font": "Playfair Display Regular"}),
    "cinema": ("Cinema", {"font": "Cinzel Medium", "color": "#f1e6cf"}),
    "handwritten": ("Handwritten", {"font": "Caveat SemiBold"}),
    "marker": ("Marker", {"font": "Permanent Marker", "color": "#ffffff", "shadow_x": 3, "shadow_y": 3}),
    "retro": ("Retro", {"font": "Righteous", "color": "#ffb347", "shadow_x": 5, "shadow_y": 5, "shadow_color": "#7a2e8e"}),
    "pixel": ("Pixel", {"font": "Press Start 2P", "color": "#7cff6b", "shadow_x": 4, "shadow_y": 4, "shadow_color": "#0b3d0b"}),
    "terminal": ("Terminal", {"font": "JetBrains Mono Medium", "color": "#9effa5", "box": True, "box_opacity": 0.75, "box_padding": 14}),
}


class FontError(ValueError):
    pass


def stile(id_: str, corpo: float) -> dict:
    """I campi di testo di uno stile, con bordo e ombra in proporzione al corpo."""
    if id_ not in STILI:
        raise FontError(f"unknown title style {id_!r}; allowed: {', '.join(STILI)}")
    k = max(0.2, corpo / 64)
    out = {**_NUDO, **STILI[id_][1]}
    for c in ("border_width", "shadow_x", "shadow_y", "box_padding"):
        out[c] = round(out[c] * k)
    return out


# --------------------------------------------------------------------------
# elenco
# --------------------------------------------------------------------------


def cartella_utente() -> Path:
    p = Path(os.environ.get("VEDIT_FONT") or (proxy.cache_dir() / "fonts"))
    p.mkdir(parents=True, exist_ok=True)
    return p


def _cartelle_sistema() -> list[Path]:
    casa = Path.home()
    if os.name == "nt":
        win = Path(os.environ.get("WINDIR") or "C:/Windows")
        locali = Path(os.environ.get("LOCALAPPDATA") or casa / "AppData/Local")
        return [win / "Fonts", locali / "Microsoft/Windows/Fonts"]
    if sys.platform == "darwin":
        return [Path("/System/Library/Fonts"), Path("/Library/Fonts"), casa / "Library/Fonts"]
    return [Path("/usr/share/fonts"), Path("/usr/local/share/fonts"), casa / ".fonts", casa / ".local/share/fonts"]


def _id(percorso: str) -> str:
    return hashlib.sha1(percorso.encode("utf-8", "replace")).hexdigest()[:12]


def _peso(nome: str) -> tuple[int, bool]:
    n = re.sub(r"[\s_-]+", "", nome.lower())
    corsivo = "italic" in n or "oblique" in n
    n = n.replace("italic", "").replace("oblique", "")
    return _NOMI_PESO.get(n, 400), corsivo


def _leggi(f: Path) -> tuple[str, str] | None:
    """Famiglia e stile scritti dentro al file."""
    from PIL import ImageFont

    try:
        fam, st = ImageFont.truetype(str(f), 10).getname()
    except (OSError, ValueError):
        return None
    return (fam, st or "Regular") if fam and not fam.startswith(("@", ".")) else None


_lock = threading.Lock()


def _indice(file: list[Path], nome: str = "font-indice") -> dict[str, list]:
    """Nomi dei font gia' letti, su disco: aprirne settecento a ogni avvio sono secondi."""
    dove = proxy.cache_dir() / f"{nome}.json"
    try:
        noti = json.loads(dove.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        noti = {}
    out, nuovi = {}, False
    for f in file:
        try:
            data = f.stat().st_mtime_ns
        except OSError:
            continue
        k = str(f)
        if k in noti and noti[k][0] == data:
            out[k] = noti[k]
        else:
            out[k] = [data, *(_leggi(f) or ("", ""))]
            nuovi = True
    if nuovi or len(out) != len(noti):
        try:
            tmp = dove.with_suffix(f".{os.getpid()}.tmp")
            tmp.write_text(json.dumps(out), encoding="utf-8")
            tmp.replace(dove)
        except OSError:
            pass
    return out


@lru_cache(maxsize=1)
def _inclusi() -> list[dict]:
    voci = json.loads((CARTELLA / "elenco.json").read_text(encoding="utf-8"))
    out = []
    for v in voci:
        stili = []
        for s, nome in v["file"].items():
            peso, corsivo = int(s.rstrip("i")), s.endswith("i")
            etichetta = (_PESI[peso] if not corsivo or peso != 400 else "") + (" Italic" if corsivo else "")
            f = str(CARTELLA / nome)
            stili.append({"stile": etichetta.strip(), "peso": peso, "corsivo": corsivo, "file": f, "id": _id(nome)})
        out.append({"famiglia": v["famiglia"], "categoria": v["categoria"], "origine": "vedit", "stili": stili})
    return out


def _raggruppa(indice: dict[str, list], origine: str) -> list[dict]:
    fam: dict[str, dict] = {}
    for k, (_, nome, st) in indice.items():
        if not nome:
            continue
        peso, corsivo = _peso(st)
        v = fam.setdefault(nome, {"famiglia": nome, "categoria": "yours" if origine == "yours" else "computer",
                                  "origine": origine, "stili": []})
        if not any(s["stile"] == st for s in v["stili"]):
            v["stili"].append({"stile": st, "peso": peso, "corsivo": corsivo, "file": k, "id": _id(k)})
    for v in fam.values():
        v["stili"].sort(key=lambda s: (s["corsivo"], s["peso"], s["stile"]))
    return sorted(fam.values(), key=lambda v: v["famiglia"].lower())


def _file_in(d: Path) -> list[Path]:
    try:
        return sorted(f for f in d.rglob("*") if f.suffix.lower() in ESTENSIONI)
    except OSError:
        return []


def _mie() -> list[dict]:
    """Le famiglie aggiunte dall'utente: poche, e si leggono senza passare da quelle del computer."""
    return _raggruppa(_indice(_file_in(cartella_utente()), "font-indice-mie"), "yours")


_catalogo: tuple[Any, list[dict]] | None = None


def _firma() -> tuple:
    out = []
    for d in (cartella_utente(), *_cartelle_sistema()):
        try:
            out.append((str(d), d.stat().st_mtime_ns))
        except OSError:
            pass
    return tuple(out)


def catalogo() -> list[dict]:
    """Tutte le famiglie: prima quelle di vedit, poi quelle aggiunte, poi quelle del computer."""
    global _catalogo
    firma = _firma()
    with _lock:
        if _catalogo and _catalogo[0] == firma:
            return _catalogo[1]
        incluse = _inclusi()
        sistema = [f for d in _cartelle_sistema() for f in _file_in(d)]
        visti = {v["famiglia"].lower() for v in incluse}
        out = list(incluse)
        for v in [*_mie(), *_raggruppa(_indice(sistema), "computer")]:
            if v["famiglia"].lower() not in visti:
                visti.add(v["famiglia"].lower())
                out.append(v)
        _catalogo = (firma, out)
        return out


def nome_di(famiglia: str, st: dict, quanti: int) -> str:
    """Come si chiama uno stile nel progetto: la famiglia da sola, se ne ha uno solo."""
    return famiglia if quanti == 1 else f"{famiglia} {st['stile']}"


def elenco() -> list[dict]:
    """Il catalogo per la UI: niente percorsi, ogni stile col suo nome e il suo id."""
    return [{"famiglia": v["famiglia"], "categoria": v["categoria"], "origine": v["origine"],
             "stili": [{"nome": nome_di(v["famiglia"], s, len(v["stili"])), "stile": s["stile"], "peso": s["peso"],
                        "corsivo": s["corsivo"], "id": s["id"]} for s in v["stili"]]} for v in catalogo()]


def riassunto(cerca: str = "", categoria: str = "") -> dict:
    """L'elenco per l'assistente: corto, con i nomi da passare agli strumenti."""
    if categoria and categoria not in (*CATEGORIE, "yours", "computer"):
        raise FontError(f"unknown category {categoria!r}; allowed: {', '.join((*CATEGORIE, 'yours', 'computer'))}")
    tutte = elenco()
    k = _chiave(cerca)
    scelte = [v for v in tutte if (not k or k in _chiave(v["famiglia"])) and (not categoria or v["categoria"] == categoria)
              and (k or categoria or v["origine"] != "computer")]
    out: dict[str, Any] = {}
    for v in scelte[:80]:
        out.setdefault(v["categoria"], []).append(
            v["famiglia"] + (f" ({', '.join(s['stile'] for s in v['stili'])})" if len(v["stili"]) > 1 else ""))
    p = preferenze()
    return {"fonts": out, "default": predefinito(), "favourites": p["preferiti"],
            "looks": {i: n for i, (n, _) in STILI.items()},
            **({"on_this_computer": sum(v["origine"] == "computer" for v in tutte)} if not k and not categoria else {})}


def _chiave(nome: str) -> str:
    return re.sub(r"[\s_-]+", "", nome).lower()


def _cerca(nome: str, famiglie: list[dict]) -> dict | None:
    k = _chiave(nome)
    for v in famiglie:
        f = _chiave(v["famiglia"])
        if not k.startswith(f):
            continue
        for s in v["stili"]:
            if k == f + _chiave(s["stile"]):
                return s
        if k == f:      # solo la famiglia: il peso normale, o il piu' vicino
            # "Narrow" e "Condensed" non dicono un peso: vengono dopo quello normale
            return min(v["stili"], key=lambda s: (s["corsivo"], abs(s["peso"] - 400), _chiave(s["stile"]) not in ("regular", "normal", "book", "roman")))
        if k[len(f):] in _NOMI_PESO:      # un peso che la famiglia non ha
            return min(v["stili"], key=lambda s: (s["corsivo"], abs(s["peso"] - _NOMI_PESO[k[len(f):]])))
    return None


def trova(nome: str | None) -> str | None:
    """Il file di un font dato il nome; None se su questo computer non c'e'."""
    if not nome:
        return None
    # quelli inclusi si trovano senza leggere i font del computer
    s = _cerca(nome, _inclusi()) or _cerca(nome, _mie()) or _cerca(nome, catalogo())
    return s["file"] if s else None


def file_di(id_: str) -> str | None:
    return next((s["file"] for v in _inclusi() for s in v["stili"] if s["id"] == id_), None) or next(
        (s["file"] for v in catalogo() for s in v["stili"] if s["id"] == id_), None)


def per_browser(file: str) -> bytes:
    """Il file come lo legge un browser: di una raccolta (.ttc) solo la prima faccia, la stessa del render."""
    import struct

    dati = Path(file).read_bytes()
    if dati[:4] != b"ttcf":
        return dati
    inizio = struct.unpack(">I", dati[12:16])[0]
    quante = struct.unpack(">H", dati[inizio + 4:inizio + 6])[0]
    testa, corpo = bytearray(dati[inizio:inizio + 12]), bytearray()
    base = 12 + 16 * quante
    for i in range(quante):
        voce = inizio + 12 + 16 * i
        dove, lungo = struct.unpack(">II", dati[voce + 8:voce + 16])
        testa += dati[voce:voce + 8] + struct.pack(">II", base + len(corpo), lungo)
        corpo += dati[dove:dove + lungo] + b"\0" * (-lungo % 4)
    return bytes(testa + corpo)


def per_sottotitoli(nome: str | None) -> tuple[str, bool]:
    """Come libass vuole il font: famiglia e grassetto, o il nome intero per gli altri pesi."""
    f = trova(nome or predefinito())
    letto = _leggi(Path(f)) if f else None
    if not letto:
        return "Arial", True
    famiglia, st = letto
    return (famiglia, st == "Bold") if st in ("Bold", "Regular") else (f"{famiglia} {st}", False)


@lru_cache(maxsize=512)
def _nomi_interni(file: str) -> tuple[str, ...]:
    letto = _leggi(Path(file))
    return (letto[0].lower(), " ".join(letto).lower()) if letto else ()


def cartella_per(famiglia: str) -> str | None:
    """La cartella da indicare a libass per un font che il computer non conosce."""
    k = famiglia.strip().lower()
    candidati = [s["file"] for v in _inclusi() for s in v["stili"]]
    candidati += [str(f) for f in _file_in(cartella_utente())]
    return next((str(Path(f).parent) for f in candidati if k in _nomi_interni(f)), None)


def controlla(nome: str) -> str:
    """Il nome, se il font c'e'; altrimenti un errore che dice cosa usare."""
    if nome and not trova(nome):
        simili = [v["famiglia"] for v in catalogo() if _chiave(nome)[:4] in _chiave(v["famiglia"])][:6]
        raise FontError(f"font {nome!r} not found" + (f"; similar: {', '.join(simili)}" if simili else "")
                        + ". list_fonts shows them, install_font adds one")
    return nome


# --------------------------------------------------------------------------
# preferenze: predefinito, preferiti, usati di recente
# --------------------------------------------------------------------------


def preferenze() -> dict:
    try:
        p = json.loads((proxy.cache_dir() / "font.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        p = {}
    return {"predefinito": p.get("predefinito") or PREDEFINITO, "preferiti": p.get("preferiti") or [],
            "recenti": p.get("recenti") or []}


def imposta(**campi: Any) -> dict:
    p = preferenze()
    if campi.get("predefinito"):
        p["predefinito"] = controlla(str(campi["predefinito"]))
    for k in ("preferiti", "recenti"):
        if campi.get(k) is not None:
            p[k] = list(dict.fromkeys(str(x) for x in campi[k]))[:60 if k == "preferiti" else 10]
    dove = proxy.cache_dir() / "font.json"
    tmp = dove.with_suffix(".tmp")
    tmp.write_text(json.dumps(p, ensure_ascii=False, indent=1), encoding="utf-8")
    tmp.replace(dove)
    return p


def predefinito() -> str:
    """Il font di un titolo nuovo: quello scelto dall'utente, se c'e' ancora."""
    p = preferenze()["predefinito"]
    return p if trova(p) else PREDEFINITO


# --------------------------------------------------------------------------
# aggiungerne
# --------------------------------------------------------------------------


def installa(fonte: str) -> list[str]:
    """Aggiunge un font: un file, un link diretto, o il nome di una famiglia libera di Google Fonts."""
    fonte = fonte.strip().strip('"')
    if not fonte:
        raise FontError("say which font: a file, a link or a family name")
    p = Path(fonte).expanduser()
    if p.suffix.lower() in ESTENSIONI and p.is_file():
        return [_metti(p.name, p.read_bytes())]
    if fonte.startswith(("http://", "https://")):
        return [_metti(fonte.split("?")[0].rsplit("/", 1)[-1], _scarica(fonte))]
    if re.fullmatch(r"[\w .'&-]{2,60}", fonte):
        return _da_google(fonte)
    raise FontError(f"not a font file, link or family name: {fonte}")


def aggiungi(nome: str, dati: bytes) -> str:
    """Un file trascinato nell'editor."""
    return _metti(nome, dati)


def _scarica(url: str) -> bytes:
    from . import web

    try:
        with web._richiesta(url, headers={"User-Agent": "vedit"}) as r:
            dati = r.read(MAX_FILE + 1)
    except web.WebError as exc:
        raise FontError(str(exc)) from exc
    if len(dati) > MAX_FILE:
        raise FontError("the font file is too large")
    return dati


def _da_google(famiglia: str) -> list[str]:
    from urllib.parse import quote

    fam = " ".join(x[:1].upper() + x[1:] for x in famiglia.split())
    messi = []
    for q in (f"{fam}:wght@400;700", fam):
        try:
            css = _scarica("https://fonts.googleapis.com/css2?family=" + quote(q, safe=":@;")).decode("utf-8", "replace")
        except FontError:
            continue
        for blocco in css.split("@font-face")[1:]:
            url = re.search(r"url\((https://[^)]+\.(?:ttf|otf))\)", blocco)
            peso = re.search(r"font-weight:\s*(\d+)", blocco)
            if url:
                messi.append(_metti(f"{fam.replace(' ', '')}-{peso.group(1) if peso else '400'}.ttf", _scarica(url.group(1))))
        if messi:
            return messi
    raise FontError(f"no free font called {famiglia!r} was found: pass a file or a direct link")


def _metti(nome: str, dati: bytes) -> str:
    global _catalogo
    if len(dati) > MAX_FILE:
        raise FontError("the font file is too large")
    if dati[:4] in (b"wOFF", b"wOF2"):
        raise FontError("web fonts (.woff) cannot be used for video: get the .ttf or .otf version")
    if dati[:4] not in (b"\0\1\0\0", b"OTTO", b"true", b"ttcf"):
        raise FontError("this file is not a font (.ttf or .otf)")
    pulito = re.sub(r"[^\w .-]", "_", Path(nome.replace("\\", "/")).name).strip(". ") or "font"
    if Path(pulito).suffix.lower() not in ESTENSIONI:
        pulito += ".ttf"
    dove = cartella_utente() / pulito
    tmp = dove.with_name(f"~{os.getpid()}_{pulito}.tmp")
    tmp.write_bytes(dati)
    letto = _leggi(tmp)
    if not letto:
        tmp.unlink(missing_ok=True)
        raise FontError("this font file cannot be read")
    tmp.replace(dove)
    _catalogo = None
    for v in catalogo():
        for s in v["stili"]:
            if s["file"] == str(dove):
                return nome_di(v["famiglia"], s, len(v["stili"]))
    return f"{letto[0]} {letto[1]}"       # la famiglia c'era gia': vale quella


# --------------------------------------------------------------------------
# grafiche html
# --------------------------------------------------------------------------


def css_usati(html: str) -> str:
    """Le ``@font-face`` delle famiglie di vedit e dell'utente nominate in una pagina.

    I dati stanno dentro alla pagina: l'anteprima gira in un'origine chiusa e il render in
    un file, e in tutti e due i casi non c'e' un indirizzo da cui prenderli.
    """
    basso = html.lower()
    out = []
    for v in [*_inclusi(), *_mie()]:
        if v["famiglia"].lower() not in basso:
            continue
        for s in v["stili"]:
            out.append(_faccia(v["famiglia"], s["peso"], s["corsivo"], s["file"]))
    return f"<style>{''.join(out)}</style>" if out else ""


@lru_cache(maxsize=32)
def _faccia(famiglia: str, peso: int, corsivo: bool, file: str) -> str:
    dati = base64.b64encode(Path(file).read_bytes()).decode()
    return (f"@font-face{{font-family:'{famiglia}';font-weight:{peso};font-style:{'italic' if corsivo else 'normal'};"
            f"src:url(data:font/ttf;base64,{dati})}}")
