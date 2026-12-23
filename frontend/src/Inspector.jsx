import React, { useEffect, useRef, useState } from 'react'
import Icon from './Icons.jsx'
import { Anim, Check, EffectParams, Num, Row, Select, Sezione, Text, etichetta } from './Params.jsx'
import { corrisponde, perCategoria } from './effetti.js'
import { EditorParticelle, PARTICELLE, parametriParticelle } from './Particelle.jsx'
import { FORMATI_VIDEO, formatoDi, natura } from './util.js'

// come la clip si fonde con le tracce sotto (model.BLEND_MODES)
const BLEND = ['normal', 'screen', 'add', 'multiply', 'overlay', 'softlight', 'hardlight',
  'darken', 'lighten', 'difference', 'exclusion', 'dodge', 'burn']

// il tipo di clip, a parole
const TIPI = { media: 'Media', text: 'Title', color: 'Solid', html: 'Graphic', adjust: 'Adjustment layer' }

/** Pannello proprieta': clip selezionata, oppure progetto e master. */
export default function Inspector({
  project, effects, transitions, clip, playhead, run, setError, setBusy, onProva, onRif, onRitocco, sezioni = null,
}) {
  const mostra = (s) => !sezioni || sezioni.includes(s)
  const call = (op, args) => run(op, args).catch((e) => setError(e.message))
  return (
    <div className="inspector">
      {clip
        ? <ClipPanel clip={clip} effects={effects} transitions={transitions}
            project={project} playhead={playhead} call={call} onProva={onProva} onRif={onRif}
            onRitocco={onRitocco} mostra={mostra} />
        : <ProjectPanel project={project} effects={effects} call={call} setBusy={setBusy}
            setError={setError} onProva={onProva} mostra={mostra} />}
    </div>
  )
}

function ClipPanel({ clip, effects, transitions, project, playhead, call, onProva, onRif, onRitocco, mostra }) {
  const clipTime = Math.max(0, playhead - clip.start)
  const set = (patch) => call('set_clip', { clip_id: clip.id, ...patch })
  const tr = clip.transform || {}
  const au = clip.audio || {}
  // si mostra solo quello che la clip produce davvero nel render
  const ha = natura(clip, project)
  const fx = { video: ha.video && mostra('fx-video'), audio: ha.audio && mostra('fx-audio') }

  const azzera = (fn) => (
    <button className="icon sm azzera" title="Reset every value" onClick={fn}><Icon name="annulla" size={12} /></button>
  )

  return (
    <>
      <div className="clip-testa">
        <i className={`tinta ${ha.video ? clip.type : 'audio'}`} />
        <b title={clip.name || clip.type}>{clip.name || clip.type}</b>
        <span className="hint">{TIPI[clip.type] || clip.type}</span>
        <span className="spacer" />
        {onRif && (
          <button className="icon sm" title="Ask the assistant about this clip" onClick={() => onRif(clip.id)}>
            <Icon name="assistente" size={14} /></button>
        )}
      </div>

      {clip.type === 'text' && mostra('text') && <TextPanel clip={clip} call={call} onRitocco={onRitocco} />}

      {ha.video && mostra('transform') && (
        <Sezione titolo="Transform" azioni={azzera(() => call('set_transform',
          { clip_id: clip.id, x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }))}>
          {['x', 'y', 'scale', 'rotation'].map((k) => (
            <Anim key={k} label={{ x: 'Position X', y: 'Position Y' }[k] || k} value={tr[k] ?? (k === 'scale' ? 1 : 0)}
              title={{ x: 'Pixels from the centre', y: 'Pixels from the centre: negative goes up' }[k]}
              clipTime={clipTime} animatable def={k === 'scale' ? 1 : 0} step={k === 'scale' ? 0.05 : 1}
              onChange={(v) => call('set_transform', { clip_id: clip.id, [k]: v })} />
          ))}
          {clip.type === 'media' && (
            <Row label="Fit" title="Contain: all visible. Cover: fills the frame by cropping. None: original size">
              <Select value={clip.fit || 'contain'} onChange={(v) => set({ fit: v })}
                options={['contain', 'cover', 'stretch', 'none']} /></Row>
          )}
        </Sezione>
      )}

      {(ha.video || clip.type !== 'media') && mostra('compositing') && (
        <Sezione titolo="Compositing">
          {ha.video && (
            <Anim label="Opacity" value={tr.opacity ?? 1} clipTime={clipTime} animatable def={1} min={0} max={1} step={0.05}
              onChange={(v) => call('set_transform', { clip_id: clip.id, opacity: v })} />
          )}
          <Row label="Blend mode"><Select value={clip.blend || 'normal'} onChange={(v) => set({ blend: v })}
            options={BLEND} /></Row>
          {clip.type === 'color' && (
            <Row label="Colour"><Text value={clip.color} onChange={(v) => set({ color: v })} /></Row>
          )}
          {ha.video && <Livello clip={clip} project={project} call={call} />}
        </Sezione>
      )}

      {clip.type === 'html' && parametriParticelle(clip.html) && <ParticellePanel clip={clip} call={call} />}

      {ha.audio && mostra('audio') && (
        <Sezione titolo="Audio" azioni={azzera(() => call('set_audio',
          { clip_id: clip.id, gain_db: 0, mute: false, pan: 0, fade_in: 0, fade_out: 0 }))}>
          <Anim label="Volume (dB)" value={au.gain_db ?? 0} clipTime={clipTime} animatable
            def={0} min={-60} max={24} step={0.5}
            onChange={(v) => call('set_audio', { clip_id: clip.id, gain_db: v })} />
          <Row label="Pan"><Num value={au.pan ?? 0} min={-1} max={1} step={0.1}
            onChange={(v) => call('set_audio', { clip_id: clip.id, pan: v })} /></Row>
          <Row label="Fade in"><Num value={au.fade_in ?? 0} min={0} step={0.05}
            onChange={(v) => call('set_audio', { clip_id: clip.id, fade_in: v })} /></Row>
          <Row label="Fade out"><Num value={au.fade_out ?? 0} min={0} step={0.05}
            onChange={(v) => call('set_audio', { clip_id: clip.id, fade_out: v })} /></Row>
          <Row label="Mute"><Check value={!!au.mute}
            onChange={(v) => call('set_audio', { clip_id: clip.id, mute: v })} /></Row>
        </Sezione>
      )}

      {(fx.video || fx.audio) && (
        <Effects target={clip.id} list={clip.effects || []} effects={effects} ha={fx}
          solo={mostra('fx-video') && mostra('fx-audio') ? null : fx.audio ? 'audio' : 'video'}
          clipTime={clipTime} call={call} onProva={onProva} />
      )}

      {ha.video && mostra('fades') && (
        <Sezione titolo="Fades and transition">
          <Row label="Fade in"><Num value={clip.fade_in || 0} min={0} step={0.05}
            onChange={(v) => call('set_fades', { clip_id: clip.id, fade_in: v })} /></Row>
          <Row label="Fade out"><Num value={clip.fade_out || 0} min={0} step={0.05}
            onChange={(v) => call('set_fades', { clip_id: clip.id, fade_out: v })} /></Row>
          <TransitionPanel clip={clip} transitions={transitions} project={project} call={call} />
        </Sezione>
      )}

      {clip.type === 'media' && mostra('speed') && (
        <Sezione titolo="Speed">
          <Row label="Speed" title="2 is double speed, 0.5 is slow motion">
            <Num value={clip.speed ?? 1} min={0.01} max={100} step={0.05}
              onChange={(v) => call('set_speed', { clip_id: clip.id, speed: v })} />
          </Row>
          <Row label="Reverse">
            <Check value={!!clip.reverse}
              onChange={(v) => call('set_reverse', { clip_id: clip.id, reverse: v })} />
          </Row>
        </Sezione>
      )}

      {mostra('clip') && <Sezione titolo="Clip">
        <Row label="Name"><Text value={clip.name} onChange={(v) => set({ name: v })} /></Row>
        <Row label="Start (s)"><Num value={clip.start} step={0.05}
          onChange={(v) => call('move_clip', { clip_id: clip.id, start: v })} /></Row>
        <Row label="Duration (s)"><Num value={clip.duration} step={0.05} min={0.05}
          onChange={(v) => set({ duration: v })} /></Row>
        {clip.type === 'media' && (
          <Row label="Source in (s)"><Num value={clip.in ?? 0} step={0.05} min={0}
            onChange={(v) => set({ in_: v })} /></Row>
        )}
        <Row label="Enabled"><Check value={clip.enabled !== false} onChange={(v) => set({ enabled: v })} /></Row>
        {clip.link && (
          <button className="largo" title="Picture and sound of this shot move, split and get deleted together. Unlink them for J and L cuts"
            onClick={() => call('unlink_clip', { clip_id: clip.id })}>Unlink picture and sound</button>
        )}
      </Sezione>}

      {clip.type === 'html' && mostra('html') && <HtmlPanel clip={clip} call={call} />}
    </>
  )
}

/**
 * Davanti o dietro: su quale traccia sta la clip e chi la copre.
 *
 * L'ordine di sovrapposizione e' quello delle tracce video (la piu' in alto in
 * timeline copre le altre), ma dalla clip non si capiva: si aggiungeva un
 * titolo, finiva sotto una ripresa e semplicemente non si vedeva. Qui lo si
 * dice in chiaro e lo si cambia con un clic.
 */
function Livello({ clip, project, call }) {
  const video = (project?.tracks || []).filter((t) => t.kind === 'video')
  const i = video.findIndex((t) => t.clips.some((c) => c.id === clip.id))
  if (i < 0) return null
  const fine = clip.start + clip.duration
  // chi sta sopra nello stesso tratto di tempo: e' quello che la puo' coprire
  const sopra = video.slice(i + 1).filter((t) => !t.hidden).flatMap((t) => t.clips
    // un testo non riempie l'inquadratura: non e' lui che la nasconde
    .filter((c) => c.enabled !== false && c.type !== 'text'
      && c.start < fine - 1e-3 && c.start + c.duration > clip.start + 1e-3)
    .map((c) => `${c.name || c.type} (${t.name || t.id})`))
  const muovi = (direction) => call('move_layer', { clip_id: clip.id, direction })
  const dove = video.length === 1 ? '' : i === video.length - 1 ? 'front' : i === 0 ? 'back' : `${i + 1} of ${video.length}`
  return (
    <>
      <Row label="Layer">
        <div className="livello">
          <span title="The top video track is in front"><b>{video[i].name || video[i].id}</b> {dove}</span>
          <button className="icon sm" onClick={() => muovi('up')} title="Bring forward: move to the track above (creates one if needed)">
            <Icon name="su" size={13} /></button>
          <button className="icon sm" disabled={i === 0} onClick={() => muovi('down')} title="Send backward: move to the track below">
            <Icon name="giu" size={13} /></button>
        </div>
      </Row>
      {sopra.length > 0 && (
        <div className="coperta">
          Covered by {sopra.slice(0, 3).join(', ')}{sopra.length > 3 ? '…' : ''}
          <button className="link" onClick={() => muovi('top')}>Bring to front</button>
        </div>
      )}
    </>
  )
}

const TR_NAMES = {
  dissolve: 'dissolve', iris: 'iris (circle)',
  wipe_right: 'wipe right', wipe_left: 'wipe left',
  wipe_down: 'wipe down', wipe_up: 'wipe up',
  slide_left: 'slide left', slide_right: 'slide right',
  slide_up: 'slide up', slide_down: 'slide down',
}

function TransitionPanel({ clip, transitions, project, call }) {
  const tr = clip.transition_out || {}
  const active = clip.transition?.type || (clip.fade_out > 0 ? 'dissolve' : '')
  const dur = clip.transition?.duration || clip.fade_out || 1.0

  // clip successiva sulla stessa traccia: serve per accostarla e sovrapporla
  const track = project?.tracks.find((t) => t.clips.some((c) => c.id === clip.id))
  const next = track?.clips
    .filter((c) => c.start >= clip.end - 1e-6 && c.id !== clip.id)
    .sort((a, b) => a.start - b.start)[0]

  const apply = (type, duration) => {
    if (next && Math.abs(next.start - clip.end) < 1e-3) {
      // clip attaccate: la transizione ha bisogno di sovrapposizione, le accosta
      call('crossfade', { clip_a: clip.id, clip_b: next.id, duration, type })
    } else {
      call('set_transition', { clip_id: clip.id, type, duration })
    }
  }

  return (
    <>
      <Row label="Transition" title="At the end of the clip">
        <select value={active} onChange={(e) => {
          if (!e.target.value) { call('set_transition', { clip_id: clip.id, duration: 0 }); return }
          apply(e.target.value, dur)
        }}>
          <option value="">None</option>
          {(transitions || []).map((t) => (
            <option key={t} value={t}>{etichetta(TR_NAMES[t] || t)}</option>
          ))}
        </select>
      </Row>
      {active && (
        <Row label="Length (s)"><Num value={dur} min={0.05} max={clip.duration} step={0.1}
          onChange={(v) => apply(active, v)} /></Row>
      )}
      {active && (!next || Math.abs(next.start - clip.end) >= 1e-3) && (
        <div className="hint">{next ? 'There is a gap before the next clip, so the transition reveals the background.'
          : 'No clip follows, so the transition reveals the background.'}</div>
      )}
    </>
  )
}

/**
 * Il testo si scrive in una bozza locale: il monitor la mostra subito
 * (`onRitocco`, sovrapposta al progetto da App) e la modifica parte quando si
 * smette di scrivere un attimo, o uscendo dal campo. Prima ogni tasto era un
 * set_text: la casella e il monitor aspettavano il server, e con le risposte
 * in volo le lettere tornavano indietro o si perdevano.
 */
function TextPanel({ clip, call, onRitocco }) {
  const t = clip.text || {}
  const set = (patch) => call('set_text', { clip_id: clip.id, ...patch })
  const [bozza, setBozza] = useState(t.text || '')
  const sporca = useRef(false)
  const timer = useRef(null)
  const ultima = useRef({ id: clip.id, testo: bozza })

  // testo cambiato da fuori (undo, agente) e qui niente in sospeso: si prende
  useEffect(() => {
    if (!sporca.current) { setBozza(t.text || ''); onRitocco?.(null) }
  }, [clip.id, t.text])

  const applica = (testo) => {
    clearTimeout(timer.current)
    if (!sporca.current) return
    sporca.current = false
    // a risposta arrivata la bozza e' nel documento (o e' fallita): via la sovrapposizione
    if (testo !== (t.text || '')) set({ text: testo }).finally(() => { if (!sporca.current) onRitocco?.(null) })
    else onRitocco?.(null)
  }
  // cambio di clip o pannello chiuso con una bozza in sospeso: parte lo stesso
  useEffect(() => () => {
    clearTimeout(timer.current)
    if (sporca.current) {
      sporca.current = false
      call('set_text', { clip_id: ultima.current.id, text: ultima.current.testo })
    }
  }, [clip.id])

  const scrivi = (testo) => {
    setBozza(testo)
    sporca.current = true
    ultima.current = { id: clip.id, testo }
    onRitocco?.({ id: clip.id, text: { text: testo } })
    clearTimeout(timer.current)
    timer.current = setTimeout(() => applica(testo), 400)
  }

  return (
    <Sezione titolo="Text">
      <div className="row wide">
        <textarea rows={3} value={bozza} onChange={(e) => scrivi(e.target.value)}
          onBlur={() => applica(bozza)} />
      </div>
      <Row label="Size"><Num value={t.font_size ?? 64} min={8} max={400} step={2}
        onChange={(v) => set({ font_size: Math.round(v) })} /></Row>
      <Row label="Colour"><Text value={t.color} onChange={(v) => set({ color: v })} /></Row>
      <Row label="Align"><Select value={t.align || 'center'} onChange={(v) => set({ align: v })}
        options={['left', 'center', 'right']} /></Row>
      <Row label="Box"><Check value={!!t.box} onChange={(v) => set({ box: v })} /></Row>
      {t.box && (
        <>
          <Row label="Box col."><Text value={t.box_color} onChange={(v) => set({ box_color: v })} /></Row>
          <Row label="Opacity"><Num value={t.box_opacity ?? 0.5} min={0} max={1} step={0.05}
            onChange={(v) => set({ box_opacity: v })} /></Row>
        </>
      )}
      <Row label="Border"><Num value={t.border_width ?? 0} min={0} max={20} step={1}
        onChange={(v) => set({ border_width: Math.round(v) })} /></Row>
      <Row label="Font"><Text value={t.font_file} placeholder=".ttf path (optional)"
        onChange={(v) => set({ font_file: v })} /></Row>
    </Sezione>
  )
}

/**
 * Editor del documento di una clip html.
 *
 * Si scrive e l'anteprima dal vivo si aggiorna da sola: la modifica parte
 * quando si smette di scrivere per un attimo (un passo di undo per pausa, non
 * uno per tasto), oppure subito con Ctrl+Invio. Se il documento cambia da
 * fuori — l'agente via MCP — e qui non c'e' niente in sospeso, si prende
 * quello nuovo.
 */
/**
 * Clip nata da add_particles: i parametri stanno nel suo html, e si cambiano
 * con set_particles senza ricrearla (posizione, fusione ed effetti restano).
 */
function ParticellePanel({ clip, call }) {
  const par = parametriParticelle(clip.html)
  const [editor, setEditor] = useState(false)
  const imposta = (args) => call('set_particles', { clip_id: clip.id, ...args })
  const su = par.kind === 'custom'
  return (
    <Sezione titolo="Particles">
      <Row label="Type">
        <select value={par.kind} onChange={(e) => {
          if (e.target.value === 'custom') setEditor(true)
          else imposta({ kind: e.target.value })
        }}>
          {PARTICELLE.map(([k, nome]) => <option key={k} value={k}>{nome}</option>)}
          <option value="custom">Custom</option>
        </select>
      </Row>
      {['density', 'speed', 'size'].map((k) => (
        <Row key={k} label={{ density: 'density', speed: 'speed', size: 'size' }[k]}>
          <Num value={par[k] ?? 1} min={0.05} max={20} step={0.05} onChange={(v) => imposta({ [k]: v })} />
        </Row>
      ))}
      <Row label="Seed"><Num value={par.seed ?? 1} min={0} step={1}
        onChange={(v) => imposta({ seed: Math.round(v) })} /></Row>
      <button className="ghost" onClick={() => setEditor(true)}>
        <Icon name="fx" size={13} />{su ? 'Edit shape and motion' : 'Customise'}</button>
      {editor && (
        <EditorParticelle titolo="Edit particles" applica="Apply to the clip"
          iniziale={su ? par.custom : null}
          onClose={() => setEditor(false)}
          onApplica={(custom) => imposta({ kind: 'custom', custom })} />
      )}
    </Sezione>
  )
}

function HtmlPanel({ clip, call }) {
  const [bozza, setBozza] = useState(clip.html || '')
  const sporca = useRef(false)
  const timer = useRef(null)

  useEffect(() => {
    if (!sporca.current) setBozza(clip.html || '')
  }, [clip.id, clip.html])
  useEffect(() => () => clearTimeout(timer.current), [clip.id])

  const applica = (testo) => {
    clearTimeout(timer.current)
    if (!sporca.current) return
    sporca.current = false
    if (testo !== clip.html && testo.trim()) call('set_html', { clip_id: clip.id, html: testo })
  }
  const scrivi = (testo) => {
    setBozza(testo)
    sporca.current = true
    clearTimeout(timer.current)
    timer.current = setTimeout(() => applica(testo), 700)
  }

  return (
    <Sezione titolo="HTML source">
      <div className="row wide">
        <textarea className="codice" rows={16} spellCheck={false} value={bozza}
          onChange={(e) => scrivi(e.target.value)}
          onBlur={() => applica(bozza)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); applica(bozza) }
            // il tab scrive un rientro invece di saltare al campo dopo
            if (e.key === 'Tab' && !e.shiftKey) {
              e.preventDefault()
              const el = e.target
              const a = el.selectionStart
              const nuovo = bozza.slice(0, a) + '  ' + bozza.slice(el.selectionEnd)
              scrivi(nuovo)
              requestAnimationFrame(() => { el.selectionStart = el.selectionEnd = a + 2 })
            }
          }} />
      </div>
      <Row label="Folder"><Text value={clip.html_base || ''}
        placeholder="For relative images and fonts (optional)"
        onChange={(v) => call('set_html', { clip_id: clip.id, base: v })} /></Row>
      <div className="hint">
        A page as big as the project, transparent background. CSS animations, GSAP,
        requestAnimationFrame and setTimeout follow the playhead; for full control
        define <code>window.veditRender = t =&gt; …</code>. Ctrl+Enter applies at once.
      </div>
    </Sezione>
  )
}

/**
 * Scelta rapida di un effetto, dentro le proprieta': ricerca ed elenco per
 * categoria, lo stesso ordine del browser di sinistra.
 *
 * Sta fuori da ``Effects`` di proposito. Dichiarato dentro, era un componente
 * nuovo a ogni render: React smontava e rimontava tutti i pulsanti, e bastava
 * il passaggio del mouse (che accende l'anteprima e quindi ridisegna) perche'
 * il pulsante premuto non fosse piu' quello rilasciato. Il clic non arrivava
 * mai e l'effetto non si applicava.
 *
 * Col mouse sopra, il monitor mostra come verrebbe senza applicarlo: il
 * fotogramma lo rende il server su una copia del progetto, quindi non c'e'
 * niente da annullare se poi non lo si vuole. Gli effetti audio non cambiano
 * un fotogramma fermo: per quelli non si prova niente.
 */
function Catalogo({ effects, ha, onProva, onAdd, onClose }) {
  const [q, setQ] = useState('')
  const prova = (e) => onProva?.(e?.kind === 'video' ? { effect: e.name, label: e.label } : null)
  // solo gli effetti che la clip puo' usare: un colore su una clip audio non
  // cambierebbe niente, un compressore su un testo nemmeno
  const gruppi = ['video', 'audio'].filter((k) => ha[k]).flatMap((k) => perCategoria(effects, k)
    .map(([nome, l]) => [k, nome, l.filter((e) => corrisponde(q, e.label, e.desc, nome))])).filter(([, , l]) => l.length)
  return (
    <div className="scelta-fx" onMouseLeave={() => prova(null)}>
      <div className="campo-cerca">
        <Icon name="cerca" size={13} />
        <input type="search" autoFocus value={q} placeholder="Search effects" aria-label="Search effects to add"
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); prova(null); onClose() } }} />
      </div>
      <div className="scelta-fx-elenco">
        {gruppi.map(([k, nome, l]) => (
          <div key={k + nome}>
            <div className="albero-gruppo">{ha.video && ha.audio && k === 'audio' ? `Audio: ${nome}` : nome}</div>
            {l.map((e) => (
              <button key={e.name} className="fxcard" title={e.desc || e.label}
                onMouseEnter={() => prova(e)} onFocus={() => prova(e)} onBlur={() => prova(null)}
                onClick={() => { prova(null); onAdd(e) }}>
                <Icon name={e.name} fallback={e.kind === 'audio' ? 'audio' : 'fx'} size={14} />
                <span>{e.label}</span>
              </button>
            ))}
          </div>
        ))}
        {!gruppi.length && <div className="vuoto">Nothing matches “{q}”.</div>}
      </div>
    </div>
  )
}

export function Effects({ target, list, effects, clipTime, call, onProva, ha = { video: true, audio: true }, solo = null }) {
  const byName = Object.fromEntries(effects.map((e) => [e.name, e]))
  // sulle pagine di un lavoro solo si vedono gli effetti di quel lavoro
  const visti = solo ? list.filter((e) => byName[e.type]?.kind === solo) : list
  const args = (extra) => (target ? { clip_id: target, ...extra } : { clip_id: null, ...extra })
  // l'effetto appena aggiunto: si porta in vista e si evidenzia, altrimenti
  // compare piu' in alto, fuori schermo, e sembra che il clic non abbia fatto niente
  const [nuovo, setNuovo] = useState(null)
  const [scelta, setScelta] = useState(false)   // elenco da cui aggiungere, aperto
  const refs = useRef(new Map())
  useEffect(() => {
    if (nuovo == null) return
    refs.current.get(nuovo)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    const t = setTimeout(() => setNuovo(null), 1600)
    return () => clearTimeout(t)
  }, [nuovo, list.length])
  const aggiungi = (e) => {
    const indice = list.length
    setScelta(false)
    call('add_effect', args({ effect: e.name })).then((r) => { if (r !== undefined) setNuovo(indice) })
  }

  return (
    <Sezione titolo="Effects" className="effetti-applicati" azioni={list.length > 0 && (
      <span className="hint" title="Applied from top to bottom: the order changes the result">{visti.length}</span>)}>
      {visti.map((e, n) => {
        const spec = byName[e.type]
        if (!spec) return null
        return (
          <div className={`effect ${nuovo === e.i ? 'appena' : ''}`} key={e.i}
            ref={(el) => { if (el) refs.current.set(e.i, el); else refs.current.delete(e.i) }}>
            <header>
              <Check value={e.enabled !== false} title="Turn the effect on or off"
                onChange={(v) => call('update_effect', args({ index: e.i, enabled: v }))} />
              <b title={spec.desc}>{spec.label}</b>
              <span className="spacer" />
              {/* l'ordine della catena cambia il risultato: denoise prima di
                  sharpen pulisce e poi incide, al contrario incide il rumore */}
              <button className="icon sm" title="Move earlier in the chain"
                disabled={n === 0}
                onClick={() => call('move_effect', args({ index: e.i, to: visti[n - 1].i }))}>
                <Icon name="su" size={13} />
              </button>
              <button className="icon sm" title="Move later in the chain"
                disabled={n === visti.length - 1}
                onClick={() => call('move_effect', args({ index: e.i, to: visti[n + 1].i }))}>
                <Icon name="giu" size={13} />
              </button>
              <button className="icon sm danger" title="Remove the effect"
                onClick={() => call('remove_effect', args({ index: e.i }))}>
                <Icon name="chiudi" size={13} />
              </button>
            </header>
            <EffectParams spec={spec} params={e.params} clipTime={clipTime}
              onChange={(patch) => call('update_effect', args({ index: e.i, params: patch }))} />
            {!ha[spec.kind] && (
              <div className="hint">This clip has no {spec.kind === 'audio' ? 'sound' : 'picture'}: the effect changes nothing.</div>
            )}
          </div>
        )
      })}
      <button className="largo aggiungi-fx" aria-expanded={scelta} onClick={() => { onProva?.(null); setScelta(!scelta) }}>
        <Icon name={scelta ? 'chiudi' : 'piu'} size={13} />{scelta ? 'Close' : 'Add effect'}</button>
      {scelta && <Catalogo effects={effects} ha={ha} onProva={onProva} onAdd={aggiungi} onClose={() => setScelta(false)} />}
    </Sezione>
  )
}

function ProjectPanel({ project, effects, call, setBusy, setError, onProva, mostra }) {
  const s = project?.settings
  const ln = project?.master?.loudnorm || {}
  const [lufs, setLufs] = useState(ln.target_lufs ?? -14)
  if (!project) return <div className="group hint">No project open.</div>

  const measure = async () => {
    setBusy('Measuring the mix loudness…')
    try {
      const res = await fetch('/api/loudness', { method: 'POST' }).then((r) => r.json())
      await call('set_loudnorm', { enabled: true, target_lufs: lufs, measured: res.measured })
    } catch (e) { setError(e.message) } finally { setBusy(null) }
  }

  return (
    <>
      <div className="clip-testa"><b>{project.name}</b><span className="hint">Project</span></div>
      {mostra('text') && !mostra('format') && (
        <div className="hint" style={{ padding: 10 }}>Click a title or a graphic, on the picture or in the timeline, to change it here.
          Double-click it on the picture to rewrite it.</div>
      )}
      {mostra('format') && <Sezione titolo="Format">
        <Row label="Format"><select value={formatoDi(...s.resolution.split('x').map(Number)) || ''}
          onChange={(e) => call('set_format', { format: e.target.value })}>
          {!formatoDi(...s.resolution.split('x').map(Number)) && <option value="">Custom</option>}
          {FORMATI_VIDEO.map((f) => <option key={f.id} value={f.id}>{f.id} · {f.uso}</option>)}
        </select></Row>
        <Row label="Resolution"><Text value={s.resolution} onChange={(v) => {
          const [w, h] = v.split('x').map((n) => parseInt(n, 10))
          if (w > 0 && h > 0) call('set_settings', { width: w, height: h })
        }} /></Row>
        <Row label="fps"><Num value={s.fps} min={1} max={240} step={1}
          onChange={(v) => call('set_settings', { fps: v })} /></Row>
        <Row label="Precision"><select value={s.bit_depth || 'auto'}
          title="Auto uses 10 bits when there is 10-bit footage or a colour grade, and the codec keeps them"
          onChange={(e) => call('set_settings', { bit_depth: e.target.value })}>
          <option value="auto">Auto</option><option value="8">8 bit (faster)</option><option value="10">10 bit</option>
        </select></Row>
        <Row label="Background"><Text value={s.background} onChange={(v) => call('set_settings', { background: v })} /></Row>
        <div className="hint">Timeline duration: {project.duration.toFixed(2)}s</div>
      </Sezione>}

      {mostra('loudness') && <Sezione titolo="Loudness">
        <Row label="Normalise"><Check value={!!ln.enabled}
          onChange={(v) => call('set_loudnorm', { enabled: v, target_lufs: lufs })} /></Row>
        <Row label="Target LUFS"><Num value={lufs} min={-40} max={0} step={0.5} onChange={setLufs} /></Row>
        <button onClick={measure}>Measure the mix and apply</button>
        <div className="hint">
          -14 YouTube/Spotify · -16 podcast · -23 TV. {ln.measured ? 'Measured.' : 'Not measured: dynamic normalisation.'}
        </div>
      </Sezione>}

      {mostra('ducking') && <Sidechain project={project} call={call} />}

      {(mostra('fx-video') || mostra('fx-audio')) && (
        <Effects target={null} list={project.master.effects.map((e, i) => ({ ...e, i }))} effects={effects}
          ha={{ video: mostra('fx-video'), audio: mostra('fx-audio') }}
          solo={mostra('fx-video') && mostra('fx-audio') ? null : mostra('fx-audio') ? 'audio' : 'video'}
          clipTime={0} call={call} onProva={onProva} />
      )}
    </>
  )
}

/**
 * Sidechain: una traccia (la musica) si abbassa da sola quando ne suona
 * un'altra (la voce). E' un compressore vero, quindi segue anche le modifiche
 * fatte dopo, a differenza dei keyframe di "musica sotto la voce".
 */
function Sidechain({ project, call }) {
  const tracce = project.tracks
  const attivi = tracce.filter((t) => t.sidechain?.source)
  const [bersaglio, setBersaglio] = useState('')
  const [sorgente, setSorgente] = useState('')
  const [quanto, setQuanto] = useState(-30)
  const nome = (id) => tracce.find((t) => t.id === id)?.name || id
  return (
    <Sezione titolo="Sidechain ducking">
      {attivi.map((t) => (
        <div key={t.id} className="row scattivo">
          <span><b>{nome(t.id)}</b> ducks when <b>{nome(t.sidechain.source)}</b> plays
            <span className="hint"> · threshold {t.sidechain.threshold} dB</span></span>
          <button className="ghost" onClick={() => call('set_sidechain', { track_id: t.id, source: null })}>
            Turn off</button>
        </div>
      ))}
      <Row label="Duck">
        <select value={bersaglio} onChange={(e) => setBersaglio(e.target.value)}>
          <option value="">Choose the track (e.g. music)</option>
          {tracce.map((t) => <option key={t.id} value={t.id}>{t.name || t.id}</option>)}
        </select>
      </Row>
      <Row label="When plays">
        <select value={sorgente} onChange={(e) => setSorgente(e.target.value)}>
          <option value="">Choose the track (e.g. voice)</option>
          {tracce.filter((t) => t.id !== bersaglio).map((t) =>
            <option key={t.id} value={t.id}>{t.name || t.id}</option>)}
        </select>
      </Row>
      <Row label="Sensitivity"><Num value={quanto} min={-60} max={0} step={1} onChange={setQuanto} /></Row>
      <button disabled={!bersaglio || !sorgente}
        onClick={() => call('set_sidechain', { track_id: bersaglio, source: sorgente, threshold: quanto })}>
        Turn on</button>
      <div className="hint">Threshold in dB: the lower it is, the sooner it kicks in. You can also ask the assistant.</div>
    </Sezione>
  )
}
