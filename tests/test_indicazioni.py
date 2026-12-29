"""Punti, riquadri ed elementi indicati sull'inquadratura (indicazioni.py)."""

import pytest

from vedit import chat, conversazioni, indicazioni, llm
from vedit.model import Media
from vedit.store import Store


@pytest.fixture
def con_ripresa():
    """Una ripresa 4K in un progetto 1080p, che parte a 2 secondi."""
    s = Store.create("t", "1080p")
    s.project.media.append(Media(id="m1", path="/x/a.mp4", duration=20, width=3840, height=2160))
    c = s.add_clip("m1", start=2, duration=6)
    return s, c


@pytest.fixture
def senza_immagini(monkeypatch):
    chiesti = []
    monkeypatch.setattr(chat, "_fotogramma", lambda store, t, segni=None: chiesti.append((round(t, 2), segni)) or "x.png")
    return chiesti


def test_un_punto_dice_dove_su_che_clip_e_con_la_nota(con_ripresa, senza_immagini):
    s, c = con_ripresa
    testo, immagini = chat.riferimenti(s, [
        {"kind": "point", "t": 3, "id": c.id, "dt": 1, "x": .25, "y": .5, "nota": "togli il microfono"}])
    assert "[1] un punto" in testo and "x=480 y=540" in testo and "togli il microfono" in testo
    assert c.id in testo and "a 1.00s dal suo inizio" in testo
    assert "[0.25, 0.5] della sorgente" in testo
    assert indicazioni.DA_FARE in testo
    assert immagini == [{"etichetta": "[1]", "path": "x.png"}]


def test_i_segni_dello_stesso_istante_stanno_in_un_immagine_sola(con_ripresa, senza_immagini):
    s, c = con_ripresa
    _, immagini = chat.riferimenti(s, [
        {"kind": "point", "t": 3, "x": .1, "y": .1},
        {"kind": "point", "t": 5, "x": .1, "y": .1},
        {"kind": "area", "t": 3, "x": .5, "y": .5, "w": .2, "h": .2}])
    assert [i["etichetta"] for i in immagini] == ["[1] [3]", "[2]"]
    assert [[n for n, _ in segni] for _, segni in senza_immagini] == [[1, 3], [2]]


def test_il_segno_segue_la_clip_che_si_e_spostata(con_ripresa, senza_immagini):
    s, c = con_ripresa
    r = {"kind": "point", "t": 3, "id": c.id, "dt": 1, "x": .5, "y": .5}
    s.move_clip(c.id, start=10)
    assert indicazioni.istante(s.project, r) == pytest.approx(11)
    s.remove_clip(c.id)
    assert indicazioni.istante(s.project, r) == 3
    assert "non esiste piu'" in chat.riferimenti(s, [r])[0]


def test_coordinate_per_gli_effetti_prima_della_trasformazione(con_ripresa):
    s, c = con_ripresa
    area = {"kind": "area", "x": .5, "y": .5, "w": .25, "h": .25}
    assert indicazioni.sulla_clip(c, 0, area, 1920, 1080) == pytest.approx((960, 540, 480, 270))
    s.set_transform(c.id, scale=2, x=100)
    # stessi numeri di tela.areaSuClip nella UI
    assert indicazioni.sulla_clip(c, 0, area, 1920, 1080) == pytest.approx((910, 540, 240, 135))
    s.set_transform(c.id, scale=1, x={"kf": [{"t": 0, "v": 0}, {"t": 2, "v": 200}]})
    assert indicazioni.sulla_clip(c, 1, area, 1920, 1080)[0] == pytest.approx(860)


def test_frazioni_della_sorgente_con_le_bande_nere():
    s = Store.create("t", "1080p")
    m = Media(id="m1", path="/x/v.mp4", duration=20, width=1080, height=1920)   # verticale: occupa il centro
    s.project.media.append(m)
    c = s.add_clip("m1", start=0, duration=6)
    assert indicazioni.nella_sorgente(c, m, (960, 540, 0, 0), 1920, 1080)[:2] == [.5, .5]
    assert indicazioni.nella_sorgente(c, m, (10, 540, 0, 0), 1920, 1080) is None
    s.set_clip(c.id, fit="cover")
    assert indicazioni.nella_sorgente(c, m, (0, 540, 0, 0), 1920, 1080)[:2] == [0, .5]


def test_una_clip_indicata_mentre_la_si_guarda_porta_quel_fotogramma(con_ripresa, senza_immagini):
    s, c = con_ripresa
    chat.riferimenti(s, [{"kind": "clip", "id": c.id, "dt": .5}, {"kind": "clip", "id": c.id}])
    assert [t for t, _ in senza_immagini] == [2.5, 5.0]


def test_solo_le_note_bastano_come_richiesta(con_ripresa, senza_immagini, monkeypatch):
    s, c = con_ripresa
    visti = {}

    def finto(p, cfg, sistema, tools, messaggi, contenuto, run_op, fermo):
        visti["testi"] = [b["text"] for b in contenuto if b["type"] == "text"]
        yield {"type": "text", "text": "ok"}

    monkeypatch.setattr(llm, "attivo", lambda: ({"id": "x", "tipo": "openai", "nome": "x"}, {"accesso": "editor"}))
    monkeypatch.setattr(llm, "run_openai", finto)
    monkeypatch.setattr(llm, "immagine", lambda p: {"type": "image"})
    list(chat.run(s, {}, "", lambda n, a: "{}",
                  refs=[{"kind": "point", "t": 3, "x": .5, "y": .5, "nota": "piu' luce qui"}]))
    assert visti["testi"][-1] == indicazioni.SOLO_NOTE
    assert any("piu' luce qui" in t for t in visti["testi"])


def test_le_note_restano_nel_racconto_della_conversazione():
    assert conversazioni.testo([{"role": "user", "text": "", "refs": [{"nota": "via il palo"}, {"kind": "time"}]}]) \
        == "Utente: via il palo"


@pytest.mark.slow
def test_il_foglio_ha_i_segni_e_gli_ingrandimenti_puliti():
    from PIL import Image

    s = Store.create("t", "720p")
    s.add_color("#0000ff", duration=2)
    _, immagini = chat.riferimenti(s, [{"kind": "point", "t": 1, "x": .5, "y": .5},
                                       {"kind": "area", "t": 1, "x": .1, "y": .1, "w": .2, "h": .2}])
    im = Image.open(immagini[0]["path"]).convert("RGB")
    assert len(immagini) == 1 and im.size == (1280, 720 + indicazioni.RIQUADRO + 8)
    raggio = round(720 / 45)
    assert im.getpixel((640 - raggio, 360))[0] > 200          # il cerchio
    assert im.getpixel((640, 360))[2] > 200                   # il centro resta visibile
    # nell'ingrandimento del punto il cerchio non c'e': al centro e intorno solo l'immagine
    y = 720 + 8 + 100
    assert all(im.getpixel((x, y))[2] > 200 and im.getpixel((x, y))[0] < 60 for x in range(60, 160, 10))
