"""Il monitor esatto: pezzi di timeline renderizzati in sottofondo e attaccati dal browser."""

import io
import json
import subprocess

import pytest
from fastapi.testclient import TestClient

from vedit import api as api_mod
from vedit import ffmpeg, monitor
from vedit.store import Store


@pytest.fixture
def client():
    api_mod.S.store = None
    with TestClient(api_mod.app) as c:
        yield c


def _progetto(assets, n=3, dur=2.0):
    s = Store.create(preset="720p")
    m = s.import_media([assets["blue"]])[0]
    for i in range(n):
        s.add_clip(m.id, start=i * dur, duration=min(dur, m.duration))
    return s


def _chiavi(s, tipo, passo=2.0):
    p = s.project
    return [monitor.impronta(p, tipo, a, b) for a, b in monitor.griglia(p.duration(), 30, passo)]


def test_griglia_sui_fotogrammi():
    g = monitor.griglia(5.0, 29.97, 2.0)
    assert g[0][0] == 0 and g[-1][1] == 5.0
    for (_, b), (a, _) in zip(g, g[1:]):
        assert a == b and abs(a * 29.97 - round(a * 29.97)) < 1e-3
    assert monitor.griglia(0, 30, 2.0) == []


def test_una_modifica_rifa_solo_i_pezzi_che_tocca(assets):
    s = _progetto(assets)
    video, audio = _chiavi(s, "video"), _chiavi(s, "audio")
    clip = [c for t in s.project.tracks for c in t.clips if c.start == 2.0][0]

    s.set_transform(clip.id, scale=1.5)
    dopo = _chiavi(s, "video")
    assert [a == b for a, b in zip(video, dopo)] == [True, False, True]
    assert _chiavi(s, "audio") == audio, "ingrandire non rifa' il suono"

    s.set_audio(clip.id, gain_db=-6)
    assert _chiavi(s, "video") == dopo, "il volume non rifa' le immagini"

    s.undo()
    s.undo()
    assert _chiavi(s, "video") == video, "annullare ritrova i pezzi di prima"
    s.rename("altro nome")
    assert _chiavi(s, "video") == video


def test_cache_separa_effetti_e_include_rincorsa(assets):
    s = _progetto(assets)
    a = s.project.tracks[0].clips[0]
    video, audio = _chiavi(s, "video"), _chiavi(s, "audio")
    s.add_effect(a.id, "highpass", {"freq": 400})
    assert _chiavi(s, "video") == video
    con_filtro = _chiavi(s, "audio")
    assert [x != y for x, y in zip(audio, con_filtro)] == [True, True, False]
    s.add_effect(a.id, "blur")
    s.add_effect(None, "vignette")
    assert _chiavi(s, "audio") == con_filtro
    assert _chiavi(s, "video") != video


def test_maschera_costosa_preparata_in_anticipo(tmp_path):
    s = Store.create(preset="720p")
    a = s.add_color("red", duration=7)
    b = s.add_color("green", start=7, duration=7)
    s.crossfade(a.id, b.id, 0.6, "wipe_left")
    m = monitor.Monitor(lambda: tmp_path)
    m._n = 0  # osserva la coda senza avviare FFmpeg
    m.prepara(s.project, "prima", 0)
    assert {p.tipo for p in m._coda[:2]} == {"audio", "video"}
    assert all(p.a == 0 for p in m._coda[:2])
    assert m._coda[2].tipo == "video" and m._coda[2].a == 6


def test_pezzo_sconosciuto_o_superato(client, tmp_path):
    client.post("/api/project/create", json={"path": str(tmp_path / "p.json"), "preset": "720p"})
    assert client.get("/api/monitor").status_code == 400
    assert client.get("/api/monitor/non-una-chiave").status_code == 404
    assert client.get("/api/monitor/" + "a" * 24).status_code == 410


def test_la_bozza_accetta_solo_cio_che_si_vede(client, tmp_path):
    client.post("/api/project/create", json={"path": str(tmp_path / "p.json"), "preset": "720p"})
    assert client.post("/api/frame/bozza", json={"op": "remove_clip", "args": {}, "t": 0, "width": 320}).status_code == 400


def _durata(file, tipo):
    out = subprocess.run([ffmpeg.binary("ffprobe"), "-v", "error", "-count_packets", "-show_entries",
                          "stream=codec_type,codec_name,nb_read_packets,r_frame_rate,sample_rate:format=duration", "-of", "json", str(file)],
                         capture_output=True, text=True, check=True).stdout
    d = json.loads(out)
    assert [x["codec_type"] for x in d["streams"]] == [tipo]
    return float(d["format"]["duration"]), d["streams"][0]


@pytest.mark.slow
def test_pezzi_giusti_anche_dove_non_c_e_niente(client, tmp_path, assets):
    client.post("/api/project/create", json={"path": str(tmp_path / "p.json"), "preset": "720p"})
    m = client.post("/api/op/import_media", json={"paths": [assets["blue"]]}).json()["result"][0]
    # da 1 a 3 secondi: il primo pezzo comincia vuoto, e la fine cade a meta' del secondo
    client.post("/api/op/add_clip", json={"media_id": m["id"], "start": 1.0, "duration": 2.0})
    mappa = client.get("/api/monitor").json()
    assert [x[1:3] for x in mappa["video"]] == [[0, 2], [2, 3]]
    assert len(mappa["audio"]) == 1
    for tipo in ("video", "audio"):
        for _, a, b, chiave, _ in mappa[tipo]:
            r = client.get(f"/api/monitor/{chiave}")
            assert r.status_code == 200, r.text
            f = tmp_path / f"{chiave}.mp4"
            f.write_bytes(r.content)
            durata, s = _durata(f, tipo)
            assert durata == pytest.approx(b - a, abs=0.03)
            assert s["codec_name"] == ("h264" if tipo == "video" else "flac")
            if tipo == "video":
                assert int(s["nb_read_packets"]) == round((b - a) * mappa["fps"])
    assert all(x[4] for x in client.get("/api/monitor").json()["video"]), "la seconda volta sono pronti"


@pytest.mark.slow
def test_il_fotogramma_ha_i_colori_dell_export_e_la_bozza_non_tocca_il_progetto(client, tmp_path):
    from PIL import Image

    client.post("/api/project/create", json={"path": str(tmp_path / "p.json"), "preset": "720p"})
    c = client.post("/api/op/add_color", json={"color": "#e02040", "duration": 2.0}).json()["result"]
    prima = client.get("/api/state").json()["revision"]

    def pixel(dati):
        return Image.open(io.BytesIO(dati)).convert("RGB").getpixel((100, 60))

    assert max(abs(x - y) for x, y in zip(pixel(client.get("/api/frame", params={"t": 1, "width": 320}).content), (224, 32, 64))) <= 4
    r = client.post("/api/frame/bozza", json={"op": "set_transform", "args": {"clip_id": c["id"], "opacity": 0.0}, "t": 1, "width": 320})
    assert r.status_code == 200 and max(pixel(r.content)) < 12
    assert client.get("/api/state").json()["revision"] == prima


@pytest.mark.slow
def test_fotogramma_riscaldato_identico(tmp_path, assets):
    from vedit import render

    s = _progetto(assets, n=1)
    a, b = tmp_path / "a.jpg", tmp_path / "b.jpg"
    render.render_frame(s.project, 1.0, str(a), 640, use_proxy=True)
    render.scalda(s.project, 1.0, 640)
    render.render_frame(s.project, 1.0, str(b), 640, use_proxy=True)
    assert a.read_bytes() == b.read_bytes()


PAGINA = "<style>body{background:#1060c0}</style><script>window.veditRender=(t)=>{}</script>"


def test_le_grafiche_in_cima_le_disegna_il_browser(tmp_path):
    s = Store.create(preset="720p")
    s.add_color("red", duration=8)
    s.add_track("video")
    su = [t for t in s.project.tracks if t.kind == "video"][-1].id
    h = s.add_html(PAGINA, start=0, duration=8, track_id=su)
    p = s.project
    assert monitor.dal_vivo(p, 0, 2) == (h.id,)
    m = monitor.Monitor(lambda: tmp_path)
    m._n = 0
    mappa = m.prepara(p, "a", 0)
    assert mappa["dal_vivo"] == {str(i): [h.id] for i in range(4)}
    chiavi = [x[3] for x in mappa["video"]]
    s.set_html(h.id, PAGINA + "<p>nuova</p>")
    assert [x[3] for x in m.prepara(s.project, "b", 0)["video"]] == chiavi, "ritoccare la grafica non rifa' il video sotto"
    # un titolo sopra: li' la grafica torna nel render, altrove resta dal vivo
    s.add_text("Titolo", start=2, duration=2)
    assert [bool(monitor.dal_vivo(s.project, a, a + 2)) for a in (0, 2, 4, 6)] == [True, False, True, True]
    s.undo()
    for modifica in (lambda: s.set_clip(h.id, blend="screen"), lambda: s.add_effect(h.id, "blur"),
                     lambda: s.add_effect(None, "vignette")):
        modifica()
        assert monitor.dal_vivo(s.project, 0, 2) == ()
        s.undo()
    # scala animata: come nel render finche' l'immagine copre il quadro
    s.camera_move(h.id, "push_in")
    assert monitor.dal_vivo(s.project, 0, 2) == (h.id,)
    s.set_transform(h.id, x=400)
    assert monitor.dal_vivo(s.project, 0, 2) == ()


def _finto_ffmpeg(monkeypatch, codice):
    """Al posto di ffmpeg un programma che scrive a pezzi, per provare la consegna."""
    import sys

    monkeypatch.setattr(monitor, "comando", lambda *a, **k: [sys.executable, "-c", codice])


def _mappa(tmp_path, monkeypatch, codice):
    _finto_ffmpeg(monkeypatch, codice)
    s = Store.create(preset="720p")
    s.add_color("red", duration=2)
    m = monitor.Monitor(lambda: tmp_path, operai=2)
    video = m.prepara(s.project, "a", 0)["video"][0][3]
    return m, video


def test_un_pezzo_si_guarda_mentre_nasce(tmp_path, monkeypatch):
    import time

    m, chiave = _mappa(tmp_path, monkeypatch, "import sys,time\nw=sys.stdout.buffer\nw.write(b'inizio');w.flush()\ntime.sleep(1.2)\nw.write(b'fine')")
    flusso = m.segui(chiave)
    assert next(flusso) == b"inizio"
    prima = time.monotonic()
    assert m.gia_fatto(chiave) is None, "consegnato prima che il pezzo sia finito"
    assert b"".join(flusso) == b"fine" and time.monotonic() - prima > 0.5
    assert m.gia_fatto(chiave).read_bytes() == b"iniziofine"
    m.ferma()


def test_un_pezzo_superato_a_meta_si_interrompe(tmp_path, monkeypatch):
    m, chiave = _mappa(tmp_path, monkeypatch, "import sys,time\nw=sys.stdout.buffer\nw.write(b'inizio');w.flush()\ntime.sleep(30)")
    flusso = m.segui(chiave)
    assert next(flusso) == b"inizio"
    m.ferma()
    with pytest.raises(monitor.Superato):
        list(flusso)
    assert m.gia_fatto(chiave) is None, "un pezzo a meta' non resta in cache"


def test_un_pezzo_sbagliato_dice_perche(tmp_path, monkeypatch):
    m, chiave = _mappa(tmp_path, monkeypatch, "import sys\nsys.stderr.write('filtro rotto')\nsys.exit(3)")
    with pytest.raises(RuntimeError, match="filtro rotto"):
        list(m.segui(chiave))
    m.ferma()


def test_le_fotografie_di_un_montaggio_superato_si_fermano(tmp_path, monkeypatch):
    """Cambiato progetto, Chromium continuava a fotografare quello vecchio e bloccava gli operai."""
    import threading

    partito, finito = threading.Event(), threading.Event()

    def lente(progetto, p, wd, out, avanza):
        partito.set()
        try:
            for _ in range(500):
                avanza(1, 500)
                threading.Event().wait(0.02)
        finally:
            finito.set()

    monkeypatch.setattr(monitor, "comando", lente)
    s = Store.create(preset="720p")
    s.add_color("red", duration=2)
    m = monitor.Monitor(lambda: tmp_path, operai=1)
    m.prepara(s.project, "a", 0)
    assert partito.wait(5)
    m.ferma()
    assert finito.wait(1)


def test_il_pezzo_che_si_guarda_ha_la_macchina_per_se(tmp_path):
    s = Store.create(preset="720p")
    s.add_color("red", duration=20)
    m = monitor.Monitor(lambda: tmp_path)
    m._n = 0
    m.prepara(s.project, "a", 5)

    def prendi():
        p = m._prossimo()
        if p:
            m._corso[p.chiave] = None
            m._partiti[p.chiave] = monitor.time.monotonic()
        return p and (p.tipo, p.a)

    presi = [prendi() for _ in range(4)]
    assert ("video", 4) in presi and not [x for x in presi if x and x[0] == "video" and x[1] != 4]
    qui = next(p for p in m._coda if p.tipo == "video")
    m._flussi[qui.chiave] = monitor.Flusso()
    assert prendi() is None
    m._flussi[qui.chiave].dati += b"ftyp moov"
    assert prendi() is None, "l'intestazione non e' ancora un'immagine"
    m._flussi[qui.chiave].dati += b"moof mdat"
    assert prendi() == ("video", 6), "data la prima immagine, avanti gli altri"
    del m._flussi[qui.chiave]
    m._partiti[qui.chiave] -= 10
    assert prendi()[0] == "video", "chi e' lento non ferma tutti"
