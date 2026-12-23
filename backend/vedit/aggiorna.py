"""`vedit update`: porta all'ultima versione una copia installata dalla repo.

Funziona con l'installazione editabile, dove il codice Python e' quello della
cartella: basta scaricare le novita' e ricompilare l'interfaccia se e' cambiata.
Nessun eseguibile viene riscritto, quindi su Windows non importa che l'editor o
il server MCP siano aperti. Un'installazione da PyPI non si puo' sostituire
mentre gira: li' si dice solo il comando da lanciare.
"""

from __future__ import annotations

import re
import shutil
import subprocess
from pathlib import Path

RADICE = Path(__file__).resolve().parents[2]


class AggiornaError(ValueError):
    """Un passo non riuscito, con il motivo da mostrare."""


def _esegui(nome: str, *args: str, cwd: Path) -> str:
    # percorso intero: su Windows npm e' un .cmd e col solo nome non parte
    exe = shutil.which(nome)
    if not exe:
        raise AggiornaError(f"{nome} non trovato: installalo e riprova")
    p = subprocess.run([exe, *args], cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                       text=True, encoding="utf-8", errors="replace")
    if p.returncode:
        coda = "\n".join(p.stdout.strip().splitlines()[-12:])
        raise AggiornaError(f"{nome} {' '.join(args)} non riuscito\n{coda}")
    return p.stdout.strip()


def _dipendenze(radice: Path) -> str:
    testo = (radice / "pyproject.toml").read_text(encoding="utf-8")
    trovate = re.search(r"^dependencies = \[.*?^\]", testo, re.S | re.M)
    return trovate.group(0) if trovate else ""


def interfaccia_vecchia(radice: Path) -> bool:
    """Vero se un sorgente della UI e' piu' recente della versione compilata."""
    fe = radice / "frontend"
    dist = fe / "dist" / "index.html"
    if not dist.exists():
        return True
    sorgenti = [f for d in ("src", "public") for f in (fe / d).rglob("*") if f.is_file()]
    sorgenti += [f for f in fe.iterdir() if f.is_file()]
    return any(f.stat().st_mtime > dist.stat().st_mtime for f in sorgenti)


def _compila(radice: Path) -> None:
    fe = radice / "frontend"
    blocco, installato = fe / "package-lock.json", fe / "node_modules" / ".package-lock.json"
    if not installato.exists() or blocco.stat().st_mtime > installato.stat().st_mtime:
        _esegui("npm", "ci", cwd=fe)
    _esegui("npm", "run", "build", cwd=fe)


def aggiorna(radice: Path = RADICE, dillo=print) -> bool:
    """Scarica, ricompila se serve. Torna vero se qualcosa e' cambiato."""
    if not (radice / ".git").exists():
        raise AggiornaError("questa copia viene da PyPI, chiudi l'editor e lancia: "
                            "uv tool upgrade vedit-mcp  (oppure: pip install -U vedit-mcp)")
    prima, dip = _esegui("git", "rev-parse", "HEAD", cwd=radice), _dipendenze(radice)
    dillo("scarico le novita'...")
    _esegui("git", "pull", "--ff-only", cwd=radice)
    dopo = _esegui("git", "rev-parse", "HEAD", cwd=radice)
    if dopo != prima:
        dillo(_esegui("git", "log", "--format=  %h %s", f"{prima}..{dopo}", cwd=radice))
    ui = interfaccia_vecchia(radice)
    if ui:
        dillo("ricompilo l'interfaccia...")
        _compila(radice)
    if _dipendenze(radice) != dip:
        dillo("sono cambiate le dipendenze: chiudi l'editor e reinstalla con\n"
              f'  uv tool install --force --editable "{radice}[chat,html,web,transcribe]"')
    return ui or dopo != prima
