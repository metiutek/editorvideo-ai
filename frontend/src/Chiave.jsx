import React, { useEffect, useRef, useState } from 'react'
import Icon from './Icons.jsx'

/** Gli effetti che tolgono un fondale (chiave.CHIAVI nel backend): si regolano da soli. */
export const CHIAVI = ['chromakey', 'colorkey', 'lumakey']

/** Il lavoro di una chiave in tre gesti: fallo tu, il colore e' questo, fammi vedere la maschera. */
export function ComandiChiave({ stato }) {
  return (
    <div className="chiave">
      <button type="button" title="Measure the background on this frame and set everything" onClick={stato.auto}>
        <Icon name="stella" size={13} />Auto</button>
      <button type="button" className={stato.prende ? 'on' : ''} aria-pressed={stato.prende}
        title="Click the colour to remove on the picture" onClick={stato.prendi}>
        <Icon name="contagocce" size={13} />Pick</button>
      <button type="button" className={stato.maschera ? 'on' : ''} aria-pressed={stato.maschera}
        title="White stays, black goes away, grey is half transparent" onClick={stato.vedi}>
        <Icon name="occhio" size={13} />Matte</button>
    </div>
  )
}

/**
 * Il contagocce sul monitor. Sotto c'e' l'immagine che entra nella chiave, non quella che ne
 * esce: il verde gia' tolto non si potrebbe piu' indicare. Il punto torna in frazioni del quadro.
 */
export function PrendiColore({ url, onPunto, onFine }) {
  const ref = useRef(null)
  const tela = useRef(null)
  const [mira, setMira] = useState(null)     // {x, y, colore}

  useEffect(() => {
    const esc = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onFine() } }
    window.addEventListener('keydown', esc, true)
    return () => window.removeEventListener('keydown', esc, true)
  }, [onFine])

  // i pixel del fotogramma, per mostrare il colore sotto il puntatore
  useEffect(() => {
    tela.current = null
    if (!url) return undefined
    const i = document.createElement('img')
    i.onload = () => {
      const c = document.createElement('canvas')
      c.width = i.naturalWidth; c.height = i.naturalHeight
      const x = c.getContext('2d', { willReadFrequently: true })
      if (x) { x.drawImage(i, 0, 0); tela.current = { x, w: c.width, h: c.height } }
    }
    i.src = url
    return () => { i.onload = null }
  }, [url])

  const punto = (e) => {
    const f = ref.current.parentElement?.querySelector('.livecanvas')?.getBoundingClientRect()
    if (!f?.width) return null
    const x = (e.clientX - f.left) / f.width, y = (e.clientY - f.top) / f.height
    return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? [x, y] : null
  }
  const muovi = (e) => {
    const p = punto(e), r = ref.current.getBoundingClientRect(), t = tela.current
    if (!p) { setMira(null); return }
    const px = t ? t.x.getImageData(Math.min(t.w - 1, Math.floor(p[0] * t.w)), Math.min(t.h - 1, Math.floor(p[1] * t.h)), 1, 1).data : null
    setMira({ x: e.clientX - r.left, y: e.clientY - r.top, colore: px ? `rgb(${px[0]}, ${px[1]}, ${px[2]})` : null })
  }

  return (
    <div className="prendi-colore" ref={ref} onPointerMove={muovi} onPointerLeave={() => setMira(null)}
      onClick={(e) => { const p = punto(e); if (p) onPunto(p) }}>
      {mira && <i style={{ left: mira.x, top: mira.y, background: mira.colore || 'transparent' }} />}
      <div className="badge prova">Click the colour to remove · Esc cancels</div>
    </div>
  )
}
