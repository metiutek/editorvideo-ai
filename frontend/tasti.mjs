/**
 * La tastiera sull'interfaccia vera: ogni scorciatoia deve arrivare al server
 * con l'operazione giusta, e non deve farlo mentre si scrive.
 *
 *   npm run build && node tasti.mjs
 */
import { readdirSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { JSDOM } from 'jsdom'

function progettoDiProva() {
  const clip = (id, start, dur, extra = {}) => ({
    id, type: 'media', name: `clip ${id}`, media: 'm1',
    start, end: start + dur, duration: dur, in: 0, speed: 1, reverse: false,
    enabled: true, fit: 'contain', color: 'black', fade_in: 0, fade_out: 0,
    transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 },
    audio: { gain_db: 0, mute: false, fade_in: 0, fade_out: 0, pan: 0 },
    effects: [], ...extra,
  })
  return {
    path: 'C:/tmp/p.json', revision: 'r1', presets: ['1080p'],
    transitions: ['dissolve', 'wipe_right', 'slide_left', 'iris'],
    system: { ffmpeg: 'finto', encoders: {}, hw: [] },
    effects: [{ name: 'color', kind: 'video', label: 'Correzione colore', desc: '', params: [
      { name: 'saturation', default: 1, type: 'number', min: 0, max: 3, animatable: true, choices: [], desc: '' }] }],
    project: {
      name: 'prova', duration: 20,
      settings: { resolution: '1920x1080', fps: 30, sample_rate: 48000, background: 'black' },
      media: [{ id: 'm1', name: 'clip.mp4', kind: 'video', duration: 30, resolution: '1920x1080', audio: true, folder: '', path: 'C:/tmp/clip.mp4' }],
      master: { loudnorm: { enabled: false, target_lufs: -14, measured: false }, effects: [], volume: 1 },
      tracks: [
        { id: 'V1', kind: 'video', name: 'V1', hidden: false, muted: false, volume: 1, clips: [
          clip('c1', 0, 3),            // sotto la testina (che parte da 0)
          clip('c2', 3, 3),            // fuori
          clip('c3', 6, 3, { transform: { x: 0, y: 0, rotation: 0, opacity: 1, scale: { kf: [{ t: 0, v: 1 }, { t: 2, v: 1.2 }] } } }),
          clip('c4', 9, 3, { fit: 'none' }),
          { id: 'c5', type: 'text', name: 'Titolo', start: 12, end: 14, duration: 2,
            speed: 1, reverse: false, enabled: true, fit: 'contain', color: 'black',
            fade_in: 0, fade_out: 0, transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 },
            audio: { gain_db: 0, mute: false, fade_in: 0, fade_out: 0, pan: 0 },
            text: { text: 'Ciao', font_size: 64, color: 'white', align: 'center', box: false }, effects: [] },
        ] },
        { id: 'A1', kind: 'audio', name: 'A1', hidden: false, muted: false, volume: 1, clips: [
          clip('c6', 0, 5), clip('c7', 5, 5),
        ] },
      ],
    },
  }
}

const STATE = progettoDiProva()
STATE.project.markers = [{ id: 'k1', t: 4, duration: 0, note: 'nota', kind: 'nota', color: '#FFC107' }]

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
  url: 'http://localhost:8765/', pretendToBeVisual: true,
})

const errori = []
dom.virtualConsole.on('jsdomError', (e) => errori.push(String(e)))
dom.window.addEventListener('error', (e) => errori.push(String(e.error || e.message)))

for (const k of ['window', 'document', 'HTMLElement', 'Node', 'Element',
  'Event', 'CustomEvent', 'MouseEvent', 'KeyboardEvent', 'getComputedStyle',
  'requestAnimationFrame', 'cancelAnimationFrame', 'DOMParser',
  'MutationObserver', 'DocumentFragment', 'Text', 'Range', 'CSS']) {
  Object.defineProperty(globalThis, k, { value: dom.window[k], configurable: true, writable: true })
}
for (const k of ['navigator', 'location']) {
  Object.defineProperty(globalThis, k, { value: dom.window[k], configurable: true })
}
globalThis.self = dom.window
globalThis.WebSocket = class { close() {} }
globalThis.ResizeObserver = class { observe() {} disconnect() {} }

// jsdom non fa layout: ogni elemento misura zero. Il riquadro di trasformazione
// sull'anteprima si disegna solo se l'immagine ha una dimensione, quindi senza
// queste due righe quel pezzo di interfaccia non viene mai eseguito — ed e'
// proprio dove stava il difetto che svuotava la pagina.
Object.defineProperty(dom.window.HTMLElement.prototype, 'clientWidth', { get() { return 640 } })
Object.defineProperty(dom.window.HTMLElement.prototype, 'clientHeight', { get() { return 360 } })
dom.window.Element.prototype.getBoundingClientRect = function () {
  return { left: 0, top: 0, right: 640, bottom: 360, width: 640, height: 360, x: 0, y: 0 }
}
globalThis.localStorage = {
  // modalita' fedele: il riquadro sul monitor deve esserci anche li' (mani.mjs prova la diretta)
  _d: { 'vedit.diretta': 'no' },
  getItem(k) { return this._d[k] ?? null }, setItem(k, v) { this._d[k] = String(v) },
}
const ops = []
const fine = []      // in che ordine finiscono, non solo in che ordine partono
let lento = 0
const PACCO = { vedit: 'clips', media: [], clips: [{ kind: 'video', layer: 0, clip: { id: 'c1', type: 'media', start: 0, duration: 3 } }] }
globalThis.fetch = async (url, opts) => {
  const path = String(url).split('?')[0]
  let result = {}
  if (path.startsWith('/api/op/')) {
    const op = path.slice(8)
    ops.push([op, JSON.parse(opts.body)])
    if (op === 'copy_clips') { result = PACCO; if (lento) await new Promise((r) => setTimeout(r, lento)) }
    fine.push(op)
    if (op === 'paste_clips' || op === 'duplicate_clips') result = ['c2']
    if (op === 'paste_attributes') result = ['c2']
  }
  const body = path === '/api/state' ? STATE : { result, project: STATE.project, revision: STATE.revision }
  return { ok: true, status: 200, json: async () => body }
}

const bundle = readdirSync('dist/assets').find((f) => f.endsWith('.js'))
await import(pathToFileURL(`dist/assets/${bundle}`).href)
const W = dom.window
const root = W.document.getElementById('root')
const pausa = (ms = 30) => new Promise((r) => setTimeout(r, ms))
for (let i = 0; i < 200 && !root.querySelector('.clip'); i++) await pausa()

W.HTMLMediaElement.prototype.play = async () => {} // jsdom non ce l'ha
W.HTMLMediaElement.prototype.pause = () => {}
const premi = async (key, m = {}, su = W.document.body) => {
  const e = new W.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true,
    ctrlKey: !!m.ctrl, shiftKey: !!m.shift, altKey: !!m.alt, repeat: !!m.repeat })
  su.dispatchEvent(e)
  su.dispatchEvent(new W.KeyboardEvent('keyup', { key, bubbles: true }))
  await pausa()
  return e
}
const clip = (id) => root.querySelector(`[data-clip="${id}"]`)
const tocca = async (id, m = {}) => {
  clip(id).dispatchEvent(new W.MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 40, clientY: 40, ...m }))
  await pausa()
  W.dispatchEvent(new W.MouseEvent('pointerup', { bubbles: true }))
  await pausa()
}
const scelte = () => [...root.querySelectorAll('.clip.sel')].map((c) => c.dataset.clip).sort().join()

let male = 0
const prova = async (nome, fn) => {
  ops.length = 0; fine.length = 0
  let esito
  try { esito = await fn() } catch (e) { esito = e.message }
  if (esito === true) console.log('ok   ' + nome)
  else { male++; console.log(`FAIL ${nome}: ${esito} ${JSON.stringify(ops)} sel=${scelte()}`) }
}
const ultima = (op, prova2 = () => true) => { const o = ops.at(-1); return !!o && o[0] === op && prova2(o[1]) }

await prova('clic seleziona, Ctrl+clic aggiunge e toglie', async () => {
  await tocca('c1'); const uno = scelte()
  await tocca('c3', { ctrlKey: true }); const due = scelte()
  await tocca('c3', { ctrlKey: true })
  return uno === 'c1' && due === 'c1,c3' && scelte() === 'c1' && ops.length === 0
})
await prova('Ctrl+C copia, Ctrl+V incolla e seleziona la copia', async () => {
  const e = await premi('c', { ctrl: true })
  if (!ultima('copy_clips', (a) => a.clip_ids.join() === 'c1')) return 'niente copia'
  await premi('v', { ctrl: true })
  return e.defaultPrevented && ultima('paste_clips', (a) => a.pack.clips.length === 1 && a.at === 0 && !a.insert) && scelte() === 'c2'
})
await prova('Ctrl+Shift+V fa largo, Ctrl+Alt+V porta gli attributi', async () => {
  await premi('V', { ctrl: true, shift: true })
  if (!ultima('paste_clips', (a) => a.insert === true)) return 'niente inserimento'
  await premi('v', { ctrl: true, alt: true })
  return ultima('paste_attributes', (a) => a.source.id === 'c1' && a.clip_ids.join() === 'c2')
})
await prova('tenere premuto Ctrl+V non incolla a raffica', async () => {
  await premi('v', { ctrl: true, repeat: true })
  return ops.length === 0
})
await prova('Ctrl+X non fa sparire la clip: resta sbiadita e si sposta incollando', async () => {
  await tocca('c4'); await premi('x', { ctrl: true })
  if (ops.map((o) => o[0]).join() !== 'copy_clips') return 'tolta prima di incollare'
  if (!root.querySelector('.clip.tagliata')) return 'non si vede che e\' tagliata'
  await premi('v', { ctrl: true })
  if (!ultima('paste_clips', (x) => x.remove.join() === 'c1')) return 'originale non spostata'
  if (root.querySelector('.clip.tagliata')) return 'resta sbiadita'
  await premi('v', { ctrl: true })                       // la seconda volta e' una copia
  return ultima('paste_clips', (x) => !x.remove?.length)
})
await prova('Esc annulla il taglia', async () => {
  await tocca('c4'); await premi('x', { ctrl: true }); await premi('Escape')
  if (root.querySelector('.clip.tagliata')) return 'ancora sbiadita'
  await premi('v', { ctrl: true })
  return ultima('paste_clips', (x) => !x.remove?.length)
})
await prova('Ctrl+C e Ctrl+V di corsa: si incolla la copia appena fatta', async () => {
  await tocca('c1')
  lento = 60
  const tasto = (key) => W.document.body.dispatchEvent(new W.KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true, cancelable: true }))
  tasto('c'); tasto('v'); await pausa(250); lento = 0
  return ops.map((o) => o[0]).join() === 'copy_clips,paste_clips' && fine.join() === 'copy_clips,paste_clips'
})
await prova('Ctrl+D duplica, Ctrl+A tutto, Esc niente', async () => {
  await tocca('c1'); await premi('d', { ctrl: true })
  if (!ultima('duplicate_clips')) return 'niente duplicato'
  await premi('a', { ctrl: true }); const n = root.querySelectorAll('.clip.sel').length
  await premi('Escape')
  return n === 7 && scelte() === ''
})
await prova('S taglia la clip sotto la testina senza selezione', async () => {
  await premi('Home'); await premi('ArrowRight', { shift: true })
  await premi('s')
  return ultima('split_at', (a) => a.at === 1 && a.clip_ids.join() === 'c1')
})
await prova('Shift+S taglia tutte le tracce', async () => {
  await premi('S', { shift: true })
  return ultima('split_at', (a) => a.clip_ids === undefined)
})
await prova('Canc e Shift+Canc sul gruppo', async () => {
  await tocca('c1'); await tocca('c3', { shiftKey: true })
  await premi('Delete')
  if (!ultima('remove_clips', (a) => a.clip_ids.length === 2 && !a.ripple)) return 'niente elimina'
  await premi('Delete', { shift: true })
  return ultima('remove_clips', (a) => a.ripple === true)
})
await prova('frecce: taglio successivo, spostamento di un fotogramma', async () => {
  await tocca('c1'); await premi('Home'); await premi('ArrowDown'); await premi('m')
  if (!ultima('add_marker', (a) => a.t === 3)) return 'taglio dopo sbagliato'
  await premi('ArrowRight', { alt: true })
  return ultima('move_clips', (a) => Math.abs(a.delta - 1 / 30) < 1e-9)
})
await prova('I e O segnano, Shift+Canc senza selezione estrae', async () => {
  await premi('Escape'); await premi('Home'); await premi('ArrowRight', { shift: true }); await premi('i')
  await premi('ArrowRight', { shift: true }); await premi('o')
  if (!root.querySelector('.ruler .tratto')) return 'tratto invisibile'
  await premi('Delete', { shift: true })
  return ultima('remove_range', (a) => a.start === 1 && a.end === 2 && a.ripple) && !root.querySelector('.ruler .tratto')
})
await prova('in un campo di testo i tasti scrivono', async () => {
  await tocca('c1')
  const campo = W.document.createElement('textarea'); W.document.body.append(campo)
  const e = await premi('c', { ctrl: true }, campo); await premi('Delete', {}, campo); await premi('s', {}, campo)
  campo.remove()
  return ops.length === 0 && !e.defaultPrevented
})
await prova('dopo aver scritto, toccare una clip restituisce i tasti alla timeline', async () => {
  const campo = W.document.createElement('textarea'); W.document.body.append(campo); campo.focus()
  await tocca('c1'); const via = W.document.activeElement !== campo
  campo.remove()
  return via
})
await prova('il cursore dello zoom non ruba lo spazio e la S', async () => {
  const z = root.querySelector('[aria-label="timeline zoom"]')
  await premi('Home'); await premi('ArrowRight', { shift: true }); await premi('s', {}, z)
  return ultima('split_at')
})
await prova('tasto destro: menu con le voci, che eseguono', async () => {
  clip('c3').dispatchEvent(new W.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 50, clientY: 50 }))
  await pausa()
  const voce = [...root.querySelectorAll('.contestuale button')].find((b) => b.textContent.startsWith('Duplicate'))
  if (!voce) return 'menu assente'
  voce.click(); await pausa()
  return ultima('duplicate_clips', (a) => a.clip_ids.join() === 'c3') && !root.querySelector('.contestuale')
})
await prova('marker sul righello, ? apre la guida e i tasti sotto tacciono', async () => {
  if (!root.querySelector('.ruler .marker')) return 'marker assente'
  await premi('?', { shift: true })
  const righe = root.querySelectorAll('.guida-riga').length
  ops.length = 0; await premi('Delete')
  if (ops.length) return 'tasto passato sotto la finestra'
  await premi('Escape')
  return righe > 50 && !root.querySelector('.guida-tasti')
})
await prova('le zone di stacco si attivano solo trascinando una transizione', async () => {
  // sempre attive coprivano i bordi delle clip attaccate: niente trim ne' ripple
  const tl = root.querySelector('.timeline')
  const manda = (tipo, types) => {
    const e = new W.Event(tipo, { bubbles: true }); e.dataTransfer = { types }
    W.document.body.dispatchEvent(e)
  }
  const accesa = () => tl.classList.contains('arriva-transizione')
  const prima = accesa()
  manda('dragstart', ['text/media']); await pausa(); const media = accesa()
  manda('dragstart', ['text/transition']); await pausa(); const trans = accesa()
  manda('dragend', []); await pausa()
  return !prima && !media && trans && !accesa()
})
await prova('Shift+F ferma il fotogramma sotto la testina', async () => {
  await tocca('c1'); await premi('F', { shift: true })
  return ultima('freeze_frame', (a) => a.clip_id === 'c1' && a.duration === 1)
})
await prova('dopo un clic su un pulsante lo spazio e\' del video, dopo Tab del pulsante', async () => {
  const b = root.querySelector('.tabs button'); b.focus()
  b.dispatchEvent(new W.Event('pointerdown', { bubbles: true }))
  const clic = await premi(' ', {}, b)
  await premi(' ', {}, b) // di nuovo in pausa
  await premi('Tab', {}, b)
  const tab = await premi(' ', {}, b)
  b.dispatchEvent(new W.Event('pointerdown', { bubbles: true })); b.blur()
  return clic.defaultPrevented && !tab.defaultPrevented
})
await prova('maniglie di dissolvenza: una modifica al rilascio, Esc annulla', async () => {
  for (const [id, lato, dx] of [['c1', 0, 15], ['c6', 1, -15], ['c2', 0, 10]]) {
    const bordo = clip(id).querySelectorAll('.fade-grip')[lato]
    const dito = (tipo, x) => bordo.dispatchEvent(new W.PointerEvent(tipo, { bubbles: true, clientX: x, pointerId: 1 }))
    const prima = ops.length
    dito('pointerdown', 80)
    dito('pointermove', 80 + dx)
    await pausa()
    if (ops.length !== prima || !clip(id).querySelector('.fade-time')) return false
    if (id === 'c2') await premi('Escape', {}, bordo)
    dito('pointerup', 80 + dx)
    await pausa()
  }
  return ops.length === 2 && ops[0][0] === 'set_fades' && ops[0][1].fade_in > 0 &&
    ops[1][0] === 'set_audio' && ops[1][1].fade_out > 0
})
await prova('Ctrl+Z annulla, Ctrl+Shift+Z ripete', async () => {
  await premi('z', { ctrl: true }); await premi('Z', { ctrl: true, shift: true })
  return ops.map((o) => o[0]).join() === 'undo,redo'
})

if (errori.length) console.log('errori:\n' + [...new Set(errori)].slice(0, 5).join('\n'))
console.log(male || errori.length ? `\n${male} scorciatoie rotte` : '\ntutte le scorciatoie rispondono')
process.exit(male || errori.length ? 1 : 0)
