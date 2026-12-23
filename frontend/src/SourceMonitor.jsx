import React, { useEffect, useRef, useState } from 'react'
import { api } from './api.js'
import Icon from './Icons.jsx'
import { fmt } from './util.js'

/**
 * Monitor sorgente: guarda un file senza metterlo in timeline, segna
 * attacco e stacco, poi inserisce (o trascina) solo quel pezzo.
 */
export default function SourceMonitor({ media, tracks, run, setError, playhead, onClose, comandi }) {
  const ref = useRef(null)
  const [t, setT] = useState(0)
  const [dur, setDur] = useState(media?.duration || 0)
  const [mark, setMark] = useState({ in: 0, out: media?.duration || 0 })
  const [playing, setPlaying] = useState(false)

  useEffect(() => {
    setMark({ in: 0, out: media?.duration || 0 })
    setDur(media?.duration || 0)
    setT(0)
  }, [media?.id])

  // le stesse scorciatoie del monitor del programma, quando si guarda la sorgente
  useEffect(() => {
    if (!comandi) return undefined
    const passo = 1 / (media?.fps || 30)
    const fn = {
      play: () => suona(), avanti: () => ref.current?.play?.(), ferma: () => ref.current?.pause?.(),
      indietro: () => vai(tempo() - 1),
      'fotogramma-': () => vai(tempo() - passo), 'fotogramma+': () => vai(tempo() + passo),
      'secondo-': () => vai(tempo() - 1), 'secondo+': () => vai(tempo() + 1),
      inizio: () => vai(0), fine: () => vai(dur),
      'segna-in': () => segna('in'), 'segna-out': () => segna('out'),
      'vai-in': () => vai(mark.in), 'vai-out': () => vai(mark.out),
      'togli-tratto': () => setMark({ in: 0, out: dur }),
    }
    comandi.current = (id) => { if (!fn[id]) return false; fn[id](); return true }
    return () => { comandi.current = null }
  })

  if (!media) return null

  const immagine = media.kind === 'image'
  const tempo = () => ref.current?.currentTime ?? t
  const suona = () => {
    const v = ref.current
    if (v?.play) { if (v.paused) v.play().catch((e) => setError(e.message)); else v.pause() }
  }
  const segna = (lato) => {
    const x = tempo()
    setMark((m) => (lato === 'in'
      ? { in: x, out: x < m.out - 0.05 ? m.out : dur }
      : { in: x > m.in + 0.05 ? m.in : 0, out: x }))
  }
  const vai = (v) => { ref.current?.pause?.(); seek(v) }

  const seek = (v) => {
    const x = Math.max(0, Math.min(v, dur))
    setT(x)
    if (ref.current && !immagine) ref.current.currentTime = x
  }

  // una foto non ha durata: entra per cinque secondi, come dal pannello media
  const len = immagine ? 5 : Math.max(0.05, mark.out - mark.in)
  const insert = (start) =>
    run('add_clip', {
      media_id: media.id, start, in_: mark.in, duration: len, audio_collegato: true,
      track_id: tracks.find((tr) => tr.kind === (media.kind === 'audio' ? 'audio' : 'video'))?.id,
    }).catch((e) => setError(e.message))

  return (
    <div className="source">
      <div className="preview">
        {/* una foto dentro <video> restava un riquadro vuoto */}
        {immagine ? <img src={api.streamUrl(media.id, media)} alt={media.name} /> : <video
          ref={ref} src={api.streamUrl(media.id, media)} controls={false}
          onLoadedMetadata={(e) => setDur(e.target.duration || media.duration || 0)}
          onTimeUpdate={(e) => setT(e.target.currentTime)}
          onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
          onError={() => setError(`${media.name}: the browser cannot play this file, make its proxy first`)}
        />}
        <div className="badge">Source · {media.name}</div>
        <div className="badge tc" style={{ left: 'auto', right: 12 }}>{fmt(t)} / {fmt(dur)}</div>
      </div>

      <div className="srcbar">
        <button className="icon" title="Play / pause (space)" disabled={immagine} onClick={suona}>
          <Icon name={playing ? 'pausa' : 'play'} size={17} /></button>
        <input
          type="range" min="0" max={Math.max(0.1, dur)} step="0.01" value={t}
          onChange={(e) => seek(+e.target.value)} style={{ flex: 1 }}
        />
        <button onClick={() => segna('in')} disabled={immagine} title="Mark the in point (I)">In</button>
        <button onClick={() => segna('out')} disabled={immagine} title="Mark the out point (O)">Out</button>
        <span className="hint" style={{ fontVariantNumeric: 'tabular-nums' }}>
          {fmt(mark.in)}–{fmt(mark.out)} · {len.toFixed(2)}s
        </span>
        <button
          draggable
          onDragStart={(e) => {
            e.dataTransfer.setData('text/media', media.id)
            e.dataTransfer.setData('text/inpoint', String(mark.in))
            e.dataTransfer.setData('text/length', String(len))
          }}
          onClick={() => insert(playhead)}
          className="primary"
          title="Click: insert at the playhead · drag: pick the spot on the timeline"
        >Insert</button>
        <button className="icon" onClick={onClose} title="Close the source monitor">
          <Icon name="chiudi" />
        </button>
      </div>
    </div>
  )
}
