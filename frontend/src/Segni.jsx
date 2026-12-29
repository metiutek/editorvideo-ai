import React, { useEffect, useRef, useState } from 'react'
import Icon from './Icons.jsx'
import { eSegno, segnoDa, tempoRif } from './segni.js'

const VICINO = 0.06      // secondi: un segno si vede sul suo fotogramma, non su quelli dopo

/**
 * I segni sul fotogramma: un clic mette un punto, trascinando un riquadro, e
 * accanto si scrive cosa sistemare. Si continua a segnare, anche spostando la
 * testina, finche' non si manda tutto insieme (la barra sta in Preview).
 *
 * Il numero e' quello del riferimento nella chat: "in 2" vale in tutti e due i posti.
 */
export function Segni({ refs, setRefs, attivo, setAttivo, project, playhead, canvas, k, punto, colpito }) {
  const [aperto, setAperto] = useState(null)     // indice del segno di cui si scrive la nota
  const [tira, setTira] = useState(null)         // {a, b}: riquadro che si sta disegnando
  const gesto = useRef(null)
  const visti = refs.map((r, i) => ({ r, i })).filter(({ r }) => eSegno(r) && Math.abs(tempoRif(r, project) - playhead) < VICINO)
  const vivo = useRef({})
  vivo.current = { punto, colpito, playhead, canvas, k, refs, aperto, tira }

  const togli = (i) => { setAperto(null); setRefs((xs) => xs.filter((_, j) => j !== i)) }
  const chiudi = () => setAperto(null)

  useEffect(() => { if (!attivo) { setAperto(null); setTira(null); gesto.current = null } }, [attivo])
  useEffect(() => {
    if (!attivo) return
    const muovi = (e) => { if (gesto.current) setTira({ a: gesto.current, b: vivo.current.punto(e) }) }
    const su = (e) => {
      const a = gesto.current
      if (!a) return
      gesto.current = null
      setTira(null)
      const v = vivo.current
      const b = v.punto(e)
      const centro = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
      const r = segnoDa(a, b, v.colpito(centro)?.clip, v.playhead, v.canvas, 8 / v.k)
      setRefs((xs) => [...xs, r])
      setAperto(v.refs.length)
    }
    const via = () => { gesto.current = null; setTira(null) }
    const esc = (e) => {
      if (e.key !== 'Escape' || e.target.closest?.('.segno-nota')) return
      e.preventDefault(); e.stopPropagation()
      if (gesto.current) via(); else setAttivo(false)
    }
    window.addEventListener('pointermove', muovi)
    window.addEventListener('pointerup', su)
    window.addEventListener('pointercancel', via)
    window.addEventListener('keydown', esc, true)
    return () => {
      window.removeEventListener('pointermove', muovi)
      window.removeEventListener('pointerup', su)
      window.removeEventListener('pointercancel', via)
      window.removeEventListener('keydown', esc, true)
    }
  }, [attivo, setAttivo, setRefs])

  const pc = (v) => `${v * 100}%`
  const scritto = visti.find((v) => v.i === aperto)
  return (
    <>
      {attivo && (
        <div className="segni-piano" onPointerDown={(e) => {
          e.stopPropagation()
          if (e.button) return
          e.preventDefault()
          document.activeElement?.blur?.()
          setAperto(null)
          gesto.current = punto(e)
        }} />
      )}
      {tira && (() => {
        const q = segnoDa(tira.a, tira.b, null, 0, canvas, 8 / k)
        return q.kind === 'area' && <div className="segno area" style={{ left: pc(q.x), top: pc(q.y), width: pc(q.w), height: pc(q.h) }} />
      })()}
      {visti.map(({ r, i }) => (
        <div key={i} className={`segno ${r.kind} ${aperto === i ? 'on' : ''}`}
          style={{ left: pc(r.x), top: pc(r.y), ...(r.kind === 'area' ? { width: pc(r.w), height: pc(r.h) } : {}) }}>
          <button type="button" title={r.nota || 'Write what to fix here'} aria-label={`spot ${i + 1}`}
            onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}
            onClick={() => setAperto(aperto === i ? null : i)}>{i + 1}</button>
        </div>
      ))}
      {scritto && (
        <Nota key={aperto} segno={scritto.r} larga={canvas.w * k} alta={canvas.h * k}
          onScrivi={(nota) => setRefs((xs) => xs.map((x, j) => (j === aperto ? { ...x, nota } : x)))}
          onTogli={() => togli(aperto)} onChiudi={chiudi} />
      )}
    </>
  )
}

function Nota({ segno, larga, alta, onScrivi, onTogli, onChiudi }) {
  const eraVuota = useRef(!segno.nota)
  const x = (segno.x + (segno.w || 0) / 2) * larga
  const giu = (segno.y + (segno.h || 0)) * alta
  const sotto = giu + 84 < alta || segno.y * alta < 84
  return (
    <div className="segno-nota" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}
      style={{ left: larga > 240 ? Math.max(116, Math.min(larga - 116, x)) : larga / 2,
        ...(sotto ? { top: giu + 16 } : { bottom: alta - segno.y * alta + 16 }) }}>
      <textarea autoFocus rows={2} value={segno.nota || ''} aria-label="what to fix here" placeholder="What should change here?"
        onChange={(e) => onScrivi(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); onChiudi() }
          // appena messo e senza una parola: Esc vuol dire "non qui"
          if (e.key === 'Escape') { e.preventDefault(); if (eraVuota.current && !segno.nota) onTogli(); else onChiudi() }
        }} />
      <button type="button" className="icon sm" title="Remove this spot" onClick={onTogli}><Icon name="cestino" size={13} /></button>
      <button type="button" className="icon sm" title="Done (Enter)" onClick={onChiudi}><Icon name="spunta" size={13} /></button>
    </div>
  )
}

/** La barra mentre si segna: cosa fare, quanti segni, mandare. */
export function BarraSegni({ refs, onInvia, onFine }) {
  const n = refs.filter(eSegno).length
  const conNota = refs.some((r) => r.nota?.trim())
  return (
    <div className="barra-segni" role="toolbar" aria-label="spots for the assistant">
      <span>{n ? `${n} spot${n > 1 ? 's' : ''}. Move the playhead to mark other moments`
        : 'Click a point or drag a box, then write what to fix'}</span>
      {conNota && <button className="primary" onClick={onInvia}><Icon name="invia" size={13} />Send</button>}
      <button onClick={onFine} title="Esc">{n && !conNota ? 'Write in the chat' : 'Close'}</button>
    </div>
  )
}

/**
 * La domanda su cio' che si e' scelto, scritta li' accanto: parte con
 * l'elemento gia' indicato, senza dover spiegare quale.
 */
export function Chiedi({ aperto, setAperto, nome, stile, onManda }) {
  const [testo, setTesto] = useState('')
  const casella = useRef(null)
  useEffect(() => { if (aperto) casella.current?.focus() })
  const manda = () => {
    if (!testo.trim()) return
    onManda(testo.trim())
    setTesto('')
    setAperto(false)
  }
  return (
    <div className={`g-chiedi ${aperto ? 'aperto' : ''}`} style={stile}
      onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      {aperto ? (<>
        <textarea ref={casella} rows={1} value={testo} aria-label={`ask the assistant about ${nome}`}
          placeholder={`What should change in ${nome}?`} onChange={(e) => setTesto(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); manda() }
            if (e.key === 'Escape') { e.preventDefault(); setAperto(false) }
          }} />
        <button type="button" className="icon sm" title="Close (Esc)" onClick={() => setAperto(false)}><Icon name="chiudi" size={12} /></button>
        <button type="button" className="icon sm primary" title="Send (Enter)" disabled={!testo.trim()} onClick={manda}><Icon name="invia" size={13} /></button>
      </>) : (
        <button type="button" title="Ask the assistant about this (A)" onClick={() => setAperto(true)}>
          <Icon name="assistente" size={13} />Ask</button>
      )}
    </div>
  )
}
