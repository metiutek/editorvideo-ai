import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './api.js'

/** Oltre, la registrazione si chiude da sola: un microfono dimenticato aperto non deve ascoltare. */
const MASSIMO = 5 * 60 * 1000
/** Un clic doppio per sbaglio non e' una frase. */
const MINIMO = 350

/** Perche' il microfono non parte, in parole che dicono cosa fare. */
export function spiega(e) {
  const nome = e?.name || ''
  if (nome === 'NotAllowedError' || nome === 'SecurityError') return 'The browser blocked the microphone: allow it from the icon next to the address, then try again.'
  if (nome === 'NotFoundError' || nome === 'OverconstrainedError') return 'No microphone found: plug one in or check the system sound settings.'
  if (nome === 'NotReadableError') return 'The microphone is in use by another program.'
  return e?.message || 'The microphone does not start.'
}

/** Cio' che si dettava va in coda a cio' che era gia' scritto. */
export function aggiungi(scritto, detto) {
  const a = (scritto || '').replace(/\s+$/, '')
  return a ? `${a} ${detto}` : detto
}

/**
 * Il microfono della chat: si registra nel browser, si trascrive sul computer
 * (dettatura.py). ``stato``: 'fermo' | 'ascolta' | 'scrive'.
 *
 * ``onTesto(testo, invia)``: arriva la frase; ``invia`` e' quello passato a ``ferma``.
 */
export function useMicrofono(onTesto, onErrore) {
  const [stato, setStatoVero] = useState('fermo')
  const [secondi, setSecondi] = useState(0)
  const [scarica, setScarica] = useState(false)   // la prima volta il modello si scarica
  const statoRef = useRef('fermo')
  const setStato = (s) => { statoRef.current = s; setStatoVero(s) }
  const attivo = useRef(null)      // {rec, flusso, pezzi, inizio, invia, buttata, orologio}
  const livelloRef = useRef(null)  // l'elemento che mostra quanto si sente
  const uscite = useRef({})
  uscite.current = { onTesto, onErrore }

  const chiudi = (a) => {
    if (a.chiusa) return             // annullando passano di qui sia Esc sia onstop
    a.chiusa = true
    clearInterval(a.orologio)
    cancelAnimationFrame(a.quadro)
    a.audio?.close().catch(() => {})
    a.flusso?.getTracks().forEach((t) => t.stop())   // spegne la spia del microfono
    if (attivo.current === a) attivo.current = null
  }

  const annulla = useCallback(() => {
    const a = attivo.current
    if (!a) return
    a.buttata = true
    if (a.rec?.state === 'recording') a.rec.stop()
    chiudi(a)
    setStato('fermo')
  }, [])

  /** Smette di ascoltare e trascrive; ``invia``: manda subito il messaggio. */
  const ferma = useCallback((invia = false) => {
    const a = attivo.current
    if (!a || a.rec?.state !== 'recording') return
    a.invia = invia
    if (Date.now() - a.inizio < MINIMO) { annulla(); return }
    setStato('scrive')
    a.rec.stop()
  }, [annulla])

  const avvia = useCallback(async () => {
    if (statoRef.current !== 'fermo') return
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      uscite.current.onErrore('The microphone works only on localhost or https: open the editor from http://127.0.0.1.')
      return
    }
    const a = attivo.current = { pezzi: [], invia: false, buttata: false }
    setStato('ascolta')
    setSecondi(0)
    // il modello si carica mentre si parla. Se manca lo si dice subito, non a frase finita
    api.preparaDettatura().catch((e) => {
      if (attivo.current !== a) return
      annulla()
      uscite.current.onErrore(e.message)
    })
    try {
      a.flusso = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      })
    } catch (e) {
      if (!a.buttata) { chiudi(a); setStato('fermo'); uscite.current.onErrore(spiega(e)) }
      return
    }
    if (a.buttata) { chiudi(a); return }      // annullata mentre il browser chiedeva il permesso
    const rec = a.rec = new MediaRecorder(a.flusso)
    rec.ondataavailable = (e) => { if (e.data?.size) a.pezzi.push(e.data) }
    rec.onstop = async () => {
      chiudi(a)
      if (a.buttata) return
      setStato('scrive')
      const attesa = setInterval(() => {
        api.dettatura().then((s) => setScarica(!!s.scarica)).catch(() => {})
      }, 2000)
      try {
        const lingue = (navigator.languages || [navigator.language || '']).join(',')
        const r = await api.trascriviVoce(new Blob(a.pezzi, { type: rec.mimeType }), lingue)
        if (r.testo) uscite.current.onTesto(r.testo, a.invia)
        else uscite.current.onErrore('I did not hear any words: check which microphone the browser is using.')
      } catch (e) { uscite.current.onErrore(e.message) } finally {
        clearInterval(attesa)
        setScarica(false)
        setStato('fermo')
      }
    }
    rec.start()
    a.inizio = Date.now()
    a.orologio = setInterval(() => {
      setSecondi(Math.floor((Date.now() - a.inizio) / 1000))
      if (Date.now() - a.inizio > MASSIMO) ferma(false)
    }, 250)
    misura(a, livelloRef)
  }, [annulla, ferma])

  useEffect(() => annulla, [annulla])     // chat smontata: il microfono si spegne
  return { stato, secondi, scarica, livelloRef, avvia, ferma, annulla }
}

/** Quanto si sente, scritto sull'elemento senza ridisegnare la chat a ogni fotogramma. */
function misura(a, ref) {
  const Contesto = window.AudioContext
  if (!Contesto) return
  try {
    a.audio = new Contesto()
    const an = a.audio.createAnalyser()
    an.fftSize = 512
    a.audio.createMediaStreamSource(a.flusso).connect(an)
    const dati = new Uint8Array(an.fftSize)
    const giro = () => {
      an.getByteTimeDomainData(dati)
      let max = 0
      for (const v of dati) max = Math.max(max, Math.abs(v - 128))
      ref.current?.style.setProperty('--livello', Math.min(1, max / 60).toFixed(2))
      a.quadro = requestAnimationFrame(giro)
    }
    giro()
  } catch { /* senza misura si registra lo stesso */ }
}
