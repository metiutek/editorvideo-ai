"""Maschera e dosaggio degli effetti, posto nella catena, e cio' che esce da un nodo."""

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from vedit import api, blocchi, nodi, render
from vedit.model import Project
from vedit.store import EditError, Store


@pytest.fixture
def st(tmp_path):
    s = Store.create("p", path=str(tmp_path / "p.json"), width=640, height=360, fps=25)
    return s


def colori(project, t, tmp_path, *punti):
    f = tmp_path / "f.png"
    render.render_frame(project, t, str(f), 640, use_proxy=False)
    im = Image.open(f).convert("RGB")
    return [im.getpixel(p) for p in punti]


def grigia(st, colore="#808080"):
    return st.add_color(colore, start=0, duration=2)


def test_la_maschera_ferma_l_effetto_fuori_dalla_forma(st, tmp_path):
    c = grigia(st)
    st.add_effect(c.id, "exposure", {"exposure": 1.5}, mask={"shape": "rectangle", "x": 0, "y": 0, "w": 320, "h": 360, "feather": 0})
    dentro, fuori = colori(st.project, 0.5, tmp_path, (100, 180), (500, 180))
    assert dentro[0] > 170 and abs(fuori[0] - 128) <= 3
    st.update_effect(c.id, 0, mask={"invert": True})
    dentro, fuori = colori(st.project, 0.5, tmp_path, (100, 180), (500, 180))
    assert abs(dentro[0] - 128) <= 3 and fuori[0] > 170


def test_il_dosaggio_sta_a_meta_strada(st, tmp_path):
    c = grigia(st)
    st.add_effect(c.id, "exposure", {"exposure": 1.5})
    pieno = colori(st.project, 0.5, tmp_path, (300, 180))[0][0]
    st.update_effect(c.id, 0, mix=0.5)
    meta = colori(st.project, 0.5, tmp_path, (300, 180))[0][0]
    st.update_effect(c.id, 0, mix=0)
    zero = colori(st.project, 0.5, tmp_path, (300, 180))[0][0]
    assert abs(meta - (pieno + 128) / 2) <= 4 and abs(zero - 128) <= 2


def test_una_chiave_mascherata_buca_solo_dentro(st, tmp_path):
    st.add_color("#0000ff", start=0, duration=2)
    sopra = st.add_color("#00ff00", track_id=st.add_track("video").id, start=0, duration=2)
    st.add_effect(sopra.id, "chromakey", {"color": "#00ff00"}, mask={"shape": "rectangle", "x": 0, "y": 0, "w": 320, "h": 360, "feather": 0})
    dentro, fuori = colori(st.project, 0.5, tmp_path, (100, 180), (500, 180))
    assert dentro[2] > 200 and dentro[1] < 60
    assert fuori[1] > 200 and fuori[2] < 60


def test_maschera_e_dosaggio_si_salvano_e_si_tolgono(st):
    c = grigia(st)
    st.add_effect(c.id, "blur")
    st.update_effect(c.id, 0, mask={"w": 100}, mix=0.4)
    e = Project.from_obj(st.project.to_dict()).tracks[0].clips[0].effects[0]
    assert (e.mask["w"], e.mask["shape"], e.mix) == (100, "ellipse", 0.4)
    st.update_effect(c.id, 0, mask={"x": 50})
    assert st.project.tracks[0].clips[0].effects[0].mask["w"] == 100
    st.update_effect(c.id, 0, mask=False)
    assert st.project.tracks[0].clips[0].effects[0].mask is None
    for male in ({"mask": {"shape": "stella"}}, {"mask": {"boh": 1}}, {"mix": 2}):
        with pytest.raises((EditError, ValueError)):
            st.update_effect(c.id, 0, **male)


def test_posto_nella_catena_e_passaggio_a_un_altra_clip(st):
    a, b = grigia(st), st.add_color("#ffffff", start=2, duration=2)
    st.add_effect(a.id, "blur")
    st.add_effect(a.id, "sharpen", index=0)
    assert [e.type for e in st.clip_or_die(a.id)[1].effects] == ["sharpen", "blur"]
    st.update_effect(a.id, 0, mix=0.3)
    st.transfer_effect(a.id, 0, b.id, 0)
    assert [e.type for e in st.clip_or_die(a.id)[1].effects] == ["blur"]
    assert st.clip_or_die(b.id)[1].effects[0].mix == 0.3
    st.transfer_effect(b.id, 0, None)
    assert st.project.master.effects[0].type == "sharpen"
    st.undo()
    assert st.clip_or_die(b.id)[1].effects and not st.project.master.effects


def test_dal_nodo_esce_solo_cio_che_c_e_fin_li(st, tmp_path):
    sotto = grigia(st)
    st.add_effect(sotto.id, "exposure", {"exposure": 1.5})
    sopra = st.add_color("#ff0000", track_id=st.add_track("video").id, start=0, duration=2)
    st.set_transform(sopra.id, scale=0.5)
    st.add_effect(None, "color", {"saturation": 0})
    p = st.project
    centro, lato = (320, 180), (40, 40)
    assert abs(colori(nodi.fino_a(p, f"c:{sotto.id}:0"), 0.5, tmp_path, centro)[0][0] - 128) <= 3
    assert colori(nodi.fino_a(p, f"c:{sotto.id}:1"), 0.5, tmp_path, centro)[0][0] > 170
    assert colori(nodi.fino_a(p, f"c:{sopra.id}:0"), 0.5, tmp_path, lato)[0][0] > 200      # senza scala
    assert max(colori(nodi.fino_a(p, f"t:{sopra.id}"), 0.5, tmp_path, lato)[0]) < 20       # rimpicciolita, sul nero
    r, v, _ = colori(nodi.fino_a(p, f"m:{sopra.id}"), 0.5, tmp_path, centro)[0]
    assert r > 200 and v < 40
    r, v, _ = colori(nodi.fino_a(p, "u:1"), 0.5, tmp_path, centro)[0]
    assert abs(r - v) <= 4
    assert len(p.master.effects) == 1 and len(sotto.effects) == 1      # il progetto non si tocca
    for male in ("boh", "c:nessuna:1", "c", "c:x"):
        with pytest.raises(ValueError):
            nodi.fino_a(p, male)


def test_il_livello_di_regolazione_e_un_nodo_del_tronco(st, tmp_path):
    grigia(st)
    r = st.add_adjustment(0, 2, effects=[{"type": "exposure", "params": {"exposure": 1.5}}])
    assert abs(colori(nodi.fino_a(st.project, f"m:{r.id}:0"), 0.5, tmp_path, (300, 180))[0][0] - 128) <= 3
    assert colori(nodi.fino_a(st.project, f"m:{r.id}:1"), 0.5, tmp_path, (300, 180))[0][0] > 170


def test_le_miniature_a_monte_non_si_rifanno(st):
    c = grigia(st)
    st.add_effect(c.id, "blur")
    st.add_effect(c.id, "sharpen")
    api.attach(st)
    fatte = []
    vero = render.render_frame
    with pytest.MonkeyPatch.context() as mp:
        mp.setattr(render, "render_frame", lambda *a, **k: fatte.append(1) or vero(*a, **k))
        with TestClient(api.app) as http:
            chiedi = lambda nodo: http.get("/api/frame", params={"nodo": nodo, "t": 0.5, "width": 192}).status_code
            assert chiedi(f"c:{c.id}:1") == chiedi(f"c:{c.id}:2") == 200
            n = len(fatte)
            st.update_effect(c.id, 1, {"amount": 2})
            assert chiedi(f"c:{c.id}:1") == 200 and len(fatte) == n
            assert chiedi(f"c:{c.id}:2") == 200 and len(fatte) == n + 1
            assert chiedi("c:nessuna:1") == 404


def test_una_grafica_si_cambia_dopo_averla_messa(st):
    c = st.add_block("title", {"titolo": "Prima </script>"}, start=0)
    assert blocchi.parametri(c.html) == {"block": "title", "vars": {"titolo": "Prima </script>"}}
    st.set_block(c.id, {"titolo": "Dopo", "colore": "#ff0000"})
    assert "Dopo" in c.html and "Prima" not in c.html
    st.set_block(c.id, {"colore": None})
    assert blocchi.parametri(c.html)["vars"] == {"titolo": "Dopo"}
    with pytest.raises(EditError):
        st.set_block(c.id, {"boh": 1})
    with pytest.raises(EditError):
        st.set_block(st.add_html("<p>x</p>", start=5, duration=1).id, {"titolo": "x"})
