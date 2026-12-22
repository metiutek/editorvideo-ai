"""Colore e audio professionali: si guarda cosa esce, non solo che esca."""

import asyncio
import json
import math
import subprocess
import wave

import numpy as np
import pytest
from PIL import Image

from vedit import colore, ffmpeg, graph, render
from vedit import effects as fx
from vedit.model import Effect
from vedit.store import EditError, Store


def _ff(*a):
    subprocess.run([ffmpeg.binary("ffmpeg"), "-v", "error", "-y", *map(str, a)], check=True)


def _pixel(s, tmp_path, *punti, t=0.2):
    f = render.render_frame(s.project, t, str(tmp_path / "f.png"))
    im = Image.open(f).convert("RGB")
    return [im.getpixel(p) for p in punti]


@pytest.fixture
def s():
    st = Store.create("g", width=320, height=180, fps=25)
    st.add_track("video")
    return st


# ---- la scienza ------------------------------------------------------------

@pytest.mark.parametrize("nome, codice", [
    # valore pubblicato dal produttore per il cartoncino grigio al 18%
    ("slog3", 420 / 1023), ("vlog", 433 / 1023), ("flog2", 400 / 1023), ("nlog", 372 / 1023),
    ("logc3", 0.391), ("clog3", 0.343), ("applelog", 0.488)])
def test_il_grigio_medio_di_ogni_camera(nome, codice):
    assert float(colore.LOG[nome][1](np.array(codice))) == pytest.approx(0.18, abs=0.002)
    # e un grigio resta grigio anche dopo il cambio di primarie, sempre crescente
    v = colore.applica(np.linspace(0, 1, 60)[:, None].repeat(3, 1), {"input": nome})
    assert np.ptp(v, axis=1).max() < 0.01 and (np.diff(v[:, 0]) >= -1e-6).all()
    assert v[0, 0] < 0.05 and v[-1, 0] > 0.9


def test_ogni_ruota_muove_i_suoi_toni():
    c = np.array([[0.1] * 3, [0.5] * 3, [0.9] * 3])
    d = {n: np.abs(colore.applica(c, {n: {"y": 0.15}}) - c)[:, 0] for n in ("lift", "gamma", "gain")}
    assert d["lift"][0] > d["lift"][1] > d["lift"][2]
    assert d["gamma"][1] > d["gamma"][2]
    assert d["gain"][1] > d["gain"][0]
    r = colore.applica(c, {"gain": {"r": 0.1}}) - c
    assert r[1, 0] > 0.03 and abs(r[1, 1]) < 1e-9
    assert (colore.applica(c, {}) == c).all()


def test_curva_passa_dai_punti_e_non_torna_indietro():
    p = [[0, 0], [0.25, 0.1], [0.3, 0.6], [1, 1]]
    y = colore.interpola(p, np.array([a for a, _ in p]))
    assert y == pytest.approx([b for _, b in p])
    assert (np.diff(colore.interpola(p, np.linspace(0, 1, 500))) >= -1e-9).all()


def test_qualificatore_e_curve_per_tinta_toccano_solo_quel_colore():
    c = np.array([[0.8, 0.2, 0.2], [0.2, 0.3, 0.8], [0.5, 0.5, 0.5]])
    v = colore.applica(c, {"saturation": 0, "qualifier": {"hue": 0, "width": 60}})
    assert np.ptp(v[0]) < 0.01 and v[1:] == pytest.approx(c[1:])
    v = colore.applica(c, {"curves": {"hue_hue": [[0, 0], [180, 0], [220, 60], [280, 0]]}})
    assert v[0] == pytest.approx(c[0], abs=0.01) and v[2] == pytest.approx(c[2])
    assert np.abs(v[1] - c[1]).max() > 0.1


@pytest.mark.parametrize("p", [
    {"lift": {"r": 3}}, {"lift": {"z": 0}}, {"curves": {"master": [[0, 0], [0, 1]]}},
    {"curves": {"boh": []}}, {"curves": {"master": [[0, 2]]}}, {"qualifier": {"tinta": 3}},
    {"input": "dlogm"}])
def test_parametri_sbagliati(p):
    with pytest.raises(ValueError):
        fx.validate_effect("grade", p)


# ---- sull'immagine ---------------------------------------------------------

def test_finestra_corregge_solo_li(s, tmp_path):
    c = s.add_color("#808080", duration=1)
    s.add_effect(c.id, "grade", {"exposure": -3, "window": "ellipse", "x": 100, "y": 40, "w": 120, "h": 100})
    centro, fuori = _pixel(s, tmp_path, (160, 90), (20, 20))
    assert centro[0] < 70 and abs(fuori[0] - 128) < 4
    s.update_effect(c.id, 0, {"window_invert": True})
    centro, fuori = _pixel(s, tmp_path, (160, 90), (20, 20))
    assert fuori[0] < 70 and abs(centro[0] - 128) < 4


def test_livello_di_regolazione(s, tmp_path):
    s.add_color("#808080", "V1", 0, 3)
    a = s.add_adjustment(1.0, 1.0, effects=[{"type": "grade", "params": {"exposure": -3}}])
    assert s.project.tracks[-1].clips == [a]
    prima, dentro, dopo = (_pixel(s, tmp_path, (160, 90), t=t)[0][0] for t in (0.5, 1.5, 2.5))
    assert dentro < 70 and abs(prima - 128) < 4 and abs(dopo - 128) < 4
    s.set_transform(a.id, opacity=0.5)
    assert dentro + 15 < _pixel(s, tmp_path, (160, 90), t=1.5)[0][0] < 120
    with pytest.raises(EditError, match="audio effect"):
        s.add_adjustment(0, 1, effects=[{"type": "compressor"}])
    s.undo()
    s.undo()
    assert all(c.type != "adjust" for t in s.project.tracks for c in t.clips)


def test_quando_servono_dieci_bit(s):
    o = render.RenderOptions(output="x.mov")
    c = s.add_color("#808080", duration=1)
    assert not render.profondo(s.project, o, "prores_ks")
    s.add_effect(c.id, "grade", {"exposure": 1})
    assert render.profondo(s.project, o, "libx264")
    assert not render.profondo(s.project, render.RenderOptions(output="x.mp4", quality="draft"), "libx264")
    s.set_settings(bit_depth="8")
    assert not render.profondo(s.project, o, "prores_ks")
    with pytest.raises(EditError):
        s.set_settings(bit_depth="12")


@pytest.mark.slow
@pytest.mark.parametrize("codec, nome", [("prores", "o.mov"), ("hevc", "o.mp4")])
def test_dieci_bit_dall_ingresso_all_uscita(tmp_path, codec, nome):
    """Una sfumatura a 10 bit ha piu' di 256 livelli: se escono, nessun passaggio e' a 8."""
    src = tmp_path / "s.mov"
    _ff("-f", "lavfi", "-i", "color=black:s=1024x64:r=25:d=0.4,format=yuv422p10le,"
        "geq=lum='64+X*876/1023':cb=512:cr=512", "-c:v", "prores_ks", "-profile:v", "3", src)
    livelli = {}
    for bit in ("auto", "8"):
        st = Store.create("d", width=1024, height=64, fps=25)
        m = st.import_media([str(src)])[0]
        st.add_clip(m.id, duration=0.4)
        st.set_transform(st.project.tracks[0].clips[0].id, opacity=0.999, x=0)
        st.set_settings(bit_depth=bit)
        out = tmp_path / f"{bit}{nome}"
        render.render(st.project, render.RenderOptions(output=str(out), codec=codec, quality="max", prefer_hw=False))
        raw = subprocess.run([ffmpeg.binary("ffmpeg"), "-v", "error", "-i", str(out), "-frames:v", "1",
                              "-f", "rawvideo", "-pix_fmt", "yuv422p10le", "-"], capture_output=True).stdout
        y = np.frombuffer(raw[:1024 * 64 * 2], "<u2").reshape(64, 1024)
        livelli[bit] = len(np.unique(np.round(y.mean(0))))
    assert livelli["auto"] > 600 and livelli["auto"] > livelli["8"] * 1.5, livelli


@pytest.mark.slow
def test_ogni_pezzo_del_grafo_a_dieci_bit(s, tmp_path, assets):
    """Fusioni, transizioni, rotazione, zoom e regolazione a 10 bit: stessi colori che a 8."""
    m = s.import_media([assets["red"]])[0]
    s.add_color("#406080", "V1", 0, 2)
    c = s.add_clip(m.id, "V2", 0, duration=1.5)
    s.set_transform(c.id, scale={"kf": [{"t": 0, "v": 0.5}, {"t": 1, "v": 0.7}]}, rotation=10, opacity=0.8)
    s.set_clip(c.id, blend="screen")
    s.set_transition(c.id, "wipe_left", 0.5)
    s.add_effect(c.id, "colorbalance", {"rs": 0.2})
    s.add_effect(c.id, "colormatch", {"g_gain": 0.8, "g_off": 0.1})
    s.add_adjustment(0, 2, effects=[{"type": "grade", "params": {"contrast": 0.2, "window": "rectangle"}}])
    im = {}
    for bit in ("8", "10"):
        s.set_settings(bit_depth=bit)
        r = render.render(s.project, render.RenderOptions(output=str(tmp_path / f"{bit}.mov"), codec="prores", prefer_hw=False))
        _ff("-ss", "0.6", "-i", r.output, "-frames:v", "1", tmp_path / f"{bit}.png")
        im[bit] = np.asarray(Image.open(tmp_path / f"{bit}.png").convert("RGB")).astype(float)
    assert np.abs(im["8"] - im["10"]).mean() < 3.5
    assert np.ptp(im["10"]) > 60


# ---- audio -----------------------------------------------------------------

def _toni(path, *hz):
    with wave.open(str(path)) as w:
        a = np.frombuffer(w.readframes(w.getnframes()), "<i2").reshape(-1, w.getnchannels()) / 32768
    x = a[w.getframerate() // 4:-w.getframerate() // 4]
    t = np.arange(len(x)) / w.getframerate()
    return [[20 * math.log10(2 * abs(np.mean(x[:, ch] * np.exp(-2j * np.pi * f * t))) + 1e-9)
             for f in hz] for ch in range(x.shape[1])]


@pytest.fixture
def suono(tmp_path):
    f = tmp_path / "t.wav"
    _ff("-f", "lavfi", "-i", "aevalsrc='0.4*sin(2*PI*80*t)+0.05*sin(2*PI*1000*t)|0.4*sin(2*PI*80*t)':s=48000:d=2", f)
    st = Store.create("a", width=320, height=180)
    st.add_track("audio")
    c = st.add_clip(st.import_media([str(f)])[0].id, "A1", 0)
    return st, c


def _mix(st, tmp_path):
    out = tmp_path / "m.wav"
    render.render(st.project, render.RenderOptions(output=str(out), audio_codec="pcm_s16le"))
    return out


def test_effetti_sul_bus_della_traccia(suono, tmp_path):
    st, c = suono
    (b0, m0), _ = _toni(_mix(st, tmp_path), 80, 1000)
    st.add_effect("A1", "highpass", {"freq": 400})
    st.set_track("A1", volume=0.5)
    (b1, m1), _ = _toni(_mix(st, tmp_path), 80, 1000)
    assert b1 < b0 - 20 and m1 == pytest.approx(m0 - 6, abs=1)      # il fader conta una volta

    def bus():
        return next(t for t in st.summary()["tracks"] if t["id"] == "A1").get("effects")
    assert not c.effects and bus()[0]["type"] == "highpass"
    with pytest.raises(EditError, match="add_adjustment"):
        st.add_effect("A1", "blur")
    st.remove_effect("A1", 0)
    assert bus() is None


def test_multibanda_larghezza_saturazione(suono, tmp_path):
    st, c = suono
    (b0, m0), (_, md0) = _toni(_mix(st, tmp_path), 80, 1000)
    st.add_effect(c.id, "multiband", {"low_threshold": -40, "ratio": 10, "mid_threshold": 0})
    (b1, m1), _ = _toni(_mix(st, tmp_path), 80, 1000)
    assert b1 < b0 - 10 and abs(m1 - m0) < 1.5                      # solo i bassi
    st.remove_effect(c.id, 0)
    st.add_effect(c.id, "width", {"width": 0})
    (_, sin), (_, des) = _toni(_mix(st, tmp_path), 80, 1000)
    assert abs(sin - des) < 0.5 and md0 < m0 - 30                   # mono
    st.update_effect(c.id, 0, enabled=False)
    st.add_effect(c.id, "saturation", {"drive": 12})
    (_, terza), _ = _toni(_mix(st, tmp_path), 80, 240)
    assert terza > -50                                              # armonica che prima non c'era


def test_bus_nel_51_e_col_sidechain(suono):
    st, _ = suono
    st.add_track("audio")
    st.add_clip(st.project.media[0].id, "A2", 0)
    st.add_effect("A1", "compressor")
    st.set_sidechain("A1", "A2")
    st.set_settings(audio_layout="5.1")
    g = graph.compile_project(st.project, graph.CompileOptions(video=False)).filtergraph
    assert g.count("acompressor") == 1 and "sidechaincompress" in g


def test_progetto_salvato_e_riletto(suono, tmp_path):
    st, _ = suono
    st.add_effect("A1", "eqparam")
    st.save(str(tmp_path / "p.json"))
    assert isinstance(Store.open(str(tmp_path / "p.json")).project.track_by_id("A1").effects[0], Effect)
    assert json.loads((tmp_path / "p.json").read_text(encoding="utf-8"))["settings"]["bit_depth"] == "auto"


def test_dagli_strumenti_mcp_e_la_finestra_insegue(tmp_path):
    """Un oggetto va da sinistra a destra: la correzione gli sta addosso.

    Ha dei segni sopra: una tinta unita non da' niente da seguire alla correlazione.
    """
    from vedit import mcp_server as mcp
    src = tmp_path / "q.mp4"
    _ff("-f", "lavfi", "-i", "color=#606060:s=320x180:r=25:d=2", "-f", "lavfi", "-i", "color=white:s=40x40:r=25:d=2",
        "-filter_complex", "[1]drawbox=4:4:10:10:black:fill,drawbox=26:24:8:12:red:fill[q];[0][q]overlay=x='20+t*110':y=70", src)
    f = str(tmp_path / "p.json")
    mcp.project_create(f, width=320, height=180, fps=25)
    s = mcp._store(f)
    c = s.add_clip(s.import_media([str(src)])[0].id)
    asyncio.run(mcp.track_mask(c.id, kind="grade", box=[20, 70, 40, 40], params={"exposure": -4}, project=f))
    assert s.clip_for_edit(c.id)[1].effects[0].params["window"] == "ellipse"
    for t in (0.2, 1.6):
        x = int(40 + t * 110)
        quadrato, lontano = _pixel(s, tmp_path, (x, 90), (310 if t < 1 else 10, 20), t=t)
        assert quadrato[0] < 130 and abs(lontano[0] - 96) < 6, (t, quadrato, lontano)
    a = mcp.add_adjustment(0, 1, effects=[{"type": "grade", "params": {"saturation": 0}}], project=f)
    assert s.clip_for_edit(a["id"])[1].type == "adjust"
