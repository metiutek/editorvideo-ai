import React, { useEffect, useRef, useState } from 'react'
import { api } from './api.js'
import { impronta, sampleKf } from './util.js'

/**
 * Riproduzione in tempo reale, senza passare da ffmpeg.
 *
 * L'anteprima fedele renderizza il filmato e poi lo riproduce: e' esatta ma si
 * aspetta. Qui invece il browser riproduce direttamente i proxy dei file e la
 * composizione la fa il motore grafico della pagina — posizione, scala,
 * opacita', dissolvenze e i pochi effetti che il CSS sa rifare. Niente da
 * preparare: si parte subito e lo scrub non renderizza nulla.
 *
 * Le clip html invece sono esatte anche qui: girano in un iframe con lo stesso
 * orologio virtuale che il render usa per fotografarle (htmlclip.py), e la
 * testina lo porta al fotogramma giusto con un messaggio.
 *
 * Il prezzo e' la fedelta': quello che il CSS non sa fare (LUT, chroma key,
 * glow, curve, stabilizzazione, tendine e scorrimenti) qui non si vede. Quando
 * capita, il componente lo dichiara con `onApprossimato` invece di mostrare
 * qualcosa di diverso dal render facendo finta di niente.
 */

// Effetti che il CSS riproduce fedelmente. Gli altri fanno scattare l'avviso.
const CSS_FILTRI = new Set(['color', 'blur', 'mirror', 'vignette'])

// secondi di anticipo con cui si prepara la ripresa dopo lo stacco
const ANTICIPO = 1.2

// clip generate: stanno sopra ai media della stessa traccia, come in graph.py
const GRAFICA = new Set(['text', 'color', 'html'])

const dbToVol = (db) => Math.min(1, Math.max(0, 10 ** ((Number(db) || 0) / 20)))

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

export default function LivePlayer({
  project, playhead, seek, playing, setPlaying, onApprossimato, esatto = null,
  velocita = 1, ciclo = null, zoom = 1, sopra = null,
}) {
  const tela = useRef(null)
  const [htmlRett, setHtmlRett] = useState({})   // dove disegna ogni grafica html, in pixel di progetto
  const hostRef = useRef(null)
  const elementi = useRef(new Map())     // clip id -> elemento multimediale
  const [attivi, setAttivi] = useState([])   // clip da tenere nel DOM
  const [box, setBox] = useState(null)       // dimensione a schermo del canvas
  const orologio = useRef({ da: 0, a: 0 })   // riferimento tempo reale -> timeline
  const attiviRef = useRef('')
  // clip html: iframe, ultimo tempo mandato, e un contatore per ricaricarle
  // quando la testina torna indietro su una pagina che non sa riavvolgersi
  const frames = useRef(new Map())
  const inviati = useRef(new Map())
  const [ricariche, setRicariche] = useState({})
  // la testina si legge da un riferimento: se entrasse fra le dipendenze del
  // ciclo, ogni suo aggiornamento lo ricostruirebbe azzerando l'orologio
  const testina = useRef(playhead)
  testina.current = playhead

  // il tempo davvero raggiunto: la testina di React resta indietro fino a un
  // decimo di secondo, e ripartire da quella a ogni modifica faceva un passo indietro
  const raggiunto = useRef(null)
  const cicloRef = useRef(ciclo)
  cicloRef.current = ciclo

  const duration = project?.duration || 0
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
    }
    misura()
    const ro = new ResizeObserver(misura)
    if (hostRef.current) ro.observe(hostRef.current)
    return () => ro.disconnect()
  }, [pw, ph, zoom])

  // Il solo vince su tutto il resto, esattamente come in Project.live_tracks:
  // se una traccia video e' in solo le altre non si disegnano, se una traccia
  // audio e' in solo le altre non suonano — comprese le clip appoggiate sulle
  // tracce video, che il mix del render esclude allo stesso modo. Senza questo
  // l'anteprima in diretta mostra e fa sentire roba che nel file non c'e'.
  const soloVideo = (project?.tracks || []).some((t) => t.kind === 'video' && t.solo)
  const soloAudio = (project?.tracks || []).some((t) => t.kind === 'audio' && t.solo)

  /** Vero se dalla traccia non deve uscire alcun suono. */
  const zittita = (track) =>
    track.muted || (soloAudio && !(track.kind === 'audio' && track.solo))

  /** Vero se la traccia non finisce nell'immagine composta. */
  const invisibile = (track) =>
    track.kind === 'video' && (track.hidden || (soloVideo && !track.solo))

  /**
   * Clip attive al tempo t, dal fondo verso l'alto come nel render.
   *
   * Nascosta e non-suona sono condizioni separate: una traccia video nascosta
   * porta comunque il suo audio nel mix, quindi la clip resta viva e si spegne
   * solo l'immagine. Toglierla del tutto farebbe sparire un suono che nel file
   * finale c'e'.
   */
  const visibili = (t) => {
    const out = []
    let livello = 0
    for (const track of project?.tracks || []) {
      // le tracce video si impilano nell'ordine della lista: la prima sta in fondo
      const z = track.kind === 'video' ? livello++ : -1
      for (const c of track.clips) {
        if (c.enabled === false) continue
        // le riprese che stanno per entrare si caricano prima, ferme e invisibili
        // sul loro attacco: montarle allo stacco lasciava un buco nero a ogni taglio
        const presto = c.type === 'media' && t < c.start - 1e-6 && t > c.start - ANTICIPO
        if (!presto && (t < c.start - 1e-6 || t > c.end + 1e-6)) continue
        out.push({ clip: c, track, z, disegna: !invisibile(track), presto })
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
  }

  // ---- ciclo di aggiornamento ----------------------------------------------
  useEffect(() => {
    let vivo = true
    let ultimoAvviso = null
    let ultimoSeek = 0
    // l'orologio si fissa solo quando parte la riproduzione: da li' in avanti
    // il tempo lo detta l'orologio della macchina, non i nostri aggiornamenti
    const da = playing && raggiunto.current != null && Math.abs(raggiunto.current - testina.current) < 0.3 * velocita
      ? raggiunto.current : testina.current
    orologio.current = { da: performance.now(), a: da }
    let fermoDa = 0          // fotogrammi passati senza che cambi niente
    let ultimoT = null
    let ultimiIds = null

    const passo = () => {
      if (!vivo) return
      const o = orologio.current
      const t = playing
        ? Math.min(duration, o.a + ((performance.now() - o.da) / 1000) * velocita)
        : testina.current
      raggiunto.current = playing ? t : null

      const c = cicloRef.current
      if (playing && c && c.b - c.a > 0.1 && t >= Math.min(c.b, duration) - 1e-3) {
        orologio.current = { da: performance.now(), a: c.a }
        seek(c.a, true)
        requestAnimationFrame(passo)
        return
      }

      if (playing && t >= duration - 1e-3) { setPlaying(false); seek(duration) }

      const ora = visibili(t)
      const ids = ora.map((v) => v.clip.id).join('|')
      if (ids !== attiviRef.current) {
        attiviRef.current = ids
        setAttivi(ora)
      }
      // Da fermi e senza novita' non c'e' niente da rifare: si controlla ancora
      // qualche volta (un video che finisce di caricarsi va riportato al punto),
      // poi due volte al secondo. Prima si riscrivevano stili e tempi di ogni
      // clip sessanta volte al secondo anche con l'editor lasciato aperto.
      if (!playing && t === ultimoT && ids === ultimiIds) {
        fermoDa++
        if (fermoDa > 30 && fermoDa % 30) { requestAnimationFrame(passo); return }
      } else fermoDa = 0
      ultimoT = t
      ultimiIds = ids

      // gli effetti del master toccano tutto il quadro, e il CSS non li rifa'
      let approssimato = (project?.master?.effects || []).some((e) => e.enabled !== false)
      for (const { clip, track, disegna, presto } of ora) {
        const el = elementi.current.get(clip.id)
        if (!el) continue
        if (presto) {
          if (el.tagName === 'VIDEO' || el.tagName === 'AUDIO') {
            if (!el.paused) el.pause()
            if (Math.abs(el.currentTime - (clip.in || 0)) > 0.05) el.currentTime = clip.in || 0
          }
          if (el.style) el.style.opacity = '0'
          continue
        }
        if (disegna && !fedele(clip)) approssimato = true

        const tLocale = t - clip.start
        const speed = Math.abs(clip.speed || 1)

        if (clip.type === 'html') {
          // un messaggio solo quando il tempo cambia: da fermi l'iframe non
          // lavora, in riproduzione avanza a passi di fotogramma come al render
          const fr = frames.current.get(clip.id)
          const tl = Math.max(0, Math.min(clip.duration, tLocale))
          if (fr?.contentWindow && inviati.current.get(clip.id) !== tl) {
            inviati.current.set(clip.id, tl)
            fr.contentWindow.postMessage({ vedit: 'seek', t: tl, misura: !playing }, '*')
          }
        }

        if (el.tagName === 'VIDEO' || el.tagName === 'AUDIO') {
          // oltre la fine del file il browser si ferma all'ultimo fotogramma:
          // chiedergli di piu' lo faceva cercare all'infinito
          const dentro = Math.min((clip.in || 0) + tLocale * speed, el.duration || Infinity)
          // il riallineamento costa un seek: si fa solo quando la deriva si
          // vede, altrimenti la riproduzione singhiozza a ogni fotogramma
          if (Math.abs(el.currentTime - dentro) > (playing ? 0.15 * Math.max(1, velocita) : 0.02)) el.currentTime = dentro
          const r = Math.min(16, Math.max(0.0625, speed * velocita))
          if (el.playbackRate !== r) el.playbackRate = r
          if (playing && el.paused) el.play().catch(() => {})
          if (!playing && !el.paused) el.pause()

          const gain = sampleKf(clip.audio?.gain_db ?? 0, tLocale)
          el.muted = zittita(track) || (clip.audio?.mute ?? false)
          // il volume della traccia e' animabile e il cursore arriva a 2x:
          // HTMLMediaElement accetta solo 0..1 e su un valore fuori scala lancia,
          // fermando il ciclo di aggiornamento e con esso tutta l'anteprima
          // tempi come in graph.py: il volume della traccia sulla clip, il master sulla timeline
          const vol = dbToVol(gain) * sampleKf(track.volume ?? 1, tLocale)
            * sampleKf(project?.master?.volume ?? 1, t)
            * opacitaAudio(clip, tLocale)
          el.volume = Math.min(1, Math.max(0, vol)) || 0
        }

        if (el.style && box) {
          const tr = clip.transform || {}
          const x = sampleKf(tr.x ?? 0, tLocale) * box.k
          const y = sampleKf(tr.y ?? 0, tLocale) * box.k
          const s = sampleKf(tr.scale ?? 1, tLocale)
          const rot = sampleKf(tr.rotation ?? 0, tLocale)
          // traccia nascosta o esclusa da un solo: resta viva per l'audio ma
          // non deve comparire nell'immagine
          const op = disegna
            ? sampleKf(tr.opacity ?? 1, tLocale) * opacitaClip(clip, tLocale)
            : 0
          const specchio = (clip.effects || []).find((e) => e.type === 'mirror' && e.enabled !== false)
          const sx = specchio?.params?.horizontal ? -s : s
          const sy = specchio?.params?.vertical ? -s : s
          el.style.transform = `translate(${x}px, ${y}px) scale(${sx}, ${sy}) rotate(${rot}deg)`
          el.style.opacity = String(op)
          const f = filtroCss(clip, box.k)
          if (el.style.filter !== f) el.style.filter = f
          const mb = BLEND_CSS[clip.blend] || 'normal'
          if (el.style.mixBlendMode !== mb) el.style.mixBlendMode = mb
        }
      }

      if (approssimato !== ultimoAvviso) {
        ultimoAvviso = approssimato
        onApprossimato?.(approssimato)
      }

      // la testina si aggiorna a ~10 Hz: a ogni fotogramma vorrebbe dire
      // ridisegnare mezza interfaccia sessanta volte al secondo
      if (playing && performance.now() - ultimoSeek > 100) {
        ultimoSeek = performance.now()
        seek(t, true)
      }
      requestAnimationFrame(passo)
    }

    const id = requestAnimationFrame(passo)
    return () => { vivo = false; cancelAnimationFrame(id) }
    // playhead di proposito fuori: si legge da testina.current
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, playing, duration, box, seek, setPlaying, velocita])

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
      }
    }
    window.addEventListener('message', ascolta)
    return () => window.removeEventListener('message', ascolta)
  }, [pw, ph])

  const media = Object.fromEntries((project?.media || []).map((m) => [m.id, m]))
  // `attivi` cambia solo quando cambia l'insieme delle clip visibili: le clip
  // vanno riprese dal progetto di adesso, se no testo, colore, fit e html
  // restavano quelli di quando la clip e' entrata sotto la testina
  const fresche = new Map()
  for (const tr of project?.tracks || []) for (const c of tr.clips) fresche.set(c.id, c)
  const registra = (id) => (el) => { if (el) elementi.current.set(id, el); else elementi.current.delete(id) }
  const registraFrame = (id) => (el) => {
    if (el) frames.current.set(id, el)
    else frames.current.delete(id)
  }

  return (
    <div className="live" ref={hostRef}>
      {box && (
        <div className="livecanvas" ref={tela} style={{ width: box.w, height: box.h }}>
          {attivi.map(({ clip: vecchia, track }) => {
            const clip = fresche.get(vecchia.id) || vecchia
            const m = clip.media ? media[clip.media] : null
            const chiave = clip.id
            if (track.kind === 'audio') {
              return <audio key={chiave} ref={registra(chiave)} src={api.streamUrl(clip.media, m)}
                preload="auto" />
            }
            if (clip.type === 'html') {
              return (
                <div key={`${chiave}:${ricariche[clip.id] || 0}`} ref={registra(chiave)}
                  className="livelayer livehtml">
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
                src={api.streamUrl(clip.media, m)} preload="auto" playsInline
                style={{ objectFit: fitCss(clip.fit), ...nativo(clip, m, box) }} />
            )
          })}
          {/* da fermi, dove il CSS non basta: il fotogramma vero di ffmpeg sopra
              a tutto, cosi' glitch, warp e LUT si giudicano senza cambiare modo */}
          {esatto && <img className="livelayer liveesatto" src={esatto} alt="" />}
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

/** Le dissolvenze valgono anche sull'audio, come nel render. */
function opacitaAudio(clip, tLocale) {
  const a = clip.audio || {}
  let v = 1
  if (a.fade_in > 0) v *= Math.min(1, tLocale / a.fade_in)
  if (a.fade_out > 0) v *= Math.min(1, Math.max(0, (clip.duration - tLocale) / a.fade_out))
  return Math.max(0, Math.min(1, v))
}

const Testo = ({ clip, k, ref2 }) => {
  const t = clip.text || {}
  return (
    // stessi margini del render (graph._drawtext): 6% dal bordo a cui e' allineato
    <div ref={ref2} className="livelayer livetext" data-livello={clip.id}
      style={{ justifyItems: { left: 'start', right: 'end' }[t.align] || 'center', padding: '0 6%' }}>
      <span style={{
        fontSize: (t.font_size || 64) * k,
        color: t.color || 'white',
        textAlign: t.align || 'center',
        WebkitTextStroke: t.border_width ? `${t.border_width * k}px ${t.border_color || 'black'}` : undefined,
        background: t.box ? `rgba(0,0,0,${t.box_opacity ?? 0.5})` : undefined,
        padding: t.box ? (t.box_padding ?? 20) * k : undefined,
        margin: t.box ? -(t.box_padding ?? 20) * k : undefined,
        whiteSpace: 'pre',      // il render non va a capo da solo: l'anteprima nemmeno
      }}>{t.text}</span>
    </div>
  )
}
