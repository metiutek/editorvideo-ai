import React, { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import Icon from './Icons.jsx'
import { PALETTE, aHex, conOpacita } from './colori.js'

/** I colori gia' usati nel video aperto (App.jsx): la palette li mette per primi. */
export const ColoriVideo = createContext([])

/**
 * Un colore si sceglie guardandolo: il campo e' il colore stesso, e premuto apre
 * la palette. Il codice resta a disposizione di chi ne ha uno preciso.
 *
 * ``onBozza(colore | null)``: valore provvisorio mentre si trascina nello
 * spettro, da mostrare senza scriverlo nel progetto (un gesto, un annulla).
 */
export default function SceltaColore({ value, onChange, onBozza, nome = 'Colour', piccolo = false }) {
  const [aperta, setAperta] = useState(false)
  const bottone = useRef(null)
  const hex = aHex(value)
  return (
    <>
      <button ref={bottone} type="button" className={`tinta-campo ${piccolo ? 'piccolo' : ''} ${aperta ? 'on' : ''}`} aria-haspopup="dialog"
        aria-expanded={aperta} aria-label={`${nome}: ${value || 'none'}`} title={`${nome}: ${value || 'none'}`}
        onClick={(e) => { e.preventDefault(); setAperta((x) => !x) }}>
        <i style={{ background: hex || value || 'transparent' }} />
      </button>
      {aperta && <Palette value={value} nome={nome} ancora={bottone} onBozza={onBozza} onChiudi={() => setAperta(false)}
        onScegli={(c) => { if (c !== value) onChange(c) }} />}
    </>
  )
}

function Palette({ value, nome, ancora, onScegli, onBozza, onChiudi }) {
  const usati = useContext(ColoriVideo)
  const box = useRef(null)
  const spettro = useRef(null)
  const [posto, setPosto] = useState({ left: 0, top: 0, visibility: 'hidden' })
  const [codice, setCodice] = useState(null)     // testo in scrittura
  const [bozza, setBozza] = useState(null)
  const hex = aHex(bozza ?? value)
  const uscite = useRef({})
  uscite.current = { onScegli, onBozza, onChiudi, value }
  const scegli = (c, chiudi = true) => {
    onScegli(conOpacita(c, value))
    if (chiudi) onChiudi()
  }

  // attaccata al campo ma dentro la finestra: i pannelli tagliano cio' che esce
  useLayoutEffect(() => {
    const a = ancora.current.getBoundingClientRect()
    const b = box.current.getBoundingClientRect()
    const sotto = a.bottom + 4 + b.height <= window.innerHeight
    setPosto({ left: Math.max(6, Math.min(window.innerWidth - b.width - 6, a.left)),
      top: sotto ? a.bottom + 4 : Math.max(6, a.top - b.height - 4) })
  }, [ancora])

  useEffect(() => {
    const fuori = (e) => { if (!box.current?.contains(e.target) && !ancora.current?.contains(e.target)) uscite.current.onChiudi() }
    // in cattura: Esc chiude la palette, non la finestra o la selezione sotto
    const esc = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); uscite.current.onChiudi(); ancora.current?.focus() } }
    window.addEventListener('pointerdown', fuori, true)
    window.addEventListener('keydown', esc, true)
    return () => { window.removeEventListener('pointerdown', fuori, true); window.removeEventListener('keydown', esc, true) }
  }, [ancora])

  // lo spettro del browser manda "input" a ogni movimento e "change" alla fine:
  // React li confonde, e il progetto prenderebbe cento annulla per una scelta
  useEffect(() => {
    const el = spettro.current
    const vivo = () => { setBozza(el.value); uscite.current.onBozza?.(conOpacita(el.value, uscite.current.value)) }
    const fatto = () => { uscite.current.onScegli(conOpacita(el.value, uscite.current.value)); setBozza(null) }
    el.addEventListener('input', vivo)
    el.addEventListener('change', fatto)
    return () => { el.removeEventListener('input', vivo); el.removeEventListener('change', fatto); uscite.current.onBozza?.(null) }
  }, [])

  const quadrato = (c, i) => (
    <button key={`${c}${i}`} type="button" title={c} aria-label={c} style={{ background: c }}
      className={c === hex ? 'on' : ''} onClick={() => scegli(c)} />
  )
  const conferma = () => {
    const c = aHex(codice)
    if (c) scegli(c)
  }
  return createPortal(
    <div className="palette" ref={box} role="dialog" aria-label={`${nome} palette`} style={posto}
      onPointerDown={(e) => e.stopPropagation()}>
      {usati.length > 0 && (<>
        <div className="palette-nome">In this video</div>
        <div className="palette-riga">{usati.map(quadrato)}</div>
      </>)}
      <div className="palette-riga tutti">{PALETTE.flat().map(quadrato)}</div>
      <div className="palette-piede">
        <label className="palette-spettro" title="Any colour">
          <input ref={spettro} type="color" defaultValue={hex || '#ffffff'} aria-label="any colour" />More</label>
        {window.EyeDropper && (
          <button type="button" className="icon sm" title="Take a colour from the picture"
            onClick={() => new window.EyeDropper().open().then((r) => scegli(aHex(r.sRGBHex) || r.sRGBHex)).catch(() => {})}>
            <Icon name="contagocce" size={14} /></button>
        )}
        <input type="text" aria-label="colour code" spellCheck={false} value={codice ?? hex ?? String(value || '')}
          onChange={(e) => setCodice(e.target.value)} onFocus={(e) => e.target.select()}
          onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); conferma() } }}
          className={codice != null && !aHex(codice) ? 'errato' : ''} />
      </div>
    </div>, document.body)
}
