import React, { useEffect, useRef, useState } from 'react'
import Icon from './Icons.jsx'
import { timecode } from './util.js'

/** I colori fra cui scegliere (versions.COLORI): il nome si legge, il valore va nel progetto. */
export const COLORI = [['Yellow', '#FFC107'], ['Red', '#E5534B'], ['Orange', '#F08A3C'], ['Green', '#57AB5A'],
  ['Blue', '#4F9CF0'], ['Purple', '#A371F7'], ['White', '#E6E6E6']]

export function Colori({ valore, onScegli }) {
  return (
    <span className="mk-colori">
      {COLORI.map(([nome, c]) => (
        <button key={c} title={nome} aria-label={`${nome} marker`} style={{ background: c }}
          className={c.toLowerCase() === (valore || '').toLowerCase() ? 'on' : ''} onClick={() => onScegli(c)} />
      ))}
    </span>
  )
}

/**
 * I marker del progetto in elenco: clic e la testina ci va, la nota si scrive
 * qui accanto, il colore si cambia sul pallino. Prima c'erano solo puntini sul
 * righello e la nota si leggeva una alla volta.
 */
export default function ElencoMarker({ project, playhead, seek, run, setError, onAggiungi }) {
  const [filtro, setFiltro] = useState(null)
  const [colori, setColori] = useState(null)    // marker di cui si sceglie il colore
  const tutti = project?.markers || []
  const fps = project?.settings?.fps || 30
  const presenti = COLORI.filter(([, c]) => tutti.some((m) => (m.color || '').toLowerCase() === c.toLowerCase()))
  const visti = filtro ? tutti.filter((m) => (m.color || '').toLowerCase() === filtro.toLowerCase()) : tutti
  // l'ultimo marker passato dalla testina
  const ora = [...tutti].reverse().find((m) => m.t <= playhead + 0.02)?.id
  const cambia = (id, patch) => run('set_marker', { marker_id: id, ...patch }).catch((e) => setError(e.message))
  useEffect(() => { if (filtro && !presenti.some(([, c]) => c === filtro)) setFiltro(null) }, [filtro, presenti])

  return (
    <div className="side mk">
      <div className="barra-pannello">
        <button disabled={!project} title="Add a marker at the playhead (M)" onClick={onAggiungi}>
          <Icon name="piu" size={13} />Add at the playhead</button>
        <span className="spacer" />
        {presenti.length > 1 && presenti.map(([nome, c]) => (
          <button key={c} className={`mk-filtro ${filtro === c ? 'on' : ''}`} title={`Only ${nome.toLowerCase()}`} aria-label={`Only ${nome.toLowerCase()}`}
            aria-pressed={filtro === c} onClick={() => setFiltro(filtro === c ? null : c)}><i style={{ background: c }} /></button>
        ))}
      </div>
      <div className="mk-elenco">
        {visti.map((m) => (
          <div key={m.id} className={`mk-riga ${ora === m.id ? 'ora' : ''}`}>
            <button className="mk-colore" title="Change the colour" aria-label="Change the colour" style={{ background: m.color }}
              onClick={() => setColori(colori === m.id ? null : m.id)} />
            <button className="ghost mk-tempo" title="Go to this marker" onClick={() => seek(m.t)}>{timecode(m.t, fps)}</button>
            <Nota valore={m.note} onSalva={(note) => cambia(m.id, { note })} />
            <button className="icon sm danger" title="Delete the marker"
              onClick={() => run('remove_marker', { marker_id: m.id }).catch((e) => setError(e.message))}><Icon name="cestino" size={13} /></button>
            {colori === m.id && <Colori valore={m.color} onScegli={(color) => { setColori(null); cambia(m.id, { color }) }} />}
          </div>
        ))}
        {!tutti.length && (
          <div className="vuoto">No markers yet. Press M to drop one at the playhead, even while playing;
            press M again on it to write a note.</div>
        )}
      </div>
    </div>
  )
}

function Nota({ valore, onSalva }) {
  const [bozza, setBozza] = useState(valore || '')
  const campo = useRef(null)
  useEffect(() => { setBozza(valore || '') }, [valore])
  return (
    <input ref={campo} value={bozza} placeholder="Note" aria-label="marker note" onChange={(e) => setBozza(e.target.value)}
      onBlur={() => { if (bozza !== (valore || '')) onSalva(bozza) }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') campo.current.blur()
        if (e.key === 'Escape') { setBozza(valore || ''); e.stopPropagation() }
      }} />
  )
}
