import React, { memo, useMemo, useCallback, useEffect, useRef, useState } from 'react'
import { api, connectEvents } from './api.js'
import Chat from './Chat.jsx'
import { NuovaRaccolta, RaccolteHome, SpazioRaccolta } from './Raccolte.jsx'
import { Cestino, EliminaProgetto, MenuProgetto } from './Progetti.jsx'
import { Confirm, CopiaErrore, FileBrowser, NewProject, ProjectFormat, RenderDialog } from './Dialogs.jsx'
import Voce from './Voce.jsx'
import Generazione from './Generazione.jsx'
import Pubblica from './Pubblica.jsx'
import Web from './Web.jsx'
import BarraMenu from './BarraMenu.jsx'
import Icon from './Icons.jsx'
import Inspector from './Inspector.jsx'
import Library from './Library.jsx'
import MediaBin from './MediaBin.jsx'
import Mixer from './Mixer.jsx'
import { EditorParticelle } from './Particelle.jsx'
import Preview from './Preview.jsx'
import Scopes from './Scopes.jsx'
import Copertina from './Copertina.jsx'
import Colore from './Colore.jsx'
import ElencoMarker from './Marker.jsx'
import { PAGINE, SCHEDE, nomeScheda, pagina, paginaDi } from './pagine.js'
import { CHIAVI } from './Chiave.jsx'
import { areaSuClip, inQuadro, misure } from './tela.js'
import { ColoriVideo } from './SceltaColore.jsx'
import { coloriUsati } from './colori.js'
import { eSegno, segniPerClip } from './segni.js'
import { pezzoPronto } from './monitor.js'
import { inProva } from './prova.js'
import { destinazione, transizione } from './Transizioni.jsx'
import { segnaTempo } from './orologio.js'
import { dopoDi } from './nodi.js'
import Nodi from './Nodi.jsx'
import SourceMonitor from './SourceMonitor.jsx'
import Timeline, { ZOOM } from './Timeline.jsx'
import { GuidaTasti, MenuContestuale, NotaMarker } from './Guida.jsx'
import { comandoDi, daDividere, leggiAppunti, scriviAppunti, sottoTestina, staScrivendo, tagli, tastoDi, vicino } from './scorciatoie.js'
import { caricaTrascinati, importaPercorsi } from './caricamento.js'
import { leggiTrascinati, useFineTrascinamento } from './trascina.js'
import { allClips, clamp, conRitocco, findClip, fmt, natura, timecode } from './util.js'

/** Una regolazione che cambia l'immagine: quelle dell'audio si sentono, non si guardano. */
const IMMAGINE = new Set(['set_transform', 'set_text', 'set_clip', 'set_fades', 'update_effect', 'set_particles'])
const siVede = (op, args, project) => IMMAGINE.has(op) && !(op === 'update_effect'
  && AUDIO.has(((args.clip_id ? findClip(project, args.clip_id) : project?.master)?.effects || [])[args.index]?.type))
const AUDIO = new Set(['eq3', 'compressor', 'multiband', 'saturation', 'width', 'limiter', 'adenoise', 'highpass', 'lowpass', 'echo',
  'reverb', 'pitch', 'gate', 'censor', 'deesser', 'eqparam', 'vst', 'dynnorm'])

const round3 = (v) => Math.round(v * 1000) / 1000

// timeline di un altro montaggio: si accodano a quella del progetto (interscambio.py)
// sottotitoli esistenti: diventano una traccia di testi (Store.import_subtitles)
const SUB_EXT = /\.(srt|vtt|ass|ssa)$/i
const TIMELINE_EXT = /\.(edl|fcpxml|otio)$/i
const MEDIA_EXT = /\.(mp4|mov|mkv|avi|webm|m4v|mpe?g|wmv|flv|ts|mp3|wav|aac|m4a|flac|ogg|opus|wma|aiff?|png|jpe?g|webp|bmp|tiff?|gif)$/i

// Le misure dei pannelli restano tra una sessione e l'altra. Vengono rilette
// entro i limiti di adesso: una misura salvata da una versione precedente puo'
// essere fuori scala e mandare i comandi fuori dalla loro riga.
const LIMITS = { bin: [190, 520], inspector: [240, 600], timeline: [120, 1400], trackH: [44, 140],
  inspector_colore: [300, 760], timeline_colore: [120, 1400], inspector_audio: [260, 900], timeline_audio: [120, 1400],
  inspector_effetti: [260, 600], timeline_effetti: [160, 1400] }

const loadSizes = () => {
  let saved = {}
  try { saved = JSON.parse(localStorage.getItem('vedit.layout')) || {} } catch { saved = {} }
  for (const [k, [lo, hi]] of Object.entries(LIMITS)) {
    if (typeof saved[k] === 'number') saved[k] = Math.max(lo, Math.min(hi, saved[k]))
    else delete saved[k]
  }
  return saved
}

// Durante la riproduzione la testina ridisegna App dieci volte al secondo: i
// pannelli che non la guardano restano fermi.
const ChatM = memo(Chat)
const MediaBinM = memo(MediaBin)
const LibraryM = memo(Library)

/** Una funzione con identita' fissa che esegue sempre la versione di adesso. */
function useStabile(fn) {
  const r = useRef(fn)
  r.current = fn
  return useCallback((...a) => r.current(...a), [])
}

const leggiScelta = (chiave) => { try { return localStorage.getItem(chiave) } catch { return null } }
const scriviScelta = (chiave, v) => { try { localStorage.setItem(chiave, v) } catch { /* solo questa sessione */ } }
const VUOTO = []

export default function App() {
  const [sys, setSys] = useState(null)
  const [project, setProject] = useState(null)
  const [path, setPath] = useState(null)
  // la raccolta di cui fa parte il progetto aperto (raccolte.py), e quella mostrata nella finestra
  const [raccolta, setRaccolta] = useState(null)
  const [raccoltaAperta, setRaccoltaAperta] = useState(null)
  const [revision, setRevision] = useState('0')
  // le clip selezionate; l'ultima e' quella che i pannelli mostrano e modificano
  const [selezione, setSelezione] = useState(VUOTO)
  const selected = selezione.length ? selezione[selezione.length - 1] : null
  const setSelected = useCallback((id) => setSelezione(id ? [id] : VUOTO), [])
  const [tratto, setTratto] = useState(null)       // {a, b}: attacco e stacco, uno dei due puo' mancare
  const [menu, setMenu] = useState(null)           // tasto destro: {x, y, clip | traccia | marker}
  const [notaMarker, setNotaMarker] = useState(null)
  const [velocita, setVelocita] = useState(1)
  // clip tagliate: restano in timeline, sbiadite, finche' non si incollano
  const [tagliate, setTagliate] = useState(VUOTO)
  const codaAppunti = useRef(Promise.resolve())
  const [inCiclo, setInCiclo] = useState(false)
  const [aggancio, setAggancio] = useState(() => leggiScelta('vedit.aggancio') !== 'no')
  const comandiTimeline = useRef({})
  const comandiSorgente = useRef(null)
  const comandiNodi = useRef(null)
  // pagina Effects: il nodo scelto {tipo, clip, indice} e quello che il monitor sta mostrando {nodo, label}
  const [nodoScelto, setNodoScelto] = useState(null)
  const [vista, setVista] = useState(null)
  // una chiave da regolare: {modo: 'prende' (contagocce) | 'maschera', clip, indice}
  const [chiave, setChiave] = useState(null)
  const [suNodi, setSuNodi] = useState(() => leggiScelta('vedit.nodi') !== 'no')
  // effetto sotto il mouse nel catalogo: il monitor lo mostra applicato senza
  // che il progetto cambi, cosi' si sceglie guardando invece di provare e annullare
  const [provaFx, setProvaFx] = useState(null)
  const [playhead, setPlayhead] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [pxPerSec, setPxPerSec] = useState(70)
  const [error, setError] = useState(null)
  // col puntatore sopra l'avviso non sparisce: si fa in tempo a leggerlo e copiarlo
  const [erroreFermo, setErroreFermo] = useState(false)
  const [offline, setOffline] = useState(false)
  const [proxyPending, setProxyPending] = useState(false)
  const [busy, setBusy] = useState(null)
  const [dialog, setDialog] = useState(null)     // 'new' | 'open' | 'import' | 'render' | 'particelle' | 'formato' | 'voce' | 'genera' | 'pubblica'
  const [job, setJob] = useState(null)
  const [nuovi, setNuovi] = useState(0)          // progetti creati in questa sessione
  const [source, setSource] = useState(null)     // media aperto nel monitor
  const [tab, setTab] = useState('program')      // program | source
  // L'assistente e' il cuore dell'app: e' la scheda aperta di default. Se
  // l'utente preferisce le proprieta' la scelta resta fra una sessione e l'altra.
  // Ogni pagina ricorda le sue schede: aprire il mixer su Audio non cambia Edit.
  const [pag, setPagState] = useState(() => pagina(leggiScelta('vedit.pagina')).id)
  const pg = pagina(pag)
  const pagRef = useRef(pag)
  pagRef.current = pag
  const [schede, setSchede] = useState(() => {
    const t = leggiScelta('vedit.destra')
    return { edit: { destra: PAGINE[0].destra.includes(t) ? t : undefined } }
  })
  const rightTab = schede[pag]?.destra || pg.destra[0]
  const leftTab = schede[pag]?.sinistra || pg.sinistra[0]
  const setPag = useCallback((id) => {
    pagRef.current = id
    setPagState(id)
    scriviScelta('vedit.pagina', id)
  }, [])
  /** Apre una scheda; se questa pagina non ce l'ha si va a quella che la mostra. */
  const apriScheda = useCallback((lato, t) => {
    const id = paginaDi(pagRef.current, lato, t)
    if (id !== pagRef.current) setPag(id)
    setSchede((s) => ({ ...s, [id]: { ...s[id], [lato]: t } }))
    if (id === 'edit' && lato === 'destra') scriviScelta('vedit.destra', t)
  }, [setPag])
  const setRightTab = useCallback((t) => apriScheda('destra', t), [apriScheda])
  const setLeftTab = useCallback((t) => apriScheda('sinistra', t), [apriScheda])
  const [tutteTracce, setTutteTracce] = useState(false)   // sulle pagine di un lavoro solo: mostra anche le altre
  const [coloreTutto, setColoreTutto] = useState(false)   // pagina Color: tutto il video invece della clip
  const [zoomMonitor, setZoomMonitor] = useState(1)
  const [evidenzia, setEvidenzia] = useState(false)       // si sta disegnando un'area su cui applicare un effetto
  const [uploading, setUploading] = useState(null)
  const [dropping, setDropping] = useState(false)
  useFineTrascinamento(useCallback(() => setDropping(false), []))
  const [confirm, setConfirm] = useState(null)   // {title, message, ok, danger, onOk}
  // riferimenti per l'assistente: punti del video di cui si sta parlando
  const [refs, setRefs] = useState([])
  const [pickArea, setPickArea] = useState(false)
  const [indica, setIndica] = useState(false)     // si stanno mettendo segni sul video per l'assistente
  const [chiede, setChiede] = useState(false)     // la domanda sull'elemento scelto e' aperta sul monitor
  // i segni non ancora mandati tornano riaprendo la pagina; ogni progetto ha i suoi
  const refsDi = useRef(null)
  useEffect(() => {
    if (!path) return
    refsDi.current = path
    let salvati = []
    try { const s = JSON.parse(localStorage.getItem('vedit.segni')); if (s?.path === path) salvati = s.refs } catch { /* niente segni */ }
    setRefs(salvati); setIndica(false)
  }, [path])
  useEffect(() => {
    if (!path || refsDi.current !== path) return
    scriviScelta('vedit.segni', JSON.stringify({ path, refs: refs.filter(eSegno) }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refs])
  useEffect(() => { setChiede(false) }, [selected])
  const [llmSt, setLlmSt] = useState(null)
  // domanda dell'assistente in attesa di risposta: arriva dal server e si
  // risponde nella chat, chiunque l'abbia fatta (chat, Claude Code, un agente MCP)
  const [domanda, setDomanda] = useState(null)
  const [sizes, setSizes] = useState(() => ({
    bin: 300, inspector: 330, timeline: 320, trackH: 64,
    inspector_colore: 460, timeline_colore: 250, inspector_audio: 420, timeline_audio: 420, inspector_effetti: 340, timeline_effetti: 330, ...loadSizes(),
  }))
  const kDestra = pg.misure ? `inspector_${pg.misure}` : 'inspector'
  const kTimeline = pg.misure ? `timeline_${pg.misure}` : 'timeline'
  const playheadRef = useRef(0)
  // numero dell'ultima modifica applicata: una risposta arrivata in ritardo
  // (piu' vecchia di quello che si vede gia') non deve riportare indietro la timeline
  const seqRef = useRef(0)

  useEffect(() => {
    try { localStorage.setItem('vedit.layout', JSON.stringify(sizes)) } catch { /* session only */ }
  }, [sizes])

  /**
   * Applica uno stato del progetto arrivato dal server: risposta a un'operazione,
   * evento del websocket, fine di un turno con l'assistente. E' l'unico punto
   * in cui progetto, percorso e revisione cambiano, cosi' non possono andare
   * fuori passo tra loro.
   */
  const applyState = useCallback((r) => {
    if (!r) return
    if (typeof r.seq === 'number') {
      if (r.seq < seqRef.current) return
      seqRef.current = r.seq
    }
    setProject(r.project)
    if ('path' in r) setPath(r.path)
    if ('raccolta' in r) setRaccolta(r.raccolta)
    if (r.revision) setRevision(r.revision)
  }, [])

  // ---- stato iniziale ed eventi dal server --------------------------------
  useEffect(() => {
    // server non ancora su (o appena riavviato): si riprova, senza far ricaricare la pagina
    let riprova
    const carica = () => api.state().then((s) => { setSys(s); applyState(s) }).catch((e) => {
      if (e.status) setError(e.message)
      else riprova = setTimeout(carica, 1000)
    })
    carica()
    api.llm().then(setLlmSt).catch(() => {})
    api.domanda().then((r) => { if (r.domanda) { setDomanda(r.domanda); setRightTab('chat') } })
      .catch(() => {})

    // Il progetto cambia anche senza un clic qui dentro: l'assistente, un
    // agente via MCP (open_ui), un'altra finestra. Il server avvisa e la UI
    // ricarica lo stato: senza questo la timeline restava ferma a guardare.
    // Non perdere l'ultimo evento se arriva durante una richiesta in corso.
    let inCorso = false
    let daRipetere = false
    let connesso = false
    let generazione = 0
    const aggiorna = async () => {
      if (inCorso) { daRipetere = true; return }
      inCorso = true
      do {
        daRipetere = false
        const iniziale = generazione
        try {
          const r = await api.project()
          if (iniziale === generazione) applyState(r)
        } catch (e) {
          if (iniziale === generazione) setError(e.message)
        }
      } while (daRipetere)
      inCorso = false
    }
    const stacca = connectEvents((ev) => {
      if (ev.type === 'disconnected') {
        setOffline(true)
        setPlaying(false)
      }
      if (ev.type === 'hello') {
        setOffline(false)
        if (connesso) {
          // Un server riavviato puo' ripartire da una sequenza piu' bassa.
          generazione++
          setProxyPending(false)
          seqRef.current = 0
          aggiorna()
          api.llm().then(setLlmSt).catch(() => {})
          api.domanda().then((r) => setDomanda(r.domanda || null)).catch(() => {})
        } else if (ev.seq > seqRef.current) aggiorna()
        connesso = true
      }
      if (ev.type === 'render') setJob(ev.job)
      if (ev.type === 'monitor') pezzoPronto(ev.chiave)
      if (ev.type === 'domande') { setDomanda({ id: ev.id, domande: ev.domande }); setRightTab('chat') }
      if (ev.type === 'domande_chiuse') setDomanda((d) => (d && d.id === ev.id ? null : d))
      if (ev.type === 'proxies') {
        // anche in caso di errore: altrimenti l'avviso "genero i proxy" resta li' per sempre
        setProxyPending(false)
        if (ev.state === 'error') setError(`Proxies failed: ${ev.error}`)
        else aggiorna()   // i media adesso hanno il proxy: le anteprime lo usano
      }
      if (ev.type === 'proxy_auto') {
        // file che il browser non sa riprodurre (DNxHR, ProRes, H.265...): il
        // server ne prepara da solo una copia leggera, intanto si vede nero
        if (ev.state === 'running') {
          setBusy(`Preparing the preview of ${ev.nome} (${ev.fatti + 1}/${ev.totale})`)
        } else {
          setBusy(null)
          if (ev.state === 'error') setError(`Preview failed${ev.nome ? ` for ${ev.nome}` : ''}: ${ev.error}`)
        }
      }
      // l'evento porta solo il numero: se e' piu' nuovo di quello che si vede,
      // si chiede lo stato. Le proprie operazioni arrivano gia' con la risposta.
      if (ev.type === 'project' && ev.seq > seqRef.current) aggiorna()
    })
    return () => { clearTimeout(riprova); stacca() }
  }, [applyState])

  useEffect(() => {
    if (!error) { setErroreFermo(false); return }
    if (erroreFermo) return
    const t = setTimeout(() => setError(null), 6000)
    return () => clearTimeout(t)
  }, [error, erroreFermo])

  // Conferma per le azioni che distruggono lavoro. Sostituisce confirm() del
  // browser: quello blocca tutta la pagina, non si puo' vestire e su Windows
  // compare come una finestra di sistema in mezzo a un editor scuro.
  const ask = useCallback((opts) => setConfirm(opts), [])

  // avviso che sparisce da solo (le operazioni lunghe usano setBusy direttamente)
  const [detto, setDetto] = useState(null)   // l'ultimo messaggio breve: e' un esito, non un'attesa
  const flash = useCallback((msg, ms = 2500) => {
    setBusy(msg)
    setDetto(msg)
    setTimeout(() => setBusy((b) => (b === msg ? null : b)), ms)
  }, [])

  // ---- operazioni ----------------------------------------------------------
  // regolazione che si sta trascinando: il monitor la mostra, il progetto cambia al rilascio
  const [provaOp, setProvaOp] = useState(null)
  const projectRef = useRef(project)
  projectRef.current = project
  const run = useCallback(async (op, args) => {
    if (inProva()) { if (siVede(op, args, projectRef.current)) setProvaOp({ op, args }); return null }
    const res = await api.op(op, args)
    applyState(res)
    setProvaOp(null)
    return res.result
  }, [applyState])

  const seek = useCallback((t, fromPlayer = false) => {
    const dur = project?.duration || 0
    const v = clamp(t, 0, Math.max(0, dur))
    playheadRef.current = v
    setPlayhead(v)
    segnaTempo(v, fromPlayer && playing ? velocita : 0)
    if (!fromPlayer && playing) setPlaying(false)
  }, [project?.duration, playing, velocita])
  useEffect(() => { if (!playing) segnaTempo(playheadRef.current) }, [playing])

  // la velocita' vale per la riproduzione in corso
  useEffect(() => { if (!playing) setVelocita(1) }, [playing])

  const selectedClip = useMemo(() => selected ? findClip(project, selected) : null, [project, selected])

  useEffect(() => {
    // le clip sparite (annulla, assistente) escono dalla selezione
    const vive = selezione.filter((id) => findClip(project, id))
    if (vive.length !== selezione.length) setSelezione(vive.length ? vive : VUOTO)
    if (playheadRef.current > (project?.duration || 0)) seek(project?.duration || 0)
    if (!project?.duration) setPlaying(false)
  }, [selezione, project, project?.duration, seek])

  // testo che si sta scrivendo nell'inspector: l'anteprima lo mostra subito,
  // prima che set_text torni dal server (Inspector.TextPanel)
  const [ritocco, setRitocco] = useState(null)
  useEffect(() => {
    if (!ritocco) return
    const c = project ? findClip(project, ritocco.id) : null
    // clip sparita, o il documento ha raggiunto la bozza: non serve piu'
    if (!c || (c.text?.text ?? '') === ritocco.text.text) setRitocco(null)
  }, [project, ritocco])
  const projectVisto = conRitocco(project, ritocco)

  // ---- libreria -------------------------------------------------------------
  const applyPreset = useCallback((presetId, clipId) =>
    api.applyPreset(presetId, clipId).then((r) => {
      applyState(r)
      flash(`Applied to ${clipId ? 'the clip' : 'the whole video'}`, 1800)
    }).catch((e) => setError(e.message)),
  [applyState, flash])

  // il nodo segue la selezione: scelta un'altra clip altrove, quello di prima non vale piu'
  const sullaPaginaNodi = !!pg.nodi && suNodi
  const nodo = useMemo(() => {
    if (!sullaPaginaNodi || !project) return null
    const n = nodoScelto && (nodoScelto.clip ?? null) === selected ? nodoScelto : selected ? { tipo: 'sorgente', clip: selected } : null
    if (n?.tipo !== 'effetto') return n
    const lista = n.clip ? findClip(project, n.clip)?.effects : project.master.effects
    return lista?.[n.indice] ? n : null
  }, [sullaPaginaNodi, project, nodoScelto, selected])
  const scegliNodo = useStabile((n) => { setNodoScelto(n); setSelected(n?.clip || null); if (n) setRightTab('props') })
  useEffect(() => { if (!sullaPaginaNodi) setVista(null) }, [sullaPaginaNodi])

  /** Un effetto dal browser: sulla clip, o su tutto il video se non ce n'e' una scelta. */
  const applyEffect = useStabile((effect, clipId, punto = null) => {
    // una chiave su tutto il video non scopre niente: va sulla clip piu' in alto sotto la testina
    if (!clipId && CHIAVI.includes(effect) && project) {
      clipId = inQuadro(project, playheadRef.current).filter((v) => v.clip.type === 'media').pop()?.clip.id
      if (!clipId) { setError('Move the playhead onto the clip with the background to remove'); return }
      punto = null; setSelected(clipId)
    }
    const spec = sys?.effects?.find((e) => e.name === effect)
    const clip = clipId && project ? findClip(project, clipId) : null
    if (spec && clip && !natura(clip, project)[spec.kind]) {
      setError(`${spec.label} works on ${spec.kind === 'audio' ? 'sound' : 'picture'}: ${clip.name || 'this clip'} has none`)
      return
    }
    // coi nodi davanti un effetto va dopo quello scelto, non in fondo
    const p = punto || (nodo && (nodo.clip ?? null) === (clipId || null) ? dopoDi(nodo) : null)
    const quanti = (clip ? clip.effects : project?.master?.effects)?.length || 0
    const indice = p?.indice ?? quanti
    // una chiave entra gia' regolata sul fondale che si vede
    const op = clip && CHIAVI.includes(effect) ? run('auto_key', { clip_id: clipId, effect, at: indice, t: playheadRef.current })
      : run('add_effect', { clip_id: clipId || null, effect, ...(indice < quanti ? { index: indice } : {}) })
    op.then((r) => {
        if (sullaPaginaNodi && spec?.kind === 'video') scegliNodo({ tipo: 'effetto', clip: clipId || null, indice })
        setRightTab('props'); flash(r?.note ? 'No green or blue screen found: use Pick and click the colour to remove'
          : `${spec?.label || effect} added to ${clip ? clip.name || 'the clip' : 'the whole video'}`, r?.note ? 4000 : 1800) })
      .catch((e) => setError(e.message))
  })

  // vale finche' la clip e' quella scelta e l'effetto li' e' ancora una chiave
  const chiaveViva = chiave && chiave.clip === selected && !playing
    && CHIAVI.includes(findClip(project, chiave.clip)?.effects?.[chiave.indice]?.type) ? chiave : null
  useEffect(() => { setChiave(null) }, [selected, pag])
  const misuraChiave = (clip, indice, point) => run('auto_key', { clip_id: clip, index: indice, t: playheadRef.current, ...(point ? { point } : {}) })
    .then(() => setChiave((c) => (c?.modo === 'prende' ? null : c))).catch((e) => setError(e.message))
  /** Cio' che l'inspector offre accanto a una chiave: regolala tu, il colore e' questo, fammi vedere la maschera. */
  const comandiChiave = (clip, indice) => {
    const modo = chiaveViva?.clip === clip && chiaveViva.indice === indice ? chiaveViva.modo : null
    const passa = (m) => { setPlaying(false); setChiave(modo === m ? null : { modo: m, clip, indice }) }
    return { auto: () => misuraChiave(clip, indice), prende: modo === 'prende', maschera: modo === 'maschera',
      prendi: () => passa('prende'), vedi: () => passa('maschera') }
  }
  const vistaChiave = !chiaveViva ? null : chiaveViva.modo === 'prende'
    ? { nodo: `c:${chiaveViva.clip}:${chiaveViva.indice}`, label: 'before the key', muta: true }
    : { nodo: `a:${chiaveViva.clip}:${chiaveViva.indice + 1}`, label: 'Matte', testo: 'Matte: white stays, black goes away' }

  /**
   * Una transizione ha bisogno di sovrapposizione: se la clip dopo e' attaccata
   * la si accosta (crossfade), altrimenti si scopre lo sfondo (set_transition).
   */
  const applyTransition = useCallback((type, duration, clipId) => {
    // senza una clip scelta vale quella che si sta guardando
    const id = clipId ?? selected ?? inQuadro(project, playheadRef.current).filter((v) => v.clip.type === 'media').pop()?.clip.id
    if (!project || !id) { setError('Move the playhead over a clip first'); return }
    const clip = findClip(project, id)
    if (!clip) return
    transizione(run, clip, destinazione(project, clip), type, duration)
      .catch((e) => setError(e.message))
  }, [project, selected, run])

  // ---- import ---------------------------------------------------------------
  // Import lunghi (centinaia di file, decine di GB): uno alla volta, con
  // l'avanzamento nel pannello media e un pulsante per fermarlo. Ogni blocco
  // importato aggiorna subito il progetto: il bin si riempie mentre si lavora.
  const fermaImport = useRef(null)
  const apiImport = { ...api, importa: async (paths, folder) => {
    const r = await api.importa(paths, folder)
    applyState(r)
    return r
  } }
  const lavoraImport = async (lavoro) => {
    if (fermaImport.current) { setError('An import is already running: wait for it to finish or stop it'); return }
    const ctrl = new AbortController()
    fermaImport.current = ctrl
    try {
      const fine = await lavoro({ signal: ctrl.signal, onProgress: setUploading })
      const n = fine.scartati.length
      if (n) {
        const nome = (p) => p.split(/[\\/]/).pop()
        setError(`${n} files not imported: ${fine.scartati.slice(0, 3)
          .map((s) => `${nome(s.path)} (${s.errore})`).join(', ')}${n > 3 ? '…' : ''}`)
      }
    } catch (e) {
      if (!ctrl.signal.aborted) setError(e.message)
    } finally {
      fermaImport.current = null
      setUploading(null)
    }
  }

  // dal disco: per riferimento, i file restano dove sono
  const timelineImportata = (r) => {
    applyState(r)
    const msg = `${r.formato} timeline: ${r.clip} clips${r.transizioni ? `, ${r.transizioni} transitions` : ''} from ${fmt(r.da)}`
    if (r.avvisi?.length) setError(`${msg}. ${r.avvisi.join(' · ')}`)
    else flash(msg, 4000)
  }
  const sottotitoliImportati = (r) =>
    flash(`${r.righe} subtitles on track ${r.track}, from ${fmt(r.da)} to ${fmt(r.a)}`, 4000)
  const importPaths = (paths) => {
    for (const p of paths.filter((x) => SUB_EXT.test(x))) {
      run('import_subtitles', { path: p }).then(sottotitoliImportati).catch((e) => setError(e.message))
    }
    paths = paths.filter((x) => !SUB_EXT.test(x))
    const tl = paths.filter((p) => TIMELINE_EXT.test(p))
    for (const p of tl) api.importaTimeline(p).then(timelineImportata).catch((e) => setError(e.message))
    const media = paths.filter((p) => !TIMELINE_EXT.test(p))
    if (media.length) {
      lavoraImport((o) => importaPercorsi(apiImport, media.map((path) => ({ path, cartella: '' })), o))
    }
  }

  // una cartella intera, sottocartelle comprese: nel bin diventa una cartella col suo nome
  const importFolder = (path) => lavoraImport(async (o) => {
    const r = await api.scan(path)
    if (!r.files.length) throw new Error(`no media files in ${r.path}`)
    const voci = r.files.map((f) => ({ ...f, cartella: [r.nome, f.cartella].filter(Boolean).join('/') }))
    return importaPercorsi(apiImport, voci, o)
  })

  // fileList: FileList, oppure la promessa di leggiTrascinati (cartelle comprese)
  const importFiles = async (fileList, folder = '') => {
    if (!fileList) { setDialog('import'); return }
    const tutte = fileList.then ? await fileList : [...fileList].map((file) => ({ file, cartella: '' }))
    // un .fcpxml / .otio / .edl trascinato e' una timeline, non un media
    const timeline = tutte.filter((v) => TIMELINE_EXT.test(v.file.name))
    const sub = tutte.filter((v) => SUB_EXT.test(v.file.name))
    if (sub.length && project) {
      for (const v of sub) {
        v.file.text().then((testo) => run('import_subtitles', {
          testo, fmt: v.file.name.split('.').pop().toLowerCase(),
        })).then(sottotitoliImportati).catch((e) => setError(e.message))
      }
    } else if (sub.length) setError('Open or create a project before importing subtitles')
    if (timeline.length && project) {
      for (const v of timeline) {
        v.file.text().then((testo) => api.importaTimeline(v.file.name, testo))
          .then(timelineImportata).catch((e) => setError(e.message))
      }
    } else if (timeline.length) setError('Open or create a project before importing a timeline')
    const voci = tutte
      .filter((v) => MEDIA_EXT.test(v.file.name))
      // ogni sottocartella trascinata resta tale nel bin, dentro quella su cui si e' lasciato
      .map((v) => ({ file: v.file, cartella: [folder, v.cartella].filter(Boolean).join('/') }))
    if (!voci.length) {
      if (!timeline.length && !sub.length) setError('No media files recognised')
      return
    }
    if (!project) {
      // trascinare dei file e' il primo gesto naturale: senza progetto se ne
      // crea uno nella cartella proposta, col nome del primo file
      if (!sys?.home) { setError('Create a project first'); return }
      const sep = sys.home.includes('\\') ? '\\' : '/'
      const nome = voci[0].file.name.replace(/\.[^.]+$/, '') || 'project'
      try {
        progettoNuovo(await api.createProject(`${sys.home}${sep}${nome}.json`, nome, '1080p'))
      } catch (e) { setError(e.message); return }
    }
    // meglio dirlo prima che a meta' copia: il disco pieno lascia file troncati
    const byte = voci.reduce((s, v) => s + v.file.size, 0)
    try {
      const { liberi, cartella } = await api.uploadSpazio()
      if (liberi < byte) {
        setError(`${(byte / 1e9).toFixed(1)} GB needed in ${cartella}, ${(liberi / 1e9).toFixed(1)} GB free. `
          + 'To use the files where they are, without copying them: + → «import folder».')
        return
      }
    } catch { /* lo spazio non si sa: si prova lo stesso */ }
    lavoraImport((o) => caricaTrascinati(apiImport, voci, o))
  }

  // ---- comandi: tastiera, menu contestuale e pulsanti -----------------------
  const nuovaTestina = (t) => { playheadRef.current = Math.max(0, t); setPlayhead(playheadRef.current) }

  /** Copia nel blocco appunti; ritorna il pacchetto. */
  const copia = async (ids) => {
    const pacco = await run('copy_clips', { clip_ids: ids })
    scriviAppunti(pacco)
    return pacco
  }
  // video e suo audio contano per uno: chi ha preso una clip non ne vede "2"
  const contate = (pacco) => new Set(pacco.clips.map((v) => v.clip.link || v.clip.id)).size
  const quante = (n) => `${n} clip${n === 1 ? '' : 's'}`

  // K tenuto premuto: con J e L si va di un fotogramma, come in Premiere e Avid
  const kTenuto = useRef(false)
  useEffect(() => {
    const su = (e) => { if (e.type === 'blur' || e.key.toLowerCase() === 'k') kTenuto.current = false }
    window.addEventListener('keyup', su)
    window.addEventListener('blur', su)
    return () => { window.removeEventListener('keyup', su); window.removeEventListener('blur', su) }
  }, [])

  /**
   * Esegue un comando per nome (scorciatoie.js). Un posto solo: tasto, voce di
   * menu e pulsante fanno la stessa cosa. Ritorna false se adesso non fa niente.
   */
  const esegui = (id) => {
    if (comandiNodi.current?.(id)) return true
    const fallito = (e) => setError(e.message)
    const fps = project?.settings?.fps || 30
    const step = 1 / fps
    const t = playheadRef.current
    const durata = project?.duration || 0
    const sel = selectedClip
    // passi sulla griglia dei fotogrammi: sommando 1/fps la testina finiva fra due
    const passo = (n) => seek(Math.round(t * fps + n) / fps)
    const conSel = (fn) => { if (!selezione.length) return false; fn(); return true }
    const opSel = (op, args = {}) => conSel(() => run(op, { clip_ids: selezione, ...args }).catch(fallito))
    const opClip = (op, args) => { if (!sel) return false; run(op, { clip_id: sel.id, ...args }).catch(fallito); return true }
    const dividi = (ids) => run('split_at', { at: t, ...(ids ? { clip_ids: ids } : {}) }).catch(fallito)
    // Copia e incolla in fila: premuti di corsa le richieste si scavalcavano, e
    // si incollava quello che c'era negli appunti prima
    const inCoda = (fn) => { codaAppunti.current = codaAppunti.current.then(fn).catch(fallito) }
    const incolla = (insert) => inCoda(() => {
      const pacco = leggiAppunti()
      if (!pacco) { flash('The clipboard is empty: copy a clip first'); return }
      const lungo = Math.max(...pacco.clips.map((v) => v.clip.start + v.clip.duration))
        - Math.min(...pacco.clips.map((v) => v.clip.start))
      const qui = playheadRef.current
      const originali = pacco.tagliate || []
      return run('paste_clips', { pack: pacco, at: qui, insert, remove: originali }).then((ids) => {
        // spostate: gli appunti restano buoni per altre copie, le originali no
        if (originali.length) scriviAppunti({ ...pacco, tagliate: undefined })
        setTagliate(VUOTO)
        setSelezione(ids)
        nuovaTestina(qui + lungo)     // incollando ancora, la copia dopo va in fila
      })
    })
    const segna = (lato) => setTratto((x) => {
      const n = { a: x?.a ?? null, b: x?.b ?? null, [lato]: t }
      // attacco oltre lo stacco: l'altro capo non vale piu'
      if (n.a != null && n.b != null && n.b - n.a < step / 2) n[lato === 'a' ? 'b' : 'a'] = null
      return n
    })
    const togliTratto = (ripple) => {
      if (!tratto) return false
      run('remove_range', { start: tratto.a ?? 0, end: tratto.b ?? durata, ripple })
        .then(() => { if (ripple) { nuovaTestina(tratto.a ?? 0); setTratto(null) } }).catch(fallito)
      return true
    }
    const elimina = (ripple) => (selezione.length
      ? (opSel('remove_clips', { ripple }), true) : togliTratto(ripple))
    const salta = (dove) => { if (dove == null) return false; seek(dove); return true }
    const istantiMarker = (project?.markers || []).map((m) => m.t)

    const fn = {
      play: () => (durata ? setPlaying((p) => !p) : false),
      avanti: () => {
        if (kTenuto.current) { passo(1); return }
        if (!durata) return
        if (playing) setVelocita((v) => Math.min(8, v * 2)); else setPlaying(true)
      },
      ferma: () => { kTenuto.current = true; setPlaying(false) },
      indietro: () => (kTenuto.current ? passo(-1) : seek(t - 1)),
      'fotogramma-': () => passo(-1), 'fotogramma+': () => passo(1),
      'secondo-': () => seek(t - 1), 'secondo+': () => seek(t + 1),
      'taglio-': () => salta(vicino(tagli(project), t, -1)),
      'taglio+': () => salta(vicino(tagli(project), t, 1)),
      inizio: () => seek(0), fine: () => seek(durata),
      schermo: () => {
        if (document.fullscreenElement) document.exitFullscreen()
        else document.querySelector('.center .preview')?.requestFullscreen?.().catch(fallito)
      },

      copia: () => conSel(() => inCoda(() => copia(selezione).then((p) => {
        setTagliate(VUOTO); flash(`${quante(contate(p))} copied`, 1500)
      }))),
      // La clip non sparisce subito: resta sbiadita dov'e' e si sposta quando si
      // incolla. Tolta al volo sembrava cancellata, e un taglia senza incolla la perdeva.
      taglia: () => conSel(() => inCoda(() => copia(selezione).then((p) => {
        const ids = p.clips.map((v) => v.clip.id)
        scriviAppunti({ ...p, tagliate: ids })
        setTagliate(ids)
        flash(`${quante(contate(p))} cut: Ctrl+V moves ${contate(p) === 1 ? 'it' : 'them'} to the playhead, Esc cancels. To split, press S`, 5000)
      }))),
      incolla: () => incolla(false), 'incolla-inserendo': () => incolla(true),
      'incolla-attributi': () => {
        const pacco = leggiAppunti()
        if (!pacco) { flash('Copy a clip first, then paste its attributes here'); return }
        if (!selezione.length) { flash('Select the clips that receive the attributes'); return }
        run('paste_attributes', { source: pacco.clips[0].clip, clip_ids: selezione })
          .then((ids) => flash(`Attributes pasted on ${quante(ids.length)}`, 1500)).catch(fallito)
      },
      duplica: () => conSel(() => run('duplicate_clips', { clip_ids: selezione }).then(setSelezione).catch(fallito)),
      tutto: () => setSelezione(allClips(project).map((c) => c.id)),
      niente: () => {
        if (tagliate.length) {
          const pacco = leggiAppunti()
          if (pacco) scriviAppunti({ ...pacco, tagliate: undefined })
          setTagliate(VUOTO)
          return
        }
        if (!selezione.length) return false
        setSelezione(VUOTO)
      },
      'sotto-testina': () => { const c = sottoTestina(project, t); if (c) setSelected(c) },

      dividi: () => {
        const ids = daDividere(project, selezione, t)
        if (ids.length) dividi(ids)
        else flash(selezione.length ? 'The playhead is outside the selected clip' : 'No clip under the playhead')
      },
      'dividi-tutte': () => dividi(null),
      'fermo-immagine': () => {
        const id = daDividere(project, selezione, t)[0] || (selezione.length === 1 && selezione[0])
        if (id) run('freeze_frame', { clip_id: id, at: t, duration: 1 }).catch(fallito)
        else flash('No clip under the playhead')
      },
      elimina: () => elimina(false), 'elimina-ripple': () => elimina(true),
      'ripple-testa': () => sel && run('ripple_trim', { clip_id: sel.id, edge: 'start', delta: round3(t - sel.start) })
        .then(() => seek(sel.start)).catch(fallito),
      'ripple-coda': () => opClip('ripple_trim', { edge: 'end', delta: round3(t - (sel?.end || 0)) }),
      'sposta-': () => opSel('move_clips', { delta: -step }), 'sposta+': () => opSel('move_clips', { delta: step }),
      'sposta--': () => opSel('move_clips', { delta: -10 * step }), 'sposta++': () => opSel('move_clips', { delta: 10 * step }),
      // le tracce audio si leggono dall'alto in basso, quelle video al contrario
      'traccia+': () => opSel('move_clips', { layers: suAudio(project, selezione) ? -1 : 1 }),
      'traccia-': () => opSel('move_clips', { layers: suAudio(project, selezione) ? 1 : -1 }),
      'slip-': () => opClip('slip_clip', { delta: round3(-step) }), 'slip+': () => opClip('slip_clip', { delta: round3(step) }),
      'slip--': () => opClip('slip_clip', { delta: round3(-10 * step) }), 'slip++': () => opClip('slip_clip', { delta: round3(10 * step) }),
      'slide-': () => opClip('slide_clip', { delta: round3(-step) }), 'slide+': () => opClip('slide_clip', { delta: round3(step) }),
      'slide--': () => opClip('slide_clip', { delta: round3(-10 * step) }), 'slide++': () => opClip('slide_clip', { delta: round3(10 * step) }),
      accendi: () => opSel('enable_clips', { enabled: sel?.enabled === false }),
      collega: () => conSel(() => (sel?.link
        ? run('unlink_clip', { clip_id: sel.id }).then(() => flash('Picture and sound unlinked', 1500))
        : run('link_clips', { clip_ids: selezione }).then(() => flash('Linked', 1500))).catch(fallito)),
      transizione: () => conSel(() => applyTransition('dissolve', 0.5)),
      regolazione: () => run('add_adjustment', { start: t, effects: [{ type: 'grade', params: {} }] })
        .then((c) => { setSelected(c.id); setRightTab('props') }).catch(fallito),
      titolo: () => run('add_text', { text: 'Text', start: t, duration: 3 }).then((c) => setSelected(c.id)).catch(fallito),

      'segna-in': () => segna('a'), 'segna-out': () => segna('b'),
      'vai-in': () => salta(tratto?.a), 'vai-out': () => salta(tratto?.b),
      'togli-tratto': () => setTratto(null),
      // sul marker che c'e' gia' M ne apre la nota, come premerlo due volte
      marker: () => {
        const qui = (project?.markers || []).find((m) => Math.abs(m.t - t) < 0.5 / fps)
        if (qui) { setNotaMarker(qui); return }
        run('add_marker', { t }).then(() => flash('Marker added. Press M again to write a note', 2000)).catch(fallito)
      },
      'marker+': () => salta(vicino(istantiMarker, t, 1)), 'marker-': () => salta(vicino(istantiMarker, t, -1)),

      'zoom+': () => setPxPerSec((p) => clamp(p * 1.25, ...ZOOM)), 'zoom-': () => setPxPerSec((p) => clamp(p / 1.25, ...ZOOM)),
      adatta: () => comandiTimeline.current.adatta?.(),
      aggancio: () => {
        setAggancio(!aggancio); scriviScelta('vedit.aggancio', aggancio ? 'no' : 'si')
        flash(`Snapping ${aggancio ? 'off' : 'on'}`, 1200)
      },

      indica: () => (durata ? mettiSegni(!indica) : false),
      // l'elemento a schermo si chiede li' sopra; un audio, o una clip fuori vista, nella chat
      chiedi: () => {
        if (!selected) { flash('Select something first, then press A', 1800); return }
        if (tab === 'program' && !indica && inQuadro(project, t).some((x) => x.clip.id === selected)) { setPlaying(false); setChiede(true) }
        else aggiungiRif({ kind: 'clip', id: selected })
      },

      annulla: () => run('undo').catch(fallito), ripeti: () => run('redo').catch(fallito),
      salva: () => run('save', {}).then(() => flash('Project saved')).catch(fallito),
      apri: () => setDialog('open'), importa: () => setDialog('import'),
      esporta: () => (durata ? setDialog('render') : flash('Nothing to export: the timeline is empty')),
      guida: () => setDialog('guida'),
      ...Object.fromEntries(['nodo-aggiungi', 'nodo-vedi'].map((x) => [x, () => flash('Nodes are on the Effects page (Alt+2)', 1800)])),
      ...Object.fromEntries(PAGINE.map((x) => [`pagina-${x.id}`, () => setPag(x.id)])),
    }[id]
    return fn ? fn() !== false : false
  }

  const colTab = useRef(false)
  useEffect(() => {
    const giu = () => { colTab.current = false }
    window.addEventListener('pointerdown', giu, true)
    return () => window.removeEventListener('pointerdown', giu, true)
  }, [])
  const alTasto = useStabile((e) => {
    if (e.defaultPrevented || e.isComposing) return
    if (staScrivendo(e.target, e)) return
    if (e.key === 'Tab') colTab.current = true
    // un pulsante raggiunto con Tab si preme con lo spazio, come ovunque; dopo un
    // clic no: al primo tasto Chrome lo segna :focus-visible lo stesso, e lo
    // spazio ripremeva il pulsante invece di far partire il video
    if (e.key === ' ' && e.target.tagName === 'BUTTON' && colTab.current) return
    if (document.querySelector('.spazio, .overlay, .menu-voci')) return
    const id = comandoDi(e)
    if (!id) return
    if (!project && !['apri', 'guida'].includes(id)) return
    // testo evidenziato nella pagina (la chat, un errore): Ctrl+C copia quello
    if (id === 'copia' && String(window.getSelection?.() || '')) return
    // tenendo premuto si ripetono solo gli spostamenti: un Ctrl+V lungo non
    // deve incollare venti volte
    if (e.repeat && !/^(fotogramma|secondo|taglio|sposta|slip|slide|zoom|annulla|ripeti|indietro)|^avanti$/.test(id)) {
      e.preventDefault(); return
    }
    if (e.repeat && id === 'avanti' && !kTenuto.current) return
    if (tab === 'source' && comandiSorgente.current?.(id)) { e.preventDefault(); return }
    if (esegui(id) || !['niente'].includes(id)) e.preventDefault()
  })
  useEffect(() => {
    window.addEventListener('keydown', alTasto)
    return () => window.removeEventListener('keydown', alTasto)
  }, [alTasto])

  const apriMenu = useStabile((m) => {
    if (m.clip && !selezione.includes(m.clip)) setSelected(m.clip)
    if (m.t != null) seek(m.t)
    setMenu(m)
  })
  const vociMenu = () => {
    const v = (id, testo, icona, extra = {}) => ({ id, testo, icona, fn: () => esegui(id), ...extra })
    const appunti = !!leggiAppunti()
    if (menu.area) {
      const { bersaglio, ...a } = menu.area
      const su = (effect, extra) => () => {
        const c = findClip(project, bersaglio)
        if (!c) return
        const p = areaSuClip(a, c, Math.max(0, playheadRef.current - c.start), misure(project))
        run('add_effect', { clip_id: c.id, effect, params: { ...p, ...extra } })
          .then(() => { setSelected(c.id); setRightTab('props'); flash('Drag the yellow area to adjust it', 3000) })
          .catch((e) => setError(e.message))
      }
      const niente = { spento: !bersaglio }
      return [
        { testo: 'Outline it', icona: 'riquadro', fn: su('mask_outline'), ...niente },
        { testo: 'Spotlight: darken the rest', icona: 'exposure', fn: su('mask_spotlight'), ...niente },
        { testo: 'Blur it', icona: 'blur', fn: su('mask_blur'), ...niente },
        { testo: 'Mosaic', icona: 'pixelate', fn: su('mask_pixelate'), ...niente },
        { testo: 'Cover it', icona: 'ferma', fn: su('mask_box'), ...niente },
        { testo: 'Grade only here', icona: 'grade', fn: su('grade', { window: 'ellipse' }), ...niente },
        null,
        { testo: 'Ask the assistant about it', icona: 'assistente', fn: () => {
          const c = findClip(project, bersaglio), t = playheadRef.current
          aggiungiRif({ kind: 'area', t, ...(c ? { id: c.id, dt: t - c.start } : {}), ...a })
        } },
      ]
    }
    if (menu.marker) {
      const m = menu.marker
      return [
        { testo: 'Edit the note…', icona: 'testo', fn: () => setNotaMarker(m) },
        { testo: 'Delete the marker', icona: 'cestino', danger: true,
          fn: () => run('remove_marker', { marker_id: m.id }).catch((e) => setError(e.message)) },
      ]
    }
    if (menu.traccia) {
      const tr = project.tracks.find((x) => x.id === menu.traccia)
      return [
        v('incolla', 'Paste here', 'copia', { spento: !appunti }),
        v('incolla-inserendo', 'Paste and push forward', 'copia', { spento: !appunti }),
        null,
        { testo: 'Select the clips of this track', icona: 'riquadro', spento: !tr?.clips.length,
          fn: () => setSelezione(tr.clips.map((c) => c.id)) },
        { testo: 'Close the gaps', icona: 'libreria', spento: !tr?.clips.length || tr.locked,
          fn: () => run('close_gaps', { track_id: tr.id })
            .then((n) => flash(n ? `${quante(n)} moved` : 'No gaps on this track')).catch((e) => setError(e.message)) },
        null, v('marker', 'Add a marker', 'memoria'), v('titolo', 'Add a title', 'testo'), v('regolazione', 'Add an adjustment layer', 'regolazione'),
      ]
    }
    const c = findClip(project, menu.clip)
    if (!c) return []
    return [
      v('taglia', 'Cut', 'taglia'), v('copia', 'Copy', 'copia'), v('incolla', 'Paste', 'copia', { spento: !appunti }),
      v('incolla-attributi', 'Paste attributes', 'color', { spento: !appunti }), v('duplica', 'Duplicate', 'copia'),
      null,
      v('dividi', 'Split at the playhead', 'taglia', { spento: !daDividere(project, selezione, playheadRef.current).length }),
      ...(c.type === 'media' && project.media.find((m) => m.id === c.media)?.kind === 'video' ? [v('fermo-immagine', 'Freeze frame at the playhead', 'pausa')] : []),
      v('collega', c.link ? 'Unlink picture and sound' : 'Link picture and sound', 'link', { spento: !c.link && selezione.length < 2 }),
      v('accendi', c.enabled === false ? 'Turn on' : 'Turn off', c.enabled === false ? 'occhio' : 'occhioNo'),
      { testo: 'Properties', icona: 'proprieta', fn: () => setRightTab('props') },
      { testo: 'Ask the assistant about it', icona: 'assistente', fn: () => aggiungiRif({ kind: 'clip', id: c.id }) },
      ...(c.type !== 'adjust' && findClip({ tracks: project.tracks.filter((x) => x.kind === 'video') }, c.id)
        ? [v('indica', 'Point at something in it', 'indica')] : []),
      null,
      v('elimina', 'Delete', 'cestino', { danger: true }), v('elimina-ripple', 'Delete and close the gap', 'cestino', { danger: true }),
    ]
  }

  const startRender = (body) =>
    api.render(body).then(setJob).catch((e) => setError(e.message))

  // L'export dura minuti e nel frattempo si chiude la finestra e si continua
  // a lavorare: quando finisce lo si deve sapere anche senza riaprirla.
  const jobVisto = useRef(null)
  useEffect(() => {
    if (!job || job.state === 'running' || jobVisto.current === job.id) return
    jobVisto.current = job.id
    if (dialog === 'render') return
    if (job.state === 'done') flash(`Exported: ${job.output}`, 6000)
    else if (job.state === 'error') setError(`Export failed: ${job.error}`)
    else if (job.state === 'cancelled') flash('Export stopped')
  }, [job, dialog, flash])

  /** Progetto appena creato o aperto: stato nuovo, testina e selezione a zero. */
  const progettoAperto = useCallback((r) => {
    applyState(r)
    setSelected(null)
    setTratto(null)
    setTagliate(VUOTO)
    setMenu(null)
    setPlaying(false)
    setPlayhead(0)
    playheadRef.current = 0
    setSource(null)
    setTab('program')
    if (r.recenti) setSys((s) => (s ? { ...s, recenti: r.recenti } : s))
    if (r.raccolte) setSys((s) => (s ? { ...s, raccolte: r.raccolte } : s))
  }, [applyState, setSelected])
  // un progetto nuovo riparte senza stile di montaggio: quello del progetto
  // prima non e' una scelta fatta per questo
  const progettoNuovo = useCallback((r) => {
    try { localStorage.removeItem('vedit.stile') } catch { /* senza storage basta il contatore */ }
    setNuovi((n) => n + 1)
    progettoAperto(r)
  }, [progettoAperto])

  // un messaggio per l'assistente scritto altrove (scheda cover): la chat lo
  // mette in coda; oggetto nuovo a ogni invio, anche se il testo e' lo stesso
  const [richiestaChat, setRichiestaChat] = useState(null)
  const chiediAssistente = useCallback((text, allegati = []) => {
    setRichiestaChat({ text, refs: allegati })
    setRightTab('chat')
  }, [setRightTab])

  /** Aggiunge un riferimento e porta l'assistente in primo piano. */
  const aggiungiRif = useCallback((r) => {
    setRefs((xs) => [...xs, r])
    setRightTab('chat')
  }, [])

  const openProject = useCallback((p) =>
    api.openProject(p).then(progettoAperto).catch((e) => setError(e.message)), [progettoAperto])

  /** Dopo rinomina, copia, spostamento, eliminazione: elenchi nuovi. Il
   * progetto aperto, se e' cambiato, arriva con l'evento "project". */
  const progettiCambiati = useCallback((r) => {
    setSys((s) => (s ? { ...s, ...(r.recenti ? { recenti: r.recenti } : {}),
      ...(r.raccolte ? { raccolte: r.raccolte } : {}) } : s))
  }, [])
  // il progetto di cui si sta chiedendo conferma: { path, name, ricarica? }
  const [daEliminare, setDaEliminare] = useState(null)
  const chiudiProgetto = useCallback(() => api.chiudiProgetto()
    .then((r) => { progettoAperto(r) }).catch((e) => setError(e.message)), [progettoAperto])
  /** Dalla raccolta all'editor: lo stesso video aperto non si ricarica. */
  const apriDaRaccolta = useCallback((p) => {
    if (p === path) { setRaccoltaAperta(null); return }
    api.openProject(p).then((r) => { progettoAperto(r); setRaccoltaAperta(null) })
      .catch((e) => setError(e.message))
  }, [path, progettoAperto])

  // funzioni con identita' fissa per i pannelli in memo
  const fermaImportazione = useStabile(() => fermaImport.current?.abort())
  const importaFile = useStabile(importFiles)
  const apriSorgente = useStabile((m) => { setPlaying(false); setSource(m); setTab('source') })
  const aggiungiBlocco = useStabile((block) => run('add_block', { block, start: playheadRef.current })
    .then((c) => { setSelected(c.id); setRightTab('props'); flash('Added: change its text and colours in the inspector', 2400) })
    .catch((e) => setError(e.message)))
  // uno stile di titolo: veste il titolo scelto, o ne mette uno nuovo alla testina
  const mettiTitolo = useStabile((look) => {
    const c = selected && findClip(project, selected)
    const fatto = c?.type === 'text' ? run('set_text', { clip_id: c.id, look })
      : run('add_text', { text: 'Your title', start: playheadRef.current, duration: 3, look }).then((n) => { setSelected(n.id); setRightTab('props') })
    return fatto.catch((e) => setError(e.message))
  })
  const aggiungiParticelle = useStabile((kind) => run('add_particles', { kind, start: playheadRef.current, duration: 5 })
    .then((c) => { setSelected(c.id); setRightTab('props') }).catch((e) => setError(e.message)))
  const particelleSuMisura = useStabile(() => setDialog('particelle'))
  const transizioneScelta = useStabile((type, dur) => applyTransition(type, dur))
  const vai = useStabile(seek)
  const nuoviStili = useStabile((l) => setSys((x) => (x ? { ...x, stili: l } : x)))
  const rispostaDomanda = useStabile((risposte) => {
    const d = domanda
    setDomanda(null)
    if (d) api.rispondi(d.id, risposte).catch((e) => setError(e.message))
  })
  const mettiSegni = useStabile((v) => {
    setIndica(v)
    if (v) { setTab('program'); setPlaying(false); setPickArea(false); setEvidenzia(false); setChiede(false) }
  })
  const segniClip = useMemo(() => segniPerClip(refs), [refs])
  const coloriVideo = useMemo(() => coloriUsati(project), [project])
  const segniMonitor = { refs, setRefs, indica, setIndica: mettiSegni, chiede, setChiede,
    onChiedi: (testo, r) => chiediAssistente(testo, [r]) }
  /** Tutti i segni insieme, un turno solo: la richiesta sono le note. */
  const inviaSegni = () => { chiediAssistente('', refs); setRefs([]); setIndica(false) }
  const fineSegni = () => { setIndica(false); if (refs.length) setRightTab('chat') }
  const ciclo = useMemo(() => (inCiclo ? { a: tratto?.a ?? 0, b: tratto?.b ?? (project?.duration || 0) } : null),
    [inCiclo, tratto, project?.duration])
  const fps = project?.settings?.fps || 30
  const inserisci = (op, args) => run(op, { start: playheadRef.current, ...args })
    .then((c) => c?.id && setSelected(c.id)).catch((e) => setError(e.message))
  const nuovoMarker = useStabile(() => esegui('marker'))
  /** L'area appena disegnata: si chiede cosa farne, sulla clip che ci sta sotto. */
  const areaDisegnata = (a) => {
    setEvidenzia(false); setPickArea(false)
    const { x, y, w, h, cx, cy } = a
    const viste = inQuadro(project, playheadRef.current).map((v) => v.clip)
    // si evidenzia cio' che e' ripreso: un titolo selezionato li' vicino non c'entra
    const riprese = viste.filter((v) => v.type === 'media')
    const c = riprese.find((v) => v.id === selected) || riprese.pop() || viste.pop()
    setMenu({ x: cx, y: cy, area: { x, y, w, h, bersaglio: c?.id } })
  }
  const clipColore = pag !== 'colore' ? null
    : selectedClip && natura(selectedClip, project).video ? selectedClip
      : inQuadro(project, playhead).map((v) => v.clip).filter((c) => c.type === 'media').pop() || null

  // la barra dei menu: ogni comando passa da ``esegui``, lo stesso dei tasti
  const barra = () => {
    const c = (id, testo, extra) => ({ id, testo, fn: () => esegui(id), spento: !project, ...extra })
    const conClip = { spento: !selezione.length }
    const pieno = !!project?.duration
    const scheda = (t, testo) => ({ testo, attivo: rightTab === t, fn: () => setRightTab(t) })
    const vaiPagina = (x) => ({ id: `pagina-${x.id}`, testo: `${x.nome} page`, attivo: pag === x.id, aiuto: x.aiuto, fn: () => setPag(x.id) })
    return [
      ['File', [
        { testo: 'New project…', fn: () => setDialog('new') },
        c('apri', 'Open project…', { spento: false }),
        c('salva', 'Save'),
        { testo: 'Close project', spento: !project, fn: chiudiProgetto },
        null,
        c('importa', 'Import media…'),
        { testo: 'Video format…', spento: !project, fn: () => setDialog('formato') },
        null,
        c('esporta', 'Export…', { spento: !pieno }),
        { testo: 'Publish…', spento: !project, fn: () => setDialog('pubblica'), aiuto: 'Send an exported video to YouTube or TikTok' },
        null,
        { testo: 'Delete project…', spento: !project || !path, fn: () => setDaEliminare({ path, name: project.name }),
          aiuto: 'Move this project to the trash: it can be restored for 30 days' },
        { testo: 'Project trash…', fn: () => setDialog('cestino') },
      ]],
      ['Edit', [
        c('annulla', 'Undo'), c('ripeti', 'Redo'), null,
        c('taglia', 'Cut', conClip), c('copia', 'Copy', conClip), c('incolla', 'Paste'),
        c('incolla-inserendo', 'Paste and push forward'), c('incolla-attributi', 'Paste attributes', conClip),
        c('duplica', 'Duplicate', conClip), null,
        c('elimina', 'Delete'), c('elimina-ripple', 'Delete and close gap'), null,
        c('tutto', 'Select all'), c('niente', 'Deselect', conClip),
      ]],
      ['Clip', [
        c('dividi', 'Split at playhead'), c('dividi-tutte', 'Split all tracks at playhead'), c('fermo-immagine', 'Freeze frame at playhead'), null,
        c('ripple-testa', 'Trim start to playhead', conClip), c('ripple-coda', 'Trim end to playhead', conClip), null,
        c('collega', selectedClip?.link ? 'Unlink picture and sound' : 'Link picture and sound', conClip),
        c('accendi', selectedClip?.enabled === false ? 'Enable' : 'Disable', conClip),
        c('transizione', 'Dissolve at the end', conClip), null,
        c('chiedi', 'Ask the assistant about it', conClip), c('indica', 'Point out in the picture', { spento: !pieno }),
      ]],
      ['Insert', [
        c('titolo', 'Title'), c('regolazione', 'Adjustment layer'),
        { testo: 'HTML graphic', spento: !project, fn: () => inserisci('add_html', { duration: 4 }),
          aiuto: 'An HTML, CSS and JavaScript page as a clip' },
        { testo: 'Custom particles…', spento: !project, fn: particelleSuMisura }, null,
        { testo: 'Voiceover…', spento: !project, fn: () => setDialog('voce') },
        { testo: 'Generated image or video…', spento: !project, fn: () => setDialog('genera') }, null,
        c('marker', 'Marker'),
        { testo: 'Video track', spento: !project, fn: () => run('add_track', { kind: 'video' }).catch((e) => setError(e.message)) },
        { testo: 'Audio track', spento: !project, fn: () => run('add_track', { kind: 'audio' }).catch((e) => setError(e.message)) },
      ]],
      ['View', [
        ...PAGINE.map(vaiPagina), null,
        scheda('props', 'Inspector'), scheda('chat', 'Assistant'), scheda('scope', 'Scopes'),
        scheda('mixer', 'Mixer'), scheda('cover', 'Cover'), null,
        c('zoom+', 'Zoom in'), c('zoom-', 'Zoom out'), c('adatta', 'Fit timeline', { spento: !pieno }),
        c('aggancio', 'Snapping', { attivo: aggancio }), null,
        { testo: 'Loop playback', attivo: inCiclo, spento: !pieno, fn: () => setInCiclo((x) => !x) },
        c('schermo', 'Full-screen monitor'), null,
        { testo: 'Build proxies', spento: !project || proxyPending, fn: costruisciProxy, aiuto: 'Low-resolution copies: much faster previews' },
      ]],
      ['Help', [
        c('guida', 'Keyboard shortcuts', { spento: false }),
        { testo: 'metiu.xyz', fn: () => window.open('https://metiu.xyz/', '_blank', 'noreferrer') },
      ]],
    ]
  }
  const azioniExport = {
    onAnnulla: () => api.annullaRender(job.id).then(setJob).catch((e) => setError(e.message)),
    onSottotitoli: (track, out) => api.esportaSottotitoli(track, out)
      .then((r) => flash(`${r.righe} subtitles in ${r.file}`, 4000)).catch((e) => setError(e.message)),
    onTimeline: (out) => api.esportaTimeline(out).then((r) => {
      const msg = `${r.formato}: ${r.clip} clips in ${r.file}`
      if (r.avvisi.length) setError(`${msg}. ${r.avvisi.join(' · ')}`)
      else flash(msg, 4000)
    }).catch((e) => setError(e.message)),
  }
  const costruisciProxy = () => {
    setProxyPending(true)
    api.buildProxies().catch((e) => { setProxyPending(false); setError(e.message) })
  }
  const divisibili = project ? daDividere(project, selezione, playhead).length : 0

  return (<ColoriVideo.Provider value={coloriVideo}>
    <div
      className={`app ${dropping ? 'dropping' : ''}`}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        // sopra la chat il file diventa un allegato: l'invito a importarlo
        // nel progetto direbbe il contrario di quello che succede
        // dentro una finestra (i riferimenti di una raccolta) il file e' suo
        if (e.target.closest?.('.chat, .overlay')) { setDropping(false); return }
        e.preventDefault(); setDropping(true)
      }}
      onDragLeave={(e) => {
        // relatedTarget nullo = il puntatore ha lasciato la finestra: senza questo
        // controllo il riquadro blu resta acceso quando il trascinamento finisce fuori
        if (!e.relatedTarget || (e.clientX === 0 && e.clientY === 0)) setDropping(false)
      }}
      onDragEnd={() => setDropping(false)}
      onDrop={(e) => {
        // nei dialoghi e nella richiesta di copertina il file e' loro, non da importare
        if (!e.dataTransfer.files?.length || e.target.closest?.('.overlay, .copertina-chiedi')) {
          setDropping(false)
          return
        }
        e.preventDefault()
        setDropping(false)
        importFiles(leggiTrascinati(e.dataTransfer))
      }}
    >
      <div className="topbar">
        <span className="name">vedit</span>
        <BarraMenu menu={barra()} />
        <span className="spacer" />
        {project && raccolta && (
          <button className="ghost ch-badge" title={`Collection: ${raccolta.path}
Its memory and reference images reach the assistant in every video`}
            onClick={() => setRaccoltaAperta(raccolta.path)}>{raccolta.name}</button>
        )}
        {project && raccolta && <span className="barra-divisa">/</span>}
        <span className="path nome-progetto" title={path || ''}>{project ? project.name : 'No project'}</span>
        {project && path && (
          <MenuProgetto path={path} name={project.name} raccolte={sys?.raccolte} setError={setError}
            flash={flash} onFatto={progettiCambiati} onChiudi={chiudiProgetto}
            titolo="This project: rename, duplicate, move, delete, close" />
        )}
        <span className="spacer" />
        <button className="ghost" disabled={!project}
          title="Publish an exported video to YouTube or TikTok"
          onClick={() => setDialog('pubblica')}>Publish</button>
        <button className="primary esporta" disabled={!project || !project.duration}
          title={project && !project.duration ? 'Nothing to export: the timeline is empty' : 'Export the video (Ctrl+E)'}
          onClick={() => setDialog('render')}>Export</button>
      </div>

      <div className="middle">
        <div className="colonna bin" style={{ width: sizes.bin, flex: '0 1 auto', display: 'flex', minWidth: 190 }}>
          <div className="panel">
            <div className="tabs">
              {pg.sinistra.map((s) => (
                <button key={s} className={leftTab === s ? 'on' : ''} title={SCHEDE[s][1]} disabled={s === 'web' && !project}
                  onClick={() => setLeftTab(s)}>{nomeScheda(pg, s)}
                  {s === 'marker' && project?.markers?.length > 0 && <span className="conto">{project.markers.length}</span>}</button>
              ))}
            </div>
            {pag === 'audio' && project && (
              <div className="barra-pannello azioni-pagina">
                <button onClick={() => setDialog('voce')} title="Turn a script into speech"><Icon name="voce" size={13} />Voiceover</button>
                <button onClick={() => setDialog('import')} title="Import music, voice, sound effects"><Icon name="piu" size={13} />Import</button>
              </div>
            )}
            {leftTab === 'esporta' ? (project?.duration > 0 ? (
              <RenderDialog inPagina key={path} project={project} path={path} job={job} onStart={startRender} tratto={tratto} {...azioniExport} />
            ) : <div className="vuoto">Nothing to export: the timeline is empty.</div>
            ) : leftTab === 'marker' ? (
              <ElencoMarker project={project} playhead={playhead} seek={vai} run={run} setError={setError} onAggiungi={nuovoMarker} />
            ) : leftTab === 'web' && project ? (
              <Web run={run} setError={setError} flash={flash} />
            ) : leftTab === 'media' ? (
              <MediaBinM project={project} run={run} setError={setError} uploading={uploading}
                onAnnulla={fermaImportazione}
                onImport={importaFile} ask={ask} tipo={pg.media || null}
                onOpenSource={apriSorgente} />
            ) : (
              <LibraryM library={sys?.library} blocks={sys?.blocchi} effects={sys?.effects} clip={selectedClip} setError={setError}
                onEffect={applyEffect} onParticelle={aggiungiParticelle} onSuMisura={particelleSuMisura}
                onProva={setProvaFx} onPreset={applyPreset} onBlock={aggiungiBlocco} onTitolo={mettiTitolo}
                onTransition={transizioneScelta} cartelle={pg.cartelle || null} soloGruppi={pg.gruppi || null} />
            )}
          </div>
        </div>
        <Divider onDrag={(dx) => setSizes((s) => ({ ...s, bin: clamp(s.bin + dx, 190, 520) }))} />

        <div className="center">
          <div className="tabs">
            <button className={tab === 'program' ? 'on' : ''} onClick={() => setTab('program')}>
              Program
            </button>
            <button className={tab === 'source' ? 'on' : ''} disabled={!source}
              onClick={() => setTab('source')}>
              Source{source ? `: ${source.name}` : ''}
            </button>
            <span className="spacer" />
            {tab === 'program' && project?.duration > 0 && (<>
              <button className={indica ? 'on' : ''} aria-pressed={indica}
                title="Point at things in the picture and write what the assistant should fix (P)"
                onClick={() => mettiSegni(!indica)}><Icon name="indica" size={14} />Point out</button>
              <button className={evidenzia ? 'on' : ''} aria-pressed={evidenzia}
                title="Draw a box around something in the picture, then outline, blur, light up or grade just that"
                onClick={() => { const v = !evidenzia; setEvidenzia(v); setPickArea(v); setIndica(false); if (v) setPlaying(false) }}>
                <Icon name="riquadro" size={14} />Highlight</button>
              <select className="zoom-monitor" value={zoomMonitor} aria-label="monitor zoom"
                title="Size of the picture: smaller to reach elements outside the frame"
                onChange={(e) => setZoomMonitor(+e.target.value)}>
                <option value={1}>Fit</option><option value={0.75}>75%</option><option value={0.5}>50%</option><option value={0.25}>25%</option>
              </select>
            </>)}
          </div>

          {!sys ? (
            <div className="preview"><div className="empty">
              <Icon name="attesa" className="spin" /> Connecting to the server…
            </div></div>
          ) : !project ? (
            <div className="preview" />
          ) : tab === 'source' && source ? (
            <SourceMonitor media={source} tracks={project?.tracks || []} run={run}
              setError={setError} playhead={playhead} comandi={comandiSorgente}
              onClose={() => { setSource(null); setTab('program') }} />
          ) : (
            <Preview project={projectVisto} revision={revision} playhead={playhead} seek={seek}
              ritocco={!!ritocco} provaOp={provaOp}
              playing={playing} setPlaying={setPlaying} clip={selectedClip}
              run={run} setError={setError}
              pickArea={pickArea} segni={segniMonitor} onInviaSegni={inviaSegni} onFineSegni={fineSegni}
              setScelta={setSelected} onApri={() => setRightTab('props')} zoom={zoomMonitor}
              onArea={areaDisegnata}
              onCancelArea={() => { setPickArea(false); setEvidenzia(false) }}
              prova={provaFx ? { ...provaFx, clip: selected } : vistaChiave || vista}
              onPunto={chiaveViva?.modo === 'prende' ? (p) => misuraChiave(chiaveViva.clip, chiaveViva.indice, p) : null}
              onFinePunto={() => setChiave(null)}
              livello={selectedClip?.type === 'adjust' ? selectedClip : nodo && !nodo.clip && project.master ? { id: null, effects: project.master.effects } : null}
              velocita={velocita} ciclo={ciclo} />
          )}

          <div className="transport">
            <span className="time" title="Playhead">{timecode(playhead, fps)}</span>
            <div className="comandi-play">
              <button className={`icon ${inCiclo ? 'on' : ''}`} aria-pressed={inCiclo} disabled={!project?.duration}
                title="Loop the in/out range, or the whole video"
                onClick={() => setInCiclo((c) => !c)}><Icon name="ciclo" size={15} /></button>
              <button className="icon" title="Go to start (Home)" disabled={!project}
                onClick={() => esegui('inizio')}><Icon name="inizio" size={15} /></button>
              <button className="icon" title="Previous frame (←)" disabled={!project?.duration}
                onClick={() => esegui('fotogramma-')}><Icon name="passoIndietro" size={15} /></button>
              <button className="icon play" title={playing ? 'Pause (Space)' : 'Play (Space)'} disabled={!project?.duration}
                onClick={() => setPlaying((p) => !p)}><Icon name={playing ? 'pausa' : 'play'} size={18} /></button>
              <button className="icon" title="Next frame (→)" disabled={!project?.duration}
                onClick={() => esegui('fotogramma+')}><Icon name="passoAvanti" size={15} /></button>
              <button className="icon" title="Go to end (End)" disabled={!project}
                onClick={() => esegui('fine')}><Icon name="fine" size={15} /></button>
              <button className="icon" disabled={!project} title="Full-screen monitor (F)"
                onClick={() => esegui('schermo')}><Icon name="espandi" size={15} /></button>
            </div>
            <span className="transport-destra">
              {playing && velocita > 1 && <span className="hint">{velocita}x</span>}
              <span className="time durata" title="Duration">{timecode(project?.duration || 0, fps)}</span>
            </span>
          </div>

          <Divider horizontal
            onDrag={(dy, max) => setSizes((s) => ({ ...s, [kTimeline]: clamp(Math.min(max, s[kTimeline]) - dy, 120, max) }))} />
          <div className="zona-timeline" style={{ height: sizes[kTimeline] }}>
            <div className="barra-timeline">
              {pg.nodi && project && (<>
                <span className="segmento" role="group" aria-label="View">
                  {[[true, 'Nodes'], [false, 'Timeline']].map(([x, nome]) => (
                    <button key={nome} className={`chip ${suNodi === x ? 'on' : ''}`} aria-pressed={suNodi === x}
                      onClick={() => { setSuNodi(x); scriviScelta('vedit.nodi', x ? 'si' : 'no') }}>{nome}</button>
                  ))}
                </span>
                {suNodi && (<>
                  <button className="ghost" title="Add a node after the selected one (Shift+Space)" onClick={() => esegui('nodo-aggiungi')}>
                    <Icon name="piu" size={14} />Add node</button>
                  <input type="range" className="nodi-tempo" min="0" max={project.duration || 0} step={1 / fps} value={Math.min(playhead, project.duration || 0)}
                    aria-label="playhead" title="Move through the video" onChange={(e) => seek(+e.target.value)} />
                </>)}
                <span className="sep" />
              </>)}
              <button className="icon" disabled={!project} title="Undo (Ctrl+Z)" onClick={() => esegui('annulla')}>
                <Icon name="annulla" size={15} /></button>
              <button className="icon" disabled={!project} title="Redo (Ctrl+Y)" onClick={() => esegui('ripeti')}>
                <Icon name="ripeti" size={15} /></button>
              <span className="sep" />
              <button className="icon" disabled={!divisibili}
                title={divisibili ? 'Split at the playhead (S)' : 'Move the playhead inside a clip to split it (S)'}
                onClick={() => esegui('dividi')}><Icon name="taglia" size={15} /></button>
              <button className="icon" disabled={!selezione.length}
                title={selezione.length > 1 ? `Delete ${selezione.length} clips (Del)` : 'Delete the clip (Del)'}
                onClick={() => esegui('elimina')}><Icon name="cestino" size={15} /></button>
              <span className="sep" />
              <button className="icon" disabled={!project} title="Title at the playhead (T)"
                onClick={() => esegui('titolo')}><Icon name="testo" size={15} /></button>
              <button className="icon" disabled={!project} title="Adjustment layer at the playhead (Shift+T)"
                onClick={() => esegui('regolazione')}><Icon name="regolazione" size={15} /></button>
              <button className="ghost" disabled={!project} title="Marker at the playhead (M)"
                onClick={() => esegui('marker')}><Icon name="memoria" size={15} />Marker</button>
              <span className="sep" />
              <button className={`icon ${aggancio ? 'on' : ''}`} disabled={!project} aria-pressed={aggancio}
                title={`Snapping ${aggancio ? 'on' : 'off'} (N)`}
                onClick={() => esegui('aggancio')}><Icon name="calamita" size={15} /></button>
              {tratto && (
                <button className="ghost tratto-info" title="In/out range: playback loop, export and Shift+Del use it. Click to clear (Alt+X)"
                  onClick={() => setTratto(null)}>
                  {timecode(tratto.a ?? 0, fps)} – {timecode(tratto.b ?? (project?.duration || 0), fps)}<Icon name="chiudi" size={12} /></button>
              )}
              {selezione.length > 1 && <span className="hint">{selezione.length} selected</span>}
              <span className="spacer" />
              {pg.tracce && project && !sullaPaginaNodi && (
                <button className={`ghost ${tutteTracce ? 'on' : ''}`} aria-pressed={tutteTracce}
                  title={`This page shows only the tracks with ${pg.tracce === 'audio' ? 'sound' : 'picture'}`}
                  onClick={() => setTutteTracce((x) => !x)}>All tracks</button>
              )}
              {!sullaPaginaNodi && (<><label className="ctl">
                <span>Tracks</span>
                {/* il minimo e' l'altezza sotto la quale i comandi della testata
                    non ci starebbero piu': due righe da 18px, spazi e margini */}
                <input type="range" min="44" max="140" step="2" value={sizes.trackH}
                  style={{ width: 70 }} title="Track height: lower it to see more tracks"
                  onChange={(e) => setSizes((s) => ({ ...s, trackH: +e.target.value }))} />
              </label>
              <label className="ctl">
                <span>Zoom</span>
                {/* scala logaritmica: ogni tratto del cursore ingrandisce uguale */}
                <input type="range" min={Math.log(ZOOM[0])} max={Math.log(ZOOM[1])} step="0.01"
                  value={Math.log(pxPerSec)} style={{ width: 120 }}
                  title="Timeline time scale (Ctrl + wheel)" aria-label="timeline zoom"
                  onChange={(e) => setPxPerSec(Math.exp(+e.target.value))} />
              </label>
              <button className="icon" disabled={!project?.duration} title="Fit the whole timeline (Shift+Z)"
                onClick={() => esegui('adatta')}><Icon name="adatta" size={15} /></button></>)}
            </div>
            {sullaPaginaNodi && project ? (
              <Nodi project={project} effects={sys?.effects || VUOTO} playhead={playhead} playing={playing} revision={revision}
                nodo={nodo || (selected ? null : nodoScelto)} setNodo={scegliNodo} vista={vista} setVista={setVista} run={run} setError={setError}
                onEffetto={(e, punto) => applyEffect(e, punto?.clip ?? null, punto)} onPreset={applyPreset} onTransizione={applyTransition}
                onProva={setProvaFx} comandi={comandiNodi} flash={flash} />
            ) : <Timeline project={project} playhead={playhead} seek={seek} pxPerSec={pxPerSec}
              selected={selected} setSelected={setSelected} run={run} setError={setError}
              onPreset={applyPreset} onEffect={applyEffect} onTransition={applyTransition} trackH={sizes.trackH}
              ask={ask} playing={playing} selezione={selezione} setSelezione={setSelezione}
              setPxPerSec={setPxPerSec} aggancio={aggancio} tratto={tratto} comandi={comandiTimeline}
              onMenu={apriMenu} onMarker={setNotaMarker} tagliate={tagliate}
              tracce={tutteTracce ? null : pg.tracce || null} segni={segniClip} />}
          </div>
        </div>

        <Divider onDrag={(dx) => setSizes((s) => ({ ...s, [kDestra]: clamp(s[kDestra] - dx, ...LIMITS[kDestra]) }))} />
        <div className="colonna destra" style={{ width: sizes[kDestra], flex: '0 1 auto', display: 'flex', minWidth: 240 }}>
          <div className="panel">
            <div className="tabs destra">
              {pg.destra.map((id) => (
                <button key={id} className={rightTab === id ? 'on' : ''} title={SCHEDE[id][1]} onClick={() => setRightTab(id)}><Icon name={{ props: 'proprieta', chat: 'assistente' }[id] || pg.icona} size={14} />{SCHEDE[id][0]}</button>
              ))}
            </div>
            {rightTab === 'colore' && (
              <Colore project={project} clip={clipColore} tutto={coloreTutto} setTutto={setColoreTutto} effects={sys?.effects || VUOTO}
                playhead={playhead} run={run} setError={setError} onProva={setProvaFx} />
            )}
            {rightTab === 'mixer' && (
              <Mixer effects={sys?.effects} project={project} playhead={playhead} revision={revision} run={run} setError={setError} />
            )}
            {rightTab === 'cover' && (
              <Copertina project={project} revision={revision} run={run} applyState={applyState} setError={setError}
                onChiedi={chiediAssistente} />
            )}
            {rightTab === 'scope' && (
              <Scopes project={project} playhead={playhead} playing={playing} revision={revision} />
            )}
            {rightTab === 'props' && selezione.length > 1 && (
              <div className="hint multi">
                {selezione.length} clips selected. The controls edit the last one, {selectedClip?.name || 'this clip'}.
                <button onClick={() => run('paste_attributes', { source: selected, clip_ids: selezione.filter((x) => x !== selected) })
                  .then((ids) => flash(`Applied to ${quante(ids.length)}`)).catch((e) => setError(e.message))}>
                  Copy its look to the others</button>
              </div>
            )}
            {rightTab === 'props' && (
              <Inspector project={project} effects={sys?.effects || []}
                transitions={sys?.transitions || []} clip={selectedClip}
                playhead={playhead} run={run} setError={setError} setBusy={setBusy}
                onProva={setProvaFx} onRitocco={setRitocco} sezioni={pg.sezioni || null}
                blocks={sys?.blocchi} revision={revision} nodo={nodo} chiave={comandiChiave}
                onRif={(id) => aggiungiRif({ kind: 'clip', id })} />
            )}
            {/* l'assistente resta montato anche dietro le altre schede: un turno
                in corso, il testo scritto e la coda non si perdono cambiando scheda */}
            <ChatM visibile={rightTab === 'chat'} available={llmSt || sys?.chat} onAvailable={setLlmSt} setError={setError}
                onProject={applyState} project={project} testina={playheadRef} seek={vai}
                selected={selected} refs={refs} setRefs={setRefs} richiesta={richiestaChat}
                stili={sys?.stili || VUOTO} domanda={domanda} nuovoProgetto={nuovi}
                onStili={nuoviStili} onRisposta={rispostaDomanda}
                indica={indica} setIndica={mettiSegni} />
          </div>
        </div>
      </div>

      <div className="pagine" role="tablist" aria-label="Pages">
        {PAGINE.map((x) => (
          <button key={x.id} role="tab" aria-selected={pag === x.id} className={pag === x.id ? 'on' : ''}
            title={`${x.aiuto} (${tastoDi(`pagina-${x.id}`)})`} onClick={() => setPag(x.id)}>
            <Icon name={x.icona} size={16} />{x.nome}</button>
        ))}
      </div>

      <div className="stato">
        {project ? (<>
          <button className="ghost" title="Change the video format" onClick={() => setDialog('formato')}>
            {project.settings.resolution.replace('x', ' × ')}{project.settings.format ? ` (${project.settings.format})` : ''}</button>
          <span>{fps} fps</span>
          <span>{project.settings.sample_rate / 1000} kHz</span>
          <span>{allClips(project).length} clips on {project.tracks.length} tracks</span>
          {(project.media || []).length > 0 && <span>{project.media.length} media</span>}
        </>) : <span>No project open</span>}
        <span className="spacer" />
        <a href="https://metiu.xyz/" target="_blank" rel="noreferrer">made by metiu.xyz</a>
      </div>

      {dialog === 'new' && (
        <NewProject home={sys?.home}
          onClose={() => setDialog(null)}
          onCreate={(p, name, preset, extra) => api.createProject(p, name, preset, extra)
            .then(progettoNuovo).catch((e) => setError(e.message))} />
      )}
      {dialog === 'nuova-raccolta' && (
        <NuovaRaccolta home={sys?.home} setError={setError} onClose={() => setDialog(null)}
          onCreata={(c) => {
            api.raccolte().then((r) => setSys((x) => (x ? { ...x, raccolte: r.raccolte } : x))).catch(() => {})
            setRaccoltaAperta(c.path)
          }} />
      )}
      {/* la prima schermata copre l'editor vuoto: dentro il monitor la timeline la tagliava a meta' */}
      {sys && !project && (
        <Benvenuto recenti={sys.recenti} onNew={() => setDialog('new')}
          onOpen={() => setDialog('open')} onRecent={openProject}
          raccolte={sys.raccolte} onRaccolta={setRaccoltaAperta} onNuovaRaccolta={() => setDialog('nuova-raccolta')}
          onCestino={() => setDialog('cestino')} onElimina={setDaEliminare}
          menu={(r) => (
            <MenuProgetto path={r.path} name={r.name} raccolte={sys.raccolte} setError={setError}
              flash={flash} onFatto={progettiCambiati} onApri={() => openProject(r.path)} />
          )} />
      )}
      {raccoltaAperta && (
        <SpazioRaccolta path={raccoltaAperta} setError={setError} flash={flash}
          raccolte={sys?.raccolte} progettoAperto={path}
          onClose={() => setRaccoltaAperta(null)}
          onApriVideo={apriDaRaccolta}
          onProgetti={progettiCambiati}
          onCreaVideo={(body) => api.videoRaccolta(body)
            .then((r) => { progettoNuovo(r); setRaccoltaAperta(null) }).catch((e) => setError(e.message))}
          onCambiata={(c) => {
            if (raccolta?.path === c.path) setRaccolta({ path: c.path, name: c.name })
            setSys((x) => (x ? { ...x, raccolte: (x.raccolte || []).map((k) => (k.path === c.path ? { ...k, name: c.name, description: c.description } : k)) } : x))
          }} />
      )}
      {dialog === 'cestino' && (
        <Cestino setError={setError} flash={flash} onClose={() => setDialog(null)} onFatto={progettiCambiati} />
      )}
      {dialog === 'pubblica' && project && (
        <Pubblica file={job?.state === 'done' ? job.output : ''} nome={project.name}
          setError={setError} flash={flash} onClose={() => setDialog(null)} />
      )}
      {dialog === 'genera' && project && (
        <Generazione run={run} setError={setError} flash={flash} onClose={() => setDialog(null)} />
      )}
      {dialog === 'voce' && project && (
        <Voce playhead={playhead} run={run} setError={setError} flash={flash}
          onClose={() => setDialog(null)} />
      )}
      {dialog === 'formato' && project && (
        <ProjectFormat resolution={project.settings.resolution} onClose={() => setDialog(null)}
          onApply={(args) => run('set_format', args)
            .then((st) => flash(`Format ${st.width} x ${st.height}`)).catch((e) => setError(e.message))} />
      )}
      {dialog === 'particelle' && (
        <EditorParticelle titolo="Custom particles" applica="Add to the timeline"
          setError={setError} onClose={() => setDialog(null)}
          onApplica={(custom) => run('add_particles', { kind: 'custom', custom, start: playhead, duration: 5 })
            .then((c) => setSelected(c.id)).catch((err) => setError(err.message))} />
      )}
      {dialog === 'open' && (
        <FileBrowser title="Open project" multiple={false} onClose={() => setDialog(null)}
          memoria="progetti" recenti={sys?.recenti}
          // chat e piano viaggiano col progetto, non si aprono da soli
          filter={(n) => /\.json$/i.test(n) && !/\.(chat|piano)\.json$/i.test(n)}
          onElimina={(p, ricarica) => setDaEliminare({ ...p, ricarica })}
          onPick={([p]) => openProject(p)} />
      )}
      {daEliminare && (
        <EliminaProgetto {...daEliminare} aperto={daEliminare.path === path} setError={setError} flash={flash}
          onFatto={(r) => { progettiCambiati(r); daEliminare.ricarica?.() }} onClose={() => setDaEliminare(null)} />
      )}
      {dialog === 'import' && (
        <FileBrowser title="Import files" onClose={() => setDialog(null)} memoria="media"
          filter={(n) => MEDIA_EXT.test(n) || TIMELINE_EXT.test(n) || SUB_EXT.test(n)}
          onPick={importPaths} onPickFolder={importFolder} />
      )}
      {dialog === 'render' && (
        <RenderDialog project={project} path={path} job={job} onStart={startRender} tratto={tratto} {...azioniExport}
          onClose={() => setDialog(null)} />
      )}

      {dialog === 'guida' && <GuidaTasti onClose={() => setDialog(null)} />}
      {menu && <MenuContestuale x={menu.x} y={menu.y} voci={vociMenu()} onClose={() => setMenu(null)} />}
      {notaMarker && (
        <NotaMarker marker={notaMarker} onClose={() => setNotaMarker(null)}
          onSalva={(v) => run('set_marker', { marker_id: notaMarker.id, ...v }).catch((e) => setError(e.message))}
          onElimina={() => run('remove_marker', { marker_id: notaMarker.id }).catch((e) => setError(e.message))} />
      )}

      {confirm && (
        <Confirm {...confirm} onClose={() => setConfirm(null)} />
      )}

      {dropping && <div className="dropzone">Drop the files to import them</div>}
      {!error && offline && <div className="toast" role="status">Connection lost. Reconnecting to vedit...</div>}
      {!error && !offline && (busy || proxyPending) && (
        <div className="toast ok" role="status">{busy && busy === detto
          ? <Icon name="spunta" /> : <Icon name="attesa" className="spin" />}{busy || 'Building proxies…'}</div>
      )}
      {error && (
        <div className="toast" role="alert" onMouseEnter={() => setErroreFermo(true)}
          onMouseLeave={() => setErroreFermo(false)}>
          <span>{error}</span>
          <CopiaErrore testo={error} />
          <button className="icon sm" title="Close" onClick={() => setError(null)}>
            <Icon name="chiudi" size={13} />
          </button>
        </div>
      )}
    </div>
  </ColoriVideo.Provider>)
}

/** Vero se la selezione e' tutta su tracce audio. */
const suAudio = (project, ids) => !project.tracks.some((t) => t.kind === 'video' && t.clips.some((c) => ids.includes(c.id)))

/**
 * Prima schermata: senza progetto l'editor era un monitor nero con i comandi
 * spenti e nessuna indicazione su da dove partire. Qui ci sono le due cose che
 * si possono fare, e i progetti aperti di recente a un clic.
 */
function Benvenuto({ recenti, onNew, onOpen, onRecent, raccolte, onRaccolta, onNuovaRaccolta, onCestino, onElimina, menu }) {
  return (
    <div className="benvenuto">
      <div className="benvenuto-box">
        <div className="benvenuto-lato">
          <div className="benvenuto-titolo">vedit</div>
          <button className="primary" onClick={onNew}>New project</button>
          <button onClick={onOpen}>Open project…</button>
          <span className="spacer" />
          <div className="hint">Drop media files anywhere in this window to start a project with them.</div>
          <div className="benvenuto-piede">
            <button className="link" onClick={onCestino}>Project trash</button>
            <a href="https://metiu.xyz/" target="_blank" rel="noreferrer">metiu.xyz</a>
          </div>
        </div>
        <div className="benvenuto-corpo">
          <h2>Recent projects</h2>
          <div className="benvenuto-recenti">
            {recenti?.length > 0 ? recenti.map((r) => (
              <div key={r.path} className="recente-riga">
                <button className="ghost recente" title={r.path} onClick={() => onRecent(r.path)}>
                  <span className="nome">{r.name}</span>
                  <span className="hint">{r.path}</span>
                </button>
                <button className="icon sm danger" title="Delete this project" aria-label={`Delete ${r.name}`}
                  onClick={() => onElimina({ path: r.path, name: r.name })}><Icon name="cestino" size={14} /></button>
                {menu?.(r)}
              </div>
            )) : <div className="hint">Projects you open will be listed here.</div>}
          </div>
          <RaccolteHome raccolte={raccolte} onApri={onRaccolta} onNuova={onNuovaRaccolta} />
        </div>
      </div>
    </div>
  )
}

/** Divisore trascinabile tra due pannelli. */
function Divider({ onDrag, horizontal }) {
  const down = (e) => {
    e.preventDefault()
    const maxTimeline = horizontal ? Math.max(120, e.currentTarget.parentElement.clientHeight * 0.6) : 0
    let last = horizontal ? e.clientY : e.clientX
    const move = (ev) => {
      const now = horizontal ? ev.clientY : ev.clientX
      onDrag(now - last, maxTimeline)
      last = now
    }
    const stop = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stop)
      window.removeEventListener('pointercancel', stop)
      window.removeEventListener('blur', stop)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop)
    window.addEventListener('pointercancel', stop)
    window.addEventListener('blur', stop)
  }
  return <div className={`divider ${horizontal ? 'h' : 'v'}`} onPointerDown={down} />
}
