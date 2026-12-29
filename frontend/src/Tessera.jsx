import React, { useState } from 'react'
import Icon from './Icons.jsx'

const mancanti = new Set()     // immagini che non ci sono: non si richiedono a ogni apertura

/**
 * Cosa fa una voce, vista: la stessa scena con l'effetto applicato dal motore
 * (scripts/miniature.py). Suoni e cose create dall'utente non ce l'hanno: icona.
 */
export function Figura({ tipo, id, icona, fallback = 'fx' }) {
  const src = tipo ? `./miniature/${tipo}/${id}.jpg` : null
  const [rotta, setRotta] = useState(!src || mancanti.has(src))
  return (
    <span className="tessera-figura">
      {rotta ? <Icon name={icona} fallback={fallback} size={22} />
        : <img src={src} alt="" loading="lazy" draggable={false} onError={() => { mancanti.add(src); setRotta(true) }} />}
    </span>
  )
}

/** Poche scelte che si escludono: si vedono tutte, invece di stare dentro un menu. */
export function Segmento({ value, onChange, opzioni, nome }) {
  return (
    <span className="segmento" role="group" aria-label={nome}>
      {opzioni.map(([v, testo, title]) => (
        <button key={v} type="button" className={`chip ${value === v ? 'on' : ''}`} aria-pressed={value === v} title={title}
          onClick={() => value !== v && onChange(v)}>{testo}</button>
      ))}
    </span>
  )
}
