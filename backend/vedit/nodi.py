"""Il montaggio visto come nodi: cosa esce da un punto della catena.

La pagina Effects disegna sorgenti, effetti, fusioni e uscita come nodi collegati. Non e'
un altro documento: sono le clip, gli effetti e le tracce del progetto. Qui si taglia una
*copia* del progetto al nodo che si vuole guardare, e la rende il compilatore di sempre.

    c:<clip>:<n>   la clip da sola con i suoi primi n effetti
    a:<clip>:<n>   la trasparenza di quel punto: bianco cio' che resta, nero cio' che sparisce
    t:<clip>       la clip da sola, posizione e scala comprese
    m:<clip>[:n]   tutto fino a quella clip (n: i primi effetti di un livello di regolazione)
    u:<n>          tutto, con i primi n effetti del master
"""

from __future__ import annotations

import copy

from .graph import GRAFICA, clip_origin
from .model import Clip, Effect, Project, Transform, Transition


def _trova(project: Project, clip_id: str):
    for track in project.tracks:
        for c in track.clips:
            if c.id == clip_id:
                return track, c
    raise ValueError(f"unknown clip: {clip_id}")


def _ordine(c: Clip):
    """Lo stesso di ``graph.build_video``: chi viene prima sta sotto."""
    return (c.type in GRAFICA, -clip_origin(c))


def fino_a(project: Project, nodo: str) -> Project:
    """Copia del progetto che finisce al nodo indicato."""
    p = copy.copy(project)
    p.master = copy.copy(project.master)
    pezzi = nodo.split(":")
    tipo = pezzi[0]
    try:
        quanti = int(pezzi[-1]) if tipo in ("c", "a", "u") or len(pezzi) > 2 else None
    except ValueError as exc:
        raise ValueError(f"unknown node: {nodo}") from exc
    if tipo == "u":
        p.master.effects = p.master.effects[:quanti]
        return p
    if tipo not in ("c", "a", "t", "m") or len(pezzi) < 2:
        raise ValueError(f"unknown node: {nodo}")
    p.master.effects = []
    track, clip = _trova(project, pezzi[1])
    if quanti is not None:
        clip = copy.copy(clip)
        clip.effects = clip.effects[:quanti]
        if tipo == "a":
            clip.effects = [*clip.effects, Effect(type="_alpha")]
    p.tracks = []
    if tipo == "m":
        for t in project.tracks:
            nuova = copy.copy(t)
            if t.id == track.id:
                vivi = sorted(t.clips, key=_ordine)
                i = next(k for k, c in enumerate(vivi) if c.id == clip.id)
                nuova.clips = [*vivi[:i], clip]
            p.tracks.append(nuova)
            if t.id == track.id:
                return p
    clip = copy.copy(clip)
    clip.blend = "normal"
    if tipo in ("c", "a"):
        clip.transform, clip.transition_out = Transform(), Transition()
        clip.fade_in = clip.fade_out = 0.0
    sola = copy.copy(track)
    sola.hidden, sola.solo, sola.clips = False, False, [clip]
    p.tracks = [sola]
    return p
