"""Aprire un indirizzo anche quando i certificati di sistema sono vecchi.

Su alcuni Windows l'archivio che legge Python ha una radice scaduta: curl e il
browser passano, urllib no ("certificate has expired"), e restavano fuori il
modello YOLO, ffmpeg, le voci e i modelli della chat. Il secondo tentativo usa le
radici di certifi: il certificato si controlla lo stesso, solo con un elenco
aggiornato. Ripetere e' sicuro anche per un POST, perche' la verifica fallisce
prima che parta un solo byte della richiesta.

``web.py`` ha il suo (stessa idea, piu' il controllo dei redirect).
"""

from __future__ import annotations

import ssl
import urllib.error
import urllib.request

_ctx: ssl.SSLContext | None = None


def contesto() -> ssl.SSLContext:
    global _ctx
    if _ctx is None:
        import certifi

        _ctx = ssl.create_default_context(cafile=certifi.where())
    return _ctx


def apri(req, timeout: float = 60):
    """Come ``urllib.request.urlopen``."""
    try:
        return urllib.request.urlopen(req, timeout=timeout)  # noqa: S310
    except urllib.error.URLError as exc:
        if not isinstance(getattr(exc, "reason", None), ssl.SSLCertVerificationError):
            raise
        return urllib.request.urlopen(req, timeout=timeout, context=contesto())  # noqa: S310
