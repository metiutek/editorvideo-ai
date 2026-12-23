"""Interfaccia da riga di comando.

Serve per le cose che si fanno meglio da terminale: creare un progetto, lanciare
un render, generare i proxy, controllare che il sistema sia a posto. Il montaggio
vero si fa dalla UI o dall'agente via MCP.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

from . import effects as fx
from . import ffmpeg, hw, probe, proxy, render
from .store import EditError, Store


def _bar(state: dict) -> None:
    pct = state["percent"]
    filled = int(pct / 2.5)
    if state.get("phase") == "html":
        sys.stdout.write(f"\r[{'#' * filled}{'.' * (40 - filled)}] {pct:5.1f}%  "
                         f"grafica html {state['frames']}/{state['total_frames']}  ")
        sys.stdout.flush()
        return
    speed = state["seconds"] / state["elapsed"] if state["elapsed"] > 0 else 0
    sys.stdout.write(
        f"\r[{'#' * filled}{'.' * (40 - filled)}] {pct:5.1f}%  "
        f"{state['seconds']:.1f}/{state['duration']:.1f}s  {speed:.1f}x  "
    )
    sys.stdout.flush()


def cmd_new(a) -> int:
    s = Store.create(name=a.name or Path(a.path).stem, preset=a.preset, path=a.path,
                     size=a.size, fps=a.fps)
    print(f"creato {s.path}  {s.project.settings.width}x{s.project.settings.height} "
          f"@{s.project.settings.fps}fps")
    return 0


def cmd_info(a) -> int:
    s = Store.open(a.project)
    if a.json:
        print(json.dumps(s.summary(a.detail), indent=2, ensure_ascii=False))
        return 0
    p = s.project
    print(f"{p.name}  {p.settings.width}x{p.settings.height}@{p.settings.fps}  "
          f"durata {p.duration():.2f}s")
    print(f"media ({len(p.media)}):")
    for m in p.media:
        print(f"  {m.id}  {m.kind:5}  {m.duration:7.2f}s  {m.name}")
    for t in p.tracks:
        flags = "".join(c for c, on in (("H", t.hidden), ("M", t.muted)) if on)
        print(f"traccia {t.id} [{t.kind}] {flags}")
        for c in sorted(t.clips, key=lambda x: x.start):
            extra = []
            if abs(c.speed - 1) > 1e-6:
                extra.append(f"{c.speed}x")
            if c.effects:
                extra.append("+".join(e.type for e in c.effects))
            print(f"  {c.id}  {c.start:7.2f} -> {c.end:7.2f}  {c.type:5} {c.name[:28]:28} "
                  f"{' '.join(extra)}")
    return 0


def cmd_import(a) -> int:
    s = Store.open(a.project)
    for m in s.import_media(a.files):
        print(f"{m.id}  {m.kind:5}  {m.duration:7.2f}s  {m.width}x{m.height}  {m.name}")
    return 0


def cmd_add(a) -> int:
    s = Store.open(a.project)
    c = s.add_clip(a.media, a.track, a.start, a.in_point, a.duration)
    print(f"{c.id}  {c.start:.2f} -> {c.end:.2f}")
    return 0


def cmd_format(a) -> int:
    s = Store.open(a.project)
    st = s.set_format(a.format, size=a.size, fill=a.fill)
    print(f"{st.width}x{st.height}")
    return 0


def cmd_export_timeline(a) -> int:
    from . import interscambio
    r = interscambio.esporta(Store.open(a.project).project, a.output, a.track)
    print(f"{r['formato']}: {r['clip']} clip -> {r['file']}")
    for w in r["avvisi"]:
        print(f"  avviso: {w}")
    return 0


def cmd_import_timeline(a) -> int:
    from . import interscambio
    r = interscambio.importa(Store.open(a.project), a.file, a.media_folder)
    print(f"{r['formato']}: {r['clip']} clip, {r['transizioni']} transizioni, da {r['da']}s")
    for w in r["avvisi"]:
        print(f"  avviso: {w}")
    return 0


def cmd_render(a) -> int:
    s = Store.open(a.project)
    opts = render.RenderOptions(
        output=a.output, quality="draft" if a.preview else a.quality, codec=a.codec,
        start=a.start, end=a.end, bitrate=a.bitrate,
        width=960 if a.preview else a.width, use_proxy=a.preview or a.proxy,
        prefer_hw=not a.no_hw,
    )
    t0 = time.time()
    res = render.render(s.project, opts, on_progress=None if a.quiet else _bar)
    if not a.quiet:
        print()
    for w in res.warnings:
        print(f"avviso: {w}")
    print(f"{res.output}  {res.size / 1e6:.1f} MB  {res.duration:.2f}s di video  "
          f"in {time.time() - t0:.1f}s  ({res.encoder})")
    return 0


def cmd_frame(a) -> int:
    s = Store.open(a.project)
    print(render.render_frame(s.project, a.time, a.output, a.width, not a.no_proxy))
    return 0


def cmd_proxy(a) -> int:
    s = Store.open(a.project)
    done = proxy.ensure(s.project, a.height, a.force)
    s.save()
    print(f"{len(done)} proxy pronti a {a.height}p in {proxy.cache_dir('proxy')}")
    return 0


def cmd_effects(a) -> int:
    for e in fx.describe(a.kind):
        ps = ", ".join(
            f"{p['name']}={p['default']}" + ("*" if p["animatable"] else "")
            for p in e["params"]
        )
        print(f"{e['name']:14} [{e['kind']:5}] {e['label']}")
        if ps:
            print(f"               {ps}")
        if e["desc"]:
            print(f"               {e['desc']}")
    print("\n* = parametro animabile con keyframe")
    return 0


def cmd_probe(a) -> int:
    m = probe.probe(a.file)
    print(json.dumps({k: v for k, v in vars(m).items() if k != "id"}, indent=2, ensure_ascii=False))
    return 0


def cmd_normalize(a) -> int:
    s = Store.open(a.project)
    print("misuro il mix...")
    measured = render.measure_loudness(s.project)
    s.set_loudnorm(True, a.lufs, measured=measured)
    print(f"misurato {float(measured['input_i']):.1f} LUFS, "
          f"picco {float(measured['input_tp']):.1f} dBTP -> target {a.lufs} LUFS")
    return 0


def cmd_install_ffmpeg(a) -> int:
    from . import ffbin

    if not a.force and all(ffbin.installed().values()):
        print(f"ffmpeg gia' scaricato in {ffbin.bin_dir()} (--force per riscaricarlo)")
        return 0
    print("scarico ffmpeg (build statica, finisce nella cache di vedit)...")
    esito = ffbin.install(progress=lambda f: _pct(f), force=a.force)
    ffmpeg.forget()
    print(f"\nfatto: {esito['cartella']}")
    print(f"ffmpeg: {ffmpeg.version()}")
    return 0


def _pct(frazione: float) -> None:
    sys.stdout.write(f"\r  {frazione * 100:5.1f}%")
    sys.stdout.flush()


def cmd_doctor(a) -> int:
    print(f"ffmpeg: {ffmpeg.version()}")
    print(f"  binario: {ffmpeg.binary('ffmpeg')}")
    info = hw.detect(force=a.force)
    for codec, enc in info.encoders.items():
        tag = "GPU" if info.is_hw(enc) else "CPU"
        print(f"  {codec:5} -> {enc:14} [{tag}]")
    if info.hwaccel:
        print(f"decodifica: {info.hwaccel} (provata insieme all'encoder qui sopra)")
    elif info.working:
        print("decodifica: software — nessun metodo hardware regge insieme all'encoder; "
              "la codifica resta su GPU, che e' la meta' che fa risparmiare tempo")
    else:
        print("decodifica: software (nessun metodo hardware ha superato la prova)")
    print(f"cache: {proxy.cache_dir()}")
    mancanti = [f for f in ("vidstabdetect", "rubberband", "loudnorm", "zoompan")
                if f not in ffmpeg.filters()]
    print("filtri mancanti: " + (", ".join(mancanti) if mancanti else "nessuno"))
    return 0


def cmd_ui(a) -> int:
    print("avvio di vedit...", flush=True)   # a freddo gli import durano: si deve vedere che va
    from .api import serve

    serve(host=a.host, port=a.port, project=a.project, open_browser=not a.no_browser)
    return 0


def cmd_skill(a) -> int:
    """Skill di montaggio in ~/.vedit/skills: elenco, aggiunta, nuova, rimozione."""
    from . import estensioni

    if a.azione == "list":
        voci = estensioni.skill_vedit()
        for s in voci:
            print(f"{s['name']}: {s['description']}")
        if not voci:
            print("nessuna skill: vedit skill add <cartella|file .md/.zip|link>")
        print(f"cartella: {estensioni.cartella_vedit()}")
    elif a.azione == "add":
        for s in estensioni.installa_skill(a.sorgente)["installate"]:
            print(f"{'aggiornata' if s['aggiornata'] else 'aggiunta'}: {s['name']}")
    elif a.azione == "new":
        istruzioni = Path(a.file).read_text(encoding="utf-8") if a.file else sys.stdin.read()
        s = estensioni.crea_skill(a.nome, a.description, istruzioni)
        print(f"{'aggiornata' if s['aggiornata'] else 'creata'}: {s['dir']}")
    elif a.azione == "rm":
        estensioni.elimina_skill(a.nome)
        print(f"eliminata: {a.nome}")
    return 0


def cmd_style_learn(a) -> int:
    """Uno stile di montaggio imparato da un video (file o link)."""
    from . import apprendi

    res = apprendi.impara(a.sorgente, a.name, salva=not a.dry_run, limite=a.max_seconds,
                          descrivi=True)
    print(res["guida"])
    for k in ("foglio", "foglio_movimento"):
        if res["misure"].get(k):
            print(f"\nfotogrammi: {res['misure'][k]}")
    if res["misure"].get("avviso"):
        print(f"\n{res['misure']['avviso']}")
    if "stile" in res:
        print(f"\nstile salvato: {res['stile']['id']} ({res['stile']['nome']})")
    return 0


def cmd_gen_setup(a) -> int:
    """Servizio per generare immagini e video: chiave e modelli (~/.vedit/gen.json)."""
    from . import generativo

    if a.servizio:
        try:
            generativo.imposta(a.servizio, a.key, a.image_model, a.video_model, a.address)
        except generativo.GenError as exc:
            print(f"errore: {exc}", file=sys.stderr)
            return 1
    st = generativo.stato()
    for m in st["motori"]:
        pronto = ", ".join(f"{t}: {'pronto' if ok else 'manca la chiave'}"
                           for t, ok in m["pronto"].items())
        print(f"{m['id']}{' (predefinito)' if m['id'] == st['motore'] else ''}: {m['nome']} - {pronto}")
        print("   modelli: " + ", ".join(f"{t}={x}" for t, x in m["modelli"].items()))
    return 0


def cmd_update(a) -> int:
    """Ultima versione dalla repo, interfaccia compresa."""
    from . import aggiorna

    if aggiorna.aggiorna():
        print("aggiornato: se l'editor e' aperto, chiudilo e rilancia vedit ui")
    else:
        print("gia' aggiornato")
    return 0


def cmd_mcp(a) -> int:
    from .mcp_server import main as mcp_main

    mcp_main()
    return 0


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="vedit", description="Editor video da riga di comando")
    sub = p.add_subparsers(dest="cmd", required=True)

    n = sub.add_parser("new", help="crea un progetto")
    n.add_argument("path")
    n.add_argument("--preset", default="1080p",
                   help="1080p, 1080p60, 4k, 720p, vertical, vertical60, square, "
                        "or a format: 16:9, 9:16, 1:1, 4:5, 4:3, 3:4, 21:9, 2:3, WxH")
    n.add_argument("--size", type=int, help="short side for a format (default 1080)")
    n.add_argument("--fps", type=float)
    n.add_argument("--name")
    n.set_defaults(func=cmd_new)

    i = sub.add_parser("info", help="mostra la timeline")
    i.add_argument("project")
    i.add_argument("--json", action="store_true")
    i.add_argument("--detail", default="normal", choices=["normal", "full"])
    i.set_defaults(func=cmd_info)

    fo = sub.add_parser("format", help="cambia il formato del video (16:9, 9:16, 1:1, 4:5...)")
    fo.add_argument("project")
    fo.add_argument("format", help="16:9, 9:16, 1:1, 4:5, 4:3, 3:4, 21:9, 2:3 or WxH")
    fo.add_argument("--size", type=int, help="short side (default: the current one)")
    fo.add_argument("--fill", action="store_true",
                    help="crop clips to fill the new frame instead of leaving bars")
    fo.set_defaults(func=cmd_format)

    im = sub.add_parser("import", help="importa file nel progetto")
    im.add_argument("project")
    im.add_argument("files", nargs="+")
    im.set_defaults(func=cmd_import)

    ad = sub.add_parser("add", help="aggiunge una clip in timeline")
    ad.add_argument("project")
    ad.add_argument("media", help="id del media (vedi 'vedit info')")
    ad.add_argument("--track")
    ad.add_argument("--start", type=float)
    ad.add_argument("--in-point", type=float, default=0.0, dest="in_point")
    ad.add_argument("--duration", type=float)
    ad.set_defaults(func=cmd_add)

    r = sub.add_parser("render", help="renderizza il progetto")
    r.add_argument("project")
    r.add_argument("output")
    r.add_argument("--quality", default="high", choices=["draft", "medium", "high", "max"])
    r.add_argument("--codec", default="h264", choices=["h264", "hevc", "av1", "vp9", "prores", "dnxhr"])
    r.add_argument("--bitrate")
    r.add_argument("--width", type=int)
    r.add_argument("--start", type=float)
    r.add_argument("--end", type=float)
    r.add_argument("--preview", action="store_true", help="960px con proxy, per controllare")
    r.add_argument("--proxy", action="store_true", help="usa i proxy anche a qualita' piena")
    r.add_argument("--no-hw", action="store_true", help="forza la codifica su CPU")
    r.add_argument("--quiet", action="store_true")
    r.set_defaults(func=cmd_render)

    f = sub.add_parser("frame", help="estrae un fotogramma della timeline")
    f.add_argument("project")
    f.add_argument("time", type=float)
    f.add_argument("output")
    f.add_argument("--width", type=int, default=1280)
    f.add_argument("--no-proxy", action="store_true")
    f.set_defaults(func=cmd_frame)

    px = sub.add_parser("proxy", help="genera i proxy a bassa risoluzione")
    px.add_argument("project")
    px.add_argument("--height", type=int, default=540)
    px.add_argument("--force", action="store_true")
    px.set_defaults(func=cmd_proxy)

    e = sub.add_parser("effects", help="elenco effetti disponibili")
    e.add_argument("kind", nargs="?", choices=["video", "audio"])
    e.set_defaults(func=cmd_effects)

    et = sub.add_parser("export-timeline",
                        help="timeline per Premiere, Resolve, Avid, Final Cut (.edl .fcpxml .otio)")
    et.add_argument("project")
    et.add_argument("output", help="l'estensione sceglie il formato")
    et.add_argument("--track", help="per l'EDL: quale traccia (predefinita la prima video)")
    et.set_defaults(func=cmd_export_timeline)

    it = sub.add_parser("import-timeline", help="accoda una timeline .edl .fcpxml .otio al progetto")
    it.add_argument("project")
    it.add_argument("file")
    it.add_argument("--media-folder", help="per l'EDL: dove cercare i file per nome")
    it.set_defaults(func=cmd_import_timeline)

    pr = sub.add_parser("probe", help="metadati di un file")
    pr.add_argument("file")
    pr.set_defaults(func=cmd_probe)

    nm = sub.add_parser("normalize", help="normalizza l'audio del progetto (EBU R128)")
    nm.add_argument("project")
    nm.add_argument("--lufs", type=float, default=-14.0)
    nm.set_defaults(func=cmd_normalize)

    d = sub.add_parser("doctor", help="verifica ffmpeg e accelerazione hardware")
    d.add_argument("--force", action="store_true", help="rifa' il test degli encoder")
    d.set_defaults(func=cmd_doctor)

    u = sub.add_parser("ui", help="avvia l'interfaccia web")
    u.add_argument("--host", default="127.0.0.1",
                   help="fuori dal loopback (es. 0.0.0.0) l'interfaccia vuole il token "
                        "dell'indirizzo stampato all'avvio")
    u.add_argument("--port", type=int, default=8760)
    u.add_argument("--project", help="progetto da aprire all'avvio")
    u.add_argument("--no-browser", action="store_true")
    u.set_defaults(func=cmd_ui)

    fi = sub.add_parser("install-ffmpeg",
                        help="scarica ffmpeg/ffprobe nella cache di vedit (niente amministratore)")
    fi.add_argument("--force", action="store_true", help="riscarica anche se ci sono gia'")
    fi.set_defaults(func=cmd_install_ffmpeg)

    st = sub.add_parser("style", help="stili di montaggio")
    sts = st.add_subparsers(dest="azione", required=True)
    stl = sts.add_parser("learn", help="impara lo stile di un video gia' montato (file o link)")
    stl.add_argument("sorgente")
    stl.add_argument("--name", help="nome dello stile")
    stl.add_argument("--dry-run", action="store_true", help="misura soltanto, non salva")
    stl.add_argument("--max-seconds", type=float, default=600,
                     help="secondi analizzati dall'inizio (default 600)")
    stl.set_defaults(func=cmd_style_learn)

    sk = sub.add_parser("skill", help="skill di montaggio per l'assistente e gli agenti MCP")
    sks = sk.add_subparsers(dest="azione", required=True)
    sks.add_parser("list", help="le skill aggiunte a vedit")
    ska = sks.add_parser("add", help="aggiunge da cartella, file .md/.zip o link (GitHub, zip, .md)")
    ska.add_argument("sorgente")
    skn = sks.add_parser("new", help="scrive una skill: istruzioni da --file o da stdin")
    skn.add_argument("nome")
    skn.add_argument("-d", "--description", required=True, help="quando usarla")
    skn.add_argument("-f", "--file", help="istruzioni in Markdown")
    skr = sks.add_parser("rm", help="toglie una skill aggiunta a vedit")
    skr.add_argument("nome")
    sk.set_defaults(func=cmd_skill)

    g = sub.add_parser("gen-setup", help="servizio per generare immagini e video (senza argomenti: lo stato)")
    g.add_argument("servizio", nargs="?", help="openai | fal")
    g.add_argument("--key", help="chiave del servizio (resta in ~/.vedit/gen.json)")
    g.add_argument("--image-model")
    g.add_argument("--video-model")
    g.add_argument("--address", help="indirizzo del servizio (es. un server locale compatibile)")
    g.set_defaults(func=cmd_gen_setup)

    up = sub.add_parser("update", aliases=["upgrade"], help="aggiorna vedit all'ultima versione (copia dalla repo)")
    up.set_defaults(func=cmd_update)

    m = sub.add_parser("mcp", help="avvia il server MCP su stdio")
    m.set_defaults(func=cmd_mcp)

    return p


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    try:
        return args.func(args)
    except (EditError, ffmpeg.FFmpegError, FileNotFoundError, ValueError, KeyError) as exc:
        print(f"errore: {exc}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        print("\ninterrotto", file=sys.stderr)
        return 130


if __name__ == "__main__":
    sys.exit(main())
