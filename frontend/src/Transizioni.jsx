import React from 'react'

export function destinazione(project, clip) {
  const clips = project?.tracks.find(t => t.clips.some(c => c.id === clip.id))?.clips || []
  if (clip.crossfade_to) return clips.find(c => c.id === clip.crossfade_to)
  return clips.find(c => c.id !== clip.id && c.start > clip.start && Math.abs(c.start - clip.end) < 0.001)
}

export function transizione(call, clip, next, type, duration) {
  if (next && (duration > 0 || clip.crossfade_to)) {
    return call('crossfade', { clip_a: clip.id, clip_b: next.id, type, duration })
  }
  return call('set_transition', { clip_id: clip.id, type, duration })
}

const direzioni = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] }

// A è la clip uscente. La tendina la ritaglia, lo scorrimento la sposta.
export function Miniatura({ tipo, durata }) {
  const [modo, verso] = tipo.split('_')
  const [x, y] = direzioni[verso] || [0, 0]
  const bordo = [y, -x, -y, x].map(n => n > 0 ? '100%' : '0%').join(' ')
  const stile = { '--tempo': Math.max(0.35, durata || 1) + 's',
    '--uscita': modo === 'slide' ? `translate(${100*x}%, ${100*y}%)` : 'none',
    '--taglio': modo === 'wipe' ? `inset(${bordo})` : modo === 'iris' ? 'circle(0%)' : 'none',
    '--inizio': modo === 'iris' ? 'circle(75%)' : 'inset(0%)',
    '--opacita': modo === 'dissolve' ? 0 : 1 }
  return (
    <span aria-hidden="true" className="mini-trans" style={stile}>
      <b><svg width="36" height="18" viewBox="0 0 36 18" fill="currentColor">
        <circle cx="27" cy="5" r="2.5" />
        <path d="M0 13 9 4 18 13 22 9 29 15 36 10V18H0Z" />
      </svg></b>
      <b><svg width="36" height="18" viewBox="0 0 36 18" fill="currentColor">
        <circle cx="8" cy="5" r="2.5" />
        <path d="M0 16 11 10 16 13 26 3 36 14V18H0Z" />
      </svg></b>
    </span>
  )
}
