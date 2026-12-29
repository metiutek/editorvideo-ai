"""Chiavi colore: il fondale sparisce, il soggetto resta, e la regolazione si trova da sola."""

import subprocess

import pytest
from PIL import Image, ImageDraw, ImageFilter

from vedit import ffmpeg, nodi, render
from vedit import effects as fx
from vedit.store import EditError, Store

W, H = 640, 360


def ripresa(tmp_path, fondale, nome="r.mp4", rumore=6):
    """Un soggetto davanti a un fondale illuminato male, compresso come una ripresa vera (4:2:0)."""
    im = Image.new("RGB", (W, H), fondale)
    ombra = Image.new("L", (W, H), 0)
    ImageDraw.Draw(ombra).ellipse((-200, -160, 420, 420), fill=70)
    im = Image.composite(Image.new("RGB", (W, H), tuple(int(v * 0.72) for v in fondale)), im, ombra.filter(ImageFilter.GaussianBlur(90)))
    d = ImageDraw.Draw(im)
    d.ellipse((270, 70, 370, 190), fill=(205, 150, 120))
    d.rectangle((220, 185, 420, 360), fill=(200, 40, 50))
    im = im.filter(ImageFilter.GaussianBlur(1))
    png, out = tmp_path / "r.png", tmp_path / nome
    im.save(png)
    subprocess.run([ffmpeg.binary("ffmpeg"), "-v", "error", "-y", "-loop", "1", "-i", str(png), "-t", "1", "-r", "25",
                    "-vf", f"noise=alls={rumore}:allf=t,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p",
                    "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", str(out)], check=True)
    return out


def progetto(tmp_path, fondale, sotto="#3050ff"):
    s = Store.create("k", path=str(tmp_path / "p.json"), width=W, height=H, fps=25)
    s.add_color(sotto, start=0, duration=1)
    m = s.import_media([str(ripresa(tmp_path, fondale))])[0]
    return s, s.add_clip(m.id, track_id=s.add_track("video").id, start=0, duration=1)


def foto(project, tmp_path, t=0.4):
    f = tmp_path / "f.png"
    render.render_frame(project, t, str(f), W, use_proxy=False)
    return Image.open(f).convert("RGB")


def vicino(a, b, quanto):
    return max(abs(x - y) for x, y in zip(a, b)) <= quanto


FONDI = [(30, 60), (320, 30), (610, 200), (100, 330)]


@pytest.mark.parametrize("effetto,fondale", [("chromakey", (60, 175, 75)), ("chromakey", (40, 70, 200)),
                                             ("colorkey", (190, 190, 40)), ("lumakey", (250, 250, 250))])
def test_la_chiave_si_regola_da_sola(tmp_path, effetto, fondale):
    sotto = "#3050ff" if fondale[2] < 150 or effetto == "lumakey" else "#ff9020"
    s, c = progetto(tmp_path, fondale, sotto)
    r = s.auto_key(c.id, effect=effetto)
    assert "note" not in r
    im = foto(s.project, tmp_path)
    fondo = fx._rgb(sotto)
    for p in FONDI:
        assert vicino(im.getpixel(p), [v * 255 for v in fondo], 14), (p, im.getpixel(p), r)
    assert vicino(im.getpixel((320, 280)), (200, 40, 50), 16), (im.getpixel((320, 280)), r)
    assert vicino(im.getpixel((320, 130)), (205, 150, 120), 22), (im.getpixel((320, 130)), r)
    # aggiunta e regolata: un annulla solo
    s.undo()
    assert not s.clip_or_die(c.id)[1].effects


def test_nessun_alone_verde_attorno_al_soggetto(tmp_path):
    s, c = progetto(tmp_path, (60, 175, 75), "#808080")
    s.auto_key(c.id)
    im = foto(s.project, tmp_path)
    for x in range(200, 440):
        r, g, b = im.getpixel((x, 300))
        assert g <= max(r, b) + 14, (x, (r, g, b))


def test_il_colore_si_indica_col_dito(tmp_path):
    s, c = progetto(tmp_path, (60, 175, 75))
    r = s.auto_key(c.id, effect="colorkey", point=[0.5, 0.8])       # la maglia rossa
    im = foto(s.project, tmp_path)
    assert vicino(im.getpixel((320, 280)), (48, 80, 255), 14), r
    assert vicino(im.getpixel((610, 200)), (60, 175, 75), 14)
    s.auto_key(c.id, index=0, point=[0.95, 0.5])                    # rimisurata sul verde
    assert vicino(foto(s.project, tmp_path).getpixel((610, 200)), (48, 80, 255), 14)


def test_chroma_key_su_un_rosso_indicato_lascia_stare_pelle_e_verde(tmp_path):
    s, c = progetto(tmp_path, (60, 175, 75))
    r = s.auto_key(c.id, point=[0.5, 0.8])
    im = foto(s.project, tmp_path)
    assert vicino(im.getpixel((320, 280)), (48, 80, 255), 14), r
    assert vicino(im.getpixel((610, 200)), (60, 175, 75), 14), (im.getpixel((610, 200)), r)
    assert vicino(im.getpixel((320, 130)), (205, 150, 120), 30), (im.getpixel((320, 130)), r)


def test_senza_fondale_lo_dice(tmp_path):
    s, c = progetto(tmp_path, (120, 120, 118))
    r = s.auto_key(c.id)
    assert "click the colour" in r["note"] and r["index"] == 0
    with pytest.raises(EditError, match="click the colour"):
        s.auto_key(c.id, index=0)
    s.add_effect(c.id, "blur")
    with pytest.raises(EditError, match="not a key"):
        s.auto_key(c.id, index=1)


def test_due_chiavi_in_fila_si_sommano(tmp_path):
    """I filtri di ffmpeg riscrivono l'alpha: la seconda chiave riportava indietro cio' che toglieva la prima."""
    s, c = progetto(tmp_path, (60, 175, 75))
    s.auto_key(c.id)
    s.auto_key(c.id, effect="colorkey", point=[0.5, 0.8])
    im = foto(s.project, tmp_path)
    for p in [(610, 200), (320, 280)]:
        assert vicino(im.getpixel(p), (48, 80, 255), 14), (p, im.getpixel(p))
    assert vicino(im.getpixel((320, 130)), (205, 150, 120), 22)


def test_le_bande_di_una_ripresa_piu_stretta_restano_trasparenti(tmp_path):
    s, c = progetto(tmp_path, (60, 175, 75))
    s.set_settings(width=960, height=360)
    s.auto_key(c.id)
    f = tmp_path / "b.png"
    render.render_frame(s.project, 0.4, str(f), 960, use_proxy=False)
    assert vicino(Image.open(f).convert("RGB").getpixel((40, 180)), (48, 80, 255), 8)


def test_la_maschera_si_guarda_e_si_rifinisce(tmp_path):
    s, c = progetto(tmp_path, (60, 175, 75))
    s.auto_key(c.id)
    vedi = lambda: foto(nodi.fino_a(s.project, f"a:{c.id}:1"), tmp_path).convert("L")  # noqa: E731
    m = vedi()
    assert m.getpixel((40, 60)) < 12 and m.getpixel((320, 280)) > 243
    largo = sum(1 for x in range(W) if m.getpixel((x, 300)) > 128)
    s.update_effect(c.id, 0, {"shrink": 6})
    stretta = vedi()
    assert largo - 16 <= sum(1 for x in range(W) if stretta.getpixel((x, 300)) > 128) <= largo - 8
    with pytest.raises((EditError, KeyError, ValueError)):
        s.add_effect(c.id, "_alpha")


def test_ogni_voce_del_browser_ha_la_sua_miniatura():
    """Una voce nuova senza immagine mostra solo un'icona: python scripts/miniature.py --solo <nome>."""
    from pathlib import Path

    from vedit import blocchi, particelle, presets

    dove = Path(__file__).resolve().parents[1] / "frontend" / "public" / "miniature"
    voci = [("effect", n) for n, d in fx.EFFECTS.items() if d.kind == "video"] + [("preset", p["id"]) for p in presets.LOOKS]
    voci += [("particles", k) for k in particelle.KINDS] + [("block", k) for k in blocchi.BLOCCHI]
    assert not [f"{a}/{b}" for a, b in voci if not (dove / a / f"{b}.jpg").exists()]


def test_un_motore_nuovo_non_riusa_i_fotogrammi_di_prima(tmp_path, monkeypatch):
    from vedit import api, monitor

    s = Store.create("m", path=str(tmp_path / "p.json"))
    s.add_color("#ff0000", start=0, duration=1)
    monkeypatch.setattr(api.S, "store", s)
    monkeypatch.setattr(api.S, "_rev_cache", None)
    prima = api.S.revision(), monitor.impronta(s.project, "video", 0, 1)
    monkeypatch.setattr(monitor, "motore", lambda: "altro")
    monkeypatch.setattr(api.S, "_rev_cache", None)
    dopo = api.S.revision(), monitor.impronta(s.project, "video", 0, 1)
    assert prima[0] != dopo[0] and prima[1] != dopo[1]


SENZA_COLORE = [n for n, d in fx.EFFECTS.items() if d.kind == "video" and n not in {
    # il colore e' il loro mestiere, o disegnano sopra
    "grade", "color", "exposure", "levels", "curves", "whitebalance", "autowhite", "temperature", "colorbalance", "hue",
    "hsl", "vibrance", "tint", "lut", "colormatch", "channels", "chromakey", "colorkey", "lumakey", "sky_key", "mask_box"}]


@pytest.mark.parametrize("nome", SENZA_COLORE)
def test_chi_non_parla_di_colore_non_cambia_la_tinta(nome, tmp_path):
    """Il glow fondeva in YUV e tingeva tutto di magenta: girava, e nessuna prova guardava il colore."""
    s = Store.create("t", path=str(tmp_path / "p.json"), width=320, height=180, fps=25)
    for i, tinta in enumerate(("#707070", "#a05030")):
        s.add_effect(s.add_color(tinta, start=i, duration=1).id, nome)
    for t, tinta in ((0.5, (112, 112, 112)), (1.5, (160, 80, 48))):
        f = tmp_path / "f.png"
        render.render_frame(s.project, t, str(f), 320, use_proxy=False)
        px = Image.open(f).convert("RGB").crop((60, 40, 260, 140)).resize((1, 1), Image.BOX).getpixel((0, 0))
        # piu' chiaro o piu' scuro si': conta che i rapporti fra i canali non si girino
        assert sorted(range(3), key=lambda i: -px[i]) == [0, 1, 2] or max(px) - min(px) <= 6, (nome, tinta, px)
        if tinta[0] == tinta[2]:
            assert max(px) - min(px) <= 6, (nome, px)


@pytest.mark.slow
@pytest.mark.parametrize("nome", sorted(n for n, d in fx.EFFECTS.items() if d.kind == "video"))
def test_ogni_effetto_e_un_nodo_che_funziona(nome, tmp_path):
    """Dosato a zero non cambia niente; con una maschera, fuori dalla forma non cambia niente."""
    from test_effects import PARAMS, _identity_cube

    s = Store.create("n", path=str(tmp_path / "p.json"), width=W, height=H, fps=25)
    m = s.import_media([str(ripresa(tmp_path, (60, 175, 75), rumore=0))])[0]
    c = s.add_clip(m.id, start=0, duration=1)
    par = dict(PARAMS.get(nome, {}))
    if nome == "lut":
        par["file"] = _identity_cube(tmp_path / "id.cube")
    nodo = lambda n: foto(nodi.fino_a(s.project, f"c:{c.id}:{n}"), tmp_path)  # noqa: E731
    prima = nodo(0)
    s.add_effect(c.id, nome, par)
    nodo(1)
    s.update_effect(c.id, 0, mix=0)
    assert max(v for p in FONDI for v in map(lambda a, b: abs(a - b), prima.getpixel(p), nodo(1).getpixel(p))) <= 3
    s.update_effect(c.id, 0, mix=0.5, mask={"shape": "rectangle", "x": 240, "y": 100, "w": 160, "h": 160, "feather": 0})
    dopo = nodo(1)
    for p in FONDI:
        assert vicino(prima.getpixel(p), dopo.getpixel(p), 4), (nome, p, prima.getpixel(p), dopo.getpixel(p))
