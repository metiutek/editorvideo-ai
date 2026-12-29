"""Il suono vero prima e dopo un effetto: quello che disegna il pannello del compressore."""

import base64
import subprocess

import numpy as np
import pytest

from vedit import ffmpeg, onde, spettro
from vedit.store import Store


@pytest.fixture(scope="module")
def forte_piano(tmp_path_factory):
    """Un secondo a -6 dB, uno a -40, per quattro volte."""
    f = tmp_path_factory.mktemp("onde") / "s.wav"
    subprocess.run([ffmpeg.binary("ffmpeg"), "-y", "-loglevel", "error", "-f", "lavfi", "-i",
                    "aevalsrc='{0}|{0}':s=48000:d=8".format("sin(2*PI*440*t)*if(lt(mod(t,2),1),0.5,0.01)"), str(f)], check=True)
    return str(f)


@pytest.fixture
def st(tmp_path, forte_piano):
    s = Store.create("p", path=str(tmp_path / "p.json"), width=640, height=360, fps=25)
    m = s.import_media([forte_piano])[0]
    s.add_clip(m.id, start=1.0, duration=8)
    return s


def db(r, quale, t):
    """Livello all'istante di timeline ``t``."""
    x = np.frombuffer(base64.b64decode(r[quale]), np.uint8)
    i = round((t - r["da"]) / r["passo"])
    return float(np.median(x[i - 10:i + 10])) / 255 * 60 - 60


def test_il_compressore_abbassa_il_forte_e_lascia_il_piano(st):
    c = st.project.audio_tracks()[0].clips[0]
    st.add_effect(c.id, "compressor", {"threshold": -30, "ratio": 10, "attack": 5, "release": 50})
    r = onde.attorno(st.project, c.id, 0, 0)
    assert r["n"] == 900 and r["da"] == 0
    assert db(r, "prima", 0.5) < -59                    # la clip parte a 1 s
    assert db(r, "prima", 1.6) == pytest.approx(-6, abs=1) and db(r, "prima", 2.6) == pytest.approx(-40, abs=1)
    assert db(r, "dopo", 1.6) < -18 and db(r, "dopo", 2.8) == pytest.approx(-40, abs=1.5)
    # valori provati senza confermarli: cambia l'onda, non il progetto
    piano = onde.attorno(st.project, c.id, 0, 0, {"threshold": -6})
    assert db(piano, "dopo", 1.6) > db(r, "dopo", 1.6) + 8
    assert c.effects[0].params["threshold"] == -30


def test_si_vede_solo_l_effetto_scelto_e_da_meta_e_uguale(st):
    c = st.project.audio_tracks()[0].clips[0]
    st.add_effect(c.id, "gate", {"threshold": 0.05, "ratio": 20})
    st.add_effect(c.id, "limiter", {"limit": 0.25})
    r = onde.attorno(st.project, c.id, 1, 0)
    assert db(r, "prima", 2.8) < -50                    # entra gia' passato dal gate
    assert db(r, "prima", 1.6) == pytest.approx(-6, abs=1) and db(r, "dopo", 1.6) == pytest.approx(-12, abs=1)
    a_meta = onde.attorno(st.project, c.id, 1, 4)
    assert a_meta["da"] == 4 and abs(db(a_meta, "dopo", 5.6) - db(r, "dopo", 5.6)) < 0.6


def test_effetti_di_traccia_e_del_master(st):
    t = st.project.audio_tracks()[0]
    st.set_track(t.id, volume=0.5)
    st.add_effect(t.id, "limiter", {"limit": 0.25})
    r = onde.attorno(st.project, t.id, 0, 0)            # il fader viene dopo gli effetti della traccia
    assert db(r, "prima", 1.6) == pytest.approx(-6, abs=1) and db(r, "dopo", 1.6) == pytest.approx(-12, abs=1)
    st.add_effect(None, "limiter", {"limit": 0.1})
    r = onde.attorno(st.project, None, 0, 0)
    assert db(r, "prima", 1.6) == pytest.approx(-18, abs=1) and db(r, "dopo", 1.6) == pytest.approx(-20, abs=1)
    with pytest.raises(ValueError):
        onde.attorno(st.project, "nessuna", 0, 0)
    with pytest.raises(ValueError):
        onde.attorno(st.project, t.id, 7, 0)


def banda(r, quale, t, hz):
    """Livello in dB della banda di ``hz`` all'istante di timeline ``t``."""
    s = r["spettro"]
    m = np.frombuffer(base64.b64decode(s[quale]), np.uint8).reshape(-1, s["bande"])
    k = int(np.argmin(np.abs(np.log(np.array(spettro.frequenze()) / hz))))
    return m[round((t - r["da"]) / s["passo"])][k] / 255 * -s["fondo"] + s["fondo"]


def test_lo_spettro_prima_e_dopo_segue_l_istante_e_l_effetto(st):
    c = st.project.audio_tracks()[0].clips[0]
    st.add_effect(c.id, "eqparam", {"bands": [{"type": "peak", "freq": 440, "gain": -12, "q": 1}]})
    r = onde.attorno(st.project, c.id, 0, 0)
    assert len(base64.b64decode(r["spettro"]["prima"])) == 270 * spettro.BANDE     # 9 secondi, 30 al secondo
    assert banda(r, "prima", 1.5, 440) == pytest.approx(-6, abs=2) and banda(r, "prima", 2.5, 440) == pytest.approx(-40, abs=2)
    assert banda(r, "dopo", 1.5, 440) == pytest.approx(banda(r, "prima", 1.5, 440) - 12, abs=1)


def test_il_tratto_corto_dice_le_stesse_cose_di_quello_lungo(st):
    c = st.project.audio_tracks()[0].clips[0]
    st.add_effect(c.id, "compressor", {"threshold": -30, "ratio": 10})
    lungo, corto = onde.attorno(st.project, c.id, 0, 0), onde.attorno(st.project, c.id, 0, 4, durata=2)
    assert corto["n"] == 200 and corto["da"] == 4
    assert abs(db(corto, "dopo", 5.6) - db(lungo, "dopo", 5.6)) < 0.6
    assert abs(banda(corto, "dopo", 5.5, 440) - banda(lungo, "dopo", 5.5, 440)) < 1
    assert onde.attorno(st.project, c.id, 0, 0, durata=999)["n"] == 900
