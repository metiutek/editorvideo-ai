"""numpy caricato al primo conto, non all'import.

``effects`` e ``render`` passano da moduli che fanno conti (``colore``, ``plugins``), e
l'avvio dell'editor aspettava un centinaio di file per leggere solo dei nomi: su un disco
occupato sono secondi. Chi scrive ``from .pigro import np`` usa ``np`` come sempre.
"""
from __future__ import annotations


class _Numpy:
    def __getattr__(self, nome: str):
        import numpy

        v = getattr(numpy, nome)
        setattr(self, nome, v)   # dalla seconda volta non si passa piu' di qui
        return v


np = _Numpy()
