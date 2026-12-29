import React, { useEffect, useRef, useState } from 'react'
import { api } from './api.js'
import { Pellicola, mezzo, nuovaMappa } from './monitor.js'

const AVVIO = 0.2        // secondi pronti che bastano per partire: il resto arriva mentre si guarda
const SCORTA = 1.5       // e quanti ne servono per ripartire dopo essere rimasti a secco

/**
 * Il video esatto della timeline, sopra alla composizione del browser.
 *
 * `onStato({ fotogramma, attesa })`: il fotogramma mostrato, se e' quello della
 * testina e del montaggio di adesso (null altrimenti), e se la riproduzione sta
 * aspettando un pezzo. `onTempo(t)`: a ogni fotogramma l'istante che si vede,
 * per le grafiche html che il browser disegna sopra (LivePlayer).
 */
export default function Esatto({ revision, playhead, seek, playing, setPlaying, duration, velocita = 1, ciclo = null, nascosto, onStato, onErrore, onTempo }) {
  const ref = useRef(null)
  const film = useRef(null)
  const [giro, setGiro] = useState(0)        // si riparte da capo se il browser rifiuta i dati
  const [mappa, setMappa] = useState(null)
  const [, setCambi] = useState(0)
  const centro = useRef(0)
  const testina = useRef(playhead)
  testina.current = playhead
  const dette = useRef({})
  const dillo = (x) => {
    const n = { ...dette.current, ...x }
    if (n.fotogramma !== dette.current.fotogramma || n.attesa !== dette.current.attesa) { dette.current = n; onStato(n) }
  }

  const guasti = useRef(0)
  useEffect(() => {
    const p = new Pellicola(ref.current, {
      onCambio: () => setCambi((n) => n + 1),
      onErrore: (e) => {
        if (e.status) { onErrore(e.message); setPlaying(false); return }
        // il lettore si e' rotto (dati rifiutati): uno nuovo, ma non all'infinito
        if (++guasti.current <= 3) setGiro((n) => n + 1)
        else { onErrore('the browser could not play the preview'); setPlaying(false) }
      },
    })
    film.current = p
    if (mappa) p.aggiorna(mappa)
    p.testina(testina.current)
    return () => { film.current = null; p.chiudi() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [giro])

  // la mappa dei pezzi: a ogni modifica, e quando la testina esce da quella che c'e'
  const chiedi = useRef(0)
  const aggiorna = (t) => {
    const n = ++chiedi.current
    centro.current = t
    api.monitor(t).then((m) => {
      if (n !== chiedi.current) return
      nuovaMappa(m)
      setMappa(m)
      film.current?.aggiorna(m)
    }).catch((e) => {
      if (n === chiedi.current && e.status !== 400) { onErrore(e.message); setPlaying(false) }
    })
  }
  useEffect(() => {
    aggiorna(testina.current)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revision])
  useEffect(() => () => { chiedi.current++; nuovaMappa(null) }, [])
  useEffect(() => {
    film.current?.testina(playhead)
    const d = playhead - centro.current
    if ((d > 16 && centro.current + 60 < duration) || (d < -8 && centro.current > 24)) {
      // Durante il play la testina cambia ogni 100 ms: un debounce da 120 ms
      // non scatterebbe mai. Solo lo scrub deve attendere la fine del gesto.
      if (playing) { aggiorna(playhead); return }
      const id = setTimeout(() => aggiorna(testina.current), 75)
      return () => clearTimeout(id)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playhead, playing, duration])

  // da fermi: il fotogramma della testina, se il suo pezzo c'e'
  const fps = mappa?.fps || 30
  const buona = mappa?.revision === revision && !!film.current?.coperto(Math.min(playhead, duration - 0.01), true)
  useEffect(() => {
    if (playing) return
    const v = ref.current
    if (!buona) { dillo({ fotogramma: null, attesa: false }); return }
    const t = Math.min(playhead, duration - 0.01)
    const fatto = () => dillo({ fotogramma: t, attesa: false })
    v.addEventListener('seeked', fatto, { once: true })
    dillo({ fotogramma: null, attesa: false })
    v.currentTime = mezzo(t, fps)
    return () => v.removeEventListener('seeked', fatto)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playhead, playing, buona, revision, giro, fps])

  const cicloRef = useRef(ciclo)
  cicloRef.current = ciclo
  useEffect(() => { if (ref.current) ref.current.playbackRate = velocita }, [velocita, giro])

  useEffect(() => {
    if (!playing) return
    const v = ref.current
    const da = testina.current >= duration - 0.05 ? 0 : testina.current
    if (da !== testina.current) seek(da, true)
    film.current?.testina(da)
    v.playbackRate = velocita
    let vivo = true
    let detto = 0
    let scritto = da          // ultimo tempo comunicato: se la testina e' altrove l'ha spostata l'utente
    let fermaDa = 0
    const parti = () => v.play().catch((e) => {
      if (vivo && e.name !== 'AbortError') { onErrore('the browser blocked playback'); setPlaying(false) }
    })
    let avviato = false
    let trattenuto = false      // la macchina non sta dietro: si riparte con un po' di scorta, non a singhiozzo
    const passo = () => {
      if (!vivo) return
      const ora = performance.now()
      // Prima di play devono esserci entrambi i flussi della revisione giusta.
      // Altrimenti currentTime può tornare a zero e spostare la coda dei render.
      const p = film.current
      if (!avviato) {
        onTempo?.(da)
        if (p?.mappa?.revision !== revision || p.scorta(da) < Math.min(AVVIO, duration - da - 0.01)) {
          fermaDa ||= ora
          dillo({ fotogramma: null, attesa: ora - fermaDa > 120 })
          requestAnimationFrame(passo)
          return
        }
        if (Math.abs(v.currentTime - da) > 0.001) v.currentTime = da
        avviato = true
        parti()
      }
      let t = v.currentTime
      const c = cicloRef.current
      const fine = c && c.b - c.a > 0.1 ? Math.min(c.b, duration) : duration
      if (v.ended || t >= fine - 0.001) {
        if (c) { t = c.a; v.currentTime = t; film.current?.testina(t) }
        else { scritto = null; setPlaying(false); seek(duration); return }
      }
      onTempo?.(t)
      if (v.readyState < 3) {
        fermaDa ||= ora
        // se i dati ci sono e' solo il lettore che parte: fermarlo allungherebbe l'attesa
        if (!trattenuto && !v.seeking && ora - fermaDa > 60 && (p?.scorta(t) ?? 0) < 0.1) { trattenuto = true; v.pause() }
      } else if (!trattenuto) fermaDa = 0
      if (trattenuto && (p?.scorta(t) ?? 0) >= Math.min(SCORTA, fine - t - 0.05)) trattenuto = false
      if (v.paused && !v.ended && !trattenuto) parti()
      dillo({ fotogramma: null, attesa: !!fermaDa && ora - fermaDa > 120 })
      if (ora - detto > 100) { detto = ora; scritto = t; seek(t, true) }
      requestAnimationFrame(passo)
    }
    requestAnimationFrame(passo)
    return () => {
      vivo = false
      v.pause()
      // l'ultimo tratto: la testina di React resta indietro fino a un decimo di secondo
      if (avviato && scritto != null && Math.abs(testina.current - scritto) < 1e-6) seek(v.currentTime, true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, giro, duration, revision])

  return <video ref={ref} className="livelayer liveesatto" playsInline preload="auto" style={{ visibility: nascosto ? 'hidden' : 'visible' }} />
}
