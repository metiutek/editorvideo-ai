/**
 * Geometria del monitor: dove stanno gli elementi e cosa succede a tirarli.
 *
 * Sono funzioni pure, senza browser: un errore di conversione qui sposta il
 * riquadro rispetto all'immagine. Le misure sono pixel di progetto con l'origine
 * al centro del quadro, come `transform.x/y`.
 *
 * `rett` = {x, y, w, h}: l'elemento prima della trasformazione, x/y il suo centro.
 * `tr`   = {x, y, scale, rotation}: numeri, gia' letti alla testina.
 */
import { isKf, sampleKf } from './util.js'

const RAD = Math.PI / 180
const gira = (x, y, gradi) => {
  const c = Math.cos(gradi * RAD), s = Math.sin(gradi * RAD)
  return { x: x * c - y * s, y: x * s + y * c }
}

export const misure = (project) => {
  const [w, h] = (project?.settings?.resolution || '1920x1080').split('x').map(Number)
  return { w, h }
}

/** La trasformazione della clip all'istante t (tempo locale). */
export const trasformaA = (clip, t) => {
  const tr = clip?.transform || {}
  return {
    x: sampleKf(tr.x ?? 0, t), y: sampleKf(tr.y ?? 0, t),
    scale: sampleKf(tr.scale ?? 1, t) || 1, rotation: sampleKf(tr.rotation ?? 0, t),
  }
}

/** Dove finisce a schermo un rettangolo locale: scala e rotazione girano intorno al centro del quadro. */
export const forma = (rett, tr) => {
  const c = gira(rett.x * tr.scale, rett.y * tr.scale, tr.rotation)
  return { cx: c.x + tr.x, cy: c.y + tr.y, w: rett.w * tr.scale, h: rett.h * tr.scale, rot: tr.rotation }
}

/** Dal quadro alle coordinate dell'elemento, prima della trasformazione. */
export const versoLocale = (p, tr) => {
  const q = gira(p.x - tr.x, p.y - tr.y, -tr.rotation)
  return { x: q.x / tr.scale, y: q.y / tr.scale }
}

export const dentro = (p, f, margine = 0) => {
  const q = gira(p.x - f.cx, p.y - f.cy, -f.rot)
  return Math.abs(q.x) <= f.w / 2 + margine && Math.abs(q.y) <= f.h / 2 + margine
}

/** L'immagine dentro il quadro secondo `fit`: con contain le bande non sono la clip. */
export const rettMedia = (clip, media, canvas) => {
  const tutto = { x: 0, y: 0, w: canvas.w, h: canvas.h }
  const [w, h] = (media?.resolution || '').split('x').map(Number)
  if (!(w > 0 && h > 0)) return tutto
  if (clip.fit === 'none') return { x: 0, y: 0, w, h }
  if (clip.fit === 'cover' || clip.fit === 'stretch') return tutto
  const k = Math.min(canvas.w / w, canvas.h / h)
  return { x: 0, y: 0, w: w * k, h: h * k }
}

/** L'elemento riempie il quadro: e' lo sfondo, e un clic li' non deve spostarlo per sbaglio. */
export const pieno = (f, canvas) => f.w >= canvas.w * 0.98 && f.h >= canvas.h * 0.98

/**
 * Scala e rotazione nuove tenendo fermo il centro dell'elemento. Senza, un
 * sottopancia in basso a sinistra girava intorno al centro del quadro e
 * scappava da sotto il puntatore.
 */
export const attornoAlCentro = (rett, tr, nuovo) => {
  const f = forma(rett, tr)
  const s = nuovo.scale ?? tr.scale
  const r = nuovo.rotation ?? tr.rotation
  const c = gira(rett.x * s, rett.y * s, r)
  return { x: f.cx - c.x, y: f.cy - c.y, scale: s, rotation: r }
}

/**
 * Calamita: centro e bordi dell'elemento su centro, bordi e margine di
 * sicurezza del quadro. Torna lo scarto da aggiungere e le guide da disegnare.
 */
export const calamita = (f, canvas, soglia) => {
  const a = f.rot * RAD
  const mw = (Math.abs(f.w * Math.cos(a)) + Math.abs(f.h * Math.sin(a))) / 2
  const mh = (Math.abs(f.w * Math.sin(a)) + Math.abs(f.h * Math.cos(a))) / 2
  const asse = (c, m, lato) => {
    let meglio = null
    for (const linea of [0, -lato / 2, lato / 2, -lato * 0.45, lato * 0.45]) {
      for (const punto of linea === 0 ? [c] : [c - m, c + m]) {
        const d = linea - punto
        if (Math.abs(d) <= soglia && (!meglio || Math.abs(d) < Math.abs(meglio.d))) meglio = { d, linea }
      }
    }
    return meglio
  }
  const x = asse(f.cx, mw, canvas.w)
  const y = asse(f.cy, mh, canvas.h)
  return { dx: x?.d || 0, dy: y?.d || 0, guide: { x: x?.linea ?? null, y: y?.linea ?? null } }
}

/**
 * Il valore da salvare: su un parametro animato si scrive un keyframe alla
 * testina invece di cancellare l'animazione.
 */
export const conChiave = (vecchio, t, v) => {
  if (!isKf(vecchio)) return v
  const kf = vecchio.kf.filter((k) => Math.abs(k.t - t) > 0.02)
  const qui = vecchio.kf.find((k) => Math.abs(k.t - t) <= 0.02)
  return { ...vecchio, kf: [...kf, { ...(qui || {}), t: qui ? qui.t : Math.round(t * 1000) / 1000, v }].sort((a, b) => a.t - b.t) }
}

/** Il testo ingrandito cambia corpo, non scala: resta nitido, e bordo e riquadro lo seguono. */
export const testoScalato = (t, k) => {
  const corpo = Math.max(6, Math.min(2000, Math.round((t.font_size || 64) * k)))
  const vero = corpo / (t.font_size || 64)
  const out = { font_size: corpo }
  for (const n of ['border_width', 'box_padding', 'line_spacing', 'shadow_x', 'shadow_y']) {
    if (t[n]) out[n] = Math.round(t[n] * vero)
  }
  return out
}

/** Punto fermo del testo quando cambia corpo: il margine a cui e' allineato. */
export const ancoraTesto = (clip, canvas) => {
  const a = clip.text?.align
  return { x: a === 'left' ? -canvas.w * 0.44 : a === 'right' ? canvas.w * 0.44 : 0, y: 0 }
}

/** Effetti con un'area da tirare sul monitor: x/y dall'angolo in alto a sinistra. */
export const areeDi = (clip, t) => [...areeEffetti(clip, t), ...areeMaschere(clip, t)]

/** La forma a cui un effetto e' limitato (Effect.mask): si tira come le altre aree. */
const areeMaschere = (clip, t) => (clip?.effects || []).map((e, i) => ({ e, i: e.i ?? i })).filter(({ e }) => e.mask && e.enabled !== false)
  .map(({ e, i }) => {
    const n = (k) => Number(sampleKf(e.mask[k] ?? 0, t)) || 0
    return { i, id: `m${i}`, type: e.type, maschera: true, params: e.mask, tonda: e.mask.shape === 'ellipse', x: n('x'), y: n('y'), w: n('w'), h: n('h') }
  })

const areeEffetti = (clip, t) => (clip?.effects || []).filter((e) => e.enabled !== false
  && (/^mask_/.test(e.type) || e.type === 'crop' || (e.type === 'grade' && ['ellipse', 'rectangle'].includes(e.params?.window))))
  .map((e) => {
    const p = e.params || {}
    const n = (k, base) => Number(sampleKf(p[k] ?? base, t)) || 0
    return { i: e.i, id: `${e.i}`, type: e.type, params: p, tonda: p.window === 'ellipse',
      x: n('x', 0), y: n('y', 0), w: n('w', e.type === 'crop' ? 1920 : 300), h: n('h', e.type === 'crop' ? 1080 : 300) }
  })

/** L'area (angolo in alto a sinistra) come rettangolo locale col centro. */
export const rettArea = (a, canvas) => ({ x: a.x + a.w / 2 - canvas.w / 2, y: a.y + a.h / 2 - canvas.h / 2, w: a.w, h: a.h })

/** Sposta o ridimensiona un'area di (dx, dy) locali; l'angolo opposto resta fermo. */
export const tiraArea = (a, modo, dx, dy, canvas) => {
  let x0 = a.x, y0 = a.y, x1 = a.x + a.w, y1 = a.y + a.h
  if (modo === 'move') {
    const mx = Math.max(-x0, Math.min(canvas.w - x1, dx))
    const my = Math.max(-y0, Math.min(canvas.h - y1, dy))
    x0 += mx; x1 += mx; y0 += my; y1 += my
  } else {
    const M = 16
    if (modo.includes('l')) x0 = Math.max(0, Math.min(x1 - M, x0 + dx)); else x1 = Math.min(canvas.w, Math.max(x0 + M, x1 + dx))
    if (modo.includes('t')) y0 = Math.max(0, Math.min(y1 - M, y0 + dy)); else y1 = Math.min(canvas.h, Math.max(y0 + M, y1 + dy))
  }
  return { x: Math.round(x0), y: Math.round(y0), w: Math.round(x1 - x0), h: Math.round(y1 - y0) }
}

/** Un'area disegnata sul quadro (frazioni 0..1) nelle coordinate di un effetto della clip. */
export const areaSuClip = (area, clip, t, canvas) => {
  const tr = trasformaA(clip, t)
  const p = [[area.x, area.y], [area.x + area.w, area.y], [area.x, area.y + area.h], [area.x + area.w, area.y + area.h]]
    .map(([x, y]) => versoLocale({ x: (x - 0.5) * canvas.w, y: (y - 0.5) * canvas.h }, tr))
  const stretto = (v, max) => Math.max(0, Math.min(max, v))
  const x0 = stretto(Math.min(...p.map((q) => q.x)) + canvas.w / 2, canvas.w - 2)
  const y0 = stretto(Math.min(...p.map((q) => q.y)) + canvas.h / 2, canvas.h - 2)
  const x1 = stretto(Math.max(...p.map((q) => q.x)) + canvas.w / 2, canvas.w)
  const y1 = stretto(Math.max(...p.map((q) => q.y)) + canvas.h / 2, canvas.h)
  return { x: Math.round(x0), y: Math.round(y0), w: Math.max(2, Math.round(x1 - x0)), h: Math.max(2, Math.round(y1 - y0)) }
}

const GRAFICA = new Set(['text', 'color', 'html'])

/**
 * Le clip disegnate all'istante t, dal fondo verso l'alto: stesso ordine del
 * compilatore (graph.build_video), quindi l'ultima e' quella che si vede sopra.
 */
export const inQuadro = (project, t) => {
  const video = (project?.tracks || []).filter((x) => x.kind === 'video')
  const solo = video.some((x) => x.solo)
  return video.flatMap((track, z) => (track.hidden || (solo && !track.solo) ? [] : track.clips
    .filter((c) => c.enabled !== false && c.type !== 'adjust' && t >= c.start - 1e-6 && t < c.end - 1e-6)
    .map((clip) => ({ clip, track, z }))))
    .sort((a, b) => a.z - b.z
      || GRAFICA.has(a.clip.type) - GRAFICA.has(b.clip.type) || b.clip.start - a.clip.start)
}
