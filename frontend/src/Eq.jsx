import React, { useEffect, useMemo, useRef, useState } from 'react'
import Icon from './Icons.jsx'
import { Legenda, TelaSpettro, useOnde } from './Onde.jsx'
import { freqBanda } from './onde.js'
import { Num } from './Params.jsx'
import { provando } from './prova.js'
import { rispostaEq } from './util.js'

/**
 * Equalizzatore da guardare: dentro al grafico il suono che entra e che esce
 * all'istante della testina, sopra la curva e i punti da trascinare. I numeri ci sono, ma solo per chi li cerca.
 */

const COLORI = ['#ff8a5c', '#6fa8ff', '#5fd6b4', '#b792ff', '#ffc65c', '#ff6b7d', '#8fd3ff', '#c8e86b', '#f7a8e0', '#9aa6ff']
export const W = 320
export const H = 190
const DB = 18
const LOG_MIN = Math.log10(20)
const LOG_SPAN = 3                       // 20 Hz .. 20 kHz
const PUNTI = 120
const conGuadagno = (t) => t === 'peak' || t === 'lowshelf' || t === 'highshelf'
export const tondo = (v, n = 1) => Math.round(v * 10 ** n) / 10 ** n
export const stretto = (v, a, b) => Math.max(a, Math.min(b, v))

export const xDaFreq = (f) => ((Math.log10(f) - LOG_MIN) / LOG_SPAN) * W
export const freqDaX = (x) => 10 ** (LOG_MIN + (stretto(x, 0, W) / W) * LOG_SPAN)
const yDaDb = (g) => H / 2 - (g / DB) * (H / 2 - 10)
const dbDaY = (y) => ((H / 2 - y) / (H / 2 - 10)) * DB
export const hz = (f) => (f >= 1000 ? `${tondo(f / 1000, f >= 10000 ? 0 : 1)} kHz` : `${Math.round(f)} Hz`)
const corto = (f) => (f >= 1000 ? `${f / 1000}k` : `${f}`)

// la forma di ogni banda, disegnata: si sceglie quella che si vuole vedere
const FORME = [
  ['peak', 'Bell: boost or cut around the point', 'M1 9 H5 C8 9 8 3 11 3 S14 9 17 9 H21'],
  ['lowshelf', 'Low shelf: everything to the left', 'M1 4 H7 C11 4 11 10 15 10 H21'],
  ['highshelf', 'High shelf: everything to the right', 'M1 10 H7 C11 10 11 4 15 4 H21'],
  ['highpass', 'Low cut: removes rumble below the point', 'M3 13 C6 5 7 5 10 5 H21'],
  ['lowpass', 'High cut: removes hiss above the point', 'M1 5 H12 C15 5 16 5 19 13'],
  ['notch', 'Notch: removes one frequency, such as mains hum', 'M1 5 H8 L11 13 L14 5 H21'],
]

const b = (type, freq, gain = 0, q = 1) => ({ type, freq, gain, q, on: true })
const PRONTI = [
  ['Flat', null],
  ['Clear voice', [b('highpass', 85, 0, 0.7), b('peak', 280, -3, 1.1), b('peak', 3200, 3.5, 0.9), b('highshelf', 10000, 2.5, 0.7)]],
  ['Warm', [b('lowshelf', 180, 3, 0.7), b('peak', 2800, -1.5, 0.9), b('highshelf', 9000, -2, 0.7)]],
  ['Less rumble', [b('highpass', 120, 0, 0.9), b('lowshelf', 200, -2.5, 0.7)]],
  ['Music under voice', [b('peak', 1800, -5, 0.6), b('peak', 350, -2.5, 0.8)]],
  ['Phone', [b('highpass', 400, 0, 1), b('peak', 1500, 5, 1), b('lowpass', 3400, 0, 1)]],
]

export const linea = (f) => Array.from({ length: PUNTI + 1 }, (_, i) => {
  const x = (i / PUNTI) * W
  return `${x.toFixed(1)} ${stretto(yDaDb(f(freqDaX(x))), -20, H + 20).toFixed(1)}`
}).join(' L')

/** La correzione della curva su ogni banda dello spettro, in dB. */
export const correzioneDi = (bande, n, guadagno = 0) => Float32Array.from({ length: n }, (_, i) => rispostaEq(bande, freqBanda(i, n)) + guadagno)

/** Le righe delle frequenze e dei dB, comuni a tutti i grafici in frequenza. */
export const Griglia = ({ db = true }) => (<>
  {[50, 100, 200, 500, 1000, 2000, 5000, 10000].map((f) => (
    <g key={f}>
      <line x1={xDaFreq(f)} x2={xDaFreq(f)} y1={0} y2={H} className="eqgriglia" />
      <text x={xDaFreq(f) + 2} y={H - 3} className="eqetichetta">{corto(f)}</text>
    </g>
  ))}
  {db && [-12, -6, 0, 6, 12].map((g) => (
    <g key={g}>
      <line x1={0} x2={W} y1={yDaDb(g)} y2={yDaDb(g)} className={g === 0 ? 'eqzero' : 'eqgriglia'} />
      <text x={W - 3} y={yDaDb(g) - 2} textAnchor="end" className="eqetichetta">{g > 0 ? `+${g}` : g}</text>
    </g>
  ))}
</>)

export function segui(e, muovi, fine) {
  e.preventDefault()
  const su = () => { window.removeEventListener('pointermove', muovi); window.removeEventListener('pointerup', su); fine() }
  window.addEventListener('pointermove', muovi)
  window.addEventListener('pointerup', su)
}

/**
 * Equalizzatore parametrico.
 *
 * Trascinare un punto cambia frequenza e guadagno, le alette ai lati (o la
 * rotella) la larghezza; doppio clic sul vuoto aggiunge un punto, sul punto lo
 * toglie. `fisse`: i punti ci sono gia' e si muovono solo in su e in giu'.
 * `onda`: quale effetto ascoltare (vedi useOnde); `guadagno`: quello d'uscita.
 */
export function EqGraph({ bands, onChange, onda = null, guadagno = 0, fisse = false, pronti = true }) {
  const [bozza, setBozza] = useState(null)
  const [scelta, setScelta] = useState(null)
  const svg = useRef(null)
  const lista = bozza || bands || []
  // la prova non va al server: l'uscita di un equalizzatore si calcola qui, subito
  const suono = useOnde({ ...onda, prova: null })
  const ultima = useRef(null)
  const cambia = (i, patch) => onChange(lista.map((x, j) => (j === i ? { ...x, ...patch } : x)))

  const curva = useMemo(() => 'M' + linea((f) => rispostaEq(lista, f)), [lista])
  const provvisorio = !!bozza || !!onda?.prova || !suono.dati?.aggiornato
  const correzione = useMemo(() => (provvisorio && suono.dati?.spettro ? correzioneDi(lista, suono.dati.spettro.bande, guadagno) : null),
    [provvisorio, suono.dati?.spettro, lista, guadagno])

  const dentro = (e) => {
    const r = svg.current.getBoundingClientRect()
    return [((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H]
  }
  const muoviBanda = (i, e, come, partenza = lista) => {
    e.stopPropagation()
    setScelta(i)
    ultima.current = null
    segui(e, (ev) => {
      const nuova = partenza.map((x, j) => (j === i ? { ...x, ...come(dentro(ev), x) } : x))
      ultima.current = nuova
      setBozza(nuova)
      provando(() => onChange(nuova))
    }, () => {
      setBozza(null)
      if (ultima.current) onChange(ultima.current)
      else if (partenza !== lista) onChange(partenza)
    })
  }
  const punto = ([x, y], banda) => ({
    ...(fisse ? {} : { freq: Math.round(stretto(freqDaX(x), 20, 20000)) }),
    ...(conGuadagno(banda.type) ? { gain: tondo(stretto(dbDaY(y), -DB, DB)) } : {}),
  })
  const aggiungi = (e) => {
    if (fisse || lista.length >= 10 || e.target.closest('.eqpunto')) return
    const [x, y] = dentro(e)
    const nuova = b('peak', Math.round(freqDaX(x)), tondo(stretto(dbDaY(y), -DB, DB)), 1)
    setScelta(lista.length)
    onChange([...lista, nuova])
  }
  const togli = (i) => { setScelta(null); onChange(lista.filter((_, j) => j !== i)) }
  // passivo di norma: senza, la rotella scorrerebbe anche il pannello
  const rotella = useRef(null)
  rotella.current = (e) => {
    const i = +(e.target.closest('.eqpunto')?.dataset.i ?? scelta ?? -1)
    if (fisse || !lista[i]) return
    e.preventDefault()
    cambia(i, { q: tondo(stretto((lista[i].q || 1) * (e.deltaY < 0 ? 1.15 : 1 / 1.15), 0.1, 18), 2) })
  }
  useEffect(() => {
    const el = svg.current
    const f = (e) => rotella.current(e)
    el.addEventListener('wheel', f, { passive: false })
    return () => el.removeEventListener('wheel', f)
  }, [])

  const sel = lista[scelta]
  const ala = sel && !fisse && sel.on !== false ? 1 / Math.max(0.1, sel.q || 1) : 0   // mezza larghezza in ottave, circa
  const lato = (segno) => xDaFreq(stretto(sel.freq * 2 ** (segno * ala / 2), 20, 20000))

  return (
    <div className="eqpro">
      <div className="grafico-suono">
      {onda && <TelaSpettro dati={suono.dati} correzione={correzione} limiti={onda.limiti} />}
      <svg ref={svg} viewBox={`0 0 ${W} ${H}`} className="eqgrafico" onDoubleClick={aggiungi}
        onPointerDown={() => setScelta(null)}>
        <Griglia />
        {lista.map((x, i) => x.on !== false && (x.gain || !conGuadagno(x.type)) && (
          <path key={i} d={`M0 ${H / 2} L${linea((f) => rispostaEq([x], f))} L${W} ${H / 2} Z`}
            className={`eqforma ${scelta === i ? 'on' : ''}`} style={{ fill: COLORI[i % COLORI.length] }} />
        ))}
        <path d={curva} className="eqcurva" />
        {ala > 0 && conGuadagno(sel.type) && [-1, 1].map((s) => (
          <line key={s} x1={lato(s)} x2={lato(s)} y1={yDaDb(sel.gain || 0) - 8} y2={yDaDb(sel.gain || 0) + 8}
            className="eqala" style={{ stroke: COLORI[scelta % COLORI.length] }}
            onPointerDown={(e) => muoviBanda(scelta, e, ([x], banda) => ({
              q: tondo(stretto(1 / Math.max(0.05, 2 * Math.abs(Math.log2(freqDaX(x) / banda.freq))), 0.1, 18), 2) }))}>
            <title>Drag to widen or narrow</title></line>
        ))}
        {lista.map((x, i) => (
          <g key={i} data-i={i} className={`eqpunto ${scelta === i ? 'on' : ''} ${x.on === false ? 'spento' : ''}`}
            transform={`translate(${xDaFreq(x.freq)} ${yDaDb(conGuadagno(x.type) ? x.gain || 0 : 0)})`}
            role="slider" tabIndex={0} aria-label={`Band ${i + 1}`} aria-valuetext={`${hz(x.freq)}, ${x.gain || 0} dB`}
            aria-valuenow={x.gain || 0}
            onPointerDown={(e) => { e.currentTarget.focus(); muoviBanda(i, e, punto) }}
            onDoubleClick={(e) => { e.stopPropagation(); if (fisse) cambia(i, { gain: 0 }); else togli(i) }}
            onKeyDown={(e) => {
              const passo = { ArrowUp: { gain: 0.5 }, ArrowDown: { gain: -0.5 }, ArrowLeft: { freq: 1 / 1.03 }, ArrowRight: { freq: 1.03 } }[e.key]
              if (e.key === 'Delete' && !fisse) { e.stopPropagation(); togli(i) }
              if (!passo) return
              e.preventDefault(); e.stopPropagation()
              if (passo.gain && conGuadagno(x.type)) cambia(i, { gain: tondo(stretto((x.gain || 0) + passo.gain, -DB, DB)) })
              if (passo.freq && !fisse) cambia(i, { freq: Math.round(stretto(x.freq * passo.freq, 20, 20000)) })
            }}>
            <circle r={8} style={{ fill: COLORI[i % COLORI.length] }} />
            <text y={3} textAnchor="middle">{i + 1}</text>
          </g>
        ))}
        {sel && (
          <text x={8} y={15} className="eqlettura">
            {hz(sel.freq)}{conGuadagno(sel.type) ? `  ${sel.gain > 0 ? '+' : ''}${sel.gain || 0} dB` : ''}</text>
        )}
      </svg>
      {onda && <Legenda {...suono} />}
      </div>
      {!fisse && (sel ? (
        <div className="eqscelta">
          <button className={`icon sm ${sel.on !== false ? 'on' : ''}`} aria-pressed={sel.on !== false} title="Turn this band on or off"
            onClick={() => cambia(scelta, { on: sel.on === false })}><Icon name="occhio" size={13} /></button>
          {FORME.map(([tipo, aiuto, d]) => (
            <button key={tipo} className={`icon eqforma-scelta ${sel.type === tipo ? 'on' : ''}`} title={aiuto} aria-label={aiuto}
              aria-pressed={sel.type === tipo} onClick={() => cambia(scelta, { type: tipo, gain: conGuadagno(tipo) ? sel.gain || 0 : 0 })}>
              <svg viewBox="0 0 22 16" width="22" height="16"><path d={d} /></svg></button>
          ))}
          <span className="spacer" />
          <button className="icon sm danger" title="Remove this band (Del)" onClick={() => togli(scelta)}><Icon name="chiudi" size={12} /></button>
        </div>
      ) : (
        <div className="hint">Drag the points. Double-click to add one, double-click a point to remove it.</div>
      ))}
      {pronti && !fisse && (
        <div className="eqpronti">{PRONTI.map(([nome, x]) => (
          <button key={nome} className="chip" onClick={() => { setScelta(null); onChange(x || []) }}>{nome}</button>
        ))}</div>
      )}
      {sel && !fisse && (
        <details className="eqnumeri"><summary>Exact values</summary>
          <div className="eqvalori">
            <label>Hz<Num value={sel.freq} min={20} max={20000} step={1} onChange={(v) => cambia(scelta, { freq: v })} /></label>
            <label>dB<Num value={sel.gain ?? 0} min={-24} max={24} step={0.5} disabled={!conGuadagno(sel.type)} onChange={(v) => cambia(scelta, { gain: v })} /></label>
            <label>Width (Q)<Num value={sel.q ?? 1} min={0.1} max={18} step={0.1} onChange={(v) => cambia(scelta, { q: v })} /></label>
          </div>
        </details>
      )}
    </div>
  )
}
