"""Le onde dietro all'equalizzatore: un tono deve stare alla sua frequenza e al suo livello."""

import pytest

from vedit import spettro
from vedit.pigro import np


@pytest.mark.parametrize("hz", [60, 1000, 9000])
def test_un_tono_sta_al_suo_posto(hz):
    t = np.arange(spettro.SR * 2) / spettro.SR
    m = spettro.calcola((0.5 * np.sin(2 * np.pi * hz * t)).astype(np.float32))
    col = m[len(m) // 2]
    f = spettro.frequenze()[int(col.argmax())]
    assert f == pytest.approx(hz, rel=0.15)
    db = col.max() / 255 * -spettro.FONDO_DB + spettro.FONDO_DB
    assert db == pytest.approx(-6, abs=1.6)
    assert m[0].shape == (spettro.BANDE,) and len(m) == pytest.approx(2 / spettro.PASSO, abs=1)


def test_silenzio_e_file_corto():
    assert not spettro.calcola(np.zeros(spettro.SR, np.float32)).any()
    assert len(spettro.calcola(np.zeros(10, np.float32))) == 1


def test_un_tratto_preso_a_meta_parte_gia_pieno():
    t = np.arange(spettro.SR) / spettro.SR
    x = (0.5 * np.sin(2 * np.pi * 1000 * t)).astype(np.float32)
    intero, meta = spettro.calcola(x), spettro.calcola(x[spettro.SR // 2:], x[:spettro.SR // 2])
    assert abs(int(meta[0].max()) - int(intero[15].max())) <= 1
    assert int(spettro.calcola(x[spettro.SR // 2:])[0].max()) < int(meta[0].max()) - 10
