import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Modal } from './Dialogs.jsx'
import { Colori } from './Marker.jsx'
import Icon from './Icons.jsx'
import { COMANDI, GESTI, leggibile, tastoDi } from './scorciatoie.js'

/** Tutte le scorciatoie, cercabili: la stessa tabella che le fa funzionare. */
export function GuidaTasti({ onClose }) {
  const [q, setQ] = useState('')
  const cerca = q.trim().toLowerCase()
  const trova = (testo) => !cerca || testo.toLowerCase().includes(cerca)
  const voci = COMANDI.filter((c) => trova(`${c.cosa} ${c.tasti.map(leggibile).join(' ')}`))
  const gesti = GESTI.filter(([g, cosa]) => trova(`${g} ${cosa}`))
  const gruppi = [...new Set(voci.map((c) => c.gruppo))]
  return (
    <Modal wide title="Keyboard shortcuts" onClose={onClose}
      actions={<button onClick={onClose}>Close</button>}>
      <input value={q} placeholder="Search a command or a key…" aria-label="search shortcuts"
        onChange={(e) => setQ(e.target.value)} />
      <div className="guida-tasti">
        {gruppi.map((g) => (
          <section key={g}>
            <h4>{g}</h4>
            {voci.filter((c) => c.gruppo === g).map((c) => (
              <div key={c.id} className="guida-riga">
                <span>{c.cosa}</span>
                <span className="tasti">{c.tasti.map((t) => <kbd key={t}>{leggibile(t)}</kbd>)}</span>
              </div>
            ))}
          </section>
        ))}
        {gesti.length > 0 && (
          <section>
            <h4>Mouse</h4>
            {gesti.map(([g, cosa]) => (
              <div key={g} className="guida-riga"><span>{cosa}</span><span className="tasti"><kbd>{g}</kbd></span></div>
            ))}
          </section>
        )}
        {!voci.length && !gesti.length && <div className="hint">Nothing matches “{q}”.</div>}
      </div>
      <div className="hint">On a Mac, Cmd works as Ctrl.</div>
    </Modal>
  )
}

/**
 * Menu del tasto destro. ``voci``: {id, testo, icona, fn, spento, danger} o null
 * per una riga; il tasto accanto alla voce viene dalla tabella delle scorciatoie.
 */
export function MenuContestuale({ x, y, voci, onClose }) {
  const box = useRef(null)
  const [pos, setPos] = useState({ left: x, top: y })
  const chiudi = useRef(onClose)
  chiudi.current = onClose

  // aperto vicino a un bordo dello schermo rientra, invece di uscirne
  useLayoutEffect(() => {
    const r = box.current.getBoundingClientRect()
    setPos({ left: Math.max(4, Math.min(x, window.innerWidth - r.width - 4)),
      top: Math.max(4, Math.min(y, window.innerHeight - r.height - 4)) })
    box.current.querySelector('button:not(:disabled)')?.focus({ preventScroll: true })
  }, [x, y])

  useEffect(() => {
    const fuori = (e) => { if (!box.current?.contains(e.target)) chiudi.current() }
    const via = () => chiudi.current()
    const tasto = (e) => {
      if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); via(); return }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
      e.preventDefault(); e.stopPropagation()
      const b = [...box.current.querySelectorAll('button:not(:disabled)')]
      const i = b.indexOf(document.activeElement)
      b[(i + (e.key === 'ArrowDown' ? 1 : -1) + b.length) % b.length]?.focus()
    }
    window.addEventListener('pointerdown', fuori, true)
    window.addEventListener('keydown', tasto, true)
    window.addEventListener('blur', via)
    window.addEventListener('wheel', via, { passive: true })
    return () => {
      window.removeEventListener('pointerdown', fuori, true)
      window.removeEventListener('keydown', tasto, true)
      window.removeEventListener('blur', via)
      window.removeEventListener('wheel', via)
    }
  }, [])

  return (
    <div className="menu-voci contestuale" role="menu" ref={box} style={pos}
      onContextMenu={(e) => e.preventDefault()}>
      {voci.map((v, i) => (v ? (
        <button key={v.id || v.testo} role="menuitem" className={`ghost ${v.danger ? 'danger' : ''}`}
          disabled={v.spento} onClick={() => { onClose(); v.fn() }}>
          <Icon name={v.icona || 'altro'} size={14} />
          <span className="testo">{v.testo}</span>
          <span className="tasto">{v.id ? tastoDi(v.id) : ''}</span>
        </button>
      ) : <span key={`s${i}`} className="menu-sep" />))}
    </div>
  )
}

/** La nota di un marker: si scrive, si corregge, si elimina. */
export function NotaMarker({ marker, onSalva, onElimina, onClose }) {
  const [nota, setNota] = useState(marker.note || '')
  const [colore, setColore] = useState(marker.color)
  const [durata, setDurata] = useState(marker.duration || 0)
  const salva = () => { onSalva({ note: nota, color: colore, duration: Number(durata) || 0 }); onClose() }
  return (
    <Modal narrow title="Marker" onClose={onClose}
      actions={<>
        <button className="danger" onClick={() => { onElimina(); onClose() }}><Icon name="cestino" />Delete</button>
        <span className="spacer" />
        <button onClick={onClose}>Cancel</button>
        <button className="primary" onClick={salva}>Save</button>
      </>}>
      <input value={nota} placeholder="What to remember here" aria-label="marker note"
        onChange={(e) => setNota(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') salva() }} />
      <div className="mk-modale">
        <Colori valore={colore} onScegli={setColore} />
        <label>Length (s)<input type="number" min="0" step="0.5" value={durata} aria-label="marker length"
          title="0 marks a point, more marks a stretch" onChange={(e) => setDurata(e.target.value)} /></label>
      </div>
    </Modal>
  )
}
