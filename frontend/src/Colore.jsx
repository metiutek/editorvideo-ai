import React from 'react'
import Icon from './Icons.jsx'
import { Effects } from './Inspector.jsx'
import { misure } from './tela.js'

/**
 * Il pannello della pagina Color: la correzione della clip scelta o, se non ce
 * n'e' una, di quella sotto la testina. Scorrendo il montaggio si corregge cio'
 * che si vede, senza dover tornare a selezionare ogni volta.
 */
export default function Colore({ project, clip, tutto, setTutto, effects, playhead, run, setError, onProva }) {
  const call = (op, args) => run(op, args).catch((e) => setError(e.message))
  if (!project) return <div className="inspector" />
  const lista = tutto ? project.master.effects.map((e, i) => ({ ...e, i })) : clip?.effects || []
  const ha = lista.some((e) => e.type === 'grade')
  const bersaglio = tutto ? null : clip?.id
  return (
    <div className="inspector pagina-colore">
      <div className="clip-testa">
        <i className={`tinta ${tutto ? '' : clip?.type || ''}`} />
        <b>{tutto ? 'The whole video' : clip?.name || clip?.type || 'No clip here'}</b>
        <span className="spacer" />
        <button className={`chip ${tutto ? '' : 'on'}`} aria-pressed={!tutto} onClick={() => setTutto(false)}>Clip</button>
        <button className={`chip ${tutto ? 'on' : ''}`} aria-pressed={tutto} onClick={() => setTutto(true)}>Whole video</button>
      </div>
      {!tutto && !clip ? (
        <div className="group avvio hint">Move the playhead over a clip to grade it.</div>
      ) : (<>
        {!ha && (
          <div className="group avvio">
            <button className="primary largo" onClick={() => call('add_effect', { clip_id: bersaglio, effect: 'grade' })}>
              <Icon name="grade" size={14} />Start grading</button>
            <div className="hint">Wheels, curves, one colour or one area only. Or pick a look on the left.</div>
          </div>
        )}
        <Effects key={bersaglio || 'master'} target={bersaglio} list={lista} effects={effects} solo="video"
          clipTime={tutto || !clip ? 0 : Math.max(0, playhead - clip.start)} call={call} onProva={onProva}
          canvas={misure(project)} ha={{ video: true, audio: false }} />
      </>)}
    </div>
  )
}
