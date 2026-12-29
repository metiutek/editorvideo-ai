"""Rifa' backend/vedit/font_inclusi: i font liberi che viaggiano col pacchetto.

    python scripts/scarica_font.py

Sono i file statici interi pubblicati da Google Fonts (niente sottoinsiemi: la licenza
OFL non permette di tenere il nome a un file modificato), piu' il testo della licenza di
ogni famiglia. Serve solo a chi aggiorna la raccolta, non a chi usa l'editor.
"""

from __future__ import annotations

import json
import re
import sys
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

DOVE = Path(__file__).resolve().parents[1] / "backend" / "vedit" / "font_inclusi"

# famiglia -> (categoria, stili). Uno stile e' il peso, con "i" se corsivo
FAMIGLIE = {
    "Montserrat": ("bold", "500 700 900"), "Poppins": ("bold", "500 700 900"), "Anton": ("bold", "400"),
    "Bebas Neue": ("bold", "400"), "Archivo Black": ("bold", "400"), "Oswald": ("bold", "500 700"),
    "League Spartan": ("bold", "800"), "Rubik": ("bold", "500 800"), "Bangers": ("fun", "400"),
    "Luckiest Guy": ("fun", "400"), "Fredoka": ("fun", "600"), "Righteous": ("fun", "400"),
    "Inter": ("clean", "400 600 800"), "Roboto": ("clean", "400 700"), "DM Sans": ("clean", "400 700"),
    "Space Grotesk": ("clean", "500 700"), "Lato": ("clean", "400 700"),
    "Playfair Display": ("elegant", "400 700 400i"), "DM Serif Display": ("elegant", "400"),
    "Cormorant Garamond": ("elegant", "500 500i"), "Cinzel": ("elegant", "500 700"),
    "Abril Fatface": ("elegant", "400"), "Caveat": ("handwritten", "600"), "Pacifico": ("handwritten", "400"),
    "Permanent Marker": ("handwritten", "400"), "Dancing Script": ("handwritten", "600"),
    "Orbitron": ("tech", "700"), "Press Start 2P": ("tech", "400"), "VT323": ("tech", "400"),
    "JetBrains Mono": ("tech", "500"), "Special Elite": ("tech", "400"), "Monoton": ("fun", "400"),
}


def _prendi(url: str) -> bytes:
    # un client generico riceve i .ttf; ai browser il servizio manda woff2 a pezzi
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "curl/8"}), timeout=60) as r:
        return r.read()


def _licenza(fam: str) -> tuple[str, bytes]:
    cartella = fam.lower().replace(" ", "")
    for tipo, nome in (("ofl", "OFL.txt"), ("apache", "LICENSE.txt")):
        try:
            return tipo, _prendi(f"https://raw.githubusercontent.com/google/fonts/main/{tipo}/{cartella}/{nome}")
        except OSError:
            continue
    raise SystemExit(f"licenza non trovata: {fam}")


def famiglia(fam: str) -> dict:
    categoria, stili = FAMIGLIE[fam]
    file = {}
    for s in stili.split():
        peso, corsivo = s.rstrip("i"), s.endswith("i")
        q = f"{fam}:ital,wght@1,{peso}" if corsivo else f"{fam}:wght@{peso}"
        css = _prendi("https://fonts.googleapis.com/css2?family=" + urllib.parse.quote(q, safe=":,@")).decode()
        url = re.search(r"url\((https://fonts\.gstatic\.com/[^)]+\.ttf)\)", css)
        if not url:
            raise SystemExit(f"nessun ttf per {q}")
        nome = f"{fam.replace(' ', '')}-{s}.ttf"
        dati = _prendi(url.group(1))
        if dati[:4] not in (b"\0\1\0\0", b"OTTO", b"true"):
            raise SystemExit(f"non e' un font: {q}")
        (DOVE / nome).write_bytes(dati)
        file[s] = nome
    tipo, testo = _licenza(fam)
    (DOVE / "licenze").mkdir(exist_ok=True)
    (DOVE / "licenze" / f"{fam.replace(' ', '')}.txt").write_bytes(testo)
    return {"famiglia": fam, "categoria": categoria, "licenza": "OFL-1.1" if tipo == "ofl" else "Apache-2.0", "file": file}


if __name__ == "__main__":
    DOVE.mkdir(exist_ok=True)
    with ThreadPoolExecutor(6) as ex:
        elenco = list(ex.map(famiglia, FAMIGLIE))
    (DOVE / "elenco.json").write_text(json.dumps(elenco, indent=1) + "\n", encoding="utf-8")
    print(len(elenco), "famiglie,", sum(f.stat().st_size for f in DOVE.glob("*.ttf")) // 1024, "KB", file=sys.stderr)
