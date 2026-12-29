"""Lo spettro di un suono, istante per istante: le onde dentro ai grafici degli effetti audio.

Solo i conti: i campioni, prima e dopo un effetto, li porta ``onde.py``.
"""

from __future__ import annotations

from .pigro import np

BANDE = 72                       # colonne del grafico, equidistanti all'orecchio
F_MIN, F_MAX = 20.0, 20000.0
SR = 44100
FFT = 4096
PASSO = 1 / 30                   # un'istantanea a fotogramma: fra due il browser sfuma
FONDO_DB = -90.0                 # 0 nel grafico; 255 = 0 dB


def frequenze() -> list[float]:
    return [F_MIN * (F_MAX / F_MIN) ** (i / (BANDE - 1)) for i in range(BANDE)]


def calcola(campioni, prima=()) -> "np.ndarray":
    """Matrice istanti x bande, in dB sul fondo scala, compressa in 0..255.

    ``prima`` sono i campioni che precedono: senza, il primo istante di un tratto
    preso a meta' vedrebbe mezza finestra di silenzio.
    """
    passo = int(SR * PASSO)
    n = max(1, (len(campioni) + passo - 1) // passo)
    testa = np.zeros(FFT // 2, np.float32)
    if len(prima):
        coda = np.asarray(prima, np.float32)[-(FFT // 2):]
        testa[len(testa) - len(coda):] = coda
    x = np.concatenate([testa, campioni, np.zeros(FFT, np.float32)])
    finestra = np.hanning(FFT).astype(np.float32)
    # ogni banda prende il picco fra i suoi confini: cosi' un fischio non sparisce nella media
    f = np.array(frequenze())
    r = (F_MAX / F_MIN) ** (0.5 / (BANDE - 1))
    a = np.clip(np.floor(f / r * FFT / SR).astype(int), 1, FFT // 2)
    b = np.maximum(a + 1, np.clip(np.ceil(f * r * FFT / SR).astype(int), 1, FFT // 2 + 1))
    out = np.zeros((n, BANDE), np.uint8)
    for da in range(0, n, 512):           # a blocchi, per non tenere tutto in memoria
        idx = np.arange(da, min(n, da + 512)) * passo
        m = np.abs(np.fft.rfft(np.stack([x[i:i + FFT] for i in idx]) * finestra, axis=1)) * (4 / FFT)
        picchi = np.stack([m[:, i:j].max(axis=1) for i, j in zip(a, b)], axis=1)
        db = 20 * np.log10(np.maximum(picchi, 1e-6))
        out[da:da + 512] = np.clip((db - FONDO_DB) / -FONDO_DB * 255, 0, 255).astype(np.uint8)
    return out
