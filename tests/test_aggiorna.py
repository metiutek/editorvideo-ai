"""`vedit update`, su repo git finte: niente rete e niente npm vero."""

import os
import subprocess

import pytest

from vedit import aggiorna


def _git(cartella, *args):
    subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", *args],
                   cwd=cartella, check=True, capture_output=True)


@pytest.fixture
def copie(tmp_path, monkeypatch):
    origine, copia = tmp_path / "origine", tmp_path / "copia"
    (origine / "frontend" / "src").mkdir(parents=True)
    (origine / "frontend" / "src" / "App.jsx").write_text("uno")
    (origine / ".gitignore").write_text("dist/\n")
    (origine / "pyproject.toml").write_text('dependencies = [\n  "numpy",\n]\n')
    _git(origine, "init", "-b", "main")
    _git(origine, "add", ".")
    _git(origine, "commit", "-m", "primo")
    _git(tmp_path, "clone", str(origine), str(copia))

    compilazioni = []

    def compila(radice):
        compilazioni.append(radice)
        dist = radice / "frontend" / "dist"
        dist.mkdir(exist_ok=True)
        (dist / "index.html").write_text("ui")

    monkeypatch.setattr(aggiorna, "_compila", compila)
    compila(copia)
    futuro = (copia / "frontend" / "src" / "App.jsx").stat().st_mtime + 1
    os.utime(copia / "frontend" / "dist" / "index.html", (futuro, futuro))
    compilazioni.clear()
    return origine, copia, compilazioni


def _novita(origine, file, testo):
    (origine / file).write_text(testo)
    _git(origine, "commit", "-am", "novita")


def test_gia_aggiornato(copie):
    _, copia, compilazioni = copie
    assert aggiorna.aggiorna(copia, lambda s: None) is False
    assert compilazioni == []


def test_scarica_e_ricompila_la_ui(copie):
    origine, copia, compilazioni = copie
    _novita(origine, "frontend/src/App.jsx", "due")
    vecchio = 1_000_000_000
    os.utime(copia / "frontend" / "dist" / "index.html", (vecchio, vecchio))
    detto = []
    assert aggiorna.aggiorna(copia, detto.append) is True
    assert (copia / "frontend" / "src" / "App.jsx").read_text() == "due"
    assert compilazioni == [copia]
    assert any("novita" in s for s in detto)


def test_dipendenze_cambiate_lo_dice(copie):
    origine, copia, _ = copie
    _novita(origine, "pyproject.toml", 'dependencies = [\n  "numpy",\n  "altro",\n]\n')
    detto = []
    aggiorna.aggiorna(copia, detto.append)
    assert any("uv tool install" in s for s in detto)


def test_modifiche_locali_non_si_perdono(copie):
    origine, copia, _ = copie
    _novita(origine, "frontend/src/App.jsx", "due")
    (copia / "frontend" / "src" / "App.jsx").write_text("mio")
    with pytest.raises(aggiorna.AggiornaError, match="git pull"):
        aggiorna.aggiorna(copia, lambda s: None)
    assert (copia / "frontend" / "src" / "App.jsx").read_text() == "mio"


def test_da_pypi_dice_il_comando(tmp_path):
    with pytest.raises(aggiorna.AggiornaError, match="uv tool upgrade vedit-mcp"):
        aggiorna.aggiorna(tmp_path)
