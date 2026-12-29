import React, { useEffect, useState } from 'react'
import { api } from './api.js'
import Icon from './Icons.jsx'

/** I plugin VST: quale file, e i suoi parametri letti dal plugin stesso. L'equalizzatore sta in Eq.jsx. */

const arrotonda = (v, n = 1) => Math.round(v * 10 ** n) / 10 ** n

/** Scelta del plugin fra quelli installati, o un percorso scritto a mano. */
export function PluginFile({ value, onChange }) {
  const [installati, setInstallati] = useState(null)
  useEffect(() => { api.plugins().then((r) => setInstallati(r.plugin)).catch(() => setInstallati([])) }, [])
  const noto = installati?.some((p) => p.path === value)
  return (
    <div className="pluginfile">
      <select value={noto ? value : ''} onChange={(e) => e.target.value && onChange(e.target.value)}>
        <option value="">{installati == null ? 'Looking for plugins…' : installati.length
          ? 'Choose an installed plugin' : 'No VST3 plugins found'}</option>
        {(installati || []).map((p) => <option key={p.path} value={p.path}>{p.nome}</option>)}
      </select>
      <input value={value || ''} placeholder="Or the path of the .vst3 file"
        onChange={(e) => onChange(e.target.value)} />
    </div>
  )
}

/** Parametri del plugin scelto: cursori, scelte e interruttori, con ricerca. */
export function PluginParams({ file, values, onChange }) {
  const [info, setInfo] = useState(null)
  const [errore, setErrore] = useState(null)
  const [cerca, setCerca] = useState('')
  const [tutti, setTutti] = useState(false)
  const [bozza, setBozza] = useState({})

  useEffect(() => {
    setInfo(null); setErrore(null)
    if (!file) return
    api.pluginParams(file).then(setInfo).catch((e) => setErrore(e.message))
  }, [file])

  if (!file) return <div className="hint">Choose a plugin to see its parameters</div>
  if (errore) return <div className="hint warn">{errore}</div>
  if (!info) return <div className="hint">Reading the plugin's parameters…</div>

  const vals = { ...(values || {}), ...bozza }
  const filtro = cerca.trim().toLowerCase()
  const lista = info.parametri.filter((p) => !filtro || p.etichetta.toLowerCase().includes(filtro))
  const visibili = tutti || filtro ? lista : lista.slice(0, 12)
  const conferma = (nome, v) => {
    setBozza((b) => { const c = { ...b }; delete c[nome]; return c })
    onChange({ ...(values || {}), [nome]: v })
  }

  return (
    <div className="pluginparams">
      <div className="pluginnome"><Icon name="audio" size={13} />{info.nome}
        <span className="hint">{info.parametri.length} parameters</span></div>
      <input className="cerca" placeholder="Search a parameter" value={cerca}
        onChange={(e) => setCerca(e.target.value)} />
      {visibili.map((p) => {
        const v = vals[p.nome] ?? p.valore
        const cambiato = values && p.nome in values
        if (p.tipo === 'scelta') {
          return (
            <label key={p.nome} className={`pparam ${cambiato ? 'cambiato' : ''}`}>
              <span>{p.etichetta}</span>
              <select value={String(v)} onChange={(e) => conferma(p.nome, e.target.value)}>
                {p.scelte.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
          )
        }
        if (p.tipo === 'bool') {
          return (
            <label key={p.nome} className={`pparam ${cambiato ? 'cambiato' : ''}`}>
              <span>{p.etichetta}</span>
              <input type="checkbox" checked={!!v} onChange={(e) => conferma(p.nome, e.target.checked)} />
            </label>
          )
        }
        const min = p.min ?? 0
        const max = p.max ?? 1
        const passo = (max - min) / 200 || 0.01
        return (
          <label key={p.nome} className={`pparam ${cambiato ? 'cambiato' : ''}`}>
            <span>{p.etichetta}</span>
            <input type="range" min={min} max={max} step={passo} value={Number(v) || 0}
              onChange={(e) => setBozza((b) => ({ ...b, [p.nome]: +e.target.value }))}
              onPointerUp={(e) => conferma(p.nome, +e.target.value)}
              onKeyUp={(e) => conferma(p.nome, +e.target.value)} />
            <span className="pvalore">{arrotonda(Number(v) || 0, 2)}{p.unita ? ` ${p.unita}` : ''}</span>
          </label>
        )
      })}
      {!tutti && !filtro && lista.length > 12 && (
        <button className="chip" onClick={() => setTutti(true)}>Show all ({lista.length})</button>
      )}
    </div>
  )
}
