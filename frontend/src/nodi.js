/**
 * Il fotogramma sotto la testina come grafo di nodi: sorgenti, effetti,
 * posizione, fusioni, uscita. Non e' un altro documento: ogni nodo e' una clip o
 * un effetto del progetto, e ogni gesto sul grafo diventa una operazione dello
 * Store. Funzioni pure: qui si decide dove sta un nodo e cosa vuol dire
 * lasciarlo su un filo, il disegno e' in Nodi.jsx.
 *
 * `vista` e' il nome del punto per il server (nodi.py): cosa esce da li'.
 */
import { isKf } from './util.js'

export const NODO = { w: 124, h: 92, dx: 44, dy: 38 }
const GRAFICA = new Set(['text', 'color', 'html'])
const NOMI = { media: 'Media in', text: 'Text', color: 'Background', html: 'Graphic' }

/** Le clip che fanno l'immagine all'istante t, dal fondo in su: stesso ordine di graph.build_video. */
export const strati = (project, t) => {
  const video = (project?.tracks || []).filter((x) => x.kind === 'video')
  const solo = video.some((x) => x.solo)
  return video.flatMap((track, z) => (track.hidden || (solo && !track.solo) ? [] : track.clips
    .filter((c) => c.enabled !== false && t >= c.start - 1e-6 && t < c.end - 1e-6).map((clip) => ({ clip, z }))))
    .sort((a, b) => a.z - b.z || GRAFICA.has(a.clip.type) - GRAFICA.has(b.clip.type) || b.clip.start - a.clip.start)
    .map((s) => s.clip)
}

const neutra = (c) => {
  const tr = c.transform || {}
  return ['x', 'y', 'rotation'].every((k) => !isKf(tr[k]) && !Number(tr[k] || 0))
    && ['scale', 'opacity'].every((k) => !isKf(tr[k]) && Number(tr[k] ?? 1) === 1)
}

/** `catalogo`: gli effetti del backend; quelli audio non stanno in un grafo di immagini. */
export function grafo(project, t, catalogo) {
  const spec = Object.fromEntries((catalogo || []).map((e) => [e.name, e]))
  const nodi = [], fili = []
  if (!project) return { nodi, fili, largo: 0, alto: 0 }
  const effetti = (lista) => (lista || []).map((e, i) => ({ ...e, i })).filter((e) => spec[e.type]?.kind === 'video')
  const metti = (n) => { nodi.push(n); return n }
  const collega = (da, a, punto) => fili.push({ id: `${da.id}>${a.id}`, da: da.id, a: a.id, punto })
  const diEffetto = (clip, e, vista) => ({ id: `e:${clip || 'master'}:${e.i}`, tipo: 'effetto', clip, indice: e.i, effetto: e.type,
    nome: spec[e.type].label, spento: e.enabled === false, maschera: e.mask?.shape || null, dose: e.mix ?? 1, vista })

  let ultimo = null        // la fine del tronco, da cui si continua
  let col = 0
  const occupate = []      // per ogni riga sotto il tronco, l'ultima colonna presa
  const avanti = (n, punto) => { n.col = col++; n.riga = 0; if (ultimo) collega(ultimo, n, punto); ultimo = metti(n); return n }

  for (const c of strati(project, t)) {
    const fx = effetti(c.effects)
    if (c.type === 'adjust') {
      if (!fx.length) avanti({ id: `r:${c.id}`, tipo: 'regolazione', clip: c.id, nome: c.name || 'Adjustment', vista: `m:${c.id}` }, { clip: c.id, indice: 0 })
      for (const e of fx) avanti({ ...diEffetto(c.id, e, `m:${c.id}:${e.i + 1}`), livello: true }, { clip: c.id, indice: e.i })
      continue
    }
    const catena = [
      { id: `s:${c.id}`, tipo: 'sorgente', clip: c.id, genere: c.type, nome: c.name || NOMI[c.type] || c.type, vista: `c:${c.id}:0` },
      ...fx.map((e) => diEffetto(c.id, e, `c:${c.id}:${e.i + 1}`)),
      { id: `t:${c.id}`, tipo: 'posizione', clip: c.id, nome: 'Transform', neutro: neutra(c), vista: `t:${c.id}` },
    ]
    const punti = [null, ...fx.map((e) => ({ clip: c.id, indice: e.i })), { clip: c.id, indice: (c.effects || []).length }]
    if (!ultimo) { catena.forEach((n, i) => avanti(n, punti[i])); continue }
    // uno strato in piu' corre sotto il tronco e ci sale dentro con una fusione
    const m = Math.max(col, catena.length - 1)
    const inizio = m - catena.length + 1
    let riga = 1
    while ((occupate[riga] ?? -1) >= inizio) riga++
    for (let r = 1; r <= riga; r++) occupate[r] = m
    catena.forEach((n, i) => { n.col = inizio + i; n.riga = riga; metti(n); if (i) collega(catena[i - 1], n, punti[i]) })
    col = m
    const f = avanti({ id: `m:${c.id}`, tipo: 'fusione', clip: c.id, nome: 'Merge', modo: c.blend || 'normal', vista: `m:${c.id}` }, null)
    collega(catena[catena.length - 1], f, null)
    fili[fili.length - 1].sale = true
  }
  if (!ultimo) return { nodi, fili, largo: 0, alto: 0 }
  const master = project.master?.effects || []
  for (const e of effetti(master)) avanti(diEffetto(null, e, `u:${e.i + 1}`), { clip: null, indice: e.i })
  avanti({ id: 'uscita', tipo: 'uscita', clip: null, nome: 'Media out', vista: `u:${master.length}` }, { clip: null, indice: master.length })

  for (const n of nodi) { n.x = n.col * (NODO.w + NODO.dx); n.y = n.riga * (NODO.h + NODO.dy) }
  const di = Object.fromEntries(nodi.map((n) => [n.id, n]))
  for (const f of fili) {
    const a = di[f.da], b = di[f.a]
    f.punti = f.sale
      ? [[a.x + NODO.w / 2, a.y], [b.x + NODO.w / 2, b.y + NODO.h]]
      : [[a.x + NODO.w, a.y + NODO.h / 2], [b.x, b.y + NODO.h / 2]]
  }
  return { nodi, fili, largo: Math.max(...nodi.map((n) => n.x)) + NODO.w, alto: Math.max(...nodi.map((n) => n.y)) + NODO.h }
}

/** Dove finisce un effetto aggiunto "dopo" questo nodo; null = in fondo alla catena scelta. */
export const dopoDi = (n) => (!n ? null
  : n.tipo === 'effetto' ? { clip: n.clip, indice: n.indice + 1 }
    : n.tipo === 'sorgente' ? { clip: n.clip, indice: 0 }
      : { clip: n.clip, indice: null })

/** Il filo piu' vicino al punto su cui si puo' lasciare qualcosa, entro `soglia`. */
export function filoVicino(g, x, y, soglia = 40) {
  let meglio = null
  for (const f of g.fili) {
    if (!f.punto) continue
    const [[x0, y0], [x1, y1]] = f.punti
    const l = (x1 - x0) ** 2 + (y1 - y0) ** 2 || 1
    const q = Math.max(0, Math.min(1, ((x - x0) * (x1 - x0) + (y - y0) * (y1 - y0)) / l))
    const d = Math.hypot(x - x0 - q * (x1 - x0), y - y0 - q * (y1 - y0))
    if (d <= soglia && (!meglio || d < meglio.d)) meglio = { d, f }
  }
  return meglio?.f || null
}

export const nodoSotto = (g, x, y) => g.nodi.find((n) => x >= n.x && x <= n.x + NODO.w && y >= n.y && y <= n.y + NODO.h) || null

/** L'operazione che porta l'effetto `n` sul filo `punto`; null se resterebbe dov'e'. */
export function mossa(n, punto) {
  if (n?.tipo !== 'effetto' || !punto) return null
  if (n.clip === punto.clip) {
    const to = punto.indice > n.indice ? punto.indice - 1 : punto.indice
    return to === n.indice ? null : { op: 'move_effect', args: { clip_id: n.clip, index: n.indice, to }, poi: { clip: n.clip, indice: to } }
  }
  return { op: 'transfer_effect', args: { clip_id: n.clip, index: n.indice, to_clip: punto.clip, to: punto.indice },
    poi: { clip: punto.clip, indice: punto.indice } }
}

/** Maschera nuova: al centro, grande quanto basta per vederla e prenderla. */
export const mascheraNuova = (shape, canvas) => {
  const w = Math.round(canvas.w * 0.4), h = Math.round(canvas.h * 0.5)
  return { shape, x: Math.round((canvas.w - w) / 2), y: Math.round((canvas.h - h) / 2), w, h }
}
