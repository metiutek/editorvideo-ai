import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api } from './api.js'
import Icon from './Icons.jsx'
import { carica, leggiCaratteri, preferisci, stileDi, useCaratteri, useFamiglia, vestito } from './caratteri.js'
import { conOpacita } from './colori.js'

const CATEGORIE = [['all', 'All'], ['fav', 'Favourites'], ['bold', 'Bold'], ['clean', 'Clean'], ['elegant', 'Elegant'],
  ['handwritten', 'Handwritten'], ['fun', 'Fun'], ['tech', 'Tech'], ['yours', 'Added by you'], ['computer', 'This computer']]

/** Una scritta nel suo font. Il file si scarica solo quando la riga si vede: possono essere centinaia. */
function Scritta({ stile, children, radice }) {
  const el = useRef(null)
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return undefined
    const o = new IntersectionObserver((v) => { if (v.some((x) => x.isIntersecting)) { carica(stile.id); o.disconnect() } },
      { root: radice?.current || null, rootMargin: '120px' })
    o.observe(el.current)
    return () => o.disconnect()
  }, [stile.id])
  return <span ref={el} className="scritta" style={{ fontFamily: `vf-${stile.id}, var(--sans, sans-serif)` }}>{children}</span>
}

/**
 * Il font di un titolo: un pulsante scritto nel font scelto, che apre l'elenco.
 *
 * Ogni riga mostra le parole del titolo, non "Aa": si sceglie guardando il
 * proprio testo. Passandoci sopra il monitor lo prova subito (`onBozza`).
 */
export default function SceltaFont({ value, testo, onScegli, onBozza }) {
  const [aperta, setAperta] = useState(false)
  const bottone = useRef(null)
  const famiglia = useFamiglia(value)
  return (
    <>
      <button ref={bottone} type="button" className={`font-campo ${aperta ? 'on' : ''}`} aria-haspopup="dialog" aria-expanded={aperta}
        aria-label={`Font: ${value || 'system'}`} title={value || 'System font'} onClick={() => setAperta((x) => !x)}>
        <span style={{ fontFamily: famiglia }}>{value || 'System font'}</span><Icon name="giu" size={12} />
      </button>
      {aperta && <Elenco value={value} testo={testo} ancora={bottone} onBozza={onBozza}
        onScegli={onScegli} onChiudi={() => { onBozza?.(null); setAperta(false) }} />}
    </>
  )
}

function Elenco({ value, testo, ancora, onScegli, onBozza, onChiudi }) {
  const c = useCaratteri()
  const box = useRef(null)
  const lista = useRef(null)
  const file = useRef(null)
  const [q, setQ] = useState('')
  const [cat, setCat] = useState('all')
  const [stato, setStato] = useState('')
  const [posto, setPosto] = useState({ left: 0, top: 0, visibility: 'hidden' })
  const chiudi = useRef(onChiudi)
  chiudi.current = onChiudi

  useLayoutEffect(() => {
    const a = ancora.current.getBoundingClientRect()
    const b = box.current.getBoundingClientRect()
    setPosto({ left: Math.max(6, Math.min(window.innerWidth - b.width - 6, a.right - b.width)),
      top: Math.max(6, Math.min(window.innerHeight - b.height - 6, a.bottom + 4)) })
  }, [ancora])
  useEffect(() => {
    const fuori = (e) => { if (!box.current?.contains(e.target) && !ancora.current?.contains(e.target)) chiudi.current() }
    const esc = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); chiudi.current(); ancora.current?.focus() } }
    window.addEventListener('pointerdown', fuori, true)
    window.addEventListener('keydown', esc, true)
    return () => { window.removeEventListener('pointerdown', fuori, true); window.removeEventListener('keydown', esc, true) }
  }, [ancora])

  const pref = c?.preferenze || { preferiti: [], recenti: [] }
  const voci = useMemo(() => {
    const k = q.trim().toLowerCase()
    return (c?.famiglie || []).filter((v) => (!k || v.famiglia.toLowerCase().includes(k))
      && (k || cat === 'all' || (cat === 'fav' ? pref.preferiti.includes(v.famiglia) : v.categoria === cat)))
  }, [c, q, cat, pref.preferiti])
  const recenti = !q && cat === 'all' ? pref.recenti.map((n) => [n, stileDi(c?.famiglie, n)]).filter(([, s]) => s) : []
  const esempio = (testo || '').split('\n')[0].trim().slice(0, 26) || 'Your title'

  const scegli = (nome) => {
    onScegli(nome)
    preferisci({ recenti: [nome, ...pref.recenti.filter((x) => x !== nome)].slice(0, 6) })
  }
  const aggiungi = (lavoro) => {
    setStato('Adding the font…')
    lavoro.then(async (r) => { await leggiCaratteri(true); setStato(''); setQ(''); if (r.fonts[0]) scegli(r.fonts[0]) })
      .catch((e) => setStato(e.message))
  }
  const riga = (famiglia, stili, chiave = famiglia, etichetta = famiglia) => {
    // la famiglia si presenta col peso in uso, o con quello che si leggerebbe in un titolo
    const suo = stili.find((s) => s.nome === value) || [...stili].sort((a, b) => a.corsivo - b.corsivo || Math.abs(a.peso - 700) - Math.abs(b.peso - 700))[0]
    const amato = pref.preferiti.includes(famiglia)
    return (
      <div key={chiave} className={`font-riga ${suo.nome === value ? 'on' : ''}`} onMouseEnter={() => onBozza?.({ font: suo.nome })}>
        <button type="button" className="font-nome" aria-label={suo.nome} aria-pressed={suo.nome === value} onFocus={() => onBozza?.({ font: suo.nome })}
          onClick={() => scegli(suo.nome)}>
          <Scritta stile={suo} radice={lista}>{esempio}</Scritta><small>{etichetta}</small>
        </button>
        {stili.length > 1 && (
          <select aria-label={`${famiglia} weight`} value={suo.nome} onChange={(e) => scegli(e.target.value)}>
            {stili.map((s) => <option key={s.id} value={s.nome}>{s.stile}</option>)}
          </select>
        )}
        <button type="button" className={`icon sm stella ${amato ? 'on' : ''}`} aria-pressed={amato} title={amato ? 'Remove from favourites' : 'Add to favourites'}
          onClick={() => preferisci({ preferiti: amato ? pref.preferiti.filter((x) => x !== famiglia) : [famiglia, ...pref.preferiti] })}>
          <Icon name="stella" size={13} /></button>
      </div>
    )
  }

  return createPortal(
    <div className="fonti" ref={box} role="dialog" aria-label="Fonts" style={posto} onPointerDown={(e) => e.stopPropagation()}>
      <div className="campo-cerca"><Icon name="cerca" size={13} />
        <input type="search" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search fonts" aria-label="Search fonts"
          onKeyDown={(e) => { if (e.key !== 'Escape') e.stopPropagation() }} /></div>
      <div className="font-categorie" role="tablist">
        {CATEGORIE.map(([id, nome]) => (
          <button key={id} type="button" role="tab" aria-selected={!q && cat === id} className={`chip ${!q && cat === id ? 'on' : ''}`}
            onClick={() => { setQ(''); setCat(id); if (lista.current) lista.current.scrollTop = 0 }}>{nome}</button>
        ))}
      </div>
      <div className="font-elenco" ref={lista} onMouseLeave={() => onBozza?.(null)}>
        {recenti.length > 0 && <div className="albero-gruppo">Recent</div>}
        {recenti.map(([n, s]) => riga(c.famiglie.find((v) => v.stili.includes(s)).famiglia, [s], `r-${n}`, n))}
        {recenti.length > 0 && <div className="albero-gruppo">All fonts</div>}
        {voci.map((v) => riga(v.famiglia, v.stili))}
        {!c && <div className="vuoto">Reading the fonts…</div>}
        {c && !voci.length && <div className="vuoto">{q ? 'No font with this name here.' : cat === 'fav' ? 'Press the star on the fonts you like.' : 'None yet: add a .ttf or .otf file.'}</div>}
        {c && q.trim().length > 2 && !voci.length && (
          <button type="button" className="ghost" onClick={() => aggiungi(api.installaCarattere(q.trim()))}>
            <Icon name="scarica" size={13} />Get “{q.trim()}” from Google Fonts</button>
        )}
      </div>
      <div className="font-piede">
        <button type="button" onClick={() => file.current.click()}><Icon name="piu" size={12} />Add a font file</button>
        <input ref={file} type="file" hidden accept=".ttf,.otf,.ttc" aria-label="font file"
          onChange={(e) => { if (e.target.files[0]) aggiungi(api.caricaCarattere(e.target.files[0])); e.target.value = '' }} />
        <span className="spacer" />
        {value && (pref.predefinito === value ? <span className="hint">Used for new titles</span>
          : <button type="button" className="ghost" onClick={() => preferisci({ predefinito: value })}>Use for new titles</button>)}
      </div>
      {stato && <div className="hint" role="status">{stato}</div>}
    </div>, document.body)
}

/** Come si vede un titolo vestito, in piccolo: gli stessi campi del progetto. */
export function Anteprima({ stile, children }) {
  const famiglia = useFamiglia(stile.campi.font)
  const t = vestito(stile, 18)
  const b = stile.campi.border_width ? 1.6 : 0
  return (
    <span className="look-scritta" style={{ fontFamily: famiglia, color: t.color,
      background: t.box ? conOpacita(t.box_color, 1) : undefined, opacity: 1,
      textShadow: [b && [[-b, 0], [b, 0], [0, -b], [0, b], [-1, -1], [1, 1], [1, -1], [-1, 1]].map(([x, y]) => `${x}px ${y}px 0 ${t.border_color}`).join(','),
        t.shadow_x && `${t.shadow_x}px ${t.shadow_y}px 0 ${t.shadow_color}`].filter(Boolean).join(',') || undefined }}>{children}</span>
  )
}

/** I titoli pronti: si passa sopra per provarli sul monitor, si preme per metterli. */
export function Look({ testo, corpo, onScegli, onBozza }) {
  const c = useCaratteri()
  const parola = (testo || '').trim().split(/\s+/)[0]?.slice(0, 9) || 'Title'
  return (
    <div className="look" onMouseLeave={() => onBozza?.(null)}>
      {(c?.stili || []).map((s) => (
        <button key={s.id} type="button" title={s.nome} aria-label={`Title style ${s.nome}`}
          onMouseEnter={() => onBozza?.(vestito(s, corpo))} onClick={() => onScegli(s.id)}>
          <Anteprima stile={s}>{parola}</Anteprima></button>
      ))}
    </div>
  )
}
