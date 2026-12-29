/**
 * I segni messi sul video per l'assistente: punti, riquadri, elementi.
 *
 * Funzioni pure. Un segno e' un riferimento della chat con x/y (e w/h) in
 * frazioni del quadro, piu' la clip che sta sotto (`id`) e i secondi dal suo
 * inizio (`dt`): spostando la clip il segno la segue. Il motore fa lo stesso
 * conto in indicazioni.py.
 */
import { pieno } from './tela.js'
import { findClip } from './util.js'

export const eSegno = (r) => r?.kind === 'point' || r?.kind === 'area'

const tondo = (v, n = 4) => Math.round(v * 10 ** n) / 10 ** n
const stretto = (v) => Math.max(0, Math.min(1, v))

/** L'istante in timeline di un riferimento, dopo gli spostamenti della sua clip. */
export function tempoRif(r, project) {
  if (r.kind === 'range') return Math.min(r.a, r.b)
  const c = r.id ? findClip(project, r.id) : null
  if (c && r.dt != null) return c.start + Math.min(Math.max(0, r.dt), Math.max(0, c.duration - 0.02))
  return r.kind === 'clip' ? c?.start ?? 0 : r.t ?? 0
}

/** Dove e quando: la clip sotto il segno, se c'e', e l'istante. */
const ancora = (clip, t) => ({ t: tondo(t, 3), ...(clip ? { id: clip.id, dt: tondo(Math.max(0, t - clip.start), 3) } : {}) })

/** Da due punti del quadro (pixel di progetto dal centro) al segno: vicini sono un punto, lontani un riquadro. */
export function segnoDa(a, b, clip, t, canvas, soglia = 0) {
  const fx = (p) => stretto(p.x / canvas.w + 0.5), fy = (p) => stretto(p.y / canvas.h + 0.5)
  const w = Math.abs(fx(a) - fx(b)), h = Math.abs(fy(a) - fy(b))
  if (!b || w * canvas.w < soglia || h * canvas.h < soglia) return { kind: 'point', ...ancora(clip, t), x: tondo(fx(a)), y: tondo(fy(a)) }
  return { kind: 'area', ...ancora(clip, t), x: tondo(Math.min(fx(a), fx(b))), y: tondo(Math.min(fy(a), fy(b))), w: tondo(w), h: tondo(h) }
}

/** Il rettangolo dritto che contiene un elemento, anche ruotato, in frazioni del quadro. */
export function ingombro(f, canvas) {
  const a = f.rot * Math.PI / 180
  const w = Math.abs(f.w * Math.cos(a)) + Math.abs(f.h * Math.sin(a))
  const h = Math.abs(f.w * Math.sin(a)) + Math.abs(f.h * Math.cos(a))
  const x0 = stretto((f.cx - w / 2) / canvas.w + 0.5), x1 = stretto((f.cx + w / 2) / canvas.w + 0.5)
  const y0 = stretto((f.cy - h / 2) / canvas.h + 0.5), y1 = stretto((f.cy + h / 2) / canvas.h + 0.5)
  return { x: tondo(x0), y: tondo(y0), w: tondo(x1 - x0), h: tondo(y1 - y0) }
}

/**
 * L'elemento scelto sul monitor come riferimento. Di una ripresa a tutto quadro
 * conta dove si e' premuto: "questo" e' la cosa sotto il dito, non la clip.
 */
export function rifElemento({ clip, f }, punto, t, canvas) {
  if (!pieno(f, canvas)) return { kind: 'area', elemento: true, ...ancora(clip, t), ...ingombro(f, canvas) }
  if (punto) return segnoDa(punto, punto, clip, t, canvas, 1)
  return { kind: 'clip', ...ancora(clip, t) }
}

/** I segni di ogni clip, per disegnarli in timeline: {id: [{n, dt, nota}]}. */
export function segniPerClip(refs) {
  const out = {}
  refs.forEach((r, i) => { if (eSegno(r) && r.id) (out[r.id] ||= []).push({ n: i + 1, dt: r.dt || 0, nota: r.nota || '' }) })
  return out
}
