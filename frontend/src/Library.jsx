import React, { useEffect, useMemo, useRef, useState } from 'react'
import { api } from './api.js'
import Icon from './Icons.jsx'
import { Miniatura } from './Transizioni.jsx'
import { Anteprima } from './Caratteri.jsx'
import { useCaratteri } from './caratteri.js'
import { PARTICELLE } from './Particelle.jsx'
import { corrisponde, perCategoria } from './effetti.js'
import { Figura } from './Tessera.jsx'
import { CHIAVI } from './Chiave.jsx'

const maiuscola = (s) => s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ')
// le frecce dei nomi del backend ("Wipe ▸") diventano parole: si leggono e si cercano
const FRECCE = { '▸': 'right', '◂': 'left', '▾': 'down', '▴': 'up' }
const inParole = (s) => s.replace(/[▸◂▾▴]/g, (f) => FRECCE[f])

const scegliGruppi = (gruppi, nomi) => (nomi ? nomi.map((n) => gruppi.find(([g]) => g === n)).filter(Boolean) : gruppi)

const leggiCartella = () => { try { return localStorage.getItem('vedit.cartella') } catch { return null } }

/**
 * Browser degli effetti: una cartella alla volta (effetti, look, transizioni,
 * titoli, particelle, audio), ogni voce e' l'immagine di cio' che fa, e la
 * ricerca attraversa tutte le cartelle.
 *
 * Passandoci sopra il monitor mostra il risultato senza toccare il progetto, un
 * clic applica, il trascinamento lascia la voce sulla clip. In fondo sta la
 * descrizione della voce indicata, che cosi' non occupa due righe per ognuna
 * delle cento in elenco. I comandi di cio' che si mette stanno nell'inspector.
 */
export default function Library({
  library, blocks, effects, clip, onPreset, onEffect, onTransition, onBlock, onTitolo, onParticelle, onSuMisura, setError, onProva, cartelle = null, soloGruppi = null,
}) {
  const [q, setQ] = useState('')
  const [voluta, setVoluta] = useState(leggiCartella)
  const aperta = !cartelle ? voluta || 'Effects' : cartelle.includes(voluta) ? voluta : cartelle[0]
  const [scelta, setScelta] = useState(null)   // chiave della voce
  const caratteri = useCaratteri()
  const [mie, setMie] = useState([])           // particelle salvate da chi monta

  // si rileggono aprendo la cartella: quelle create dall'agente compaiono da sole
  const generatori = aperta === 'Particles' || !!q
  useEffect(() => {
    if (generatori) api.particelle().then((r) => setMie(r.personali || [])).catch(() => {})
  }, [generatori])

  const albero = useMemo(() => {
    const fx = (kind) => perCategoria(effects, kind).map(([g, l]) => [g, l.map((e) => (
      { tipo: 'effect', id: e.name, nome: e.label, desc: e.desc, kind, icona: e.name }))])
    const preset = (tab, tipo) => {
      const gruppi = new Map()
      for (const p of library?.[tab] || []) {
        if (!gruppi.has(p.group)) gruppi.set(p.group, [])
        gruppi.get(p.group).push({ tipo, id: p.id, nome: inParole(p.name), desc: p.desc, durata: p.duration, kind: tab, icona: p.id })
      }
      return [...gruppi]
    }
    const blocchi = new Map()
    for (const b of blocks || []) {
      const g = maiuscola(b.categoria)
      if (!blocchi.has(g)) blocchi.set(g, [])
      blocchi.get(g).push({ tipo: 'block', id: b.id, nome: maiuscola(b.id), desc: b.descrizione, blocco: b, icona: 'testo' })
    }
    const particelle = (l, mia) => l.map(([id, nome]) => ({ tipo: 'particles', id, nome: maiuscola(nome), icona: 'grain', mia,
      desc: 'Animated particles on a transparent clip, added at the playhead.' }))
    return [
      ['Effects', fx('video')],
      ['Looks', preset('video', 'preset')],
      ['Transitions', preset('transitions', 'transition')],
      ['Titles', [['Title styles', (caratteri?.stili || []).map((s) => ({ tipo: 'title', id: s.id, nome: s.nome, stile: s, icona: 'testo',
        desc: `${s.campi.font}. Adds a title at the playhead, or dresses the selected one.` }))], ...blocchi]],
      ['Particles', [['Particles', [...particelle(PARTICELLE),
        { tipo: 'custom', id: '__nuove', nome: 'Custom particles…', icona: 'piu', desc: 'Design your own shape, motion and colours.' }]],
      ...(mie.length ? [['Saved by you', particelle(mie.map((p) => [p.id, p.nome]), true)]] : [])]],
      ['Audio', [...preset('audio', 'preset').map(([, l]) => l).flat().reduce((g, v) => { g[0][1].push(v); return g }, [['Ready to use', []]]), ...fx('audio')]],
    ].filter(([nome]) => !cartelle || cartelle.includes(nome)).map(([nome, gruppi]) => [nome, scegliGruppi(gruppi, soloGruppi?.[nome])
      .map(([g, l]) => [g, q ? l.filter((v) => corrisponde(q, v.nome, v.desc, g, nome)) : l])
      .filter(([, l]) => l.length)])
      .filter(([, gruppi]) => gruppi.length)
  }, [library, blocks, effects, caratteri, mie, q, cartelle, soloGruppi])

  const chiave = (v) => `${v.tipo}:${v.kind || ''}:${v.id}`
  const voce = useMemo(() => {
    for (const [, gruppi] of albero) for (const [, l] of gruppi) for (const v of l) if (chiave(v) === scelta) return v
    return null
  }, [albero, scelta])

  const lista = useRef(null)
  const apri = (nome) => {
    setQ('')
    setVoluta(nome)
    try { localStorage.setItem('vedit.cartella', nome) } catch { /* solo questa sessione */ }
    if (lista.current) lista.current.scrollTop = 0
  }
  const nomi = cartelle || ['Effects', 'Looks', 'Transitions', 'Titles', 'Particles', 'Audio']

  /** Quello che il monitor puo' mostrare in un fotogramma fermo: suoni e passaggi no. */
  const prova = (v) => {
    if (v?.tipo === 'effect' && v.kind === 'video') return { effect: v.id, label: v.nome }
    if (v?.tipo === 'preset' && v.kind === 'video' && clip) return { preset: v.id, label: v.nome }
    return null
  }
  const scegli = (v) => setScelta(chiave(v))
  const applica = (v) => {
    onProva?.(null)
    if (v.tipo === 'effect') { onEffect(v.id, clip?.id ?? null); return }
    if (v.tipo === 'particles') { onParticelle(v.id); return }
    if (v.tipo === 'custom') { onSuMisura(); return }
    if (v.tipo === 'title') { onTitolo?.(v.id); return }
    if (v.tipo === 'block') { onBlock?.(v.id); return }
    if (v.tipo === 'transition') { onTransition(v.id, v.durata); return }
    // senza clip selezionata i look video vanno sul master, cioe' su tutto il video
    if (!clip && v.kind === 'audio') { setError('Select the audio clip to apply it to'); return }
    onPreset(v.id, clip?.id ?? null)
  }

  const dove = !voce ? '' : voce.tipo === 'title' ? (clip?.type === 'text' ? `On ${clip.name || clip.id}` : 'Goes on a track above, at the playhead') : ['block', 'particles'].includes(voce.tipo) ? 'Goes on a track above, at the playhead'
    : voce.tipo === 'custom' ? '' : clip ? (voce.tipo === 'transition' ? `At the end of ${clip.name || clip.id}` : `On ${clip.name || clip.id}`)
      : voce.tipo === 'transition' || (voce.tipo === 'preset' && voce.kind === 'audio') ? (voce.tipo === 'transition' ? 'At the end of the clip under the playhead' : 'No clip selected') : CHIAVI.includes(voce.id) ? 'On the clip under the playhead' : 'On the whole video'

  return (
    <div className="side effetti">
      <div className="barra-pannello">
        <div className="campo-cerca">
          <Icon name="cerca" size={13} />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search"
            aria-label="Search effects" onKeyDown={(e) => e.key === 'Escape' && setQ('')} />
        </div>
      </div>
      {nomi.length > 1 && (
        <div className="cartelle" role="tablist" aria-label="Kind">
          {nomi.map((n) => (
            <button key={n} role="tab" aria-selected={!q && aperta === n} className={`chip ${!q && aperta === n ? 'on' : ''}`} onClick={() => apri(n)}>{n}</button>
          ))}
        </div>
      )}

      <div className="albero" ref={lista} onMouseLeave={() => onProva?.(null)}>
        {albero.map(([nome, gruppi]) => {
          if (!q && nome !== aperta) return null
          return (
            <section key={nome}>
              {gruppi.map(([g, lista]) => (
                <div key={g}>
                  <div className="albero-gruppo">{q ? `${nome} · ${g}` : g}</div>
                  <div className="tessere">{lista.map((v) => {
                    const k = chiave(v)
                    const trascina = { effect: 'text/effect', preset: 'text/preset', transition: 'text/transition' }[v.tipo]
                    return (
                      <div key={k} className={`tessera preset ${k === scelta ? 'on' : ''}`} data-voce={k} tabIndex={0}
                        role="button" title={v.desc || v.nome} draggable={!!trascina}
                        onDragStart={(e) => {
                          onProva?.(null)
                          e.dataTransfer.setData(trascina, v.id)
                          if (v.tipo === 'transition') e.dataTransfer.setData('text/duration', String(v.durata))
                          e.dataTransfer.effectAllowed = 'copy'
                        }}
                        // il secondo clic di chi fa doppio clic per abitudine non mette un doppione
                        onClick={(e) => { scegli(v); if (e.detail < 2) applica(v) }}
                        onKeyDown={(e) => { if (e.key === 'Enter' && !e.repeat) { e.preventDefault(); scegli(v); applica(v) } }}
                        onFocus={() => scegli(v)}
                        onMouseEnter={() => { scegli(v); onProva?.(prova(v)) }}>
                        {v.tipo === 'transition' ? <span className="tessera-figura"><Miniatura tipo={v.id} durata={v.durata} /></span>
                          : v.stile ? <span className="tessera-figura"><Anteprima stile={v.stile}>Title</Anteprima></span>
                            : <Figura tipo={v.kind === 'audio' || v.mia || v.tipo === 'custom' ? null : v.tipo} id={v.id} icona={v.icona} fallback={v.kind === 'audio' ? 'audio' : 'fx'} />}
                        <span className="pname">{v.nome}</span>
                      </div>
                    )
                  })}</div>
                </div>
              ))}
            </section>
          )
        })}
        {!albero.length && <div className="vuoto">Nothing matches “{q}”.</div>}
      </div>

      <div className="dettaglio">
        {voce ? (<>
          <div className="dettaglio-testa"><b>{voce.nome}</b></div>
          {voce.desc && <div className="hint">{voce.desc}</div>}
          {dove && <div className="hint dove">{dove}</div>}
        </>) : <div className="hint">Point to preview, click to apply, or drag onto a clip.</div>}
      </div>
    </div>
  )
}
