import React, { useEffect, useRef, useState } from 'react'
import Icon from './Icons.jsx'
import { tastoDi } from './scorciatoie.js'

/**
 * La barra dei menu, come in un programma desktop: ogni comando ha un posto
 * solo, col suo nome per intero e il tasto accanto. Prima erano quindici
 * pulsanti in fila, tutti con lo stesso peso.
 *
 * ``menu``: [[titolo, voci]], voci {testo, fn, id?, spento?, attivo?} o null per
 * una riga. ``id`` e' il comando di scorciatoie.js da cui viene il tasto;
 * ``attivo`` (true/false) mette la spunta.
 */
export default function BarraMenu({ menu }) {
  const [aperto, setAperto] = useState(null)
  const box = useRef(null)

  useEffect(() => {
    if (aperto == null) return undefined
    const fuori = (e) => { if (!box.current?.contains(e.target)) setAperto(null) }
    const via = () => setAperto(null)
    window.addEventListener('pointerdown', fuori, true)
    window.addEventListener('blur', via)
    return () => { window.removeEventListener('pointerdown', fuori, true); window.removeEventListener('blur', via) }
  }, [aperto])

  const testata = (i) => box.current?.querySelectorAll('.menubar-voce')[i]
  const vaiA = (i) => { setAperto(i); testata(i)?.focus() }

  const tasto = (e) => {
    if (aperto == null) {
      const i = [...box.current.querySelectorAll('.menubar-voce')].indexOf(document.activeElement)
      if (e.key === 'ArrowDown' && i >= 0) { e.preventDefault(); e.stopPropagation(); setAperto(i) }
      return
    }
    const voci = [...box.current.querySelectorAll('.menu-voci button:not(:disabled)')]
    const ora = voci.indexOf(document.activeElement)
    const n = menu.length
    const azione = {
      Escape: () => { testata(aperto)?.focus(); setAperto(null) },
      Tab: () => setAperto(null),
      ArrowRight: () => vaiA((aperto + 1) % n),
      ArrowLeft: () => vaiA((aperto - 1 + n) % n),
      ArrowDown: () => voci[(ora + 1) % voci.length]?.focus(),
      ArrowUp: () => voci[(ora <= 0 ? voci.length : ora) - 1]?.focus(),
    }[e.key]
    if (!azione) return
    if (e.key !== 'Tab') e.preventDefault()
    e.stopPropagation()
    azione()
  }

  return (
    <div className="menubar" role="menubar" ref={box} onKeyDown={tasto}>
      {menu.map(([titolo, voci], i) => (
        <div key={titolo} className="menubar-gruppo">
          <button role="menuitem" aria-haspopup="menu" aria-expanded={aperto === i}
            className={`menubar-voce ${aperto === i ? 'aperta' : ''}`}
            onClick={() => setAperto(aperto === i ? null : i)}
            // con un menu aperto basta passare sul vicino, come in ogni barra
            onMouseEnter={() => aperto != null && setAperto(i)}>{titolo}</button>
          {aperto === i && (
            <div className="menu-voci" role="menu" aria-label={titolo}>
              {voci.map((v, j) => (v ? (
                <button key={v.testo} role={v.attivo == null ? 'menuitem' : 'menuitemcheckbox'}
                  aria-checked={v.attivo ?? undefined} disabled={v.spento} title={v.aiuto}
                  onClick={() => { setAperto(null); v.fn() }}>
                  <span className="menu-spunta">{v.attivo && <Icon name="spunta" size={13} />}</span>
                  <span className="testo">{v.testo}</span>
                  <span className="tasto">{v.id ? tastoDi(v.id) : ''}</span>
                </button>
              ) : <span key={`s${j}`} className="menu-sep" />))}
            </div>
          )}
        </div>
      ))}
    </div>
  )
}
