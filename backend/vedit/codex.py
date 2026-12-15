"""Codex CLI con login ChatGPT e il solo server MCP dell'editor."""

import json
import os
import shutil
import subprocess
import tempfile
import threading
from functools import lru_cache
from pathlib import Path


def eseguibile():
    exe = os.environ.get("VEDIT_CODEX") or shutil.which("codex")
    if exe and exe.lower().endswith((".cmd", ".bat", ".ps1")):
        # Avvia il binario npm direttamente: niente cmd.exe fra noi e il
        # processo da fermare, nessuna interpretazione di modello e percorsi.
        root = Path(exe).parent / "node_modules/@openai/codex"
        native = next(root.glob("node_modules/@openai/codex-win32-*/vendor/*/bin/codex.exe"), None)
        return str(native) if native else None
    return exe


@lru_cache(maxsize=2)
def _catalogo(path: Path, mtime_ns: int) -> tuple[str, ...]:
    # Il catalogo contiene anche istruzioni interne: esponi soltanto gli id visibili.
    dati = json.loads(path.read_text(encoding="utf-8-sig"))
    voci = dati.get("models") if isinstance(dati, dict) else None
    if not isinstance(voci, list):
        return ()
    return tuple(dict.fromkeys(
        m["slug"] for m in voci if isinstance(m, dict) and m.get("visibility") == "list"
        and isinstance(m.get("slug"), str) and m["slug"].strip()))


def modelli() -> list[str]:
    path = Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex") / "models_cache.json"
    try:
        return ["", *_catalogo(path, path.stat().st_mtime_ns)]
    except (OSError, ValueError):
        return [""]  # Al primo avvio restano il default e l'inserimento manuale.


def ambiente():
    return {k: v for k, v in os.environ.items()
            if k not in ("CODEX_API_KEY", "OPENAI_API_KEY", "OPENAI_BASE_URL")}


def esegui(contenuto, modello="", sforzo="", url=None, fermo=lambda: False, timeout=None):
    exe = eseguibile()
    if not exe:
        yield {"type": "error", "message": "Install Codex CLI and run codex login."}
        return
    args = [exe, "exec", "--ephemeral", "--skip-git-repo-check", "--json",
            "--ignore-user-config", "--sandbox", "read-only", "--disable", "shell_tool",
            "--disable", "apps", "-c", 'approval_policy="never"']
    if url:
        args += ["-c", "mcp_servers.vedit.url=" + json.dumps(url),
                 "-c", "mcp_servers.vedit.required=true",
                 "-c", 'mcp_servers.vedit.default_tools_approval_mode="approve"',
                 "-c", "mcp_servers.vedit.tool_timeout_sec=1800"]
    if modello:
        args += ["--model", modello]
    if sforzo:
        args += ["-c", "model_reasoning_effort=" + json.dumps(sforzo)]
    for c in contenuto:
        if c["type"] == "image":
            args += ["--image", str(Path(c["path"]).resolve())]
    prompt = "\n\n".join(c["text"] for c in contenuto if c["type"] == "text")
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    with tempfile.TemporaryDirectory() as cwd, tempfile.TemporaryFile() as err:
        # Controlla il metodo prima di avviare un turno potenzialmente a pagamento.
        login = subprocess.run([exe, "login", "status"], cwd=cwd, env=ambiente(),
                               capture_output=True, timeout=10, creationflags=flags)
        if login.returncode or b"chatgpt" not in (login.stdout + login.stderr).lower():
            yield {"type": "error", "message": "Run codex login and sign in with ChatGPT."}
            return
        with subprocess.Popen(args + ["-"], cwd=cwd, env=ambiente(), creationflags=flags,
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=err) as proc:
            fine = threading.Event()
            scaduto = threading.Event()

            def sorveglia():
                import time
                inizio = time.monotonic()
                while not fine.wait(0.15):
                    if timeout and time.monotonic() - inizio >= timeout:
                        scaduto.set()
                    if fermo() or scaduto.is_set():
                        proc.kill()
                        return

            threading.Thread(target=sorveglia, daemon=True).start()
            errore = ""
            completato = False
            try:
                yield {"type": "thinking"}
                try:
                    proc.stdin.write(prompt.encode("utf-8"))
                    proc.stdin.close()
                except BrokenPipeError:
                    pass
                for line in proc.stdout:
                    try:
                        ev = json.loads(line)
                    except ValueError:
                        continue
                    tipo = ev.get("type")
                    item = ev.get("item") or {}
                    if tipo == "turn.completed":
                        completato = True
                    elif tipo == "turn.failed":
                        errore = (ev.get("error") or {}).get("message") or "Codex failed"
                    elif tipo == "error":
                        errore = ev.get("message", "")
                    elif tipo == "item.completed" and item.get("type") == "agent_message":
                        yield {"type": "text", "text": item["text"] + "\n\n"}
                    elif item.get("type") == "mcp_tool_call":
                        nome = item.get("tool", "")
                        if tipo == "item.started":
                            yield {"type": "tool", "name": nome, "input": item.get("arguments") or {}}
                        elif tipo == "item.completed":
                            if item.get("error") or item.get("status") == "failed":
                                yield {"type": "tool_error", "name": nome,
                                       "message": str(item.get("error") or "Tool failed")[:300]}
                            else:
                                yield {"type": "tool_done", "name": nome}
                code = proc.wait()
            finally:
                fine.set()
                if proc.poll() is None:
                    proc.kill()
            if fermo():
                yield {"type": "stopped"}
            elif scaduto.is_set():
                yield {"type": "error", "message": "Codex timed out"}
            elif code or not completato:
                err.seek(0)
                detail = errore or err.read().decode("utf-8", "replace").strip()
                yield {"type": "error", "message": "Codex: " + (detail[-500:] or "No response")}
            else:
                yield {"type": "done"}
