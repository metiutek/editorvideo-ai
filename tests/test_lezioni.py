"""Correzioni che diventano regole, e cio' che l'utente sistema a mano."""

import json

import pytest
from fastapi.testclient import TestClient

from vedit import api as api_mod
from vedit import chat, guida, gusto, lezioni, llm, mcp_server
from vedit.store import Store


@pytest.fixture(autouse=True)
def _pulito(tmp_path, monkeypatch):
    monkeypatch.setenv("VEDIT_CACHE", str(tmp_path / "cache"))
    monkeypatch.delenv("VEDIT_MEMORIA", raising=False)
    monkeypatch.delenv("VEDIT_LEZIONI", raising=False)


@pytest.fixture
def store(tmp_path):
    return Store.create("t", "720p", path=str(tmp_path / "p.json"))


def test_una_correzione_ripetuta_conta_e_sale_in_cima():
    lezioni.impara("Musica a -20 dB sotto la voce", "copriva le parole", "music")
    lezioni.impara("Titoli al massimo 64 px", "96 px copriva il viso", "titles")
    r = lezioni.impara("titoli al massimo 64 px.", "di nuovo troppo grandi", "titles")
    assert r["volte"] == 2
    assert len(lezioni.voci()) == 2
    testo = lezioni.contesto()
    assert testo.index("64 px") < testo.index("-20 dB")
    assert "di nuovo troppo grandi" in testo


def test_numeri_diversi_sono_regole_diverse():
    lezioni.impara("Musica a -20 dB sotto la voce")
    r = lezioni.impara("Musica a -12 dB sotto la voce")
    assert r["volte"] == 1 and r["simili"] == ["Musica a -20 dB sotto la voce"]
    r = lezioni.impara("Musica a -16 dB sotto la voce", sostituisce="-20 dB")
    assert r["tolte"] == ["Musica a -20 dB sotto la voce"]
    assert [v["regola"][9:12] for v in lezioni.voci()] == ["-16", "-12"]


def test_la_regola_ripetuta_non_esce_per_mancanza_di_posto():
    for _ in range(3):
        lezioni.impara("Mai transizioni a tendina")
    for i in range(60):
        lezioni.impara(f"Regola numero {i} " + "parola " * 20)
    t = lezioni.contesto()
    assert "Mai transizioni a tendina" in t and len(t) < lezioni.MAX_CONTESTO + 600


def test_il_file_modificato_a_mano_si_legge():
    f = lezioni.percorso()
    f.parent.mkdir(parents=True, exist_ok=True)
    f.write_text("## titles\n- niente maiuscole\n", encoding="utf-8")
    assert lezioni.voci()[0]["regola"] == "niente maiuscole"
    assert lezioni.impara("Niente maiuscole")["volte"] == 2
    assert lezioni.dimentica("maiuscole")
    assert not lezioni.contesto()


def test_separatore_nella_regola_non_rompe_la_riga():
    lezioni.impara("usa A | mistake: B", "x | y")
    v = lezioni.voci()
    assert len(v) == 1 and v[0]["sbaglio"] == "x / y"


def _turno(oss, store, fa):
    oss.inizio(store.project.to_dict(), store.path)
    fa()
    oss.fine(store.project.to_dict(), store.path)


def test_ritocchi_a_mano_su_cose_dell_assistente(store):
    oss = lezioni.Osservatore()
    mia = store.add_text("dell'utente", start=0, duration=2)
    fatto = {}
    _turno(oss, store, lambda: fatto.update(c=store.add_text("TITOLO", start=3, duration=2, font_size=96)))
    store.set_text(fatto["c"].id, font_size=60)
    store.set_text(mia.id, color="red")
    voci = oss.raccogli(store.project.to_dict(), store.path)
    assert [(v["campo"], v["da"], v["a"]) for v in voci] == [("text.font_size", 96, 60)]
    t = oss.racconta()
    assert "[TUA] titolo \"TITOLO\"" in t and "96 -> 60" in t
    assert "red" in t and t.index("96 -> 60") < t.index("red")
    assert oss.racconta() == ""          # una volta sola
    assert oss.raccogli(store.project.to_dict(), store.path) == []


def test_annullare_il_turno_e_una_correzione(store):
    oss = lezioni.Osservatore()
    _turno(oss, store, lambda: store.add_text("x", start=0, duration=1))
    store.undo()
    oss.raccogli(store.project.to_dict(), store.path)
    assert "annullato tutto" in oss.racconta()


def test_un_ripple_non_sembra_tante_correzioni(store):
    oss = lezioni.Osservatore()
    ids = []
    _turno(oss, store, lambda: ids.extend(
        store.add_text(f"t{i}", start=i, duration=1).id for i in range(10)))
    store.remove_clip(ids[0], ripple=True)
    oss.raccogli(store.project.to_dict(), store.path)
    t = oss.racconta()
    assert "9 clip spostate" in t and t.count("\n- ") == 2


def test_un_export_a_meta_turno_non_scambia_l_assistente_per_l_utente(store):
    oss = lezioni.Osservatore()
    fatto = {}
    _turno(oss, store, lambda: fatto.update(c=store.add_text("x", start=0, duration=1, font_size=90)))

    def secondo():
        store.set_text(fatto["c"].id, font_size=50)
        assert oss.raccogli(store.project.to_dict(), store.path) == []

    _turno(oss, store, secondo)
    assert oss.racconta() == ""


def test_altro_progetto_non_si_confronta(store, tmp_path):
    oss = lezioni.Osservatore()
    _turno(oss, store, lambda: store.add_text("x", start=0, duration=1))
    altro = Store.create("t", "720p")
    assert oss.raccogli(altro.project.to_dict(), str(tmp_path / "altro.json")) == []


def test_ritocchi_ripetuti_diventano_abitudine(store):
    voce = {"tipo": "campo", "campo": "text.font_size", "clip": {}, "da": 90, "a": 60}
    gusto.ritocca([voce, voce])
    assert not gusto.contesto()
    gusto.ritocca([voce])
    t = gusto.contesto()
    assert "lowers the size of titles" in t and "x0.67" in t


def _progetto(n, px, tr=None):
    s = Store.create("t", "720p")
    s.set_settings(width=1080, height=1920)
    for i in range(4):
        c = s.add_color("red", start=i * 2, duration=2)
        c.type = "media"
        if tr:
            c.transition_out.type, c.transition_out.duration = tr, 0.5
    s.add_text(f"titolo {n}", start=0, duration=1, font_size=px, track_id=None)
    return s


def test_stile_dai_video_esportati(tmp_path):
    for n in range(3):
        assert gusto.registra(_progetto(n, 54).project, str(tmp_path / f"{n}.json"))
    gusto.registra(_progetto(0, 54).project, str(tmp_path / "0.json"))     # riesportato
    p = gusto.profilo()
    assert p["video"] == 3
    t = gusto.contesto()
    assert "9:16" in t and "shot length 2 s" in t and "5% of the short side" in t
    assert "hard cuts" in t
    gusto.azzera()
    assert gusto.contesto() == ""


def test_progetto_vuoto_non_insegna_niente(tmp_path):
    assert gusto.registra(Store.create("t", "720p").project, str(tmp_path / "v.json")) is False


def test_strumento_chat(store):
    r = json.loads(chat.execute(store, "learn_correction", {"rule": "mai zoom sui volti", "area": "camera"}))
    assert r["salvata"]
    assert "mai zoom" in lezioni.contesto()
    json.loads(chat.execute(store, "forget", {"match": "zoom", "scope": "corrections"}))
    assert not lezioni.contesto()


@pytest.mark.anyio
async def test_strumenti_mcp(tmp_path):
    await mcp_server.learn_correction("titoli in minuscolo", "tutto maiuscolo", "titles")
    out = mcp_server._con_memoria({"path": str(tmp_path / "p.json")})
    assert "titoli in minuscolo" in out["correzioni"]
    m = mcp_server.memory(scope="corrections")
    m = await m if hasattr(m, "__await__") else m
    assert "titoli in minuscolo" in m["testo"]


def test_la_chat_riceve_regole_stile_e_ritocchi(store, monkeypatch):
    lezioni.impara("titoli in basso a sinistra")
    gusto.ritocca([{"tipo": "campo", "campo": "audio.gain_db", "clip": {}, "da": -8, "a": -14}] * 3)
    mandati = []

    def finto(url, chiave, body):
        mandati.append(json.dumps(body["messages"], ensure_ascii=False))
        yield {"choices": [{"delta": {"content": "ok"}, "finish_reason": "stop"}]}

    monkeypatch.setattr(llm, "_post_stream", finto)
    monkeypatch.setattr(llm, "claude_exe", lambda: None)
    llm.imposta("openai", chiave="k", modello="gpt-5")
    stato: dict = {}
    list(chat.run(store, stato, "ciao", lambda n, a: ""))
    assert "titoli in basso a sinistra" in mandati[0] and "lowers the volume" in mandati[0]
    assert lezioni.PROMEMORIA not in mandati[0]          # non c'e' ancora niente da correggere
    list(chat.run(store, stato, "no", lambda n, a: "", ritocchi="ha tolto X", dopo_lavoro=True))
    nuovo = mandati[1][len(mandati[0]) - 1:]
    assert "ha tolto X" in nuovo and lezioni.PROMEMORIA in nuovo
    assert "titoli in basso" not in nuovo                # invariate: una volta sola
    lezioni.impara("mai emoji")
    list(chat.run(store, stato, "ancora", lambda n, a: ""))
    assert "mai emoji" in mandati[2]


def test_i_prompt_lo_chiedono():
    assert "learn_correction" in chat.SYSTEM and "learn_correction" in llm.SISTEMA_CLAUDE_CODE
    assert "learn_correction" in mcp_server.ISTRUZIONI and len(mcp_server.ISTRUZIONI) < guida.LIMITE
    assert "learn_correction" in guida.CAPITOLI["memory"][1]


def test_giro_intero_dall_editor(tmp_path, monkeypatch):
    """Turno dell'assistente, ritocco a mano nell'editor, turno dopo: il modello lo sa."""
    arrivati = []

    def finto_run(store, stato, domanda, run_op, **k):
        arrivati.append(k)
        yield {"type": "tool", "name": "add_text", "input": {}}
        if len(arrivati) == 1:
            run_op("add_text", {"text": "GRANDE", "start": 0, "duration": 2, "font_size": 120})
        yield {"type": "tool_done", "name": "add_text"}
        yield {"type": "text", "text": "Fatto."}

    monkeypatch.setattr(chat, "run", finto_run)
    prima, api_mod.S.store = api_mod.S.store, None
    api_mod.S.osservatore.azzera()
    try:
        with TestClient(api_mod.app) as c:
            c.post("/api/project/create", json={"path": str(tmp_path / "v.json"), "preset": "720p"})
            c.post("/api/chat", json={"message": "metti un titolo"})
            assert arrivati[0]["ritocchi"] == "" and arrivati[0]["dopo_lavoro"] is False
            clip = next(x for t in api_mod.S.store.project.tracks for x in t.clips)
            assert c.post("/api/op/set_text", json={"clip_id": clip.id, "font_size": 60}).status_code == 200
            c.post("/api/chat", json={"message": "ora la musica"})
            assert "[TUA]" in arrivati[1]["ritocchi"] and "120 -> 60" in arrivati[1]["ritocchi"]
            assert arrivati[1]["dopo_lavoro"] is True
            c.post("/api/chat", json={"message": "ok"})
            assert arrivati[2]["ritocchi"] == ""
            # la memoria dell'editor mostra le regole, e lo stile si puo' azzerare
            lezioni.impara("titoli piccoli")
            r = c.get("/api/memoria?scope=corrections").json()
            assert "titoli piccoli" in r["testo"] and r["file"].endswith("LEZIONI.md")
            c.put("/api/memoria?scope=corrections", json={"testo": "- altra regola\n"})
            assert "altra regola" in lezioni.contesto()
            assert c.delete("/api/gusto").json()["video"] == 0
    finally:
        api_mod.S.store = prima
        api_mod.S.osservatore.azzera()


@pytest.mark.slow
def test_l_export_dall_editor_insegna_lo_stile(tmp_path, assets):
    import time

    prima, api_mod.S.store = api_mod.S.store, None
    try:
        with TestClient(api_mod.app) as c:
            c.post("/api/project/create", json={"path": str(tmp_path / "v.json"), "preset": "720p"})
            s = api_mod.S.store
            m = s.import_media([assets["red"]])[0]
            for i in range(3):
                s.add_clip(m.id, start=i, in_=i, duration=1)

            def esporta(**k):
                r = c.post("/api/render", json={"output": str(tmp_path / "o.mp4"), **k})
                assert r.status_code == 200, r.text
                job = r.json().get("job") or r.json().get("id") or r.json().get("job_id")
                for _ in range(300):
                    if api_mod.S.jobs[job]["state"] not in ("running", "queued"):
                        break
                    time.sleep(0.1)
                assert api_mod.S.jobs[job]["state"] == "done", api_mod.S.jobs[job]

            esporta(quality="draft")
            assert gusto.profilo()["video"] == 0
            esporta(quality="medium")
            assert "shot length 1 s" in gusto.contesto()
    finally:
        api_mod.S.store = prima
