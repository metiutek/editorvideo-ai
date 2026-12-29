import React, { useMemo, useRef, useState } from 'react'
import { Griglia, H, W, correzioneDi, freqDaX, hz, linea, segui, stretto, xDaFreq } from './Eq.jsx'
import { Legenda, TelaOnde, TelaSpettro, useOnde } from './Onde.jsx'
import { provando } from './prova.js'
import { Segmento } from './Tessera.jsx'
import { rispostaEq } from './util.js'

// chi lavora nel tempo si capisce dall'onda, chi sul timbro dallo spettro
const NEL_TEMPO = ['echo', 'reverb', 'dynnorm', 'censor', 'width']
// i parametri che sono una frequenza stanno sul grafico, da trascinare
const FREQUENZE = ['freq', 'frequency', 'low_freq', 'high_freq']
const TAGLI = ['highpass', 'lowpass']

/**
 * Il grafico degli effetti audio che non ne hanno uno loro: il suono che entra
 * e che esce all'istante della testina, come spettro o come onda, e le
 * frequenze dell'effetto da spostare con la mano.
 */
export default function GraficoEffetto({ nome, val, params, onChange, onda }) {
  const [vista, setVista] = useState(NEL_TEMPO.includes(nome) ? 'onda' : 'spettro')
  const [bozza, setBozza] = useState(null)
  const svg = useRef(null)
  const taglio = TAGLI.includes(nome)
  // un taglio e' un equalizzatore: l'uscita si calcola qui, senza chiedere al server
  const suono = useOnde({ ...onda, prova: taglio ? null : onda.prova })
  const { dati } = suono
  const valore = (n) => Number(bozza?.[n] ?? onda.prova?.[n] ?? val(n)) || 0
  const righe = params.filter((p) => FREQUENZE.includes(p.name))
  const freq = taglio ? valore('freq') : 0
  const bande = useMemo(() => (taglio ? [{ type: nome, freq, q: 0.707 }] : null), [taglio, nome, freq])
  const provvisorio = taglio && (!!bozza || !!onda.prova || !dati?.aggiornato)
  const correzione = useMemo(() => (provvisorio && dati?.spettro ? correzioneDi(bande, dati.spettro.bande) : null), [provvisorio, dati?.spettro, bande])

  const prendi = (p, e) => {
    let patch = null
    segui(e, (ev) => {
      const r = svg.current.getBoundingClientRect()
      patch = { [p.name]: Math.round(stretto(freqDaX(((ev.clientX - r.left) / r.width) * W), p.min ?? 20, p.max ?? 20000)) }
      setBozza(patch)
      provando(() => onChange(patch))
    }, () => {
      if (!patch) return
      const mia = patch
      Promise.resolve(onChange(mia)).finally(() => setBozza((b) => (b === mia ? null : b)))
    })
  }
  return (
    <div className="eqpro">
      <div className={`grafico-suono ${vista === 'onda' ? 'solo-onda' : ''}`}>
        {vista === 'onda' ? <TelaOnde dati={dati} limiti={onda.limiti} /> : (<>
          <TelaSpettro dati={dati} correzione={correzione} limiti={onda.limiti} />
          <svg ref={svg} viewBox={`0 0 ${W} ${H}`} className="eqgrafico">
            <Griglia db={taglio} />
            {bande && <path d={`M${linea((f) => rispostaEq(bande, f))}`} className="eqcurva" />}
            {righe.map((p) => {
              const x = xDaFreq(stretto(valore(p.name), 20, 20000))
              return (
                <g key={p.name} className="eqfreq" onPointerDown={(e) => prendi(p, e)}>
                  <line x1={x} x2={x} y1={0} y2={H} className="presa" />
                  <line x1={x} x2={x} y1={0} y2={H} />
                  <text x={x + (x > W * 0.7 ? -5 : 5)} y={28} textAnchor={x > W * 0.7 ? 'end' : 'start'} className="eqlettura">{hz(valore(p.name))}</text>
                  <title>Drag to change the frequency</title>
                </g>
              )
            })}
          </svg>
        </>)}
        <Legenda {...suono} />
      </div>
      <Segmento nome="Show the sound as" value={vista} onChange={setVista}
        opzioni={[['spettro', 'Spectrum', 'Which frequencies are sounding at the playhead'], ['onda', 'Wave', 'How loud it is around the playhead']]} />
    </div>
  )
}
