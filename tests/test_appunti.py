"""Appunti, piu' clip insieme, tratti e marker: le operazioni dietro le scorciatoie.

Ogni gesto e' un solo undo, le clip collegate restano insieme e incollare non
copre mai cio' che c'e' gia'.
"""

import json
import time

import pytest

from vedit.store import EditError, Store


@pytest.fixture
def s(assets):
    st = Store.create("t", "720p")
    m = st.import_media([assets["red"]])[0]
    st.ids = [st.add_clip(m.id, duration=1.0, in_=i).id for i in range(3)]
    return st


def _tempi(st, i=0):
    return [(round(c.start, 3), round(c.duration, 3)) for c in st.project.tracks[i].clips]


def _tutte(st):
    return [c for t in st.project.tracks for c in t.clips]


# ---- copia e incolla -------------------------------------------------------

def test_copiare_non_tocca_il_progetto(s):
    prima, passi = s.project.to_dict(), len(s._undo)
    pacco = s.copy_clips([s.ids[0]])
    assert s.project.to_dict() == prima and len(s._undo) == passi
    json.dumps(pacco)      # viaggia fra browser e server


def test_incollare_in_coda_tiene_effetti_e_id_nuovi(s):
    s.add_effect(s.ids[0], "blur", {"sigma": 4})
    passi = len(s._undo)
    nuovi = s.paste_clips(s.copy_clips([s.ids[0]]), 3.0)
    assert _tempi(s) == [(0, 1), (1, 1), (2, 1), (3, 1)]
    c = s.clip_or_die(nuovi[0])[1]
    assert c.id not in s.ids and c.effects[0].params["sigma"] == 4
    c.effects[0].params["sigma"] = 9       # la copia non e' la stessa lista
    assert s.clip_or_die(s.ids[0])[1].effects[0].params["sigma"] == 4
    assert len(s._undo) == passi + 1


def test_incollare_sul_pieno_non_copre_niente(s):
    s.paste_clips(s.copy_clips([s.ids[0]]), 1.5)
    assert _tempi(s) == [(0, 1), (1, 1), (2, 1)]
    video = [t for t in s.project.tracks if t.kind == "video"]
    assert [round(c.start, 3) for t in video[1:] for c in t.clips] == [1.5]


def test_incollare_inserendo_fa_largo(s):
    s.paste_clips(s.copy_clips([s.ids[0]]), 1.5, insert=True)
    assert _tempi(s) == [(0, 1), (1, .5), (1.5, 1), (2.5, .5), (3, 1)]


def test_tagliare_e_incollare(s):
    pacco = s.copy_clips([s.ids[1]])
    s.remove_clips([s.ids[1]])
    s.paste_clips(pacco, 1.0)
    assert _tempi(s) == [(0, 1), (1, 1), (2, 1)]


def test_incollare_in_un_altro_progetto_porta_il_media(s, assets):
    altro = Store.create("b", "720p")
    altro.paste_clips(s.copy_clips([s.ids[0]]), 0)
    altro.paste_clips(s.copy_clips([s.ids[1]]), 1)
    assert len(altro.project.media) == 1
    assert _tutte(altro)[0].media == altro.project.media[0].id


def test_coppia_collegata_si_copia_intera_con_un_gruppo_suo(assets):
    st = Store.create("t", "720p")
    m = st.import_media([assets["red"]])[0]
    v = st.add_clip(m.id, start=0, duration=1, audio_collegato=True)
    nuovi = st.duplicate_clips([v.id])
    a, b = (st.clip_or_die(i)[1] for i in nuovi)
    assert a.link == b.link not in ("", v.link)
    assert a.start == b.start == 1


@pytest.mark.parametrize("pacco", [None, {}, {"clips": []}, {"clips": [{"kind": "video"}]},
                                   {"clips": [{"kind": "boh", "clip": {"type": "color"}}]},
                                   {"clips": ["x"]}])
def test_appunti_rovinati_si_rifiutano_senza_danni(s, pacco):
    prima = s.project.to_dict()
    with pytest.raises(EditError):
        s.paste_clips(pacco, 0)
    assert s.project.to_dict() == prima


def test_file_sparito_non_lascia_mezza_incollata(s, assets):
    pacco = s.copy_clips([s.ids[0]])
    pacco["media"][0]["path"] = "Z:/sparito.mp4"
    altro = Store.create("b", "720p")
    prima = altro.project.to_dict()
    with pytest.raises(EditError, match="gone"):
        altro.paste_clips(pacco, 0)
    assert altro.project.to_dict() == prima


# ---- attributi -------------------------------------------------------------

def test_incollare_attributi_lascia_contenuto_e_tempi(s):
    a, b, _ = s.ids
    s.set_transform(a, scale=1.5)
    s.add_effect(a, "blur", {"sigma": 3})
    s.set_audio(a, gain_db=-6)
    s.paste_attributes(a, [b])
    c = s.clip_or_die(b)[1]
    assert (c.transform.scale, c.effects[0].type, c.audio.gain_db) == (1.5, "blur", -6)
    assert (c.start, c.in_, c.duration) == (1, 1, 1)


def test_attributi_scelti_e_testo_senza_parole(s):
    t1 = s.add_text("uno", start=0, duration=1, font_size=90)
    t2 = s.add_text("due", start=2, duration=1)
    s.set_transform(t1.id, x=50)
    s.paste_attributes(t1.id, [t2.id], ["text"])
    assert (t2.text.text, t2.text.font_size) == ("due", 90)
    assert s.clip_or_die(t2.id)[1].transform.x == 0
    with pytest.raises(EditError, match="unknown"):
        s.paste_attributes(t1.id, [t2.id], ["colore"])


def test_effetti_video_non_finiscono_su_una_clip_audio(s, assets):
    s.add_effect(s.ids[0], "blur", {"sigma": 3})
    m = s.import_media([assets["tone"]])[0] if "tone" in assets else s.project.media[0]
    audio = s.add_track("audio")
    c = s.add_clip(m.id, audio.id, 0, duration=1)
    s.paste_attributes(s.ids[0], [c.id])
    assert c.effects == []


# ---- piu' clip -------------------------------------------------------------

def test_eliminare_piu_clip_con_ripple(s):
    passi = len(s._undo)
    s.remove_clips([s.ids[0], s.ids[1]], ripple=True)
    assert _tempi(s) == [(0, 1)] and len(s._undo) == passi + 1


def test_spostare_insieme_si_ferma_a_zero(s):
    s.move_clips(s.ids[1:], 2)
    assert _tempi(s) == [(0, 1), (3, 1), (4, 1)]
    s.move_clips(s.ids[1:], -10)
    assert _tempi(s) == [(0, 1), (0, 1), (1, 1)]


def test_spostare_di_traccia(s):
    s.add_track("video")
    s.move_clips([s.ids[0]], 0, layers=1)
    video = [t for t in s.project.tracks if t.kind == "video"]
    assert [c.id for c in video[1].clips] == [s.ids[0]]
    with pytest.raises(EditError, match="no track"):
        s.move_clips([s.ids[0]], 0, layers=1)


def test_una_traccia_bloccata_ferma_tutto(s):
    altra = s.add_track("video")
    c = s.add_color("red", altra.id, 0, 1)
    s.set_track(altra.id, locked=True)
    prima = s.project.to_dict()
    with pytest.raises(EditError, match="locked"):
        s.remove_clips([s.ids[0], c.id])
    assert s.project.to_dict() == prima


def test_tagliare_tutte_le_tracce(assets):
    st = Store.create("t", "720p")
    m = st.import_media([assets["red"]])[0]
    st.add_clip(m.id, start=0, duration=2, audio_collegato=True)
    st.add_text("ciao", start=0, duration=2)
    st.split_at(1.0)
    assert len(_tutte(st)) == 6 and all(c.duration == 1 for c in _tutte(st))
    with pytest.raises(EditError):
        st.split_at(1.0)


def test_spegnere_e_collegare(assets):
    st = Store.create("t", "720p")
    m = st.import_media([assets["red"]])[0]
    v = st.add_clip(m.id, start=0, duration=2, audio_collegato=True)
    ids = st.unlink_clip(v.id)
    st.enable_clips([v.id], False)
    assert [c.enabled for c in _tutte(st)].count(False) == 1
    st.link_clips(ids)
    st.enable_clips([v.id], True)
    assert all(c.enabled for c in _tutte(st))
    st.unlink_clip(v.id)
    st.move_clip(v.id, 1)
    with pytest.raises(EditError, match="in sync"):
        st.link_clips(ids)


# ---- tratti e marker -------------------------------------------------------

def test_estrarre_un_tratto_chiude_il_buco(s):
    assert s.remove_range(0.5, 1.5) == 2
    assert _tempi(s) == [(0, .5), (.5, .5), (1, 1)]


def test_sollevare_un_tratto_lascia_il_vuoto(s):
    s.remove_range(0.5, 1.5, ripple=False)
    assert _tempi(s) == [(0, .5), (1.5, .5), (2, 1)]
    with pytest.raises(EditError, match="empty"):
        s.remove_range(1, 1)


def test_marker_nel_documento_completo_e_annullabili(s):
    m = s.add_marker(1.234, "qui")
    assert s.summary("full")["markers"][0]["note"] == "qui"
    assert "markers" not in s.summary()
    s.set_marker(m["id"], note="altro")
    assert s.project.markers[0].note == "altro"
    s.remove_marker(m["id"])
    assert not s.project.markers
    s.undo()
    assert len(s.project.markers) == 1


def test_marker_colore_durata_e_spostamento(s):
    m = s.add_marker(1, "buio", kind="problema")
    assert m["color"] == "#E5534B"                      # ogni tipo nasce col suo colore
    assert s.add_marker(2, color="#112233")["color"] == "#112233"
    s.set_marker(m["id"], t=1.5, color="#57AB5A", duration=2)
    k = next(x for x in s.project.markers if x.id == m["id"])
    assert (k.t, k.color, k.duration, k.note) == (1.5, "#57AB5A", 2.0, "buio")
    with pytest.raises(EditError, match="colour"):
        s.set_marker(m["id"], color="red;x")
    with pytest.raises(ValueError, match="colour"):
        s.add_marker(3, color="rosso")


def test_il_nome_del_titolo_segue_il_testo_finche_non_lo_si_cambia(s):
    c = s.add_text("Ciao", start=0, duration=1)
    s.set_text(c.id, text="Buongiorno")
    assert s.project.find_clip(c.id)[1].name == "Buongiorno"
    s.project.find_clip(c.id)[1].name = "titolo di testa"
    s.set_text(c.id, text="Altro")
    assert s.project.find_clip(c.id)[1].name == "titolo di testa"


# ---- API -------------------------------------------------------------------

def test_annullare_un_export_ferma_ffmpeg_e_toglie_il_mezzo_file(s, tmp_path, monkeypatch):
    from fastapi.testclient import TestClient

    from vedit import api, render

    out = tmp_path / "o.mp4"

    def finto(project, opts, on_progress=None):
        out.write_bytes(b"meta'")
        for i in range(400):
            on_progress({"percent": i / 4, "seconds": i, "duration": 400, "elapsed": 0})
            time.sleep(0.01)
        raise AssertionError("mai fermato")

    monkeypatch.setattr(render, "render", finto)
    monkeypatch.setattr(api.S, "store", s)
    c = TestClient(api.app, base_url="http://127.0.0.1")
    job = c.post("/api/render", json={"output": str(out)}).json()
    c.delete(f"/api/render/{job['id']}")
    for _ in range(200):
        stato = c.get(f"/api/render/{job['id']}").json()["state"]
        if stato != "running":
            break
        time.sleep(0.02)
    assert stato == "cancelled" and not out.exists()


def test_chi_ferma_il_render_chiude_il_processo(monkeypatch):
    from vedit import ffmpeg, render

    class Proc:
        stdout = iter(["out_time_us=500000\n"] * 3)
        ucciso = False

        def kill(self):
            self.ucciso = True

        def wait(self):
            return 1

    p = Proc()
    monkeypatch.setattr(ffmpeg, "popen", lambda args: p)

    def basta(info):
        raise render.Annullato

    with pytest.raises(render.Annullato):
        render._run_pass(["x"], 1.0, basta, 0.0)
    assert p.ucciso
