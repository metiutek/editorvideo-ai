import React, { useCallback, useEffect, useRef, useState } from 'react'
import { api, chat as sendChat } from './api.js'
import { FileBrowser, Modal } from './Dialogs.jsx'
import { useFineTrascinamento } from './trascina.js'
import Icon from './Icons.jsx'
import { aggiungi, useMicrofono } from './microfono.js'
import { tempoRif } from './segni.js'
import { dettaglioStrumento, findClip, fmt, vociComando } from './util.js'

const TOOL_LABEL = {
  project_info: 'looks at the timeline', import_media: 'imports files', add_clip: 'adds a clip',
  add_clips: 'lays down the cuts', apply_style: 'applies the style', review_edit: 'reviews the edit',
  create_style: 'creates a style', add_text: 'adds a title', add_html: 'creates a graphic',
  set_html: 'touches up the graphic', split_clip: 'splits', split: 'splits', remove_clip: 'deletes a clip',
  move_clip: 'moves a clip', move: 'moves a clip', trim_clip: 'trims', trim: 'trims',
  set_speed: 'changes speed', set_fades: 'fades', crossfade: 'transition',
  set_transition: 'transition', apply_preset: 'applies a preset', add_effect: 'applies an effect',
  set_transform: 'position and scale', set_audio: 'clip audio', set_text: 'edits the text',
  add_track: 'adds a track', close_gaps: 'closes the gaps', undo: 'undo',
  preview_frame: 'looks at a frame', preview_grid: 'looks at the edit',
  ask_user: 'asks you a question', add_color: 'adds a solid colour', music_beats: 'listens to the beat', Read: 'looks at an image', render_video: 'exports',
  marker: 'adds a marker', remove_marker: 'removes a marker', markers: 'reads the markers',
  set_clip: 'edits the clip', set_track: 'edits the track', move_track: 'moves the track',
  remove_track: 'deletes a track', delete: 'deletes', redo: 'redo', move_effect: 'reorders the effects',
  update_effect: 'adjusts an effect', remove_effect: 'removes an effect', list_effects: 'looks at the effects',
  inspect_footage: 'looks at the footage', plan_edit: 'plans the edit', analyze_media: 'analyses a file',
  transcribe: 'transcribes the speech', make_captions: 'creates the subtitles', duck_music: 'ducks the music under the voice',
  normalize_audio: 'normalises the audio', audio_levels: 'measures the levels', check_cuts: 'checks the cuts',
  verify_edit: 'checks the edit', remember: 'remembers it for every project',
  forget: 'forgets a preference', memory: 'reads the memory',
  learn_correction: 'learns from your correction', freeze_frame: 'freezes a frame', speed_ramp: 'ramps the speed',
  sync_audio: 'syncs by sound', remove_retakes: 'looks for repeated takes', tighten_speech: 'tightens the speech',
  web_search: 'searches the web', web_read: 'reads a page', web_download: 'downloads from the web',
  WebSearch: 'searches the web', generate_voice: 'generates the voice', snapshot: 'saves a version', match_color: 'matches the colours',
  Glob: 'searches files', WebFetch: 'reads a web page',
}

/** Etichetta breve di un riferimento, per le pastiglie e per il messaggio. */
export function rifLabel(r, project) {
  if (r.kind === 'time') return fmt(r.t)
  if (r.kind === 'range') return `${fmt(Math.min(r.a, r.b))} → ${fmt(Math.max(r.a, r.b))}`
  if (r.kind === 'point' || r.kind === 'area') {
    if (r.nota) return r.nota
    const c = r.elemento && findClip(project, r.id)
    return c ? c.name || c.id : `spot at ${fmt(tempoRif(r, project))}`
  }
  if (r.kind === 'file') return r.name
  if (r.kind === 'link') return r.name || r.url
  if (r.kind === 'folder') return r.name || r.path
  if (r.kind === 'clip') {
    const c = project?.tracks.flatMap((t) => t.clips).find((x) => x.id === r.id)
    return c ? `clip ${c.name || c.id}` : `clip ${r.id}`
  }
  return '?'
}

const RIF_ICON = { time: 'orologio', range: 'taglia', point: 'indica', area: 'indica', clip: 'video', file: 'graffetta', link: 'link', folder: 'cartella' }

const URL_SOLO = /^https?:\/\/\S+$/i

/**
 * Chat con l'assistente. Gli strumenti che usa sono le stesse operazioni dei
 * pulsanti: quello che fa compare in timeline e si annulla con Ctrl+Z.
 *
 * I riferimenti dicono *dove*: un istante, un tratto, una clip, un'area
 * disegnata sull'inquadratura. Il modello li riceve numerati, con il
 * fotogramma davanti, cosi' "rendi piu' grande il titolo in 2" e' una frase
 * che basta.
 */
export default function Chat({
  available, onAvailable, onProject, setError, project, testina, seek, selected,
  refs, setRefs, indica, setIndica, stili = [], onStili, domanda, onRisposta, nuovoProgetto = 0,
  visibile = true, richiesta = null,
}) {
  const [turns, setTurns] = useState([])   // {role, text, tools:[], refs}
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [settings, setSettings] = useState(false)
  // un solo menu della testata aperto alla volta: 'modello' | 'stili' | null
  const [menu, setMenuState] = useState(null)
  const [memoriaAperta, setMemoriaAperta] = useState(false)
  // stile di montaggio: resta scelto fra una sessione e l'altra, ma un
  // progetto nuovo riparte da "nessuno"
  const [stile, setStileState] = useState(() => {
    try { return localStorage.getItem('vedit.stile') || '' } catch { return '' }
  })
  const setStile = (v) => {
    setStileState(v)
    try { localStorage.setItem('vedit.stile', v) } catch { /* senza storage resta per questa sessione */ }
  }
  useEffect(() => { if (nuovoProgetto) setStileState('') }, [nuovoProgetto])
  const [editStile, setEditStile] = useState(null)   // stile personale in scrittura
  const [impara, setImpara] = useState(false)        // stile da un video di riferimento
  const testaRef = useRef(null)
  /** Apre un menu e chiude l'altro; richiuso, il menu stili riparte dall'elenco. */
  const setMenu = (m) => {
    setMenuState(m)
    if (m !== 'stili') { setEditStile(null); setImpara(false) }
    // l'agente puo' aver creato uno stile nel frattempo (create_style)
    if (m === 'stili') api.stili().then((r) => onStili?.(r.stili)).catch(() => {})
  }
  // si chiude con Esc o con un clic fuori, ma non mentre si scrive uno stile:
  // si perderebbe il testo
  const scrivendo = !!(editStile || impara)
  useEffect(() => {
    if (!menu || scrivendo) return
    const fuori = (e) => { if (!testaRef.current?.contains(e.target)) setMenuState(null) }
    const esc = (e) => { if (e.key === 'Escape') setMenuState(null) }
    window.addEventListener('mousedown', fuori)
    window.addEventListener('keydown', esc)
    return () => { window.removeEventListener('mousedown', fuori); window.removeEventListener('keydown', esc) }
  }, [menu, scrivendo])
  // scheda nascosta: niente menu sospesi al ritorno
  useEffect(() => { if (!visibile) { setMenuState(null); setEditStile(null); setImpara(false) } }, [visibile])
  const [tratto, setTratto] = useState(null)   // inizio di un tratto in costruzione
  const [caricando, setCaricando] = useState(0)  // allegati in arrivo
  const [sopra, setSopra] = useState(false)      // file trascinati sopra la chat
  const fileRef = useRef(null)
  useFineTrascinamento(useCallback(() => setSopra(false), []))
  const [linkAperto, setLinkAperto] = useState(false)
  const [linkTesto, setLinkTesto] = useState('')
  const [sceltaCartella, setSceltaCartella] = useState(false)
  const endRef = useRef(null)
  const abortRef = useRef(null)
  // scritti durante il lavoro: ``coda`` aspetta la fine del turno e parte come
  // turno nuovo; ``inviati`` sono gia' al server e il modello li legge col
  // risultato del prossimo strumento che chiama
  const [coda, setCoda] = useState([])        // {text, refs}
  const [inviati, setInviati] = useState([])  // testi
  const [skill, setSkill] = useState([])
  const [accesso, setAccesso] = useState('editor')
  const [scelta, setScelta] = useState(0)     // voce evidenziata nel menu "/"
  const [menuChiuso, setMenuChiuso] = useState(false)

  // la voce: il testo torna nella casella, o parte da solo se si preme Invio
  const casellaRef = useRef(null)
  const inviaRef = useRef(null)      // ``send`` di adesso: la frase arriva qualche secondo dopo
  const inputRef = useRef('')
  inputRef.current = input
  const mic = useMicrofono((detto, invia) => {
    const tutto = aggiungi(inputRef.current, detto)
    if (invia && inviaRef.current) { inviaRef.current(invia === 'coda', tutto); return }
    setInput(tutto)
    casellaRef.current?.focus()
  }, setError)

  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }) }, [turns, busy, domanda])

  // le skill per il menu "/": si rileggono tornando dalle impostazioni
  useEffect(() => {
    if (settings) return
    api.estensioni().then((r) => {
      setSkill(Array.isArray(r.skill) ? r.skill : [])
      setAccesso(r.accesso || 'editor')
    }).catch(() => {})
  }, [settings])

  // finito un turno, parte il primo messaggio in coda
  // (con le impostazioni aperte la chat non e' montata: aspetta)
  const chatVisibile = !settings && available?.ok
  useEffect(() => {
    if (busy || !coda.length || !chatVisibile) return
    const [primo, ...resto] = coda
    setCoda(resto)
    avvia(primo.text, primo.refs || [])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, coda, chatVisibile])

  // una richiesta che arriva da un altro pannello (la copertina): va in coda
  // come un messaggio scritto qui, e parte appena l'assistente e' libero
  useEffect(() => {
    if (!richiesta?.text && !richiesta?.refs?.length) return
    setCoda((c) => [...c, { text: richiesta.text || '', refs: richiesta.refs || [] }])
  }, [richiesta])

  // ogni progetto ha la sua chat, salvata accanto al file: aprendolo torna
  const percorso = project?.path || ''
  // durante un turno i turni a schermo sono piu' recenti di quelli salvati: se
  // la cronologia arrivasse adesso (l'agente crea o apre un progetto a meta'
  // turno) cancellerebbe la risposta in corso, che riapparirebbe solo a turno
  // finito. Il turno che finisce salva da se', quindi qui si salta
  const busyRef = useRef(false)
  busyRef.current = busy
  useEffect(() => {
    let vivo = true
    api.chatStoria().then((r) => {
      if (vivo && !busyRef.current) setTurns(r.vista || [])
    }).catch(() => {})
    return () => { vivo = false }
  }, [percorso, nuovoProgetto])

  const nascosta = visibile ? undefined : { display: 'none' }
  // stato del modello non ancora arrivato: non e' "manca il modello"
  if (!available) {
    return <div className="chat" style={nascosta}><div className="chatempty hint">Connecting…</div></div>
  }
  if (settings || !available.ok) {
    return (
      <div className="chat" style={nascosta}>
        <div className="section-title">
          Choose the model
          <span className="spacer" />
          {available?.ok && (
            <button className="icon sm" title="Back to the chat" onClick={() => setSettings(false)}>
              <Icon name="chiudi" size={14} />
            </button>
          )}
        </div>
        <ModelSettings available={available} setError={setError}
          onSaved={(st) => { onAvailable(st); if (st.ok) setSettings(false) }} />
      </div>
    )
  }

  // si puo' mandare: c'e' del testo, o lo si sta dicendo
  const pronto = mic.stato === 'ascolta' || (mic.stato === 'fermo' && (!!input.trim() || refs.some((r) => r.nota?.trim())))
  const addRef = (r) => setRefs((xs) => [...xs, r])

  /** Il server legge la pagina o scarica il file: qui arriva il riferimento pronto. */
  const aggiungiLink = async (url) => {
    const u = url.trim()
    if (!u) return
    setCaricando((n) => n + 1)
    try {
      addRef(await api.chatLink(u))
      setLinkTesto('')
      setLinkAperto(false)
    } catch (e) { setError(e.message) } finally { setCaricando((n) => Math.max(0, n - 1)) }
  }

  /** Carica i file e li aggiunge come riferimenti numerati, come gli altri. */
  const allega = async (lista) => {
    const files = [...(lista || [])]
    if (!files.length) return
    setCaricando((n) => n + files.length)
    try {
      const r = await api.allega(files)
      setRefs((xs) => [...xs, ...r.allegati.map((a) => ({ kind: 'file', ...a }))])
    } catch (e) { setError(e.message) } finally { setCaricando((n) => Math.max(0, n - files.length)) }
  }

  /** Un comando dell'editor scritto nella chat ("/clear"...): vero se l'ha fatto. */
  const comando = (nome) => {
    const fai = {
      clear: reset,
      stop: () => api.chatStop().catch(() => {}),
      model: () => setMenu('modello'),
      style: () => setMenu('stili'),
      memory: () => { setMenu(null); setMemoriaAperta(true) },
      settings: () => { setMenu(null); setSettings(true) },
    }[nome.toLowerCase()]
    if (!fai) return false
    setInput('')
    fai()
    return true
  }

  const send = async (inCoda = false, testo = input) => {
    // si stava parlando: prima si finisce la frase, poi parte tutto insieme
    if (mic.stato === 'ascolta') { mic.ferma(inCoda ? 'coda' : true); return }
    const q = testo.trim()
    // le note scritte sui punti bastano: sono gia' la richiesta
    if (!q && !refs.some((r) => r.nota?.trim())) return
    const cmd = /^\/(\S+)$/.exec(q)
    if (cmd && comando(cmd[1])) return
    if (busy) {
      // con dei riferimenti il messaggio vuole un turno suo: quello in corso
      // riceve solo testo
      if (inCoda || refs.length) {
        setCoda((c) => [...c, { text: q, refs }])
        setRefs([])
      } else {
        // se il server non lo prende (turno appena finito, server di una
        // versione vecchia) il messaggio non si perde: va in coda
        let preso = false
        try { preso = (await api.chatPosta(q)).ok } catch { /* in coda */ }
        if (preso) setInviati((x) => [...x, q])
        else setCoda((c) => [...c, { text: q, refs: [] }])
      }
      setInput('')
      return
    }
    setInput('')
    setRefs([])
    setTratto(null)
    setIndica(false)
    avvia(q, refs)
  }

  inviaRef.current = send

  const avvia = async (q, sentRefs) => {
    setBusy(true)
    setTurns((t) => [...t, { role: 'user', text: q, refs: sentRefs },
      { role: 'assistant', text: '', tools: [] }])

    const patch = (fn) => setTurns((t) => {
      const out = [...t]
      out[out.length - 1] = fn(out[out.length - 1])
      return out
    })

    const ctrl = new AbortController()
    abortRef.current = ctrl
    try {
      await sendChat(q, sentRefs, stile || null, (ev) => {
        if (ev.type === 'text') patch((m) => ({ ...m, thinking: false, text: m.text + ev.text }))
        else if (ev.type === 'injected') {
          patch((m) => ({ ...m, tools: [...m.tools, { name: '_utente', state: 'ok', utente: ev.text }] }))
          setInviati((x) => {
            const i = x.indexOf(ev.text)
            return i < 0 ? x : [...x.slice(0, i), ...x.slice(i + 1)]
          })
        }
        else if (ev.type === 'thinking') patch((m) => ({ ...m, thinking: true }))
        else if (ev.type === 'note') patch((m) => ({ ...m, note: ev.message }))
        else if (ev.type === 'tool') {
          patch((m) => ({
            ...m, thinking: false,
            tools: [...m.tools, { name: ev.name, state: 'run', input: ev.input }],
          }))
        } else if (ev.type === 'tool_done' || ev.type === 'tool_error') {
          patch((m) => {
            const tools = [...m.tools]
            for (let i = tools.length - 1; i >= 0; i--) {
              if (tools[i].name === ev.name && tools[i].state === 'run') {
                tools[i] = { ...tools[i], state: ev.type === 'tool_done' ? 'ok' : 'err', message: ev.message }
                break
              }
            }
            return { ...m, tools }
          })
        } else if (ev.type === 'stopped') {
          patch((m) => ({
            ...m, thinking: false,
            tools: m.tools.map((t) => (t.state === 'run' ? { ...t, state: 'err', message: 'Stopped' } : t)),
            note: 'Stopped. The changes already made stay: Ctrl+Z to undo them.',
          }))
        } else if (ev.type === 'error') {
          patch((m) => ({ ...m, error: ev.message }))
        } else if (ev.type === 'end') {
          // il modello non ha fatto in tempo a leggerli: diventano il turno dopo
          if (ev.non_letti?.length) {
            setCoda((c) => [{ text: ev.non_letti.join('\n\n'), refs: [] }, ...c])
          }
          setInviati([])
          onProject(ev)
        }
      }, ctrl.signal)
    } catch (e) {
      if (e.name !== 'AbortError') setError(e.message)
    } finally {
      setBusy(false)
      abortRef.current = null
    }
  }

  const reset = () => {
    abortRef.current?.abort()
    api.chatReset().catch(() => {})
    setTurns([])
    setCoda([])
    setInviati([])
  }

  const voci = menuChiuso ? null : vociComando(input, accesso === 'editor' ? [] : skill)
  const sceltaVera = voci?.length ? Math.min(scelta, voci.length - 1) : 0
  /** Completa la voce del menu: un comando dell'editor parte, una skill aspetta gli argomenti. */
  const completa = (v) => {
    if (v.locale && comando(v.name)) return
    setInput(`/${v.name} `)
  }

  return (
    <div className={`chat ${sopra ? 'sopra' : ''}`} style={nascosta}
      // i file lasciati qui sono allegati per l'assistente, non media del
      // progetto: il trascinamento non deve arrivare all'import della finestra
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        // niente stopPropagation: la finestra deve sapere che il file e' sulla
        // chat, per spegnere l'invito a importarlo nel progetto
        e.preventDefault(); setSopra(true)
      }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setSopra(false) }}
      onDrop={(e) => {
        if (!e.dataTransfer.files?.length) return
        e.preventDefault(); e.stopPropagation(); setSopra(false)
        allega(e.dataTransfer.files)
      }}>
      {sopra && <div className="chatdrop">Drop to attach to the message</div>}
      <div className="chattesta" ref={testaRef}>
      <div className="section-title">
        <button className={`modelpill ${menu === 'modello' ? 'on' : ''}`} aria-expanded={menu === 'modello'}
          title={['Model and effort', available.nome, available.model, available.sforzo].filter(Boolean).join(' - ')}
          onClick={() => setMenu(menu === 'modello' ? null : 'modello')}>
          <span className="dot" />
          <span className="modelname">{[available.nome, available.model, available.sforzo].filter(Boolean).join(' · ')}</span>
        </button>
        <span className="spacer" />
        <button className={`stilepill ${stile ? 'on' : ''} ${menu === 'stili' ? 'aperto' : ''}`}
          aria-expanded={menu === 'stili'} title="Editing style" onClick={() => setMenu(menu === 'stili' ? null : 'stili')}>
          <Icon name="libreria" size={13} />
          {stili.find((s) => s.id === stile)?.nome || 'Style'}
        </button>
        <button className="icon sm" onClick={() => { setMenu(null); setMemoriaAperta(true) }}
          title="Memory: what the assistant remembers for this project and across all your projects">
          <Icon name="memoria" size={14} />
        </button>
        <button className="icon sm" onClick={reset} title="Start the conversation over">
          <Icon name="cestino" size={14} />
        </button>
      </div>

      {menu === 'modello' && (
        <MenuModello available={available} setError={setError}
          onCambiato={onAvailable}
          onImpostazioni={() => { setMenu(null); setSettings(true) }} />
      )}

      {menu === 'stili' && (
        <div className="stilimenu">
          {impara ? (
            <ImparaStile setError={setError} onClose={() => setImpara(false)}
              onImparato={(r) => {
                onStili?.(r.stili)
                setStile(r.stile)
                setImpara(false)
                // si apre lo stile imparato: la guida si legge e si corregge
                setEditStile(r.stili.find((s) => s.id === r.stile) || null)
              }} />
          ) : editStile ? (
            <EditorStile stile={editStile} setError={setError}
              onClose={() => setEditStile(null)}
              onSalvato={(r) => { onStili?.(r.stili); if (r.stile) setStile(r.stile); setEditStile(null) }}
              onEliminato={(r, id) => {
                onStili?.(r.stili)
                if (stile === id) setStile('')
                setEditStile(null)
              }} />
          ) : (<>
            <div className="hint">The style guides the assistant in every choice: pace, transitions, colour, text.</div>
            <button className={`stilevoce ${!stile ? 'on' : ''}`}
              onClick={() => { setStile(''); setMenu(null) }}>
              <b>None</b><span>the assistant decides case by case</span>
            </button>
            {stili.filter((s) => !s.personale).map((s) => (
              <button key={s.id} className={`stilevoce ${stile === s.id ? 'on' : ''}`}
                onClick={() => { setStile(s.id); setMenu(null) }}>
                <b>{s.nome}</b><span>{s.breve}</span>
              </button>
            ))}
            <div className="libgroup stiligruppo">Your styles</div>
            {stili.filter((s) => s.personale).map((s) => (
              <div key={s.id} className="stilemio">
                <button className={`stilevoce ${stile === s.id ? 'on' : ''}`}
                  onClick={() => { setStile(s.id); setMenu(null) }}>
                  <b>{s.nome}</b><span>{s.breve}</span>
                </button>
                <button className="icon sm" title="Edit the style" onClick={() => setEditStile(s)}>
                  <Icon name="ingranaggio" size={14} />
                </button>
              </div>
            ))}
            <button className="ghost stilenuovo"
              onClick={() => setEditStile({ nome: '', breve: '', guida: '', piano: 'vlog' })}>
              <Icon name="piu" size={14} />Create your own style
            </button>
            <button className="ghost stilenuovo" onClick={() => setImpara(true)}>
              <Icon name="libreria" size={14} />Learn a style from a video
            </button>
          </>)}
        </div>
      )}
      </div>

      {memoriaAperta && <EditorMemoria setError={setError} progetto={!!project} onClose={() => setMemoriaAperta(false)} />}

      <div className="chatlog">
        {!turns.length && (
          <div className="chatempty">
            <div>Describe a change to the edit. Examples:</div>
            <div className="esempi">
              {['Cut the first 2 seconds of the first clip',
                'Put a dissolve between the two shots',
                'Add a lower third with my name',
                'Lower the music when someone speaks'].map((e) => (
                <button key={e} className="esempio" onClick={() => setInput(e)}>{e}</button>
              ))}
            </div>
            <div className="hint">
              Point at a moment, a clip, a spot in the picture, a file or a link with the buttons
              below. Every change can be undone with Ctrl+Z.
            </div>
          </div>
        )}
        {turns.map((m, i) => (
          <div key={i} className={`msg ${m.role}`}>
            {m.role === 'user' ? (
              <>
                {m.refs?.length > 0 && (
                  <div className="rifs inmsg">
                    {m.refs.map((r, j) => (
                      <span key={j} className="rif" title={[r.url, r.path].filter(Boolean).join('\n')}>
                        <b>{j + 1}</b><span className="riftesto">{rifLabel(r, project)}</span>
                      </span>
                    ))}
                  </div>
                )}
                {m.text}
              </>
            ) : (
              <>
                {m.tools?.map((t, j) => (t.utente
                  ? <div key={j} className="msginturno" title="Written while the assistant was working">{t.utente}</div>
                  : <Passo key={j} passo={t} project={project} />))}
                {m.thinking && !m.text && (
                  <div className="toolrow"><Icon size={13} name="attesa" className="spin" />Thinking…</div>
                )}
                {m.note && <div className="hint">{m.note}</div>}
                {m.text}
                {m.error && <div className="chaterr">{m.error}</div>}
              </>
            )}
          </div>
        ))}
        {domanda && <DomandaCard key={domanda.id} domanda={domanda} onRisposta={onRisposta} />}
        <div ref={endRef} />
      </div>

      <div className="chatfoot">
        {refs.length > 0 && (
          <div className="rifs">
            {refs.map((r, j) => (
              <span key={j} className="rif">
                <button className="rifgo"
                  // il nome intero (titolo, indirizzo, percorso) sta nel suggerimento:
                  // nell'etichetta si accorcia, se no spinge la x fuori dal pannello
                  title={[rifLabel(r, project), r.url, r.path].filter(Boolean).join('\n')}
                  onClick={() => {
                    // link, file e cartelle non sono punti della timeline
                    if (['link', 'file', 'folder'].includes(r.kind)) return
                    seek(tempoRif(r, project))
                  }}>
                  <b>{j + 1}</b><span className="riftesto">{rifLabel(r, project)}</span>
                </button>
                <button className="rifx" title="Remove"
                  onClick={() => setRefs((xs) => xs.filter((_, k) => k !== j))}>
                  <Icon name="chiudi" size={11} />
                </button>
              </span>
            ))}
          </div>
        )}
        <div className="rifbar">
          <span className="hint">Point at:</span>
          <button className="chip" disabled={!project} title="The moment under the playhead"
            onClick={() => addRef({ kind: 'time', t: testina.current })}>
            <Icon name={RIF_ICON.time} size={13} />Moment</button>
          <button className={`chip ${tratto != null ? 'on' : ''}`} disabled={!project}
            title={tratto == null ? 'Mark the start, move the playhead, then mark the end'
              : 'Move the playhead to the end of the range and press again'}
            onClick={() => {
              if (tratto == null) { setTratto(testina.current); return }
              addRef({ kind: 'range', a: tratto, b: testina.current })
              setTratto(null)
            }}>
            <Icon name={RIF_ICON.range} size={13} />
            {tratto == null ? 'Range' : `End (from ${fmt(tratto)})`}</button>
          <button className="chip" disabled={!selected} title="The clip selected in the timeline"
            onClick={() => addRef({ kind: 'clip', id: selected })}>
            <Icon name={RIF_ICON.clip} size={13} />Clip</button>
          <button className={`chip ${indica ? 'on' : ''}`} disabled={!project?.duration} aria-pressed={indica}
            title="Point at things in the picture: click a spot or draw a box, and write what to fix there (P)"
            onClick={() => setIndica(!indica)}>
            <Icon name={RIF_ICON.point} size={13} />Spot</button>
          <button className="chip" disabled={caricando > 0}
            title="Attach images, PDFs, text, video or audio (also by dropping them here or with Ctrl+V)"
            onClick={() => fileRef.current?.click()}>
            <Icon name={RIF_ICON.file} size={13} />{caricando ? 'Uploading…' : 'File'}</button>
          <input ref={fileRef} type="file" multiple hidden aria-label="files to attach"
            onChange={(e) => { allega(e.target.files); e.target.value = '' }} />
          <button className={`chip ${linkAperto ? 'on' : ''}`} disabled={caricando > 0}
            title="A web page, an image, a video or an audio file from the internet"
            onClick={() => setLinkAperto((v) => !v)}>
            <Icon name={RIF_ICON.link} size={13} />Link</button>
          <button className="chip" title="A folder on this computer: the assistant sees its files"
            onClick={() => setSceltaCartella(true)}>
            <Icon name={RIF_ICON.folder} size={13} />Folder</button>
        </div>
        {linkAperto && (
          <div className="linkbar">
            <input autoFocus value={linkTesto} placeholder="Paste a link and press Enter"
              onChange={(e) => setLinkTesto(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { e.preventDefault(); aggiungiLink(linkTesto) }
                if (e.key === 'Escape') setLinkAperto(false)
              }} />
            <button className="chip" disabled={!linkTesto.trim() || caricando > 0}
              onClick={() => aggiungiLink(linkTesto)}>{caricando ? 'Reading…' : 'Add'}</button>
          </div>
        )}
        {sceltaCartella && (
          <FileBrowser title="Choose a folder to show the assistant" cartella
            memoria="chat-cartelle" onClose={() => setSceltaCartella(false)}
            onPick={([p]) => addRef({ kind: 'folder', path: p, name: p.split(/[\\/]/).filter(Boolean).pop() })} />
        )}
        {(inviati.length > 0 || coda.length > 0) && (
          <div className="codachat">
            {inviati.map((t, j) => (
              <div key={`i${j}`} className="codavoce" title="The assistant reads it at its next step">
                <Icon name="invia" size={12} /><span className="codatesto">{t}</span>
                <small>next step</small>
              </div>
            ))}
            {coda.map((c, j) => (
              <div key={`c${j}`} className="codavoce" title="Sent when the assistant finishes">
                <Icon name="orologio" size={12} />
                <span className="codatesto">{c.refs?.length ? `[${c.refs.length}] ` : ''}{c.text}</span>
                <small>queued</small>
                <button className="rifx" title="Edit: put it back in the box"
                  onClick={() => {
                    setCoda((x) => x.filter((_, k) => k !== j))
                    setInput(c.text)
                    if (c.refs?.length) setRefs((r) => [...r, ...c.refs])
                  }}>
                  <Icon name="testo" size={11} />
                </button>
                <button className="rifx" title="Remove" onClick={() => setCoda((x) => x.filter((_, k) => k !== j))}>
                  <Icon name="chiudi" size={11} />
                </button>
              </div>
            ))}
          </div>
        )}
        {voci && (
          <div className="menucomandi" role="listbox">
            {voci.length === 0 && (
              <div className="hint">
                {accesso === 'editor' && skill.length
                  ? 'No editor command matches. Your skills appear here with "Editor + my skills" access (/settings).'
                  : 'No command or skill matches.'}
              </div>
            )}
            {voci.map((v, j) => (
              <button key={`${v.locale ? 'c' : 's'}:${v.name}`} role="option" aria-selected={j === sceltaVera}
                className={`comando ${j === sceltaVera ? 'on' : ''}`}
                onMouseEnter={() => setScelta(j)}
                // mousedown: il clic non deve togliere il fuoco alla casella
                onMouseDown={(e) => { e.preventDefault(); completa(v) }}>
                <b>/{v.name}</b>
                <span>{v.description}</span>
                {!v.locale && <small>Skill</small>}
              </button>
            ))}
          </div>
        )}
        {mic.stato !== 'fermo' && (
          <div className="ascolto" role="status" ref={mic.livelloRef}>
            {mic.stato === 'ascolta' ? (<>
              <span className="ascoltopunto" />
              <b>{Math.floor(mic.secondi / 60)}:{String(mic.secondi % 60).padStart(2, '0')}</b>
              <span className="spacer">Listening. Enter sends, the mic button lets you check the text first</span>
              <button className="chip" title="Throw the recording away (Esc)" onClick={mic.annulla}>Cancel</button>
            </>) : (
              <span>{mic.scarica ? 'Downloading the speech model, only the first time…' : 'Writing what you said…'}</span>
            )}
          </div>
        )}
        <div className="chatbar">
          <textarea ref={casellaRef}
            rows={2} value={input}
            placeholder={busy ? 'Write to the assistant while it works… (Alt+Enter: queue for after)'
              : refs.length ? 'What should change? (you can write "in 1", "at 2"…)' : 'Ask for a change… (/ for commands and skills)'}
            onChange={(e) => { setInput(e.target.value); setScelta(0); setMenuChiuso(false) }}
            onPaste={(e) => {
              // un'immagine copiata (uno screenshot) si incolla come allegato
              const files = [...(e.clipboardData?.files || [])]
              if (files.length) { e.preventDefault(); allega(files); return }
              // un link incollato da solo diventa un riferimento, letto dal server
              const testo = e.clipboardData?.getData('text')?.trim() || ''
              if (URL_SOLO.test(testo)) { e.preventDefault(); aggiungiLink(testo) }
            }}
            onKeyDown={(e) => {
              if (mic.stato === 'ascolta' && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); mic.annulla(); return }
              if (voci?.length) {
                if (e.key === 'ArrowDown') { e.preventDefault(); setScelta((sceltaVera + 1) % voci.length); return }
                if (e.key === 'ArrowUp') { e.preventDefault(); setScelta((sceltaVera - 1 + voci.length) % voci.length); return }
                if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
                  e.preventDefault(); completa(voci[sceltaVera]); return
                }
              }
              if (voci && e.key === 'Escape') { e.preventDefault(); setMenuChiuso(true); return }
              if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(e.altKey) }
            }}
          />
          <button className={`icon mic ${mic.stato === 'ascolta' ? 'on' : ''}`} disabled={mic.stato === 'scrive'}
            aria-pressed={mic.stato === 'ascolta'}
            title={mic.stato === 'ascolta' ? 'Stop: the text goes in the box' : 'Talk to the assistant (transcribed on this computer)'}
            onClick={() => {
              if (mic.stato === 'ascolta') mic.ferma(false)
              else mic.avvia()
              casellaRef.current?.focus()       // Invio ed Esc devono arrivare qui
            }}><Icon name="voce" /></button>
          {busy ? (<>
            <button className="icon" disabled={!pronto} onClick={() => send(true)}
              title="Queue: send it when the assistant finishes (Alt+Enter)"><Icon name="orologio" /></button>
            <button className="icon" disabled={!pronto} onClick={() => send()}
              title="Send now: the assistant reads it at its next step (Enter)"><Icon name="invia" /></button>
            <button className="primary icon ferma" title="Stop the assistant"
              onClick={() => api.chatStop().catch(() => {})}><Icon name="ferma" /></button>
          </>) : (
            <button className="primary icon" disabled={caricando > 0 || !pronto} onClick={() => send()}
              title="Send (Enter)"><Icon name="invia" /></button>
          )}
        </div>
      </div>
    </div>
  )
}

/**
 * Le domande dell'assistente, come in Claude Code: opzioni da cliccare, una
 * casella per scrivere altro, e "non rispondere" per chiuderle. Finche' non si
 * risponde l'assistente aspetta: niente export o scelte prese al posto tuo.
 */
function DomandaCard({ domanda, onRisposta }) {
  const [scelte, setScelte] = useState({})   // indice -> etichette scelte
  const [altro, setAltro] = useState({})     // indice -> testo libero
  const lista = domanda.domande || []
  const pronta = lista.every((_, i) => (scelte[i]?.length > 0) || (altro[i] || '').trim())

  const tocca = (i, etichetta, multipla) => setScelte((s) => {
    const ora = s[i] || []
    if (!multipla) return { ...s, [i]: ora[0] === etichetta ? [] : [etichetta] }
    return { ...s, [i]: ora.includes(etichetta) ? ora.filter((x) => x !== etichetta) : [...ora, etichetta] }
  })

  const invia = () => {
    const risposte = {}
    lista.forEach((d, i) => {
      const scritto = (altro[i] || '').trim()
      const sc = scelte[i] || []
      risposte[d.domanda] = d.multipla ? [...sc, ...(scritto ? [scritto] : [])] : (scritto || sc[0])
    })
    onRisposta(risposte)
  }

  return (
    <div className="domande">
      <div className="domtesta"><Icon name="assistente" size={14} />The assistant asks you</div>
      {lista.map((d, i) => (
        <div key={i} className="domanda">
          {d.titolo && <span className="domtitolo">{d.titolo}</span>}
          <div className="domtesto">{d.domanda}</div>
          <div className="opzioni">
            {d.opzioni.map((o) => {
              const on = (scelte[i] || []).includes(o.etichetta)
              return (
                <button key={o.etichetta} className={`opzione ${on ? 'on' : ''}`}
                  onClick={() => tocca(i, o.etichetta, d.multipla)}>
                  <span className={`spunta ${d.multipla ? 'quadra' : ''}`}>{on && <Icon name="spunta" size={11} />}</span>
                  <span className="otesto"><b>{o.etichetta}</b>{o.descrizione && <small>{o.descrizione}</small>}</span>
                </button>
              )
            })}
          </div>
          <input className="altro" placeholder="Other: write your answer" value={altro[i] || ''}
            onChange={(e) => setAltro((a) => ({ ...a, [i]: e.target.value }))}
            onKeyDown={(e) => { if (e.key === 'Enter' && pronta) invia() }} />
          {d.multipla && <div className="hint">You can pick more than one</div>}
        </div>
      ))}
      <div className="domazioni">
        <button className="primary" disabled={!pronta} onClick={invia}>
          <Icon name="invia" />Answer</button>
        <button className="ghost" onClick={() => onRisposta({ __annulla__: true })}>Don't answer</button>
      </div>
    </div>
  )
}

/**
 * Un passo dell'assistente: cosa fa, su cosa, e con un clic i parametri esatti.
 */
function Passo({ passo, project }) {
  const [aperto, setAperto] = useState(false)
  const det = dettaglioStrumento(passo.name, passo.input, project)
  const haInput = passo.input && Object.keys(passo.input).length > 0
  return (
    <div className={`toolrow ${passo.state} ${aperto ? 'aperto' : ''}`}>
      <button className="toolhead" disabled={!haInput} title={haInput ? 'Show the parameters' : ''}
        onClick={() => setAperto((v) => !v)}>
        <Icon size={13} className={passo.state === 'run' ? 'spin' : ''}
          name={passo.state === 'run' ? 'attesa' : passo.state === 'ok' ? 'spunta' : 'chiudi'} />
        <span className="toolname">{TOOL_LABEL[passo.name] || passo.name.replace(/_/g, ' ')}</span>
        {det && <span className="tooldet">{det}</span>}
      </button>
      {passo.message && <div className="toolmsg">{passo.message}</div>}
      {aperto && (
        <pre className="toolargs">{JSON.stringify(passo.input, null, 2)}</pre>
      )}
    </div>
  )
}

/**
 * Scelta del modello: Claude Code sul computer, Claude con chiave, o qualunque
 * servizio compatibile OpenAI. La chiave resta su questo computer.
 */
function ModelSettings({ available, setError, onSaved }) {
  const list = available?.providers || []
  const [pid, setPid] = useState(available?.provider || list[0]?.id || '')
  const p = list.find((x) => x.id === pid)
  const [chiave, setChiave] = useState('')
  const [modello, setModello] = useState(p?.modello || '')
  const [indirizzo, setIndirizzo] = useState(p?.indirizzo || '')
  const [saving, setSaving] = useState(false)
  const formRef = useRef(null)

  useEffect(() => {
    setChiave('')
    setModello(p?.modello || '')
    setIndirizzo(p?.indirizzo || '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pid])

  const save = async () => {
    setSaving(true)
    try {
      const st = await api.setLlm({
        provider: pid, modello,
        chiave: chiave || null,
        indirizzo: p?.indirizzo_modificabile ? indirizzo : null,
      })
      onSaved(st)
      const ora = st.providers?.find((x) => x.id === pid)
      if (ora && !ora.pronto) setError(ora.motivo)
    } catch (e) { setError(e.message) } finally { setSaving(false) }
  }

  return (
    <div className="modelset">
      {!p && available?.motivo && !available?.ok && (
        <div className="avviso">{available.motivo}</div>
      )}
      <div className="provgrid chatproviders">
        {list.map((x) => (
          <button key={x.id} aria-pressed={x.id === pid} disabled={saving} className={`prov ${x.id === pid ? 'on' : ''}`} onClick={() => {
            setPid(x.id)
            requestAnimationFrame(() => formRef.current?.scrollIntoView?.({ block: 'nearest' }))
          }}>
            <span className={`dot ${x.pronto ? 'ok' : ''}`} />
            <span className="pnome">{x.nome}</span>
          </button>
        ))}
      </div>
      {p && (
        <div className="provform" ref={formRef}>
          {p.nota && <div className="hint">{p.nota}</div>}
          {p.vuole_chiave && (
            <label className="campo">
              <span>API key</span>
              <input type="password" autoComplete="off" value={chiave}
                placeholder={p.chiave ? `Saved (${p.chiave})${p.chiave_da_ambiente ? ' from the environment' : ''}` : 'Paste the key here'}
                onChange={(e) => setChiave(e.target.value)} />
            </label>
          )}
          {p.tipo === 'codex' ? (
            <label className="campo">
              <span>Model</span>
              <select value={modello} onChange={(e) => setModello(e.target.value)}>
                <option value="">Codex default</option>
                {[...new Set([...p.modelli, modello])].filter(Boolean).map((m) =>
                  <option key={m} value={m}>{m}</option>)}
              </select>
            </label>
          ) : (
            <label className="campo">
              <span>Model</span>
              <input list={`modelli-${p.id}`} value={modello}
                placeholder={p.tipo === 'claude_code' ? 'Default model' : 'Model name'}
                onChange={(e) => setModello(e.target.value)} />
              <datalist id={`modelli-${p.id}`}>
                {p.modelli.filter(Boolean).map((m) => <option key={m} value={m} />)}
              </datalist>
            </label>
          )}
          {p.tipo === 'codex' && p.modelli.length <= 1 && (
            <label className="campo">
              <span>Custom model ID</span>
              <input value={modello} placeholder="Optional" onChange={(e) => setModello(e.target.value)} />
            </label>
          )}
          {p.indirizzo_modificabile && (
            <label className="campo">
              <span>Address</span>
              <input value={indirizzo} placeholder="https://…/v1"
                onChange={(e) => setIndirizzo(e.target.value)} />
            </label>
          )}
          {['claude_code', 'codex'].includes(p.tipo) && (
            <div className="hint">
              {p.nome} works on this project through the editor's MCP server
              {available?.mcp ? <> (<code>{available.mcp}</code>)</> : ''}: you see every change
              appear in the timeline as it makes it.
            </div>
          )}
          {!p.pronto && p.motivo && <div className="hint warn">{p.motivo}</div>}
          <div className="azioni">
            <button className="primary" disabled={saving} onClick={save}>
              <Icon name="spunta" />{saving ? 'Saving…' : 'Use this'}
            </button>
            {p.chiave && !p.chiave_da_ambiente && (
              <button className="ghost" onClick={() => { setChiave(''); api.setLlm({ provider: pid, chiave: '', attiva: false }).then(onSaved) }}>
                Forget the key
              </button>
            )}
          </div>
          <div className="hint">Keys stay on this computer (~/.vedit/llm.json), never in the project.</div>
        </div>
      )}
      <Accesso codex={p?.tipo === 'codex'} claudeCode={p?.tipo === 'claude_code'} setError={setError} />
    </div>
  )
}

const NOMI_SFORZO = { low: 'low', medium: 'medium', high: 'high', xhigh: 'extra high', max: 'max' }

/**
 * Cambio rapido di modello e sforzo del motore attivo, dalla pastiglia in
 * cima alla chat. La conversazione resta: cambia solo chi risponde e quanto
 * ragiona prima di farlo.
 */
function MenuModello({ available, setError, onCambiato, onImpostazioni }) {
  const [libero, setLibero] = useState('')
  const imposta = (body) => api.llmRapido(body).then(onCambiato).catch((e) => setError(e.message))
  const modelli = available.modelli || []
  return (
    <div className="stilimenu menumodello">
      <div className="hint">Model</div>
      <div className="scelte">
        {modelli.map((m) => (
          <button key={m || 'default'} className={`scelta ${(available.model || '') === m ? 'on' : ''}`}
            onClick={() => imposta({ modello: m })}>
            {m || 'Default'}
          </button>
        ))}
        <input className="sceltalibera" placeholder="Other model id" value={libero}
          onChange={(e) => setLibero(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && libero.trim()) { imposta({ modello: libero.trim() }); setLibero('') } }} />
      </div>
      {available.sforzi?.length > 0 && (<>
        <div className="hint">Effort: how much it thinks before acting. A whole video wants high or more.</div>
        <div className="scelte">
          <button className={`scelta ${!available.sforzo ? 'on' : ''}`} onClick={() => imposta({ sforzo: '' })}>
            Default
          </button>
          {available.sforzi.map((x) => (
            <button key={x} className={`scelta ${available.sforzo === x ? 'on' : ''}`}
              onClick={() => imposta({ sforzo: x })}>
              {NOMI_SFORZO[x] || x}
            </button>
          ))}
        </div>
      </>)}
      <button className="ghost stilenuovo" onClick={onImpostazioni}>
        <Icon name="ingranaggio" size={14} />All model settings
      </button>
    </div>
  )
}

const LIVELLI = [
  { id: 'editor', nome: 'Only the editor',
    desc: 'vedit tools, plus reading files, web pages and web search.' },
  { id: 'estensioni', nome: 'Editor + my skills and MCP servers',
    desc: 'Your skills, MCP servers, plugins and Chrome. With Claude Code, safe actions run on their own and risky ones are refused.' },
  { id: 'completo', nome: 'Full access to this computer',
    desc: 'Claude Code with no permission prompts: commands, files, computer and browser control. Only if you trust what you ask it.' },
]

/**
 * A cosa arriva l'assistente oltre all'editor (llm.ACCESSI). Con Claude Code
 * decide le opzioni con cui parte; con i modelli via API vedit collega i server
 * MCP locali e passa le skill (estensioni.py).
 */
function Accesso({ codex, claudeCode, setError }) {
  const [st, setSt] = useState(null)
  const [collegando, setCollegando] = useState(false)
  useEffect(() => { api.estensioni().then(setSt).catch((e) => setError(e.message)) }, [])  // eslint-disable-line react-hooks/exhaustive-deps
  if (!st) return null
  if (codex) return (
    <div className="accesso">
      <div className="hint">Codex uses editor tools only. Shell commands and external MCP servers are disabled.</div>
      <SkillMontaggio st={st} setSt={setSt} setError={setError} />
    </div>
  )
  const imposta = (body) => api.setEstensioni(body).then(setSt).catch((e) => setError(e.message))
  // risposta incompleta (server vecchio): il pannello resta vuoto, l'editor non cade
  const server = Array.isArray(st.server) ? st.server : []
  const skill = Array.isArray(st.skill) ? st.skill : []
  const spenti = server.filter((x) => !x.on).map((x) => x.name)
  const commuta = (nome) => imposta({
    server_spenti: spenti.includes(nome) ? spenti.filter((n) => n !== nome) : [...spenti, nome],
  })
  const collega = async () => {
    setCollegando(true)
    try { setSt(await api.collegaEstensioni()) } catch (e) { setError(e.message) } finally { setCollegando(false) }
  }
  return (
    <div className="provform accesso">
      <div className="section-title">What the assistant can use</div>
      <div className="opzioni">
        {LIVELLI.map((l) => (
          <button key={l.id} className={`opzione ${st.accesso === l.id ? 'on' : ''}`}
            onClick={() => imposta({ accesso: l.id })}>
            <span className="spunta" />
            <span className="otesto"><b>{l.nome}</b><small>{l.desc}</small></span>
          </button>
        ))}
      </div>
      <SkillMontaggio st={st} setSt={setSt} setError={setError} />
      {st.accesso === 'completo' && (
        <div className="hint warn">
          The assistant can run commands and change files anywhere on this computer without asking.
          {!claudeCode && ' This level needs Claude Code as the model: API models get skills and MCP servers only.'}
        </div>
      )}
      {st.accesso !== 'editor' && (<>
        <div className="hint">
          {skill.length} skills
          {skill.length ? `: ${skill.slice(0, 12).map((x) => x.name).join(', ')}${skill.length > 12 ? '…' : ''}` : ''}
        </div>
        {!!server.length && (
          <div className="serverlist">
            {server.map((x) => (
              <label key={x.name} className="serverriga" title={x.errore || ''}>
                <input type="checkbox" checked={x.on} onChange={() => commuta(x.name)} />
                <span className={`dot ${x.ok ? 'ok' : ''}`} />
                <span className="snome">{x.name}</span>
                <small>{x.ok ? `${x.strumenti} tools` : x.errore ? 'not connected' : x.origin}</small>
              </label>
            ))}
          </div>
        )}
        {claudeCode ? (
          <div className="hint">
            Claude Code loads these itself, together with your claude.ai connectors and Chrome.
          </div>
        ) : (
          <div className="azioni">
            <button disabled={collegando} onClick={collega}>{collegando ? 'Connecting…' : 'Connect MCP servers now'}</button>
            <span className="hint">claude.ai connectors (Gmail, Drive…) only work with Claude Code.</span>
          </div>
        )}
      </>)}
    </div>
  )
}

/**
 * Skill di montaggio aggiunte a vedit (~/.vedit/skills, estensioni.py): un
 * modo di montare che l'assistente segue quando la richiesta corrisponde.
 * Valgono a ogni livello d'accesso, nella chat e per gli agenti MCP.
 */
function SkillMontaggio({ st, setSt, setError }) {
  const [sorgente, setSorgente] = useState('')
  const [nuova, setNuova] = useState(null)
  const [occupato, setOccupato] = useState(false)
  const [esito, setEsito] = useState('')
  const fileRef = useRef(null)
  const mie = (Array.isArray(st.skill) ? st.skill : []).filter((x) => x.origin === 'vedit' || x.origin === 'project')
  const esegui = async (fn) => {
    setOccupato(true); setEsito('')
    try {
      const r = await fn()
      setSt(r)
      const inst = r.esito?.installate
      if (inst) setEsito(`added: ${inst.map((x) => x.name).join(', ')}`)
      return true
    } catch (e) { setError(e.message); return false } finally { setOccupato(false) }
  }
  const aggiungi = () => sorgente.trim() && esegui(() => api.installaSkill(sorgente.trim())).then((ok) => ok && setSorgente(''))
  const carica = (e) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (f) esegui(() => api.caricaSkill(f))
  }
  const salva = () => esegui(() => api.creaSkill(nuova)).then((ok) => ok && setNuova(null))
  return (
    <>
      <div className="section-title">Editing skills</div>
      <div className="hint">
        Your own ways of editing — a format, a channel's look, a workflow. The assistant follows one
        when a request matches it, at every access level and for MCP agents too.
      </div>
      {!!mie.length && (
        <div className="serverlist">
          {mie.map((x) => (
            <div key={x.name} className="serverriga" title={x.description}>
              <span className="snome">{x.name}</span>
              <small className="sdesc">{x.description}</small>
              {x.origin === 'vedit' && (
                <button className="ghost icon" title="Remove" disabled={occupato}
                  onClick={() => esegui(() => api.eliminaSkill(x.name))}>
                  <Icon name="cestino" size={13} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      <div className="azioni">
        <input className="skillsorgente" value={sorgente} disabled={occupato}
          placeholder="GitHub link, .zip, .md or folder path"
          onChange={(e) => setSorgente(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') aggiungi() }} />
        <button disabled={occupato || !sorgente.trim()} onClick={aggiungi}>{occupato ? 'Adding…' : 'Add'}</button>
      </div>
      <div className="azioni">
        <button className="ghost" disabled={occupato} onClick={() => fileRef.current?.click()}>Upload .md / .zip</button>
        <input ref={fileRef} type="file" accept=".md,.zip,.markdown,.txt" hidden onChange={carica}
          aria-label="skill file (.md or .zip)" />
        <button className="ghost" disabled={occupato}
          onClick={() => setNuova(nuova ? null : { name: '', description: '', instructions: '' })}>
          <Icon name="piu" size={13} />Write one
        </button>
        {esito && <span className="hint">{esito}</span>}
      </div>
      {nuova && (
        <div className="provform">
          <label className="campo">
            <span>Name</span>
            <input value={nuova.name} placeholder="travel-reel"
              onChange={(e) => setNuova({ ...nuova, name: e.target.value })} />
          </label>
          <label className="campo">
            <span>When to use it</span>
            <input value={nuova.description} placeholder="Vertical travel reels for my channel"
              onChange={(e) => setNuova({ ...nuova, description: e.target.value })} />
          </label>
          <label className="campo">
            <span>How to edit</span>
            <textarea className="memoria-testo" value={nuova.instructions} spellCheck={false}
              placeholder={'- 9:16, 20-30 seconds\n- open on the best shot, cut on the beat\n- warm look, captions at the bottom'}
              onChange={(e) => setNuova({ ...nuova, instructions: e.target.value })} />
          </label>
          <div className="azioni">
            <button className="primary" disabled={occupato || !nuova.name.trim() || !nuova.description.trim() || !nuova.instructions.trim()}
              onClick={salva}><Icon name="spunta" />Save skill</button>
            <button className="ghost" onClick={() => setNuova(null)}>Cancel</button>
          </div>
        </div>
      )}
      {st.skill_dir && <div className="hint">Kept in <code>{st.skill_dir}</code>.</div>}
    </>
  )
}

/**
 * Memoria comune a tutti i progetti (memoria.py): la scrivono l'assistente e
 * l'agente MCP, qui si legge e si corregge a mano. E' un file Markdown.
 */
function EditorMemoria({ setError, onClose, progetto }) {
  // il quaderno di questo video, la memoria di tutti i progetti, le regole nate dalle
  // correzioni (lezioni.py) e lo stile misurato (gusto.py), che si legge e basta
  const [scope, setScope] = useState(progetto ? 'project' : 'all')
  const [stile, setStile] = useState(null)
  const [testo, setTesto] = useState(null)
  const [letto, setLetto] = useState(null)
  const [file, setFile] = useState('')
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    setTesto(null)
    if (scope === 'style') {
      setLetto(null)
      api.gusto().then((r) => { setStile(r); setFile(r.file) }).catch((e) => { setError(e.message); onClose() })
      return
    }
    api.memoria(scope).then((r) => { setTesto(r.testo); setLetto(r.testo); setFile(r.file) })
      .catch((e) => { setError(e.message); onClose() })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope])
  const salva = async () => {
    setSaving(true)
    try { await api.salvaMemoria(testo, scope); onClose() }
    catch (e) { setError(e.message) } finally { setSaving(false) }
  }
  // con modifiche non salvate l'altra scheda aspetta: save o cancel prima
  const fermo = testo !== letto
  return (
    <Modal title="Memory" onClose={onClose}
      actions={<>
        <button onClick={onClose}>Cancel</button>
        <button className="primary" disabled={testo === null || saving || testo === letto} onClick={salva}>
          {saving ? 'Saving…' : 'Save'}</button>
      </>}>
      <div className="tabs memoria-tabs">
        <button className={scope === 'project' ? 'on' : ''} disabled={!progetto || (fermo && scope !== 'project')}
          title={!progetto ? 'Open a project first' : fermo ? 'Save or cancel the changes first' : 'Only this video'}
          onClick={() => setScope('project')}>This project</button>
        <button className={scope === 'all' ? 'on' : ''} disabled={fermo && scope !== 'all'}
          title={fermo ? 'Save or cancel the changes first' : 'Every project'}
          onClick={() => setScope('all')}>All projects</button>
        <button className={scope === 'corrections' ? 'on' : ''} disabled={fermo && scope !== 'corrections'}
          title={fermo ? 'Save or cancel the changes first' : 'What you corrected, so it does not happen again'}
          onClick={() => setScope('corrections')}>Corrections</button>
        <button className={scope === 'style' ? 'on' : ''} disabled={fermo}
          title={fermo ? 'Save or cancel the changes first' : 'Learned from the videos you export'}
          onClick={() => setScope('style')}>Your style</button>
      </div>
      <div className="hint" style={{ marginBottom: 8 }}>
        {scope === 'project'
          ? <>The assistant's notebook for this video only: what you asked, choices made, what is
            left to do. It writes here while it works and reads it back when you reopen the
            project. It travels with the project</>
          : scope === 'corrections'
          ? <>Mistakes the assistant made and the rule that came out of each one. It writes here when you
            correct it, in words or by redoing something by hand, and reads it before every edit.
            [x3] means it took three corrections. Edit or delete lines freely</>
          : scope === 'style'
          ? <>Measured, not asked: cut length, titles, transitions and music of the videos you
            export, plus what you keep changing by hand. More exports, better guesses</>
          : <>Preferences and choices the assistant keeps for every project: usual format, style,
            voice, channel, things to avoid. It adds them when you state one; edit or delete
            lines freely. Stays on this computer</>}
        {file ? <> (<code>{file}</code>)</> : ''}.
      </div>
      {scope === 'style' ? (
        <div className="stilemisurato">
          {!stile && <p className="hint">Loading…</p>}
          {stile && !stile.righe.length && !stile.ritocchi.length
            && <p className="hint">Nothing learned yet: export a video and it starts from there.</p>}
          {stile?.righe.length > 0 && (<>
            <b>{stile.video === 1 ? '1 exported video' : `${stile.video} exported videos`}{stile.dove ? ` of ${stile.dove}` : ''}</b>
            <ul>{stile.righe.map((r) => <li key={r}>{r}</li>)}</ul>
          </>)}
          {stile?.ritocchi.length > 0 && (<>
            <b>What you keep changing</b>
            <ul>{stile.ritocchi.map((r) => <li key={r}>{r}</li>)}</ul>
          </>)}
          {stile && (stile.righe.length > 0 || stile.ritocchi.length > 0) && (
            <button className="chip" title="Start learning again from the next export"
              onClick={() => api.azzeraGusto().then(setStile).catch((e) => setError(e.message))}>Forget my style</button>
          )}
        </div>
      ) : <textarea className="memoria-testo" value={testo ?? 'loading…'} disabled={testo === null}
        spellCheck={false} onChange={(e) => setTesto(e.target.value)}
        placeholder={scope === 'project'
          ? '## requests\n- end on the logo, 30 seconds\n\n## todo\n- final music'
          : scope === 'corrections'
          ? '## titles\n- on vertical videos titles stay under 64 px'
          : '## preferences\n- my videos are 9:16 for Reels'} />}
    </Modal>
  )
}

// stili.MAX_GUIDA: quanto puo' essere lunga la guida di uno stile
const MAX_GUIDA = 20000

const PIANI = [
  ['vlog', 'medium — vlog, personal story'],
  ['shortform', 'fast — social, short cuts'],
  ['documentary', 'calm — driven by speech'],
  ['cinematic', 'slow — held shots'],
]

/**
 * Uno stile scritto dall'utente: e' un'istruzione all'assistente, con parole
 * sue, che arriva al modello a ogni messaggio come gli stili gia' pronti.
 * Resta su questo computer (~/.vedit/stili.json), non nel progetto.
 */
/**
 * Uno stile imparato da un video gia' montato (apprendi.py): un file, un link
 * (YouTube, TikTok, Instagram...) o un video caricato. Le misure diventano
 * guida e ricetta; poi lo stile si apre nell'editor per correggerlo.
 */
function ImparaStile({ setError, onClose, onImparato }) {
  const [fonte, setFonte] = useState('')
  const [nome, setNome] = useState('')
  const [lavoro, setLavoro] = useState('')
  const fileRef = useRef(null)
  const esegui = async (fn, cosa) => {
    setLavoro(cosa)
    try { onImparato(await fn()) } catch (e) { setError(e.message) } finally { setLavoro('') }
  }
  const daFonte = () => fonte.trim() && esegui(() => api.imparaStile(fonte.trim(), nome.trim() || null),
    fonte.trim().startsWith('http') ? 'downloading and analysing…' : 'analysing…')
  const carica = (e) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (f) esegui(() => api.imparaStileFile(f, nome.trim()), 'uploading and analysing…')
  }
  return (
    <div className="editorstile">
      <b>Learn a style from a video</b>
      <div className="hint">
        Give an edited video you like: vedit measures its pace, cuts on the beat, transitions,
        zooms and punch-ins, colour and format, and turns them into a style the assistant follows.
      </div>
      <label>Video link or file path
        <input value={fonte} disabled={!!lavoro} autoFocus
          placeholder="https://youtube.com/shorts/… or C:\videos\reference.mp4"
          onChange={(e) => setFonte(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') daFonte() }} />
      </label>
      <label>Style name (optional)
        <input value={nome} disabled={!!lavoro} placeholder="e.g. Like my favourite channel"
          onChange={(e) => setNome(e.target.value)} />
      </label>
      {lavoro && <div className="hint">{lavoro} it can take a minute.</div>}
      <div className="editorstile-azioni">
        <button className="ghost" disabled={!!lavoro} onClick={() => fileRef.current?.click()}>Upload a video</button>
        <input ref={fileRef} type="file" accept="video/*" hidden onChange={carica}
          aria-label="reference video" />
        <span className="spacer" />
        <button className="ghost" disabled={!!lavoro} onClick={onClose}>Cancel</button>
        <button className="primary" disabled={!!lavoro || !fonte.trim()} onClick={daFonte}>Learn</button>
      </div>
    </div>
  )
}

function EditorStile({ stile, setError, onClose, onSalvato, onEliminato }) {
  const [f, setF] = useState(stile)
  const [salvo, setSalvo] = useState(false)
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  const salva = async () => {
    setSalvo(true)
    try {
      onSalvato(await api.salvaStile({ id: f.id || null, nome: f.nome, breve: f.breve, guida: f.guida, piano: f.piano }))
    } catch (e) { setError(e.message) } finally { setSalvo(false) }
  }
  return (
    <div className="editorstile">
      <b>{f.id ? 'Edit style' : 'New style'}</b>
      <label>Name<input value={f.nome} onChange={set('nome')} placeholder="e.g. My channel" autoFocus /></label>
      <label>In short<input value={f.breve} onChange={set('breve')} placeholder="One line describing it (optional)" /></label>
      <label>How the assistant should edit
        <textarea rows={14} value={f.guida} onChange={set('guida')} maxLength={MAX_GUIDA}
          placeholder={'Write it as you would tell an editor. E.g.:\n'
            + 'Always open with the strongest line. Cuts of 1-2 s, never dissolves. '
            + 'Big yellow subtitles at the bottom. Warm, saturated colour. '
            + 'Music rising at the end, close on the logo.'} />
        <span className={`hint ${f.guida.length > MAX_GUIDA * 0.9 ? 'warn' : ''}`}>
          {f.guida.length.toLocaleString()} / {MAX_GUIDA.toLocaleString()} characters</span>
      </label>
      <label>Base pace
        <select value={f.piano} onChange={set('piano')}>
          {PIANI.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </label>
      <div className="hint">The instructions reach the assistant with every message, like a system prompt. The base pace sets how long the cuts are when it plans an edit from the footage.</div>
      <div className="editorstile-azioni">
        {f.id && (
          <button className="ghost danger" onClick={() => api.eliminaStile(f.id)
            .then((r) => onEliminato(r, f.id)).catch((e) => setError(e.message))}>
            <Icon name="cestino" size={13} />Delete</button>
        )}
        <span className="spacer" />
        <button className="ghost" onClick={onClose}>Cancel</button>
        <button className="primary" disabled={salvo || !f.nome.trim() || !f.guida.trim()} onClick={salva}>
          Save and use</button>
      </div>
    </div>
  )
}
