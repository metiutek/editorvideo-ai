import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import Icon from './Icons.jsx'
import { Chiedi, Segni } from './Segni.jsx'
import { rifElemento } from './segni.js'
import { ancoraTesto, areeDi, attornoAlCentro, calamita, conChiave, dentro, forma, inQuadro, misure, pieno,
  rettArea, rettMedia, testoScalato, tiraArea, trasformaA, versoLocale } from './tela.js'

const tondo = (v) => Math.round(v * 100) / 100
const ANGOLI = ['tl', 'tr', 'bl', 'br']
const NOMI_AREA = { mask_blur: 'Blur', mask_pixelate: 'Mosaic', mask_box: 'Cover', mask_outline: 'Outline',
  mask_spotlight: 'Spotlight', grade: 'Colour', crop: 'Crop' }

/**
 * Gli elementi del video presi con le mani, sul monitor.
 *
 * Un clic sceglie cio' che sta sotto il puntatore, trascinare lo sposta, gli
 * angoli lo ingrandiscono, il pomello in alto lo gira, il doppio clic riscrive
 * un testo. Le aree degli effetti (sfocatura, contorno, luce, finestra colore)
 * si tirano allo stesso modo.
 *
 * Mentre si trascina il valore e' una bozza che il monitor mostra subito
 * (`onBozza`); al progetto va una modifica sola, al rilascio: un gesto, un Ctrl+Z.
 */
export default function Gizmo({
  project, scelta, setScelta, playhead, k, tela, htmlRett, run, setError, onBozza, onApri,
  refs = [], setRefs, indica = false, setIndica, chiede = false, setChiede, onChiedi, livello = null,
}) {
  const box = useRef(null)
  const gesto = useRef(null)
  const [vivo, setVivo] = useState(null)        // {guide, testo, area} durante il gesto
  const [sotto, setSotto] = useState(null)      // clip sotto il puntatore
  const [scrive, setScrive] = useState(null)    // {id, testo}: testo che si riscrive sul posto
  const scrittura = useRef(null)
  const [testi, setTesti] = useState({})
  const [premuto, setPremuto] = useState(null)  // dove si e' premuto sull'elemento scelto: {id, p, t}
  const canvas = misure(project)
  const media = Object.fromEntries((project?.media || []).map((m) => [m.id, m]))

  // quanto e' grande un testo lo sa solo il browser: si misura cio' che ha disegnato
  // (offset*, che ignora la trasformazione), dopo ogni giro
  useLayoutEffect(() => {
    const nuovi = {}
    for (const el of tela.current?.querySelectorAll('.livetext[data-livello]') || []) {
      const s = el.firstElementChild
      if (!s?.offsetWidth) continue
      nuovi[el.dataset.livello] = {
        x: (s.offsetLeft + s.offsetWidth / 2) / k - canvas.w / 2,
        y: (s.offsetTop + s.offsetHeight / 2) / k - canvas.h / 2,
        w: s.offsetWidth / k, h: s.offsetHeight / k,
      }
    }
    if (JSON.stringify(nuovi) !== JSON.stringify(testi)) setTesti(nuovi)
  })

  const rettDi = (c) => {
    if (c.type === 'text') {
      const corpo = c.text?.font_size || 64
      return testi[c.id] || { x: 0, y: 0, w: Math.max(40, (c.text?.text || '').length * corpo * 0.55), h: corpo * 1.3 }
    }
    // la grafica html misura quanto il quadro ma ne disegna un pezzo: lo dice la pagina
    if (c.type === 'html') return htmlRett[c.id] || { x: 0, y: 0, w: canvas.w, h: canvas.h }
    return c.type === 'media' ? rettMedia(c, media[c.media], canvas) : { x: 0, y: 0, w: canvas.w, h: canvas.h }
  }
  const elementi = inQuadro(project, playhead).map(({ clip, track }) => {
    const t = Math.max(0, playhead - clip.start)
    const tr = trasformaA(clip, t)
    const rett = rettDi(clip)
    return { clip, track, t, tr, rett, f: forma(rett, tr), vuoto: clip.type === 'html' && !htmlRett[clip.id] }
  })
  const el = elementi.find((e) => e.clip.id === scelta)
  // un livello di regolazione o il master non si vedono, ma le maschere dei loro effetti si tirano
  const senzaCorpo = !el && livello ? { clip: livello, track: {}, t: Math.max(0, playhead - (livello.start || 0)),
    tr: { x: 0, y: 0, scale: 1, rotation: 0 } } : null
  const conAree = el || senzaCorpo
  const aree = conAree ? areeDi(conAree.clip, conAree.t) : []

  const punto = (e) => {
    const r = box.current.getBoundingClientRect()
    return { x: ((e.clientX - r.left) / r.width - 0.5) * canvas.w, y: ((e.clientY - r.top) / r.height - 0.5) * canvas.h }
  }
  /** L'elemento sotto il punto; con Alt quello dietro a chi e' gia' scelto. */
  const colpito = (p, dietro) => {
    const l = elementi.filter((e) => !e.vuoto && dentro(p, e.f, 4 / k)).reverse()
    if (!dietro) return l[0]
    return l[(l.findIndex((e) => e.clip.id === scelta) + 1) % l.length]
  }

  /** Fine del gesto o Esc: la bozza cade quando il documento l'ha raggiunta. */
  const chiudi = (salva) => {
    const g = gesto.current
    gesto.current = null
    setVivo(null)
    if (!g) return
    const op = salva && g.mosso ? g.op : null
    if (!op) { onBozza(null); return }
    run(...op).catch((e) => setError(e.message)).finally(() => { if (!gesto.current) onBozza(null) })
  }
  const chiudiRef = useRef(chiudi)
  chiudiRef.current = chiudi

  const muovi = (e) => {
    const g = gesto.current
    if (!g) return
    if (!g.mosso && Math.hypot(e.clientX - g.sx, e.clientY - g.sy) < 3) return
    g.mosso = true
    const p = punto(e)
    const { clip, t, tr, rett, f } = g.el
    const id = clip.id

    if (g.area) {
      const a = versoLocale(g.p, tr), b = versoLocale(p, tr)
      const n = tiraArea(g.area, g.modo, b.x - a.x, b.y - a.y, canvas)
      const cambiati = {}
      for (const c of g.modo === 'move' ? ['x', 'y'] : ['x', 'y', 'w', 'h']) {
        cambiati[c] = conChiave(g.area.params[c], t, n[c])
      }
      g.op = ['update_effect', { clip_id: id, index: g.area.i, [g.area.maschera ? 'mask' : 'params']: cambiati }]
      setVivo({ area: { ...g.area, ...n }, testo: `${n.w} × ${n.h}` })
      return
    }

    let nuovo, guide = null, testo
    if (g.modo === 'move') {
      let dx = p.x - g.p.x, dy = p.y - g.p.y
      if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0 }
      // Ctrl lascia libero il movimento, senza calamita
      if (!e.ctrlKey && !e.metaKey) {
        const c = calamita({ ...f, cx: f.cx + dx, cy: f.cy + dy }, canvas, 7 / k)
        if (!e.shiftKey || dx) { dx += c.dx } else c.guide.x = null
        if (!e.shiftKey || dy) { dy += c.dy } else c.guide.y = null
        guide = c.guide
      }
      nuovo = { x: tr.x + dx, y: tr.y + dy }
      testo = `${Math.round(nuovo.x)}, ${Math.round(nuovo.y)}`
    } else if (g.modo === 'gira') {
      const ang = (q) => Math.atan2(q.y - f.cy, q.x - f.cx) * 180 / Math.PI
      let r = tr.rotation + ang(p) - ang(g.p)
      r = ((r + 180) % 360 + 360) % 360 - 180
      if (e.shiftKey) r = Math.round(r / 15) * 15
      else if (Math.abs(r - Math.round(r / 90) * 90) < 2) r = Math.round(r / 90) * 90
      nuovo = attornoAlCentro(rett, tr, { rotation: r })
      testo = `${Math.round(r)}°`
    } else {
      const c = clip.type === 'text' ? forma({ ...ancoraTesto(clip, canvas), w: 0, h: 0 }, tr) : f
      const d = (q) => Math.hypot(q.x - c.cx, q.y - c.cy)
      const rapporto = Math.max(0.02, d(p) / Math.max(1, d(g.p)))
      if (clip.type === 'text') {
        const stile = testoScalato(clip.text || {}, rapporto)
        g.op = ['set_text', { clip_id: id, ...stile }]
        onBozza({ id, text: stile })
        setVivo({ testo: `${stile.font_size} px` })
        return
      }
      nuovo = attornoAlCentro(rett, tr, { scale: Math.max(0.02, Math.min(20, tr.scale * rapporto)) })
      testo = `${Math.round(nuovo.scale * 100)}%`
    }
    const patch = {}
    for (const [c, v] of Object.entries(nuovo)) {
      if (Math.abs(v - tr[c]) > 1e-6) patch[c] = conChiave(clip.transform?.[c], t, tondo(v))
    }
    g.op = Object.keys(patch).length ? ['set_transform', { clip_id: id, ...patch }] : null
    onBozza({ id, transform: patch })
    setVivo({ guide, testo })
  }
  const muoviRef = useRef(muovi)
  muoviRef.current = muovi

  useEffect(() => {
    const su = () => chiudiRef.current(true)
    const via = () => chiudiRef.current(false)
    const mv = (e) => muoviRef.current(e)
    // in cattura: durante un gesto Esc annulla il gesto, non la selezione
    const esc = (e) => {
      if (e.key !== 'Escape' || !gesto.current) return
      e.preventDefault(); e.stopPropagation(); via()
    }
    window.addEventListener('pointermove', mv)
    window.addEventListener('pointerup', su)
    window.addEventListener('pointercancel', via)
    window.addEventListener('keydown', esc, true)
    return () => {
      window.removeEventListener('pointermove', mv)
      window.removeEventListener('pointerup', su)
      window.removeEventListener('pointercancel', via)
      window.removeEventListener('keydown', esc, true)
    }
  }, [])

  const giu = (e) => {
    if (e.button || e.target.closest('textarea, .g-chiedi, .segno-nota')) return
    e.preventDefault()
    document.activeElement?.blur?.()     // i tasti tornano alla timeline
    const p = punto(e)
    const parte = (elem, modo, area) => {
      if (elem.track.locked) return
      gesto.current = { modo, el: elem, area, p, sx: e.clientX, sy: e.clientY, mosso: false, op: null }
    }
    const { modo, area } = e.target.dataset
    // il corpo del riquadro non decide: sopra una ripresa scelta puo' esserci un titolo
    if (modo && conAree && !(modo === 'move' && area == null)) { parte(conAree, modo, area != null ? aree.find((a) => a.id === area) : undefined); return }
    const c = colpito(p, e.altKey)
    if (!c) { setScelta(null); return }
    setPremuto({ id: c.clip.id, p, t: playhead })
    if (c.clip.id !== scelta) setScelta(c.clip.id)
    // con la domanda aperta si sta indicando, non spostando
    else if (chiede) return
    // lo sfondo prima si sceglie e poi si muove: un clic a vuoto non lo sposta
    if (c.clip.id === scelta || !pieno(c.f, canvas)) parte(c, 'move')
  }

  const stile = (f) => ({
    left: `${50 + (f.cx / canvas.w) * 100}%`, top: `${50 + (f.cy / canvas.h) * 100}%`,
    width: f.w * k, height: f.h * k, transform: `translate(-50%, -50%) rotate(${f.rot}deg)`,
  })
  const altro = !gesto.current && sotto && sotto !== scelta ? elementi.find((e) => e.clip.id === sotto) : null
  const bloccato = el?.track.locked
  const segno = premuto && el && premuto.id === el.clip.id && Math.abs(premuto.t - playhead) < 1e-3 ? premuto.p : null
  const larga = canvas.w * k, alta = canvas.h * k
  /** Sotto l'elemento, o dentro il quadro se sotto non c'e' posto. */
  const postoDomanda = () => {
    const a = el.f.rot * Math.PI / 180
    const mezza = (Math.abs(el.f.w * Math.sin(a)) + Math.abs(el.f.h * Math.cos(a))) / 2
    const giu = (el.f.cy + mezza + canvas.h / 2) * k + 10
    const meta = Math.min(larga / 2, chiede ? 150 : 34)
    return { left: Math.max(meta, Math.min(larga - meta, (el.f.cx + canvas.w / 2) * k)), top: Math.max(4, Math.min(alta - 36, giu)) }
  }
  const riscrivi = (v) => { scrittura.current = v; setScrive(v) }
  const finisciTesto = (salva) => {
    const s = scrittura.current
    scrittura.current = null       // la conferma da tastiera e il fuoco perso arrivano insieme: vale la prima
    if (!s) return
    setScrive(null)
    // il confronto e' con il testo di partenza: il progetto qui mostra gia' la bozza
    if (!salva || s.testo === s.prima || !s.testo.trim()) { onBozza(null); return }
    run('set_text', { clip_id: s.id, text: s.testo }).catch((e) => setError(e.message)).finally(() => onBozza(null))
  }

  return (
    <div className="gizmo" ref={box} onPointerDown={giu}
      onPointerMove={(e) => { if (!gesto.current) setSotto(colpito(punto(e))?.clip.id ?? null) }}
      onPointerLeave={() => setSotto(null)}
      onDoubleClick={(e) => {
        const c = colpito(punto(e))
        if (!c || c.track.locked) return
        if (c.clip.type === 'text') riscrivi({ id: c.clip.id, testo: c.clip.text?.text || '', prima: c.clip.text?.text || '' })
        else onApri?.(c.clip.id)
      }}>
      {altro && <div className="g-sotto" style={stile(altro.f)}><span>{altro.clip.name || altro.clip.type}</span></div>}
      {vivo?.guide?.x != null && <i className="g-guida v" style={{ left: `${50 + (vivo.guide.x / canvas.w) * 100}%` }} />}
      {vivo?.guide?.y != null && <i className="g-guida o" style={{ top: `${50 + (vivo.guide.y / canvas.h) * 100}%` }} />}

      {el && (
        <div className={`g-box ${bloccato ? 'bloccato' : ''} ${el.f.h * k < 110 ? 'basso' : ''}`} style={stile(el.f)} data-modo="move"
          title={bloccato ? 'The track is locked' : undefined}>
          {bloccato ? <span className="g-misura"><Icon name="lucchetto" size={11} /></span> : <>
            <b className="g-asta" /><b className="g-gira" data-modo="gira" title="Rotate (Shift: steps of 15°)" />
            {ANGOLI.map((c) => <b key={c} className={`g-angolo ${c}`} data-modo={c} title="Resize" />)}
          </>}
          {vivo?.testo && !vivo.area && <span className="g-misura" style={{ transform: `rotate(${-el.f.rot}deg)` }}>{vivo.testo}</span>}
        </div>
      )}

      {conAree && !bloccato && aree.map((a) => {
        const ora = vivo?.area?.id === a.id ? vivo.area : a
        return (
          <div key={a.id} className={`g-area ${a.tonda ? 'tonda' : ''}`} style={stile(forma(rettArea(ora, canvas), conAree.tr))}
            data-modo="move" data-area={a.id} title="Drag the area, or its corners">
            <span className="g-nome">{a.maschera ? 'Mask' : NOMI_AREA[a.type] || a.type}{vivo?.area?.id === a.id ? ` · ${vivo.testo}` : ''}</span>
            {ANGOLI.map((c) => <b key={c} className={`g-angolo ${c}`} data-modo={c} data-area={a.id} title="Resize the area" />)}
          </div>
        )
      })}

      {scrive && el?.clip.id === scrive.id && (
        <textarea className="g-testo" autoFocus aria-label="text on the picture" value={scrive.testo}
          style={{ left: `${50 + (el.f.cx / canvas.w) * 100}%`, top: `${50 + (el.f.cy / canvas.h) * 100}%`,
            width: Math.max(160, el.f.w * k + 24), height: Math.max(44, el.f.h * k + 16),
            fontSize: Math.max(12, Math.min(72, (el.clip.text?.font_size || 64) * el.tr.scale * k)),
            textAlign: el.clip.text?.align || 'center' }}
          onFocus={(e) => e.target.select()}
          onChange={(e) => { riscrivi({ ...scrive, testo: e.target.value }); onBozza({ id: scrive.id, text: { text: e.target.value } }) }}
          onBlur={() => finisciTesto(true)}
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.key === 'Escape') finisciTesto(false)
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) finisciTesto(true)
          }} />
      )}

      {el && !indica && !scrive && !vivo && onChiedi && (<>
        {chiede && segno && pieno(el.f, canvas) && (
          <i className="g-qui" style={{ left: `${50 + (segno.x / canvas.w) * 100}%`, top: `${50 + (segno.y / canvas.h) * 100}%` }} />
        )}
        <Chiedi key={el.clip.id} aperto={chiede} setAperto={setChiede} nome={el.clip.name || el.clip.type} stile={postoDomanda()}
          onManda={(testo) => onChiedi(testo, rifElemento(el, segno, playhead, canvas))} />
      </>)}
      {setRefs && <Segni refs={refs} setRefs={setRefs} attivo={indica} setAttivo={setIndica} project={project}
        playhead={playhead} canvas={canvas} k={k} punto={punto} colpito={colpito} />}
    </div>
  )
}
