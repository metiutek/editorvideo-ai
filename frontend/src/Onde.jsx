import React, { useEffect, useRef, useState } from 'react'
import { api } from './api.js'
import { FONDO, altezza, colonnaA, copre, decodifica, picco } from './onde.js'
import { scorre, tempoOra } from './orologio.js'

/**
 * Il suono vero dentro ai grafici degli effetti audio, all'istante della testina:
 * in grigio com'e' quando entra, in colore com'e' quando esce. Qui stanno la
 * richiesta e le tele da mettere sotto a un grafico; il grafico e' di chi le usa.
 */

const TRATTO = 30        // secondi che il server da' al massimo (onde.TRATTO)
const SUBITO = [3, 6]    // prima si chiede solo il pezzo attorno alla testina: quanto prima, e quanto lungo
const VISTA = 4          // secondi in vista
const ORA = 0.6          // dove sta la testina: piu' passato che futuro, come un registratore
const GRIGIO = '#7b8594'

const spiega = (e) => ([404, 405].includes(e.status)
  ? 'The editor that is running is older than this page: close vedit and open it again.'
  : `The sound cannot be read: ${e.message}`)

/**
 * Il suono prima e dopo l'effetto `indice` di `dove` (clip, traccia o null per
 * il master). Torna {dati, errore}. Resta in volo una richiesta sola: quando
 * torna parte quella con gli ultimi valori, e il resto del tratto si chiede
 * solo quando nessuno aspetta altro.
 */
export function useOnde({ dove = null, indice, t = 0, firma, prova = null }) {
  const [dati, setDati] = useState(null)
  const [errore, setErrore] = useState(null)
  const st = useRef({ occupato: false, vuole: null, vivo: true, ha: null, t })
  st.current.t = t
  useEffect(() => { const s = st.current; s.vivo = true; return () => { s.vivo = false } }, [])
  const di = `${dove}:${indice}`
  const chiede = JSON.stringify([di, firma, prova])
  // il tratto cambia prima che la testina arrivi in fondo a quello di adesso
  const tratto = Math.max(0, Math.floor((t - 5) / 20) * 20)
  useEffect(() => {
    if (indice == null) return
    const s = st.current
    s.vuole = { di, chiede, tratto, prova, args: { dove, indice, params: prova } }
    if (s.occupato) return
    const giro = async () => {
      s.occupato = true
      while (s.vivo) {
        const x = s.vuole
        const prendi = async (da, durata) => {
          const r = await api.onde({ ...x.args, da, durata })
          if (!s.vivo) return
          s.ha = r?.n ? { ...decodifica(r), di: x.di, chiede: x.chiede } : null
          setDati(s.ha)
          setErrore(null)
        }
        try {
          if (s.ha?.chiede !== x.chiede || !copre(s.ha, s.t)) await prendi(Math.max(0, s.t - SUBITO[0]), SUBITO[1])
          if (s.vivo && s.vuole === x && !x.prova) await prendi(x.tratto, TRATTO)
        } catch (e) { if (s.vivo) setErrore(spiega(e)) }
        if (s.vuole === x) break
      }
      s.occupato = false
    }
    giro()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chiede, tratto])
  const miei = dati?.di === di ? dati : null
  return { dati: miei && { ...miei, aggiornato: miei.chiede === chiede }, errore }
}

/**
 * Una tela che si ridisegna a ogni fotogramma mentre si riproduce, e da ferma
 * solo quando cambia qualcosa: il pannello non deve scaldare il computer.
 * `cose` e' cio' da cui dipende il disegno; `disegna(x, {W, H, dpr, t})`.
 */
function Tela({ cose, disegna, limiti, nome }) {
  const tela = useRef(null)
  const ora = useRef({})
  ora.current = { cose, disegna, limiti }
  useEffect(() => {
    let vivo = true
    let visto = []
    const x = tela.current.getContext('2d')
    if (!x) return undefined
    const giro = () => {
      if (!vivo) return
      requestAnimationFrame(giro)
      const c = tela.current
      if (!c?.clientWidth) return
      const s = ora.current
      const dpr = globalThis.devicePixelRatio || 1
      const W = Math.round(c.clientWidth * dpr), H = Math.round(c.clientHeight * dpr)
      // con la testina fuori dalla clip si vede l'inizio o la fine, non il vuoto
      const t = s.limiti ? Math.max(s.limiti[0], Math.min(s.limiti[1] - 0.05, tempoOra())) : tempoOra()
      const nuovo = [t, W, H, ...s.cose]
      if (!scorre() && nuovo.length === visto.length && nuovo.every((v, i) => v === visto[i])) return
      visto = nuovo
      if (c.width !== W || c.height !== H) { c.width = W; c.height = H }
      x.clearRect(0, 0, W, H)
      s.disegna(x, { W, H, dpr, t, accento: getComputedStyle(c).getPropertyValue('--accent').trim() || '#e8833a' })
    }
    requestAnimationFrame(giro)
    return () => { vivo = false }
  }, [])
  return <canvas ref={tela} role="img" aria-label={nome} />
}

/**
 * Lo spettro all'istante della testina. `correzione` (dB per banda) e' la curva
 * che si sta tirando: finche' il server non ha il suono vero, l'uscita si
 * calcola qui dall'ingresso.
 */
export function TelaSpettro({ dati, correzione = null, limiti = null }) {
  const disegna = (x, { W, H, dpr, t, accento }) => {
    const s = dati?.spettro
    if (!s) return
    const entra = colonnaA(s, 'prima', t - dati.da)
    const esce = correzione ? entra.map((v, i) => (v > 0 ? v + correzione[i] / -s.fondo : 0)) : colonnaA(s, 'dopo', t - dati.da)
    const profilo = (valori) => {
      const p = Array.from(valori, (v, i) => [(i / (s.bande - 1)) * W, H - Math.max(0, Math.min(1, v)) * H * 0.96])
      x.beginPath()
      x.moveTo(0, H); x.lineTo(...p[0])
      for (let i = 1; i < p.length; i++) x.quadraticCurveTo(...p[i - 1], (p[i - 1][0] + p[i][0]) / 2, (p[i - 1][1] + p[i][1]) / 2)
      x.lineTo(...p.at(-1)); x.lineTo(W, H)
      x.closePath()
    }
    x.fillStyle = GRIGIO; x.globalAlpha = 0.45
    profilo(entra); x.fill()
    x.fillStyle = accento; x.globalAlpha = 0.28
    profilo(esce); x.fill()
    x.strokeStyle = accento; x.lineWidth = 1.25 * dpr; x.globalAlpha = 0.9
    x.stroke()
    x.globalAlpha = 1
    if (!entra.some((v) => v > 0) && !esce.some((v) => v > 0)) {
      x.fillStyle = '#9a9a9a'; x.font = `${11 * dpr}px sans-serif`; x.textAlign = 'center'
      x.fillText('Silence at the playhead', W / 2, H * 0.8)
    }
  }
  return <Tela cose={[dati?.spettro, correzione]} disegna={disegna} limiti={limiti} nome="Spectrum at the playhead, before and after the effect" />
}

/**
 * L'onda che scorre attorno alla testina. `scala` 'db': le barre salgono dal
 * basso sulla stessa scala in dB della curva di un compressore; se no l'onda
 * sta al centro come in timeline. `riduzione`: in alto, quanto viene tolto.
 */
export function TelaOnde({ dati, dopo = null, scala = 'onda', riduzione = false, onLivello, limiti = null }) {
  const uscita = dopo || dati?.dopo
  const disegna = (x, { W, H, dpr, t, accento }) => {
    if (!dati) return
    const passo = 2 * dpr
    const perPx = VISTA / W
    const inizio = t - VISTA * ORA - dati.da
    const barre = (livelli, colore, opaco) => {
      x.fillStyle = colore; x.globalAlpha = opaco
      for (let px = 0; px < W; px += passo) {
        // le barre stanno ferme sul suono: se no scorrendo tremolano
        const a = Math.floor((inizio + px * perPx) / (passo * perPx)) * passo * perPx
        const db = picco(livelli, dati.passo, a, a + passo * perPx)
        const h = scala === 'db' ? Math.min(1, 1 - db / FONDO) * H : altezza(db) * H
        // dietro a una curva un profilo pieno: a barre staccate non si legge piu' niente
        if (h > 0.5) x.fillRect(px, scala === 'db' ? H - h : (H - h) / 2, passo * (scala === 'db' ? 1 : 0.75), h)
      }
    }
    barre(dati.prima, GRIGIO, scala === 'db' ? 0.4 : 0.55)
    barre(uscita, accento, scala === 'db' ? 0.4 : 0.75)
    x.globalAlpha = 1
    if (riduzione) {
      x.fillStyle = '#e5645f'
      for (let px = 0; px < W; px += passo) {
        const i = Math.floor((inizio + px * perPx) / dati.passo)
        const tolti = i >= 0 && i < uscita.length && dati.prima[i] > FONDO ? dati.prima[i] - uscita[i] : 0
        // una riga che scende, non un'area: sotto deve restare leggibile l'onda
        if (tolti > 0.3) x.fillRect(px, Math.min(1, tolti / -FONDO) * H, passo, 1.5 * dpr)
      }
    }
    const i = Math.floor((t - dati.da) / dati.passo)
    onLivello?.(i >= 0 && i < uscita.length ? [dati.prima[i], uscita[i]] : [FONDO, FONDO])
    x.fillStyle = 'rgba(255,255,255,.55)'
    x.fillRect(Math.round(W * ORA), 0, dpr, H)
  }
  return <Tela cose={[dati?.prima, uscita]} disegna={disegna} limiti={limiti} nome="Sound around the playhead, before and after the effect" />
}

/** Cosa sono i due colori; oppure perche' il suono non c'e'. */
export function Legenda({ dati, errore, riduzione = false }) {
  if (errore && !dati?.aggiornato) return <div className="suono-errore" role="status">{errore}</div>
  if (!dati) return <span className="suono-attesa">Reading the sound…</span>
  return <span className="suono-legenda" title="Grey: what comes in. Colour: what comes out.">
    <i />In<i className="esce" />Out{riduzione && <><i className="tolto" />GR</>}</span>
}
