"""Le correzioni di chi monta diventano regole: lo stesso errore non si ripete.

La memoria (``memoria.py``) tiene le preferenze dette; qui stanno gli *sbagli*.
``~/.vedit/LEZIONI.md`` e' un elenco di regole nate da una correzione, ognuna
col numero di volte che e' servita::

    ## titles
    - [x3] Titoli al massimo 64 px nei verticali | mistake: 96 px copriva il viso (2026-12-28)

Una regola ripetuta sale in cima e non esce mai dal contesto per far posto alle
altre: e' quella che conta di piu'.

Le correzioni arrivano da due strade:

- **a parole**: l'utente scrive "no, piu' piccolo" e il modello salva la regola
  con ``learn_correction``;
- **con le mani**: l'utente sistema da se' cio' che l'assistente ha messo. Nessuno
  lo direbbe al modello, quindi si misura: ``Osservatore`` confronta il progetto
  com'era alla fine del turno con quello che trova dopo, e segnala cio' che e'
  cambiato, distinguendo le cose toccate dall'assistente da tutte le altre.

``VEDIT_LEZIONI`` sposta il file; senza, sta accanto a ``MEMORIA.md``.
"""

from __future__ import annotations

import difflib
import os
import re
import threading
import time
from pathlib import Path

from . import memoria

MAX_CONTESTO = 3500
MAX_RIGHE = 25           # modifiche a mano raccontate al modello in un turno
MAX_REGOLA = 400

INTESTAZIONE = """\
# What vedit learned from your corrections

What the assistant got wrong and what to do instead. It writes here when you
correct it (`learn_correction`); [x3] = it took three corrections. Edit it
freely, one entry per line.
"""

_VOCE = re.compile(r"^- (?:\[x(\d+)\] )?(.*?)(?: \| mistake: (.*?))?(?: \((\d{4}-\d\d-\d\d)\))?$")
_lock = threading.Lock()


def percorso() -> Path:
    if env := os.environ.get("VEDIT_LEZIONI"):
        return Path(env)
    return memoria.percorso().with_name("LEZIONI.md")


def voci() -> list[dict]:
    """Le regole nell'ordine del file: ``{regola, sbaglio, volte, data, area, riga}``."""
    out, area = [], "general"
    for i, r in enumerate(memoria.leggi(percorso()).splitlines()):
        if r.startswith("## "):
            area = r[3:].strip()
        elif r.startswith("- ") and (m := _VOCE.match(r.rstrip())) and m.group(2).strip():
            out.append({"regola": m.group(2).strip(), "sbaglio": (m.group(3) or "").strip(),
                        "volte": int(m.group(1) or 1), "data": m.group(4) or "",
                        "area": area, "riga": i})
    return out


def _norma(s: str) -> str:
    return " ".join(re.findall(r"\w+", s.lower()))


def _stessa(a: str, b: str) -> bool:
    """La stessa regola riscritta. Con numeri diversi e' un'altra: "-18 dB sotto la
    voce" e "-12 dB nell'intro" si somigliano e dicono cose opposte."""
    na, nb = _norma(a), _norma(b)
    if na == nb:
        return True
    return (re.findall(r"\d+", na) == re.findall(r"\d+", nb)
            and difflib.SequenceMatcher(None, na, nb).ratio() >= 0.92)


def _pulito(s: str) -> str:
    # " | mistake: " e la data in coda sono la sintassi della riga
    return " ".join((s or "").replace(" | ", " / ").split())


def _riga(v: dict) -> str:
    return (f"- [x{v['volte']}] {v['regola']}"
            + (f" | mistake: {v['sbaglio']}" if v["sbaglio"] else "") + f" ({v['data']})")


def impara(regola: str, sbaglio: str = "", area: str = "general", sostituisce: str = "") -> dict:
    """Salva una regola nata da una correzione. Se c'e' gia' conta una volta in piu'.

    ``sostituisce``: testo di una regola che questa smentisce, e che si toglie.
    """
    regola, sbaglio = _pulito(regola), _pulito(sbaglio)[:200]
    if not regola:
        raise ValueError("write in 'rule' what to do from now on")
    if len(regola) > MAX_REGOLA:
        raise ValueError(f"one rule is at most {MAX_REGOLA} characters: keep only what to do")
    area = " ".join((area or "general").split())[:60] or "general"
    f, oggi = percorso(), time.strftime("%Y-%m-%d")
    with _lock:
        tutte = voci()
        righe = (memoria.leggi(f) or INTESTAZIONE).rstrip("\n").split("\n")
        gia = next((v for v in tutte if _stessa(v["regola"], regola)), None)
        tolte = []
        if cerca := _norma(sostituisce):
            tolte = [v for v in tutte if v is not gia and cerca in _norma(v["regola"])]
        if gia:
            gia.update(volte=gia["volte"] + 1, regola=regola, data=oggi,
                       sbaglio=sbaglio or gia["sbaglio"])
            righe[gia["riga"]] = _riga(gia)
        for v in sorted(tolte, key=lambda x: -x["riga"]):
            del righe[v["riga"]]
        if not gia:
            nuova = _riga({"regola": regola, "sbaglio": sbaglio, "volte": 1, "data": oggi})
            titolo = f"## {area}".lower()
            i = next((k for k, r in enumerate(righe) if r.strip().lower() == titolo), None)
            if i is None:
                righe += ["", f"## {area}", nuova]
            else:
                righe.insert(i + 1, nuova)
        memoria._scrivi("\n".join(righe) + "\n", f)
    out = {"salvata": True, "volte": gia["volte"] if gia else 1, "file": str(f)}
    if tolte:
        out["tolte"] = [v["regola"] for v in tolte]
    simili = [v["regola"] for v in tutte if v is not gia and v not in tolte
              and difflib.SequenceMatcher(None, _norma(v["regola"]), _norma(regola)).ratio() > 0.6]
    if simili:
        # due regole vicine possono contraddirsi: lo giudica chi le ha scritte
        out["simili"] = simili[:3]
    return out


def dimentica(testo: str) -> dict:
    return memoria.dimentica(testo, percorso())


def contesto(limite: int = MAX_CONTESTO) -> str:
    """Le regole come blocco di contesto: prima quelle servite piu' volte, poi le recenti."""
    tutte = sorted(voci(), key=lambda v: v["data"], reverse=True)
    tutte.sort(key=lambda v: -v["volte"])
    righe, tot = [], 0
    for v in tutte:
        r = (f"- {v['regola']}" + (f" (sbaglio: {v['sbaglio']})" if v["sbaglio"] else "")
             + (f" [corretto {v['volte']} volte]" if v["volte"] > 1 else ""))
        if tot + len(r) > limite:
            break
        righe.append(r)
        tot += len(r)
    if not righe:
        return ""
    if len(righe) < len(tutte):
        righe.append(f"[altre {len(tutte) - len(righe)}: memory(scope=\"corrections\")]")
    return ("Errori gia' fatti con questo utente e come va fatto invece. Non ripeterli: vengono "
            "prima dello stile e delle tue abitudini, cede solo la richiesta di adesso:\n"
            + "\n".join(righe))


# --------------------------------------------------------------------------
# correzioni fatte a mano
# --------------------------------------------------------------------------

# campi di una clip che dicono una scelta di montaggio. ``start`` sta a parte:
# un taglio con ripple sposta tutto il seguito e non e' una correzione di ognuna
_CAMPI = ("duration", "in", "speed", "reverse", "fit", "blend", "enabled", "color",
          "fade_in", "fade_out")
_SOTTO = {"transform": ("x", "y", "scale", "rotation", "opacity"),
          "audio": ("gain_db", "mute", "fade_in", "fade_out", "pan"),
          "text": None, "transition_out": ("type", "duration")}


def _piatta(clip: dict, traccia: str) -> dict:
    out = {k: clip.get(k) for k in _CAMPI}
    out["start"], out["track"] = clip.get("start"), traccia
    for gruppo, campi in _SOTTO.items():
        d = clip.get(gruppo) or {}
        for k in (campi or d):
            out[f"{gruppo}.{k}"] = d.get(k)
    # senza transizione il tipo e' solo il valore di partenza
    if not out.get("transition_out.duration"):
        out["transition_out.type"] = None
    for e in clip.get("effects") or []:
        nome, n = f"effect.{e.get('type')}", 2
        while nome in out:
            nome, n = f"effect.{e.get('type')}#{n}", n + 1
        out[nome] = e.get("params") if e.get("enabled", True) else None
        if e.get("mask"):
            out[f"{nome}.mask"] = e["mask"]
        if e.get("mix", 1) != 1:
            out[f"{nome}.mix"] = e["mix"]
    if clip.get("html"):
        out["html"] = hash(clip["html"])
    return out


def _clip(progetto: dict | None) -> dict[str, dict]:
    return {c["id"]: {"clip": c, "v": _piatta(c, t["id"])}
            for t in (progetto or {}).get("tracks") or [] for c in t.get("clips") or []}


def _globali(progetto: dict | None) -> dict:
    p = progetto or {}
    s, m = p.get("settings") or {}, p.get("master") or {}
    out = {f"settings.{k}": s.get(k) for k in ("width", "height", "fps")}
    out["master.volume"] = m.get("volume")
    for e in m.get("effects") or []:
        out[f"master.{e.get('type')}"] = e.get("params") if e.get("enabled", True) else None
    for t in p.get("tracks") or []:
        out[f"track {t['id']}.volume"] = t.get("volume")
        out[f"track {t['id']}.muted"] = bool(t.get("muted"))
    return out


def _uguali(a, b) -> bool:
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return abs(a - b) < 5e-3
    return a == b


def _corto(v) -> str:
    if isinstance(v, dict) and "kf" in v:
        return f"keyframe x{len(v['kf'])}"
    if isinstance(v, float):
        return f"{v:.3g}" if abs(v) < 100 else f"{v:.0f}"
    if v is None:
        return "niente"
    s = str(v)
    return s if len(s) <= 60 else s[:57] + "..."


def nome_clip(c: dict) -> str:
    testo = (c.get("text") or {}).get("text") if c.get("type") == "text" else None
    cosa = {"text": "titolo", "html": "grafica", "adjust": "regolazione",
            "color": "colore"}.get(c.get("type"), "clip")
    return f"{cosa} \"{_corto(testo or c.get('name') or '')}\" ({c['id']})"


def confronta(prima: dict | None, dopo: dict | None) -> list[dict]:
    """Cosa e' cambiato fra due stati: ``{tipo, id, campo, da, a, clip}``.

    tipo: nuova | tolta | campo | globale | spostate (clip solo spostate, contate).
    """
    a, b = _clip(prima), _clip(dopo)
    out: list[dict] = []
    spostate = []
    for i, x in a.items():
        if i not in b:
            out.append({"tipo": "tolta", "id": i, "campo": "", "clip": x["clip"]})
            continue
        va, vb = x["v"], b[i]["v"]
        campi = [k for k in dict.fromkeys([*va, *vb]) if not _uguali(va.get(k), vb.get(k))]
        if campi == ["start"]:
            spostate.append(i)
            continue
        out += [{"tipo": "campo", "id": i, "campo": k, "da": va.get(k), "a": vb.get(k),
                 "clip": b[i]["clip"]} for k in campi if k != "start"]
    out += [{"tipo": "nuova", "id": i, "campo": "", "clip": x["clip"]}
            for i, x in b.items() if i not in a]
    ga, gb = _globali(prima), _globali(dopo)
    out += [{"tipo": "globale", "id": "", "campo": k, "da": ga.get(k), "a": gb.get(k)}
            for k in dict.fromkeys([*ga, *gb]) if prima is not None and not _uguali(ga.get(k), gb.get(k))]
    if spostate:
        out.append({"tipo": "spostate", "id": "", "campo": "start", "quante": len(spostate),
                    "ids": spostate})
    return out


def _chiavi(v: dict) -> list[tuple[str, str]]:
    if v["tipo"] == "spostate":
        return [(i, "start") for i in v["ids"]]
    return [(v["id"], "*" if v["tipo"] == "nuova" else v["campo"])]


def descrivi(v: dict) -> str:
    if v["tipo"] == "spostate":
        return f"{v['quante']} clip spostate nel tempo"
    if v["tipo"] == "globale":
        return f"{v['campo']}: {_corto(v['da'])} -> {_corto(v['a'])}"
    nome = nome_clip(v["clip"])
    if v["tipo"] == "tolta":
        return f"ha tolto {nome}"
    if v["tipo"] == "nuova":
        return f"ha aggiunto {nome}"
    campo = v["campo"]
    if campo.startswith("effect.") and v["a"] is None:
        return f"{nome}: tolto l'effetto {campo[7:]}"
    if campo.startswith("effect.") and v["da"] is None:
        return f"{nome}: aggiunto l'effetto {campo[7:]}"
    if campo == "html":
        return f"{nome}: grafica riscritta"
    return f"{nome}: {campo} {_corto(v['da'])} -> {_corto(v['a'])}"


class Osservatore:
    """Tiene d'occhio cio' che l'utente cambia dopo che l'assistente ha finito.

    Vive quanto la sessione dell'editor. ``tocchi`` accumula cio' che ha messo o
    cambiato l'assistente in tutti i turni: un titolo del primo turno sistemato
    dopo il terzo e' ancora una correzione sua.
    """

    def __init__(self) -> None:
        self.azzera()

    def azzera(self) -> None:
        self.percorso: str | None = None
        self.prima: dict | None = None       # com'era all'inizio dell'ultimo turno
        self.dopo: dict | None = None        # com'era alla fine
        self.tocchi: set[tuple[str, str]] = set()
        self.sospese: list[dict] = []        # viste ma non ancora raccontate al modello

    def _mia(self, v: dict) -> bool:
        return v["tipo"] != "nuova" and any(
            k in self.tocchi or (k[0], "*") in self.tocchi for k in _chiavi(v))

    def raccogli(self, progetto: dict, percorso: str | None) -> list[dict]:
        """Le correzioni a mano dall'ultima volta. Torna solo quelle a cose dell'assistente."""
        if self.dopo is None or percorso != self.percorso:
            return []
        annullato = (self.prima is not None and confronta(self.prima, self.dopo)
                     and not confronta(self.prima, progetto))
        nuove = [{**v, "mia": self._mia(v)} for v in confronta(self.dopo, progetto)]
        if annullato:
            nuove = [{"tipo": "annullato", "mia": True}]
        self.sospese += nuove
        self.dopo = progetto
        return [v for v in nuove if v["mia"]]

    def inizio(self, progetto: dict, percorso: str | None) -> None:
        if percorso != self.percorso:
            self.azzera()
            self.percorso = percorso
        # a turno in corso cio' che cambia e' dell'assistente: un export chiesto adesso
        # non deve scambiarlo per una correzione
        self.prima, self.dopo = progetto, None

    def fine(self, progetto: dict, percorso: str | None) -> None:
        if percorso != self.percorso:
            # l'assistente ha aperto o creato un altro progetto a meta' turno: cio'
            # che c'e' dentro non si sa di chi sia, si parte da qui
            self.azzera()
            self.percorso, self.prima = percorso, progetto
        for v in confronta(self.prima, progetto):
            self.tocchi.update(_chiavi(v))
        self.dopo = progetto

    def racconta(self) -> str:
        """Le modifiche in sospeso come testo per il modello, una volta sola."""
        voci_, self.sospese = self.sospese, []
        if not voci_:
            return ""
        if any(v["tipo"] == "annullato" for v in voci_):
            righe = ["- [TUA] ha annullato tutto quello che avevi fatto nell'ultimo turno"]
        else:
            voci_.sort(key=lambda v: not v["mia"])
            righe = [f"- {'[TUA] ' if v['mia'] else ''}{descrivi(v)}" for v in voci_[:MAX_RIGHE]]
            if len(voci_) > MAX_RIGHE:
                righe.append(f"- e altre {len(voci_) - MAX_RIGHE} modifiche")
        return ("Dopo il tuo ultimo turno l'utente ha cambiato a mano:\n" + "\n".join(righe)
                + "\nNon rimettere com'era. Le voci [TUA] correggono qualcosa che avevi messo tu: "
                  "se ne esce una regola che vale anche per altri video, salvala con "
                  "learn_correction; un ritocco che riguarda solo questo contenuto no.")


# va davanti al messaggio, non nel prompt di sistema: e' li' che il modello decide
# cosa fare del testo che segue
PROMEMORIA = ("(Se il messaggio qui sotto corregge qualcosa che hai fatto tu, sistemala e salva la "
              "regola che ne esce con learn_correction, se vale anche oltre questo punto del video.)")
