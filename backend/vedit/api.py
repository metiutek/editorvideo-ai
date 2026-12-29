"""API REST/WebSocket per l'interfaccia web.

Le modifiche non hanno un endpoint ciascuno: passano tutte da ``/api/op/{nome}``
che chiama il metodo omonimo di ``Store``. Cosi' la UI e il server MCP usano
esattamente le stesse operazioni e non possono divergere.
"""

from __future__ import annotations

import asyncio
import copy
import hashlib
import importlib.util
import itertools
import json
import mimetypes
import os
import re
import threading
import tempfile
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from urllib.parse import quote

from fastapi import (
    FastAPI,
    File,
    Form,
    HTTPException,
    Request,
    UploadFile,
    WebSocket,
    WebSocketDisconnect,
)
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from . import chat as chat_mod
from . import effects as fx
from . import (blocchi, captions, dettatura, domande, ffmpeg, figli, fonts, generativo, gusto, htmlclip, hw, interscambio, lezioni, llm, memoria, particelle, presets, progetti, proxy, raccolte,
               render, review, social, stili, tts, web)
from . import piano as piano_mod
from . import probe as probe_mod
from .model import TRANSITIONS, Effect
from .monitor import Monitor, Superato
from .store import FORMATI, PRESETS, EditError, Store, info_copertina

def _frontend_dir() -> Path:
    """Dove sta l'interfaccia compilata.

    Installata da pip la UI viaggia dentro il pacchetto (``vedit/webui``);
    lavorando sulla repo sta in ``frontend/dist``, che e' anche quella che si
    ricompila con ``npm run build`` — quindi in sviluppo vince la seconda solo
    se la prima non c'e'.
    """
    dentro = Path(__file__).resolve().parent / "webui"
    if (dentro / "index.html").is_file():
        return dentro
    return Path(__file__).resolve().parents[2] / "frontend" / "dist"


FRONTEND = _frontend_dir()

# operazioni di editing esposte alla UI (nomi dei metodi di Store)
OPS = {
    "import_media", "set_media", "describe_media", "remove_media", "rename_folder",
    "add_track", "set_track", "set_sidechain", "remove_track", "move_track",
    "add_clip", "add_text", "add_color", "add_adjustment", "add_html", "add_block", "set_block", "add_particles", "set_particles", "set_html", "remove_clip", "unlink_clip", "move_clip",
    "ripple_trim", "roll_edit", "slip_clip", "slide_clip", "import_subtitles",
    "set_master_volume", "move_layer", "trim_clip",
    "split_clip", "set_speed", "freeze_frame", "speed_ramp", "set_reverse", "set_transform", "camera_move", "set_audio",
    "set_fades", "set_clip", "set_text", "add_effect", "update_effect", "auto_key",
    "remove_effect", "move_effect", "transfer_effect", "append_sequence", "crossfade", "set_transition", "close_gaps",
    "set_loudnorm", "set_settings", "set_format", "set_cover", "add_covers", "remove_cover", "add_voiceover", "undo", "redo", "save",
    "remove_clips", "move_clips", "split_at", "enable_clips", "link_clips", "remove_range",
    "copy_clips", "paste_clips", "duplicate_clips", "paste_attributes",
    "add_marker", "set_marker", "remove_marker",
}


class Session:
    """Progetto aperto + code di lavoro. Una sola sessione per processo."""

    def __init__(self) -> None:
        self.store: Store | None = None
        self.jobs: dict[str, dict] = {}
        self.listeners: set[asyncio.Queue] = set()
        self.loop: asyncio.AbstractEventLoop | None = None
        self.lock = threading.RLock()
        # conversazione con l'assistente: contiene i blocchi tool_use/tool_result,
        # che i turni successivi devono rimandare intatti
        self.chat: dict = {}
        # la stessa conversazione come la mostra la chat; con ``chat`` si salva
        # accanto al progetto (conversazioni.py) e torna quando lo si riapre
        self.vista: list[dict] = []
        # "ferma" premuto nella chat: il turno in corso si interrompe al primo passo utile
        self.fermo = threading.Event()
        # messaggi scritti mentre l'assistente lavora: arrivano al modello col
        # risultato del primo strumento che chiama (consegna_posta)
        self.posta: list[str] = []
        self.consegnati: list[str] = []
        self.in_turno = False
        self.posta_lock = threading.Lock()
        # cosa cambia a mano l'utente dopo che l'assistente ha finito (lezioni.py)
        self.osservatore = lezioni.Osservatore()
        # domanda in attesa di risposta nel browser (ask_user, conferma export)
        self.domanda: dict | None = None
        # porta su cui ascolta l'interfaccia: serve a dire a Claude Code dov'e'
        # il server MCP dell'editor
        self.porta: int | None = None
        # Numero di modifiche al progetto viste da questo processo. Viaggia in
        # ogni risposta e in ogni evento "project": il browser applica solo lo
        # stato piu' nuovo che conosce, cosi' una risposta arrivata in ritardo
        # non riporta la timeline indietro di un passo.
        self.seq = 0
        self._rev_cache: tuple | None = None
        # la timeline esatta, renderizzata a pezzi in sottofondo (monitor.py)
        self.monitor = Monitor(lambda: _preview_dir(), self.publish,
                               lambda: any(j.get("state") == "running" for j in self.jobs.values()))

    def need(self) -> Store:
        if self.store is None:
            raise HTTPException(400, "no project open")
        return self.store

    def publish(self, event: dict) -> None:
        """Notifica i client connessi (chiamabile anche da thread di lavoro)."""
        if event.get("type") == "project":
            self.seq += 1
            event = {**event, "seq": self.seq}
        if self.loop is None:
            return
        for q in list(self.listeners):
            self.loop.call_soon_threadsafe(q.put_nowait, event)

    def state_of_project(self) -> dict:
        """Progetto, percorso e revisione: quello che la UI applica a ogni cambio."""
        c = raccolte.di_progetto(self.store.path) if self.store else None
        return {"project": self.store.summary("full") if self.store else None,
                "path": self.store.path if self.store else None,
                # la raccolta di cui fa parte il video: la testata lo mostra
                "raccolta": raccolte.breve(c) if c else None,
                "revision": self.revision(), "seq": self.seq}

    def revision(self) -> str:
        """Impronta del progetto: invalida le cache di anteprima quando cambia.

        E' un hash del contenuto, cosi' due stati uguali (una modifica e il suo
        undo) ritrovano le stesse anteprime. Ma serializzare tutto il progetto
        a ogni fotogramma dello scrub costa: l'impronta si ricalcola solo
        quando ``Store.version`` dice che qualcosa e' cambiato.
        """
        store = self.store
        if store is None:
            return "0"
        # oggetti veri e non id(): un id si ricicla dopo la garbage collection
        c = self._rev_cache
        if c and c[0] is store and c[1] is store.project and c[2] == store.version:
            return c[3]
        from . import monitor

        project, version = store.project, store.version
        # anche il motore: dopo un aggiornamento le anteprime di prima non sono piu' quelle vere
        blob = monitor.motore().encode() + json.dumps(project.to_dict(), sort_keys=True).encode()
        rev = hashlib.sha1(blob).hexdigest()[:16]
        self._rev_cache = (store, project, version, rev)
        return rev


# --------------------------------------------------------------------------
# progetti recenti
# --------------------------------------------------------------------------

RECENTI_MAX = 12


def _file_recenti() -> Path:
    return proxy.cache_dir() / "recenti.json"


def recenti() -> list[dict]:
    """Ultimi progetti aperti o creati, dal piu' recente; quelli spariti no."""
    try:
        voci = json.loads(_file_recenti().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    out = []
    for v in voci:
        p = Path(str(v.get("path", "")))
        if p.is_file():
            out.append({"path": str(p), "name": v.get("name") or p.stem,
                        "quando": v.get("quando", 0)})
    return out[:RECENTI_MAX]


def ricorda_recente(store: Store) -> None:
    """Segna il progetto fra i recenti: e' quello che la schermata iniziale propone."""
    if store.path:
        _recenti_aggiungi(store.path, store.project.name)


def _recenti_aggiungi(path: str, nome: str) -> None:
    voci = [v for v in recenti() if v["path"] != path]
    voci.insert(0, {"path": path, "name": nome, "quando": time.time()})
    try:
        _file_recenti().write_text(json.dumps(voci[:RECENTI_MAX], ensure_ascii=False, indent=1),
                                   encoding="utf-8")
    except OSError:
        pass   # non poter ricordare non e' un motivo per non aprire


S = Session()
class _PonteMcp:
    """Il server MCP dell'editor, montato su /mcp dell'interfaccia.

    Chi si collega qui (Claude Code, Cursor, un altro agente) lavora sullo
    *stesso* Store del browser: un solo progetto in memoria, un solo
    scrittore, e ogni modifica compare subito in timeline. L'app MCP vera si
    crea a ogni avvio del server, perche' il suo gestore di sessioni si puo'
    avviare una volta sola.
    """

    def __init__(self) -> None:
        self.app = None
        self.serve: asyncio.Event | None = None    # qualcuno lo vuole adesso
        self.pronto: asyncio.Event | None = None   # caricato, o non caricabile

    async def __call__(self, scope, receive, send):
        if self.app is None and self.pronto is not None:
            self.serve.set()
            await self.pronto.wait()
        if self.app is None:
            res = JSONResponse({"detail": "server MCP non attivo"}, status_code=503)
            await res(scope, receive, send)
            return
        await self.app(scope, receive, send)


_mcp = _PonteMcp()
MCP_ATTIVO = False


def _zitto_su_reset(loop: asyncio.AbstractEventLoop, ctx: dict) -> None:
    """Il browser che chiude una connessione non e' un errore.

    Su Windows il loop proactor di asyncio, chiudendo un socket che il browser
    ha gia' abbandonato (scheda chiusa, ricarica, anteprima interrotta), stampa
    un traceback ``ConnectionResetError [WinError 10054]`` che sembra un crash e
    non lo e'. Quelli si tacciono; tutto il resto passa al gestore normale.
    """
    if isinstance(ctx.get("exception"), (ConnectionResetError, ConnectionAbortedError)):
        return
    loop.default_exception_handler(ctx)


# il server MCP si carica dopo la prima schermata: sono secondi di import che chi
# apre l'editor aspettava senza usarli. La prima richiesta a /mcp non attende questo.
ATTESA_MCP = 4.0


def _app_mcp():
    from mcp.server.transport_security import TransportSecuritySettings

    from . import mcp_server

    # i controlli su host e origine li fa gia' il middleware qui sotto
    return mcp_server.mcp.streamable_http_app(
        streamable_http_path="/", stateless_http=True,
        transport_security=TransportSecuritySettings(enable_dns_rebinding_protection=False))


async def _vita_mcp(fine: asyncio.Event) -> None:
    """Carica il server MCP e lo tiene acceso fino a ``fine``.

    Tutto in un compito solo: il gestore di sessioni va chiuso da chi l'ha aperto.
    """
    global MCP_ATTIVO
    try:
        try:
            await asyncio.wait_for(_mcp.serve.wait(), ATTESA_MCP)
        except asyncio.TimeoutError:
            pass
        if fine.is_set():
            return
        try:
            sub = await asyncio.to_thread(_app_mcp)
        except Exception:  # noqa: BLE001 - senza MCP l'interfaccia funziona lo stesso
            MCP_ATTIVO = False
            return
        async with sub.router.lifespan_context(sub):
            _mcp.app = sub
            _mcp.pronto.set()
            await fine.wait()
    finally:
        _mcp.app = None
        _mcp.pronto.set()


@asynccontextmanager
async def _vita(_app):
    """Avvia e ferma il server MCP insieme all'interfaccia."""
    global MCP_ATTIVO
    asyncio.get_running_loop().set_exception_handler(_zitto_su_reset)
    fine = asyncio.Event()
    _mcp.serve, _mcp.pronto = asyncio.Event(), asyncio.Event()
    # attivo da subito: chi si collega mentre si carica aspetta, non riceve un errore
    MCP_ATTIVO = importlib.util.find_spec("mcp") is not None
    compito = asyncio.create_task(_vita_mcp(fine))
    try:
        yield
    finally:
        MCP_ATTIVO = False
        fine.set()
        _mcp.serve.set()
        dettatura.OPERAIO.ferma()
        await compito
        _mcp.serve = _mcp.pronto = None


app = FastAPI(title="vedit", lifespan=_vita)
app.mount("/mcp", _mcp)


def mcp_url() -> str | None:
    """Indirizzo del server MCP dell'editor, se l'interfaccia e' in ascolto."""
    if not MCP_ATTIVO or not S.porta:
        return None
    return f"http://127.0.0.1:{S.porta}/mcp/"

# Nomi con cui il server accetta di essere chiamato. Vuoto = nessun controllo
# (i test usano TestClient, che si presenta come "testserver"); serve() e
# serve_background() lo riempiono.
_host_consentiti: set[str] = set()
_LOOPBACK = {"127.0.0.1", "localhost", "::1", "[::1]"}
# porta di `npm run dev`: il proxy di Vite per /api riscrive Host (changeOrigin)
# ma lascia l'Origin della pagina di sviluppo
_PORTA_SVILUPPO = 5173
# In ascolto fuori dal loopback (--host 0.0.0.0 o un indirizzo di rete) l'API,
# che legge e scrive file ovunque sul disco, vuole un token: chi apre l'indirizzo
# stampato all'avvio (?token=...) riceve un cookie, gli altri della rete no.
_token: str | None = None
_COOKIE = "vedit_token"


def _consenti_host(host: str) -> None:
    global _token
    _host_consentiti.update(_LOOPBACK)
    if host not in ("0.0.0.0", "::", ""):
        _host_consentiti.add(_nome_host(host))
    else:
        # in ascolto su tutte le interfacce l'utente ha scelto la rete: il
        # controllo sul nome non avrebbe senso (lo fa il token)
        _host_consentiti.clear()
    if _nome_host(host) not in _LOOPBACK and _token is None:
        import secrets
        _token = secrets.token_urlsafe(24)


def url_con_token(url: str) -> str:
    """L'indirizzo da aprire: con il token, se il server ne vuole uno."""
    return f"{url}/?token={_token}" if _token else url


def _nome_host(valore: str) -> str:
    """'127.0.0.1:8760' -> '127.0.0.1'; '[::1]:8760' -> '[::1]'."""
    valore = valore.strip().lower()
    if valore.startswith("["):
        return valore.split("]")[0] + "]"
    return valore.rsplit(":", 1)[0] if valore.count(":") == 1 else valore


def _porta(valore: str, schema: str = "http") -> int | None:
    """Porta di 'host:porta' (o di '[::1]:porta'); senza, quella dello schema."""
    valore = valore.strip().lower()
    resto = valore.split("]", 1)[1] if valore.startswith("[") else valore
    if resto.count(":") == 1:
        try:
            return int(resto.rsplit(":", 1)[1])
        except ValueError:
            return None
    return 443 if schema in ("https", "wss") else 80


def _da_loopback(client) -> bool:
    return bool(client) and client.host in ("127.0.0.1", "::1", "localhost")


def _con_token(cookies, query) -> bool:
    import hmac
    dato = cookies.get(_COOKIE) or query.get("token") or ""
    return bool(_token) and hmac.compare_digest(dato, _token)


@app.middleware("http")
async def _solo_locale(request: Request, call_next):
    """Difesa da DNS rebinding, da richieste mandate da altri siti e dalla rete.

    L'API legge e scrive file ovunque sul disco (import, render, /api/file).
    Una pagina qualunque aperta nel browser puo' puntare a 127.0.0.1: con un
    dominio che si risolve in locale (rebinding) il nome nella richiesta non e'
    il nostro, e con un form multipart l'Origin e' quella dell'altro sito (anche
    un'altra porta di localhost e' un altro sito). Entrambe si rifiutano. In
    ascolto sulla rete serve anche il token.
    """
    if not _ammessa(request) and not _lettura_html(request):
        return JSONResponse({"detail": "richiesta non locale rifiutata"}, status_code=403)
    risposta = await call_next(request)
    if _token and request.query_params.get("token") == _token \
            and request.cookies.get(_COOKIE) != _token:
        risposta.set_cookie(_COOKIE, _token, httponly=True, samesite="strict")
    return risposta


def _ammessa(conn) -> bool:
    """Controllo comune a richieste http e websocket."""
    if not _da_qui(conn.headers):
        return False
    if _token and not _da_loopback(conn.client):
        return _con_token(conn.cookies, conn.query_params)
    return True


def _lettura_html(request: Request) -> bool:
    """Le clip html girano in un iframe in sandbox, quindi con Origin "null".

    Font e moduli che caricano dalla loro cartella arrivano cosi': si lasciano
    passare solo in lettura e solo sotto /api/html/, che serve file della
    cartella della clip e nient'altro. Il controllo sul nome host resta, e in
    rete anche il token: l'iframe in sandbox non ha il cookie, quindi da un
    altro computer l'anteprima delle clip html non si vede.
    """
    if request.method != "GET" or not request.url.path.startswith("/api/html/"):
        return False
    if request.headers.get("origin") != "null":
        return False
    if _token and not _da_loopback(request.client):
        return False
    return not _host_consentiti or _nome_host(request.headers.get("host", "")) in _host_consentiti


def _da_qui(headers) -> bool:
    host = headers.get("host", "")
    if _host_consentiti and _nome_host(host) not in _host_consentiti:
        return False
    origin = headers.get("origin")
    if origin is None:
        return True     # navigazione e GET dalla stessa pagina: niente Origin
    # "null" e' l'Origin delle pagine in sandbox: non e' la nostra interfaccia
    schema, _, resto = origin.strip().lower().partition("://")
    if not resto:
        return False
    nome, porta = _nome_host(resto), _porta(resto, schema)
    if _host_consentiti:
        if nome not in _host_consentiti:
            return False
    elif nome != _nome_host(host):
        # in rete: stessa origine della pagina servita da qui, nient'altro
        return False
    # stessa porta del server: un'altra porta di localhost e' un altro sito
    return porta == _porta(host) or (nome in _LOOPBACK and porta == _PORTA_SVILUPPO)


# --------------------------------------------------------------------------
# progetto
# --------------------------------------------------------------------------


class CreateBody(BaseModel):
    path: str
    name: str = "untitled"
    preset: str = "1080p"
    # lato corto per i formati a rapporto ("9:16", "4:5"...) e fotogrammi al secondo
    size: int | None = None
    fps: float | None = None


class OpenBody(BaseModel):
    path: str


@app.get("/api/state")
def state() -> dict:
    info = hw.subito()
    return {
        **S.state_of_project(),
        # cartella proposta dai dialoghi "nuovo progetto" ed "esporta": chi apre
        # l'editor per la prima volta non deve inventarsi un percorso
        "home": _cartella_video(),
        "recenti": recenti(),
        "raccolte": raccolte.elenco(),
        "effects": fx.describe(),
        "transitions": list(TRANSITIONS),
        "library": presets.describe(),
        "blocchi": blocchi.elenco(),
        "presets": list(PRESETS),
        "formats": list(FORMATI),
        "chat": chat_available(),
        "stili": stili.descrivi(),
        "particelle": particelle.descrivi(),
        "system": {"ffmpeg": ffmpeg.version(), "encoders": info.encoders,
                   "hw": info.working},
    }


def _cartella_video() -> str:
    """Dove proporre i nuovi progetti: la cartella Video dell'utente se c'e'."""
    return str(raccolte.cartella_video())


@app.get("/api/project")
def project_state() -> dict:
    """Solo il progetto: e' quello che la UI richiede a ogni evento "project".

    Piu' leggero di /api/state, che porta anche cataloghi e rilevamento
    hardware, roba che non cambia mentre si monta.
    """
    return S.state_of_project()


@app.post("/api/project/create")
def project_create(body: CreateBody) -> dict:
    try:
        attach(Store.create(name=body.name, preset=body.preset, path=body.path,
                            size=body.size, fps=body.fps))
    except (EditError, OSError) as exc:
        raise HTTPException(400, str(exc)) from exc
    return _aperto()


def _aperto() -> dict:
    """Dopo aver creato o aperto un progetto: recenti, canale in cima, evento."""
    ricorda_recente(S.store)
    if c := raccolte.di_progetto(S.store.path):
        raccolte.usa(c)
    S.publish({"type": "project"})
    return {**S.state_of_project(), "recenti": recenti(), "raccolte": raccolte.elenco()}


@app.post("/api/project/open")
def project_open(body: OpenBody) -> dict:
    try:
        attach(Store.open(body.path))
    except (EditError, OSError, ValueError) as exc:
        raise HTTPException(400, str(exc)) from exc
    return _aperto()


# --------------------------------------------------------------------------
# i file dei progetti: duplicare, rinominare, spostare, eliminare (progetti.py)
# --------------------------------------------------------------------------


class ProgettoBody(BaseModel):
    path: str
    nome: str | None = None
    raccolta: str | None = None
    cartella: str | None = None


class CestinoBody(BaseModel):
    id: str


def _recenti_cambia(vecchio: str, nuovo: str | None, nome: str | None = None) -> None:
    """Il progetto spostato resta fra i recenti col percorso nuovo; quello eliminato esce."""
    try:   # il file com'e': recenti() salterebbe il percorso vecchio, che non c'e' piu'
        lette = json.loads(_file_recenti().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return
    voci = []
    for v in lette if isinstance(lette, list) else []:
        if not isinstance(v, dict):
            continue
        if Path(str(v.get("path", ""))) == Path(vecchio):
            if nuovo is None:
                continue
            v = {**v, "path": nuovo, "name": nome or v.get("name")}
        voci.append(v)
    try:
        _file_recenti().write_text(json.dumps(voci, ensure_ascii=False, indent=1), encoding="utf-8")
    except OSError:
        pass


def _aperto_e(path: str) -> Store | None:
    """Lo Store aperto nell'editor, se e' quello del file."""
    st = S.store
    if st is not None and st.path and Path(st.path) == Path(path).resolve():
        return st
    return None


def stacca() -> None:
    """Nessun progetto aperto: l'editor torna alla schermata iniziale."""
    if S.store is not None:
        S.store.on_change = None
    S.store = None
    S.monitor.ferma()
    carica_chat()
    S.publish({"type": "project"})


def _gestito(fn, *args, **kw) -> dict:
    try:
        with S.lock:
            out = fn(*args, **kw)
    except (ValueError, OSError, EditError) as exc:
        raise HTTPException(400, str(exc)) from exc
    if c := raccolte.di_progetto(out.get("path")):
        raccolte.usa(c)
    if S.store is not None and out.get("da") and Path(S.store.path or "") == Path(out["path"]):
        S.publish({"type": "project"})      # e' il progetto aperto: nome o percorso nuovi
    return {**out, "recenti": recenti(), "raccolte": raccolte.elenco(),
            "aperto": S.store.path if S.store else None}


@app.post("/api/project/close")
def project_close() -> dict:
    stacca()
    return {**S.state_of_project(), "recenti": recenti(), "raccolte": raccolte.elenco()}


@app.post("/api/progetto/duplica")
def progetto_duplica(body: ProgettoBody) -> dict:
    """Una copia che si monta per conto suo; i media sono gli stessi file."""
    out = _gestito(progetti.duplica, body.path, body.nome, body.raccolta)
    _recenti_aggiungi(out["path"], out["name"])
    return {**out, "recenti": recenti()}


@app.post("/api/progetto/rinomina")
def progetto_rinomina(body: ProgettoBody) -> dict:
    if not body.nome:
        raise HTTPException(400, "give the new name")
    out = _gestito(progetti.rinomina, body.path, body.nome, store=_aperto_e(body.path))
    _recenti_cambia(body.path, out["path"], out["name"])
    return {**out, "recenti": recenti()}


@app.post("/api/progetto/sposta")
def progetto_sposta(body: ProgettoBody) -> dict:
    """In una raccolta (nella sua cartella per video) o in una cartella."""
    out = _gestito(progetti.sposta, body.path, body.raccolta, body.cartella,
                   store=_aperto_e(body.path))
    _recenti_cambia(body.path, out["path"])
    return {**out, "recenti": recenti()}


@app.delete("/api/progetto")
def progetto_elimina(path: str) -> dict:
    """Nel cestino di vedit: si ripristina. Se e' quello aperto, si chiude."""
    with S.lock:
        if _aperto_e(path) is not None:
            stacca()
    out = _gestito(progetti.elimina, path)
    _recenti_cambia(path, None)
    return {**out, "recenti": recenti()}


@app.get("/api/progetti/cestino")
def progetti_cestino() -> list[dict]:
    return progetti.cestino()


@app.post("/api/progetti/cestino/ripristina")
def progetti_ripristina(body: CestinoBody) -> dict:
    out = _gestito(progetti.ripristina, body.id)
    _recenti_aggiungi(out["path"], out["name"])
    return {**out, "recenti": recenti()}


@app.delete("/api/progetti/cestino")
def progetti_svuota(id: str | None = None) -> dict:
    """Cancella per sempre: uno, o tutto il cestino senza id."""
    return _gestito(progetti.svuota, id)


# --------------------------------------------------------------------------
# raccolte: tanti video con memoria e riferimenti comuni (raccolte.py)
# --------------------------------------------------------------------------


class RaccoltaBody(BaseModel):
    nome: str
    cartella: str | None = None
    descrizione: str = ""


class RaccoltaModBody(BaseModel):
    path: str
    nome: str | None = None
    descrizione: str | None = None


class RaccoltaMemoriaBody(BaseModel):
    path: str
    testo: str


class RaccoltaRifBody(BaseModel):
    path: str
    files: list[str]
    nota: str = ""


class RaccoltaNotaBody(BaseModel):
    path: str
    file: str
    nota: str


class RaccoltaVideoBody(BaseModel):
    path: str
    nome: str | None = None      # senza: Video 1, Video 2... si rinomina dopo
    preset: str = "1080p"
    size: int | None = None
    fps: float | None = None


def _raccolta(fn, *args):
    try:
        return fn(*args)
    except (ValueError, OSError) as exc:
        raise HTTPException(400, str(exc)) from exc


@app.get("/api/raccolte")
def raccolte_elenco() -> dict:
    return {"raccolte": raccolte.elenco(), "home": _cartella_video()}


@app.post("/api/raccolte")
def raccolta_crea(body: RaccoltaBody) -> dict:
    return _raccolta(raccolte.crea, body.nome, body.cartella, body.descrizione)


@app.delete("/api/raccolte")
def raccolta_dimentica(path: str) -> dict:
    """Toglie la raccolta dall'elenco; la cartella e i video restano."""
    raccolte.dimentica_raccolta(path)
    return {"raccolte": raccolte.elenco()}


@app.get("/api/raccolta")
def raccolta_info(path: str) -> dict:
    return _raccolta(raccolte.info, path)


@app.put("/api/raccolta")
def raccolta_modifica(body: RaccoltaModBody) -> dict:
    return _raccolta(raccolte.modifica, body.path, body.nome, body.descrizione)


@app.put("/api/raccolta/memoria")
def raccolta_memoria(body: RaccoltaMemoriaBody) -> dict:
    _raccolta(raccolte.scrivi_memoria, body.path, body.testo)
    return _raccolta(raccolte.info, body.path)


@app.post("/api/raccolta/riferimenti")
def raccolta_riferimenti(body: RaccoltaRifBody) -> dict:
    """Immagini scelte sul disco: si copiano nella cartella della raccolta."""
    _raccolta(raccolte.aggiungi, body.path, body.files, body.nota)
    return _raccolta(raccolte.info, body.path)


@app.post("/api/raccolta/riferimenti/carica")
async def raccolta_riferimenti_carica(path: str = Form(...),
                                    files: list[UploadFile] = File(...)) -> dict:
    """Immagini trascinate dal desktop: il browser non dice da dove vengono."""
    c = _raccolta(raccolte.trova, path)
    for f in files:
        dest = _raccolta(raccolte.libero, c, f.filename or "image.png")
        with dest.open("wb") as out:
            while chunk := await f.read(1 << 20):
                out.write(chunk)
    return _raccolta(raccolte.info, str(c))


@app.put("/api/raccolta/riferimento")
def raccolta_nota(body: RaccoltaNotaBody) -> dict:
    _raccolta(raccolte.annota, body.path, {body.file: body.nota})
    return _raccolta(raccolte.info, body.path)


@app.delete("/api/raccolta/riferimento")
def raccolta_togli(path: str, file: str) -> dict:
    _raccolta(raccolte.togli, path, [file])
    return _raccolta(raccolte.info, path)


@app.get("/api/raccolta/immagine")
def raccolta_immagine(path: str, file: str) -> FileResponse:
    f = _raccolta(raccolte.immagine, path, file)
    return FileResponse(f, media_type=mimetypes.guess_type(f.name)[0] or "image/png")


class RaccoltaDocBody(BaseModel):
    path: str
    file: str
    testo: str


class RaccoltaSkillBody(BaseModel):
    path: str
    name: str
    description: str
    instructions: str


class RaccoltaSorgenteBody(BaseModel):
    path: str
    source: str


@app.post("/api/raccolta/documenti")
def raccolta_documenti(body: RaccoltaRifBody) -> dict:
    """File di informazioni scelti sul disco: si copiano nella raccolta."""
    _raccolta(raccolte.aggiungi_documenti, body.path, body.files)
    return _raccolta(raccolte.info, body.path)


@app.post("/api/raccolta/documenti/carica")
async def raccolta_documenti_carica(path: str = Form(...),
                                    files: list[UploadFile] = File(...)) -> dict:
    c = _raccolta(raccolte.trova, path)
    for f in files:
        dest = _raccolta(raccolte.libero_doc, c, f.filename or "file.md")
        scritti = 0
        with dest.open("wb") as out:
            while chunk := await f.read(1 << 20):
                scritti += len(chunk)
                if scritti > raccolte.MAX_DOCUMENTO:
                    break
                out.write(chunk)
        if scritti > raccolte.MAX_DOCUMENTO:
            dest.unlink(missing_ok=True)
            raise HTTPException(400, f"{f.filename} is too big "
                                     f"(max {raccolte.MAX_DOCUMENTO // 2**20} MB)")
    return _raccolta(raccolte.info, str(c))


@app.get("/api/raccolta/documento")
def raccolta_documento(path: str, file: str) -> dict:
    return _raccolta(raccolte.leggi_documento, path, file)


@app.put("/api/raccolta/documento")
def raccolta_documento_scrivi(body: RaccoltaDocBody) -> dict:
    """Scrive o riscrive un file di testo della raccolta (una nota, un brief)."""
    _raccolta(raccolte.scrivi_documento, body.path, body.file, body.testo)
    return _raccolta(raccolte.info, body.path)


@app.delete("/api/raccolta/documento")
def raccolta_documento_togli(path: str, file: str) -> dict:
    _raccolta(raccolte.togli_documenti, path, [file])
    return _raccolta(raccolte.info, path)


def _skill_raccolta(path: str, fn, *args) -> dict:
    """Una funzione delle skill (estensioni.py) con la cartella della raccolta come ``dove``."""
    c = _raccolta(raccolte.trova, path)
    _raccolta(fn, *args, raccolte.cartella_skill(c))
    return _raccolta(raccolte.info, str(c))


@app.post("/api/raccolta/skill")
def raccolta_skill(body: RaccoltaSkillBody) -> dict:
    """Una skill che vale solo per i video della raccolta."""
    from . import estensioni
    return _skill_raccolta(body.path, estensioni.crea_skill, body.name, body.description,
                           body.instructions, None)


@app.post("/api/raccolta/skill/installa")
def raccolta_skill_installa(body: RaccoltaSorgenteBody) -> dict:
    from . import estensioni
    return _skill_raccolta(body.path, estensioni.installa_skill, body.source.strip(), "", None)


@app.post("/api/raccolta/skill/carica")
async def raccolta_skill_carica(path: str = Form(...), file: UploadFile = File(...)) -> dict:
    from . import estensioni
    dati = await file.read(estensioni.MAX_PACCHETTO + 1)
    if len(dati) > estensioni.MAX_PACCHETTO:
        raise HTTPException(400, "the file is too big for a skill")
    return _skill_raccolta(path, estensioni.installa_skill, "", file.filename or "", dati)


@app.delete("/api/raccolta/skill")
def raccolta_skill_togli(path: str, nome: str) -> dict:
    from . import estensioni
    return _skill_raccolta(path, estensioni.elimina_skill, nome)


@app.post("/api/raccolta/video")
def raccolta_video(body: RaccoltaVideoBody) -> dict:
    """Un video nuovo dentro la raccolta, nella sua cartella. Senza titolo:
    si entra subito a montare, il nome si cambia quando lo si sa."""
    nome = (body.nome or "").strip() or _raccolta(raccolte.nome_nuovo, body.path)
    dove = _raccolta(raccolte.percorso_video, body.path, nome)
    try:
        attach(Store.create(name=nome, preset=body.preset, path=dove,
                            size=body.size, fps=body.fps))
    except (EditError, OSError) as exc:
        raise HTTPException(400, str(exc)) from exc
    _raccolta(raccolte.ricorda_formato, body.path, body.preset, body.size)
    return _aperto()


@app.get("/api/recenti")
def lista_recenti() -> list[dict]:
    return recenti()


@app.post("/api/op/{name}")
def op(name: str, body: dict | None = None) -> dict:
    """Esegue un'operazione di editing e restituisce il progetto aggiornato."""
    if name not in OPS:
        raise HTTPException(404, f"unknown operation: {name}")
    store = S.need()
    args = dict(body or {})
    try:
        with S.lock:
            result = getattr(store, name)(**args)
    except TypeError as exc:
        raise HTTPException(400, f"invalid arguments for {name}: {exc}") from exc
    except (EditError, ValueError, KeyError) as exc:
        raise HTTPException(400, str(exc)) from exc

    if name != "copy_clips":     # copiare non cambia il progetto
        _avvisa(store)
    return {"result": _plain(result), **S.state_of_project()}


def _avvisa(store: Store) -> None:
    """Dice ai browser che il progetto e' cambiato, una volta sola.

    Con l'interfaccia agganciata al server MCP ci pensa gia' ``on_change`` a
    ogni modifica di Store: pubblicare anche qui mandava due eventi per ogni
    gesto, e il browser ricaricava lo stato due volte.
    """
    if store.on_change is None:
        S.publish({"type": "project"})


def _plain(value: Any) -> Any:
    """Rende serializzabile qualunque cosa tornino i metodi di Store."""
    from dataclasses import is_dataclass

    from .model import to_dict

    if is_dataclass(value):
        return to_dict(value)
    if isinstance(value, (list, tuple)):
        return [_plain(v) for v in value]
    if isinstance(value, dict):
        return {k: _plain(v) for k, v in value.items()}
    return value


# --------------------------------------------------------------------------
# file system (dialogo di import)
# --------------------------------------------------------------------------


@app.get("/api/browse")
def browse(path: str | None = None) -> dict:
    from .model import AUDIO_EXTS, IMAGE_EXTS, VIDEO_EXTS

    # .json compreso: la stessa finestra serve per aprire i progetti
    known = VIDEO_EXTS | AUDIO_EXTS | IMAGE_EXTS | {".json"}
    if path == DISCHI:
        return {"path": DISCHI, "parent": None, "files": [],
                "dirs": [{"name": d, "path": d} for d in _dischi()]}
    base = Path(path) if path else Path.home()
    if not base.exists():
        raise HTTPException(404, f"folder does not exist: {base}")
    if base.is_file():
        base = base.parent

    dirs, files = [], []
    try:
        for entry in sorted(base.iterdir(), key=lambda p: p.name.lower()):
            if entry.name.startswith("."):
                continue
            try:
                if entry.is_dir():
                    dirs.append({"name": entry.name, "path": str(entry)})
                elif entry.suffix.lower() in known:
                    files.append({"name": entry.name, "path": str(entry),
                                  "size": entry.stat().st_size})
            except OSError:
                continue
    except PermissionError as exc:
        raise HTTPException(403, str(exc)) from exc

    # dalla radice di un disco si risale all'elenco dei dischi: senza, i dischi
    # esterni (D:, chiavette, NAS montati) si raggiungevano solo scrivendo il percorso
    if base.parent != base:
        parent = str(base.parent)
    else:
        parent = DISCHI if len(_dischi()) > 1 else None
    return {"path": str(base), "parent": parent, "dirs": dirs, "files": files}


DISCHI = "::dischi"


def _dischi() -> list[str]:
    """Radici dei dischi montati: lettere su Windows, /Volumes e /media altrove."""
    if os.name == "nt":
        import string
        return [f"{c}:\\" for c in string.ascii_uppercase if os.path.exists(f"{c}:\\")]
    radici = ["/"]
    for base in ("/Volumes", "/media", "/mnt", f"/media/{os.environ.get('USER', '')}"):
        try:
            radici += [str(p) for p in Path(base).iterdir() if p.is_dir()]
        except OSError:
            continue
    return list(dict.fromkeys(radici))


_coda_anteprime = None


async def _in_coda(fn, *args):
    """Esegue strisce e forme d'onda in un gruppo di thread tutto loro.

    Aspettano il turno dentro ``proxy.lavoro_pesante``: nei thread comuni di
    FastAPI, cento richieste in attesa li occupavano tutti e fotogrammi,
    modifiche e salvataggi restavano in coda dietro di loro.
    """
    import anyio

    global _coda_anteprime
    if _coda_anteprime is None:
        _coda_anteprime = anyio.CapacityLimiter(16)
    return await anyio.to_thread.run_sync(fn, *args, limiter=_coda_anteprime)


@app.get("/api/media/{media_id}/waveform")
async def waveform(media_id: str) -> dict:
    store = S.need()
    m = store.media_or_die(media_id)
    return {"peaks": await _in_coda(proxy.waveform, m), "duration": m.duration}


@app.get("/api/fonts")
async def caratteri() -> dict:
    """I font per i titoli, gli stili pronti e le preferenze di chi monta."""
    famiglie = await _in_coda(fonts.elenco)
    return {"famiglie": famiglie, "preferenze": {**fonts.preferenze(), "predefinito": fonts.predefinito()},
            "stili": [{"id": i, "nome": n, "campi": fonts.stile(i, 64)} for i, (n, _) in fonts.STILI.items()]}


@app.get("/api/font/{font_id}")
def carattere(font_id: str) -> Response:
    f = fonts.file_di(font_id)
    if not f:
        raise HTTPException(404, "font not found")
    return Response(fonts.per_browser(f), media_type="font/ttf", headers={"Cache-Control": "max-age=86400"})


@app.post("/api/fonts/preferenze")
def preferenze_caratteri(body: dict) -> dict:
    try:
        return fonts.imposta(**{k: body.get(k) for k in ("predefinito", "preferiti", "recenti")})
    except (fonts.FontError, TypeError) as exc:
        raise HTTPException(400, str(exc)) from exc


@app.post("/api/fonts/installa")
async def installa_carattere(body: dict) -> dict:
    try:
        return {"fonts": await asyncio.to_thread(fonts.installa, str(body.get("fonte") or ""))}
    except fonts.FontError as exc:
        raise HTTPException(400, str(exc)) from exc


@app.post("/api/fonts/carica")
async def carica_carattere(file: UploadFile = File(...)) -> dict:
    dati = await file.read(fonts.MAX_FILE + 1)
    try:
        return {"fonts": [await asyncio.to_thread(fonts.aggiungi, file.filename or "font.ttf", dati)]}
    except fonts.FontError as exc:
        raise HTTPException(400, str(exc)) from exc


class OndeBody(BaseModel):
    dove: str | None = None
    indice: int
    da: float = 0.0
    durata: float = 30.0
    params: dict | None = None


@app.post("/api/onde")
async def onde_effetto(body: OndeBody) -> dict:
    """Il suono prima e dopo un effetto, livelli e spettro, per un tratto di timeline (onde.py)."""
    from . import onde

    try:
        return await _in_coda(onde.attorno, _snapshot(), body.dove, body.indice, body.da, body.params, body.durata)
    except (ValueError, OSError) as exc:
        raise HTTPException(400, str(exc)) from exc


@app.get("/api/media/{media_id}/strip")
async def strip(media_id: str, height: int = 44) -> dict:
    """Striscia di fotogrammi usata come sfondo delle clip video in timeline."""
    store = S.need()
    m = store.media_or_die(media_id)
    info = await _in_coda(proxy.filmstrip, m, height)
    if not info:
        return {}
    return {**info, "url": f"/api/file?path={quote(info['path'])}"}


@app.get("/api/media/{media_id}/stream")
def stream(media_id: str, request: Request):
    """Riproduce il file nel monitor sorgente: usa il proxy se disponibile."""
    store = S.need()
    m = store.media_or_die(media_id)
    src = m.proxy if (m.proxy and Path(m.proxy).exists()) else m.path
    p = Path(src)
    if not p.is_file():
        raise HTTPException(404, f"file not found: {src}")
    # FileResponse gestisce le richieste Range, indispensabili per il seek
    return FileResponse(p, media_type=mimetypes.guess_type(p.name)[0] or "video/mp4")


@app.post("/api/upload")
async def upload(files: list[UploadFile] = File(...), folder: str = Form("")) -> dict:
    """Riceve i file trascinati dal desktop.

    Il browser non passa il percorso di origine, quindi qui il file viene
    copiato accanto al progetto. Per file grandi conviene il pulsante di import,
    che li referenzia dove sono senza duplicarli.
    """
    store = S.need()
    if not store.path:
        raise HTTPException(400, "save the project before dropping files into it")
    dest_dir = Path(store.path).parent / "media"
    dest_dir.mkdir(parents=True, exist_ok=True)

    saved: list[str] = []
    for f in files:
        name = Path(f.filename or "file").name
        target = dest_dir / name
        i = 1
        while target.exists():
            target = dest_dir / f"{Path(name).stem}_{i}{Path(name).suffix}"
            i += 1
        with target.open("wb") as out:
            while chunk := await f.read(1 << 20):
                out.write(chunk)
        saved.append(str(target))

    with S.lock:
        media = store.import_media(saved, folder=folder)
    _avvisa(store)
    return {"importati": [m.id for m in media], **S.state_of_project()}


# --------------------------------------------------------------------------
# import di molti file
# --------------------------------------------------------------------------


class ImportBody(BaseModel):
    paths: list[str]
    folder: str = ""


@app.post("/api/import")
def importa(body: ImportBody) -> dict:
    """Importa per riferimento: i file restano dove sono, nessuna copia.

    A differenza di ``/api/op/import_media`` un file illeggibile viene scartato
    e segnalato invece di annullare tutto (in una cartella di trecento file ce
    n'e' sempre uno rovinato), e i metadati si leggono *fuori* dal lock: mentre
    ffprobe lavora l'editor resta usabile. La UI manda i file a blocchi, cosi'
    il bin si riempie mentre l'import procede.
    """
    store = S.need()
    gia = {p for p in body.paths if store.project.media_by_path(str(Path(p).resolve()))}
    esiti = probe_mod.probe_many([p for p in body.paths if p not in gia])
    letti = {p: m for p, m in esiti.items() if not isinstance(m, Exception)}
    scartati = [{"path": p, "errore": _errore_breve(e)}
                for p, e in esiti.items() if isinstance(e, Exception)]
    buoni = [p for p in body.paths if p in gia or p in letti]
    media = []
    if buoni:
        try:
            with S.lock:
                media = store.import_media(buoni, folder=body.folder, probed=letti)
        except (EditError, OSError, ValueError) as exc:
            raise HTTPException(400, str(exc)) from exc
        _avvisa(store)
    return {"importati": [m.id for m in media], "scartati": scartati, **S.state_of_project()}


def _errore_breve(exc: Exception) -> str:
    """La riga che spiega il problema, senza il JSON vuoto di ffprobe e senza percorso.

    ffprobe chiude con ``{ }`` anche quando fallisce, e la riga utile ripete
    il percorso intero davanti al motivo: ``C:\\...\\clip.mp4: Invalid data...``.
    """
    righe = [r.strip() for r in str(exc).splitlines()
             if any(c.isalpha() for c in r) and "exited with code" not in r]
    if not righe:
        return type(exc).__name__
    return righe[-1].rsplit(": ", 1)[-1][:300]


# oltre questo numero la cartella e' quasi certamente sbagliata (la home intera)
MAX_SCAN = 20000


@app.get("/api/scan")
def scan(path: str) -> dict:
    """Tutti i file multimediali di una cartella e delle sue sottocartelle.

    Ogni file porta la sottocartella relativa, che diventa la cartella del bin:
    importare la scheda di una camera tiene la sua struttura.
    """
    from .model import AUDIO_EXTS, IMAGE_EXTS, VIDEO_EXTS

    base = Path(path)
    if not base.is_dir():
        raise HTTPException(404, f"folder does not exist: {base}")
    known = VIDEO_EXTS | AUDIO_EXTS | IMAGE_EXTS
    files, totale = [], 0
    for radice, dirs, nomi in os.walk(base):
        dirs[:] = sorted(d for d in dirs if not d.startswith("."))
        rel = Path(radice).relative_to(base).as_posix()
        for n in sorted(nomi, key=str.lower):
            if n.startswith(".") or Path(n).suffix.lower() not in known:
                continue
            p = Path(radice) / n
            try:
                size = p.stat().st_size
            except OSError:
                continue
            files.append({"path": str(p), "cartella": "" if rel == "." else rel, "size": size})
            totale += size
            if len(files) > MAX_SCAN:
                raise HTTPException(400, f"more than {MAX_SCAN} media files in {base}: "
                                         "choose a narrower folder")
    return {"path": str(base), "nome": base.name, "files": files, "byte": totale}


# --------------------------------------------------------------------------
# upload a pezzi (file trascinati dal desktop)
# --------------------------------------------------------------------------
#
# Il browser non dice da dove viene un file trascinato, quindi l'unico modo di
# averlo e' farselo mandare. Prima partiva una sola richiesta multipart con
# tutti i file: niente progresso, oltre 1000 file Starlette la rifiutava, e se
# cadeva a meta' si ricominciava da zero. Qui ogni file viaggia a pezzi su una
# richiesta sua, il pezzo si scrive al suo posto in un file .part, e la
# chiave (nome, dimensione, data di modifica) permette di riprendere da dove ci
# si era fermati o di saltare un file gia' arrivato.


def _cartella_media(store: Store) -> Path:
    if not store.path:
        raise HTTPException(400, "save the project before dropping files into it")
    d = Path(store.path).parent / "media"
    (d / ".parti").mkdir(parents=True, exist_ok=True)
    return d


def _chiave_upload(nome: str, size: int, mtime: int) -> str:
    return hashlib.sha1(f"{nome}|{size}|{mtime}".encode()).hexdigest()[:20]


def _nome_sicuro(nome: str) -> str:
    """Il nome del file senza cartelle e senza i caratteri che Windows rifiuta."""
    import re

    base = Path(nome.replace("\\", "/")).name
    base = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", base).strip(" .")
    return base or "file"


def _arrivati(cartella: Path) -> dict:
    try:
        return json.loads((cartella / ".parti" / "arrivati.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def _completo(cartella: Path, chiave: str, size: int) -> str | None:
    """Percorso del file gia' arrivato con questa chiave, se c'e' ancora intero."""
    nome = _arrivati(cartella).get(chiave)
    if nome:
        p = cartella / nome
        try:
            if p.stat().st_size == size:
                return str(p)
        except OSError:
            pass
    return None


_upload_lock = threading.Lock()
# un pezzo alla volta per file: due richieste sullo stesso .part (lo stesso file
# trascinato due volte, un secondo tab) su Windows si bloccano a vicenda
_pezzi_in_corso: dict[str, asyncio.Lock] = {}

# Su Windows l'antivirus, l'indicizzazione o un client di sincronizzazione aprono
# il file appena chiuso per qualche secondo, e intanto aprirlo in scrittura o
# rinominarlo da' "file utilizzato da un altro processo". Non e' un errore vero:
# si aspetta e si riprova.
_ATTESE_BLOCCO = (0.1, 0.25, 0.5, 1, 2, 3, 5, 8)


def _riprova_se_bloccato(fn, *args):
    for attesa in (*_ATTESE_BLOCCO, None):
        try:
            return fn(*args)
        except PermissionError:
            if attesa is None:
                raise HTTPException(
                    503, "file locked by another program (antivirus or sync): retrying")
            time.sleep(attesa)


@app.get("/api/upload/stato")
def upload_stato(nome: str, size: int, mtime: int = 0) -> dict:
    """Quanto di questo file e' gia' arrivato: per riprendere o saltarlo."""
    cartella = _cartella_media(S.need())
    chiave = _chiave_upload(nome, size, mtime)
    if path := _completo(cartella, chiave, size):
        return {"chiave": chiave, "ricevuti": size, "completo": True, "path": path}
    parte = cartella / ".parti" / f"{chiave}.part"
    ricevuti = parte.stat().st_size if parte.exists() else 0
    return {"chiave": chiave, "ricevuti": min(ricevuti, size), "completo": False}


@app.get("/api/upload/spazio")
def upload_spazio() -> dict:
    """Spazio libero dove finiscono i file trascinati: meglio dirlo prima di copiare."""
    import shutil

    cartella = _cartella_media(S.need())
    # i pezzi di un upload abbandonato da una settimana non li riprende nessuno
    vecchi = time.time() - 7 * 86400
    for p in (cartella / ".parti").glob("*.part"):
        try:
            if p.stat().st_mtime < vecchi:
                p.unlink()
        except OSError:
            continue
    return {"liberi": shutil.disk_usage(cartella).free, "cartella": str(cartella)}


@app.put("/api/upload/pezzo")
async def upload_pezzo(request: Request, nome: str, size: int, offset: int,
                       mtime: int = 0) -> dict:
    """Scrive un pezzo del file alla sua posizione; all'ultimo il file e' completo.

    Il corpo e' il pezzo grezzo, letto a flusso: niente multipart, niente file
    temporaneo intermedio, nessun limite al numero di file.
    """
    cartella = _cartella_media(S.need())
    chiave = _chiave_upload(nome, size, mtime)
    lock = _pezzi_in_corso.setdefault(chiave, asyncio.Lock())
    try:
        async with lock:
            return await _scrivi_pezzo(request, cartella, chiave, nome, size, offset)
    finally:
        if not lock.locked() and _pezzi_in_corso.get(chiave) is lock:
            _pezzi_in_corso.pop(chiave, None)


async def _scrivi_pezzo(request: Request, cartella: Path, chiave: str, nome: str,
                        size: int, offset: int) -> dict:
    if path := _completo(cartella, chiave, size):
        return {"ricevuti": size, "completo": True, "path": path}
    parte = cartella / ".parti" / f"{chiave}.part"
    attuale = parte.stat().st_size if parte.exists() else 0
    if offset > attuale or offset < 0:
        # un pezzo perso in mezzo: si riparte da quello che c'e' davvero
        raise HTTPException(409, f"expected offset {attuale}, got {offset}")

    def apri():
        fh = parte.open("r+b" if parte.exists() else "wb")
        fh.seek(offset)
        fh.truncate()   # un pezzo rimandato sostituisce quello che c'era dopo
        return fh

    fh = await asyncio.to_thread(_riprova_se_bloccato, apri)
    scritti = offset
    try:
        buf = bytearray()
        async for blocco in request.stream():
            buf += blocco
            if scritti + len(buf) > size:
                raise HTTPException(400, "the chunk goes past the declared size")
            if len(buf) >= 4 << 20:   # su disco a blocchi grandi, fuori dal loop
                await asyncio.to_thread(fh.write, bytes(buf))
                scritti += len(buf)
                buf.clear()
        if buf:
            await asyncio.to_thread(fh.write, bytes(buf))
            scritti += len(buf)
    finally:
        await asyncio.to_thread(fh.close)

    if scritti < size:
        return {"ricevuti": scritti, "completo": False}
    return {"ricevuti": size, "completo": True,
            "path": await asyncio.to_thread(_finisci_upload, cartella, parte, chiave, nome, size)}


def _finisci_upload(cartella: Path, parte: Path, chiave: str, nome: str, size: int) -> str:
    """Dal .part al nome vero, senza sovrascrivere un file diverso con lo stesso nome."""
    with _upload_lock:
        if path := _completo(cartella, chiave, size):
            try:
                _riprova_se_bloccato(parte.unlink, True)
            except HTTPException:
                pass    # resta un .part orfano: lo pota upload_spazio
            return path
        base = _nome_sicuro(nome)
        target = cartella / base
        i = 1
        while target.exists():
            target = cartella / f"{Path(base).stem}_{i}{Path(base).suffix}"
            i += 1
        _riprova_se_bloccato(os.replace, parte, target)
        arrivati = _arrivati(cartella)
        arrivati[chiave] = target.name
        reg = cartella / ".parti" / "arrivati.json"
        tmp = reg.with_name("~arrivati.json")
        tmp.write_text(json.dumps(arrivati, ensure_ascii=False), encoding="utf-8")
        _riprova_se_bloccato(os.replace, tmp, reg)
        return str(target)


@app.get("/api/cover")
def copertina() -> dict:
    """Misure e avvisi della copertina; ``mtime`` cambia se l'immagine e' rifatta fuori."""
    store = S.need()
    p = store.project.cover
    if not p:
        return {}
    if not os.path.isfile(p):
        return {"cover": p, "missing": True}
    return {**info_copertina(p, store.project.settings), "mtime": os.path.getmtime(p)}


@app.post("/api/cover/make")
def copertine_fai(body: dict | None = None) -> dict:
    """Copertine dal montaggio (``Store.make_covers``), ma i fotogrammi si fanno
    fuori dal lock: l'editor resta usabile mentre escono."""
    from . import copertine

    args = dict(body or {})
    store = S.need()
    with S.lock:
        progetto = copy.deepcopy(store.project)
        cartella = store.cartella_copertine()
    try:
        fatte = copertine.fai(progetto, cartella, int(args.get("count") or 6),
                              str(args.get("title") or ""), args.get("times"))
        with S.lock:
            store.add_covers([f["path"] for f in fatte], choose=bool(args.get("choose")))
    except (EditError, ValueError) as exc:
        raise HTTPException(400, str(exc)) from exc
    return {"result": fatte, **S.state_of_project()}


@app.get("/api/file")
def raw_file(path: str, download: bool = False):
    p = Path(path)
    if not p.is_file():
        raise HTTPException(404, "file does not exist")
    return FileResponse(p, media_type=mimetypes.guess_type(p.name)[0] or "application/octet-stream",
                        filename=p.name if download else None)


# --------------------------------------------------------------------------
# clip html: il documento per l'anteprima dal vivo
# --------------------------------------------------------------------------

# l'iframe e' in sandbox (origine opaca): i font e i moduli che carica sono
# richieste CORS e senza questo intestazione il browser le scarta
_CORS_HTML = {"Access-Control-Allow-Origin": "*", "Cache-Control": "no-store"}


def _clip_html(clip_id: str):
    store = S.need()
    found = store.project.find_clip(clip_id)
    if not found or found[1].type != "html":
        raise HTTPException(404, f"html clip {clip_id!r} does not exist")
    return store, found[1]


@app.get("/api/html/{clip_id}")
def html_doc(clip_id: str) -> HTMLResponse:
    """Il documento della clip con l'orologio virtuale, pilotato dalla UI.

    E' lo stesso che Chromium fotografa al render (htmlclip.compose): quello
    che si vede nell'anteprima dal vivo e' quello che finisce nel file.
    """
    store, clip = _clip_html(clip_id)
    base = f"/api/html/{clip_id}/files/" if clip.html_base else None
    doc = htmlclip.compose(clip.html or "", store.project.settings.fps, base)
    return HTMLResponse(doc, headers=_CORS_HTML)


@app.get("/api/html/{clip_id}/files/{rel:path}")
def html_file(clip_id: str, rel: str):
    """File relativi della clip (immagini, font, script), solo dalla sua cartella."""
    _, clip = _clip_html(clip_id)
    if not clip.html_base:
        raise HTTPException(404, "the clip has no base folder")
    root = Path(clip.html_base).resolve()
    target = (root / rel).resolve()
    if not target.is_relative_to(root) or not target.is_file():
        raise HTTPException(404, "file does not exist")
    return FileResponse(target, headers=_CORS_HTML,
                        media_type=mimetypes.guess_type(target.name)[0] or "application/octet-stream")


# --------------------------------------------------------------------------
# anteprima
# --------------------------------------------------------------------------


def _preview_dir() -> Path:
    return proxy.cache_dir("preview")


# Un lock per chiave di cache: due richieste sullo stesso segmento non lo
# renderizzano due volte, la seconda aspetta ed usa il file della prima.
_render_locks: dict[str, threading.Lock] = {}
_render_guard = threading.Lock()


def _key_lock(key: str) -> threading.Lock:
    with _render_guard:
        if len(_render_locks) > 256:
            # le chiavi contengono la revisione: quelle vecchie non servono piu'
            for k, lock in list(_render_locks.items()):
                if not lock.locked():
                    del _render_locks[k]
        return _render_locks.setdefault(key, threading.Lock())


def _ready(path: Path) -> bool:
    """Vero solo se il file e' completo: quelli in corso di scrittura non contano."""
    try:
        return path.stat().st_size > 0
    except OSError:
        return False


def _temp_beside(out: Path) -> Path:
    """Nome temporaneo con la stessa estensione: ffmpeg sceglie il formato da li'."""
    return out.with_name(f"~{uuid.uuid4().hex[:8]}_{out.name}")


# Quanti render di anteprima possono girare insieme. Non e' un limite di CPU:
# oltre qualche ffmpeg in parallelo si litiga la memoria e il disco, e ognuno
# diventa piu' lento di quanto si guadagni dal parallelismo.
_preview_slots = threading.Semaphore(3)


def _snapshot():
    """Copia del progetto su cui rendere, presa sotto lock.

    Il lock serve a non leggere il progetto mentre una modifica lo sta
    cambiando: quella lettura dura la compilazione del filtergraph, 7 ms.
    Tenerlo per tutta l'esecuzione di ffmpeg significava invece che un solo
    prefetch da dodici secondi bloccava *ogni* fotogramma dello scrub finche'
    non aveva finito. La copia costa quanto la compilazione e li disaccoppia.
    """
    with S.lock:
        return copy.deepcopy(S.need().project)


def _produce(out: Path, make) -> None:
    """Renderizza in un file temporaneo e lo sposta a destinazione solo a fine lavoro.

    Senza questo passaggio la cache espone il file mentre ffmpeg lo sta ancora
    scrivendo: il player riceve un mp4 senza atomo ``moov`` e la riproduzione
    non parte. ``os.replace`` e' atomico sullo stesso volume.
    """
    tmp = _temp_beside(out)
    try:
        with _preview_slots:
            make(tmp)
        os.replace(tmp, out)
    except Exception:
        tmp.unlink(missing_ok=True)
        raise


def _aggiungi_prova(snap, effetti: list[Effect], clip_id: str | None) -> None:
    """Mette gli effetti sulla *copia*.

    Serve all'anteprima al passaggio del mouse: si vede come verrebbe senza che
    il progetto cambi, quindi niente voce di undo e niente da annullare se poi
    non lo si vuole.
    """
    if not clip_id:
        snap.master.effects.extend(effetti)
        return
    for track in snap.tracks:
        for c in track.clips:
            if c.id == clip_id:
                c.effects.extend(effetti)
                return
    raise HTTPException(404, f"unknown clip: {clip_id}")


@app.get("/api/frame")
def frame(t: float = 0.0, width: int = 960,
          effect: str | None = None, preset: str | None = None, clip: str | None = None,
          nodo: str | None = None):
    """Fotogramma della timeline: e' l'anteprima usata durante lo scrub.

    Con ``effect`` (un effetto) o ``preset`` (un look della libreria, che e' una
    catena di effetti) il fotogramma esce come se fosse applicato, senza
    applicarlo davvero. Con ``nodo`` (vedi ``nodi.py``) esce cio' che c'e' in quel
    punto della catena.
    """
    if nodo:
        return _frame_nodo(nodo, t, width)
    store = S.need()
    if store.project.duration() <= 0:
        raise HTTPException(400, "empty timeline")
    if effect and effect not in fx.EFFECTS:
        raise HTTPException(400, f"unknown effect: {effect}")

    da_provare: list[Effect] = []
    if effect:
        da_provare.append(Effect(type=effect, params=fx.validate_effect(effect, {})))
    if preset:
        p = presets.find(preset)
        if not p:
            raise HTTPException(400, f"unknown preset: {preset}")
        for e in p.get("effects", []):
            da_provare.append(Effect(type=e["type"],
                                     params=fx.validate_effect(e["type"], e.get("params") or {})))

    prova = f"_{effect or ''}_{preset or ''}_{clip or 'master'}" if da_provare else ""
    key = f"f_{S.revision()}_{t:.3f}_{width}{prova}"
    out = _preview_dir() / f"{key}.jpg"
    if not _ready(out):
        with _key_lock(key):
            if not _ready(out):
                snap = _snapshot()
                if da_provare:
                    _aggiungi_prova(snap, da_provare, clip)
                try:
                    _produce(out, lambda tmp: render.render_frame(
                        snap, t, str(tmp), width, use_proxy=True))
                    _scalda_se_resta(snap, t, width)
                except Exception as exc:
                    raise HTTPException(500, f"preview failed: {exc}") from exc
    return FileResponse(out, media_type="image/jpeg",
                        headers={"Cache-Control": "public, max-age=86400"})


def _frame_nodo(nodo: str, t: float, width: int):
    """La chiave e' il contenuto fino al nodo: un ritocco a valle non rifa' le miniature a monte."""
    from . import monitor, nodi

    try:
        p = nodi.fino_a(_snapshot(), nodo)
    except ValueError as exc:
        raise HTTPException(404, str(exc)) from exc
    if not 0 <= t < p.duration():
        raise HTTPException(400, "nothing at this time")
    key = f"n_{monitor.impronta(p, 'video', t, t + 0.05, f'{t:.3f}_{width}')}"
    out = _preview_dir() / f"{key}.jpg"
    if not _ready(out):
        with _key_lock(key):
            if not _ready(out):
                try:
                    _produce(out, lambda tmp: render.render_frame(p, t, str(tmp), width, use_proxy=True))
                except Exception as exc:
                    raise HTTPException(500, f"preview failed: {exc}") from exc
    return FileResponse(out, media_type="image/jpeg", headers={"Cache-Control": "public, max-age=86400"})


# regolazioni che si possono guardare prima di confermarle: toccano solo la copia
BOZZE = {"set_transform", "set_text", "set_clip", "set_fades", "set_transition", "update_effect",
         "add_effect", "set_particles", "set_block", "set_track", "add_text"}


class BozzaBody(BaseModel):
    op: str
    args: dict = {}
    t: float = 0.0
    width: int = 960


@app.post("/api/frame/bozza")
def frame_bozza(body: BozzaBody):
    """Il fotogramma come verrebbe con una regolazione che si sta ancora facendo.

    Mentre si trascina un cursore il progetto non cambia (niente annulla da
    disfare, niente salvataggi), ma cio' che si vede e' gia' il render vero.
    """
    if body.op not in BOZZE:
        raise HTTPException(400, f"cannot preview: {body.op}")
    prova = Store(_snapshot(), autosave=False)
    try:
        getattr(prova, body.op)(**body.args)
    except TypeError as exc:
        raise HTTPException(400, f"invalid arguments for {body.op}: {exc}") from exc
    except (EditError, ValueError, KeyError) as exc:
        raise HTTPException(400, str(exc)) from exc
    out = _temp_beside(_preview_dir() / "bozza.jpg")
    try:
        with _preview_slots:
            render.render_frame(prova.project, body.t, str(out), body.width, use_proxy=True)
        return Response(out.read_bytes(), media_type="image/jpeg", headers={"Cache-Control": "no-store"})
    except Exception as exc:
        raise HTTPException(500, f"preview failed: {exc}") from exc
    finally:
        out.unlink(missing_ok=True)


# ultimo fotogramma chiesto: se la testina resta li', le riprese che ci si
# vedono si tengono decodificate e ogni ritocco successivo costa meno di meta'
_fermo: dict[str, Any] = {"n": 0}


def _scalda_se_resta(snap, t: float, width: int) -> None:
    _fermo["n"] += 1
    n = _fermo["n"]

    def lavora() -> None:
        if _fermo["n"] != n:
            return
        try:
            render.scalda(snap, t, width)
        except Exception:  # noqa: BLE001 - e' solo un anticipo: senza, si va piano
            pass

    timer = threading.Timer(0.25, lavora)
    timer.daemon = True
    timer.start()


@app.get("/api/mixer/levels")
def mixer_levels():
    """Inviluppo dei livelli di ogni traccia e del master (review.livelli), per revisione."""
    S.need()
    key = f"lv_{S.revision()}"
    out = _preview_dir() / f"{key}.json"
    if not _ready(out):
        with _key_lock(key):
            if not _ready(out):
                snap = _snapshot()
                try:
                    _produce(out, lambda tmp: Path(tmp).write_text(
                        json.dumps(review.livelli(snap)), encoding="utf-8"))
                except Exception as exc:
                    raise HTTPException(500, f"level measurement failed: {exc}") from exc
    return FileResponse(out, media_type="application/json")


@app.get("/api/scope")
def scope(t: float = 0.0, view: str = "waveform"):
    """Scope grafico del fotogramma (review.scope_immagine), in cache per revisione."""
    store = S.need()
    if store.project.duration() <= 0:
        raise HTTPException(400, "empty timeline")
    if view not in review.SCOPI:
        raise HTTPException(400, f"unknown scope: {view}")
    key = f"s_{S.revision()}_{t:.3f}_{view}"
    out = _preview_dir() / f"{key}.png"
    if not _ready(out):
        with _key_lock(key):
            if not _ready(out):
                snap = _snapshot()
                try:
                    _produce(out, lambda tmp: review.scope_immagine(snap, t, view, str(tmp)))
                except Exception as exc:
                    raise HTTPException(500, f"scope failed: {exc}") from exc
    return FileResponse(out, media_type="image/png",
                        headers={"Cache-Control": "public, max-age=86400"})


@app.get("/api/monitor")
def monitor_mappa(t: float = 0.0) -> dict:
    """I pezzi esatti attorno a ``t``, con quali sono gia' pronti; gli altri partono in sottofondo."""
    store = S.need()
    if store.project.duration() <= 0:
        raise HTTPException(400, "empty timeline")
    with S.lock:
        revisione, snap = S.revision(), copy.deepcopy(store.project)
    return S.monitor.prepara(snap, revisione, max(0.0, t))


@app.get("/api/monitor/{chiave}")
def monitor_pezzo(chiave: str):
    """Un pezzo da attaccare al player. 410 se il montaggio e' cambiato e non serve piu'."""
    if not re.fullmatch(r"[0-9a-f]{24}", chiave):
        raise HTTPException(404, "unknown part")
    testata = {"Cache-Control": "public, max-age=86400"}
    try:
        pronto = S.monitor.gia_fatto(chiave)
        if pronto:
            return FileResponse(pronto, media_type="video/mp4", headers=testata)
        # l'inizio si aspetta qui, cosi' un errore ha ancora il suo codice; il resto scorre
        flusso = S.monitor.segui(chiave)
        primo = next(flusso, b"")
    except Superato as exc:
        raise HTTPException(410, "the edit has changed") from exc
    except (RuntimeError, TimeoutError) as exc:
        raise HTTPException(500, f"preview failed: {exc}") from exc
    return StreamingResponse(itertools.chain([primo], flusso), media_type="video/mp4", headers=testata)


# --------------------------------------------------------------------------
# render
# --------------------------------------------------------------------------


class RenderBody(BaseModel):
    output: str
    quality: str = "high"
    codec: str = "h264"
    bitrate: str | None = None
    start: float | None = None
    end: float | None = None
    # Formato di uscita diverso da quello del progetto: la stessa timeline esce
    # 16:9, quadrata o verticale senza doverla rifare. Le clip si adattano al
    # nuovo fotogramma secondo il proprio "fit" — cover riempie tagliando ai
    # lati, contain lascia le bande.
    width: int | None = None
    height: int | None = None
    subtitle_track: str | None = None
    subtitle_lang: str = "ita"
    burn_subtitles: bool = False


@app.post("/api/render")
def render_start(body: RenderBody) -> dict:
    S.need()
    # codec e contenitore sbagliati si dicono subito, non dopo minuti di lavoro
    try:
        render.controlla_codec(body.codec, body.output)
        if body.subtitle_track and Path(body.output).suffix.lower() not in render.SOTTOTITOLI_CODEC:
            raise ValueError("subtitle streams go in .mp4, .mov, .mkv or .webm")
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    job_id = uuid.uuid4().hex[:8]
    S.jobs[job_id] = {"id": job_id, "state": "running", "percent": 0.0,
                      "output": body.output, "started": time.time()}

    # Copia presa sotto lock, come per l'anteprima: un export dura minuti e le
    # modifiche di Store avvengono sugli stessi oggetti Clip che il thread sta
    # leggendo. Senza copia, continuare a montare mentre si esporta cambia il
    # file che sta uscendo — o fa fallire la compilazione a meta'.
    project = _snapshot()
    percorso = S.store.path if S.store else None

    def work() -> None:
        def on_progress(p: dict) -> None:
            if S.jobs[job_id].get("fermare"):
                raise render.Annullato("export cancelled")
            S.jobs[job_id].update(percent=p["percent"], seconds=p["seconds"],
                                  duration=p["duration"], elapsed=p["elapsed"],
                                  phase=p.get("phase", "video"), frames=p.get("frames"),
                                  total_frames=p.get("total_frames"))
            S.publish({"type": "render", "job": S.jobs[job_id]})

        try:
            opts = render.RenderOptions(
                output=body.output, quality=body.quality, codec=body.codec,
                bitrate=body.bitrate, start=body.start, end=body.end,
                width=body.width, height=body.height,
                subtitle_track=body.subtitle_track, subtitle_lang=body.subtitle_lang,
                burn_subtitles=body.burn_subtitles,
            )
            res = render.render(project, opts, on_progress=on_progress)
            if body.quality != "draft" and body.start is None and body.end is None:
                _impara_dal_finito(project, percorso)
            S.jobs[job_id].update(state="done", percent=100.0, output=res.output,
                                  mb=round(res.size / 1e6, 2), encoder=res.encoder,
                                  seconds_total=res.seconds, warnings=res.warnings)
        except render.Annullato:
            # il file a meta' non serve a nessuno; uno di prima, non ancora
            # toccato da questo export, resta
            parziale = Path(body.output)
            try:
                if parziale.stat().st_mtime >= S.jobs[job_id]["started"]:
                    parziale.unlink()
            except OSError:
                pass
            S.jobs[job_id].update(state="cancelled")
        except Exception as exc:
            S.jobs[job_id].update(state="error", error=str(exc))
        S.publish({"type": "render", "job": S.jobs[job_id]})

    threading.Thread(target=work, daemon=True, name=f"render-{job_id}").start()
    return S.jobs[job_id]


def _impara_dal_finito(project, percorso: str | None) -> None:
    """Un video esportato e' un video approvato: le sue misure e gli ultimi ritocchi a mano
    entrano nello stile dell'utente. Un errore qui non deve far fallire l'export."""
    try:
        gusto.ritocca(S.osservatore.raccogli(project.to_dict(), percorso))
        gusto.registra(project, percorso)
    except Exception:  # noqa: BLE001
        import traceback
        traceback.print_exc()


@app.delete("/api/render/{job_id}")
def render_annulla(job_id: str) -> dict:
    """Ferma un export: ffmpeg si chiude al prossimo avanzamento (circa mezzo secondo)."""
    job = S.jobs.get(job_id)
    if not job:
        raise HTTPException(404, "job does not exist")
    if job["state"] == "running":
        job["fermare"] = True
    return job


@app.get("/api/render/{job_id}")
def render_status(job_id: str) -> dict:
    job = S.jobs.get(job_id)
    if not job:
        raise HTTPException(404, "job does not exist")
    return job


@app.post("/api/proxies")
def build_proxies(height: int = 540) -> dict:
    store = S.need()

    def work() -> None:
        try:
            proxy.ensure(store.project, height)
            with S.lock:
                # i percorsi dei proxy entrano nel progetto senza passare da una
                # modifica di Store: la revisione va invalidata a mano, se no
                # le anteprime in cache restano quelle fatte sugli originali
                store.version += 1
                if store.path:
                    store.save()
            S.publish({"type": "proxies", "state": "done"})
            S.publish({"type": "project"})
        except Exception as exc:
            S.publish({"type": "proxies", "state": "error", "error": str(exc)})

    threading.Thread(target=work, daemon=True, name="proxies").start()
    return {"avviato": True}


# --------------------------------------------------------------------------
# proxy automatici: i file che il browser non sa riprodurre
# --------------------------------------------------------------------------
#
# Un .mov DNxHR o ProRes, un H.265, un MXF nel monitor restano neri e muti: il
# browser non li decodifica. Come Resolve con gli "optimized media" e CapCut
# all'import, il proxy H.264/AAC si prepara da solo, in fondo, appena il file
# entra nel progetto. Il render usa sempre l'originale.

_proxy_sveglia = threading.Event()
_proxy_filo: threading.Thread | None = None
_proxy_filo_lock = threading.Lock()


def prepara_proxy() -> None:
    """Sveglia il lavoratore dei proxy: guarda lui cosa manca."""
    global _proxy_filo
    if os.environ.get("VEDIT_PROXY_AUTO", "1") == "0":
        return
    _proxy_sveglia.set()
    with _proxy_filo_lock:
        if _proxy_filo is None or not _proxy_filo.is_alive():
            _proxy_filo = threading.Thread(target=_lavora_proxy, daemon=True, name="proxy-auto")
            _proxy_filo.start()


def _lavora_proxy() -> None:
    while True:
        _proxy_sveglia.wait()
        _proxy_sveglia.clear()
        try:
            _proxy_mancanti()
        except Exception as exc:   # il lavoratore non deve morire per un file
            S.publish({"type": "proxy_auto", "state": "error", "error": str(exc)})


def _proxy_mancanti() -> None:
    store = S.store
    if store is None:
        return
    da_fare = proxy.da_preparare(store.project)
    for i, m in enumerate(da_fare):
        if S.store is not store:
            return                      # progetto cambiato: ricomincia la sveglia dopo
        S.publish({"type": "proxy_auto", "state": "running", "fatti": i,
                   "totale": len(da_fare), "nome": m.name})
        try:
            with proxy.lavoro_pesante(f"proxy:{m.path}"):
                p = proxy.generate(m)
        except Exception as exc:
            S.publish({"type": "proxy_auto", "state": "error", "nome": m.name,
                       "error": _errore_breve(exc)})
            continue
        with S.lock:
            # il percorso del proxy non e' una modifica al montaggio: niente undo,
            # ma la revisione cambia, se no le anteprime in cache restano vecchie
            m.proxy = p
            store.version += 1
        S.publish({"type": "project"})
    if da_fare:
        with S.lock:
            if store.path and S.store is store:
                store.save()
        S.publish({"type": "proxy_auto", "state": "done", "totale": len(da_fare)})


@app.post("/api/loudness")
def loudness() -> dict:
    # Sulla copia, non sotto lock: la misura e' un passaggio intero di ffmpeg
    # sul mix, e tenere il lock per tutto quel tempo bloccava ogni modifica e
    # ogni anteprima finche' non aveva finito.
    try:
        measured = render.measure_loudness(_snapshot())
    except RuntimeError as exc:
        raise HTTPException(400, str(exc)) from exc
    return {"lufs": float(measured.get("input_i", 0)),
            "true_peak": float(measured.get("input_tp", 0)),
            "lra": float(measured.get("input_lra", 0)),
            "measured": measured}


# --------------------------------------------------------------------------
# libreria preset
# --------------------------------------------------------------------------


class PresetBody(BaseModel):
    preset_id: str
    clip_id: str | None = None


@app.post("/api/preset/apply")
def preset_apply(body: PresetBody) -> dict:
    """Applica un preset in un colpo solo: un'unica voce di undo, non una per effetto."""
    store = S.need()
    p = presets.find(body.preset_id)
    if p is None:
        raise HTTPException(404, f"unknown preset: {body.preset_id}")
    try:
        with S.lock:
            store.add_effects(body.clip_id, p["effects"])
    except (EditError, ValueError, KeyError) as exc:
        raise HTTPException(400, str(exc)) from exc
    _avvisa(store)
    return {"applicato": p["name"], "effetti": len(p["effects"]), **S.state_of_project()}


# --------------------------------------------------------------------------
# assistente
# --------------------------------------------------------------------------


class ChatBody(BaseModel):
    message: str
    stile: str | None = None
    # punti del video di cui si parla: istanti, tratti, clip, punti e aree dell'inquadratura
    refs: list[dict] = []


def chat_available() -> dict:
    """Modello attivo, se si puo' usare, e l'elenco di quelli configurabili."""
    try:
        return chat_mod.available()
    except Exception as exc:  # noqa: BLE001
        return {"ok": False, "motivo": str(exc), "providers": []}


class AccessoBody(BaseModel):
    accesso: str | None = None
    server_spenti: list[str] | None = None


@app.get("/api/estensioni")
def estensioni_stato() -> dict:
    """Skill e server MCP dell'utente che l'assistente puo' usare, e il livello d'accesso."""
    from . import estensioni
    store = S.store
    return {**estensioni.stato(store.path if store else None),
            "accesso": llm.carica()["accesso"]}


@app.post("/api/estensioni")
def estensioni_imposta(body: AccessoBody) -> dict:
    try:
        llm.imposta_accesso(body.accesso, body.server_spenti)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    return estensioni_stato()


@app.post("/api/estensioni/collega")
def estensioni_collega() -> dict:
    """Collega adesso i server MCP (anche quelli che prima non rispondevano)."""
    from . import estensioni
    store = S.store
    estensioni.GESTORE.collega(estensioni.server_attivi(store.path if store else None),
                               riprova=True)
    return estensioni_stato()


class SkillBody(BaseModel):
    name: str
    description: str
    instructions: str


class SkillSorgente(BaseModel):
    source: str


def _skill_risposta(fn, *args) -> dict:
    """Le skill di montaggio (estensioni.py): l'esito e lo stato aggiornato."""
    from . import estensioni
    try:
        esito = fn(*args)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    except OSError as exc:
        raise HTTPException(400, f"cannot write the skill: {exc}") from exc
    return {**estensioni_stato(), "esito": esito}


@app.post("/api/estensioni/skill")
def skill_crea(body: SkillBody) -> dict:
    from . import estensioni
    return _skill_risposta(estensioni.crea_skill, body.name, body.description, body.instructions)


@app.post("/api/estensioni/skill/installa")
def skill_installa(body: SkillSorgente) -> dict:
    """Da una cartella, un .md o .zip sul disco, o un link (GitHub, zip, .md)."""
    from . import estensioni
    return _skill_risposta(estensioni.installa_skill, body.source.strip())


@app.post("/api/estensioni/skill/carica")
async def skill_carica(file: UploadFile = File(...)) -> dict:
    """Un SKILL.md o uno zip scelto dall'utente nel browser."""
    from . import estensioni
    dati = await file.read(estensioni.MAX_PACCHETTO + 1)
    if len(dati) > estensioni.MAX_PACCHETTO:
        raise HTTPException(400, "the file is too big for a skill")
    return _skill_risposta(lambda: estensioni.installa_skill("", file.filename or "", dati))


@app.delete("/api/estensioni/skill/{nome}")
def skill_elimina(nome: str) -> dict:
    from . import estensioni
    return _skill_risposta(estensioni.elimina_skill, nome)


class LlmBody(BaseModel):
    provider: str
    chiave: str | None = None
    modello: str | None = None
    indirizzo: str | None = None
    attiva: bool = True


@app.get("/api/plugins")
def plugin_elenco() -> dict:
    from . import plugins

    return {"plugin": plugins.elenco()}


@app.get("/api/plugin/parametri")
def plugin_parametri(file: str) -> dict:
    from . import plugins

    try:
        return plugins.parametri(file)
    except plugins.PluginNonDisponibile as exc:
        raise HTTPException(400, str(exc)) from exc


@app.get("/api/llm")
def llm_stato() -> dict:
    return {**chat_available(), "mcp": mcp_url()}


@app.post("/api/llm")
def llm_imposta(body: LlmBody) -> dict:
    """Sceglie il modello e salva la chiave, solo su questa macchina (~/.vedit)."""
    try:
        llm.imposta(body.provider, body.chiave, body.modello, body.indirizzo, body.attiva)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    return {**chat_available(), "mcp": mcp_url()}


class RapidoBody(BaseModel):
    modello: str | None = None
    sforzo: str | None = None


@app.post("/api/llm/rapido")
def llm_rapido(body: RapidoBody) -> dict:
    """Modello e sforzo del motore attivo, dal menu della chat: la conversazione resta."""
    try:
        llm.imposta_rapido(body.modello, body.sforzo)
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(400, str(exc)) from exc
    return {**chat_available(), "mcp": mcp_url()}


class TtsBody(BaseModel):
    motore: str
    chiave: str | None = None
    voce: str | None = None
    modello: str | None = None
    indirizzo: str | None = None


class VoceBody(BaseModel):
    lines: list[dict]
    motore: str | None = None
    voce: str | None = None
    velocita: float = 1.0
    istruzioni: str = ""


@app.get("/api/tts")
def tts_stato() -> dict:
    """Motori di voce, quale e' pronto e le voci del sistema."""
    return {**tts.stato(), "voci_sistema": tts.voci_sistema()}


class GenBody(BaseModel):
    servizio: str
    chiave: str | None = None
    modello_immagini: str | None = None
    modello_video: str | None = None
    indirizzo: str | None = None


@app.get("/api/gen")
def gen_stato() -> dict:
    """Servizi di generazione di immagini e video e quale e' pronto."""
    return generativo.stato()


class GeneraBody(BaseModel):
    kind: str
    prompt: str
    aspect: str = "16:9"
    duration: float | None = None
    servizio: str | None = None
    modello: str | None = None


@app.post("/api/gen/genera")
def gen_genera(body: GeneraBody) -> dict:
    """Genera un'immagine o un video, senza toccare il progetto.

    Lo chiede chi preme il bottone nella UI: la conferma c'e' gia'. Fuori dal lock,
    perche' un video puo' volere minuti; la UI poi importa il file (``import_media``).
    """
    store = S.need()
    try:
        return generativo.genera(body.kind, body.prompt, generativo.cartella_progetto(store.path),
                                 body.servizio, body.modello, body.aspect, body.duration)
    except generativo.GenError as exc:
        raise HTTPException(400, str(exc)) from exc


@app.post("/api/gen")
def gen_imposta(body: GenBody) -> dict:
    """Servizio, chiave, modelli: solo su questa macchina (~/.vedit/gen.json)."""
    try:
        generativo.imposta(body.servizio, body.chiave, body.modello_immagini,
                           body.modello_video, body.indirizzo)
    except generativo.GenError as exc:
        raise HTTPException(400, str(exc)) from exc
    return generativo.stato()


@app.post("/api/tts")
def tts_imposta(body: TtsBody) -> dict:
    """Motore, chiave, voce: solo su questa macchina (~/.vedit/tts.json)."""
    try:
        tts.imposta(body.motore, body.chiave, body.voce, body.modello, body.indirizzo)
    except tts.TtsError as exc:
        raise HTTPException(400, str(exc)) from exc
    return tts_stato()


@app.post("/api/tts/genera")
def tts_genera(body: VoceBody) -> dict:
    """Genera i file della voce, senza toccare il progetto.

    Fuori dal lock: un servizio lento non ferma l'editor. La UI poi li mette
    in timeline con l'operazione ``add_voiceover`` (un solo Ctrl+Z).
    """
    store = S.need()
    try:
        voci = tts.battute(body.lines, tts.cartella_progetto(store.path), body.motore,
                           body.voce, body.velocita, body.istruzioni)
    except tts.TtsError as exc:
        raise HTTPException(400, str(exc)) from exc
    return {"voci": voci}


class SocialBody(BaseModel):
    piattaforma: str
    client_id: str | None = None
    client_secret: str | None = None
    token: str | None = None


class PubblicaBody(BaseModel):
    piattaforma: str
    file: str
    titolo: str = ""
    descrizione: str = ""
    tag: list[str] = []
    privacy: str = "private"


@app.get("/api/social")
def social_stato() -> dict:
    """Account collegati, senza segreti."""
    return social.stato()


@app.post("/api/social")
def social_imposta(body: SocialBody) -> dict:
    try:
        return social.imposta(body.piattaforma, body.client_id, body.client_secret, body.token)
    except social.SocialError as exc:
        raise HTTPException(400, str(exc)) from exc


@app.post("/api/social/login/youtube")
def social_login_youtube() -> dict:
    """Apre il login Google nel browser; ``/api/social`` dice quando e' fatto."""
    try:
        return social.avvia_login_youtube()
    except social.SocialError as exc:
        raise HTTPException(400, str(exc)) from exc


@app.post("/api/social/scollega/{piattaforma}")
def social_scollega(piattaforma: str) -> dict:
    try:
        return social.scollega(piattaforma)
    except social.SocialError as exc:
        raise HTTPException(400, str(exc)) from exc


@app.post("/api/social/pubblica")
def social_pubblica(body: PubblicaBody) -> dict:
    """Carica un video esportato. Il clic su "publish" e' la conferma dell'utente."""
    if not Path(body.file).is_file():
        raise HTTPException(400, f"video not found: {body.file}. Export it first.")
    job_id = uuid.uuid4().hex[:8]
    S.jobs[job_id] = {"id": job_id, "state": "running", "percent": 0.0,
                      "piattaforma": body.piattaforma, "started": time.time()}

    def work() -> None:
        def avanza(f: float) -> None:
            S.jobs[job_id]["percent"] = round(f * 100, 1)
        try:
            esito = social.pubblica(body.piattaforma, body.file, body.titolo, body.descrizione,
                                    body.tag, body.privacy, avanza)
            S.jobs[job_id].update(state="done", percent=100.0, **esito)
        except Exception as exc:
            S.jobs[job_id].update(state="error", error=str(exc))

    threading.Thread(target=work, daemon=True, name=f"publish-{job_id}").start()
    return S.jobs[job_id]


@app.get("/api/social/pubblica/{job_id}")
def social_pubblica_stato(job_id: str) -> dict:
    job = S.jobs.get(job_id)
    if not job:
        raise HTTPException(404, "job does not exist")
    return job


class WebBody(BaseModel):
    motore: str
    chiave: str | None = None
    indirizzo: str | None = None


class CercaBody(BaseModel):
    query: str
    tipo: str = "images"
    n: int = 30


class ScaricaBody(BaseModel):
    urls: list[str]
    max_height: int = 1080


@app.get("/api/web")
def web_stato() -> dict:
    """Motore di ricerca scelto, quali sono pronti, se c'e' yt-dlp."""
    return web.stato()


@app.post("/api/web")
def web_imposta(body: WebBody) -> dict:
    try:
        return web.imposta(body.motore, body.chiave, body.indirizzo)
    except web.WebError as exc:
        raise HTTPException(400, str(exc)) from exc


@app.post("/api/web/cerca")
def web_cerca(body: CercaBody) -> dict:
    try:
        return web.cerca(body.query, body.tipo, body.n)
    except web.WebError as exc:
        raise HTTPException(400, str(exc)) from exc


@app.post("/api/web/scarica")
def web_scarica(body: ScaricaBody) -> dict:
    """Scarica nella cartella web del progetto; l'import lo fa la UI (import_media)."""
    store = S.need()
    ok, ko = web.scarica_molti(body.urls, web.cartella_progetto(store.path), body.max_height)
    if not ok:
        raise HTTPException(400, "; ".join(e["errore"] for e in ko) or "nothing downloaded")
    return {"files": [d["path"] for d in ok], "errori": ko}


class MemoriaBody(BaseModel):
    testo: str


def _file_memoria(scope: str) -> Path | None:
    """None = la memoria comune; "project" = quella del progetto aperto; "corrections" =
    le regole nate dalle correzioni."""
    if scope == "all":
        return None
    if scope == "corrections":
        return lezioni.percorso()
    if scope != "project":
        raise HTTPException(400, "scope is 'all', 'project' or 'corrections'")
    if S.store is None or not S.store.path:
        raise HTTPException(400, "no project open")
    return memoria.file_progetto(S.store.path)


@app.get("/api/memoria")
def memoria_leggi(scope: str = "all") -> dict:
    """La memoria comune a tutti i progetti (~/.vedit/MEMORIA.md), o con
    scope=project quella del progetto aperto (<progetto>.memoria.md)."""
    f = _file_memoria(scope)
    return {"file": str(f or memoria.percorso()), "testo": memoria.leggi(f)}


@app.put("/api/memoria")
def memoria_scrivi(body: MemoriaBody, scope: str = "all") -> dict:
    f = _file_memoria(scope)
    try:
        out = memoria.sostituisci(body.testo, f)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    return {**out, "testo": memoria.leggi(f)}


@app.get("/api/gusto")
def gusto_leggi() -> dict:
    """Lo stile dell'utente misurato sui video esportati e sui ritocchi a mano (gusto.py)."""
    p = S.store.path if S.store else None
    return {**gusto.profilo(p), "testo": gusto.contesto(p), "file": str(gusto._file())}


@app.delete("/api/gusto")
def gusto_azzera() -> dict:
    gusto.azzera()
    return gusto_leggi()


# il microfono della chat: il testo torna nella casella, l'audio non si conserva
MAX_DETTATURA = 30 << 20


@app.get("/api/dettatura")
def dettatura_stato() -> dict:
    return dettatura.stato()


@app.post("/api/dettatura/prepara")
def dettatura_prepara() -> dict:
    """Premuto il microfono: il modello si carica mentre l'utente parla."""
    try:
        dettatura.OPERAIO.prepara()
    except dettatura.DettaturaError as exc:
        raise HTTPException(400, str(exc)) from exc
    return dettatura.stato()


@app.post("/api/dettatura")
def dettatura_trascrivi(file: UploadFile = File(...), lingue: str = Form("")) -> dict:
    dati = file.file.read(MAX_DETTATURA + 1)
    if len(dati) > MAX_DETTATURA:
        raise HTTPException(413, "the recording is too long")
    if not dati:
        raise HTTPException(400, "the recording is empty: check the microphone")
    fd, tmp = tempfile.mkstemp(prefix="vedit_dettatura_")
    try:
        with os.fdopen(fd, "wb") as fh:
            fh.write(dati)
        return dettatura.OPERAIO.trascrivi(tmp, dettatura.lingue_valide(lingue))
    except dettatura.DettaturaError as exc:
        raise HTTPException(400, str(exc)) from exc
    finally:
        Path(tmp).unlink(missing_ok=True)


class StileBody(BaseModel):
    nome: str
    guida: str
    breve: str = ""
    piano: str = "vlog"
    id: str | None = None
    ricetta: dict | None = None


@app.get("/api/stili")
def stili_elenco() -> dict:
    return {"stili": stili.descrivi()}


@app.post("/api/stili")
def stili_salva(body: StileBody) -> dict:
    """Stile di montaggio scritto dall'utente: resta su questo computer (~/.vedit)."""
    try:
        nuovo = stili.salva(body.nome, body.guida, body.breve, body.piano, body.id,
                            body.ricetta)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    return {"stile": nuovo["id"], "stili": stili.descrivi()}


class ImparaBody(BaseModel):
    source: str
    nome: str | None = None


def _impara(fonte: str, nome: str | None) -> dict:
    """Uno stile imparato da un video (apprendi.py): misure, guida e stile salvato."""
    from . import apprendi
    try:
        # dalla UI nessun agente guarda i fogli: ci pensa il modello scelto
        res = apprendi.impara(fonte, nome, descrivi=True)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    except Exception as exc:  # noqa: BLE001 - rete, yt-dlp, ffmpeg: il messaggio serve all'utente
        raise HTTPException(400, f"cannot learn from that video: {exc}") from exc
    return {"stile": res["stile"]["id"], "guida": res["guida"], "ricetta": res["ricetta"],
            "misure": res["misure"], "stili": stili.descrivi()}


@app.post("/api/stili/impara")
def stili_impara(body: ImparaBody) -> dict:
    """Da un file sul disco o da un link (YouTube, TikTok, Instagram, mp4 diretto)."""
    return _impara(body.source.strip(), body.nome)


@app.post("/api/stili/impara/carica")
async def stili_impara_carica(file: UploadFile = File(...), nome: str = Form("")) -> dict:
    """Un video scelto nel browser: resta in ~/.vedit/riferimenti."""
    from . import apprendi
    dest = apprendi.cartella() / Path(file.filename or "riferimento.mp4").name
    with open(dest, "wb") as f:
        while blocco := await file.read(1 << 20):
            f.write(blocco)
    return await asyncio.to_thread(_impara, str(dest), nome or None)


@app.delete("/api/stili/{stile_id}")
def stili_elimina(stile_id: str) -> dict:
    try:
        stili.elimina(stile_id)
    except ValueError as exc:
        raise HTTPException(404, str(exc)) from exc
    return {"stili": stili.descrivi()}


class TimelineBody(BaseModel):
    path: str
    track: str | None = None
    media_folder: str | None = None
    testo: str | None = None      # file trascinato nel browser: il contenuto, path e' il nome


@app.post("/api/timeline/export")
def timeline_export(body: TimelineBody) -> dict:
    """EDL, FCPXML o OTIO per un altro montaggio (interscambio.esporta)."""
    S.need()
    try:
        return interscambio.esporta(_snapshot(), body.path, body.track)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


class SottotitoliBody(BaseModel):
    track: str
    path: str


@app.post("/api/subtitles/export")
def subtitles_export(body: SottotitoliBody) -> dict:
    """Una traccia di testi come .srt o .vtt."""
    S.need()
    fmt = Path(body.path).suffix.lower().lstrip(".")
    if fmt not in ("srt", "vtt"):
        raise HTTPException(400, "it writes .srt or .vtt")
    try:
        righe = captions.da_traccia(_snapshot(), body.track)
        return {"file": captions.write(body.path, righe, fmt), "righe": len(righe)}
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@app.post("/api/timeline/import")
def timeline_import(body: TimelineBody) -> dict:
    """Accoda una timeline di un altro montaggio, in un solo passo di undo."""
    store = S.need()
    try:
        with S.lock:
            r = interscambio.importa(store, body.path, body.media_folder, body.testo)
    except (ValueError, OSError, EditError) as exc:
        raise HTTPException(400, str(exc)) from exc
    return {**r, **S.state_of_project()}


class ParticelleBody(BaseModel):
    nome: str
    spec: dict
    id: str | None = None


class AnteprimaParticelleBody(BaseModel):
    spec: dict
    color: str | None = None
    density: float = 1.0
    speed: float = 1.0
    size: float = 1.0
    seed: int = 1


@app.get("/api/particelle")
def particelle_elenco() -> dict:
    return particelle.descrivi()


@app.post("/api/particelle/anteprima")
def particelle_anteprima(body: AnteprimaParticelleBody) -> dict:
    """Il documento di particelle personalizzate, per guardarle prima di metterle in timeline."""
    st = S.store.project.settings if S.store else None
    w, h = (st.width, st.height) if st else (1920, 1080)
    try:
        doc = particelle.html(particelle.CUSTOM, w, h, body.color, body.density, body.speed,
                              body.size, body.seed, body.spec)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    return {"html": doc, "width": w, "height": h}


@app.post("/api/particelle")
def particelle_salva(body: ParticelleBody) -> dict:
    """Particelle personali: restano su questo computer (~/.vedit/particelle.json)."""
    try:
        nuove = particelle.salva(body.nome, body.spec, body.id)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    return {"particelle": nuove["id"], **particelle.descrivi()}


@app.delete("/api/particelle/{pid}")
def particelle_elimina(pid: str) -> dict:
    try:
        particelle.elimina(pid)
    except ValueError as exc:
        raise HTTPException(404, str(exc)) from exc
    return particelle.descrivi()


def _cartella_allegati() -> Path:
    import tempfile

    store = S.store
    dest = (Path(store.path).parent / "allegati") if store and store.path \
        else Path(tempfile.gettempdir()) / "vedit_allegati"
    dest.mkdir(parents=True, exist_ok=True)
    return dest


class LinkBody(BaseModel):
    url: str


@app.post("/api/chat/link")
def chat_link(body: LinkBody) -> dict:
    """Legge (o scarica) un link e lo restituisce come riferimento per la chat."""
    from . import collegamenti

    try:
        return collegamenti.risolvi_link(body.url, _cartella_allegati())
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    except Exception as exc:  # noqa: BLE001 - rete, certificati, 404 del sito
        raise HTTPException(400, f"cannot read the link: {exc}") from exc


@app.post("/api/chat/allega")
async def chat_allega(files: list[UploadFile] = File(...)) -> dict:
    """File allegati a un messaggio: immagini, PDF, testi, video, audio.

    Restano accanto al progetto (cartella ``allegati``) cosi' il modello, e
    l'utente, li ritrovano; senza progetto salvato vanno nella cartella
    temporanea.
    """
    dest = _cartella_allegati()
    out = []
    for f in files:
        name = Path(f.filename or "file").name
        target = dest / name
        i = 1
        while target.exists():
            target = dest / f"{Path(name).stem}_{i}{Path(name).suffix}"
            i += 1
        size = 0
        with target.open("wb") as fh:
            while chunk := await f.read(1 << 20):
                fh.write(chunk)
                size += len(chunk)
        out.append({"name": target.name, "path": str(target), "size": size,
                    "tipo": chat_mod.tipo_allegato(target)})
    return {"allegati": out}


def chiedi(lista, timeout: float = 1800.0) -> dict:
    """Mostra le domande nel browser e aspetta la risposta (o "ferma").

    Blocca chi chiama, quindi va usata da un thread: la chat gira gia' in uno,
    il server MCP ci passa con anyio.to_thread. Una domanda per volta: e' una
    persona sola a rispondere.
    """
    norm = domande.valida(lista)
    qid = uuid.uuid4().hex[:10]
    evento = threading.Event()
    if S.domanda is not None:
        return {"annullata": True, "motivo": "a question is already waiting for an answer"}
    S.domanda = {"id": qid, "domande": norm, "evento": evento, "risposte": None}
    S.publish({"type": "domande", "id": qid, "domande": norm})
    scadenza = time.time() + timeout
    try:
        while not evento.wait(0.25):
            if S.fermo.is_set():
                return {"annullata": True, "motivo": "the user stopped the assistant"}
            if time.time() > scadenza:
                return {"annullata": True, "motivo": "no answer"}
        r = S.domanda["risposte"] or {}
        if r.get("__annulla__"):
            return {"annullata": True, "motivo": "the user closed the questions without answering"}
        return {"risposte": r}
    finally:
        S.domanda = None
        S.publish({"type": "domande_chiuse", "id": qid})


@app.get("/api/domanda")
def domanda_aperta() -> dict:
    d = S.domanda
    return {"domanda": {"id": d["id"], "domande": d["domande"]} if d else None}


class RispostaBody(BaseModel):
    risposte: dict


@app.post("/api/domanda/{qid}")
def domanda_rispondi(qid: str, body: RispostaBody) -> dict:
    d = S.domanda
    if d is None or d["id"] != qid:
        raise HTTPException(404, "no pending question with this id")
    d["risposte"] = body.risposte
    d["evento"].set()
    return {"ok": True}


@app.post("/api/chat/stop")
def chat_stop() -> dict:
    """Interrompe il turno dell'assistente in corso (le modifiche gia' fatte restano)."""
    S.fermo.set()
    return {"ok": True}


class PostaBody(BaseModel):
    message: str


@app.post("/api/chat/posta")
def chat_posta(body: PostaBody) -> dict:
    """Un messaggio per il turno in corso: il modello lo legge al prossimo passo.

    ``ok`` falso se nessun turno e' in corso: la chat lo manda come turno nuovo.
    """
    testo = body.message.strip()
    if not testo:
        raise HTTPException(400, "empty message")
    with S.posta_lock:
        if not S.in_turno:
            return {"ok": False}
        S.posta.append(testo)
    return {"ok": True}


def consegna_posta(out):
    """Il risultato di uno strumento con in coda i messaggi arrivati durante il turno.

    E' l'unico momento in cui il modello rilegge qualcosa senza che il turno
    finisca: lo usano ``run_op`` (modelli via API) e gli strumenti del server
    MCP dell'editor (Claude Code). Un risultato che non e' testo ne' lista
    (immagine sola) diventa una lista.
    """
    with S.posta_lock:
        if not S.in_turno or not S.posta:
            return out
        arrivati, S.posta = S.posta, []
        S.consegnati.extend(arrivati)
    nota = ("\n\n[Messaggio dell'utente scritto mentre lavori: ha la precedenza sul piano "
            "in corso, tienine conto da subito; se ti corregge, poi learn_correction]\n"
            + "\n---\n".join(arrivati))
    if isinstance(out, str):
        # l'immagine di un risultato (llm.ConImmagine) non si perde aggiungendo testo
        f = getattr(out, "immagine", None)
        return llm.ConImmagine(out + nota, f) if f else out + nota
    if isinstance(out, list):
        return [*out, nota]
    return [out, nota] if out is not None else nota


@app.post("/api/chat/reset")
def chat_reset() -> dict:
    """Ricomincia la conversazione di questo progetto (e la toglie dal disco).

    ``S.osservatore`` resta: cio' che l'assistente ha messo in timeline c'e' ancora.
    """
    S.chat.clear()
    S.vista = []
    salva_chat()
    return {"ok": True}


@app.get("/api/chat/storia")
def chat_storia() -> dict:
    """La conversazione del progetto aperto, come la mostra la chat."""
    return {"vista": S.vista}


def carica_chat() -> None:
    from . import conversazioni
    stato, vista = conversazioni.carica(S.store.path if S.store else None)
    S.chat.clear()
    S.chat.update(stato)
    S.vista = vista


def _chat_del_progetto(store: Store, in_corso: bool) -> None:
    """Quale conversazione mostrare quando cambia il progetto.

    Di norma ogni progetto ha la sua. Ma se l'assistente crea o apre un progetto
    *durante* un turno (project_create / project_open), la conversazione in
    corso non deve sparire: ``carica_chat`` la sostituiva con quella del progetto nuovo (vuota)
    e la chat si svuotava da sola, come dopo un /clear mai dato, perdendo anche
    la sessione di Claude Code. Qui resta quella viva; se il progetto aperto ne
    aveva una sua gia' salvata, i turni vecchi vengono prima.
    """
    from . import conversazioni

    if not in_corso:
        carica_chat()   # ogni progetto ha la sua conversazione
        return
    _, salvata = conversazioni.carica(store.path)
    if salvata:
        S.vista[:0] = salvata   # lo stesso elenco: il turno in corso continua a scriverci
    salva_chat()


def salva_chat() -> None:
    from . import conversazioni
    if S.store is None:
        return
    try:
        conversazioni.salva(S.store.path, S.chat, S.vista)
    except OSError:
        pass   # cartella in sola lettura: la chat resta per questa sessione


@app.post("/api/chat")
def chat(body: ChatBody) -> StreamingResponse:
    """Un turno con l'assistente, in streaming (SSE).

    Gli strumenti passano dagli stessi metodi di ``Store`` usati dalla UI, sotto
    lo stesso lock: una modifica dell'assistente e una tua non possono
    intrecciarsi a meta'.
    """
    store = S.need()

    def run_op(name: str, args: dict) -> str:
        return consegna_posta(esegui_op(name, args))

    def esegui_op(name: str, args: dict) -> str:
        if name == "ask_user":
            # fuori dal lock: si aspetta l'utente, non si tocca il progetto
            return json.dumps(chiedi(args.get("domande", args)), ensure_ascii=False)
        if name == "propose_plan" and args.get("scenes") is not None:
            # il piano va davanti all'utente prima di tutto: si aspetta fuori dal lock
            try:
                sc = piano_mod.valida(args["scenes"])
            except ValueError as exc:
                return json.dumps({"errore": str(exc)}, ensure_ascii=False)
            esito = chiedi(piano_mod.domanda(str(args.get("title") or ""), sc, str(args.get("notes") or "")))
            if not domande.approvato(esito):
                return json.dumps({"approved": False, "feedback": piano_mod.feedback(esito),
                                   "motivo": esito.get("motivo") or "the user wants changes"},
                                  ensure_ascii=False)
        if name == "generate_media":
            # costa e il prompt parte verso un servizio di terzi: serve il si' dell'utente,
            # poi la rete lavora fuori dal lock
            try:
                m = generativo.scelto(args.get("service"), args["kind"])
            except generativo.GenError as exc:
                return json.dumps({"generato": False, "motivo": str(exc)}, ensure_ascii=False)
            modello = args.get("model") or generativo._modello(
                m, generativo.carica(), args["kind"], da_immagine=bool(args.get("image")))
            esito = chiedi(domande.conferma_genera(args["kind"], args["prompt"], m["nome"], modello))
            if not domande.approvato(esito):
                return json.dumps({"generato": False, "motivo": esito.get("motivo") or
                                   "l'utente ha scelto di non generare adesso"}, ensure_ascii=False)
            try:
                args = {**args, "_generato": chat_mod.prepara_media(store, args)}
            except generativo.GenError as exc:
                return json.dumps({"generato": False, "motivo": str(exc)}, ensure_ascii=False)
        if name == "generate_voice":
            # la sintesi puo' durare: fuori dal lock, la UI resta libera
            args = {**args, "_voci": chat_mod.prepara_voce(store, args)}
        if name in ("preview_frame", "preview_media", "music_beats", "find_media",
                    "web_search", "web_read", "speech_times", "use_skill", "read_skill_file", "list_skills",
                    "learn_style", "list_fonts", "install_font") \
                or name.startswith("mcp__"):
            # non toccano il progetto: niente lock (un server MCP puo' metterci minuti)
            return chat_mod.execute(store, name, args)
        if name == "web_download":
            args = {**args, "_scaricati": chat_mod.prepara_download(store, args)}
        with S.lock:
            out = chat_mod.execute(store, name, args)
        _avvisa(store)
        return out

    def events():
        from . import conversazioni

        def send(obj: dict) -> str:
            return f"data: {json.dumps(obj, ensure_ascii=False, default=str)}\n\n"

        precedente = conversazioni.testo(S.vista)
        dopo_lavoro = any(x.get("tools") for x in S.vista if x.get("role") == "assistant")
        with S.lock:
            foto = store.project.to_dict()
        gusto.ritocca(S.osservatore.raccogli(foto, store.path))
        S.osservatore.inizio(foto, store.path)
        ritocchi = S.osservatore.racconta()
        S.vista.append({"role": "user", "text": body.message, "refs": body.refs})
        risposta: dict = {"role": "assistant", "text": "", "tools": []}
        S.vista.append(risposta)
        def arrivati():
            with S.posta_lock:
                letti, S.consegnati = S.consegnati, []
            for testo in letti:
                ev = {"type": "injected", "text": testo}
                _in_vista(risposta, ev)
                yield send(ev)

        with S.posta_lock:
            S.posta, S.consegnati, S.in_turno = [], [], True
        try:
            S.fermo.clear()
            for ev in chat_mod.run(store, S.chat, body.message, run_op,
                                   refs=body.refs, mcp_url=mcp_url(), fermo=S.fermo.is_set,
                                   stile=body.stile, precedente=precedente,
                                   ritocchi=ritocchi, dopo_lavoro=dopo_lavoro):
                yield from arrivati()
                _in_vista(risposta, ev)
                yield send(ev)
            yield from arrivati()
        except chat_mod.ChatUnavailable as exc:
            risposta["error"] = str(exc)
            yield send({"type": "error", "message": str(exc)})
        except Exception as exc:
            risposta["error"] = str(exc)
            yield send({"type": "error", "message": str(exc)})
        finally:
            # cio' che il modello non ha fatto in tempo a leggere torna alla
            # chat, che lo manda come turno nuovo
            with S.posta_lock:
                S.in_turno = False
                rimasti, S.posta = S.posta, []
            if S.store is not None:
                with S.lock:
                    foto = S.store.project.to_dict()
                S.osservatore.fine(foto, S.store.path)
            salva_chat()
        # il progetto e' cambiato: la UI ricarica lo stato completo
        yield send({"type": "end", "non_letti": rimasti, **S.state_of_project()})

    return StreamingResponse(events(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache",
                                      "X-Accel-Buffering": "no"})


# --------------------------------------------------------------------------
# websocket
# --------------------------------------------------------------------------


@app.websocket("/ws")
async def ws(sock: WebSocket) -> None:
    # il middleware http non vede i websocket: stesso controllo qui
    if not _ammessa(sock):
        await sock.close(code=1008)
        return
    await sock.accept()
    S.loop = asyncio.get_running_loop()
    queue: asyncio.Queue = asyncio.Queue()
    S.listeners.add(queue)
    try:
        await sock.send_json({"type": "hello", "revision": S.revision(), "seq": S.seq})
        while True:
            event = await queue.get()
            await sock.send_json(event)
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        S.listeners.discard(queue)


# --------------------------------------------------------------------------
# frontend
# --------------------------------------------------------------------------


@app.exception_handler(EditError)
def _edit_error(_request, exc: EditError):
    return JSONResponse({"detail": str(exc)}, status_code=400)


class _Interfaccia(StaticFiles):
    """File della UI; la pagina d'ingresso non resta mai in cache.

    Gli script compilati hanno l'impronta nel nome e possono restare in cache
    per sempre, ma index.html no: il browser la teneva e dopo un aggiornamento
    continuava a caricare l'interfaccia vecchia — le correzioni sembravano non
    funzionare finche' non si forzava il ricaricamento.
    """

    async def get_response(self, path, scope):
        r = await super().get_response(path, scope)
        if path in ("", ".", "index.html") or r.media_type == "text/html":
            r.headers["Cache-Control"] = "no-cache"
        return r


def mount_frontend() -> None:
    if FRONTEND.is_dir():
        app.mount("/", _Interfaccia(directory=str(FRONTEND), html=True), name="ui")
    else:
        @app.get("/")
        def _missing() -> dict:
            return {"errore": "interfaccia non compilata",
                    "come": "cd frontend && npm install && npm run build"}


def _apri_quando_risponde(server, url: str, limite: float = 180.0) -> None:
    """Apre il browser quando il server e' in ascolto, non dopo un tempo a occhio.

    Con un secondo fisso, su un computer lento il browser arrivava prima del server
    e mostrava "connessione rifiutata" finche' non si ricaricava la pagina a mano.
    """
    scadenza = time.time() + limite
    while time.time() < scadenza and not server.should_exit:
        if server.started:
            figli.apri_nel_browser(url)
            return
        time.sleep(0.05)


def serve(host: str = "127.0.0.1", port: int = 8760, project: str | None = None,
          open_browser: bool = True) -> None:
    import uvicorn

    # chiudendo l'editor si chiudono anche i suoi export e anteprime in corso
    figli.lega_figli()
    if project:
        attach(Store.open(project))
    _consenti_host(host)
    mount_frontend()

    S.porta = port
    url = url_con_token(f"http://{host}:{port}")
    # ffmpeg -version parte mentre il server si alza: la prima schermata lo trova pronto
    threading.Thread(target=ffmpeg.version, daemon=True, name="ffmpeg-version").start()
    server = uvicorn.Server(uvicorn.Config(app, host=host, port=port, log_level="warning"))
    if open_browser:
        threading.Thread(target=_apri_quando_risponde, args=(server, url), daemon=True,
                         name="browser").start()
    print(f"vedit su {url}")
    if _token:
        print("in ascolto sulla rete: apri l'indirizzo qui sopra, token compreso; "
              "chi non ce l'ha viene rifiutato")
    try:
        server.run()
    except KeyboardInterrupt:
        pass
    if not server.started:      # porta occupata: lo stesso codice che dava uvicorn.run
        raise SystemExit(3)


# --------------------------------------------------------------------------
# interfaccia avviata da dentro un altro processo (server MCP)
# --------------------------------------------------------------------------

_background: dict[str, Any] = {}


def _in_vista(m: dict, ev: dict) -> None:
    """Lo stesso turno che costruisce la chat nel browser, per salvarlo."""
    t = ev.get("type")
    if t == "text":
        m["text"] += ev.get("text", "")
    elif t == "tool":
        # solo gli argomenti brevi: un documento html intero non serve a rileggere la chat
        corti = {k: v for k, v in (ev.get("input") or {}).items()
                 if len(json.dumps(v, ensure_ascii=False, default=str)) <= 300}
        m["tools"].append({"name": ev.get("name"), "state": "run", "input": corti})
    elif t in ("tool_done", "tool_error"):
        for x in reversed(m["tools"]):
            if x["name"] == ev.get("name") and x["state"] == "run":
                x["state"] = "ok" if t == "tool_done" else "err"
                if ev.get("message"):
                    x["message"] = ev["message"]
                break
    elif t == "injected":
        m["tools"].append({"name": "_utente", "state": "ok", "utente": ev.get("text", "")})
    elif t == "error":
        m["error"] = ev.get("message")
    elif t == "stopped":
        for x in m["tools"]:
            if x["state"] == "run":
                x["state"] = "err"
        m["note"] = "Stopped. The changes already made stay: Ctrl+Z to undo them."


def attach(store: Store) -> None:
    """Fa lavorare l'interfaccia sullo *stesso* Store di chi la avvia.

    E' il punto che evita il conflitto descritto in AGENTS.md: se UI e agente
    aprissero due Store sullo stesso file, ognuno salverebbe la propria copia e
    l'ultimo vincerebbe. Condividendo l'oggetto c'e' un solo scrittore, e
    ``on_change`` fa aggiornare il browser quando a montare e' l'agente.
    """
    prima = S.store
    if prima is not None and prima is not store:
        prima.on_change = None
    nuovo = prima is not store
    S.store = store
    if nuovo:
        S.monitor.ferma()
        _chat_del_progetto(store, in_corso=S.in_turno)

    def cambiato() -> None:
        S.publish({"type": "project"})
        prepara_proxy()          # un media appena entrato puo' volere il proxy

    store.on_change = cambiato
    prepara_proxy()


def _porta_libera(host: str, porta: int) -> int:
    import socket

    for tentativo in range(porta, porta + 20):
        with socket.socket() as s:
            if s.connect_ex((host, tentativo)) != 0:
                return tentativo
    raise RuntimeError(f"no free port between {porta} and {porta + 20}")


def serve_background(store: Store | None = None, host: str = "127.0.0.1", port: int = 8760,
                     open_browser: bool = True) -> dict:
    """Avvia l'interfaccia in un thread di questo processo e torna subito.

    Chiamarla di nuovo non riavvia niente: aggancia l'eventuale nuovo progetto
    al server gia' in piedi.
    """
    import uvicorn

    if store is not None:
        attach(store)

    if _background.get("url"):
        if open_browser:
            figli.apri_nel_browser(_background["url"])
        return {**_background, "avviato_ora": False,
                "progetto": S.store.path if S.store else None}

    _consenti_host(host)
    mount_frontend()
    port = _porta_libera(host, port)
    S.porta = port
    config = uvicorn.Config(app, host=host, port=port, log_level="warning")
    server = uvicorn.Server(config)
    thread = threading.Thread(target=server.run, daemon=True, name="vedit-ui")
    thread.start()

    scadenza = time.time() + 15
    while not server.started and thread.is_alive() and time.time() < scadenza:
        time.sleep(0.05)
    if not server.started:
        raise RuntimeError("the interface did not start within 15 seconds")

    _background.update({"url": url_con_token(f"http://{host}:{port}"), "host": host, "port": port,
                        "server": server, "thread": thread})
    if open_browser:
        figli.apri_nel_browser(_background["url"])
    return {"url": _background["url"], "host": host, "port": port, "avviato_ora": True,
            "progetto": S.store.path if S.store else None,
            "interfaccia_compilata": FRONTEND.is_dir()}


def background_info() -> dict | None:
    if not _background.get("url"):
        return None
    return {"url": _background["url"], "port": _background["port"],
            "progetto": S.store.path if S.store else None}


def stop_background() -> bool:
    server = _background.get("server")
    if not server:
        return False
    server.should_exit = True
    thread = _background.get("thread")
    if thread:
        thread.join(timeout=10)
    _background.clear()
    _host_consentiti.clear()
    global _token
    _token = None
    return True
