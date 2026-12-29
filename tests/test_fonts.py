"""I font dei titoli: gli stessi nell'elenco, nel browser, nel render e nelle grafiche html."""

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from vedit import api as api_mod
from vedit import captions, fonts, htmlclip
from vedit.store import EditError, Store


@pytest.fixture(autouse=True)
def _cartella(tmp_path, monkeypatch):
    monkeypatch.setenv("VEDIT_FONT", str(tmp_path / "miei"))
    monkeypatch.setattr(fonts, "_cartelle_sistema", list)      # i font della macchina cambiano: qui no
    monkeypatch.setattr(fonts, "_catalogo", None)
    prima = fonts.preferenze()
    yield
    fonts.imposta(**prima)
    fonts._catalogo = None


def test_ogni_font_incluso_si_apre_e_ha_la_licenza():
    voci = json.loads((fonts.CARTELLA / "elenco.json").read_text(encoding="utf-8"))
    assert len(voci) >= 30 and {v["categoria"] for v in voci} == set(fonts.CATEGORIE)
    nominati = {f for v in voci for f in v["file"].values()}
    assert nominati == {f.name for f in fonts.CARTELLA.glob("*.ttf")}
    for v in voci:
        assert (fonts.CARTELLA / "licenze" / f"{v['famiglia'].replace(' ', '')}.txt").stat().st_size > 1000
        assert v["licenza"] in ("OFL-1.1", "Apache-2.0")
    assert all(fonts._leggi(fonts.CARTELLA / f) for f in nominati)


def test_un_nome_trova_il_suo_file():
    assert fonts.trova("Montserrat Black").endswith("Montserrat-900.ttf")
    assert fonts.trova("montserrat-black").endswith("Montserrat-900.ttf")
    assert fonts.trova("Montserrat").endswith("Montserrat-500.ttf")
    assert fonts.trova("Montserrat Light").endswith("Montserrat-500.ttf")
    assert fonts.trova("Playfair Display Italic").endswith("PlayfairDisplay-400i.ttf")
    assert fonts.trova("Non Esiste") is None and fonts.trova("") is None
    for v in fonts.elenco():
        for s in v["stili"]:
            assert fonts.trova(s["nome"]) == fonts.file_di(s["id"]), s["nome"]


def test_titolo_nuovo_ha_il_predefinito_e_gli_stili_si_applicano():
    s = Store.create()
    assert s.add_text("ciao").text.font == fonts.PREDEFINITO
    fonts.imposta(predefinito="Anton")
    assert s.add_text("ciao").text.font == "Anton"
    c = s.add_text("ciao", look="yellow", font_size=128, color="#00ff00")
    assert (c.text.font, c.text.border_width, c.text.color) == ("Anton", 10, "#00ff00"), "cio' che si chiede a parte vince"
    s.set_text(c.id, look="clean")
    assert c.text.border_width == 0 and c.text.font == "Montserrat Bold" and c.text.text == "ciao"
    s.undo()
    assert s.clip_or_die(c.id)[1].text.border_width == 10
    with pytest.raises(EditError, match="not found.*similar: Montserrat"):
        s.set_text(c.id, font="Montserat")
    with pytest.raises(EditError, match="allowed: clean"):
        s.set_text(c.id, look="boh")


def test_aggiungere_un_font(tmp_path):
    ttf = tmp_path / "x.ttf"
    ttf.write_bytes((fonts.CARTELLA / "Anton-400.ttf").read_bytes())
    fonts.installa(str(ttf))
    assert (tmp_path / "miei" / "x.ttf").is_file()
    assert fonts._metti("../../fuori.ttf", ttf.read_bytes()) and not (tmp_path.parent / "fuori.ttf").exists()
    for dati, dice in ((b"wOF2xxxx", "ttf or .otf version"), (b"<html>", "not a font"), (b"\0\1\0\0" + b"x" * 50, "cannot be read")):
        with pytest.raises(fonts.FontError, match=dice):
            fonts._metti("a.ttf", dati)
    assert not list((tmp_path / "miei").glob("~*")), "niente resti"
    with pytest.raises(fonts.FontError):
        fonts.installa("http://127.0.0.1:1/x.ttf")


def test_grafiche_html_col_font_dentro():
    assert fonts.css_usati("<b style=\"font-family:'Bebas Neue'\">x</b>").count("@font-face") == 1
    assert "@font-face" not in fonts.css_usati("<b>x</b>")
    doc = htmlclip.compose("<html><head></head><body style='font-family:Anton'>x</body></html>", 30)
    assert "font-family:'Anton'" in doc and "base64," in doc


def test_api(tmp_path):
    with TestClient(api_mod.app) as c:
        d = c.get("/api/fonts").json()
        assert len(d["stili"]) == len(fonts.STILI) and d["preferenze"]["predefinito"]
        assert "file" not in json.dumps(d["famiglie"][0]), "i percorsi restano sul server"
        r = c.get(f"/api/font/{d['famiglie'][0]['stili'][0]['id']}")
        assert r.status_code == 200 and r.content[:4] == b"\0\1\0\0"
        assert c.get("/api/font/boh").status_code == 404
        assert c.post("/api/fonts/preferenze", json={"preferiti": ["Anton"]}).json()["preferiti"] == ["Anton"]
        assert c.post("/api/fonts/preferenze", json={"predefinito": "Nope Nope"}).status_code == 400
        assert c.post("/api/fonts/carica", files={"file": ("a.ttf", b"no")}).status_code == 400


def _inchiostro(s, tmp_path, t=0.5):
    """Larghezza della scritta e quanti pixel accende."""
    from PIL import Image

    from vedit import render

    f = tmp_path / "f.png"
    render.render_frame(s.project, t, str(f), 1280)
    im = Image.open(f).convert("L").point(lambda v: 255 if v > 60 else 0)
    box = im.getbbox()
    return box[2] - box[0], im.histogram()[255]


@pytest.mark.slow
def test_il_render_usa_quel_font(tmp_path):
    from PIL import Image, ImageDraw, ImageFont

    for nome in ("Montserrat Black", "Bebas Neue", "Pacifico"):
        s = Store.create()
        s.add_text("Hamburg", duration=1, font=nome, font_size=120)
        im = Image.new("L", (1280, 300))
        ImageDraw.Draw(im).text((100, 60), "Hamburg", 255, ImageFont.truetype(fonts.trova(nome), 80))
        box = im.point(lambda v: 255 if v > 60 else 0).getbbox()
        assert _inchiostro(s, tmp_path)[0] == pytest.approx(box[2] - box[0], rel=0.05), nome


@pytest.mark.slow
def test_i_sottotitoli_usano_quel_font(tmp_path):
    misure = {}
    for nome in ("Montserrat Black", "Montserrat Medium", "Bebas Neue"):
        fam, grassetto = fonts.per_sottotitoli(nome)
        assert fonts.cartella_per(fam) == str(fonts.CARTELLA), nome
        f = tmp_path / f"{nome}.ass"
        captions.write(str(f), [{"start": 0, "end": 2, "text": "Hamburg", "words": []}], "ass",
                       style=captions.CaptionStyle(font=fam, bold=grassetto, size=120, outline=0), karaoke=False, width=1920, height=1080)
        s = Store.create()
        c = s.add_color("black", duration=2)
        s.add_effect(c.id, "subtitles", {"file": str(f)})
        misure[nome] = _inchiostro(s, tmp_path)
    assert misure["Montserrat Black"][1] > misure["Montserrat Medium"][1] * 1.5
    assert misure["Bebas Neue"][0] < misure["Montserrat Medium"][0] * 0.8
