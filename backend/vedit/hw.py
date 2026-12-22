"""Rilevamento accelerazione hardware.

La presenza dell'encoder nella build non basta: NVENC compila sempre ma fallisce
a runtime se driver/GPU non ci sono. Facciamo una prova reale di 1 frame e la
mettiamo in cache su disco.

Codifica e decodifica accelerate sono due cose distinte e vanno provate
separatamente: NVENC puo' codificare benissimo su una macchina dove il
decodificatore DXVA2 non riesce nemmeno a creare il device Direct3D. Dare per
buona la decodifica perche' funziona la codifica e' proprio come si arriva a un
ffmpeg che esce con 0xC0000005 a meta' render.

Provarle separatamente pero' non basta, ed e' l'errore che questo modulo faceva:
passano tutte e due e poi il render fallisce lo stesso, perche' e' la *coppia* a
non reggere. Su una macchina con grafica ibrida ``-hwaccel d3d11va`` fa nascere
il device sull'adattatore sbagliato e NVENC, che da quel device deriva il
proprio, risponde ``OpenEncodeSessionEx failed: no encode device`` — con un solo
ingresso, non sotto carico. Quindi la decodifica accelerata si dichiara buona
solo se sopravvive *insieme* all'encoder che useremo davvero, e se la coppia non
regge si tiene l'encoder (vale molto) e si butta la decodifica (vale poco).
"""

from __future__ import annotations

import json
import os
import threading
import time
from dataclasses import asdict, dataclass
from pathlib import Path

from . import ffmpeg

CACHE_TTL = 7 * 24 * 3600

# Preferenza per codec: il primo che passa la prova vince.
CANDIDATES = {
    "h264": ["h264_nvenc", "h264_qsv", "h264_amf", "libx264"],
    "hevc": ["hevc_nvenc", "hevc_qsv", "hevc_amf", "libx265"],
    "av1": ["av1_nvenc", "av1_qsv", "av1_amf", "libsvtav1", "libaom-av1"],
}

# Metodi di decodifica accelerata, in ordine di preferenza. Niente "auto": e'
# ffmpeg a scegliere, e su Windows sceglie spesso proprio quello che non regge
# piu' contesti aperti insieme.
DECODERS = (
    ["d3d11va", "cuda", "qsv", "dxva2"] if os.name == "nt"
    else ["cuda", "vaapi", "qsv", "videotoolbox"]
)


@dataclass
class HWInfo:
    encoders: dict  # codec -> encoder scelto
    working: list  # encoder hw verificati
    checked_at: float = 0.0
    # metodo di decodifica accelerata verificato ("" = nessuno utilizzabile)
    hwaccel: str = ""

    def encoder_for(self, codec: str, prefer_hw: bool = True) -> str:
        # i mezzanine non hanno una versione GPU: sono intra-frame, li fa la CPU
        if codec in MEZZANINE:
            return MEZZANINE[codec]
        if codec == "av1":
            enc = self.encoders.get("av1", "")
            if enc and not prefer_hw and self.is_hw(enc):
                enc = next((e for e in ("libsvtav1", "libaom-av1") if e in ffmpeg.encoders()), "")
            if not enc:
                # prima usciva un H.264 senza dirlo a nessuno
                raise ValueError("this ffmpeg has no AV1 encoder: export in h264 or hevc")
            return enc
        if not prefer_hw:
            return {"h264": "libx264", "hevc": "libx265"}.get(codec, "libx264")
        return self.encoders.get(codec, "libx264")

    def is_hw(self, enc: str) -> bool:
        return enc in self.working


def _cache_file() -> Path:
    base = os.environ.get("VEDIT_CACHE") or (Path.home() / ".vedit")
    p = Path(base)
    p.mkdir(parents=True, exist_ok=True)
    return p / "hw.json"


def _test_encoder(enc: str) -> bool:
    """Codifica 1 frame di test; se esce 0 l'encoder e' realmente usabile."""
    null = "NUL" if os.name == "nt" else "/dev/null"
    args = [
        ffmpeg.binary("ffmpeg"), "-hide_banner", "-loglevel", "error", "-nostdin", "-y",
        "-f", "lavfi", "-i", "color=c=black:s=320x240:r=25:d=0.1",
        "-c:v", enc, "-frames:v", "1", "-f", "null", null,
    ]
    try:
        return ffmpeg.run(args, timeout=30, check=False).returncode == 0
    except Exception:
        return False


def _probe_file() -> Path | None:
    """File h264 minimo su cui provare la decodifica accelerata."""
    f = _cache_file().with_name("hwprobe.mp4")
    if f.exists() and f.stat().st_size > 0:
        return f
    args = [
        ffmpeg.binary("ffmpeg"), "-hide_banner", "-loglevel", "error", "-nostdin", "-y",
        "-f", "lavfi", "-i", "testsrc=s=320x240:r=25:d=1",
        "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", str(f),
    ]
    try:
        if ffmpeg.run(args, timeout=60, check=False).returncode == 0 and f.stat().st_size > 0:
            return f
    except Exception:
        pass
    return None


def _test_hwaccel(method: str, probe: Path, encoder: str = "") -> bool:
    """Prova la decodifica accelerata come la usa il render davvero.

    Due condizioni che con un ingresso solo e senza encoder non si vedono:

    - **piu' ingressi insieme** - il render apre un contesto per clip (video e
      audio separati) e certi metodi cedono solo li'; due ingressi sono il
      minimo che riproduca la cosa;
    - **l'encoder vero a valle** - se e' un encoder GPU deriva il proprio device
      da quello del decodificatore, e la coppia puo' non reggere anche quando i
      due pezzi presi da soli passano. Senza questo controllo si promette
      un'accelerazione che al primo render va buttata.
    """
    args = [ffmpeg.binary("ffmpeg"), "-hide_banner", "-loglevel", "error", "-nostdin", "-y"]
    for _ in range(2):
        args += ["-hwaccel", method, "-i", str(probe)]
    args += ["-map", "0:v:0", "-frames:v", "5"]
    args += ["-c:v", encoder] if encoder else ["-c:v", "rawvideo"]
    args += ["-f", "null", "NUL" if os.name == "nt" else "/dev/null"]
    try:
        return ffmpeg.run(args, timeout=60, check=False).returncode == 0
    except Exception:
        return False


_serratura = threading.Lock()
_in_corso = threading.Event()


def _letta() -> tuple[HWInfo | None, bool]:
    """(rilevamento salvato, e' ancora fresco). None se manca o l'elenco e' cambiato."""
    try:
        data = json.loads(_cache_file().read_text(encoding="utf-8"))
        # "hwaccel" assente = cache scritta prima che la decodifica venisse
        # verificata; "candidati" diverso = scritta con un altro elenco di encoder
        if "hwaccel" not in data or data.pop("candidati", None) != CANDIDATES:
            return None, False
        return HWInfo(**data), time.time() - data.get("checked_at", 0) < CACHE_TTL
    except Exception:
        return None, False


def subito() -> HWInfo:
    """Quello che si sa adesso, senza aspettare: la prova vera va in sottofondo.

    Provare encoder e decodifica costa una decina di secondi: fatto mentre
    l'interfaccia chiedeva lo stato, lasciava la pagina vuota per tutto quel tempo.
    """
    info, fresca = _letta()
    if not fresca and not _in_corso.is_set():
        _in_corso.set()

        def prova() -> None:
            try:
                detect(force=True)
            finally:
                _in_corso.clear()

        threading.Thread(target=prova, daemon=True, name="hw").start()
    return info or HWInfo(encoders={}, working=[])


def detect(force: bool = False) -> HWInfo:
    if not force:
        info, fresca = _letta()
        if info is not None and fresca:
            return info
    prima = time.time()
    with _serratura:      # chi arriva mentre un altro prova ne aspetta l'esito
        info, fresca = _letta()
        if info is not None and fresca and info.checked_at >= prima:
            return info
        if not force and info is not None and fresca:
            return info
        return _prova_tutto()


def _prova_tutto() -> HWInfo:
    cache = _cache_file()
    available = ffmpeg.encoders()
    chosen: dict[str, str] = {}
    working: list[str] = []
    for codec, cands in CANDIDATES.items():
        for enc in cands:
            if enc not in available:
                continue
            if enc.startswith(("lib", "libsvt")):
                chosen.setdefault(codec, enc)
                break
            if _test_encoder(enc):
                chosen[codec] = enc
                working.append(enc)
                break

    # La decodifica accelerata va provata insieme all'encoder che useremo: e' la
    # coppia a dover reggere, non i due pezzi separati. Se nessun metodo
    # sopravvive all'encoder GPU si resta senza decodifica accelerata e si tiene
    # l'encoder, che e' di gran lunga la meta' che fa risparmiare tempo.
    hwaccel = ""
    probe = _probe_file() if working else None
    if probe is not None:
        enc = chosen.get("h264", "")
        enc = enc if enc in working else ""
        hwaccel = next((m for m in DECODERS if _test_hwaccel(m, probe, enc)), "")

    info = HWInfo(encoders=chosen, working=working, checked_at=time.time(), hwaccel=hwaccel)
    try:
        cache.write_text(json.dumps({**asdict(info), "candidati": CANDIDATES}, indent=2), encoding="utf-8")
    except OSError:
        pass
    return info


# codec da montaggio/consegna: ogni fotogramma a se', 10 bit, si scambiano con
# Premiere, Resolve, Avid e Final Cut senza perdere qualita'
MEZZANINE = {"prores": "prores_ks", "dnxhr": "dnxhd"}
# livello di qualita' -> profilo; "max" e' 4444 per ProRes, HQX (10 bit) per DNxHR
PRORES_PROFILI = ["proxy", "standard", "hq", "4444"]
DNXHR_PROFILI = ["dnxhr_lb", "dnxhr_sq", "dnxhr_hq", "dnxhr_hqx"]
_PRORES_NUM = {"proxy": 0, "lt": 1, "standard": 2, "hq": 3, "4444": 4}


# encoder di consegna che tengono i 10 bit, e come li vogliono
DIECI_BIT = {"hevc_nvenc": "p010le", "av1_nvenc": "p010le", "libx265": "yuv420p10le",
             "libsvtav1": "yuv420p10le", "libaom-av1": "yuv420p10le"}


def pix_fmt(enc: str, quality: str = "high", profondo: bool = False) -> str:
    """Formato dei pixel in uscita: 4:2:0 per la consegna (10 bit se il render li ha e il
    codec li tiene), 4:2:2 a 10 bit per i mezzanine."""
    if profondo and enc in DIECI_BIT:
        return DIECI_BIT[enc]
    q = {"draft": 0, "medium": 1, "high": 2, "max": 3}.get(quality, 2)
    if enc == "prores_ks":
        return "yuv444p10le" if q == 3 else "yuv422p10le"
    if enc == "dnxhd":
        return "yuv422p10le" if q == 3 else "yuv422p"
    return "yuv420p"


def encoder_args(enc: str, quality: str = "high", bitrate: str | None = None) -> list[str]:
    """Argomenti di codifica tarati per encoder e livello qualita'.

    ``bitrate`` (es. ``"12M"``) vale per *tutti* gli encoder, non solo per quelli
    GPU: chi lo chiede vuole un file di una certa taglia, e non ottenerlo perche'
    dietro e' entrato x264 al posto di NVENC e' solo un modo silenzioso di
    ignorare la richiesta. Con il bitrate indicato si passa a codifica a taglia
    controllata (VBR con tetto) e la scala ``quality`` regola solo lo sforzo del
    preset, non piu' il fattore di qualita'.
    """
    q = {"draft": 0, "medium": 1, "high": 2, "max": 3}.get(quality, 2)

    # intra-frame a profilo fisso: il bitrate lo decide il profilo, non si chiede
    if enc == "prores_ks":
        return ["-c:v", enc, "-profile:v", str(_PRORES_NUM[PRORES_PROFILI[q]]), "-vendor", "apl0"]
    if enc == "dnxhd":
        return ["-c:v", enc, "-profile:v", DNXHR_PROFILI[q]]
    if "nvenc" in enc:
        preset = ["p1", "p4", "p5", "p7"][q]
        if bitrate:
            return ["-c:v", enc, "-preset", preset, "-b:v", bitrate, "-maxrate", bitrate,
                    "-bufsize", _bufsize(bitrate)]
        cq = [34, 26, 21, 17][q]
        return ["-c:v", enc, "-preset", preset, "-tune", "hq", "-rc", "vbr", "-cq", str(cq),
                "-b:v", "0", "-spatial-aq", "1", "-temporal-aq", "1", "-rc-lookahead", "20"]
    if "qsv" in enc:
        preset = ["veryfast", "medium", "slow", "veryslow"][q]
        if bitrate:
            return ["-c:v", enc, "-preset", preset, "-b:v", bitrate,
                    "-maxrate", bitrate, "-bufsize", _bufsize(bitrate)]
        return ["-c:v", enc, "-global_quality", str([32, 26, 22, 18][q]), "-preset", preset]
    if "amf" in enc:
        if bitrate:
            return ["-c:v", enc, "-quality", ["speed", "balanced", "quality", "quality"][q],
                    "-rc", "vbr_peak", "-b:v", bitrate, "-maxrate", bitrate,
                    "-bufsize", _bufsize(bitrate)]
        return ["-c:v", enc, "-quality", ["speed", "balanced", "quality", "quality"][q],
                "-rc", "cqp", "-qp_i", str([32, 26, 22, 18][q]), "-qp_p", str([34, 28, 24, 20][q])]
    if enc == "libx265":
        preset = ["ultrafast", "medium", "slow", "slower"][q]
        if bitrate:
            return ["-c:v", enc, "-preset", preset, "-b:v", bitrate,
                    "-maxrate", bitrate, "-bufsize", _bufsize(bitrate), "-tag:v", "hvc1"]
        return ["-c:v", enc, "-preset", preset, "-crf", str([32, 26, 22, 18][q]), "-tag:v", "hvc1"]
    if enc == "libsvtav1":
        preset = str([10, 8, 6, 4][q])
        if bitrate:
            return ["-c:v", enc, "-preset", preset, "-b:v", bitrate,
                    "-maxrate", bitrate, "-bufsize", _bufsize(bitrate)]
        return ["-c:v", enc, "-preset", preset, "-crf", str([40, 34, 30, 26][q])]
    if enc == "libaom-av1":
        # cpu-used piu' basso migliora di un soffio e costa minuti
        veloce = ["-cpu-used", str([8, 6, 5, 4][q]), "-row-mt", "1", "-tiles", "2x2"]
        if bitrate:
            return ["-c:v", enc, "-b:v", bitrate, "-maxrate", bitrate,
                    "-bufsize", _bufsize(bitrate), *veloce]
        return ["-c:v", enc, "-crf", str([40, 34, 30, 24][q]), "-b:v", "0", *veloce]
    if enc == "libvpx-vp9":
        # Il predefinito (cpu-used 1, una colonna) usava pochi core. Misurato a 720p:
        # 4 con le colonne e' 2,3 volte piu' veloce, file piu' piccolo, SSIM -0,001.
        veloce = ["-deadline", "good", "-cpu-used", str([6, 5, 4, 2][q]),
                  "-row-mt", "1", "-tile-columns", "2"]
        if bitrate:
            return ["-c:v", enc, "-b:v", bitrate, "-maxrate", bitrate,
                    "-bufsize", _bufsize(bitrate), *veloce]
        return ["-c:v", enc, "-crf", str([40, 34, 30, 26][q]), "-b:v", "0", *veloce]
    # libx264 e fallback
    preset = ["ultrafast", "medium", "slow", "slower"][q]
    if bitrate:
        return ["-c:v", enc, "-preset", preset, "-b:v", bitrate,
                "-maxrate", bitrate, "-bufsize", _bufsize(bitrate)]
    return ["-c:v", enc, "-preset", preset, "-crf", str([28, 23, 19, 16][q])]


def _bufsize(bitrate: str) -> str:
    try:
        n = float(bitrate.rstrip("kKmM"))
        unit = bitrate[-1] if bitrate[-1].isalpha() else ""
        return f"{n * 2:.0f}{unit}"
    except (ValueError, IndexError):
        return bitrate
