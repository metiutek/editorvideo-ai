"""Un pezzo di timeline mostra gli stessi fotogrammi dell'export, anche a cadenze diverse."""
from __future__ import annotations

import subprocess

import pytest

from vedit import ffmpeg, monitor, render
from vedit.store import Store

pytestmark = pytest.mark.slow
LATO = 32


def _numeri(file, *prima) -> list[int]:
    """Il numero scritto in ogni fotogramma: la luminosita' delle quattro strisce, in base 4."""
    grezzo = subprocess.run([ffmpeg.binary("ffmpeg"), "-v", "error", *prima, "-i", str(file), "-vf", f"scale={LATO}:{LATO}:flags=area,format=gray",
                             "-f", "rawvideo", "-"], capture_output=True, check=True).stdout
    quadro = LATO * LATO
    out = []
    for i in range(0, len(grezzo) - quadro + 1, quadro):
        riga = grezzo[i + quadro // 2: i + quadro // 2 + LATO]
        cifre = [round((riga[4 + 8 * k] - 16) / 60) for k in range(4)]
        out.append(sum(c * 4 ** (3 - k) for k, c in enumerate(cifre)))
    return out


@pytest.fixture(scope="module")
def contato(tmp_path_factory):
    """Dieci secondi a 24 fps in cui ogni fotogramma porta scritto il proprio numero."""
    f = tmp_path_factory.mktemp("cadenza") / "contato.mp4"
    cifra = "+".join(f"between(X\\,{40 * k}\\,{40 * k + 39})*mod(floor(N/{4 ** (3 - k)})\\,4)" for k in range(4))
    subprocess.run([ffmpeg.binary("ffmpeg"), "-v", "error", "-f", "lavfi", "-i", "color=black:s=160x90:r=24:d=10", "-vf",
                    f"format=yuv420p,geq=lum='16+60*({cifra})':cb=128:cr=128", "-c:v", "libx264", "-crf", "4", "-pix_fmt", "yuv420p", str(f)], check=True)
    assert _numeri(f)[:9] == list(range(9))
    return str(f)


@pytest.mark.parametrize("velocita,attacco", [(1.0, 0.0), (1.0, 0.77), (1.5, 0.3)])
def test_pezzi_e_fotogrammi_uguali_all_export(contato, tmp_path, velocita, attacco):
    s = Store.create(preset="720p")
    s.set_settings(width=320, height=180, fps=30) if hasattr(s, "set_settings") else None
    m = s.import_media([contato])[0]
    c = s.add_clip(m.id, start=0, in_=attacco, duration=5)
    if velocita != 1.0:
        s.set_speed(c.id, velocita)
    p = s.project
    fine = min(4.0, p.duration())
    tutto = tmp_path / "tutto.mp4"
    render.render(p, render.RenderOptions(output=str(tutto), end=fine, quality="high", prefer_hw=False, audio=False))
    vero = _numeri(tutto)
    fps = p.settings.fps
    assert len(vero) == round(fine * fps) and len(set(vero)) > 20
    # i pezzi del monitor, compreso uno che comincia a meta' clip
    for i, a in enumerate((0.0, 1.0, 1.4)):
        b = min(a + 2, fine)
        wd = tmp_path / f"wd{i}"
        wd.mkdir()
        out = tmp_path / f"pezzo{i}.mp4"
        subprocess.run(monitor.comando(p, monitor.Pezzo("video", i, a, b, "x"), wd, out), check=True, capture_output=True)
        assert _numeri(out) == vero[round(a * fps):round(b * fps)], f"pezzo da {a}"
    # il fotogramma da fermi, prima e dopo che le riprese siano gia' decodificate
    for k in (1, 2, 3, 4, 38, 52, 55):
        t = (k + 0.5) / fps
        for caldo in (False, True):
            if caldo:
                render.scalda(p, t, 320)
            uno = render.render_frame(p, t, str(tmp_path / "uno.png"), 320)
            assert _numeri(uno) == [vero[k]], f"fotogramma {k}, caldo={caldo}"
