"""Export: quello che esce e' quello che si e' chiesto."""

import json
import subprocess
import threading
import time

import pytest
from PIL import Image

from vedit import ffmpeg, hw, render, review
from vedit.store import EditError, Store


@pytest.fixture
def s(assets):
    st = Store.create("t", "720p")
    m = st.import_media([assets["red"]])[0]
    st.add_clip(m.id, duration=1.0)
    return st


def _flusso(path):
    out = subprocess.run([ffmpeg.binary("ffprobe"), "-v", "error", "-show_streams", "-of", "json", str(path)],
                         capture_output=True, text=True, check=True).stdout
    return next(x for x in json.loads(out)["streams"] if x["codec_type"] == "video")


def test_av1_senza_encoder_lo_dice(monkeypatch):
    """Prima usciva un H.264 con l'estensione giusta e nessun avviso."""
    with pytest.raises(ValueError, match="no AV1 encoder"):
        hw.HWInfo(encoders={"h264": "libx264"}, working=[]).encoder_for("av1")


def test_cache_degli_encoder_scade_se_cambia_l_elenco(monkeypatch, tmp_path):
    f = tmp_path / "hw.json"
    monkeypatch.setattr(hw, "_cache_file", lambda: f)
    monkeypatch.setattr(hw, "_test_encoder", lambda e: False)
    monkeypatch.setattr(hw.ffmpeg, "encoders", lambda: {"libx264", "libaom-av1"})
    assert hw.detect().encoder_for("av1") == "libaom-av1"
    d = json.loads(f.read_text(encoding="utf-8"))
    d["candidati"], d["encoders"] = {}, {"h264": "vecchio"}
    f.write_text(json.dumps(d), encoding="utf-8")
    assert hw.detect().encoders["h264"] == "libx264"


def test_lo_stato_non_aspetta_la_prova_della_gpu(monkeypatch, tmp_path):
    monkeypatch.setattr(hw, "_cache_file", lambda: tmp_path / "hw.json")
    libera, fatte = threading.Event(), []

    def lenta():
        fatte.append(1)
        libera.wait(10)
        return hw.HWInfo({"h264": "libx264"}, [])

    monkeypatch.setattr(hw, "_prova_tutto", lenta)
    t = time.time()
    assert hw.subito().encoders == {} and hw.subito().encoders == {}
    assert time.time() - t < 2
    libera.set()
    for _ in range(100):
        if not hw._in_corso.is_set():
            break
        time.sleep(0.05)
    assert fatte == [1]          # due richieste, una prova sola


def test_file_piu_corto_viene_segnalato(assets):
    o = render.RenderOptions(output=assets["red"])
    assert render.controlla_uscita(assets["red"], 5.0, o) == []
    assert "instead of 9.00s" in render.controlla_uscita(assets["red"], 9.0, o)[0]
    assert "cannot be read" in render.controlla_uscita(__file__, 1.0, o)[0]


def test_griglia_con_riquadri_dispari(s, tmp_path):
    """12 anteprime da 145 px: il jpeg 4:2:0 non ha larghezze dispari."""
    r = review.contact_sheet(s.project, str(tmp_path / "g.jpg"), count=3, width=145, cols=3)
    assert r["fotogrammi"] == 3 and Image.open(r["file"]).size[0] == 146 * 3


@pytest.mark.slow
def test_av1_esce_av1(s, tmp_path):
    if not {"libsvtav1", "libaom-av1"} & set(ffmpeg.encoders()):
        pytest.skip("ffmpeg senza AV1")
    r = render.render(s.project, render.RenderOptions(output=str(tmp_path / "a.mp4"), codec="av1", quality="draft"))
    assert _flusso(r.output)["codec_name"] == "av1"


@pytest.mark.slow
def test_misure_dispari(s, tmp_path):
    r = render.render(s.project, render.RenderOptions(output=str(tmp_path / "a.mp4"), width=641, height=361))
    f = _flusso(r.output)
    assert (f["width"], f["height"]) == (642, 362)


@pytest.mark.slow
def test_hdr_torna_ai_colori_normali(tmp_path):
    """Una ripresa HLG (iPhone) letta come SDR esce slavata."""
    if not {"zscale", "tonemap"} <= ffmpeg.filters():
        pytest.skip("ffmpeg senza zscale")
    f = tmp_path / "hlg.mp4"
    subprocess.run([
        ffmpeg.binary("ffmpeg"), "-v", "error", "-y", "-f", "lavfi", "-i", "color=c=0xC03020:s=640x360:r=25:d=1",
        "-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv444p,"
               "setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv,"
               "zscale=t=linear:npl=203,format=gbrpf32le,"
               "zscale=p=bt2020:t=arib-std-b67:m=bt2020nc:r=tv:npl=203,format=yuv420p10le",
        "-c:v", "libx264", "-color_primaries", "bt2020", "-color_trc", "arib-std-b67",
        "-colorspace", "bt2020nc", str(f)], check=True)

    def colore(hdr):
        st = Store.create("h", width=640, height=360, fps=25)
        m = st.import_media([str(f)])[0]
        assert m.hdr == "arib-std-b67"
        if not hdr:
            m.hdr = ""
        st.add_clip(m.id, duration=0.5)
        return Image.open(render.render_frame(st.project, 0.2, str(tmp_path / f"{hdr}.png"))).convert("RGB").getpixel((320, 180))

    giusto, slavato, vero = colore(True), colore(False), (0xC0, 0x30, 0x20)
    scarto = lambda c: sum(abs(a - b) for a, b in zip(c, vero))  # noqa: E731
    print(giusto, slavato)
    assert scarto(giusto) < scarto(slavato) / 2, (giusto, slavato)


# ---- note sul girato -------------------------------------------------------

def test_note_si_cercano_e_restano_nel_file(s, assets, tmp_path):
    a = s.project.media[0]
    b = s.import_media([assets["blue"]])[0]
    s.describe_media(a.id, note="Intervista a Zoè, un po' mossa", tags=["Volti", "volti", "interno"])
    s.describe_media(b.id, tags=["mare"], moments=[{"t": 3, "what": "tramonto"}, {"t": 1, "end": 2, "what": "onda alta"}])
    assert [m["id"] for m in s.find_media("zoe")] == [a.id]            # senza accenti
    r = s.find_media("onda")
    assert r[0]["id"] == b.id and r[0]["moments"] == [{"t": 1.0, "end": 2.0, "what": "onda alta"}]
    assert [m["id"] for m in s.find_media(unused=True)] == [b.id]
    assert s.find_media("montagna") == []
    s.describe_media(a.id, tags=[])                                   # la nota resta
    assert a.note and not a.tags
    s.save(str(tmp_path / "p.json"))
    assert Store.open(str(tmp_path / "p.json")).project.media_by_id(b.id).moments[0]["what"] == "onda alta"
    s.undo()
    assert s.project.media_by_id(a.id).tags == ["volti", "interno"]


@pytest.mark.parametrize("m", [{"t": 99, "what": "x"}, {"t": 1}, {"t": 2, "end": 1, "what": "x"}, "ciao"])
def test_momento_sbagliato(s, m):
    with pytest.raises(EditError):
        s.describe_media(s.project.media[0].id, moments=[m])


def test_taglia_e_incolla_sposta_con_un_undo(s, assets):
    c = s.project.tracks[0].clips[0]
    prima, passi = s.project.to_dict(), len(s._undo)
    pacco = s.copy_clips([c.id])
    s.paste_clips(pacco, 0.5, remove=[c.id, "sparita"])
    assert [(x.start, x.duration) for x in s.project.tracks[0].clips] == [(0.5, 1.0)]   # il posto si e' liberato
    assert len(s._undo) == passi + 1
    s.undo()
    assert s.project.to_dict() == prima
