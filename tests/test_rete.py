"""Certificati di sistema scaduti: si riprova con quelli di certifi, senza spegnere il controllo."""

import ssl
import urllib.error

import pytest

from vedit import rete


def test_riprova_solo_per_i_certificati(monkeypatch):
    chiamate = []

    def finto(req, timeout=None, context=None):
        chiamate.append(context)
        if context is None:
            raise urllib.error.URLError(ssl.SSLCertVerificationError("certificate has expired"))
        return "ok"

    monkeypatch.setattr(rete.urllib.request, "urlopen", finto)
    assert rete.apri("https://example.com") == "ok"
    ctx = chiamate[1]
    assert ctx.verify_mode == ssl.CERT_REQUIRED and ctx.check_hostname

    def giu(req, timeout=None, context=None):
        chiamate.append(context)
        raise urllib.error.URLError(ConnectionRefusedError())

    chiamate.clear()
    monkeypatch.setattr(rete.urllib.request, "urlopen", giu)
    with pytest.raises(urllib.error.URLError):
        rete.apri("https://example.com")
    assert chiamate == [None]
