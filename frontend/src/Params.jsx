import React, { useEffect, useRef, useState } from 'react'
import Icon from './Icons.jsx'
import { EASINGS, isKf, sampleKf } from './util.js'
import Grade from './Grade.jsx'
import SceltaColore from './SceltaColore.jsx'
import { provando } from './prova.js'
import { PluginFile, PluginParams } from './AudioPro.jsx'
import { EqGraph } from './Eq.jsx'
import Dinamica from './Dinamica.jsx'
import GraficoEffetto from './GraficoEffetto.jsx'
import { CHIAVI, ComandiChiave } from './Chiave.jsx'

/** "mask_width" -> "Mask width": i nomi dei parametri vengono dal backend. */
export const etichetta = (s) => (typeof s === 'string'
  ? s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ') : s)

const chiuse = () => { try { return JSON.parse(localStorage.getItem('vedit.sezioni')) || [] } catch { return [] } }

/**
 * Sezione richiudibile delle proprieta'. Come la si lascia resta anche cambiando
 * clip. ``raro`` parte chiusa: cio' che serve una volta ogni tanto non sta davanti.
 */
export function Sezione({ titolo, azioni, children, className = '', raro = false }) {
  const chiave = raro ? `${titolo}+` : titolo       // nell'elenco stanno quelle diverse da come partono
  const [aperta, setAperta] = useState(() => chiuse().includes(chiave) === raro)
  const commuta = () => {
    const x = !aperta
    setAperta(x)
    try {
      localStorage.setItem('vedit.sezioni', JSON.stringify(x !== raro ? chiuse().filter((t) => t !== chiave) : [...chiuse(), chiave]))
    } catch { /* solo questa sessione */ }
  }
  return (
    <section className={`group ${className} ${aperta ? '' : 'chiusa'}`}>
      <h4>
        <button className="sezione" aria-expanded={aperta} onClick={commuta}>
          <Icon name={aperta ? 'giu' : 'destra'} size={12} />{titolo}</button>
        {azioni}
      </h4>
      {aperta && <div className="sezione-corpo">{children}</div>}
    </section>
  )
}

/**
 * Riga del pannello proprieta'.
 *
 * ``onReset`` mette il pulsante per rimettere il valore di partenza: senza, per
 * disfare una prova bisogna ricordarsi il numero di prima e riscriverlo.
 */
export function Row({ label, children, extra, onReset, modificato, title }) {
  return (
    <div className="row" title={title}>
      <label>{etichetta(label)}</label>
      <div>{children}</div>
      <div className="rowextra">
        {extra}
        {onReset && (
          <button className={`icon sm reset ${modificato ? 'on' : ''}`} onClick={onReset}
            disabled={!modificato} title="Reset to the default value">
            <Icon name="annulla" size={12} />
          </button>
        )}
      </div>
    </div>
  )
}

/**
 * Campo numerico con le frecce.
 *
 * Mentre si scrive il campo e' *suo*: il valore che arriva da fuori non lo
 * tocca. Prima invece ogni tasto premuto mandava un'operazione al server, e la
 * risposta riscriveva il campo sotto le dita — impossibile digitare "-", "0.",
 * o cancellare una cifra per correggerla, perche' il valore tornava indietro.
 * Si conferma uscendo dal campo o con Invio, si annulla con Esc.
 */
export function Num({ value, onChange, min, max, step = 0.01, disabled, senzaFrecce = false }) {
  const [bozza, setBozza] = useState(null)      // testo in scrittura, null = non attivo
  const inputRef = useRef(null)
  const mostrato = bozza ?? String(round(value))

  const limita = (v) => {
    if (min != null && v < min) return min
    if (max != null && v > max) return max
    return v
  }

  const conferma = () => {
    if (bozza === null) return
    const v = Number(bozza.replace(',', '.'))
    setBozza(null)
    if (bozza.trim() && Number.isFinite(v) && Math.abs(v - value) > 1e-9) onChange(round(limita(v)))
  }

  /** Le frecce agiscono sul valore vero, anche se c'e' una bozza a metа'. */
  const passo = (segno, base = parseFloat(bozza?.replace(',', '.') ?? value)) => {
    setBozza(null)
    const v = round(limita((Number.isFinite(base) ? base : Number(value) || 0) + segno * step))
    onChange(v)
    return v
  }

  // ripetizione tenendo premuto, come nei campi numerici di sistema
  const ripeti = (segno) => {
    let corrente = passo(segno)
    let via = setTimeout(function corri() {
      corrente = passo(segno, corrente)
      via = setTimeout(corri, 60)
    }, 400)
    const eventi = ['pointerup', 'pointercancel', 'blur']
    const stop = () => { clearTimeout(via); eventi.forEach(k => window.removeEventListener(k, stop)) }
    eventi.forEach(k => window.addEventListener(k, stop))
  }

  // trascinando di lato sul numero lo si regola, come nei programmi di montaggio;
  // un clic fermo ci scrive dentro. Shift = passi grandi, Alt = fini
  const [mano, setMano] = useState(null)
  const afferra = (e) => {
    if (disabled || e.button !== 0 || document.activeElement === e.currentTarget) return
    e.preventDefault()
    const el = e.currentTarget
    const x0 = e.clientX
    const base = Number(value) || 0
    let ultimo = null
    const muovi = (ev) => {
      const dx = ev.clientX - x0
      if (ultimo === null && Math.abs(dx) < 3) return
      const v = round(limita(base + Math.round(dx / 2) * step * (ev.shiftKey ? 10 : ev.altKey ? 0.1 : 1)))
      if (v === ultimo) return
      ultimo = v
      setMano(v)
      provando(() => onChange(v))
    }
    const lascia = () => {
      window.removeEventListener('pointermove', muovi)
      window.removeEventListener('pointerup', lascia)
      setMano(null)
      if (ultimo === null) { el.focus(); el.select() } else onChange(ultimo)
    }
    window.addEventListener('pointermove', muovi)
    window.addEventListener('pointerup', lascia)
  }

  return (
    <div className="num">
      <input
        ref={inputRef} type="text" inputMode="decimal" value={mano ?? mostrato} disabled={disabled}
        onPointerDown={afferra} title={disabled ? undefined : 'Drag sideways to adjust, click to type'}
        onChange={(e) => setBozza(e.target.value)}
        onBlur={conferma}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.target.blur()
          else if (e.key === 'Escape') { e.stopPropagation(); setBozza(null); inputRef.current.select() }
          else if (e.key === 'ArrowUp') { e.preventDefault(); passo(1) }
          else if (e.key === 'ArrowDown') { e.preventDefault(); passo(-1) }
        }}
      />
      {!senzaFrecce && <div className="numfrecce">
        <button tabIndex={-1} disabled={disabled} title="Increase"
          onPointerDown={(e) => { e.preventDefault(); ripeti(1) }}>
          <Icon name="su" size={10} />
        </button>
        <button tabIndex={-1} disabled={disabled} title="Decrease"
          onPointerDown={(e) => { e.preventDefault(); ripeti(-1) }}>
          <Icon name="giu" size={10} />
        </button>
      </div>}
    </div>
  )
}

/** Frequenze e simili: la meta' del cursore deve stare a meta' della scala che si sente. */
const logaritmico = (min, max) => min > 0 && max / min >= 100

/**
 * Cursore con il suo valore accanto. Mentre lo si trascina il monitor mostra
 * gia' il risultato vero (prova.js); la modifica si scrive una volta, al rilascio.
 * ``limiti`` [min, max] sono quelli del numero, quando la corsa utile e' piu' corta.
 */
export function Scorri({ value, onChange, min, max, step = 0.01, nome, base, limiti = [min, max] }) {
  const [bozza, setBozza] = useState(null)
  const log = logaritmico(min, max)
  const v = bozza ?? value
  const a = (x) => (log ? Math.log(x / min) / Math.log(max / min) : (x - min) / (max - min))
  const da = (k) => {
    const x = log ? min * (max / min) ** k : min + k * (max - min)
    return round(Math.max(min, Math.min(max, Math.round(x / step) * step)))
  }
  const muovi = (e) => {
    const n = da(+e.target.value)
    if (n === v) return
    setBozza(n)
    provando(() => onChange(n))
  }
  const manda = () => { if (bozza !== null) { setBozza(null); if (bozza !== value) onChange(bozza) } }
  const k = Math.max(0, Math.min(1, a(v)))
  // la parte colorata parte dallo zero, se la scala ce l'ha in mezzo
  const zero = min < 0 && max > 0 ? a(0) : 0
  return (
    <div className="scorri">
      <input type="range" aria-label={nome} min={0} max={1} step={0.0005} value={k}
        style={{ '--da': `${Math.min(zero, k) * 100}%`, '--a': `${Math.max(zero, k) * 100}%` }}
        onChange={muovi} onPointerUp={manda} onKeyUp={manda} onBlur={manda}
        title={base != null ? 'Double-click to reset' : undefined}
        onDoubleClick={() => { if (base != null) { setBozza(null); onChange(base) } }} />
      <Num value={v} onChange={onChange} min={limiti[0]} max={limiti[1]} step={step} senzaFrecce />
    </div>
  )
}

export function Check({ value, onChange, title }) {
  return <input type="checkbox" checked={!!value} title={title}
    onChange={(e) => onChange(e.target.checked)} />
}

/**
 * Campo di testo. Stessa regola del numerico: si conferma uscendo o con Invio.
 *
 * Un'operazione per ogni tasto premuto voleva dire un giro completo al server
 * per lettera, e il nome che si stava scrivendo tornava indietro a meta' parola.
 */
export function Text({ value, onChange, placeholder }) {
  const [bozza, setBozza] = useState(null)
  const conferma = () => {
    if (bozza === null) return
    const v = bozza
    setBozza(null)
    if (v !== (value ?? '')) onChange(v)
  }
  return (
    <input
      value={bozza ?? value ?? ''} placeholder={placeholder}
      onChange={(e) => setBozza(e.target.value)}
      onBlur={conferma}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.target.blur()
        else if (e.key === 'Escape') { e.stopPropagation(); setBozza(null) }
      }}
    />
  )
}

export function Select({ value, onChange, options }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      {options.map((o) => <option key={o} value={o}>{etichetta(o)}</option>)}
    </select>
  )
}

/**
 * Parametro numerico che puo' essere animato.
 * ``clipTime`` e' il tempo della testina relativo all'inizio della clip:
 * e' il riferimento dei keyframe, esattamente come nel backend.
 */
export function Anim({ label, title, value, onChange, min, max, step, animatable, clipTime = 0, def, corsa = min != null && max != null ? [min, max] : null }) {
  const animated = isKf(value)
  const current = animated ? sampleKf(value, clipTime) : (Number(value) || 0)
  // "modificato" guarda il valore vero, non quello campionato: un parametro
  // animato e' modificato anche se in questo istante vale come il default
  const modificato = def != null && (animated || Math.abs((Number(value) || 0) - def) > 1e-9)

  const toggle = () => {
    if (animated) onChange(round(current))
    else onChange({ kf: [{ t: round(clipTime), v: round(current), ease: 'linear' }] })
  }

  const setKey = (i, patch) => {
    const kf = value.kf.map((k, j) => (j === i ? { ...k, ...patch } : k))
    onChange({ kf })
  }

  const addKey = (v = current) => {
    const t = round(clipTime)
    const c = value.kf.find((k) => Math.abs(k.t - t) <= 1e-3)
    const kf = value.kf.filter((k) => k !== c)
    kf.push({ ease: 'linear', ...c, t, v: round(v) })
    kf.sort((a, b) => a.t - b.t)
    onChange({ kf })
  }

  return (
    <>
      <Row
        label={label} title={title}
        modificato={modificato}
        onReset={def != null ? () => onChange(def) : undefined}
        extra={animatable && (
          <button className={`icon sm kf-btn ${animated ? 'on' : ''}`} onClick={toggle}
            title={animated ? 'Back to a fixed value' : 'Animate with keyframes'}>
            <Icon name="keyframe" size={13} />
          </button>
        )}
      >
        {/* animato: muovere il comando mette un keyframe alla testina */}
        {corsa
          ? <Scorri nome={etichetta(label)} value={round(current)} onChange={animated ? addKey : onChange}
              min={corsa[0]} max={corsa[1]} limiti={[min, max]} step={step} base={animated ? undefined : def} />
          : <Num value={current} onChange={animated ? addKey : onChange} min={min} max={max} step={step} />}
      </Row>

      {animated && (
        <div className="kf-list">
          {value.kf.map((k, i) => (
            <div className="kf-row" key={i}>
              {/* stessi campi del resto: si confermano uscendo, non a ogni tasto */}
              <Num value={k.t} step={0.05} min={0} onChange={(v) => setKey(i, { t: v })} />
              <Num value={k.v} step={step || 0.01} min={min} max={max}
                onChange={(v) => setKey(i, { v })} />
              <select value={k.ease || 'linear'} title="Easing towards the next one"
                onChange={(e) => setKey(i, { ease: e.target.value })}>
                {EASINGS.map((x) => <option key={x} value={x}>{x}</option>)}
              </select>
              <button className="icon sm danger" title="Remove the keyframe"
                disabled={value.kf.length <= 1}
                onClick={() => onChange({ kf: value.kf.filter((_, j) => j !== i) })}>
                <Icon name="chiudi" size={12} />
              </button>
            </div>
          ))}
          <button style={{ width: '100%', height: 22, fontSize: 11 }} onClick={() => addKey()}>
            <Icon name="piu" size={12} />Keyframe at the playhead
          </button>
        </div>
      )}
    </>
  )
}

/** Le famiglie di colori di "hsl" (effects._COLORI): si sceglie il colore, non la parola. */
const FAMIGLIE = { rossi: ['Reds', '#e5484d'], gialli: ['Yellows', '#f2c94c'], verdi: ['Greens', '#4caf50'],
  ciano: ['Cyans', '#35c4cf'], blu: ['Blues', '#3b7ddd'], magenta: ['Magentas', '#d64fc4'],
  tutti: ['Every colour', 'conic-gradient(#e5484d, #f2c94c, #4caf50, #35c4cf, #3b7ddd, #d64fc4, #e5484d)'] }

const RIFINITURE = ['clean_black', 'clean_white', 'shrink', 'soften', 'despill', 'despill_amount']

const DINAMICI = ['compressor', 'gate', 'limiter']

/** Gli effetti audio che si capiscono meglio da un grafico che da una fila di numeri. */
function graficoAudio(nome, val, onChange, onda, tutti) {
  const eq = (bands, scrivi, fisse) => (
    <EqGraph bands={bands} onda={onda} fisse={fisse} pronti={false} onChange={(b) => onChange(scrivi(b))} />
  )
  // stesse frequenze dei filtri di effects._a_eq3
  if (nome === 'eq3') {
    return { copre: ['bass', 'mid', 'treble'], vista: eq([
      { type: 'lowshelf', freq: 110, gain: Number(val('bass')) || 0, q: 0.7 }, { type: 'peak', freq: 1000, gain: Number(val('mid')) || 0, q: 0.7 },
      { type: 'highshelf', freq: 8000, gain: Number(val('treble')) || 0, q: 0.7 },
    ], (b) => ({ bass: b[0].gain, mid: b[1].gain, treble: b[2].gain }), true) }
  }
  if (DINAMICI.includes(nome)) {
    const copre = nome === 'limiter' ? ['limit'] : ['threshold', 'ratio']
    return { copre, vista: <Dinamica tipo={nome} params={Object.fromEntries(tutti.map((p) => [p.name, val(p.name)]))} onChange={onChange} {...onda} /> }
  }
  // tutti gli altri: il suono prima e dopo. Dei plugin no, li calcola un altro programma
  if (onda && nome && nome !== 'vst' && nome !== 'eqparam') {
    return { copre: [], vista: <GraficoEffetto nome={nome} val={val} params={tutti} onChange={onChange} onda={onda} /> }
  }
  return null
}

/** Il passo di un parametro: fine sulle scale corte e su chi parte da un valore con la virgola. */
const passoDi = (p) => {
  if (['steps', 'frames', 'gauss'].includes(p.name)) return 1
  const span = p.max == null ? Infinity : p.max - (p.min ?? 0)
  if (span <= 0.5) return 0.001
  if (span <= 10) return 0.01
  return span <= 50 || !Number.isInteger(p.default) ? 0.1 : 1
}

/** Controlli di un effetto, generati dal catalogo del backend. */
export function EffectParams({ spec, params, onChange, clipTime, onda = null, chiave = null }) {
  if (CHIAVI.includes(spec.name)) {
    // prima cosa togliere e quanto; il bordo si rifinisce dopo, e solo se serve
    const bordo = spec.params.filter((p) => RIFINITURE.includes(p.name))
    const parte = (l) => <EffectParams spec={{ ...spec, name: '', params: l }} params={params} onChange={onChange} clipTime={clipTime} />
    return (<>
      {chiave && <ComandiChiave stato={chiave} />}
      {parte(spec.params.filter((p) => !bordo.includes(p)))}
      <details className="dosaggio"><summary>Refine the edge</summary>{parte(bordo)}</details>
    </>)
  }
  const val = (n) => params?.[n] ?? spec.params.find((p) => p.name === n)?.default
  const grafico = graficoAudio(spec.name, val, onChange, onda, spec.params)
  if (grafico) {
    const altri = spec.params.filter((p) => !grafico.copre.includes(p.name))
    return (<>
      {grafico.vista}
      {altri.length > 0 && <EffectParams spec={{ ...spec, name: '', params: altri }} params={params} onChange={onChange} clipTime={clipTime} />}
    </>)
  }
  if (spec.name === 'grade') return <Grade spec={spec} params={params} onChange={onChange} clipTime={clipTime} />
  const righe = spec.params.map((p) => {
    const value = params?.[p.name] ?? p.default
    const set = (v) => onChange({ [p.name]: v })
    // editor dedicati: il grafico dell'equalizzatore e il pannello del plugin
    if (p.type === 'bands') return <EqGraph key={p.name} bands={value} onChange={set} onda={onda}
      guadagno={Number(onda?.prova?.output ?? val('output')) || 0} />
    if (p.type === 'dict' && spec.name === 'vst') {
      return <PluginParams key={p.name} file={params?.file} values={value} onChange={set} />
    }
    if (p.type === 'file' && spec.name === 'vst') {
      return <Row key={p.name} label="Plugin"><PluginFile value={value} onChange={set} /></Row>
    }
    // il valore di partenza lo dichiara gia' il catalogo del backend: il tasto
    // per rimetterlo non ha bisogno di una tabella a parte
    const reset = { onReset: () => set(p.default), modificato: value !== p.default }
    if (p.type === 'bool') return <Row key={p.name} label={p.name} {...reset}><Check value={value} onChange={set} /></Row>
    if (p.type === 'color') return <Row key={p.name} label={p.name} {...reset}><SceltaColore value={value} nome={etichetta(p.name)} onChange={set} /></Row>
    if (p.type === 'enum' && p.choices.every((c) => FAMIGLIE[c])) {
      return (
        <Row key={p.name} label={p.name} {...reset}>
          <span className="tinte">{p.choices.map((c) => (
            <button key={c} type="button" title={FAMIGLIE[c][0]} aria-label={FAMIGLIE[c][0]} aria-pressed={value === c}
              className={value === c ? 'on' : ''} style={{ background: FAMIGLIE[c][1] }} onClick={() => set(c)} />
          ))}</span>
        </Row>
      )
    }
    if (p.type === 'enum') return <Row key={p.name} label={p.name} {...reset}><Select value={value} onChange={set} options={p.choices} /></Row>
    if (p.type === 'string' || p.type === 'file') {
      return <Row key={p.name} label={p.name} {...reset}><Text value={value} onChange={set} placeholder={p.desc} /></Row>
    }
    return (
      <Anim key={p.name} label={p.name} title={p.desc} value={value} onChange={set} clipTime={clipTime}
        min={p.min} max={p.max} animatable={p.animatable} def={p.default}
        step={passoDi(p)} />
    )
  })
  return righe
}

const round = (v) => Math.round((Number(v) || 0) * 1000) / 1000
