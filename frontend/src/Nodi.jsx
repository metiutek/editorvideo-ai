import React, { useEffect, useMemo, useRef, useState } from 'react'
import { api } from './api.js'
import Icon from './Icons.jsx'
import { Catalogo } from './Inspector.jsx'
import { NODO, dopoDi, filoVicino, grafo, mossa, nodoSotto } from './nodi.js'

const ICONE = { media: 'video', text: 'testo', color: 'riquadro', html: 'codice' }
const LARGA = 192      // miniature: piccole, le fa ffmpeg una alla volta

/**
 * Cosa esce da ogni nodo, un'immagine alla volta e solo da fermi: la vecchia
 * resta finche' la nuova non e' pronta. Il server tiene in cache per contenuto,
 * quindi dopo un ritocco si rifanno soltanto i nodi a valle.
 */
function useMiniature(viste, t, revision, playing) {
  const [img, setImg] = useState({})
  const chiave = viste.join('|')
  useEffect(() => {
    if (playing) return undefined
    let vivo = true
    const id = setTimeout(async () => {
      for (const v of new Set(chiave.split('|').filter(Boolean))) {
        const url = api.frameUrl(t, revision, LARGA, { nodo: v })
        const ok = await new Promise((si) => {
          const i = document.createElement('img')
          i.onload = () => si(true)
          i.onerror = () => si(false)
          i.src = url
        })
        if (!vivo) return
        if (ok) setImg((s) => ({ ...s, [v]: url }))
      }
    }, 400)
    return () => { vivo = false; clearTimeout(id) }
  }, [chiave, t, revision, playing])
  return img
}

const curva = ([[x0, y0], [x1, y1]], sale) => {
  const d = Math.max(16, Math.abs(sale ? y1 - y0 : x1 - x0) / 2)
  return sale ? `M${x0} ${y0} C${x0} ${y0 - d} ${x1} ${y1 + d} ${x1} ${y1}` : `M${x0} ${y0} C${x0 + d} ${y0} ${x1 - d} ${y1} ${x1} ${y1}`
}

/**
 * La composizione a nodi: da sinistra a destra come l'immagine si forma. Un clic
 * sceglie il nodo e l'inspector mostra solo i suoi comandi; un effetto si
 * trascina su un filo per cambiargli posto; "+" su un filo ne aggiunge uno li'.
 */
export default function Nodi({ project, effects, playhead, playing, revision, nodo, setNodo, vista, setVista, run, setError,
  onEffetto, onPreset, onTransizione, onProva, comandi, flash }) {
  const riq = useRef(null)
  const [cam, setCam] = useState(null)              // {x, y, z}; null = da inquadrare
  const [cerca, setCerca] = useState(null)          // {x, y, punto}
  const [presa, setPresa] = useState(null)          // nodo che si trascina: {id, dx, dy}
  const [mira, setMira] = useState(null)            // filo o nodo su cui si sta per lasciare
  const g = useMemo(() => grafo(project, playhead, effects), [project, playhead, effects])
  const img = useMiniature(g.nodi.map((n) => n.vista), playhead, revision, playing)
  const scelto = g.nodi.find((n) => nodo && n.tipo === nodo.tipo && n.clip === nodo.clip && (n.tipo !== 'effetto' || n.indice === nodo.indice)) || null

  const inquadra = () => {
    const r = riq.current?.getBoundingClientRect()
    if (!r?.width || !g.largo) return
    const z = Math.max(0.35, Math.min(1.15, (r.width - 48) / g.largo, (r.height - 48) / g.alto))
    setCam({ z, x: Math.max(24, (r.width - g.largo * z) / 2), y: Math.max(24, (r.height - g.alto * z) / 2) })
  }
  // si reinquadra da solo finche' non ci si mette mano; con altre clip sotto la testina si riparte
  const quali = g.nodi.filter((n) => n.tipo === 'sorgente').map((n) => n.id).join()
  const inMano = useRef(null)
  useEffect(() => { if (inMano.current !== quali) { inMano.current = null; inquadra() } }, [quali, g.largo, g.alto])  // eslint-disable-line react-hooks/exhaustive-deps
  const c = cam || { x: 24, y: 24, z: 1 }
  const mondo = (e) => {
    const r = riq.current.getBoundingClientRect()
    return { x: (e.clientX - r.left - c.x) / c.z, y: (e.clientY - r.top - c.y) / c.z }
  }

  const apriCerca = (punto, x, y) => {
    const r = riq.current.getBoundingClientRect()
    setCerca({ punto, x: Math.max(8, Math.min(r.width - 268, c.x + x * c.z)), y: Math.max(8, Math.min(r.height - 200, c.y + y * c.z)) })
  }
  const aggiungi = (e, punto) => { setCerca(null); onEffetto(e, punto) }
  const togli = (n) => {
    if (n.tipo === 'effetto') {
      setVista(null)
      run('remove_effect', { clip_id: n.clip, index: n.indice }).then(() => setNodo({ tipo: n.livello ? 'regolazione' : n.clip ? 'sorgente' : 'uscita', clip: n.clip }))
        .catch((e) => setError(e.message))
      return true
    }
    if (n.tipo === 'posizione') {
      run('set_transform', { clip_id: n.clip, x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }).catch((e) => setError(e.message))
      return true
    }
    if (n.tipo === 'fusione' || n.tipo === 'uscita') { flash('Delete the source of this layer to remove it', 2000); return true }
    return false        // la sorgente e' la clip: la toglie il comando di sempre
  }
  // i tasti passano da App (scorciatoie.js): qui solo cio' che riguarda i nodi
  comandi.current = (id) => {
    if (id === 'nodo-aggiungi') { const n = scelto || g.nodi[0]; if (n) apriCerca(dopoDi(n), n.x + NODO.w, n.y); return !!n }
    if (id === 'nodo-vedi') { if (scelto) setVista(vista?.nodo === scelto.vista ? null : { nodo: scelto.vista, label: scelto.nome }); return true }
    if (id === 'niente' && (cerca || vista)) { setCerca(null); setVista(null); return true }
    if (!scelto) return false
    if (id === 'elimina' || id === 'elimina-ripple') return togli(scelto)
    if (id === 'accendi' && scelto.tipo === 'effetto') {
      run('update_effect', { clip_id: scelto.clip, index: scelto.indice, enabled: scelto.spento }).catch((e) => setError(e.message))
      return true
    }
    return false
  }
  useEffect(() => () => { comandi.current = null }, [comandi])

  const lascia = (n, f) => {
    const m = mossa(n, f?.punto)
    if (!m) return
    setVista(null)
    run(m.op, m.args).then(() => setNodo({ tipo: 'effetto', ...m.poi })).catch((e) => setError(e.message))
  }
  const giuNodo = (e, n) => {
    if (e.button || e.target.closest('button')) return
    e.preventDefault(); e.stopPropagation()
    document.activeElement?.blur?.()
    setNodo({ tipo: n.tipo, clip: n.clip, indice: n.indice })
    if (n.tipo !== 'effetto') return
    const sx = e.clientX, sy = e.clientY
    let filo = null, mosso = false
    const muovi = (ev) => {
      if (!mosso && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return
      mosso = true
      const p = mondo(ev)
      filo = filoVicino(g, p.x, p.y, 60)
      if (filo && !mossa(n, filo.punto)) filo = null
      setPresa({ id: n.id, dx: (ev.clientX - sx) / c.z, dy: (ev.clientY - sy) / c.z })
      setMira(filo?.id || null)
    }
    const via = () => {
      window.removeEventListener('pointermove', muovi); window.removeEventListener('pointerup', su); window.removeEventListener('keydown', esc, true)
      setPresa(null); setMira(null)
    }
    const su = () => { via(); if (mosso && filo) lascia(n, filo) }
    const esc = (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); via() } }
    window.addEventListener('pointermove', muovi); window.addEventListener('pointerup', su); window.addEventListener('keydown', esc, true)
  }
  const giuSfondo = (e) => {
    if (e.target.closest('.nodo, .nodi-cerca, button')) return
    setCerca(null)
    const x0 = e.clientX - c.x, y0 = e.clientY - c.y
    const muovi = (ev) => { inMano.current = quali; setCam({ ...c, x: ev.clientX - x0, y: ev.clientY - y0 }) }
    const su = () => { window.removeEventListener('pointermove', muovi); window.removeEventListener('pointerup', su) }
    window.addEventListener('pointermove', muovi); window.addEventListener('pointerup', su)
  }
  // la rotella: onWheel di React e' passivo e lascerebbe ingrandire la pagina
  const rotella = useRef(null)
  rotella.current = (e) => {
    if (e.target.closest?.('.nodi-cerca')) return
    e.preventDefault()
    inMano.current = quali
    if (!e.ctrlKey && !e.metaKey) { setCam({ ...c, x: c.x - (e.shiftKey ? e.deltaY : e.deltaX), y: c.y - (e.shiftKey ? 0 : e.deltaY) }); return }
    const r = riq.current.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top
    const z = Math.max(0.3, Math.min(2, c.z * Math.exp(-e.deltaY / 400)))
    setCam({ z, x: mx - (mx - c.x) * z / c.z, y: my - (my - c.y) * z / c.z })
  }
  useEffect(() => {
    const el = riq.current, f = (e) => rotella.current(e)
    el.addEventListener('wheel', f, { passive: false })
    return () => el.removeEventListener('wheel', f)
  }, [])

  /** Cosa c'e' sotto a una voce trascinata dal browser degli effetti. */
  const bersaglio = (e) => {
    const p = mondo(e), n = nodoSotto(g, p.x, p.y)
    return n ? { id: n.id, punto: dopoDi(n), n } : (() => { const f = filoVicino(g, p.x, p.y, 60); return f && { id: f.id, punto: f.punto } })()
  }
  const buono = (e) => ['text/effect', 'text/preset', 'text/transition'].some((x) => e.dataTransfer.types.includes(x))
  const cade = (e) => {
    if (!buono(e)) return
    e.preventDefault(); e.stopPropagation(); setMira(null)
    const b = bersaglio(e)
    if (!b) { flash('Drop it on a node or on a wire', 1800); return }
    const [fx, look, tra] = ['text/effect', 'text/preset', 'text/transition'].map((x) => e.dataTransfer.getData(x))
    if (fx) onEffetto(fx, b.punto)
    else if (look) onPreset(look, b.punto.clip)
    else if (tra && b.punto.clip) onTransizione(tra, Number(e.dataTransfer.getData('text/duration')) || 1, b.punto.clip)
  }

  return (
    <div className="nodi" ref={riq} onPointerDown={giuSfondo} onDrop={cade} onDragLeave={() => setMira(null)}
      onDragOver={(e) => { if (buono(e)) { e.preventDefault(); e.stopPropagation(); setMira(bersaglio(e)?.id || null) } }}>
      {!g.nodi.length && <div className="vuoto">Nothing under the playhead. Move it over a clip to see its nodes.</div>}
      <div className="nodi-piano" style={{ transform: `translate(${c.x}px, ${c.y}px) scale(${c.z})` }}>
        <svg className="nodi-fili" width={g.largo + 4} height={g.alto + 4}>
          {g.fili.map((f) => <path key={f.id} d={curva(f.punti, f.sale)} className={`${mira === f.id ? 'mira' : ''} ${f.sale ? 'sale' : ''}`} />)}
        </svg>
        {g.fili.filter((f) => f.punto).map((f) => (
          <button key={f.id} className="nodi-piu" aria-label="Add an effect here"
            title={f.punto.clip === null ? 'Add an effect here: it works on the whole video' : 'Add an effect here'}
            style={{ left: (f.punti[0][0] + f.punti[1][0]) / 2, top: (f.punti[0][1] + f.punti[1][1]) / 2 }}
            onClick={() => apriCerca(f.punto, f.punti[1][0], f.punti[1][1])}>
            <Icon name="piu" size={11} /></button>
        ))}
        {g.nodi.map((n) => (
          <div key={n.id} data-nodo={n.id} className={`nodo ${n.tipo} ${scelto?.id === n.id ? 'on' : ''} ${n.spento || n.neutro ? 'spento' : ''} ${mira === n.id ? 'mira' : ''} ${presa?.id === n.id ? 'preso' : ''}`}
            style={{ left: n.x, top: n.y, width: NODO.w, height: NODO.h, ...(presa?.id === n.id ? { transform: `translate(${presa.dx}px, ${presa.dy}px)` } : {}) }}
            title={n.tipo === 'effetto' ? 'Drag it onto a wire to change its place' : undefined}
            onPointerDown={(e) => giuNodo(e, n)}>
            {n.maschera && <span className="nodo-maschera"><Icon name="riquadro" size={10} />Mask</span>}
            <div className="nodo-img">{img[n.vista] && <img src={img[n.vista]} alt="" draggable={false} />}
              <button className={`icon sm nodo-vedi ${vista?.nodo === n.vista ? 'on' : ''}`} aria-pressed={vista?.nodo === n.vista}
                title={vista?.nodo === n.vista ? 'Back to the final picture (V)' : 'Show this step on the monitor (V)'}
                onClick={() => setVista(vista?.nodo === n.vista ? null : { nodo: n.vista, label: n.nome })}><Icon name="occhio" size={12} /></button>
              {n.dose < 1 && <span className="nodo-dose">{Math.round(n.dose * 100)}%</span>}
            </div>
            <div className="nodo-nome"><Icon name={n.effetto || ICONE[n.genere] || { posizione: 'adatta', fusione: 'libreria', regolazione: 'regolazione', uscita: 'esporta' }[n.tipo]} fallback="fx" size={12} />
              <span>{n.nome}{n.tipo === 'fusione' && n.modo !== 'normal' ? ` · ${n.modo}` : ''}</span></div>
          </div>
        ))}
      </div>
      {g.nodi.length > 0 && <button className="icon nodi-adatta" title="Fit every node" onClick={() => { inMano.current = null; inquadra() }}><Icon name="adatta" size={14} /></button>}
      {cerca && (
        <div className="nodi-cerca" style={{ left: cerca.x, top: cerca.y }}>
          <Catalogo effects={effects} ha={{ video: true, audio: false }} onProva={cerca.punto?.clip === (nodo?.clip ?? null) ? onProva : null}
            onAdd={(e) => aggiungi(e.name, cerca.punto)} onClose={() => setCerca(null)} />
        </div>
      )}
    </div>
  )
}
