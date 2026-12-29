/**
 * Il monitor esatto dalla parte del browser.
 *
 * Il server renderizza la timeline a pezzi (monitor.py); qui i pezzi si
 * attaccano in un <video> solo con MediaSource, ognuno al suo posto: il secondo
 * 12 del video e' il secondo 12 della timeline. Play, salti e scrub sono quelli
 * nativi, senza cambi di file e senza buchi alle giunte.
 */
import { api } from './api.js'

const TIPI = { video: 'video/mp4; codecs="avc1.640033"', audio: 'audio/mp4; codecs="flac"' }
// quanto si tiene attaccato attorno alla testina: oltre, il browser rifiuta altri dati
const AVANTI = 40
const ANTICIPO = 3
const INDIETRO = 15
const LASCIA = 25          // e quanto oltre si aspetta prima di buttare via

export const sostenuto = () => {
  try { return typeof MediaSource !== 'undefined' && Object.values(TIPI).every((t) => MediaSource.isTypeSupported(t)) } catch { return false }
}

// ---- quali pezzi sono pronti sul server: lo guardano il player e la timeline ----
let quadro = { revision: null, pezzi: [], pronte: new Set(), vive: {} }
let tratti = []
const ascolti = new Set()

/** Tratti contigui gia' pronti, da disegnare sul righello: [[da, a], ...]. */
export function unisci(pezzi, pronte) {
  const out = []
  for (const [, a, b, chiave] of pezzi) {
    if (!pronte.has(chiave)) continue
    const u = out[out.length - 1]
    if (u && Math.abs(u[1] - a) < 1e-3) u[1] = b
    else out.push([a, b])
  }
  return out
}

const annuncia = () => { tratti = unisci(quadro.pezzi, quadro.pronte); for (const f of ascolti) f() }

/** Le grafiche html che al tempo t disegna il browser sopra al video: nel pezzo non ci sono. */
export function viveA(t, m = quadro) {
  const p = m.pezzi.find(([, a, b]) => t >= a - 1e-6 && t < b - 1e-6)
  return (p && m.vive?.[p[0]]) || []
}

/** Quelle di adesso e dei prossimi secondi: la pagina si carica prima che tocchi a lei. */
export const viveFra = (a, b, m = quadro) =>
  new Set(m.pezzi.filter((p) => p[2] > a && p[1] < b).flatMap((p) => m.vive?.[p[0]] || []))

/**
 * Un mp4 a frammenti letto mentre arriva. `leggi` torna i frammenti interi appena
 * completati, con la testa del file davanti: cosi' si attaccano da soli, anche se
 * nel frattempo il nastro ha ricevuto un altro pezzo.
 */
export class Frammenti {
  resto = new Uint8Array(0)
  testa = null
  parti = []

  leggi(dati) {
    const b = unisciByte([this.resto, dati])
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
    let da = 0
    let pronti = false
    while (da + 8 <= b.length) {
      let lungo = v.getUint32(da)
      if (lungo === 1) { if (da + 16 > b.length) break; lungo = Number(v.getBigUint64(da + 8)) }
      if (lungo < 8 || da + lungo > b.length) break
      const tipo = String.fromCharCode(...b.subarray(da + 4, da + 8))
      const scatola = b.slice(da, da + lungo)
      da += lungo
      if (tipo === 'moof') { this.testa ||= unisciByte(this.parti); if (!pronti) this.parti = []; this.parti.push(scatola) }
      else if (tipo === 'mdat') { this.parti.push(scatola); pronti = true }
      else if (!this.testa) this.parti.push(scatola)
    }
    this.resto = b.slice(da)
    if (!pronti) return null
    // un moof rimasto senza il suo mdat aspetta il giro dopo
    const coda = this.parti.length % 2 ? [this.parti.pop()] : []
    const out = unisciByte([this.testa, ...this.parti])
    this.parti = coda
    return out
  }
}
const unisciByte = (parti) => {
  const out = new Uint8Array(parti.reduce((n, p) => n + p.length, 0))
  let da = 0
  for (const p of parti) { out.set(p, da); da += p.length }
  return out
}

export const segui = (f) => { ascolti.add(f); return () => ascolti.delete(f) }
export const trattiPronti = () => tratti

export function nuovaMappa(m) {
  quadro = m
    ? { revision: m.revision, pezzi: m.video, vive: m.dal_vivo || {}, pronte: new Set([...m.video, ...m.audio].filter((p) => p[4]).map((p) => p[3])) }
    : { revision: null, pezzi: [], pronte: new Set(), vive: {} }
  annuncia()
}

/** Il server ha finito un pezzo (evento "monitor"). */
export function pezzoPronto(chiave) {
  if (quadro.pronte.has(chiave)) return
  quadro.pronte.add(chiave)
  annuncia()
}

/**
 * Cosa attaccare adesso, dal piu' vicino alla testina. Un pezzo non ancora
 * pronto si chiede in anticipo: il decoder può fermarsi prima del confine
 * (soprattutto per l'audio), anche se la notifica del server non è arrivata.
 */
export function daAttaccare(pezzi, tenuti, pronte, t) {
  return pezzi
    .filter(([i, a, b, chiave]) => b > t - INDIETRO && a < t + AVANTI && tenuti.get(i)?.chiave !== chiave
      && (pronte.has(chiave) || (a <= t + ANTICIPO && b > t)))
    .sort((x, y) => distanza(x, t) - distanza(y, t))
}
const distanza = ([, a, b], t) => (t >= a && t < b ? -1 : a >= t ? a - t : (t - b) * 3 + 2)

/** Quello che e' attaccato e non serve piu': pezzi cambiati, spariti o lontani. */
export function daTogliere(pezzi, tenuti, t) {
  const buone = new Map(pezzi.map((p) => [p[0], p[3]]))
  return [...tenuti].filter(([i, x]) => (buone.has(i) ? buone.get(i) !== x.chiave : x.b > t - INDIETRO && x.a < t + AVANTI)
    || x.b < t - INDIETRO - LASCIA || x.a > t + AVANTI + LASCIA).map(([i]) => i)
}

/** Istante da chiedere al <video> per vedere il fotogramma ``t``: a meta', mai sul bordo. */
export const mezzo = (t, fps) => (Math.floor(t * fps + 1e-6) + 0.5) / fps

export class Pellicola {
  constructor(video, { onCambio, onErrore } = {}) {
    this.video = video
    this.onCambio = onCambio || (() => {})
    this.onErrore = onErrore || (() => {})
    this.mappa = null
    this.t = 0
    this.tenuti = { video: new Map(), audio: new Map() }
    this.inVolo = new Map()
    this.falliti = new Set()
    this.ripresi = new Set()
    this.operazione = 0
    this.viva = true
    this.fonte = new MediaSource()
    this.indirizzo = URL.createObjectURL(this.fonte)
    // una fila sola: un SourceBuffer rifiuta un'operazione mentre ne fa un'altra
    this.fila = new Promise((r) => this.fonte.addEventListener('sourceopen', r, { once: true })).then(() => {
      if (!this.viva) return
      this.nastri = { video: this.fonte.addSourceBuffer(TIPI.video), audio: this.fonte.addSourceBuffer(TIPI.audio) }
    })
    video.src = this.indirizzo
    this.stacca = segui(() => this.pompa())
  }

  accoda(fn) {
    const turno = ++this.operazione
    this.fila = this.fila.then(async () => {
      if (!this.viva || this.fonte.readyState === 'closed') return
      // Dopo endOfStream un nuovo montaggio può riaprire lo stesso MediaSource.
      if (this.fonte.readyState === 'ended') this.nastri.video.timestampOffset = 0
      await fn()
      // Anche rimuovere i dati alle spalle della testina riapre il flusso.
      // Segnala la fine dopo l'ultima operazione, inclusa la pulizia del buffer.
      if (!this.viva || turno !== this.operazione || this.fonte.readyState !== 'open') return
      const fine = this.mappa.durata
      if (Object.values(this.nastri).every(({ buffered: r }) => r.length &&
        r.start(r.length - 1) <= this.t + 1e-4 && r.end(r.length - 1) >= fine - 1e-4)) {
        this.fonte.endOfStream()
      }
    })
      .catch((e) => { if (this.viva) this.onErrore(e) })
    return this.fila
  }

  nastro(tipo, fn) {
    const n = this.nastri[tipo]
    return new Promise((bene, male) => {
      const via = () => { n.removeEventListener('updateend', ok); n.removeEventListener('error', no) }
      const ok = () => { via(); bene() }
      const no = () => { via(); male(new Error('the browser could not read the preview')) }
      n.addEventListener('updateend', ok)
      n.addEventListener('error', no)
      try { fn(n) } catch (e) { via(); male(e) }
    })
  }

  aggiorna(mappa) {
    this.mappa = mappa
    this.falliti.clear()
    this.ripresi.clear()
    const buone = new Set([...mappa.video, ...mappa.audio].map((p) => p[3]))
    for (const [chiave, ferma] of this.inVolo) if (!buone.has(chiave)) { ferma.abort(); this.inVolo.delete(chiave) }
    this.accoda(() => { if (!(this.fonte.duration >= mappa.durata)) this.fonte.duration = mappa.durata })
    this.pompa()
  }

  testina(t) {
    this.t = t
    // Un salto non deve aspettare due richieste lente rimaste nella vecchia zona.
    for (const [k, f] of this.inVolo) {
      if (!quadro.pronte.has(k) && (f.b < t - 1 || f.a > t + ANTICIPO)) {
        f.abort()
        this.inVolo.delete(k)
      }
    }
    this.pompa()
  }

  /** Vero se al tempo t c'e' gia' attaccata la versione giusta, immagine e suono. */
  coperto(t, soloVideo = false) { return this.scorta(t, soloVideo) > 0 }

  /** Quanti secondi si possono riprodurre da t senza fermarsi, immagine e suono. */
  scorta(t, soloVideo = false) {
    if (!this.mappa) return 0
    return Math.min(...(soloVideo ? ['video'] : ['video', 'audio']).map((tipo) => {
      let fino = t
      for (const [i, a, b, chiave] of this.mappa[tipo]) {
        if (b <= fino + 1e-6) continue
        const x = this.tenuti[tipo].get(i)
        if (a > fino + 1e-6 || x?.chiave !== chiave || !(x.fino > fino + 1e-6)) break
        fino = x.fino
        if (fino < b - 1e-3) break      // sta ancora arrivando
      }
      return fino - t
    }))
  }

  pompa() {
    if (!this.viva || !this.mappa) return
    for (const tipo of ['video', 'audio']) {
      const tenuti = this.tenuti[tipo]
      for (const i of daTogliere(this.mappa[tipo], tenuti, this.t)) {
        const x = tenuti.get(i)
        tenuti.delete(i)
        this.accoda(() => this.nastro(tipo, (n) => n.remove(x.a, x.b)))
      }
      let posti = 2 - [...this.inVolo.values()].filter((x) => x.tipo === tipo).length
      for (const p of daAttaccare(this.mappa[tipo], tenuti, quadro.pronte, this.t)) {
        if (posti <= 0) break
        if (this.inVolo.has(p[3]) || this.falliti.has(p[3])) continue
        posti--
        this.prendi(tipo, p)
      }
    }
  }

  /** Fin dove e' arrivato il pezzo che comincia in a. */
  arrivato(tipo, a, b) {
    const r = this.nastri[tipo].buffered
    for (let k = 0; k < r.length; k++) if (r.start(k) <= a + 0.05 && r.end(k) > a + 0.05) return Math.min(b, r.end(k))
    return a
  }

  async prendi(tipo, [i, a, b, chiave]) {
    const ferma = new AbortController()
    ferma.tipo = tipo
    ferma.a = a
    ferma.b = b
    this.inVolo.set(chiave, ferma)
    const valido = () => !ferma.signal.aborted && this.mappa[tipo].find((x) => x[0] === i)?.[3] === chiave
    const frammenti = new Frammenti()
    let intero = false
    try {
      await api.pezzo(chiave, ferma.signal, (byte) => {
        const dati = frammenti.leggi(byte)
        if (dati) this.accoda(async () => {
          if (!valido()) return      // nel frattempo e' cambiato
          await this.nastro(tipo, (n) => { n.timestampOffset = a; n.appendBuffer(dati) })
          const prima = this.tenuti[tipo].get(i)?.fino ?? a
          this.tenuti[tipo].set(i, { chiave, a, b, fino: this.arrivato(tipo, a, b) })
          if (tipo === 'video' && prima <= this.t && a <= this.t && this.t < b) this.onCambio()
        })
      })
      if (ferma.signal.aborted) return
      pezzoPronto(chiave)
      await this.accoda(() => {
        const x = this.tenuti[tipo].get(i)
        if (valido() && x?.chiave === chiave) { x.fino = b; intero = true }
      })
      if (tipo === 'video' && a <= this.t && this.t < b) this.onCambio()
    } catch (e) {
      // interrotto a meta': una volta si riprova, il server dira' cos'ha
      if (this.viva && e.tagliato && !this.ripresi.has(chiave)) { this.ripresi.add(chiave); return }
      // 410: il montaggio e' cambiato, sta per arrivare la mappa nuova
      if (this.viva && e.name !== 'AbortError') {
        this.falliti.add(chiave)
        if (e.status !== 410) this.onErrore(e)
      }
    } finally {
      if (this.inVolo.get(chiave) === ferma) this.inVolo.delete(chiave)
      // mezzo pezzo non e' un pezzo: via, o resterebbe un buco che nessuno riempie
      if (!intero && this.viva && this.tenuti[tipo].get(i)?.chiave === chiave && !this.inVolo.has(chiave)) {
        this.tenuti[tipo].delete(i)
        this.accoda(() => this.nastro(tipo, (n) => n.remove(a, b)))
      }
      this.pompa()
    }
  }

  chiudi() {
    this.viva = false
    this.stacca()
    for (const f of this.inVolo.values()) f.abort()
    this.inVolo.clear()
    this.video.removeAttribute('src')
    URL.revokeObjectURL(this.indirizzo)
  }
}
