/**
 * Conti delle onde dell'audio: dai byte del server ai livelli, e la dinamica
 * ricalcolata nel browser mentre si trascina. Funzioni pure, senza disegno.
 */
export const FONDO = -60
const daByte = (b) => (b / 255) * -FONDO + FONDO

const byteDa = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))

/** I livelli in dB (uno ogni `passo` secondi) dal base64 del server. */
export const livelliDa = (b64) => Float32Array.from(byteDa(b64), daByte)

/** La risposta di /api/onde pronta da disegnare. */
export const decodifica = (r) => ({ ...r, prima: livelliDa(r.prima), dopo: livelliDa(r.dopo),
  spettro: r.spettro && { ...r.spettro, prima: byteDa(r.spettro.prima), dopo: byteDa(r.spettro.dopo) } })

/** Se l'istante `t` della timeline sta dentro ai dati. */
export const copre = (d, t) => !!d && t >= d.da && t < d.da + d.n * d.passo

/** Lo spettro (0..1 per banda) a `t` secondi dall'inizio dei dati, sfumato fra due istantanee. */
export function colonnaA(s, quale, t) {
  const n = s[quale].length / s.bande
  const i = Math.max(0, Math.min(n - 1, t / s.passo))
  const a = Math.floor(i), b = Math.min(n - 1, a + 1), k = i - a
  return Float32Array.from({ length: s.bande }, (_, j) => (s[quale][a * s.bande + j] * (1 - k) + s[quale][b * s.bande + j] * k) / 255)
}

/** La frequenza di ogni banda dello spettro, come spettro.frequenze. */
export const freqBanda = (i, bande) => 20 * 1000 ** (i / (bande - 1))

/** Livello in uscita (dB) per un livello in ingresso. */
export function dinamica(tipo, { soglia, rapporto }, ing) {
  if (tipo === 'limiter') return Math.min(ing, soglia)
  if (tipo === 'gate') return ing >= soglia ? ing : soglia + (ing - soglia) * rapporto
  return ing <= soglia ? ing : soglia + (ing - soglia) / rapporto
}

/**
 * L'uscita di compressore, gate e limiter sui livelli d'ingresso, con attacco e
 * rilascio: risponde al gesto. Al rilascio la sostituisce quella vera di ffmpeg.
 */
export function simula(tipo, prima, passo, { soglia, rapporto, attacco = 20, rilascio = 250, guadagno = 0 }) {
  const dopo = new Float32Array(prima.length)
  const k = (ms) => Math.exp(-passo / Math.max(0.0005, ms / 1000))
  const [ka, kr] = tipo === 'limiter' ? [k(5), k(50)] : [k(attacco), k(rilascio)]
  let g = 0
  for (let i = 0; i < prima.length; i++) {
    const vuole = dinamica(tipo, { soglia, rapporto }, prima[i]) - prima[i]
    // l'attacco e' quando l'effetto inizia a lavorare: nel gate e' quando apre
    const entra = tipo === 'gate' ? vuole > g : vuole < g
    const c = entra ? ka : kr
    g = vuole + (g - vuole) * c
    dopo[i] = Math.max(FONDO, Math.min(tipo === 'limiter' ? soglia : 12, prima[i] + g + guadagno))
  }
  return dopo
}

/** Altezza (0..1) di un livello: la radice dell'ampiezza, cosi' il piano si vede e il forte resta forte. */
export const altezza = (db) => (db <= FONDO ? 0 : Math.min(1, 10 ** (db / 40)))

/** Il livello piu' alto fra due istanti (secondi dall'inizio dei dati). */
export function picco(livelli, passo, a, b) {
  let m = FONDO
  const fine = Math.min(livelli.length, Math.max(Math.ceil(b / passo), Math.floor(a / passo) + 1))
  for (let i = Math.max(0, Math.floor(a / passo)); i < fine; i++) if (livelli[i] > m) m = livelli[i]
  return m
}
