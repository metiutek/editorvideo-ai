import React, { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { segui, trattiPronti } from './monitor.js'
import Icon from './Icons.jsx'
import useMediaAssets from './mediaAssets.js'
import { corsie } from './pagine.js'
import { clamp, fmt, isKf, timecode } from './util.js'

// Larghezza della colonna con i nomi delle tracce. Deve restare uguale a
// --tl-head in styles.css: righello, testina e clip si posizionano da qui.
const HEAD = 150
const SNAP_PX = 8        // tolleranza di aggancio
const MORTI_PX = 3       // sotto questo scarto un clic resta un clic
export const ZOOM = [0.5, 600]   // pixel per secondo, minimo e massimo

const NESSUNA = []
const NIENTE = {}

export default function Timeline({
  project, playhead, seek, pxPerSec, selected, setSelected, run, setError,
  onPreset, onEffect, onTransition, trackH = 72, ask, playing = false,
  selezione = [], setSelezione, setPxPerSec, aggancio = true, tratto = null,
  onMenu, onMarker, comandi, tagliate = NESSUNA, tracce = null, segni = NIENTE,
}) {
  const scrollRef = useRef(null)
  const scrubbing = useRef(false)   // testina trascinata a mano: niente inseguimento
  const [drag, setDrag] = useState(null)   // modifica in corso, mostrata in anteprima
  // il rilascio legge qui: leggere lo stato dentro un aggiornatore significa
  // mettere un effetto collaterale dove React puo' rieseguirlo
  const dragRef = useRef(null)
  // letti dai gesti in corso: fra le dipendenze li farebbero ripartire
  const playheadRef = useRef(playhead)
  playheadRef.current = playhead
  // seek cambia a ogni avvio e pausa: le clip in memo ne ricevono uno fisso
  const seekRef = useRef(seek)
  seekRef.current = seek
  const vaiA = useCallback((t) => seekRef.current(t), [])
  const projectRef = useRef(project)
  projectRef.current = project
  const gesto = useRef(0)      // numero del trascinamento: due di fila sulla stessa clip sono due gesti
  const selRef = useRef(selezione)
  selRef.current = selezione
  const [riquadro, setRiquadro] = useState(null)   // selezione col rettangolo
  // tratto di timeline a schermo, in pixel e a blocchi: fuori non si disegna
  const [vista, setVista] = useState(null)

  // strisce e forme d'onda arrivano dalla cache condivisa con il pannello media:
  // sono gli stessi file, e dietro la forma d'onda c'e' la decodifica dell'audio
  // Solo i media che stanno in timeline, e prima di quelli del pannello: con
  // trecento file importati la striscia della clip appena messa non aspetta le altre
  const usati = useMemo(() => {
    const ids = new Set((project?.tracks || []).flatMap((t) => (t.clips || []).map((c) => c.media)))
    return (project?.media || []).filter((m) => ids.has(m.id))
  }, [project?.tracks, project?.media])
  const assets = useMediaAssets(usati, 0)
  const [renaming, setRenaming] = useState(null)   // id della traccia in rinomina
  const [giunzione, setGiunzione] = useState(null) // stacco sotto una transizione trascinata

  const duration = project?.duration || 0
  const width = Math.max(duration, 20) * pxPerSec + HEAD + 240

  // le tracce video si mostrano dall'alto verso il basso in ordine inverso:
  // l'ultima della lista e' quella disegnata sopra tutte
  const lanes = useMemo(() => {
    if (!project) return []
    const viste = corsie(project.tracks, tracce, project.media)
    const video = viste.filter((t) => t.kind === 'video').reverse()
    const audio = viste.filter((t) => t.kind === 'audio')
    return [...video, ...audio]
  }, [project, tracce])
  const nVideo = lanes.filter((t) => t.kind === 'video').length

  /**
   * Sposta una traccia di una posizione in su o in giu' *a schermo*.
   * Per il video le due cose sono invertite: in lista l'ultima e' quella
   * disegnata sopra, quindi salire di una riga significa alzare l'indice.
   */
  // useCallback non e' decorazione: queste finiscono fra le dipendenze del memo
  // che disegna le tracce. Ricreate a ogni render lo invaliderebbero sempre.
  const shiftTrack = useCallback((track, up) => {
    const same = project.tracks.filter((t) => t.kind === track.kind)
    const i = same.findIndex((t) => t.id === track.id)
    const next = track.kind === 'video' ? (up ? i + 1 : i - 1) : (up ? i - 1 : i + 1)
    if (next < 0 || next >= same.length) return
    run('move_track', { track_id: track.id, index: next }).catch((e) => setError(e.message))
  }, [project, run, setError])

  /**
   * Gli stacchi fra due clip attaccate.
   *
   * Sono il punto in cui si lascia una transizione, come negli altri montaggi:
   * prima bisognava selezionare la clip e poi applicarla, e non era ovvio che
   * la transizione fosse *della clip che finisce*.
   */
  const giunzioni = useCallback((track) => {
    const ordinate = [...track.clips].sort((a, b) => a.start - b.start)
    const out = []
    for (let i = 0; i < ordinate.length - 1; i++) {
      const a = ordinate[i]
      const b = ordinate[i + 1]
      if (Math.abs(b.start - a.end) > 0.001) continue   // c'e' un buco: niente stacco
      out.push({ id: `${a.id}|${b.id}`, t: a.end, clip: a.id })
    }
    return out
  }, [])

  /** Un marker si trascina nel tempo; senza muoverlo, il clic porta la testina li'. */
  const [spostaMk, setSpostaMk] = useState(null)
  const prendiMarker = (e, m) => {
    e.stopPropagation()
    if (e.button) return
    const x0 = e.clientX
    let t = null
    const mv = (ev) => {
      if (t == null && Math.abs(ev.clientX - x0) < 3) return
      t = Math.max(0, m.t + (ev.clientX - x0) / pxPerSec)
      const vicina = [playheadRef.current, ...project.tracks.flatMap((x) => x.clips.flatMap((c) => [c.start, c.end]))]
        .find((p) => aggancio && !ev.altKey && Math.abs(p - t) * pxPerSec < 7)
      if (vicina != null) t = vicina
      setSpostaMk({ id: m.id, t })
    }
    const su = () => {
      window.removeEventListener('pointermove', mv)
      window.removeEventListener('pointerup', su)
      window.removeEventListener('pointercancel', su)
      if (t == null) { seek(m.t); return }
      run('set_marker', { marker_id: m.id, t: round(t) }).catch((er) => setError(er.message)).finally(() => setSpostaMk(null))
    }
    window.addEventListener('pointermove', mv)
    window.addEventListener('pointerup', su)
    window.addEventListener('pointercancel', su)
  }

  const soloOn = useCallback(
    (kind) => project.tracks.some((t) => t.kind === kind && t.solo), [project])

  useEffect(() => { dragRef.current = drag }, [drag])

  const timeAt = useCallback((clientX) => {
    const el = scrollRef.current
    if (!el) return 0
    const rect = el.getBoundingClientRect()
    return Math.max(0, (clientX - rect.left + el.scrollLeft - HEAD) / pxPerSec)
  }, [pxPerSec])

  // Le zone di stacco servono solo mentre si trascina una transizione: sempre
  // attive coprivano i bordi delle clip vicine, che non si potevano piu' tirare.
  const [arrivaTransizione, setArrivaTransizione] = useState(false)
  useEffect(() => {
    const su = (e) => { if (e.dataTransfer?.types?.includes('text/transition')) setArrivaTransizione(true) }
    const giu = () => setArrivaTransizione(false)
    window.addEventListener('dragstart', su)
    window.addEventListener('dragend', giu)
    window.addEventListener('drop', giu)
    return () => {
      window.removeEventListener('dragstart', su)
      window.removeEventListener('dragend', giu)
      window.removeEventListener('drop', giu)
    }
  }, [])

  // ---- trascinamento di clip e maniglie di taglio -------------------------
  const startDrag = useCallback((e, clip, type) => {
    if (e.button) return      // il tasto destro apre il menu, non trascina
    e.stopPropagation()
    e.preventDefault()
    // preventDefault lascia il fuoco dov'era: con il cursore ancora nella chat
    // Canc e le altre scorciatoie finirebbero nel testo invece che sulla clip
    document.activeElement?.blur?.()
    // modificatori come negli editor desktop: Maiusc sul bordo = ripple, Ctrl
    // sul bordo = roll; Ctrl sulla clip = slip, Maiusc sulla clip = slide.
    // Senza muovere il mouse, Ctrl e Maiusc aggiungono la clip alla selezione.
    const ctrl = e.ctrlKey || e.metaKey
    const modo = type === 'move'
      ? (ctrl ? 'slip' : e.shiftKey ? 'slide' : 'move')
      : (e.shiftKey ? 'ripple' : ctrl ? 'roll' : 'trim')
    const sel = selRef.current
    const nelGruppo = sel.includes(clip.id)
    const aggiunge = type === 'move' && (ctrl || e.shiftKey)
    if (!aggiunge) {
      // trascinare una clip del gruppo muove il gruppo; toccarne un'altra lo scioglie
      if (nelGruppo && type === 'move') setSelezione([...sel.filter((x) => x !== clip.id), clip.id])
      else setSelected(clip.id)
    }
    if (clip.locked && !aggiunge) return
    setDrag({
      n: ++gesto.current, progetto: projectRef.current, finito: false,
      type, modo, id: clip.id, trackId: clip.trackId, kind: clip.kind, link: clip.link || null,
      gruppo: type === 'move' && modo === 'move' && nelGruppo ? sel : [clip.id],
      aggiunge, bloccata: clip.locked, x0: e.clientX, y0: e.clientY, mosso: false, guida: null,
      t0: timeAt(e.clientX),
      start: clip.start, duration: clip.duration, in: clip.in || 0,
      speed: clip.speed || 1,
      newStart: clip.start, newDuration: clip.duration, newIn: clip.in || 0,
      newTrack: clip.trackId,
    })
  }, [setSelected, setSelezione, timeAt])

  useEffect(() => {
    if (!drag) return
    // le clip che si muovono insieme (gruppo e collegate) non sono appigli:
    // agganciandosi alla loro vecchia posizione la clip tornava da dove veniva
    const tutte = project.tracks.flatMap((t) => t.clips)
    const legami = new Set(tutte.filter((c) => drag.gruppo.includes(c.id) && c.link).map((c) => c.link))
    const snapPoints = [0, playheadRef.current, ...(project.markers || []).map((m) => m.t)]
    if (tratto) snapPoints.push(...[tratto.a, tratto.b].filter((x) => x != null))
    for (const c of tutte) {
      if (drag.gruppo.includes(c.id) || (c.link && legami.has(c.link))) continue
      snapPoints.push(c.start, c.end)
    }

    /**
     * Aggancio ai bordi vicini: ritorna [valore, appiglio o null].
     *
     * La tolleranza nasce in pixel, ma va usata in secondi: allontanando lo
     * zoom quegli otto pixel diventavano quasi un secondo, e su una timeline
     * fitta di stacchi ogni posizione finiva agganciata a qualcosa — la clip
     * non si riusciva piu' a mettere dove si voleva. Il tetto di 0.25 s tiene
     * l'aggancio utile da vicino e innocuo da lontano. Alt lo disattiva del
     * tutto, come negli altri montaggi.
     */
    const snap = (v, libero) => {
      if (libero) return [v, null]
      let best = v, bestD = Math.min(0.25, SNAP_PX / pxPerSec), g = null
      for (const p of snapPoints) {
        const d = Math.abs(p - v)
        if (d < bestD) { best = p; bestD = d; g = p }
      }
      return [best, g]
    }
    // una clip spostata si aggancia con la testa o con la coda, quella piu' vicina
    const snapClip = (v, dur, libero) => {
      const [a, ga] = snap(v, libero)
      const [b, gb] = snap(v + dur, libero)
      if (gb != null && (ga == null || Math.abs(b - dur - v) < Math.abs(a - v))) return [Math.max(0, b - dur), gb]
      return [a, ga]
    }

    const corsie = () => Array.from(document.querySelectorAll('[data-lane]')).map((el) => ({
      id: el.dataset.lane, kind: el.dataset.kind, rect: el.getBoundingClientRect(),
    }))

    const onMove = (e) => {
      const fermo = Math.abs(e.clientX - drag.x0) <= MORTI_PX && Math.abs(e.clientY - drag.y0) <= MORTI_PX
      if (drag.bloccata || dragRef.current?.finito || (fermo && !dragRef.current?.mosso)) return
      // vicino ai bordi la timeline scorre: si arriva anche dove non si vede
      const el = scrollRef.current
      const r = el?.getBoundingClientRect()
      if (r?.width > HEAD + 120) {
        if (e.clientX > r.right - 30) el.scrollLeft += 18
        else if (e.clientX < r.left + HEAD + 20) el.scrollLeft -= 18
      }
      const libero = e.altKey === aggancio     // Alt fa il contrario dell'impostazione
      const dt = timeAt(e.clientX) - drag.t0
      setDrag((d) => {
        if (!d) return d
        const next = { ...d, mosso: true, guida: null }
        if (d.modo === 'slip') {
          // come la pellicola sotto la finestra: trascinare a destra mostra fotogrammi prima
          next.newIn = Math.max(0, d.in - dt * d.speed)
        } else if (d.type === 'move') {
          const [v, g] = snapClip(d.start + dt, d.duration, libero)
          next.newStart = Math.max(0, v)
          next.guida = g
          if (d.modo === 'move') {
            const lane = corsie().find(
              (l) => e.clientY >= l.rect.top && e.clientY <= l.rect.bottom && l.kind === d.kind)
            next.newTrack = lane ? lane.id : d.trackId
          }
        } else if (d.type === 'trim-r') {
          const [v, g] = snap(d.start + d.duration + dt, libero)
          next.newDuration = Math.max(0.05, v - d.start)
          next.guida = g
        } else {
          // il bordo sinistro consuma sorgente: cambiano start, durata e attacco
          const limit = d.start + d.duration - 0.05
          const [v, g] = snap(d.start + dt, libero)
          const ns = clamp(v, Math.max(0, d.start - d.in / d.speed), limit)
          const shift = ns - d.start
          next.newStart = ns
          next.newDuration = d.duration - shift
          next.newIn = Math.max(0, d.in + shift * d.speed)
          next.guida = g
        }
        dragRef.current = next
        return next
      })
    }

    const onUp = () => {
      const d = dragRef.current
      if (!d?.mosso) setDrag(null)
      if (!d) return
      if (!d.mosso) {
        const sel = selRef.current
        if (d.aggiunge) setSelezione(sel.includes(d.id) ? sel.filter((x) => x !== d.id) : [...sel, d.id])
        else if (d.type === 'move' && sel.length > 1) setSelected(d.id)
        return
      }
      if (d.aggiunge) setSelected(d.id)
      const moved =
        Math.abs(d.newStart - d.start) > 1e-3 ||
        Math.abs(d.newDuration - d.duration) > 1e-3 ||
        Math.abs(d.newIn - d.in) > 1e-3 ||
        d.newTrack !== d.trackId
      if (!moved) { setDrag(null); return }
      // la clip resta dov'e' stata lasciata finche' il server non risponde:
      // toglierla prima la faceva tornare indietro per un istante
      const fermo = { ...d, finito: true, guida: null }
      dragRef.current = fermo
      setDrag(fermo)
      const manda = (op, args) => run(op, args).catch((err) => setError(err.message))
        .finally(() => setDrag((x) => (x?.n === d.n ? null : x)))
      if (d.modo === 'slip') {
        manda('slip_clip', { clip_id: d.id, delta: round(d.newIn - d.in) })
      } else if (d.modo === 'slide') {
        manda('slide_clip', { clip_id: d.id, delta: round(d.newStart - d.start) })
      } else if (d.modo === 'ripple') {
        const args = d.type === 'trim-r'
          ? { clip_id: d.id, edge: 'end', delta: round(d.newDuration - d.duration) }
          : { clip_id: d.id, edge: 'start', delta: round(d.newStart - d.start) }
        manda('ripple_trim', args)
      } else if (d.modo === 'roll') {
        if (d.type === 'trim-r') {
          manda('roll_edit', { clip_id: d.id, delta: round(d.newDuration - d.duration) })
        } else {
          // il bordo sinistro e' il taglio con la clip prima: si sposta quello
          const track = project.tracks.find((t) => t.id === d.trackId)
          const prima = track?.clips.find((c) => c.id !== d.id && Math.abs(c.end - d.start) < 1e-3)
          if (!prima) { setDrag(null); setError('Roll: no clip butted before this one'); return }
          manda('roll_edit', { clip_id: prima.id, delta: round(d.newStart - d.start) })
        }
      } else if (d.type === 'move' && d.gruppo.length > 1) {
        const pari = project.tracks.filter((t) => t.kind === d.kind).map((t) => t.id)
        // un'altra traccia vale per tutte solo se il gruppo e' tutto di un tipo
        const misto = project.tracks.some((t) => t.kind !== d.kind && t.clips.some((c) => d.gruppo.includes(c.id)))
        manda('move_clips', { clip_ids: d.gruppo, delta: round(d.newStart - d.start),
          layers: misto ? 0 : pari.indexOf(d.newTrack) - pari.indexOf(d.trackId) })
      } else {
        const args = d.type === 'move'
          ? { clip_id: d.id, start: round(d.newStart), track_id: d.newTrack }
          : { clip_id: d.id, start: round(d.newStart), duration: round(d.newDuration), in_: round(d.newIn) }
        manda(d.type === 'move' ? 'move_clip' : 'set_clip', args)
      }
    }
    const annulla = () => { dragRef.current = null; setDrag(null) }
    const esc = (e) => {
      if (e.key !== 'Escape') return
      e.preventDefault(); e.stopPropagation(); annulla()
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp, { once: true })
    window.addEventListener('pointercancel', annulla)
    window.addEventListener('keydown', esc, true)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', annulla)
      window.removeEventListener('keydown', esc, true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag?.n, pxPerSec, project, run, setError, timeAt, aggancio, tratto])

  /** Trascinando sul vuoto di una corsia si selezionano le clip toccate dal riquadro. */
  const startRiquadro = useCallback((e) => {
    if (e.button || !e.target.classList.contains('lane')) return
    document.activeElement?.blur?.()
    const tiene = e.ctrlKey || e.metaKey || e.shiftKey ? selRef.current : []
    if (!tiene.length) setSelezione([])
    const x0 = e.clientX, y0 = e.clientY, t0 = timeAt(e.clientX)
    let mosso = false
    const move = (ev) => {
      if (!mosso && Math.abs(ev.clientX - x0) <= MORTI_PX && Math.abs(ev.clientY - y0) <= MORTI_PX) return
      mosso = true
      const t1 = timeAt(ev.clientX)
      const [a, b] = [Math.min(t0, t1), Math.max(t0, t1)]
      const [su, giu] = [Math.min(y0, ev.clientY), Math.max(y0, ev.clientY)]
      const el = scrollRef.current
      const r = el.getBoundingClientRect()
      setRiquadro({ a, b, su: su - r.top + el.scrollTop, giu: giu - r.top + el.scrollTop })
      const dentro = [...document.querySelectorAll('[data-lane]')].filter((l) => {
        const k = l.getBoundingClientRect()
        return k.bottom > su && k.top < giu
      }).map((l) => l.dataset.lane)
      const presi = projectRef.current.tracks.filter((t) => dentro.includes(t.id))
        .flatMap((t) => t.clips).filter((c) => c.start < b && c.end > a).map((c) => c.id)
      setSelezione([...tiene.filter((x) => !presi.includes(x)), ...presi])
    }
    const fine = () => {
      setRiquadro(null)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', fine)
      window.removeEventListener('pointercancel', fine)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', fine)
    window.addEventListener('pointercancel', fine)
  }, [setSelezione, timeAt])

  // ---- righello ------------------------------------------------------------
  const scrub = (e) => {
    if (e.button) return
    document.activeElement?.blur?.()
    scrubbing.current = true
    seek(timeAt(e.clientX))
    const onMove = (ev) => seek(timeAt(ev.clientX))
    window.addEventListener('pointermove', onMove)
    const fine = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', fine)
      window.removeEventListener('pointercancel', fine)
      scrubbing.current = false
    }
    window.addEventListener('pointerup', fine)
    window.addEventListener('pointercancel', fine)
  }

  // ---- zoom e parte visibile ----------------------------------------------
  // Cambiando scala resta fermo il punto sotto il puntatore (rotella) o la
  // testina (tasti e cursore): prima la vista scappava e bisognava ricercarla.
  const ancora = useRef(null)
  const scalaPrima = useRef(pxPerSec)
  useLayoutEffect(() => {
    const el = scrollRef.current
    const prima = scalaPrima.current
    scalaPrima.current = pxPerSec
    if (!el || prima === pxPerSec) return
    let a = ancora.current
    ancora.current = null
    if (!a) {
      const x = playheadRef.current * prima - el.scrollLeft
      a = x >= 0 && x <= el.clientWidth - HEAD ? { t: playheadRef.current, x }
        : { t: el.scrollLeft / prima, x: 0 }
    }
    el.scrollLeft = Math.max(0, a.t * pxPerSec - a.x)
  }, [pxPerSec])

  const haProgetto = !!project
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return undefined
    const rotella = (e) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()       // se no il browser ingrandisce la pagina
        const x = e.clientX - el.getBoundingClientRect().left - HEAD
        setPxPerSec?.((p) => {
          const n = clamp(p * Math.exp(-clamp(e.deltaY, -120, 120) * 0.002), ...ZOOM)
          if (n !== p) ancora.current = { t: (el.scrollLeft + x) / p, x }
          return n
        })
      } else if (e.shiftKey && !e.deltaX) {
        e.preventDefault()
        el.scrollLeft += e.deltaY
      }
    }
    const guarda = () => {
      // senza misura (scheda nascosta, test) si disegna tutto
      if (!el.clientWidth) { setVista(null); return }
      const passo = Math.max(400, el.clientWidth / 2)
      const a = Math.floor(el.scrollLeft / passo) * passo - passo
      const b = a + el.clientWidth + passo * 3
      setVista((v) => (v && v.a === a && v.b === b ? v : { a, b }))
    }
    guarda()
    el.addEventListener('wheel', rotella, { passive: false })
    el.addEventListener('scroll', guarda, { passive: true })
    const ro = new ResizeObserver(guarda)
    ro.observe(el)
    return () => {
      el.removeEventListener('wheel', rotella)
      el.removeEventListener('scroll', guarda)
      ro.disconnect()
    }
  }, [haProgetto, setPxPerSec])

  if (comandi) {
    comandi.current = {
      adatta: () => {
        const w = scrollRef.current?.clientWidth || 0
        if (w && duration) { setPxPerSec?.(clamp((w - HEAD - 30) / duration, ...ZOOM)); scrollRef.current.scrollLeft = 0 }
      },
    }
  }

  /**
   * La timeline segue la testina. In riproduzione la testina usciva dal bordo
   * destro e non si vedeva piu' a che punto fosse il video: quando arriva vicino
   * al bordo la vista gira pagina e la rimette a sinistra, come negli altri
   * montaggi. Da ferma (Home, salto a un marcatore) la si riporta in vista solo
   * se e' fuori. Mai mentre la si trascina: scorrere sotto il puntatore
   * cambierebbe il tempo letto da timeAt e la testina scapperebbe in avanti.
   */
  useEffect(() => {
    const el = scrollRef.current
    if (!el || scrubbing.current) return
    const x = HEAD + playhead * pxPerSec
    const sinistra = el.scrollLeft + HEAD          // primo pixel visibile dopo i nomi
    const destra = el.scrollLeft + el.clientWidth
    const visibile = destra - sinistra
    if (visibile <= 0) return
    const margine = Math.min(60, visibile * 0.1)
    if (playing) {
      if (x > destra - margine || x < sinistra) el.scrollLeft = Math.max(0, x - HEAD - margine)
    } else if (x < sinistra || x > destra) {
      el.scrollLeft = Math.max(0, x - HEAD - visibile / 2)
    }
  }, [playhead, pxPerSec, playing])

  const fps = project?.settings?.fps || 30
  // circa una tacca ogni 100px, sempre su un fotogramma intero
  const step = useMemo(() => {
    const target = 100 / pxPerSec
    const steps = [...[1, 2, 5, 10, 15].map((n) => n / fps).filter((x) => x < 1),
      1, 2, 5, 10, 15, 30, 60, 120, 300, 600]
    return steps.find((s) => s >= target) || 600
  }, [pxPerSec, fps])
  const ticks = useMemo(() => {
    const out = []
    // solo le tacche a schermo: da vicino, su un video lungo, sono migliaia
    const fine = Math.max(duration, 20) + step
    const da = vista ? Math.max(0, Math.floor(vista.a / pxPerSec / step)) : 0
    const a = vista ? Math.min(fine, vista.b / pxPerSec) : fine
    for (let i = da; i * step <= a; i++) out.push(Math.round(i * step * 1000) / 1000)
    return out
  }, [pxPerSec, duration, vista, step])

  const mediaById = useMemo(
    () => Object.fromEntries((project?.media || []).map((m) => [m.id, m])),
    [project?.media])

  /**
   * Il corpo della timeline (tracce, clip, strisce di fotogrammi, forme d'onda)
   * non dipende dalla posizione della testina: quella muove solo una riga
   * verticale. Tenerlo in un memo a parte evita di ricostruire l'intero albero
   * a ogni `pointermove` — su questo progetto sono 59 clip con immagini e SVG
   * ridisegnate un centinaio di volte al secondo durante uno scrub, ed era il
   * motivo per cui la timeline si impastava.
   */
  // la clip collegata a quella selezionata (il suo audio, o il suo video)
  const linkSel = useMemo(() => {
    for (const t of project?.tracks || []) {
      const c = t.clips.find((x) => x.id === selected)
      if (c) return c.link || null
    }
    return null
  }, [project?.tracks, selected])

  const legamiSel = useMemo(() => new Set((project?.tracks || []).flatMap((t) => t.clips)
    .filter((c) => c.link && selezione.includes(c.id)).map((c) => c.link)), [project?.tracks, selezione])

  const corpo = useMemo(() => {
    if (!project) return null
    const entrate = new Set(project.tracks.flatMap(t => t.clips.map(c => c.crossfade_to)).filter(Boolean))
    return (
      <>
          {lanes.map((track) => {
            const off = track.kind === 'video' ? track.hidden : track.muted
            // con un solo attivo altrove la traccia non finisce nel render
            const silenced = !track.solo && soloOn(track.kind)
            const set = (patch) => run('set_track', { track_id: track.id, ...patch })
              .catch((e) => setError(e.message))
            // sotto una certa altezza i controlli non ci starebbero: si tiene
            // il nome e i pulsanti essenziali, cosi' 20 tracce restano leggibili
            const compact = trackH < 62
            return (
            // stessa altezza per video e audio: la testata ha gli stessi comandi
            // in entrambi i casi, quindi una traccia piu' bassa non li conterrebbe
            <div key={track.id}
              style={{ height: trackH }}
              className={`track ${track.kind} ${compact ? 'compact' : ''}`
                + `${off || silenced ? ' off' : ''}${track.locked ? ' locked' : ''}`}>
              <div className="track-head">
                <div className="trow">
                  {renaming === track.id ? (
                    <input
                      className="rename" autoFocus defaultValue={track.name || track.id}
                      onBlur={(e) => {
                        // Esc segna il campo come annullato: il blur che segue
                        // allo smontaggio non deve salvare il nome a meta'
                        if (e.target.dataset.annulla) return
                        const nome = e.target.value.trim()
                        if (nome && nome !== (track.name || track.id)) set({ name: nome })
                        setRenaming(null)
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') e.currentTarget.blur()
                        if (e.key === 'Escape') { e.currentTarget.dataset.annulla = '1'; setRenaming(null) }
                      }} />
                  ) : (
                    <span className="tname" title="Double-click to rename"
                      onDoubleClick={() => setRenaming(track.id)}>{track.name || track.id}</span>
                  )}
                  {track.kind === 'video' && nVideo > 1 && (
                    // chi copre chi non si indovina dal nome: la traccia in alto
                    // copre quelle sotto, come i livelli di un programma di grafica
                    <span className={`strato ${lanes[0]?.id === track.id ? 'davanti' : ''}`}
                      title="Video tracks at the top cover the ones below">
                      {lanes[0]?.id === track.id ? 'Front' : track.id === lanes[nVideo - 1]?.id ? 'Back' : ''}
                    </span>
                  )}
                  <button className="icon sm"
                    title={track.kind === 'video' ? 'Bring forward: covers the tracks below' : 'Move up'}
                    disabled={lanes[0]?.id === track.id}
                    onClick={() => shiftTrack(track, true)}><Icon name="su" size={13} /></button>
                  <button className="icon sm"
                    title={track.kind === 'video' ? 'Send backward: the tracks above cover it' : 'Move down'}
                    disabled={lanes[lanes.length - 1]?.id === track.id}
                    onClick={() => shiftTrack(track, false)}><Icon name="giu" size={13} /></button>
                </div>
                <div className="trow">
                  <button className={`icon sm ${off ? '' : 'on'}`}
                    title={track.kind === 'video'
                      ? (track.hidden ? 'Track hidden: click to show it' : 'Hide the track')
                      : (track.muted ? 'Track muted: click to unmute it' : 'Mute the track')}
                    onClick={() => set(track.kind === 'video'
                      ? { hidden: !track.hidden } : { muted: !track.muted })}>
                    <Icon size={14} name={track.kind === 'video'
                      ? (track.hidden ? 'occhioNo' : 'occhio')
                      : (track.muted ? 'altoparlanteNo' : 'altoparlante')} />
                  </button>
                  <button className={`icon sm ${track.solo ? 'solo' : ''}`}
                    title={track.solo ? 'Solo on: click to turn it off' : 'Solo: isolate this track'}
                    onClick={() => set({ solo: !track.solo })}
                    >S</button>
                  <button className={`icon sm ${track.locked ? 'lock' : ''}`}
                    title={track.locked ? 'Track locked: click to unlock'
                      : 'Lock: protects the clips from changes'}
                    onClick={() => set({ locked: !track.locked })}>
                    <Icon size={14} name={track.locked ? 'lucchetto' : 'lucchettoAperto'} />
                  </button>
                  <span className="spacer" />
                  <button className="icon sm danger" title="Delete the track" disabled={track.locked}
                    onClick={() => {
                      if (!track.clips.length) {
                        run('remove_track', { track_id: track.id }).catch((e) => setError(e.message))
                        return
                      }
                      ask({
                        title: 'Delete the track?',
                        message: `${track.name || track.id} contains ${track.clips.length} clips. `
                          + 'They will be deleted together with the track.',
                        ok: 'Delete', danger: true,
                        onOk: () => run('remove_track', { track_id: track.id })
                          .catch((e) => setError(e.message)),
                      })
                    }}><Icon name="cestino" size={13} /></button>
                </div>
                {/* una traccia di soli titoli non ha un volume da regolare */}
                {(track.kind === 'audio' || track.clips.some((c) => c.media && (project.media || []).find((m) => m.id === c.media)?.audio))
                  && <Volume valore={track.volume} onCambia={(volume) => set({ volume })} />}
              </div>

              <div
                className="lane"
                data-lane={track.id}
                data-kind={track.kind}
                onPointerDown={startRiquadro}
                onContextMenu={(e) => {
                  e.preventDefault()
                  if (e.target.classList.contains('lane')) onMenu?.({ x: e.clientX, y: e.clientY, traccia: track.id, t: timeAt(e.clientX) })
                }}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault()
                  const mediaId = e.dataTransfer.getData('text/media')
                  if (!mediaId) return
                  const inPoint = parseFloat(e.dataTransfer.getData('text/inpoint'))
                  const length = parseFloat(e.dataTransfer.getData('text/length'))
                  // come negli editor desktop: il video su questa traccia, il suo audio sotto
                  const args = { media_id: mediaId, track_id: track.id, start: round(timeAt(e.clientX)), audio_collegato: true }
                  if (!Number.isNaN(inPoint)) args.in_ = round(inPoint)
                  if (!Number.isNaN(length)) args.duration = round(length)
                  run('add_clip', args).catch((err) => setError(err.message))
                }}
              >
                {track.clips.map((clip) => {
                  let start = clip.start, dur = clip.duration, inPoint = clip.in || 0
                  let modo = null
                  if (drag?.mosso) {
                    const sua = drag.id === clip.id
                    const legata = clip.link && clip.link === drag.link
                    if (sua || (legata && drag.gruppo.length === 1)) {
                      start = drag.newStart; dur = drag.newDuration; inPoint = drag.newIn
                      if (sua && drag.type === 'move' && drag.newTrack !== track.id) return null
                      if (sua && !['move', 'trim'].includes(drag.modo)) {
                        modo = `${drag.modo} ${segnato(
                          drag.modo === 'slip' ? drag.newIn - drag.in
                            : drag.modo === 'slide' || drag.type === 'trim-l' ? drag.newStart - drag.start
                              : drag.newDuration - drag.duration)}`
                      }
                    } else if (drag.gruppo.length > 1 && drag.progetto === project && (drag.gruppo.includes(clip.id) || (clip.link && legamiSel.has(clip.link)))) {
                      start = Math.max(0, clip.start + drag.newStart - drag.start)
                    }
                  }
                  // fuori dallo schermo non si disegna (quella trascinata si')
                  if (vista && drag?.id !== clip.id
                    && ((start + dur) * pxPerSec < vista.a || start * pxPerSec > vista.b)) return null
                  const media = mediaById[clip.media]
                  return (
                    <ClipVista key={clip.id} clip={clip} trackId={track.id} kind={track.kind}
                      run={run} setError={setError} incrocio={entrate.has(clip.id)}
                      locked={track.locked} media={media} start={start} dur={dur} inPoint={inPoint} modo={modo}
                      pxPerSec={pxPerSec} strip={assets.strip(media)} peaks={assets.peaks(media)}
                      sel={selezione.includes(clip.id)} tagliata={tagliate.includes(clip.id)}
                      gemella={!!clip.link && clip.link === linkSel && !selezione.includes(clip.id)}
                      startDrag={startDrag} onMenu={onMenu} setSelected={setSelected}
                      onPreset={onPreset} onEffect={onEffect} onTransition={onTransition}
                      segni={segni[clip.id]} seek={vaiA} />
                  )
                })}

                {/* anteprima della clip trascinata su un'altra traccia */}
                {/* bersagli per le transizioni lasciate sullo stacco */}
                {track.kind === 'video' && giunzioni(track).map((g) => (
                  <div
                    key={g.id}
                    className={`giunzione ${giunzione === g.id ? 'on' : ''}`}
                    style={{ left: g.t * pxPerSec }}
                    title="Drop a transition here"
                    onDragOver={(e) => {
                      if (!e.dataTransfer.types.includes('text/transition')) return
                      e.preventDefault()
                      e.stopPropagation()
                      setGiunzione(g.id)
                    }}
                    onDragLeave={() => setGiunzione((x) => (x === g.id ? null : x))}
                    onDrop={(e) => {
                      const tipo = e.dataTransfer.getData('text/transition')
                      if (!tipo) return
                      e.preventDefault()
                      e.stopPropagation()
                      setGiunzione(null)
                      const d = parseFloat(e.dataTransfer.getData('text/duration')) || 1
                      onTransition?.(tipo, d, g.clip)
                    }}
                  />
                ))}

                {drag && drag.type === 'move' && drag.newTrack === track.id &&
                  drag.trackId !== track.id && (
                    <div className="clip sel" style={{
                      left: drag.newStart * pxPerSec,
                      width: Math.max(6, drag.newDuration * pxPerSec), opacity: .7,
                    }} />
                  )}
              </div>
            </div>
            )
          })}

          {/* le tracce non hanno un numero fisso: si aggiungono da qui, dove si
              guarda quando ne serve una in piu' */}
          <div className="track addtrack">
            <div className="track-head">
              <button onClick={() => run('add_track', { kind: 'video' })
                .catch((e) => setError(e.message))} title="Add a video track">
                <Icon name="piu" size={12} />Video</button>
              <button onClick={() => run('add_track', { kind: 'audio' })
                .catch((e) => setError(e.message))} title="Add an audio track">
                <Icon name="piu" size={12} />Audio</button>
            </div>
          </div>
      </>
    )
  }, [project, lanes, drag, assets, selezione, tagliate, legamiSel, linkSel, setSelected, pxPerSec, trackH,
      renaming, mediaById, run, setError, onPreset, onEffect, onTransition, ask, giunzione, giunzioni,
      shiftTrack, soloOn, startDrag, startRiquadro, timeAt, onMenu, vista, segni, vaiA])

  if (!project) return <div className="timeline" />

  return (
    <div className={`timeline ${arrivaTransizione ? 'arriva-transizione' : ''}`}>
      <div className="tl-scroll" ref={scrollRef}>
        <div className="tl-inner" style={{ width }}>
          <div className="ruler" style={{ width, '--passo': `${(step * pxPerSec) / 5}px` }} onPointerDown={scrub}>
            {/* copre le tacche che scorrerebbero sotto la colonna dei nomi */}
            <div className="corner" />
            <TrattiPronti pxPerSec={pxPerSec} />
            {ticks.map((t) => (
              <div key={t} className="tick" style={{ left: HEAD + t * pxPerSec }}>
                <span>{timecode(t, fps)}</span>
              </div>
            ))}
            {tratto && (
              <div className="tratto" style={{ left: HEAD + (tratto.a ?? 0) * pxPerSec,
                width: Math.max(2, ((tratto.b ?? duration) - (tratto.a ?? 0)) * pxPerSec) }} />
            )}
            {(project.markers || []).map((m) => {
              const t = spostaMk?.id === m.id ? spostaMk.t : m.t
              return (
                <button key={m.id} className={`marker ${m.duration > 0 ? 'lungo' : ''}`}
                  style={{ left: HEAD + t * pxPerSec, '--colore': m.color, '--lungo': `${(m.duration || 0) * pxPerSec}px` }}
                  title={`${m.note || 'Marker'} · ${fmt(t)}\nDrag: move · Double-click: note, colour, length`} aria-label={`marker ${m.note || fmt(m.t)}`}
                  onPointerDown={(e) => prendiMarker(e, m)}
                  onDoubleClick={() => onMarker?.(m)}
                  onContextMenu={(e) => { e.preventDefault(); onMenu?.({ x: e.clientX, y: e.clientY, marker: m }) }}>
                  <i />{m.note && <span>{m.note}</span>}
                </button>
              )
            })}
          </div>

          {corpo}

          {(project.markers || []).map((m) => (
            <div key={m.id} className="marker-riga" style={{ '--colore': m.color,
              left: HEAD + (spostaMk?.id === m.id ? spostaMk.t : m.t) * pxPerSec }} />
          ))}
          {tratto && (
            <div className="tratto-corpo" style={{ left: HEAD + (tratto.a ?? 0) * pxPerSec,
              width: Math.max(2, ((tratto.b ?? duration) - (tratto.a ?? 0)) * pxPerSec) }} />
          )}
          {drag?.guida != null && <div className="guida-aggancio" style={{ left: HEAD + drag.guida * pxPerSec }} />}
          {riquadro && (
            <div className="riquadro-sel" style={{ left: HEAD + riquadro.a * pxPerSec, top: riquadro.su,
              width: (riquadro.b - riquadro.a) * pxPerSec, height: riquadro.giu - riquadro.su }} />
          )}

          <div className="playhead" style={{ left: HEAD + playhead * pxPerSec }} />
        </div>
      </div>
    </div>
  )
}

/**
 * Una clip in timeline. In memo: trascinandone una, o girando pagina durante la
 * riproduzione, si ridisegna quella che cambia e non le altre centinaia.
 */
const ClipVista = memo(function ClipVista({
  run, setError, incrocio,
  clip, trackId, kind, locked, media, start, dur, inPoint, modo, pxPerSec, strip, peaks,
  sel, tagliata, gemella, startDrag, onMenu, setSelected, onPreset, onEffect, onTransition, segni, seek,
}) {
  const prendi = (tipo) => (e) => startDrag(e, { ...clip, trackId, kind, locked }, tipo)
  return (
    <div
      data-clip={clip.id}
      className={[
        'clip', kind === 'audio' ? 'audio' : '',
        clip.type === 'text' ? 'text' : '', clip.type === 'color' ? 'color' : '',
        clip.type === 'html' ? 'html' : '', clip.type === 'adjust' ? 'adjust' : '',
        clip.enabled === false ? 'disabled' : '',
        sel ? 'sel' : '', tagliata ? 'tagliata' : '', gemella ? 'gemella' : '', clip.link ? 'collegata' : '',
      ].join(' ')}
      style={{
        left: start * pxPerSec, width: Math.max(6, dur * pxPerSec),
        ...stripStyle(strip, clip, inPoint, pxPerSec, kind),
      }}
      onPointerDown={prendi('move')}
      onContextMenu={(e) => {
        e.preventDefault(); e.stopPropagation()
        onMenu?.({ x: e.clientX, y: e.clientY, clip: clip.id })
      }}
      onDragOver={(e) => {
        // preset e transizioni dalla libreria si lasciano sulla clip
        const t = e.dataTransfer.types
        if (['text/preset', 'text/effect', 'text/transition'].some((x) => t.includes(x))) {
          e.preventDefault(); e.stopPropagation()
        }
      }}
      onDrop={(e) => {
        const preset = e.dataTransfer.getData('text/preset')
        const trans = e.dataTransfer.getData('text/transition')
        const effetto = e.dataTransfer.getData('text/effect')
        if (!preset && !trans && !effetto) return
        e.preventDefault(); e.stopPropagation()
        setSelected(clip.id)
        if (preset) onPreset?.(preset, clip.id)
        else if (effetto) onEffect?.(effetto, clip.id)
        else onTransition?.(trans, parseFloat(e.dataTransfer.getData('text/duration')) || 1, clip.id)
      }}
    >
      <div className="handle l" title="Drag: trim · Shift: ripple · Ctrl: roll with the clip before"
        onPointerDown={prendi('trim-l')} />

      {kind === 'audio' && media?.audio && (
        <Wave peaks={peaks} media={media} inPoint={inPoint} span={dur * (clip.speed || 1)} />
      )}
      {/* l'audio della ripresa viaggia con la clip video: si vede
          in fondo, come in CapCut, finche' non lo si scollega */}
      {kind === 'video' && clip.type === 'media' && media?.audio && !clip.audio?.mute && (
        <Wave className="wave interna" peaks={peaks} media={media}
          inPoint={inPoint} span={dur * (clip.speed || 1)} />
      )}

      <div className="label">{clip.name || clip.type}</div>
      {modo && <div className="dragmodo">{modo}</div>}
      <div className="tags">
        {clip.speed && Math.abs(clip.speed - 1) > 1e-6 ? `${clip.speed}x ` : ''}
        {clip.effects?.length ? `fx${clip.effects.length} ` : ''}
        {dur.toFixed(2)}s
      </div>

      {clip.type !== 'adjust' && ['fade_in', 'fade_out'].map(lato => (
        <BordoFade key={lato} lato={lato} clip={clip} audio={kind === 'audio'} dur={dur}
          px={pxPerSec} run={run} setError={setError}
          bloccato={locked || (lato === 'fade_in' ? incrocio : !!(clip.crossfade_to || clip.transition))} />
      ))}
      {clip.transition?.duration > 0 && (
        <div className="trans" style={{ width: clip.transition.duration * pxPerSec }}
          title={`Transition ${clip.transition.type}`}>
          {clip.transition.duration * pxPerSec > 46 ? TR_LABEL[clip.transition.type] || '⤫' : '⤫'}
        </div>
      )}

      {segni?.map((s) => (
        <button key={s.n} type="button" className="clip-segno" style={{ left: Math.min(dur, s.dt) * pxPerSec }}
          title={s.nota || `Spot ${s.n}`} aria-label={`spot ${s.n}`} onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => { e.stopPropagation(); seek(clip.start + s.dt) }}>{s.n}</button>
      ))}

      <div className="handle r" title="Drag: trim · Shift: ripple · Ctrl: roll with the clip after"
        onPointerDown={prendi('trim-r')} />
    </div>
  )
})

// Solo la maniglia in alto intercetta il gesto. Il resto del bordo continua a tagliare.
function BordoFade({ lato, clip, audio, dur, px, run, setError, bloccato }) {
  const uscita = lato === 'fade_out'
  const base = (audio ? clip.audio : clip)?.[lato] || 0
  const [bozza, setBozza] = useState(null)
  const gesto = useRef(null)
  const valore = bozza ?? base
  const nome = uscita ? 'Fade out' : 'Fade in'
  const salva = v => {
    if (bloccato || v === base) return
    run(audio ? 'set_audio' : 'set_fades', { clip_id: clip.id, [lato]: v })
      .catch(e => setError(e.message))
  }
  const annulla = () => { gesto.current = null; setBozza(null) }
  const muovi = e => {
    const g = gesto.current
    if (!g || g.id !== e.pointerId) return
    const dx = (e.clientX - g.x) * (uscita ? -1 : 1)
    if (g.v == null && Math.abs(dx) < MORTI_PX) return
    g.v = round(clamp(base + dx / px, 0, dur))
    setBozza(g.v)
  }
  const bordo = uscita ? 'right' : 'left'
  return <>
    {valore > 0 && <div className={uscita ? 'fade out' : 'fade'}
      style={{ [bordo]: 0, width: valore * px }} />}
    {!bloccato && dur * px >= 28 && <span className="fade-grip" style={{ [bordo]: 0 }}
      role="slider" aria-label={nome} aria-valuemin={0} aria-valuemax={dur} aria-valuenow={valore}
      aria-valuetext={valore + ' s'} tabIndex={0}
      title={`${nome} · ${valore} s · Drag to adjust, double-click to reset`}
      onPointerDown={e => {
        e.stopPropagation()
        if (e.button !== 0 || bloccato || gesto.current) return
        e.preventDefault()
        e.currentTarget.focus({ preventScroll: true })
        e.currentTarget.setPointerCapture?.(e.pointerId)
        gesto.current = { x: e.clientX, id: e.pointerId }
      }}
      onPointerMove={muovi}
      onPointerUp={e => {
        if (gesto.current?.id !== e.pointerId) return
        const v = gesto.current?.v
        annulla()
        if (v != null) salva(v)
      }}
      onLostPointerCapture={annulla} onPointerCancel={annulla} onBlur={annulla}
      onDoubleClick={e => { e.stopPropagation(); salva(0) }}
      onKeyDown={e => {
        const passo = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key]
        if (!passo && !['Escape', 'Home', 'End'].includes(e.key)) return
        e.preventDefault(); e.stopPropagation()
        if (e.key === 'Escape') { annulla(); e.currentTarget.blur(); return }
        salva(passo ? round(clamp(base + passo * 0.05, 0, dur)) : e.key === 'Home' ? 0 : dur)
      }} />}
    {bozza != null && <div className="fade-time" style={{ [bordo]: 2 }}>{valore.toFixed(2)} s</div>}
  </>
}

/**
 * Volume della traccia. Il progetto cambia quando si lascia il cursore: mandare
 * ogni passo riempiva l'undo di decine di voci per un gesto solo.
 */
function Volume({ valore, onCambia }) {
  const [bozza, setBozza] = useState(null)
  const animato = isKf(valore)
  const v = bozza ?? (typeof valore === 'number' ? valore : 1)
  const conferma = () => {
    if (bozza != null && bozza !== valore) onCambia(bozza)
    setBozza(null)
  }
  return (
    <input className="tvol" type="range" min="0" max="2" step="0.05" value={v} disabled={animato}
      aria-label="track volume"
      title={animato ? 'The volume of this track is automated with keyframes' : `Track volume ${Math.round(v * 100)}%`}
      onChange={(e) => setBozza(+e.target.value)}
      onPointerUp={conferma} onKeyUp={conferma} onBlur={conferma} />
  )
}

const TR_LABEL = {
  dissolve: 'dissolve', iris: 'iris',
  wipe_right: 'wipe ▸', wipe_left: '◂ wipe',
  wipe_down: 'wipe ▾', wipe_up: 'wipe ▴',
  slide_left: 'slide ◂', slide_right: 'slide ▸',
  slide_up: 'slide ▴', slide_down: 'slide ▾',
}

/**
 * La striscia di fotogrammi e' un'unica immagine per media: qui si calcola
 * quale finestra mostrarne, in base al punto di attacco, alla velocita' e allo
 * zoom. Nessuna richiesta in piu' quando si sposta o si zooma.
 */
function stripStyle(strip, clip, inPoint, pxPerSec, kind) {
  if (!strip || kind === 'audio' || clip.type !== 'media') return {}
  const speed = Math.abs(clip.speed || 1)
  const mediaDur = strip.tiles * strip.interval
  return {
    backgroundImage: `url(${strip.url})`,
    backgroundRepeat: 'no-repeat',
    backgroundSize: `${(mediaDur * pxPerSec) / speed}px 100%`,
    backgroundPosition: `${(-inPoint * pxPerSec) / speed}px center`,
  }
}

/** Forma d'onda in SVG: si adatta alla larghezza senza essere ridisegnata. */
function Wave({ peaks, media, inPoint, span, className = 'wave' }) {
  if (!peaks?.length || !media?.duration) return null
  const from = Math.max(0, Math.floor((inPoint / media.duration) * peaks.length))
  const to = Math.min(peaks.length, Math.ceil(((inPoint + span) / media.duration) * peaks.length))
  const slice = peaks.slice(from, Math.max(from + 2, to))
  const step = Math.max(1, Math.floor(slice.length / 600))   // al massimo ~600 punti
  const pts = []
  for (let i = 0; i < slice.length; i += step) pts.push(slice[i])
  const d = pts.map((v, i) => `${i},${50 - v * 46}`).join(' ') +
    ' ' + pts.map((v, i) => `${pts.length - 1 - i},${50 + pts[pts.length - 1 - i] * 46}`).join(' ')
  return (
    <svg className={className} viewBox={`0 0 ${Math.max(1, pts.length - 1)} 100`} preserveAspectRatio="none">
      <polygon points={d} />
    </svg>
  )
}

const round = (v) => Math.round(v * 1000) / 1000
/** Scarto con il segno davanti, in secondi: "+0.40s", "-1.20s". */
const segnato = (v) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}s`

/** Sul righello, dove il video esatto e' gia' pronto da riprodurre. */
function TrattiPronti({ pxPerSec }) {
  const tratti = useSyncExternalStore(segui, trattiPronti)
  return tratti.map(([a, b]) => (
    <i key={a} className="tratto-pronto" style={{ left: HEAD + a * pxPerSec, width: (b - a) * pxPerSec }}
      title="Rendered: plays exactly as in the export" />
  ))
}
