"""Lo stile di chi monta, misurato sui suoi video finiti.

Una preferenza detta si salva con ``remember``. Ma quasi tutto il gusto non lo
dice nessuno: quanto durano i tagli, quanto sono grandi i titoli, quanto sta sotto
la musica. Sta nei video che l'utente ha *esportato*, cioe' approvato, e in cio'
che ha ritoccato a mano. Qui si misura, senza chiedere niente al modello:

- ``registra``: a ogni export intero, le misure del progetto (un video conta una
  volta sola: riesportarlo aggiorna le sue);
- ``ritocca``: le correzioni a mano su cose messe dall'assistente
  (``lezioni.Osservatore``), per vedere se vanno sempre dalla stessa parte;
- ``contesto``: il profilo in poche righe (in inglese: si leggono anche nell'editor), solo le voci su cui i video sono
  d'accordo. Piu' video si esportano, piu' e' preciso.

Il file e' ``~/.vedit/gusto.json`` (``VEDIT_CACHE`` lo sposta). Per un video di una
raccolta contano i video di quella raccolta, se sono abbastanza: due canali dello
stesso utente possono avere due stili.
"""

from __future__ import annotations

import json
import os
import threading
import time
from collections import Counter
from pathlib import Path
from statistics import median

from . import keyframes as kf

MAX_VIDEO = 60           # oltre, i piu' vecchi escono: il gusto cambia
MAX_RITOCCHI = 400
RECENTI = 20             # quanti video fanno il profilo
MIN_RITOCCHI = 3         # sotto, un ritocco e' un caso
ACCORDO = 0.6            # quota di video d'accordo perche' una scelta sia "di solito"

_lock = threading.Lock()


def _file() -> Path:
    return Path(os.environ.get("VEDIT_CACHE") or (Path.home() / ".vedit")) / "gusto.json"


def _leggi() -> dict:
    try:
        d = json.loads(_file().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        d = {}
    d = d if isinstance(d, dict) else {}
    return {"video": d.get("video") if isinstance(d.get("video"), dict) else {},
            "ritocchi": d.get("ritocchi") if isinstance(d.get("ritocchi"), list) else []}


def _scrivi(d: dict) -> None:
    f = _file()
    f.parent.mkdir(parents=True, exist_ok=True)
    tmp = f.with_name(f"~{f.name}")
    tmp.write_text(json.dumps(d, ensure_ascii=False, default=str), encoding="utf-8")
    os.replace(tmp, f)


# --------------------------------------------------------------------------
# misure di un progetto
# --------------------------------------------------------------------------


def _formato(w: int, h: int) -> str:
    from .store import rapporto

    return rapporto(w, h)


def _livello(v) -> float:
    """Il valore tipico di un guadagno: con i keyframe, la mediana dei punti."""
    if kf.is_kf(v):
        return float(median(float(p["v"]) for p in v["kf"]))
    return float(v or 0.0)


def misura(project) -> dict:
    """Le scelte di montaggio di un progetto, in numeri. Vuoto se non c'e' un montaggio."""
    s = project.settings
    visibili = [t for t in project.tracks if t.kind == "video" and not t.hidden]
    riprese = [c for t in visibili for c in t.clips if c.type == "media" and c.enabled]
    testi = [c for t in visibili for c in t.clips if c.type == "text" and c.enabled and c.text]
    grafiche = [c for t in visibili for c in t.clips if c.type == "html" and c.enabled]
    if not (riprese or testi or grafiche):
        return {}
    out: dict = {"formato": _formato(s.width, s.height), "fps": round(s.fps, 2),
                 "durata": round(project.duration(), 1)}
    if len(riprese) >= 3:
        out["taglio"] = round(median(c.duration for c in riprese), 2)
        # l'ultima clip non ha uno stacco dopo di se'
        con = [c.transition_out for c in riprese if c.transition_out.duration > 0]
        out["transizioni"] = round(len(con) / (len(riprese) - 1), 2)
        if con:
            out["transizione"] = Counter(x.type for x in con).most_common(1)[0][0]
            out["transizione_durata"] = round(median(x.duration for x in con), 2)
        out["movimento"] = round(sum(1 for c in riprese if any(
            kf.is_kf(v) for v in (c.transform.x, c.transform.y, c.transform.scale))) / len(riprese), 2)
    if testi:
        lato = min(s.width, s.height) or 1080
        # in centesimi del lato corto: 64 px dicono cose diverse a 720p e in 4k
        out["testo"] = round(100 * median(c.text.font_size for c in testi) / lato, 1)
        out["testo_colore"] = Counter(c.text.color.lower() for c in testi).most_common(1)[0][0]
        out["testo_riquadro"] = sum(c.text.box for c in testi) * 2 > len(testi)
        parole = [c.text.text for c in testi if any(x.isalpha() for x in c.text.text)]
        if parole:
            out["testo_maiuscolo"] = sum(x == x.upper() for x in parole) * 2 > len(parole)
    out["grafiche"] = len(grafiche)
    colore = [e.type for e in project.master.effects if e.enabled]
    colore += [e.type for c in riprese for e in c.effects if e.enabled and e.type != "matte"]
    out["effetti"] = [t for t, _ in Counter(colore).most_common(5)]
    musica = [c for t in project.tracks if t.kind == "audio" and not t.muted
              for c in t.clips if c.type == "media" and c.duration >= 8
              and not c.link and not c.audio.mute and "vo" != (t.name or "").lower()]
    if musica:
        out["musica_db"] = round(median(_livello(c.audio.gain_db) for c in musica), 1)
    return out


def registra(project, percorso: str | None) -> bool:
    """Un video finito: le sue misure entrano nel profilo. Falso se non c'e' niente da misurare."""
    if not percorso or not (m := misura(project)):
        return False
    with _lock:
        d = _leggi()
        d["video"].pop(str(percorso), None)      # riesportato: torna in coda, coi numeri nuovi
        d["video"][str(percorso)] = {"quando": time.strftime("%Y-%m-%d"), **m}
        for vecchio in list(d["video"])[:-MAX_VIDEO]:
            del d["video"][vecchio]
        _scrivi(d)
    return True


# --------------------------------------------------------------------------
# ritocchi a mano
# --------------------------------------------------------------------------

# campo -> come si racconta. Solo grandezze in cui "di piu'" e "di meno" hanno un senso
_GRANDEZZE = {
    "text.font_size": "the size of titles",
    "transition_out.duration": "the length of transitions",
    "transform.scale": "the scale of clips",
    "duration": "the length of clips",
    "speed": "the speed of clips",
    "fade_in": "fade-ins",
    "fade_out": "fade-outs",
}
_DECIBEL = {"audio.gain_db": "the volume"}


def ritocca(voci: list[dict]) -> None:
    """Registra le correzioni a mano fatte su cio' che ha messo l'assistente."""
    nuovi = []
    for v in voci:
        campo = v.get("campo") or ""
        if v["tipo"] == "campo" and campo in {**_GRANDEZZE, **_DECIBEL}:
            if kf.is_kf(v["da"]) or kf.is_kf(v["a"]) or v["da"] is None or v["a"] is None:
                continue
            nuovi.append({"campo": campo, "da": round(float(v["da"]), 3), "a": round(float(v["a"]), 3)})
        elif v["tipo"] == "campo" and campo.startswith("effect.") and v["a"] is None:
            nuovi.append({"campo": "tolto", "cosa": f"the {campo[7:].split('#')[0]} effect"})
        elif v["tipo"] == "campo" and campo == "transition_out.type" and v["a"] is None and v["da"]:
            nuovi.append({"campo": "tolto", "cosa": f"the {v['da']} transition"})
        elif v["tipo"] == "tolta" and v["clip"].get("type") in ("text", "html"):
            nuovi.append({"campo": "tolto", "cosa": "titles" if v["clip"]["type"] == "text"
                          else "animated graphics"})
    if not nuovi:
        return
    oggi = time.strftime("%Y-%m-%d")
    with _lock:
        d = _leggi()
        d["ritocchi"] = (d["ritocchi"] + [{**n, "quando": oggi} for n in nuovi])[-MAX_RITOCCHI:]
        _scrivi(d)


def _abitudini(ritocchi: list[dict]) -> list[str]:
    out = []
    for campo, nome in {**_GRANDEZZE, **_DECIBEL}.items():
        coppie = [(r["da"], r["a"]) for r in ritocchi if r.get("campo") == campo][-30:]
        if len(coppie) < MIN_RITOCCHI:
            continue
        giu = sum(a < da for da, a in coppie)
        n = max(giu, len(coppie) - giu)
        if n / len(coppie) < 0.75:
            continue                      # un po' su e un po' giu': dipende dal video
        verso = "lowers" if giu == n else "raises"
        if campo in _DECIBEL:
            quanto = f"by about {abs(median(a - da for da, a in coppie)):.0f} dB"
        else:
            rapporti = [a / da for da, a in coppie if da]
            if not rapporti:
                continue
            quanto = f"x{median(rapporti):.2g}"
        out.append(f"{verso} {nome} set by the assistant ({n} times out of {len(coppie)}, {quanto}): "
                   "start from there")
    tolti = Counter(r.get("cosa") for r in ritocchi if r.get("campo") == "tolto")
    out += [f"removed {cosa} added by the assistant {n} times: only with a reason"
            for cosa, n in tolti.most_common(4) if n >= MIN_RITOCCHI]
    return out


# --------------------------------------------------------------------------
# profilo
# --------------------------------------------------------------------------


def _di_solito(video: list[dict], campo: str):
    """Il valore su cui i video sono d'accordo, con quanti lo hanno; None se non c'e'."""
    valori = [v[campo] for v in video if campo in v]
    if not valori:
        return None
    x, n = Counter(valori).most_common(1)[0]
    return (x, n, len(valori)) if n / len(valori) >= ACCORDO else None


def _numero(video: list[dict], campo: str) -> str | None:
    """Mediana, e da-a quando i video cambiano parecchio fra loro."""
    v = sorted(float(x[campo]) for x in video if campo in x)
    if not v:
        return None
    if len(v) >= 4 and (v[-1] - v[0]) > 0.5 * max(abs(median(v)), 1e-6):
        taglio = len(v) // 5
        v2 = v[taglio:len(v) - taglio]
        return f"{median(v):g} (usually {v2[0]:g}-{v2[-1]:g})"
    return f"{median(v):g}"


def profilo(percorso: str | None = None) -> dict:
    """``{video, dove, righe}``: quanti video, di quale gruppo, e cosa hanno in comune."""
    d = _leggi()
    voci = list(d["video"].items())
    dove = ""
    if percorso:
        from . import raccolte

        c = raccolte.di_progetto(percorso)
        if c is not None:
            suoi = [(p, v) for p, v in voci if raccolte.di_progetto(p) == c]
            if len(suoi) >= 2:
                voci, dove = suoi, c.name
    video = [v for _, v in voci][-RECENTI:]
    righe: list[str] = []
    if f := _di_solito(video, "formato"):
        righe.append(f"format {f[0]} ({f[1]} out of {f[2]})")
    if x := _numero(video, "durata"):
        righe.append(f"videos last {x} s")
    if x := _numero(video, "taglio"):
        righe.append(f"typical shot length {x} s")
    quote = [v["transizioni"] for v in video if "transizioni" in v]
    if quote:
        q = median(quote)
        t, dur = _di_solito(video, "transizione"), _numero(video, "transizione_durata")
        righe.append("hard cuts, almost no transitions" if q < 0.05 else
                     f"transitions on {100 * q:.0f}% of the cuts"
                     + (f", usually {t[0]}" if t else "") + (f", {dur} s long" if dur else ""))
    mosse = [v["movimento"] for v in video if "movimento" in v]
    if mosse:
        righe.append(f"keyframed movement on {100 * median(mosse):.0f}% of the shots")
    if x := _numero(video, "testo"):
        col, riq, mai = (_di_solito(video, k) for k in
                         ("testo_colore", "testo_riquadro", "testo_maiuscolo"))
        righe.append(f"titles {x}% of the short side" + (f", {col[0]}" if col else "")
                     + (", boxed" if riq and riq[0] else "")
                     + (", all caps" if mai and mai[0] else ""))
    fx = Counter(e for v in video for e in v.get("effetti") or [])
    comuni = [e for e, n in fx.most_common(6) if video and n / len(video) >= ACCORDO]
    if comuni:
        righe.append("recurring effects: " + ", ".join(comuni))
    if x := _numero(video, "musica_db"):
        righe.append(f"music around {x} dB")
    return {"video": len(video), "dove": dove, "righe": righe,
            "ritocchi": _abitudini(d["ritocchi"])}


def contesto(percorso: str | None = None) -> str:
    """Il profilo come blocco di contesto, o "" se non si e' ancora imparato niente."""
    p = profilo(percorso)
    if not p["righe"] and not p["ritocchi"]:
        return ""
    out = ["Stile di chi monta, misurato (non detto): e' il punto di partenza quando la richiesta "
           "non dice altro."]
    if p["righe"]:
        n = p["video"]
        out.append(f"Dai suoi {n} video esportati" + (f" della raccolta {p['dove']}" if p["dove"] else "")
                   + ":" if n > 1 else "Da un solo video esportato (indicazione ancora debole):")
        out += [f"- {r}" for r in p["righe"]]
    if p["ritocchi"]:
        out.append("Dai suoi ritocchi a mano:")
        out += [f"- {r}" for r in p["ritocchi"]]
    return "\n".join(out)


def azzera() -> None:
    with _lock:
        _file().unlink(missing_ok=True)
