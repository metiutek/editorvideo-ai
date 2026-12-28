"""Fermo immagine, rampe di velocita', keyframe allo split, sincrono audio, frasi rifatte."""

import subprocess

import pytest

from vedit import cleanup, ffmpeg, keyframes, sincrono, velocita
from vedit.store import EditError, Store


@pytest.fixture
def store(tmp_path):
    return Store.create("t", width=640, height=360, fps=25, path=str(tmp_path / "p.json"))


def _clip(s, path, **k):
    return s.add_clip(s.import_media([path])[0].id, **k)


# ---- keyframe allo split --------------------------------------------------


@pytest.mark.parametrize("ease", keyframes.EASINGS)
def test_lo_split_non_cambia_l_animazione(ease):
    v = {"kf": [{"t": 0, "v": 0, "ease": ease}, {"t": 2, "v": 10, "ease": ease}, {"t": 4, "v": -5}]}
    for taglio in (0.7, 2.0, 3.1, 4.5):
        w = keyframes.sposta(v, taglio)
        for t in (0.0, 0.2, 0.5, 1.3, 3.0):
            assert keyframes.sample(w, t) == pytest.approx(keyframes.sample(v, t + taglio), abs=1e-3)
    assert keyframes.sample(keyframes.sposta(v, 0, 2.0), 3.0) == pytest.approx(keyframes.sample(v, 1.5))


def test_split_di_una_clip_animata(store):
    c = store.add_text("x", start=1, duration=4)
    store.set_transform(c.id, x={"kf": [{"t": 0, "v": 0}, {"t": 4, "v": 400}]})
    a, b = store.split_clip(c.id, 3)
    assert keyframes.sample(a.transform.x, 2) == keyframes.sample(b.transform.x, 0) == 200
    assert keyframes.sample(b.transform.x, 2) == 400


# ---- fermo immagine -------------------------------------------------------


def test_fermo_in_mezzo_sposta_il_seguito(store, assets):
    c = _clip(store, assets["blue"], start=0, in_=0, duration=3)
    store.set_transform(c.id, scale={"kf": [{"t": 0, "v": 1}, {"t": 2, "v": 2}]})
    dopo = _clip(store, assets["red"], start=3, duration=1)
    n = len(store._undo)
    f = store.freeze_frame(c.id, 1.0, 1.5)
    clips = store.clip_or_die(c.id)[0].clips
    assert [(round(x.start, 2), round(x.end, 2)) for x in clips] == [(0, 1), (1, 2.5), (2.5, 4.5), (4.5, 5.5)]
    assert clips[1] is f and clips[3].id == dopo.id
    assert f.transform.scale == pytest.approx(1.5)
    assert store.media_or_die(f.media).kind == "image"
    assert len(store._undo) == n + 1
    store.undo()
    assert len(store.clip_or_die(c.id)[0].clips) == 2


def test_fermo_in_coda_e_in_testa(store, assets):
    c = _clip(store, assets["blue"], start=0, duration=2)
    d = _clip(store, assets["red"], start=2, duration=1)
    assert store.freeze_frame(c.id, 2.0, 1).start == pytest.approx(2)
    assert store.clip_or_die(d.id)[1].start == pytest.approx(3)
    assert store.freeze_frame(c.id, 0, 0.5).start == 0
    assert store.clip_or_die(c.id)[1].start == pytest.approx(0.5)


def test_fermo_tiene_il_sincrono_dell_audio_collegato(store, assets):
    m = store.import_media([assets["blue"]])[0]
    c = store.add_clip(m.id, start=0, duration=3, audio_collegato=True)
    store.freeze_frame(c.id, 1.0, 2.0)
    video = [x for x in store.clip_or_die(c.id)[0].clips if store.media_or_die(x.media).kind == "video"]
    audio = next(t for t in store.project.tracks if t.kind == "audio").clips
    assert [(x.start, x.in_) for x in video] == [(x.start, x.in_) for x in audio]


def test_fermo_rifiuta(store, assets):
    t = store.add_text("x", start=0, duration=2)
    with pytest.raises(EditError, match="only a video"):
        store.freeze_frame(t.id, 1)
    c = _clip(store, assets["blue"], start=0, duration=2)
    with pytest.raises(EditError, match="outside"):
        store.freeze_frame(c.id, 5)


# ---- rampe ----------------------------------------------------------------


@pytest.mark.parametrize("preset", velocita.RAMPE)
def test_rampa_consuma_tutta_la_sorgente_sui_fotogrammi(preset):
    punti = list(velocita.RAMPE[preset][1])
    pz = velocita.tratti(4.0, punti, 25)
    assert sum(s for s, _ in pz) == pytest.approx(4.0)
    assert all(s > 0 and round(d * 25, 6) == round(d * 25) and d > 0 for s, d in pz)
    v = [s / d for s, d in pz]
    assert min(v) == pytest.approx(min(x for _, x in punti), rel=0.12)
    assert max(v) == pytest.approx(max(x for _, x in punti), rel=0.12)
    # nessuno scatto: un gradino grande c'e' solo dove la curva corre piu' dei fotogrammi
    for (a, da), (b, db), (x, y) in zip(pz, pz[1:], zip(v, v[1:])):
        assert max(x / y, y / x) < 1.45 or min(da, db) == pytest.approx(1 / 25)
    assert len(pz) <= velocita.MAX_TRATTI


def test_rampa_in_timeline(store, assets):
    c = _clip(store, assets["blue"], start=1, in_=0.5, duration=3)
    dopo = _clip(store, assets["red"], start=4, duration=1)
    store.set_transform(c.id, x={"kf": [{"t": 0, "v": 0}, {"t": 3, "v": 300}]})
    r = store.speed_ramp(c.id, "hero")
    fila = [store.clip_or_die(i)[1] for i in r["clips"]]
    assert fila[0].start == 1 and fila[0].in_ == 0.5
    for a, b in zip(fila, fila[1:]):
        assert b.start == pytest.approx(a.end) and b.in_ == pytest.approx(a.in_ + a.source_duration())
        # l'animazione segue il contenuto, senza salti alle giunzioni
        assert keyframes.sample(a.transform.x, a.duration) == pytest.approx(keyframes.sample(b.transform.x, 0), abs=0.1)
    assert fila[-1].in_ + fila[-1].source_duration() == pytest.approx(3.5)
    assert store.clip_or_die(dopo.id)[1].start == pytest.approx(fila[-1].end)
    assert all(x.audio.mute for x in fila) and "muted" in r["note"]
    store.undo()
    assert len(store.clip_or_die(c.id)[0].clips) == 2


def test_rampa_a_punti_e_errori(store, assets):
    c = _clip(store, assets["blue"], start=0, duration=2)
    for k in ({}, {"preset": "boh"}, {"points": [{"t": 0, "speed": 1}]},
              {"points": [{"t": 0, "speed": 1}, {"t": 9, "speed": 2}]},
              {"points": [{"t": 0, "speed": 0}, {"t": 1, "speed": 2}]}):
        with pytest.raises(EditError):
            store.speed_ramp(c.id, **k)
    r = store.speed_ramp(c.id, points=[{"t": 0, "speed": 1}, {"t": 2, "speed": 2}], keep_audio=True)
    assert r["duration"] < 2 and "note" not in r


# ---- sincrono -------------------------------------------------------------


def _scrivi_wav(path, x):
    import wave

    import numpy as np

    with wave.open(str(path), "wb") as w:
        w.setnchannels(1), w.setsampwidth(2), w.setframerate(16000)
        w.writeframes((np.clip(x, -1, 1) * 32000).astype("<i2").tobytes())
    return str(path)


def _parlato(secondi, seme):
    """Rumore a raffiche irregolari: l'inviluppo si muove come quello di una voce."""
    import numpy as np

    g = np.random.default_rng(seme)
    n = int(secondi * 16000)
    inv = np.repeat(g.random(int(secondi * 8) + 1) ** 3, 2000)[:n]
    inv = np.convolve(inv, np.ones(400) / 400, mode="same")
    return g.normal(0, 0.25, n) * inv


@pytest.fixture(scope="module")
def suoni(tmp_path_factory):
    import numpy as np

    d = tmp_path_factory.mktemp("suoni")
    x = _parlato(30, 1)
    g = np.random.default_rng(9)
    # l'altro microfono parte 3,217 s dopo, e' piu' piano, sordo e con un fruscio
    y = np.convolve(x[int(3.217 * 16000):], np.ones(6) / 6, mode="same") * 0.3
    y = np.concatenate([y, _parlato(5, 3) * 0.3]) + g.normal(0, 0.004, y.size + 5 * 16000)
    return {"camera": _scrivi_wav(d / "a.wav", x), "mic": _scrivi_wav(d / "b.wav", y),
            "altro": _scrivi_wav(d / "c.wav", _parlato(30, 77))}


def test_scarto_fra_due_microfoni(suoni):
    r = sincrono.confronta(suoni["camera"], suoni["mic"])
    assert r["sure"] and r["offset"] == pytest.approx(-3.217, abs=0.004)
    assert sincrono.confronta(suoni["mic"], suoni["camera"])["offset"] == pytest.approx(3.217, abs=0.004)
    assert not sincrono.confronta(suoni["camera"], suoni["altro"])["sure"]


def test_sincronizza_sposta_e_zittisce(store, suoni):
    a = _clip(store, suoni["camera"], start=10, in_=2, duration=20)
    b = _clip(store, suoni["mic"], track_id=store.add_track("audio").id, start=0, in_=1, duration=15)
    c = _clip(store, suoni["altro"], track_id=store.add_track("audio").id, start=5, duration=5)
    e = sincrono.sincronizza(store, a.id, [b.id, c.id], mute="reference")["clips"]
    # mic: il suo secondo 1 e' il secondo 4,217 della camera, cioe' 10 + 2,217 in timeline
    assert store.clip_or_die(b.id)[1].start == pytest.approx(12.217, abs=0.005)
    assert e[0]["moved"] and not e[1]["moved"] and store.clip_or_die(c.id)[1].start == 5
    assert store.clip_or_die(a.id)[1].audio.mute and not store.clip_or_die(b.id)[1].audio.mute


def test_sincronizza_prima_dell_inizio_accorcia(store, suoni):
    b = _clip(store, suoni["mic"], start=0, duration=20)
    a = _clip(store, suoni["camera"], track_id=store.add_track("audio").id, start=0, duration=20)
    sincrono.sincronizza(store, b.id, [a.id])
    c = store.clip_or_die(a.id)[1]
    assert c.start == 0 and c.in_ == pytest.approx(3.217, abs=0.005)
    assert c.duration == pytest.approx(16.783, abs=0.005)


# ---- frasi rifatte --------------------------------------------------------


def _tr(*frasi):
    """[(inizio, "parole")] -> trascrizione, 0,3 s a parola."""
    segs = []
    for t, testo in frasi:
        ws = [{"t": round(t + i * 0.3, 2), "e": round(t + i * 0.3 + 0.25, 2), "w": w, "p": 0.9}
              for i, w in enumerate(testo.split())]
        segs.append({"start": ws[0]["t"], "end": ws[-1]["e"], "text": testo, "words": ws})
    return {"segments": segs}


RIFATTA = _tr((0, "ciao a tutti ragazzi"), (3, "oggi vi mostro come"),
              (6, "oggi vi mostro come si monta un video."), (10, "prima cosa importante apriamo il programma"),
              (14, "prima cosa importante apriamo il programma vedit"), (18, "e poi si importa il girato"))


def test_riprese_tiene_l_ultima():
    r = cleanup.riprese(RIFATTA)
    assert [(x["start"], x["end"]) for x in r] == [(3, 6), (10, 14)]
    assert r[0]["kept"].endswith("un video.")


def test_riprese_non_tocca_cio_che_non_si_ripete():
    # A B A' B': ogni frase toglie solo se stessa, e in mezzo resta cio' che e' unico
    r = cleanup.riprese(_tr((0, "il gatto dorme sul divano"), (3, "una frase tutta diversa qui"),
                            (6, "il gatto dorme sul divano"), (9, "fine del racconto per oggi")))
    assert [(x["start"], x["end"]) for x in r] == [(0, 3)]
    assert not cleanup.riprese(_tr((0, "si si"), (2, "si si"), (4, "grazie"), (6, "grazie")))
    assert not cleanup.riprese(_tr((0, "il gatto dorme sul divano"), (200, "il gatto dorme sul divano")))


def test_togli_riprese_dalla_clip(store, suoni, monkeypatch):
    monkeypatch.setattr(cleanup.analyze, "transcribe", lambda *a, **k: RIFATTA)
    c = _clip(store, suoni["camera"], start=2, duration=25)
    r = cleanup.togli_riprese(store, c.id)
    assert len(r["retakes"]) == 2 and "next_step" in r
    assert len(store.clip_or_die(c.id)[0].clips) == 1
    r = cleanup.togli_riprese(store, c.id, apply=True, keep=[1])
    assert r["tagli"] == 1 and r["secondi_tolti"] == pytest.approx(3, abs=0.01)


def test_riprese_con_la_versione_buona_fuori_dalla_clip(store, suoni, monkeypatch):
    monkeypatch.setattr(cleanup.analyze, "transcribe", lambda *a, **k: RIFATTA)
    c = _clip(store, suoni["camera"], start=0, duration=5.9)      # finisce prima della ripresa buona
    assert cleanup.togli_riprese(store, c.id)["retakes"] == []


# ---- render veri ----------------------------------------------------------


def _pixel(path, t):
    import numpy as np

    r = subprocess.run([ffmpeg.binary("ffmpeg"), "-v", "error", "-ss", str(t), "-i", str(path),
                        "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
                       capture_output=True, check=True)
    return np.frombuffer(r.stdout, np.uint8).astype(int)


@pytest.mark.slow
def test_render_del_fermo(store, assets, tmp_path):
    from vedit import render

    c = _clip(store, assets["blue"], start=0, duration=3)
    store.freeze_frame(c.id, 1.0, 1.0)
    out = render.render(store.project, render.RenderOptions(output=str(tmp_path / "o.mp4"))).output
    fermo_a, fermo_b = _pixel(out, 1.2), _pixel(out, 1.8)
    assert abs(fermo_a - fermo_b).mean() < 1.5
    # e' davvero il fotogramma del secondo 1, con gli stessi colori
    assert abs(fermo_a - _pixel(assets["blue"], 1.0)).mean() < 6
    assert abs(_pixel(out, 2.6) - _pixel(assets["blue"], 1.6)).mean() < 6


@pytest.mark.slow
def test_render_della_rampa(store, assets, tmp_path):
    from vedit import render

    c = _clip(store, assets["blue"], start=0, duration=4)
    r = store.speed_ramp(c.id, "speed_up")
    res = render.render(store.project, render.RenderOptions(output=str(tmp_path / "o.mp4")))
    assert res.duration == pytest.approx(r["duration"], abs=0.09)
    # a meta' uscita si vede il punto della sorgente che dice la timeline
    meta = r["duration"] * 0.7
    x = next(c for t in store.project.tracks for c in t.clips if c.start <= meta < c.end)
    atteso = x.in_ + (meta - x.start) * x.speed
    scarti = {d: abs(_pixel(res.output, meta) - _pixel(assets["blue"], max(0, atteso + d))).mean()
              for d in (-0.6, -0.04, 0, 0.04, 0.6)}
    assert min(scarti[-0.04], scarti[0], scarti[0.04]) < min(scarti[-0.6], scarti[0.6])
