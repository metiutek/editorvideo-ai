import { useEffect, useSyncExternalStore } from 'react'
import { api } from './api.js'

/**
 * I font del progetto dentro al browser.
 *
 * Il file e' lo stesso che usa il render (fonts.py): ogni stile si carica con
 * un nome tutto suo (`vf-<id>`), quindi non si confonde con un font omonimo
 * del computer e il titolo sul monitor e' quello che esce.
 */

let elenco = null            // risposta di /api/fonts
let chiesto = null
const caricati = new Map()   // id -> 'attesa' | 'pronto' | 'rotto'
const ascoltano = new Set()
let giro = 0
const avvisa = () => { giro++; ascoltano.forEach((f) => f()) }
const ascolta = (f) => { ascoltano.add(f); return () => ascoltano.delete(f) }

export function leggiCaratteri(daCapo = false) {
  if (!chiesto || daCapo) {
    chiesto = api.caratteri().then((r) => { elenco = r; avvisa(); return r }).catch(() => { chiesto = null; return null })
  }
  return chiesto
}

/** Preferiti, recenti e predefinito: si vedono subito, il server li tiene. */
export function preferisci(campi) {
  if (elenco) { elenco = { ...elenco, preferenze: { ...elenco.preferenze, ...campi } }; avvisa() }
  api.preferenzeCaratteri(campi).catch(() => {})
}

export function useCaratteri() {
  useSyncExternalStore(ascolta, () => giro)
  useEffect(() => { leggiCaratteri() }, [])
  return elenco
}

const chiave = (s) => String(s || '').toLowerCase().replace(/[\s_-]+/g, '')

/** Lo stile con quel nome, come lo cerca il render: intero, o il peso normale della famiglia. */
export function stileDi(famiglie, nome) {
  const k = chiave(nome)
  if (!k) return null
  for (const v of famiglie || []) {
    const s = v.stili.find((x) => chiave(x.nome) === k || chiave(v.famiglia + x.stile) === k)
    if (s) return s
  }
  const f = (famiglie || []).find((v) => chiave(v.famiglia) === k)
  return f ? [...f.stili].sort((a, b) => a.corsivo - b.corsivo || Math.abs(a.peso - 400) - Math.abs(b.peso - 400)
    || !/^(regular|normal|book|roman)$/i.test(a.stile) - !/^(regular|normal|book|roman)$/i.test(b.stile))[0] : null
}

/** La famiglia a cui appartiene uno stile: le grafiche html scelgono il peso da sole. */
export const famigliaDi = (famiglie, nome) => {
  const s = stileDi(famiglie, nome)
  return (famiglie || []).find((v) => v.stili.includes(s))?.famiglia || nome
}

export function carica(id) {
  if (!id || caricati.has(id) || typeof FontFace === 'undefined') return
  caricati.set(id, 'attesa')
  new FontFace(`vf-${id}`, `url(/api/font/${id})`).load()
    .then((f) => { document.fonts.add(f); caricati.set(id, 'pronto'); avvisa() })
    .catch(() => { caricati.set(id, 'rotto'); avvisa() })
}

// lo stesso ripiego del render (graph.DEFAULT_FONTS)
export const RIPIEGO = "Arial, 'DejaVu Sans', Helvetica, sans-serif"

/** Il font-family da scrivere nello stile per un nome di font del progetto. */
export function useFamiglia(nome) {
  const c = useCaratteri()
  const s = nome ? stileDi(c?.famiglie, nome) : null
  useEffect(() => { carica(s?.id) }, [s?.id])
  return s ? `vf-${s.id}, ${RIPIEGO}` : RIPIEGO
}

/** I campi di testo di un titolo pronto; bordo e ombra crescono col corpo (fonts.stile). */
export function vestito(stile, corpo = 64) {
  const k = Math.max(0.2, corpo / 64)
  const out = { ...stile.campi }
  for (const c of ['border_width', 'shadow_x', 'shadow_y', 'box_padding']) out[c] = Math.round((out[c] || 0) * k)
  return out
}
