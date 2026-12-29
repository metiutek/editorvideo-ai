import React from 'react'
import SceltaColore from './SceltaColore.jsx'
import SceltaFont from './Caratteri.jsx'
import { famigliaDi, useCaratteri } from './caratteri.js'
import { PARAMETRI } from './effetti.js'
import { Num, Row, Select, Sezione, Text, etichetta } from './Params.jsx'

/** Con cosa e' nata una grafica pronta (blocchi.documento lo scrive nella pagina). */
export function parametriBlocco(html) {
  const m = /<script type="application\/json" id="vedit-blocco">([\s\S]*?)<\/script>/.exec(html || '')
  try { return m ? JSON.parse(m[1]) : null } catch { return null }
}

/** Testi, colori e misure di una grafica gia' in timeline: ogni campo la cambia subito. */
export default function BloccoPanel({ clip, blocks, call }) {
  const caratteri = useCaratteri()
  const par = parametriBlocco(clip.html)
  const b = blocks?.find((x) => x.id === par?.block)
  if (!b) return null
  return (
    <Sezione titolo="Graphic" className="blockform">
      {Object.entries(b.parametri).map(([k, p]) => {
        const v = par.vars?.[k] ?? p.default
        const set = (x) => call('set_block', { clip_id: clip.id, vars: { [k]: x } })
        return (
          <Row key={k} label={PARAMETRI[k] || k} title={p.descrizione} modificato={v !== p.default} onReset={() => set(null)}>
            {p.tipo === 'scelta' ? <Select value={v} options={p.scelte} onChange={set} />
              : p.tipo === 'numero' ? <Num value={Number(v)} min={p.min} max={p.max} step={Number.isInteger(p.default) ? 1 : 0.1} onChange={set} />
                : p.tipo === 'font' ? <SceltaFont value={String(v).split(',')[0].replace(/['"]/g, '')} testo={etichetta(b.id)}
                  onScegli={(nome) => set(`'${famigliaDi(caratteri?.famiglie, nome)}'`)} />
                  : p.tipo === 'colore' ? <SceltaColore value={v} nome={etichetta(PARAMETRI[k] || k)} onChange={set} />
                    : <Text value={v} placeholder={p.descrizione} onChange={set} />}
          </Row>
        )
      })}
    </Sezione>
  )
}
