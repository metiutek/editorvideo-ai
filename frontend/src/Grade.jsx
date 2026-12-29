import React, { useMemo, useRef, useState } from 'react'
import Icon from './Icons.jsx'
import { Anim, Check, Row, etichetta } from './Params.jsx'
import SceltaColore from './SceltaColore.jsx'
import { provando } from './prova.js'
import { tintaDi } from './colori.js'
import { curvaMorbida, daRuota, aRuota } from './util.js'

/**
 * Pannello della correzione colore (effetto "grade", colore.py): le quattro ruote,
 * le curve, la selezione di un colore e la finestra. Mentre si trascina il valore e'
 * locale; al server va una modifica sola, al rilascio, cioe' un Ctrl+Z per gesto.
 */

const RUOTE = [['lift', 'Shadows'], ['gamma', 'Midtones'], ['gain', 'Highlights'], ['offset', 'All']]
const CAMERE = [['rec709', 'Normal video (Rec.709)'], ['slog3', 'Sony S-Log3'], ['vlog', 'Panasonic V-Log'],
  ['logc3', 'ARRI LogC3'], ['clog3', 'Canon Log 3'], ['flog2', 'Fujifilm F-Log2'], ['nlog', 'Nikon N-Log'],
  ['applelog', 'Apple Log (iPhone)']]
const TARATURE = [
  ['exposure', 'Exposure', -5, 5, 0.05, 0], ['temperature', 'Temperature', -1, 1, 0.01, 0],
  ['tint', 'Tint', -1, 1, 0.01, 0], ['contrast', 'Contrast', -1, 1, 0.01, 0],
  ['pivot', 'Pivot', 0.05, 0.95, 0.005, 0.435], ['saturation', 'Saturation', 0, 3, 0.01, 1]]
const CURVE = [['master', 'All', '#e8e6f5'], ['red', 'R', '#ff6b6b'], ['green', 'G', '#5fd68a'], ['blue', 'B', '#6fa8ff'],
  ['hue_hue', 'Hue', '#ff8a5c'], ['hue_sat', 'Hue sat', '#ff8a5c'], ['hue_lum', 'Hue lum', '#ff8a5c']]
const COLORI = [['skin', '#d99a7c', { hue: 20, width: 40, sat_min: 0.15, sat_max: 0.75 }], ['sky', '#5b9bd8', { hue: 210, width: 70 }],
  ['foliage', '#6fa544', { hue: 100, width: 90 }]]
const QUAL = [['hue', 'Hue', 0, 360, 1, 0], ['width', 'Width', 5, 360, 1, 60], ['sat_min', 'Min saturation', 0, 1, 0.01, 0.1],
  ['sat_max', 'Max saturation', 0, 1, 0.01, 1], ['lum_min', 'Min brightness', 0, 1, 0.01, 0],
  ['lum_max', 'Max brightness', 0, 1, 0.01, 1], ['soft', 'Softness', 0.01, 0.5, 0.01, 0.1]]
const pieno = (o) => o && Object.keys(o).length > 0
const tondo = (v, n = 3) => Math.round(v * 10 ** n) / 10 ** n

/** Segue il puntatore fino al rilascio: ``muovi`` a ogni passo, ``fine`` una volta. */
function trascina(e, muovi, fine) {
  e.preventDefault()
  muovi(e)
  const su = () => {
    window.removeEventListener('pointermove', muovi)
    window.removeEventListener('pointerup', su)
    window.removeEventListener('pointercancel', su)
    fine()
  }
  window.addEventListener('pointermove', muovi)
  window.addEventListener('pointerup', su)
  window.addEventListener('pointercancel', su)
}

/** Cursore che conferma al rilascio; doppio clic = valore di partenza. */
function Cursore({ nome, valore, min, max, passo, base, onChange }) {
  const [bozza, setBozza] = useState(null)
  const v = bozza ?? valore
  const manda = () => { if (bozza != null) { if (bozza !== valore) onChange(bozza); setBozza(null) } }
  return (
    <label className={`gcursore ${Math.abs(v - base) > 1e-9 ? 'mosso' : ''}`} title="Double-click to reset">
      <span>{nome[0].toUpperCase() + nome.slice(1)}</span>
      <input type="range" aria-label={nome} min={min} max={max} step={passo} value={v}
        onChange={(e) => { const n = +e.target.value; setBozza(n); provando(() => onChange(n)) }} onPointerUp={manda} onKeyUp={manda} onBlur={manda}
        onDoubleClick={() => { setBozza(null); onChange(base) }} />
      <output>{tondo(v, 2)}</output>
    </label>
  )
}

function Ruota({ nome, cosa, valore, onChange }) {
  const [bozza, setBozza] = useState(null)
  const v = bozza || valore || {}
  const { x, y } = aRuota(v)
  const ultimo = useRef(null)
  const manda = () => { if (ultimo.current) onChange(ultimo.current); ultimo.current = null; setBozza(null) }
  const metti = (n) => { ultimo.current = n; setBozza(n); provando(() => onChange(n)) }
  const sul = (e) => {
    const r = e.currentTarget.getBoundingClientRect()
    trascina(e, (ev) => metti({ ...daRuota((ev.clientX - r.left) / r.width * 2 - 1, (ev.clientY - r.top) / r.height * 2 - 1),
      y: v.y || 0 }), manda)
  }
  const livello = v.y || 0
  return (
    <div className="gruota">
      <b title={cosa}>{nome[0].toUpperCase() + nome.slice(1)}</b>
      <div className="gdisco" role="slider" aria-label={`${nome} colour`} aria-valuenow={tondo(Math.hypot(x, y), 2)}
        tabIndex={0} title={`${cosa}: drag towards a colour, double-click to reset`}
        onPointerDown={sul} onDoubleClick={() => onChange({ y: livello })}
        onKeyDown={(e) => {
          const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
          if (!d) return
          e.preventDefault(); e.stopPropagation()
          onChange({ ...daRuota(x + d[0] * 0.04, y + d[1] * 0.04), y: livello })
        }}>
        <i style={{ left: `${50 + x * 50}%`, top: `${50 + y * 50}%` }} />
      </div>
      <input type="range" aria-label={`${nome} level`} min={-0.5} max={0.5} step={0.005} value={livello}
        title={`Level ${tondo(livello)} — double-click to reset`}
        onChange={(e) => metti({ ...v, y: +e.target.value })} onPointerUp={manda} onKeyUp={manda} onBlur={manda}
        onDoubleClick={() => { ultimo.current = null; setBozza(null); onChange({ ...valore, y: 0 }) }} />
      <output>{tondo(livello, 2)}</output>
    </div>
  )
}

const L = 280
const A = 180

function Curve({ valore, onChange }) {
  const [quale, setQuale] = useState('master')
  const [bozza, setBozza] = useState(null)
  const svg = useRef(null)
  const tinta = quale.startsWith('hue')
  const ampio = quale === 'hue_hue' ? 180 : 1
  const partenza = tinta ? [] : [[0, 0], [1, 1]]
  const punti = bozza || (valore?.[quale]?.length ? valore[quale] : partenza)
  const X = (a) => (tinta ? a / 360 : a) * L
  const Y = (b) => (tinta ? (1 - b / ampio) / 2 : 1 - b) * A
  const linea = useMemo(() => {
    if (tinta && !punti.length) return `M0 ${A / 2} L${L} ${A / 2}`
    const p = tinta ? [-360, 0, 360].flatMap((g) => punti.map(([a, b]) => [a + g, b])) : punti
    return 'M' + Array.from({ length: 101 }, (_, i) => {
      const a = (i / 100) * (tinta ? 360 : 1)
      return `${X(a).toFixed(1)} ${Math.max(0, Math.min(A, Y(curvaMorbida(p, a)))).toFixed(1)}`
    }).join(' L')
  }, [punti, quale])

  const salva = (p) => onChange({ ...valore, [quale]: p })
  const muovi = (e, i, lista) => {
    const r = svg.current.getBoundingClientRect()
    let ultima = lista
    trascina(e, (ev) => {
      let a = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width))
      const q = Math.max(0, Math.min(1, (ev.clientY - r.top) / r.height))
      // un punto non scavalca i vicini: la curva resta una funzione
      const passo = 0.01
      const k = tinta ? 360 : 1
      if (i > 0) a = Math.max(a, lista[i - 1][0] / k + passo)
      if (i < lista.length - 1) a = Math.min(a, lista[i + 1][0] / k - passo)
      const nuovo = [tondo(a * k, tinta ? 1 : 4), tondo(tinta ? (1 - 2 * q) * ampio : 1 - q, tinta && ampio > 1 ? 1 : 4)]
      ultima = lista.map((p, j) => (j === i ? nuovo : p))
      setBozza(ultima)
      provando(() => salva(ultima))
    }, () => { setBozza(null); salva(ultima) })
  }
  const nuovo = (e) => {
    if (e.target.closest('.eqpunto') || punti.length >= 32) return
    const r = svg.current.getBoundingClientRect()
    const a = ((e.clientX - r.left) / r.width) * (tinta ? 360 : 1)
    if (punti.some(([p]) => Math.abs(p - a) < (tinta ? 4 : 0.012))) return
    const lista = [...punti, [a, 0]].sort((p, q) => p[0] - q[0])
    muovi(e, lista.findIndex((p) => p[0] === a), lista)
  }
  const colore = CURVE.find((c) => c[0] === quale)[2]
  return (
    <>
      <div className="gschede">
        {CURVE.map(([id, n]) => (
          <button key={id} className={`chip ${quale === id ? 'on' : ''} ${valore?.[id]?.length ? 'mosso' : ''}`}
            onClick={() => { setBozza(null); setQuale(id) }}>{n}</button>
        ))}
        <button className="icon sm" title="Reset this curve" disabled={!valore?.[quale]?.length}
          onClick={() => salva([])}><Icon name="annulla" size={12} /></button>
      </div>
      <svg ref={svg} viewBox={`0 0 ${L} ${A}`} className={`eqgrafico gcurva ${tinta ? 'tinta' : ''}`} onPointerDown={nuovo}>
        {[1, 2, 3].map((i) => (
          <g key={i} className="eqgriglia">
            <line x1={L * i / 4} x2={L * i / 4} y1={0} y2={A} /><line x1={0} x2={L} y1={A * i / 4} y2={A * i / 4} />
          </g>
        ))}
        {!tinta && <line x1={0} y1={A} x2={L} y2={0} className="eqzero" />}
        <path d={linea} className="eqcurva" style={{ stroke: colore }} />
        {punti.map(([a, b], i) => (
          <circle key={i} cx={X(a)} cy={Y(b)} r={5.5} fill={colore} className="eqpunto"
            onPointerDown={(e) => { e.stopPropagation(); muovi(e, i, punti) }}
            onDoubleClick={() => { if (tinta || punti.length > 2) salva(punti.filter((_, j) => j !== i)) }} />
        ))}
      </svg>
      <div className="hint">{tinta ? 'Left to right: the colours; up and down: how they change. ' : ''}
        click to add a point, drag it, double-click to remove it</div>
    </>
  )
}

export default function Grade({ spec, params = {}, onChange, clipTime }) {
  const q = params.qualifier
  const finestra = params.window || 'none'
  const campo = (n) => spec.params.find((p) => p.name === n)
  return (
    <div className="grade">
      <Row label="Footage">
        <select value={params.input || 'rec709'} title="A camera log is turned into normal colour before the grade"
          onChange={(e) => onChange({ input: e.target.value })}>
          {CAMERE.map(([v, n]) => <option key={v} value={v}>{n}</option>)}
        </select>
      </Row>
      <div className="gruote">
        {RUOTE.map(([n, cosa]) => (
          <Ruota key={n} nome={n} cosa={cosa} valore={params[n]} onChange={(v) => onChange({ [n]: v })} />
        ))}
      </div>
      {TARATURE.map(([n, nome, min, max, passo, base]) => (
        <Cursore key={n} nome={nome} valore={params[n] ?? base} base={base} min={min} max={max} passo={passo}
          onChange={(v) => onChange({ [n]: v })} />
      ))}
      <details open={pieno(params.curves) || undefined}>
        <summary>Curves</summary>
        <Curve valore={params.curves} onChange={(v) => onChange({ curves: v })} />
      </details>
      <details open={pieno(q) || undefined}>
        <summary>Only one colour</summary>
        <div className="gschede">
          <button className={`chip ${pieno(q) ? '' : 'on'}`} onClick={() => onChange({ qualifier: {} })}>Off</button>
          <span className="tinte">{COLORI.map(([n, c, v]) => (
            <button key={n} type="button" title={etichetta(n)} aria-label={etichetta(n)} aria-pressed={q?.hue === v.hue}
              className={q?.hue === v.hue ? 'on' : ''} style={{ background: c }} onClick={() => onChange({ qualifier: v })} />
          ))}</span>
          {/* il colore preso dalla palette, o dal video col contagocce, diventa la tinta da correggere */}
          <SceltaColore piccolo nome="Colour to grade" value={pieno(q) ? `hsl(${q.hue} 70% 55%)` : ''} onChange={(c) => {
            const t = tintaDi(c)
            onChange({ qualifier: t.s < 0.08 ? { hue: 0, width: 360, sat_min: 0, sat_max: 0.15 } : { hue: t.h, width: 50 } })
          }} />
        </div>
        {pieno(q) && (<>
          <div className="garco" style={{ '--h': q.hue, '--w': q.width }} />
          {QUAL.map(([n, nome, min, max, passo, base]) => (
            <Cursore key={n} nome={nome} valore={q[n] ?? base} base={base} min={min} max={max} passo={passo}
              onChange={(v) => onChange({ qualifier: { ...q, [n]: v } })} />
          ))}
          <Row label="Invert"><Check value={q.invert} onChange={(v) => onChange({ qualifier: { ...q, invert: v } })} /></Row>
        </>)}
      </details>
      <details open={finestra !== 'none' || undefined}>
        <summary>Only an area</summary>
        <div className="gschede">
          {[['none', 'Whole picture'], ['ellipse', 'Ellipse'], ['rectangle', 'Rectangle']].map(([v, n]) => (
            <button key={v} className={`chip ${finestra === v ? 'on' : ''}`} onClick={() => onChange({ window: v })}>{n}</button>
          ))}
        </div>
        {finestra !== 'none' && (<>
          {['x', 'y', 'w', 'h'].map((n) => {
            const p = campo(n)
            return <Anim key={n} label={{ x: 'left', y: 'top', w: 'width', h: 'height' }[n]} value={params[n] ?? p.default}
              onChange={(v) => onChange({ [n]: v })} clipTime={clipTime} min={p.min} max={p.max} step={1}
              animatable={p.animatable} def={p.default} />
          })}
          <Cursore nome="softness" valore={params.feather ?? 0.4} base={0.4} min={0} max={1} passo={0.01}
            onChange={(v) => onChange({ feather: v })} />
          <Row label="Outside"><Check value={params.window_invert} title="Grade everything but the area"
            onChange={(v) => onChange({ window_invert: v })} /></Row>
          <div className="hint">To make it follow someone, ask the assistant: "track the grade on her face"</div>
        </>)}
      </details>
      <Cursore nome="strength" valore={params.mix ?? 1} base={1} min={0} max={1} passo={0.01}
        onChange={(v) => onChange({ mix: v })} />
    </div>
  )
}
