import React, { useEffect, useRef, useState, useMemo, useLayoutEffect } from 'react'
import { useFamiglia } from './caratteri.js'
import { api } from './api.js'
import { aHex } from './colori.js'
import { segui, viveA, viveFra } from './monitor.js'
import { impronta, sampleKf } from './util.js'

// Livelli per le maniglie e le modifiche a video fermo. In riproduzione restano solo le
// grafiche html che stanno in cima (monitor.dal_vivo nel backend): e' la stessa pagina, con
// lo stesso motore che la fotografa all'export, sopra al video esatto di cio' che ha sotto.
const PRIMA = 3            // secondi d'anticipo con cui si carica la prossima grafica
const CSS_FILTRI = new Set(['color', 'blur', 'mirror', 'vignette'])

// clip generate: stanno sopra ai media della stessa traccia, come in graph.py
const GRAFICA = new Set(['text', 'color', 'html'])


/** Quanto della clip si vede al tempo t: dissolvenze in entrata e uscita. */
function opacitaClip(clip, tLocale) {
  let a = 1
  if (clip.fade_in > 0) a *= Math.min(1, tLocale / clip.fade_in)
  if (clip.fade_out > 0) {
    a *= Math.min(1, Math.max(0, (clip.duration - tLocale) / clip.fade_out))
  }
  return Math.max(0, Math.min(1, a))
}

/** Modalita' di fusione della clip -> mix-blend-mode, stessi nomi dove CSS li ha. */
const BLEND_CSS = {
  add: 'plus-lighter', multiply: 'multiply', screen: 'screen', overlay: 'overlay',
  softlight: 'soft-light', hardlight: 'hard-light', darken: 'darken', lighten: 'lighten',
  difference: 'difference', exclusion: 'exclusion', dodge: 'color-dodge', burn: 'color-burn',
}

/** Filtro CSS equivalente agli effetti della clip, per quelli che si possono. */
function filtroCss(clip, k) {
  const parti = []
  for (const e of clip.effects || []) {
    if (e.enabled === false) continue
    const p = e.params || {}
    if (e.type === 'color') {
      if (p.brightness) parti.push(`brightness(${1 + Number(p.brightness)})`)
      if (p.contrast != null && p.contrast !== 1) parti.push(`contrast(${p.contrast})`)
      if (p.saturation != null && p.saturation !== 1) parti.push(`saturate(${p.saturation})`)
    } else if (e.type === 'blur' && p.sigma) {
      parti.push(`blur(${Number(p.sigma) * k}px)`)
    }
  }
  return parti.join(' ')
}

/** Vero se tutto quello che c'e' sulla clip si sa rifare in CSS. */
function fedele(clip) {
  if (clip.type === 'adjust') return false   // corregge cio' che ha sotto: lo sa fare il render
  const fx = (clip.effects || []).filter((e) => e.enabled !== false)
  if (!fx.every((e) => CSS_FILTRI.has(e.type))) return false
  const tr = clip.transition_out
  if (tr && tr.type && tr.type !== 'dissolve' && tr.duration > 0) return false
  return true
}

export default function TelaMonitor({
  project, playhead, onApprossimato, esatto = null, zoom = 1, sopra = null,
  spento = false, strato = null, onLargo, orologio = null,
}) {
  const tela = useRef(null)
  const [htmlRett, setHtmlRett] = useState({})   // dove disegna ogni grafica html, in pixel di progetto
  const hostRef = useRef(null)
  const elementi = useRef(new Map())     // clip id -> elemento multimediale
  const [box, setBox] = useState(null)       // dimensione a schermo del canvas
  // clip html: iframe, ultimo tempo mandato, e un contatore per ricaricarle
  // quando la testina torna indietro su una pagina che non sa riavvolgersi
  const frames = useRef(new Map())
  const inviati = useRef(new Map())
  const [ricariche, setRicariche] = useState({})
  const [pronti, setPronti] = useState(0)
  const [pw, ph] = (project?.settings?.resolution || '1920x1080').split('x').map(Number)

  // dimensione del riquadro: serve a convertire i pixel di progetto in pixel a
  // schermo, esattamente come fa il riquadro di trasformazione
  useEffect(() => {
    const misura = () => {
      const el = hostRef.current
      if (!el || !el.clientWidth) return
      const w = el.clientWidth
      const h = el.clientHeight
      const scala = Math.min(w / pw, h / ph) * zoom
      setBox({ w: pw * scala, h: ph * scala, k: scala })
      onLargo?.(pw * scala)
    }
    misura()
    const ro = new ResizeObserver(misura)
    if (hostRef.current) ro.observe(hostRef.current)
    return () => ro.disconnect()
  }, [pw, ph, zoom])

  const [, setMappa] = useState(0)
  useEffect(() => segui(() => setMappa((n) => n + 1)), [])
  const vive = spento ? [...viveFra(playhead - 0.2, playhead + PRIMA)].join() : ''

  const attivi = useMemo(() => {
    if (!box) return []
    const ids = new Set(vive.split(','))
    const tracks = project?.tracks || []
    const solo = tracks.some(t => t.kind === 'video' && t.solo)
    const out = []
    for (const [z, track] of tracks.entries()) {
      if (track.kind !== 'video' || track.hidden || (solo && !track.solo)) continue
      for (const c of track.clips) {
        if (spento ? ids.has(c.id) && c.end > playhead - 0.2 && c.start < playhead + PRIMA
          : c.enabled !== false && playhead >= c.start - 1e-6 && playhead < c.end) out.push({ clip: c, z })
      }
    }
    // stesso ordine del compilatore (graph.build_video), altrimenti l'anteprima
    // mente: prima la traccia, poi dentro la traccia testi e colori sopra i
    // media e le clip che iniziano dopo sotto. Ordinare tutto insieme metteva
    // un titolo della traccia in fondo sopra una ripresa della traccia in alto:
    // qui si vedeva, nel file esportato no.
    return out.sort((a, b) => {
      if (a.z !== b.z) return a.z - b.z
      const grafica = (x) => (GRAFICA.has(x.clip.type) ? 1 : 0)
      if (grafica(a) !== grafica(b)) return grafica(a) - grafica(b)
      return b.clip.start - a.clip.start
    })
  }, [spento, box, project, playhead, vive])

  /** La pagina al suo istante; un messaggio solo quando il tempo cambia. */
  const manda = (clip, tLocale, misura) => {
    const fr = frames.current.get(clip.id)
    const tl = Math.max(0, Math.min(clip.duration, tLocale))
    if (!fr?.contentWindow || inviati.current.get(clip.id) === tl) return
    inviati.current.set(clip.id, tl)
    fr.contentWindow.postMessage({ vedit: 'seek', t: tl, misura }, '*')
  }
  const disponi = (clip, el, tLocale) => {
    const tr = clip.transform || {}
    const x = sampleKf(tr.x ?? 0, tLocale) * box.k
    const y = sampleKf(tr.y ?? 0, tLocale) * box.k
    const s = sampleKf(tr.scale ?? 1, tLocale)
    const rot = sampleKf(tr.rotation ?? 0, tLocale)
    const op = sampleKf(tr.opacity ?? 1, tLocale) * opacitaClip(clip, tLocale)
    const specchio = (clip.effects || []).find((e) => e.type === 'mirror' && e.enabled !== false)
    const sx = specchio?.params?.horizontal ? -s : s
    const sy = specchio?.params?.vertical ? -s : s
    el.style.transform = `translate(${x}px, ${y}px) scale(${sx}, ${sy}) rotate(${rot}deg)`
    el.style.opacity = String(op)
  }

  // In riproduzione comanda il tempo del video, a ogni fotogramma e senza passare da React.
  useLayoutEffect(() => {
    if (!orologio) return
    const fps = Number(project?.settings?.fps) || 30
    orologio.current = spento && box ? (t) => {
      const ora = Math.floor(t * fps + 1e-3) / fps
      const qui = viveA(t)
      for (const { clip } of attivi) {
        const el = elementi.current.get(clip.id)
        if (!el || clip.type !== 'html') continue
        const si = ora >= clip.start - 1e-6 && ora < clip.end - 1e-6 && qui.includes(clip.id)
        el.style.visibility = si ? 'visible' : 'hidden'
        manda(clip, ora - clip.start, false)
        disponi(clip, el, Math.max(0, ora - clip.start))
      }
    } : null
  })

  useLayoutEffect(() => {
    if (spento || !box) return
    let approssimato = (project?.master?.effects || []).some(e => e.enabled !== false)
    for (const { clip } of attivi) {
      const el = elementi.current.get(clip.id)
      if (!fedele(clip)) approssimato = true
      if (!el) continue
      const tLocale = playhead - clip.start
      if (clip.type === 'html') {
        manda(clip, tLocale, true)
        el.style.visibility = 'visible'
      }
      if (el.tagName === 'VIDEO' && el.readyState >= 1) {
        const dentro = Math.min((clip.in || 0) + tLocale * Math.abs(clip.speed || 1), el.duration || Infinity)
        if (Math.abs(el.currentTime - dentro) > 0.001) el.currentTime = dentro
      }
      if (el.style && box) {
        disponi(clip, el, tLocale)
        const f = filtroCss(clip, box.k)
        if (el.style.filter !== f) el.style.filter = f
        const mb = BLEND_CSS[clip.blend] || 'normal'
        if (el.style.mixBlendMode !== mb) el.style.mixBlendMode = mb
      }
    }
    onApprossimato?.(approssimato)
  }, [attivi, playhead, box, spento, project, pronti, onApprossimato])

  // le clip sparite dal DOM non devono restare in memoria
  useEffect(() => {
    const vivi = new Set(attivi.map((a) => a.clip.id))
    for (const id of [...elementi.current.keys()]) {
      if (!vivi.has(id)) elementi.current.delete(id)
    }
    for (const id of [...inviati.current.keys()]) {
      if (!vivi.has(id)) inviati.current.delete(id)
    }
  }, [attivi])

  // L'iframe e' in sandbox: risponde solo con messaggi. "ready" = documento
  // (ri)caricato, va riportato al tempo della testina; "reload" = gli si e'
  // chiesto di tornare indietro ma ha uno stato script che non si riavvolge.
  useEffect(() => {
    const ascolta = (ev) => {
      const d = ev.data
      if (!d || !['ready', 'reload', 'misura'].includes(d.vedit)) return
      for (const [id, fr] of frames.current) {
        if (fr.contentWindow !== ev.source) continue
        if (d.vedit === 'misura') {
          const r = d.r && d.r.every(Number.isFinite)
            ? { x: d.r[0] + d.r[2] / 2 - pw / 2, y: d.r[1] + d.r[3] / 2 - ph / 2, w: d.r[2], h: d.r[3] } : null
          setHtmlRett((o) => (JSON.stringify(o[id] ?? null) === JSON.stringify(r) ? o : { ...o, [id]: r }))
          continue
        }
        inviati.current.delete(id)
        if (d.vedit === 'reload') setRicariche((r) => ({ ...r, [id]: (r[id] || 0) + 1 }))
        else setPronti(n => n + 1)
      }
    }
    window.addEventListener('message', ascolta)
    return () => window.removeEventListener('message', ascolta)
  }, [pw, ph])

  const media = useMemo(() => Object.fromEntries((project?.media || []).map(m => [m.id, m])), [project?.media])
  const registra = (id) => (el) => { if (el) elementi.current.set(id, el); else elementi.current.delete(id) }
  const registraFrame = (id) => (el) => {
    if (el) frames.current.set(id, el)
    else frames.current.delete(id)
  }

  return (
    <div className="live" ref={hostRef}>
      {box && (
        <div className="livecanvas" ref={tela} style={{ width: box.w, height: box.h }}>
          {attivi.map(({ clip }, n) => {
            const m = clip.media ? media[clip.media] : null
            const chiave = clip.id
            if (clip.type === 'html') {
              return (
                <div key={`${chiave}:${ricariche[clip.id] || 0}`} ref={registra(chiave)}
                  className="livelayer livehtml" style={spento || viveA(playhead).includes(clip.id) ? { zIndex: 6 + n } : undefined}>
                  <iframe ref={registraFrame(chiave)} title={clip.name || 'html'}
                    // allow-scripts senza allow-same-origin: la pagina gira in
                    // un'origine opaca, non tocca l'editor ne' le sue API
                    sandbox="allow-scripts"
                    src={api.htmlUrl(clip.id, impronta(`${clip.html}|${clip.html_base || ''}|${project?.settings?.fps}`))}
                    width={pw} height={ph}
                    style={{ width: pw, height: ph, transform: `scale(${box.k})` }} />
                </div>
              )
            }
            if (clip.type === 'adjust') return null
            if (clip.type === 'text') return <Testo key={chiave} clip={clip} k={box.k} ref2={registra(chiave)} />
            if (clip.type === 'color') {
              return <div key={chiave} ref={registra(chiave)} className="livelayer"
                style={{ background: clip.color || 'black' }} />
            }
            if (m?.kind === 'image') {
              return <img key={chiave} ref={registra(chiave)} className="livelayer"
                src={api.streamUrl(clip.media, m)} alt="" style={{ objectFit: fitCss(clip.fit), ...nativo(clip, m, box) }} />
            }
            return (
              <video key={chiave} ref={registra(chiave)} className="livelayer"
                src={api.streamUrl(clip.media, m)} preload="metadata" playsInline muted
                onLoadedMetadata={() => setPronti(n => n + 1)}
                style={{ objectFit: fitCss(clip.fit), ...nativo(clip, m, box) }} />
            )
          })}
          {/* da fermi, dove il CSS non basta: il fotogramma vero di ffmpeg sopra
              a tutto, cosi' glitch, warp e LUT si giudicano senza cambiare modo */}
          {strato}
          {esatto && <img className="livelayer liveesatto" style={{ zIndex: 99 }} src={esatto} alt="" />}
        </div>
      )}
      {/* fuori dal canvas, che taglia: le maniglie stanno anche oltre il bordo */}
      {box && sopra && (
        <div className="livesopra" style={{ width: box.w, height: box.h }}>{sopra({ k: box.k, tela, htmlRett })}</div>
      )}
    </div>
  )
}

/** fit del progetto -> object-fit del CSS: stessi nomi, stesso significato. */
const fitCss = (fit) => (fit === 'cover' ? 'cover' : ['stretch', 'none'].includes(fit) ? 'fill' : 'contain')

/** fit none: la misura e' quella della sorgente in pixel di progetto, non del proxy a schermo. */
const nativo = (clip, m, box) => {
  if (clip.fit !== 'none' || !m?.resolution) return null
  const [w, h] = m.resolution.split('x').map((n) => n * box.k)
  return { inset: 'auto', width: w, height: h, left: (box.w - w) / 2, top: (box.h - h) / 2 }
}

/** Un colore del progetto con la sua opacita'. */
const velo = (c, a) => `${aHex(c || 'black') || '#000000'}${Math.round(Math.max(0, Math.min(1, a)) * 255).toString(16).padStart(2, '0')}`

const Testo = ({ clip, k, ref2 }) => {
  const t = clip.text || {}
  const famiglia = useFamiglia(t.font)
  return (
    // stessi margini del render (graph._drawtext): 6% dal bordo a cui e' allineato
    <div ref={ref2} className="livelayer livetext" data-livello={clip.id}
      style={{ justifyItems: { left: 'start', right: 'end' }[t.align] || 'center', padding: '0 6%' }}>
      <span style={{
        fontFamily: famiglia,
        fontSize: (t.font_size || 64) * k,
        color: t.color || 'white',
        textAlign: t.align || 'center',
        WebkitTextStroke: t.border_width ? `${t.border_width * k}px ${t.border_color || 'black'}` : undefined,
        background: t.box ? velo(t.box_color, t.box_opacity ?? 0.5) : undefined,
        textShadow: t.shadow_x || t.shadow_y ? `${t.shadow_x * k}px ${t.shadow_y * k}px 0 ${aHex(t.shadow_color) || 'black'}` : undefined,
        padding: t.box ? (t.box_padding ?? 20) * k : undefined,
        margin: t.box ? -(t.box_padding ?? 20) * k : undefined,
        whiteSpace: 'pre',      // il render non va a capo da solo: l'anteprima nemmeno
      }}>{t.text}</span>
    </div>
  )
}
