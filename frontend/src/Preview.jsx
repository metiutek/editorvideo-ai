import React, { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './api.js'
import Esatto from './Esatto.jsx'
import Gizmo from './Gizmo.jsx'
import { BarraSegni } from './Segni.jsx'
import { PrendiColore } from './Chiave.jsx'
import TelaMonitor from './LivePlayer.jsx'
import { sostenuto, viveA } from './monitor.js'
import { ritoccoDi } from './prova.js'
import useFrame from './useFrame.js'
import { conRitocco } from './util.js'

/** Larghezze del fotogramma: poche e fisse, cosi' ridimensionare un pannello non lo rifa'. */
const larghezza = (px, massima) => Math.min(massima, [960, 1280, 1920].find((w) => w >= px * 0.9) || 1920)

/**
 * Il fotogramma con la regolazione che si sta facendo, renderizzato davvero.
 * Ne resta in volo uno solo: quando torna si chiede subito l'ultima posizione
 * del cursore, saltando quelle attraversate nel frattempo.
 */
function useProva(prova, t, width) {
  const [url, setUrl] = useState(null)
  const st = useRef({ occupato: false, vuole: null, vivo: true })
  useEffect(() => { const s = st.current; s.vivo = true; return () => { s.vivo = false } }, [])
  useEffect(() => () => { if (url) URL.revokeObjectURL(url) }, [url])
  useEffect(() => {
    const s = st.current
    s.vuole = prova ? { ...prova, t, width } : null
    if (!prova) { setUrl(null); return }
    if (s.occupato) return
    const giro = async () => {
      while (s.vivo && s.vuole) {
        const x = s.vuole
        s.occupato = true
        const b = await api.bozza(x.op, x.args, x.t, x.width).catch(() => null)
        if (b && s.vivo && s.vuole) setUrl(URL.createObjectURL(b))
        if (s.vuole === x) break
      }
      s.occupato = false
    }
    giro()
  }, [prova, t, width])
  return prova ? url : null
}

/**
 * La timeline si riproduce solo dai segmenti del render. La composizione
 * locale serve per i gesti di modifica a video fermo.
 */
export default function Preview({
  project, revision, playhead, seek, playing, setPlaying, clip, run, setError, prova, provaOp = null,
  pickArea = false, onArea, onCancelArea, ritocco = false,
  velocita = 1, ciclo = null, zoom = 1, setScelta, onApri,
  segni = null, onInviaSegni, onFineSegni, livello = null, onPunto = null, onFinePunto,
}) {
  // cio' che si sta trascinando sul monitor: si vede subito, al progetto va al rilascio
  const [bozza, setBozza] = useState(null)
  const [approssimato, setApprossimato] = useState(false)
  const [failed, setFailed] = useState(null)
  const [stato, setStato] = useState({ fotogramma: null, attesa: false })
  const [largo, setLargo] = useState(960)
  const duration = project?.duration || 0
  const empty = !project || duration <= 0
  const esatta = sostenuto()
  useEffect(() => {
    if (!empty && playing && !esatta) {
      setPlaying(false)
      setError('Playback needs MediaSource with H.264 and FLAC. Open the editor in Chrome or Edge.')
    }
  }, [empty, playing, esatta, setPlaying, setError])
  const t = Math.min(playhead, Math.max(0, duration - 0.02))
  const pw = +(project?.settings?.resolution || '1920x1080').split('x')[0]
  const width = larghezza(largo * (globalThis.devicePixelRatio || 1), pw)

  useEffect(() => { setFailed(null) }, [revision, playing])
  useEffect(() => { if (!esatta) setStato({ fotogramma: null, attesa: false }) }, [esatta])

  // il video esatto copre gia' questo istante: il fotogramma piu' nitido puo'
  // aspettare che la testina si fermi, e lo scrub non chiede niente al server
  const coperto = esatta && stato.fotogramma != null && Math.abs(stato.fotogramma - Math.min(playhead, duration - 0.01)) < 1e-6
  const serve = !empty && !playing
  const voluto = serve ? api.frameUrl(t, revision, width, prova) : null
  const [chiesto, setChiesto] = useState(voluto)
  const subito = !coperto || !!prova
  useEffect(() => {
    if (subito || !voluto) { setChiesto(voluto); return }
    // una grafica dal vivo e' gia' quella vera: la fotografia di controllo apre un browser, senza fretta
    const id = setTimeout(() => setChiesto(voluto), viveA(t).length ? 1500 : 300)
    return () => clearTimeout(id)
  }, [voluto, subito])
  const frame = useFrame(chiesto)
  const giusto = !!voluto && frame.url === voluto

  const urlProva = useProva(playing ? null : provaOp, t, Math.min(width, 960))

  // Cosa sta sopra alla composizione del browser. Dopo una modifica il
  // fotogramma nuovo arriva in un decimo di secondo: se il browser sa rifare
  // tutto si vede subito lui, altrimenti resta quello di prima — togliere e
  // rimettere un effetto a ogni ritocco sarebbe un lampeggio
  const ultimo = useRef({ url: null, t: null })
  const inMano = ritocco || !!bozza
  let sopra = null
  if (!playing && serve && !inMano) {
    if (prova) sopra = frame.url
    else if (provaOp) sopra = approssimato ? (urlProva || (ultimo.current.t === t ? ultimo.current.url : null)) : null
    else if (giusto) sopra = frame.url
    else if (!coperto && approssimato && ultimo.current.t === t) sopra = ultimo.current.url
  }
  useEffect(() => { if (giusto && !prova) ultimo.current = { url: frame.url, t } }, [giusto, frame.url, t, prova])

  const orologio = useRef(null)
  const onTempo = useCallback((x) => orologio.current?.(x), [])
  const onStato = useCallback((x) => setStato(x), [])
  const onErrore = useCallback((m) => setFailed(m), [])
  const vero = playing ? esatta : (coperto && !inMano && !provaOp) || giusto || !!urlProva
  const visto = conRitocco(conRitocco(project, ritoccoDi(provaOp)), bozza)

  return (
    <div className="preview">
      {empty ? (
        <div className="empty">
          The timeline is empty.<br />Import media with Ctrl+I, then drag it onto a track.
        </div>
      ) : (
        <>
          <TelaMonitor project={visto} playhead={playhead} onApprossimato={setApprossimato}
            esatto={sopra} zoom={zoom} onLargo={setLargo}
            spento={playing} orologio={orologio}
            strato={esatta && (
              <Esatto revision={revision} playhead={playhead} seek={seek} playing={playing} setPlaying={setPlaying}
                duration={duration} velocita={velocita} ciclo={ciclo} onStato={onStato} onErrore={onErrore} onTempo={onTempo}
                nascosto={!playing && (!coperto || inMano || !!provaOp || !!sopra)} />
            )}
            sopra={playing || pickArea || prova ? null : (m) => (
              <Gizmo {...m} project={visto} scelta={clip?.id ?? null} setScelta={setScelta} playhead={playhead}
                run={run} setError={setError} onBozza={setBozza} onApri={onApri} livello={livello} {...segni} />
            )} />
          {prova && !(prova.nodo && playing) ? !prova.muta && (
            <div className="badge prova">{prova.testo || (prova.nodo ? `Showing the step “${prova.label}” — V for the final picture` : `${prova.label} — click to apply`)}</div>
          ) : playing && stato.attesa ? (
            <div className="badge">Rendering this part…</div>
          ) : !vero && !failed && !frame.failed && (
            <div className="badge sottile">Preparing frame…</div>
          )}
        </>
      )}
      {segni?.indica && !empty && !playing && <BarraSegni refs={segni.refs} onInvia={onInviaSegni} onFine={onFineSegni} />}
      {onPunto && !empty && !playing && <PrendiColore url={voluto} onPunto={onPunto} onFine={onFinePunto} />}
      {pickArea && !empty && <AreaPicker onArea={onArea} onCancel={onCancelArea} />}
      {(failed || (frame.failed && !playing)) && (
        <div className="badge">{failed || 'Frame not available'}</div>
      )}
    </div>
  )
}

/**
 * Riquadro da disegnare sull'inquadratura, per indicare all'assistente un punto
 * preciso ("questo logo", "quella scritta"). Le misure tornano in frazioni del
 * fotogramma, quindi valgono a qualunque dimensione del monitor.
 */
function AreaPicker({ onArea, onCancel }) {
  const ref = useRef(null)
  const [box, setBox] = useState(null)

  useEffect(() => {
    const esc = (e) => { if (e.key === 'Escape') onCancel?.() }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [onCancel])

  const fotogramma = () => {
    const host = ref.current?.parentElement
    return host?.querySelector('.livecanvas') || host?.querySelector('img')
  }

  const down = (e) => {
    const r = ref.current.getBoundingClientRect()
    const x0 = e.clientX - r.left
    const y0 = e.clientY - r.top
    ref.current.setPointerCapture(e.pointerId)
    let ultimo = { x: x0, y: y0, w: 0, h: 0 }
    const move = (ev) => {
      const x1 = ev.clientX - r.left
      const y1 = ev.clientY - r.top
      ultimo = { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) }
      setBox(ultimo)
    }
    const up = () => {
      ref.current?.removeEventListener('pointermove', move)
      setBox(null)
      const f = fotogramma()?.getBoundingClientRect()
      if (!f || ultimo.w < 6 || ultimo.h < 6) return
      const ax = (r.left + ultimo.x - f.left) / f.width
      const ay = (r.top + ultimo.y - f.top) / f.height
      const x = Math.max(0, Math.min(1, ax))
      const y = Math.max(0, Math.min(1, ay))
      const w = Math.max(0, Math.min(1, ax + ultimo.w / f.width) - x)
      const h = Math.max(0, Math.min(1, ay + ultimo.h / f.height) - y)
      if (w > 0.005 && h > 0.005) onArea?.({ x, y, w, h, cx: r.left + ultimo.x + ultimo.w, cy: r.top + ultimo.y })
    }
    ref.current.addEventListener('pointermove', move)
    ref.current.addEventListener('pointerup', up, { once: true })
  }

  return (
    <div className="areapick" ref={ref} onPointerDown={down}>
      {box && <div className="areabox" style={{ left: box.x, top: box.y, width: box.w, height: box.h }} />}
      <div className="badge prova">Draw a box around what you mean · Esc cancels</div>
    </div>
  )
}
