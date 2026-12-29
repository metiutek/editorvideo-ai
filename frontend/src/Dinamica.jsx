import React, { useMemo, useRef, useState } from 'react'
import { segui, stretto, tondo } from './Eq.jsx'
import { Legenda, TelaOnde, useOnde } from './Onde.jsx'
import { FONDO, dinamica, simula } from './onde.js'
import { provando } from './prova.js'

const W = 260                             // il grafico: dB in ingresso per dB in uscita
const H = 200
const GIU = FONDO
const qx = (db) => ((db - GIU) / -GIU) * W
const qy = (db) => H - ((db - GIU) / -GIU) * H

/** Quanto entra, quanto esce e quanto viene tolto, adesso. */
function Misure({ rif }) {
  return (
    <div className="misure-dinamica" ref={rif}>
      {[['in', 'In'], ['out', 'Out'], ['gr', 'GR']].map(([k, nome]) => (
        <div key={k} title={{ in: 'Level coming in', out: 'Level going out', gr: 'Gain reduction: how much is being taken away' }[k]}>
          <span className="colonnina"><i data-m={k} /></span><b>{nome}</b><em data-n={k}>–</em></div>
      ))}
    </div>
  )
}

/**
 * Compressore, limiter e gate come in uno studio, in un grafico solo: dietro
 * l'onda vera che scorre, com'e' quando entra e com'e' quando esce, sulla stessa
 * scala in dB della curva; davanti la curva, con il pallino che segue il suono.
 * Si trascinano la riga della soglia e il punto del rapporto. Intanto l'onda si
 * ricalcola qui, al rilascio arriva quella vera.
 */
export default function Dinamica({ tipo, params, onChange, dove, indice, t, firma, limiti, prova }) {
  const [bozza, setBozza] = useState(null)
  const svg = useRef(null)
  const misure = useRef(null)
  const palla = useRef(null)
  const suono = useOnde({ dove, indice, t, firma })
  const { dati } = suono
  const p = { ...params, ...prova, ...bozza }
  const lineare = tipo !== 'compressor'            // gate e limiter tengono la soglia da 0 a 1
  const chiave = tipo === 'limiter' ? 'limit' : 'threshold'
  const inDb = (v) => (lineare ? 20 * Math.log10(Math.max(1e-3, v)) : v)
  const soglia = stretto(inDb(Number(p[chiave]) || 0), GIU, 0)
  const rapporto = Math.max(1, Number(p.ratio) || 1)
  const esce = (x) => stretto(dinamica(tipo, { soglia, rapporto }, x), GIU, 0)
  const curva = 'M' + Array.from({ length: 61 }, (_, i) => { const x = GIU + i; return `${qx(x).toFixed(1)} ${qy(esce(x)).toFixed(1)}` }).join(' L')
  const capo = tipo === 'gate' ? Math.max(GIU, soglia - 12) : 0
  const attacco = Number(p.attack) || 20, rilascio = Number(p.release) || 250
  const guadagno = tipo === 'compressor' ? 20 * Math.log10(Math.max(1, Number(p.makeup) || 1)) : 0
  // finche' il server non ha l'onda con questi valori, quella calcolata qui
  const provvisorio = useMemo(() => (dati && (bozza || prova || !dati.aggiornato)
    ? simula(tipo, dati.prima, dati.passo, { soglia, rapporto, attacco, rilascio, guadagno }) : null),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [dati?.prima, dati?.aggiornato, !!bozza || !!prova, tipo, soglia, rapporto, attacco, rilascio, guadagno])

  const metti = (patch, fine) => {
    setBozza(patch)
    if (fine) Promise.resolve(onChange(patch)).finally(() => setBozza((b) => (b === patch ? null : b)))
    else provando(() => onChange(patch))
  }
  const valoreSoglia = (db) => ({ [chiave]: lineare ? tondo(stretto(10 ** (db / 20), tipo === 'limiter' ? 0.1 : 0.001, 1), 3) : tondo(db) })
  const prendi = (e, come) => {
    let ultimo = null
    segui(e, (ev) => {
      const r = svg.current.getBoundingClientRect()
      const x = GIU + stretto((ev.clientX - r.left) / r.width, 0, 1) * -GIU
      const y = GIU + (1 - stretto((ev.clientY - r.top) / r.height, 0, 1)) * -GIU
      ultimo = come(x, y)
      metti(ultimo, false)
    }, () => { if (ultimo) metti(ultimo, true); else setBozza(null) })
  }
  const muoviRapporto = (x, y) => {
    const v = tipo === 'gate' ? (y - soglia) / (capo - soglia) : -soglia / Math.max(0.5, y - soglia)
    return { ratio: tondo(stretto(v, 1, 20)) }
  }
  // a ogni fotogramma si toccano solo questi elementi: niente giro di React
  const livello = ([entra, uscita]) => {
    const el = misure.current
    if (!el) return
    const tolti = entra > FONDO ? Math.max(0, entra - uscita + guadagno) : 0
    const alza = (k, frazione, testo) => {
      el.querySelector(`[data-m=${k}]`).style.height = `${stretto(frazione, 0, 1) * 100}%`
      el.querySelector(`[data-n=${k}]`).textContent = testo
    }
    alza('in', 1 - entra / FONDO, entra > FONDO ? tondo(entra, 0) : '–')
    alza('out', 1 - uscita / FONDO, uscita > FONDO ? tondo(uscita, 0) : '–')
    alza('gr', tolti / 24, tolti > 0.3 ? `-${tondo(tolti)}` : '0')
    const b = palla.current
    if (b) { b.setAttribute('cx', qx(stretto(entra, GIU, 0))); b.setAttribute('cy', qy(stretto(uscita, GIU, 0))); b.style.opacity = entra > FONDO ? 1 : 0 }
  }
  return (
    <div className="eqpro dinamica-riga">
      <div className="grafico-suono">
        <TelaOnde dati={dati} limiti={limiti} dopo={provvisorio} scala="db" riduzione onLivello={livello} />
        <svg ref={svg} viewBox={`0 0 ${W} ${H}`} className="eqgrafico dinamica">
          {[-48, -36, -24, -12].map((d) => (
            <g key={d} className="eqgriglia"><line x1={qx(d)} x2={qx(d)} y1={0} y2={H} /><line x1={0} x2={W} y1={qy(d)} y2={qy(d)} />
              <text x={W - 3} y={qy(d) - 2} textAnchor="end" className="eqetichetta">{d}</text></g>
          ))}
          <line x1={0} y1={H} x2={W} y2={0} className="eqzero" />
          <path d={curva} className="eqcurva" />
          <g className="eqsoglia" onPointerDown={(e) => prendi(e, (x, y) => valoreSoglia(y))}>
            <line x1={0} x2={W} y1={qy(soglia)} y2={qy(soglia)} className="presa" />
            <line x1={0} x2={W} y1={qy(soglia)} y2={qy(soglia)} />
            <title>Drag to set where it starts acting</title></g>
          <circle ref={palla} r={4} className="eqsuono" style={{ opacity: 0 }} />
          {tipo !== 'limiter' && Math.abs(capo - soglia) > 1 && (
            <circle cx={Math.min(W - 8, qx(capo))} cy={qy(esce(capo))} r={6} className="eqpunto vuoto" onPointerDown={(e) => prendi(e, muoviRapporto)}>
              <title>Drag to change how strongly it acts</title></circle>
          )}
          <circle cx={qx(soglia)} cy={qy(soglia)} r={7} className="eqpunto pieno" onPointerDown={(e) => prendi(e, valoreSoglia)}>
            <title>Drag to set where it starts acting</title></circle>
          <text x={6} y={14} className="eqlettura">
            {tondo(soglia, 0)} dB{tipo !== 'limiter' ? `  ${tondo(rapporto)}:1` : ''}</text>
        </svg>
        <Legenda {...suono} riduzione />
      </div>
      <Misure rif={misure} />
    </div>
  )
}
