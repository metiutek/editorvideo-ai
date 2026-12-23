import React, { useEffect, useMemo, useState } from 'react'
import { api } from './api.js'
import Icon from './Icons.jsx'
import { PARTICELLE } from './Particelle.jsx'
import { PARAMETRI, corrisponde, perCategoria } from './effetti.js'

const maiuscola = (s) => s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ')
// le frecce dei nomi del backend ("Wipe ▸") diventano parole: si leggono e si cercano
const FRECCE = { '▸': 'right', '◂': 'left', '▾': 'down', '▴': 'up' }
const inParole = (s) => s.replace(/[▸◂▾▴]/g, (f) => FRECCE[f])

const leggiAperte = () => {
  try { return new Set(JSON.parse(localStorage.getItem('vedit.effetti')) || ['Video effects']) } catch { return new Set(['Video effects']) }
}

/**
 * Browser degli effetti: un albero solo con dentro tutto cio' che si puo'
 * applicare (effetti, look, transizioni, titoli, generatori), una riga per
 * voce e la ricerca che attraversa ogni cartella.
 *
 * Un clic sceglie e mostra il risultato sul monitor, il doppio clic o "Apply"
 * applica, il trascinamento lascia la voce sulla clip: provare non cambia mai
 * il progetto. In fondo sta la descrizione della voce scelta, che cosi' non
 * occupa due righe per ognuna delle cento in elenco.
 */
export default function Library({
  library, blocks, effects, clip, onPreset, onEffect, onTransition, onBlock, onParticelle, onSuMisura, setError, onProva, cartelle = null,
}) {
  const [q, setQ] = useState('')
  const [salvate, setAperte] = useState(leggiAperte)
  // una pagina con poche cartelle le mostra gia' aperte: lo stato salvato e' quello di Edit
  const [chiuse, setChiuse] = useState(() => new Set())
  const aperte = useMemo(() => (cartelle ? new Set(cartelle.filter((c) => !chiuse.has(c))) : salvate), [cartelle, chiuse, salvate])
  const [scelta, setScelta] = useState(null)   // chiave della voce
  const [vals, setVals] = useState({})
  const [mie, setMie] = useState([])           // particelle salvate da chi monta

  // si rileggono aprendo la cartella: quelle create dall'agente compaiono da sole
  const generatori = aperte.has('Generators') || !!q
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
    const particelle = (l) => l.map(([id, nome]) => ({ tipo: 'particles', id, nome: maiuscola(nome), icona: 'grain',
      desc: 'Animated particles on a transparent clip, added at the playhead.' }))
    return [
      ['Video effects', fx('video')],
      ['Looks', preset('video', 'preset')],
      ['Transitions', preset('transitions', 'transition')],
      ['Titles and graphics', [...blocchi]],
      ['Generators', [['Particles', [...particelle(PARTICELLE),
        { tipo: 'custom', id: '__nuove', nome: 'Custom particles…', icona: 'piu', desc: 'Design your own shape, motion and colours.' }]],
      ...(mie.length ? [['Saved by you', particelle(mie.map((p) => [p.id, p.nome]))]] : [])]],
      ['Audio effects', fx('audio')],
      ['Audio presets', preset('audio', 'preset')],
    ].filter(([nome]) => !cartelle || cartelle.includes(nome)).map(([nome, gruppi]) => [nome, gruppi
      .map(([g, l]) => [g, q ? l.filter((v) => corrisponde(q, v.nome, v.desc, g, nome)) : l])
      .filter(([, l]) => l.length)])
      .filter(([, gruppi]) => gruppi.length)
  }, [library, blocks, effects, mie, q, cartelle])

  const chiave = (v) => `${v.tipo}:${v.kind || ''}:${v.id}`
  const voce = useMemo(() => {
    for (const [, gruppi] of albero) for (const [, l] of gruppi) for (const v of l) if (chiave(v) === scelta) return v
    return null
  }, [albero, scelta])

  const apri = (nome) => (cartelle ? setChiuse : setAperte)((s) => {
    const n = new Set(s)
    if (n.has(nome)) n.delete(nome); else n.add(nome)
    if (!cartelle) try { localStorage.setItem('vedit.effetti', JSON.stringify([...n])) } catch { /* solo questa sessione */ }
    return n
  })

  /** Quello che il monitor puo' mostrare in un fotogramma fermo: suoni e passaggi no. */
  const prova = (v) => {
    if (v?.tipo === 'effect' && v.kind === 'video') return { effect: v.id, label: v.nome }
    if (v?.tipo === 'preset' && v.kind === 'video' && clip) return { preset: v.id, label: v.nome }
    return null
  }
  const scegli = (v) => {
    setScelta(chiave(v))
    if (v.blocco) setVals(Object.fromEntries(Object.entries(v.blocco.parametri).map(([k, p]) => [k, p.default])))
  }
  const applica = (v) => {
    onProva?.(null)
    if (v.tipo === 'effect') { onEffect(v.id, clip?.id ?? null); return }
    if (v.tipo === 'particles') { onParticelle(v.id); return }
    if (v.tipo === 'custom') { onSuMisura(); return }
    if (v.tipo === 'block') {
      // al server solo cio' che l'utente ha cambiato: il resto sono i default del blocco
      const cambiati = {}
      for (const [k, p] of Object.entries(v.blocco.parametri)) {
        const x = scelta === chiave(v) ? vals[k] : undefined
        if (x === p.default || x === '' || x === undefined) continue
        cambiati[k] = p.tipo === 'numero' ? Number(x) : x
      }
      onBlock?.(v.id, cambiati)
      return
    }
    if (v.tipo === 'transition') {
      if (!clip) { setError('Select a clip first: the transition goes at its end'); return }
      onTransition(v.id, v.durata)
      return
    }
    // senza clip selezionata i look video vanno sul master, cioe' su tutto il video
    if (!clip && v.kind === 'audio') { setError('Select the audio clip to apply it to'); return }
    onPreset(v.id, clip?.id ?? null)
  }

  const dove = !voce ? '' : ['block', 'particles'].includes(voce.tipo) ? 'Goes on a track above, at the playhead'
    : voce.tipo === 'custom' ? '' : clip ? (voce.tipo === 'transition' ? `At the end of ${clip.name || clip.id}` : `On ${clip.name || clip.id}`)
      : voce.tipo === 'transition' || (voce.tipo === 'preset' && voce.kind === 'audio') ? 'No clip selected' : 'On the whole video'

  return (
    <div className="side effetti">
      <div className="barra-pannello">
        <div className="campo-cerca">
          <Icon name="cerca" size={13} />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search effects, looks, titles"
            aria-label="Search effects" onKeyDown={(e) => e.key === 'Escape' && setQ('')} />
        </div>
      </div>

      <div className="albero" onMouseLeave={() => onProva?.(null)}>
        {albero.map(([nome, gruppi]) => {
          const aperta = !!q || aperte.has(nome)
          return (
            <section key={nome}>
              <button className="albero-cartella" aria-expanded={aperta} onClick={() => !q && apri(nome)}>
                <Icon name={aperta ? 'giu' : 'destra'} size={12} />{nome}
                <span className="conto">{gruppi.reduce((n, [, l]) => n + l.length, 0)}</span>
              </button>
              {aperta && gruppi.map(([g, lista]) => (
                <div key={g}>
                  <div className="albero-gruppo">{g}</div>
                  {lista.map((v) => {
                    const k = chiave(v)
                    const trascina = { effect: 'text/effect', preset: 'text/preset', transition: 'text/transition' }[v.tipo]
                    return (
                      <div key={k} className={`preset ${k === scelta ? 'on' : ''}`} data-voce={k} tabIndex={0}
                        role="button" aria-pressed={k === scelta} title={v.desc || v.nome} draggable={!!trascina}
                        onDragStart={(e) => {
                          onProva?.(null)
                          e.dataTransfer.setData(trascina, v.id)
                          if (v.tipo === 'transition') e.dataTransfer.setData('text/duration', String(v.durata))
                          e.dataTransfer.effectAllowed = 'copy'
                        }}
                        onClick={() => scegli(v)} onDoubleClick={() => applica(v)}
                        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); scegli(v); applica(v) } }}
                        onFocus={() => scegli(v)}
                        onMouseEnter={() => onProva?.(prova(v))}>
                        <Icon name={v.icona} fallback={v.kind === 'audio' ? 'audio' : 'fx'} size={14} />
                        <span className="pname">{v.nome}</span>
                      </div>
                    )
                  })}
                </div>
              ))}
            </section>
          )
        })}
        {!albero.length && <div className="vuoto">Nothing matches “{q}”.</div>}
      </div>

      <div className={`dettaglio ${voce?.blocco ? 'blockform' : ''}`}>
        {voce ? (<>
          <div className="dettaglio-testa">
            <b>{voce.nome}</b>
            <button className="primary" onClick={() => applica(voce)}>{voce.tipo === 'custom' ? 'Design' : ['block', 'particles'].includes(voce.tipo) ? 'Add' : 'Apply'}</button>
          </div>
          {voce.desc && <div className="hint">{voce.desc}</div>}
          {voce.blocco && Object.entries(voce.blocco.parametri).map(([k, p]) => (
            <label key={k} className="row campo" title={p.descrizione}>
              <span>{PARAMETRI[k] || maiuscola(k)}</span>
              {p.tipo === 'scelta' ? (
                <select value={vals[k] ?? p.default}
                  onChange={(e) => setVals((v) => ({ ...v, [k]: e.target.value }))}>
                  {p.scelte.map((c) => <option key={c} value={c}>{maiuscola(c)}</option>)}
                </select>
              ) : p.tipo === 'numero' ? (
                <input type="number" min={p.min} max={p.max} step="any" value={vals[k] ?? p.default}
                  onChange={(e) => setVals((v) => ({ ...v, [k]: e.target.value }))} />
              ) : p.tipo === 'colore' && /^#[0-9a-f]{6}$/i.test(String(vals[k] ?? p.default)) ? (
                <input type="color" value={vals[k] ?? p.default}
                  onChange={(e) => setVals((v) => ({ ...v, [k]: e.target.value }))} />
              ) : (
                <input type="text" value={vals[k] ?? p.default} placeholder={p.descrizione}
                  onChange={(e) => setVals((v) => ({ ...v, [k]: e.target.value }))} />
              )}
            </label>
          ))}
          {dove && <div className="hint dove">{dove}</div>}
        </>) : <div className="hint">Point at an item to preview it, double-click to apply it, or drag it onto a clip.</div>}
      </div>
    </div>
  )
}
