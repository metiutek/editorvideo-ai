import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import Icon from './Icons.jsx'
import { Anim, Check, EffectParams, Num, Row, Scorri, Select, Sezione, Text, etichetta } from './Params.jsx'
import { destinazione, Miniatura, transizione } from './Transizioni.jsx'
import { corrisponde, perCategoria } from './effetti.js'
import { EditorParticelle, PARTICELLE, parametriParticelle } from './Particelle.jsx'
import SceltaColore from './SceltaColore.jsx'
import SceltaFont, { Look } from './Caratteri.jsx'
import BloccoPanel, { parametriBlocco } from './Grafica.jsx'
import { mascheraNuova } from './nodi.js'
import { inProva } from './prova.js'
import { misure } from './tela.js'
import { FORMATI_VIDEO, formatoDi, isKf, natura } from './util.js'
import { CHIAVI } from './Chiave.jsx'
import { Figura, Segmento } from './Tessera.jsx'

// come la clip si fonde con le tracce sotto (model.BLEND_MODES)
const BLEND = ['normal', 'screen', 'add', 'multiply', 'overlay', 'softlight', 'hardlight',
  'darken', 'lighten', 'difference', 'exclusion', 'dodge', 'burn']

// il tipo di clip, a parole
const TIPI = { media: 'Media', text: 'Title', color: 'Solid', html: 'Graphic', adjust: 'Adjustment layer' }

// sulla pagina Effects: di un nodo si vedono solo i suoi comandi
const SEZIONI_NODO = { effetto: ['fx-video'], posizione: ['transform'], fusione: ['compositing', 'fades'],
  sorgente: ['text', 'html', 'compositing', 'clip', 'speed'], regolazione: ['fx-video', 'clip'] }

// le schede della clip: ognuna sta in una schermata, e porta le sue sezioni
const SCHEDE = [
  ['immagine', 'Video', 'video', ['text', 'html', 'transform', 'compositing', 'format']],
  ['audio', 'Audio', 'altoparlante', ['audio', 'loudness', 'ducking']],
  ['effetti', 'Effects', 'fx', ['fx-video', 'fx-audio']],
  ['tempo', 'Timing', 'orologio', ['fades', 'speed', 'clip']],
]

/** Pannello proprieta': clip selezionata, oppure progetto e master. */
export default function Inspector({
  project, effects, transitions, clip, playhead, run, setError, setBusy, onProva, onRif, onRitocco, sezioni = null,
  blocks = null, revision, nodo = null, chiave = null,
}) {
  const [voluta, setVoluta] = useState('immagine')
  const viste = SEZIONI_NODO[nodo?.tipo] || sezioni
  const solo = nodo?.tipo === 'effetto' ? nodo.indice : null
  const call = (op, args) => run(op, args).catch((e) => setError(e.message))

  // cosa ha davvero questa clip (o il progetto, senza clip) su questa pagina
  const ha = clip ? natura(clip, project) : { video: true, audio: true }
  const c_e = clip ? { text: clip.type === 'text', html: clip.type === 'html', transform: ha.video, compositing: ha.video || clip.type !== 'media',
    audio: ha.audio, 'fx-video': ha.video, 'fx-audio': ha.audio, fades: ha.video, speed: clip.type === 'media', clip: true }
    : { format: true, loudness: true, ducking: true, 'fx-video': true, 'fx-audio': true }
  const vale = (s) => !!c_e[s] && (!viste || viste.includes(s))
  const schede = SCHEDE.filter(([, , , ss]) => ss.some(vale))
  // un nodo mostra solo i suoi comandi, tutti insieme: niente schede
  const scheda = nodo || schede.length < 2 ? null : (schede.find(([id]) => id === voluta) || schede[0])
  const mostra = (s) => vale(s) && (!scheda || scheda[3].includes(s))

  // appena messo un effetto o una transizione si va dove si regola; su una clip di
  // un altro tipo si riparte dalla prima scheda: di un titolo si vuole il testo
  const lista = clip ? clip.effects : project?.master?.effects
  const prima = useRef({})
  useLayoutEffect(() => {
    const ora = { id: clip?.id || null, tipo: clip?.type, n: lista?.length || 0, tr: clip?.transition?.type || clip?.crossfade_to || null }
    const p = prima.current
    if (p.id === ora.id && ora.n > p.n) setVoluta('effetti')
    else if (p.id === ora.id && ora.tr && !p.tr) setVoluta('tempo')
    else if (p.id !== ora.id && p.tipo !== ora.tipo) setVoluta('immagine')
    prima.current = ora
  })

  const nomi = { immagine: !clip ? 'Project' : clip.type === 'text' ? 'Title' : clip.type === 'html' ? 'Graphic' : 'Video' }
  const icone = { immagine: !clip ? 'ingranaggio' : clip.type === 'text' ? 'testo' : clip.type === 'html' ? 'stella' : 'video' }
  return (
    <div className="inspector">
      <div className="clip-testa">
        {clip && <i className={`tinta ${ha.video ? clip.type : 'audio'}`} />}
        <b title={clip ? clip.name || clip.type : project?.name}>{clip ? clip.name || clip.type : project?.name || 'No project open'}</b>
        <span className="hint">{clip ? TIPI[clip.type] || clip.type : project ? 'Project' : ''}</span>
        <span className="spacer" />
        {clip && onRif && (
          <button className="icon sm" title="Ask the assistant about this clip" onClick={() => onRif(clip.id)}>
            <Icon name="assistente" size={14} /></button>
        )}
      </div>
      {scheda && project && (
        <div className="schede-clip" role="tablist" aria-label="What to adjust">
          {schede.map(([id, nome, icona]) => (
            <button key={id} role="tab" aria-selected={scheda[0] === id} className={scheda[0] === id ? 'on' : ''} onClick={() => setVoluta(id)}>
              <Icon name={icone[id] || icona} size={16} /><span>{nomi[id] || nome}</span>
              {id === 'effetti' && lista?.length > 0 && <em>{lista.length}</em>}
            </button>
          ))}
        </div>
      )}
      {clip
        ? <ClipPanel clip={clip} effects={effects} transitions={transitions}
            project={project} playhead={playhead} call={call} onProva={onProva}
            onRitocco={onRitocco} mostra={mostra} blocks={blocks} revision={revision} soloIndice={solo} chiave={chiave} />
        : <ProjectPanel project={project} effects={effects} call={call} setBusy={setBusy}
            setError={setError} onProva={onProva} mostra={mostra} playhead={playhead} revision={revision} soloIndice={solo} />}
    </div>
  )
}

/** Dove sta l'immagine: due numeri in una riga; animati, ognuno ha i suoi keyframe. */
function Posizione({ tr, clipTime, set }) {
  if (isKf(tr.x) || isKf(tr.y)) {
    return ['x', 'y'].map((k) => (
      <Anim key={k} label={`Position ${k.toUpperCase()}`} value={tr[k] ?? 0} clipTime={clipTime} animatable def={0} step={1}
        onChange={(v) => set({ [k]: v })} />
    ))
  }
  const x = Number(tr.x) || 0, y = Number(tr.y) || 0
  const fermo = (v) => ({ kf: [{ t: Math.round(clipTime * 1000) / 1000, v, ease: 'linear' }] })
  return (
    <Row label="Position" title="Pixels from the centre. You can also drag the picture on the monitor"
      modificato={!!(x || y)} onReset={() => set({ x: 0, y: 0 })}
      extra={<button className="icon sm kf-btn" title="Animate with keyframes" onClick={() => set({ x: fermo(x), y: fermo(y) })}><Icon name="keyframe" size={13} /></button>}>
      <span className="coppia">
        <i>X</i><Num value={x} step={1} onChange={(v) => set({ x: v })} senzaFrecce />
        <i>Y</i><Num value={y} step={1} onChange={(v) => set({ y: v })} senzaFrecce />
      </span>
    </Row>
  )
}

function ClipPanel({ clip, effects, transitions, project, playhead, call, onProva, onRitocco, mostra, blocks, revision, soloIndice, chiave }) {
  const clipTime = Math.max(0, playhead - clip.start)
  const set = (patch) => call('set_clip', { clip_id: clip.id, ...patch })
  const trasforma = (patch) => call('set_transform', { clip_id: clip.id, ...patch })
  const suono = (patch) => call('set_audio', { clip_id: clip.id, ...patch })
  const tr = clip.transform || {}
  const au = clip.audio || {}
  // si mostra solo quello che la clip produce davvero nel render
  const ha = natura(clip, project)
  const fx = { video: mostra('fx-video'), audio: mostra('fx-audio') }
  const lunga = Math.max(0.1, clip.duration)
  const blocco = mostra('html') && parametriBlocco(clip.html)
  const polvere = mostra('html') && parametriParticelle(clip.html)

  const azzera = (fn) => (
    <button className="icon sm azzera" title="Reset every value" onClick={fn}><Icon name="annulla" size={12} /></button>
  )

  return (
    <>
      {mostra('text') && <TextPanel clip={clip} call={call} onRitocco={onRitocco} />}
      {blocco && <BloccoPanel clip={clip} blocks={blocks} call={call} />}
      {polvere && <ParticellePanel clip={clip} call={call} />}
      {clip.type === 'color' && mostra('compositing') && (
        <Sezione titolo="Solid"><Row label="Colour"><SceltaColore value={clip.color} onChange={(v) => set({ color: v })} /></Row></Sezione>
      )}

      {mostra('transform') && (
        <Sezione titolo="Transform" azioni={azzera(() => trasforma({ x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }))}>
          <Posizione tr={tr} clipTime={clipTime} set={trasforma} />
          <Anim label="Scale" value={tr.scale ?? 1} clipTime={clipTime} animatable def={1} step={0.01} corsa={[0, 3]}
            onChange={(v) => trasforma({ scale: v })} />
          <Anim label="Rotation" value={tr.rotation ?? 0} clipTime={clipTime} animatable def={0} step={1} corsa={[-180, 180]}
            onChange={(v) => trasforma({ rotation: v })} />
          <Anim label="Opacity" value={tr.opacity ?? 1} clipTime={clipTime} animatable def={1} min={0} max={1} step={0.01}
            onChange={(v) => trasforma({ opacity: v })} />
          {clip.type === 'media' && (
            <Row label="Fit"><Segmento nome="Fit" value={clip.fit || 'contain'} onChange={(v) => set({ fit: v })}
              opzioni={[['contain', 'Whole', 'All of it is visible'], ['cover', 'Fill', 'Fills the frame by cropping'],
                ['stretch', 'Stretch', 'Fills the frame by deforming'], ['none', '1:1', 'Original size']]} /></Row>
          )}
        </Sezione>
      )}

      {mostra('compositing') && (
        <Sezione titolo="Blend and layer" raro={mostra('transform')}>
          {ha.video && !mostra('transform') && (
            <Anim label="Opacity" value={tr.opacity ?? 1} clipTime={clipTime} animatable def={1} min={0} max={1} step={0.01}
              onChange={(v) => trasforma({ opacity: v })} />
          )}
          <Row label="Blend mode"><Select value={clip.blend || 'normal'} onChange={(v) => set({ blend: v })}
            options={BLEND} /></Row>
          {ha.video && <Livello clip={clip} project={project} call={call} />}
        </Sezione>
      )}

      {mostra('audio') && (
        <Sezione titolo="Sound" azioni={azzera(() => suono({ gain_db: 0, mute: false, pan: 0, fade_in: 0, fade_out: 0 }))}>
          <Anim label="Volume (dB)" value={au.gain_db ?? 0} clipTime={clipTime} animatable
            def={0} min={-60} max={24} step={0.5} onChange={(v) => suono({ gain_db: v })} />
          <Anim label="Pan" title="Left, centre, right" value={au.pan ?? 0} animatable={false} def={0} min={-1} max={1} step={0.05}
            onChange={(v) => suono({ pan: v })} />
          <Anim label="Fade in" title="Seconds" value={au.fade_in ?? 0} animatable={false} def={0} min={0} max={lunga} step={0.05}
            onChange={(v) => suono({ fade_in: v })} />
          <Anim label="Fade out" title="Seconds" value={au.fade_out ?? 0} animatable={false} def={0} min={0} max={lunga} step={0.05}
            onChange={(v) => suono({ fade_out: v })} />
          <Row label="Mute"><Check value={!!au.mute} onChange={(v) => suono({ mute: v })} /></Row>
        </Sezione>
      )}

      {(fx.video || fx.audio) && (
        <Effects target={clip.id} list={clip.effects || []} effects={effects} ha={fx}
          solo={fx.video && fx.audio ? null : fx.audio ? 'audio' : ha.audio ? 'video' : null}
          clipTime={clipTime} call={call} onProva={onProva} playhead={playhead} revision={revision} soloIndice={soloIndice}
          canvas={misure(project)} limiti={[clip.start, clip.end ?? clip.start + clip.duration]} chiave={chiave} />
      )}

      {mostra('fades') && (
        <Sezione titolo="Fades and transition">
          <Anim label="Fade in" title="Seconds, from black or from the layer below" value={clip.fade_in || 0} animatable={false} def={0} min={0} max={lunga} step={0.05}
            onChange={(v) => call('set_fades', { clip_id: clip.id, fade_in: v })} />
          {!clip.crossfade_to && !clip.transition && <Anim label="Fade out" title="Seconds" value={clip.fade_out || 0} animatable={false} def={0} min={0} max={lunga} step={0.05}
            onChange={(v) => call('set_fades', { clip_id: clip.id, fade_out: v })} />}
          <TransitionPanel clip={clip} transitions={transitions} project={project} call={call} />
        </Sezione>
      )}

      {mostra('speed') && (
        <Sezione titolo="Speed">
          <Row label="Speed" title="2 is double speed, 0.5 is slow motion. Double-click the slider for normal speed"
            modificato={(clip.speed ?? 1) !== 1} onReset={() => call('set_speed', { clip_id: clip.id, speed: 1 })}>
            <Scorri nome="Speed" value={clip.speed ?? 1} min={0.1} max={10} limiti={[0.01, 100]} step={0.05} base={1}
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

      {mostra('html') && <HtmlPanel clip={clip} call={call} raro={!!(blocco || polvere)} />}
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
  const active = clip.transition?.type || (clip.fade_out > 0 ? 'dissolve' : '')
  const dur = clip.transition?.duration || clip.fade_out || 1
  const next = destinazione(project, clip)
  const max = next ? Math.min(clip.duration, next.duration) * 0.9 : clip.duration
  const apply = (type, duration) => transizione(call, clip, next, type, duration)

  return (
    <>
      <Row label="Transition" title="At the end of the clip"
        extra={active && <Miniatura tipo={active} durata={dur} />}>
        <select aria-label="Transition" value={active} onChange={(e) => {
          if (!e.target.value) { apply('dissolve', 0); return }
          apply(e.target.value, dur)
        }}>
          <option value="">None</option>
          {(transitions || []).map((t) => (
            <option key={t} value={t}>{etichetta(TR_NAMES[t] || t)}</option>
          ))}
        </select>
      </Row>
      {active && (
        <Row label="Length (s)"><Scorri key={clip.id} nome="Transition length" value={dur}
          min={Math.min(0.01, max / 2)} max={max} step={0.01}
          onChange={(v) => apply(active, v)} /></Row>
      )}
      {active && <div className="hint">{next
        ? `Transition to ${next.name || next.id}`
        : 'No adjacent clip. The transition reveals the layer below or the background.'}</div>}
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

  // passando sopra a un font o a uno stile il monitor lo mostra, senza toccare il progetto
  const prova = (campi) => { if (!sporca.current) onRitocco?.(campi ? { id: clip.id, text: campi } : null) }
  const fissa = (patch) => { applica(bozza); return set(patch).finally(() => prova(null)) }

  // nello spettro il colore si vede sul monitor mentre si trascina
  const tinta = (campo, nome) => (
    <SceltaColore value={t[campo]} nome={nome} onBozza={(c) => onRitocco?.(c ? { id: clip.id, text: { [campo]: c } } : null)}
      onChange={(c) => set({ [campo]: c }).finally(() => { if (!sporca.current) onRitocco?.(null) })} />
  )

  return (
    <Sezione titolo="Text">
      <div className="row wide">
        <textarea rows={3} value={bozza} onChange={(e) => scrivi(e.target.value)}
          onBlur={() => applica(bozza)} />
      </div>
      <Row label="Font"><SceltaFont value={t.font} testo={bozza} onBozza={prova} onScegli={(font) => fissa({ font })} /></Row>
      <Look testo={bozza} corpo={t.font_size ?? 64} onBozza={prova} onScegli={(look) => fissa({ look })} />
      <Row label="Size"><Scorri nome="Size" value={t.font_size ?? 64} min={8} max={400} step={1}
        onChange={(v) => set({ font_size: Math.round(v) })} /></Row>
      <Row label="Colour">{tinta('color', 'Colour')}</Row>
      <Row label="Align"><Segmento nome="Align" value={t.align || 'center'} onChange={(v) => set({ align: v })}
        opzioni={[['left', 'Left'], ['center', 'Centre'], ['right', 'Right']]} /></Row>
      <Row label="Box"><Check value={!!t.box} onChange={(v) => set({ box: v })} /></Row>
      {t.box && (
        <>
          <Row label="Box colour">{tinta('box_color', 'Box colour')}</Row>
          <Row label="Opacity"><Scorri nome="Box opacity" value={t.box_opacity ?? 0.5} min={0} max={1} step={0.05}
            onChange={(v) => set({ box_opacity: v })} /></Row>
        </>
      )}
      <Row label="Border"><Scorri nome="Border" value={t.border_width ?? 0} min={0} max={20} step={1}
        onChange={(v) => set({ border_width: Math.round(v) })} /></Row>
      {t.border_width > 0 && <Row label="Border colour">{tinta('border_color', 'Border colour')}</Row>}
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
          <Scorri nome={k} value={par[k] ?? 1} min={0.05} max={5} limiti={[0.05, 20]} step={0.05} onChange={(v) => imposta({ [k]: v })} />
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

function HtmlPanel({ clip, call, raro }) {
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
    <Sezione titolo="HTML source" raro={raro}>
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
export function Catalogo({ effects, ha, onProva, onAdd, onClose }) {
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
          onKeyDown={(e) => {
            if (e.key === 'Escape') { e.stopPropagation(); prova(null); onClose() }
            const primo = e.key === 'Enter' && q && gruppi[0]?.[2][0]
            if (primo) { e.preventDefault(); prova(null); onAdd(primo) }
          }} />
      </div>
      <div className="scelta-fx-elenco">
        {gruppi.map(([k, nome, l]) => (
          <div key={k + nome}>
            <div className="albero-gruppo">{ha.video && ha.audio && k === 'audio' ? `Audio: ${nome}` : nome}</div>
            <div className="tessere">{l.map((e) => (
              <button key={e.name} className="tessera fxcard" title={e.desc || e.label}
                onMouseEnter={() => prova(e)} onFocus={() => prova(e)} onBlur={() => prova(null)}
                onClick={() => { prova(null); onAdd(e) }}>
                <Figura tipo={e.kind === 'video' ? 'effect' : null} id={e.name} icona={e.name} fallback={e.kind === 'audio' ? 'audio' : 'fx'} />
                <span className="pname">{e.label}</span>
              </button>
            ))}</div>
          </div>
        ))}
        {!gruppi.length && <div className="vuoto">Nothing matches “{q}”.</div>}
      </div>
    </div>
  )
}

export function Effects({ target, list, effects, clipTime, call, onProva, ha = { video: true, audio: true }, solo = null,
  playhead = 0, revision, limiti = null, soloIndice = null, canvas = null, chiave = null }) {
  const byName = Object.fromEntries(effects.map((e) => [e.name, e]))
  // sulle pagine di un lavoro solo si vedono gli effetti di quel lavoro
  const visti = (solo ? list.filter((e) => byName[e.type]?.kind === solo) : list).filter((e) => soloIndice == null || e.i === soloIndice)
  // la regolazione che si sta facendo adesso: serve alle onde, che la fanno sentire agli occhi
  const [bozza, setBozza] = useState(null)      // {i, patch}
  const tOnde = limiti ? Math.max(limiti[0], Math.min(limiti[1], playhead)) : playhead
  const cambia = (i, patch) => {
    const b = { i, patch }
    if (inProva()) { setBozza(b); return call('update_effect', args({ index: i, params: patch })) }
    return Promise.resolve(call('update_effect', args({ index: i, params: patch }))).finally(() => setBozza(null))
  }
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
    // una chiave entra gia' regolata sul fondale che si vede
    const op = target && CHIAVI.includes(e.name) ? call('auto_key', args({ effect: e.name, t: playhead })) : call('add_effect', args({ effect: e.name }))
    op.then((r) => { if (r !== undefined) setNuovo(indice) })
  }
  // aperto ce n'e' uno alla volta: con cinque effetti i comandi facevano tre schermate
  const [aperto, setAperto] = useState(null)      // null = l'ultimo della catena, -1 = nessuno
  useEffect(() => { setAperto(null) }, [target, list.length])
  const inVista = soloIndice ?? (visti.some((e) => e.i === aperto) || aperto === -1 ? aperto : visti[visti.length - 1]?.i)

  return (
    <div className="effetti-applicati">
      {visti.map((e, n) => {
        const spec = byName[e.type]
        if (!spec) return null
        // Conserva i file scelti e il plugin. Ripristina anche i parametri animati.
        const defaults = Object.fromEntries(spec.params
          .filter(p => p.type !== 'file' && e.params?.[p.name] != null &&
            JSON.stringify(e.params[p.name]) !== JSON.stringify(p.default))
          .map(p => [p.name, p.default]))
        return (
          <div className={`effect ${nuovo === e.i ? 'appena' : ''} ${e.enabled === false ? 'spento' : ''} ${inVista === e.i ? 'aperto' : ''}`} key={e.i}
            ref={(el) => { if (el) refs.current.set(e.i, el); else refs.current.delete(e.i) }}>
            <header>
              <Check value={e.enabled !== false} title="Turn the effect on or off"
                onChange={(v) => call('update_effect', args({ index: e.i, enabled: v }))} />
              <button className="effect-nome" title={spec.desc} aria-expanded={inVista === e.i} disabled={soloIndice != null}
                onClick={() => setAperto(inVista === e.i ? -1 : e.i)}>
                <Icon name={spec.name} fallback={spec.kind === 'audio' ? 'audio' : 'fx'} size={14} /><b>{spec.label}</b></button>
              <button className="icon sm" title="Reset effect parameters and keyframes" disabled={!Object.keys(defaults).length}
                onClick={() => cambia(e.i, defaults)}>
                <Icon name="annulla" size={13} />
              </button>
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
            {inVista === e.i && <EffectParams spec={spec} params={e.params} clipTime={clipTime}
              chiave={target ? chiave?.(target, e.i) : null}
              onda={spec.kind === 'audio' && ha.audio ? { dove: target, indice: e.i, t: tOnde, firma: revision, limiti, prova: bozza?.i === e.i ? bozza.patch : null } : null}
              onChange={(patch) => cambia(e.i, patch)} />}
            {inVista === e.i && spec.kind === 'video' && <Dosaggio e={e} canvas={canvas} aperto={soloIndice != null}
              onChange={(x) => call('update_effect', args({ index: e.i, ...x }))} />}
            {!ha[spec.kind] && (
              <div className="hint">This clip has no {spec.kind === 'audio' ? 'sound' : 'picture'}: the effect changes nothing.</div>
            )}
          </div>
        )
      })}
      {soloIndice == null && <button className="largo aggiungi-fx" aria-expanded={scelta} onClick={() => { onProva?.(null); setScelta(!scelta) }}>
        <Icon name={scelta ? 'chiudi' : 'piu'} size={13} />{scelta ? 'Close' : 'Add effect'}</button>}
      {scelta && <Catalogo effects={effects} ha={ha} onProva={onProva} onAdd={aggiungi} onClose={() => setScelta(false)} />}
    </div>
  )
}

/** Quanto dell'effetto si vede e dove: vale per ogni effetto video, come un nodo di Fusion. */
function Dosaggio({ e, canvas, aperto, onChange }) {
  const m = e.mask
  const forma = (shape) => onChange({ mask: m ? { shape } : mascheraNuova(shape, canvas || { w: 1920, h: 1080 }) })
  return (
    <details className="dosaggio" open={aperto || !!m || (e.mix ?? 1) < 1 || undefined}>
      <summary>Mix and mask</summary>
      <Anim label="Mix" title="How much of the effect you see" value={e.mix ?? 1} min={0} max={1} step={0.01} def={1}
        animatable={false} onChange={(v) => onChange({ mix: v })} />
      <Row label="Mask" title="Keep the effect inside a shape">
        <span className="maschere">
          <Segmento nome="Mask" value={m?.shape || ''} onChange={(k) => (k ? forma(k) : onChange({ mask: false }))}
            opzioni={[['', 'None'], ['ellipse', 'Ellipse'], ['rectangle', 'Box']]} />
        </span>
      </Row>
      {m && (<>
        <Anim label="Feather" value={m.feather ?? 0.3} min={0} max={1} step={0.01} def={0.3} animatable={false}
          onChange={(v) => onChange({ mask: { feather: v } })} />
        <Row label="Invert" title="Everywhere except inside the shape"><Check value={!!m.invert} onChange={(v) => onChange({ mask: { invert: v } })} /></Row>
        <div className="hint">Drag the yellow shape on the monitor to place it.</div>
      </>)}
    </details>
  )
}

function ProjectPanel({ project, effects, call, setBusy, setError, onProva, mostra, playhead, revision, soloIndice }) {
  const s = project?.settings
  const ln = project?.master?.loudnorm || {}
  const [lufs, setLufs] = useState(ln.target_lufs ?? -14)
  if (!project) return null
  const formato = formatoDi(...s.resolution.split('x').map(Number))

  const measure = async () => {
    setBusy('Measuring the mix loudness…')
    try {
      const res = await fetch('/api/loudness', { method: 'POST' }).then((r) => r.json())
      await call('set_loudnorm', { enabled: true, target_lufs: lufs, measured: res.measured })
    } catch (e) { setError(e.message) } finally { setBusy(null) }
  }

  return (
    <>
      {mostra('format') && <Sezione titolo="Format">
        <div className="formati">
          {FORMATI_VIDEO.map((f) => {
            const k = 26 / Math.max(f.a, f.b)
            return (
              <button key={f.id} className={formato === f.id ? 'on' : ''} aria-pressed={formato === f.id} title={f.uso}
                onClick={() => formato !== f.id && call('set_format', { format: f.id })}>
                <i style={{ width: f.a * k, height: f.b * k }} /><span>{f.id}</span></button>
            )
          })}
        </div>
        <Row label="Background"><SceltaColore value={s.background} nome="Background" onChange={(v) => call('set_settings', { background: v })} /></Row>
      </Sezione>}
      {mostra('format') && <Sezione titolo="Technical" raro>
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
      </Sezione>}

      {mostra('loudness') && <Sezione titolo="Loudness">
        <Row label="Normalise"><Check value={!!ln.enabled}
          onChange={(v) => call('set_loudnorm', { enabled: v, target_lufs: lufs })} /></Row>
        <Row label="For"><Segmento nome="Loudness target" value={lufs} onChange={setLufs}
          opzioni={[[-14, 'Web', 'YouTube, Spotify: -14 LUFS'], [-16, 'Podcast', '-16 LUFS'], [-23, 'TV', '-23 LUFS']]} /></Row>
        <Row label="Target LUFS"><Scorri nome="Target LUFS" value={lufs} min={-40} max={0} step={0.5} onChange={setLufs} /></Row>
        <button className="largo" title={ln.measured ? 'Already measured: do it again after changing the mix' : 'Not measured yet: the level is adjusted on the fly'}
          onClick={measure}>Measure the mix and apply</button>
      </Sezione>}

      {mostra('ducking') && <Sidechain project={project} call={call} />}

      {(mostra('fx-video') || mostra('fx-audio')) && (
        <Effects target={null} list={project.master.effects.map((e, i) => ({ ...e, i }))} effects={effects}
          ha={{ video: mostra('fx-video'), audio: mostra('fx-audio') }}
          solo={mostra('fx-video') && mostra('fx-audio') ? null : mostra('fx-audio') ? 'audio' : 'video'}
          clipTime={0} call={call} onProva={onProva} playhead={playhead} revision={revision} soloIndice={soloIndice}
          canvas={misure(project)} />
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
    <Sezione titolo="Ducking" raro={!attivi.length}>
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
          <option value="">Music track…</option>
          {tracce.map((t) => <option key={t.id} value={t.id}>{t.name || t.id}</option>)}
        </select>
      </Row>
      <Row label="When plays">
        <select value={sorgente} onChange={(e) => setSorgente(e.target.value)}>
          <option value="">Voice track…</option>
          {tracce.filter((t) => t.id !== bersaglio).map((t) =>
            <option key={t.id} value={t.id}>{t.name || t.id}</option>)}
        </select>
      </Row>
      <Row label="Threshold" title="In dB: the lower it is, the sooner it kicks in"><Scorri nome="Threshold" value={quanto} min={-60} max={0} step={1} onChange={setQuanto} /></Row>
      <button disabled={!bersaglio || !sorgente}
        onClick={() => call('set_sidechain', { track_id: bersaglio, source: sorgente, threshold: quanto })}>
        Turn on</button>
    </Sezione>
  )
}
