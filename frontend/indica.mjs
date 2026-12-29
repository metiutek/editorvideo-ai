/**
 * Indicare le cose sul video e parlarne con l'assistente; scegliere guardando:
 * colori dalla palette, font dalle parole del titolo, equalizzatore dalle onde.
 * Sull'interfaccia vera, con un server finto.
 *
 *   npm run build && node indica.mjs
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
STATE.chat = { ok: true, model: 'test-one', provider: 'codex', nome: 'Codex', modelli: [], providers: [] }
STATE.effects.push({ name: 'eq', kind: 'audio', label: 'EQ', desc: '', params: [] })
STATE.effects.push({ name: 'chromakey', kind: 'video', label: 'Chroma key', desc: '', params: [{ name: 'color', default: 'green', type: 'color', choices: [] }, { name: 'similarity', default: 0.2, type: 'number', min: 0.01, max: 1, choices: [] }, { name: 'shrink', default: 0, type: 'number', min: -10, max: 10, choices: [] }] })
STATE.effects.push({ name: 'eqparam', kind: 'audio', label: 'Parametric equaliser', desc: '', params: [{ name: 'bands', default: [], type: 'bands', animatable: false, choices: [], desc: '' }] },
  { name: 'compressor', kind: 'audio', label: 'Compressor', desc: '', params: [{ name: 'threshold', default: -18, type: 'number', min: -60, max: 0, choices: [] }, { name: 'ratio', default: 3, type: 'number', min: 1, max: 20, choices: [] }] },
  { name: 'highpass', kind: 'audio', label: 'High-pass', desc: '', params: [{ name: 'freq', default: 80, type: 'number', min: 10, max: 2000, choices: [] }] })
Object.assign(STATE.project.tracks[1].clips[0], { effects: [
  { i: 0, type: 'eqparam', enabled: true, params: { bands: [{ type: 'peak', freq: 3000, gain: 4, q: 1, on: true }] } }, { i: 1, type: 'compressor', enabled: true, params: {} },
  { i: 2, type: 'highpass', enabled: true, params: {} }] })
const CARATTERI = {
  famiglie: [{ famiglia: 'Montserrat', categoria: 'bold', origine: 'vedit', stili: [{ nome: 'Montserrat Bold', stile: 'Bold', peso: 700, corsivo: false, id: 'aa' }, { nome: 'Montserrat Black', stile: 'Black', peso: 900, corsivo: false, id: 'ab' }] },
    { famiglia: 'Caveat', categoria: 'handwritten', origine: 'vedit', stili: [{ nome: 'Caveat', stile: 'SemiBold', peso: 600, corsivo: false, id: 'ac' }] }],
  preferenze: { predefinito: 'Montserrat Bold', preferiti: [], recenti: [] },
  stili: [{ id: 'pop', nome: 'Caption pop', campi: { font: 'Montserrat Black', color: '#ffffff', border_width: 6, shadow_x: 0, shadow_y: 0, box: false, box_padding: 20 } }],
}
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
dom.window.Element.prototype.scrollIntoView = () => {}
globalThis.localStorage = {
  _d: {},
  getItem(k) { return this._d[k] ?? null }, setItem(k, v) { this._d[k] = String(v) },
}
const ops = []
const onde = []      // richieste del suono prima e dopo un effetto
const barre = {}     // colore -> altezza dell'ultima barra disegnata
const profili = {}   // colore -> il punto piu' alto dello spettro disegnato
let rifiuta = 0      // stato con cui rispondere a /api/onde al posto del suono
dom.window.HTMLCanvasElement.prototype.getContext = () => ({ fillStyle: '', clearRect() {}, moveTo() {}, stroke() {}, setLineDash() {}, closePath() {}, fillText() {},
  quadraticCurveTo(x, y) { this.cima = Math.min(this.cima, y) }, beginPath() { this.cima = 1e9 }, lineTo() {}, fill() { profili[this.fillStyle] = this.cima },
  fillRect(x, y, w, h) { barre[this.fillStyle] = h } })
const mandati = []   // messaggi arrivati all'assistente
const fine = []      // in che ordine finiscono, non solo in che ordine partono
let lento = 0
const PACCO = { vedit: 'clips', media: [], clips: [{ kind: 'video', layer: 0, clip: { id: 'c1', type: 'media', start: 0, duration: 3 } }] }
globalThis.fetch = async (url, opts) => {
  const path = String(url).split('?')[0]
  let result = {}
  if (path === '/api/llm') return { ok: true, status: 200, json: async () => STATE.chat }
  if (path === '/api/fonts') return { ok: true, status: 200, json: async () => CARATTERI }
  if (path === '/api/onde') {
    onde.push(JSON.parse(opts.body))
    if (rifiuta) return { ok: false, status: rifiuta, statusText: 'Method Not Allowed', json: async () => ({}) }
    const l = (v) => btoa(String.fromCharCode(...Array(500).fill(v)))
    return { ok: true, status: 200, json: async () => ({ da: 0, passo: 0.01, fondo: -60, n: 500, prima: l(230), dopo: l(170),
      spettro: { passo: 1 / 30, bande: 72, fondo: -90, prima: btoa(String.fromCharCode(...Array(72 * 150).fill(150))), dopo: btoa(String.fromCharCode(...Array(72 * 150).fill(100))) } }) }
  }
  if (path === '/api/chat/storia') return { ok: true, status: 200, json: async () => ({ vista: [] }) }
  if (path === '/api/chat') {
    mandati.push(JSON.parse(opts.body))
    return { ok: true, status: 200, body: { getReader: () => ({ read: async () => ({ done: true }) }) } }
  }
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


// jsdom non impagina: il quadro 1920x1080 sta in 640x360, quindi 1 px a schermo = 3 di progetto
const K = 3
const g = () => root.querySelector('.gizmo')
const punta = async (su, tipo, x, y, m = {}) => {
  su.dispatchEvent(new W.MouseEvent(tipo, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons: 1, ...m }))
  await pausa(20)
}
const trascina = async (su, da, a, m = {}) => {
  await punta(su, 'pointerdown', ...da, m)
  await punta(W, 'pointermove', (da[0] + a[0]) / 2, (da[1] + a[1]) / 2, m)
  await punta(W, 'pointermove', ...a, m)
  await punta(W, 'pointerup', ...a, m)
  await pausa()
}
const vaiA = async (n) => { await premi('Home'); for (let i = 0; i < n; i++) await premi('ArrowRight', { shift: true }) }
const bottone = (dove, testo) => [...root.querySelectorAll(`${dove} button`)].find((b) => b.textContent.trim().startsWith(testo))


const scriviIn = async (el, v) => {
  Object.getOwnPropertyDescriptor(W.HTMLTextAreaElement.prototype, 'value').set.call(el, v)
  el.dispatchEvent(new W.Event('input', { bubbles: true })); await pausa()
}
const click = async (el) => { el.dispatchEvent(new W.MouseEvent('click', { bubbles: true })); await pausa() }
const segni = () => [...root.querySelectorAll('.livesopra .segno')]
const nota = () => root.querySelector('.segno-nota textarea')
const pastiglie = () => [...root.querySelectorAll('.chatfoot .rif')].map((x) => x.textContent)

await prova('un titolo scelto si chiede li sopra, gia indicato', async () => {
  await vaiA(12)
  await punta(g(), 'pointerdown', 320, 180); await punta(W, 'pointerup', 320, 180)
  const b = root.querySelector('.g-chiedi button')
  if (!b) return 'niente pulsante accanto all elemento'
  await click(b)
  const casella = root.querySelector('.g-chiedi textarea')
  if (W.document.activeElement !== casella) return 'la casella non ha il fuoco'
  await scriviIn(casella, 'fallo giallo')
  await premi('Enter', {}, casella); await pausa(80)
  const m = mandati.at(-1)
  return (m?.message === 'fallo giallo' && m.refs.length === 1 && m.refs[0].elemento === true && m.refs[0].id === 'c5'
    && m.refs[0].dt === 0 && ops.length === 0 && !root.querySelector('.g-chiedi.aperto')) || JSON.stringify(mandati)
})
await prova('su una ripresa conta il punto premuto, e indicarlo non la sposta', async () => {
  await premi('Escape'); await vaiA(1)
  await punta(g(), 'pointerdown', 160, 90); await punta(W, 'pointerup', 160, 90)
  await premi('a')
  const casella = root.querySelector('.g-chiedi textarea')
  if (!casella) return 'A non apre la domanda'
  await trascina(g(), [480, 270], [500, 280])
  if (ops.length) return 'la ripresa si e spostata'
  await scriviIn(root.querySelector('.g-chiedi textarea'), 'cancella questo')
  await premi('Enter', {}, root.querySelector('.g-chiedi textarea')); await pausa(80)
  const r = mandati.at(-1).refs[0]
  return (r.kind === 'point' && r.id === 'c1' && r.dt === 1 && r.x === 0.75 && r.y === 0.75) || JSON.stringify(r)
})
await prova('P: un clic mette un punto, trascinando un riquadro, ognuno con la sua nota', async () => {
  await premi('Escape'); await premi('p')
  const piano = () => root.querySelector('.segni-piano')
  if (!piano()) return 'niente piano'
  await trascina(piano(), [64, 36], [65, 36])
  if (!nota()) return 'niente nota sul punto'
  await scriviIn(nota(), 'via il palo'); await premi('Enter', {}, nota())
  await trascina(piano(), [320, 180], [480, 270])
  await scriviIn(nota(), 'piu luce'); await premi('Enter', {}, nota())
  if (nota()) return 'la nota resta aperta'
  const n = segni().length, t = [...root.querySelectorAll('.clip-segno')].length
  return (n === 2 && t === 2 && ops.length === 0 && pastiglie().join('|') === '1via il palo|2piu luce') || `${n} ${t} ${pastiglie()}`
})
await prova('i segni stanno sul loro istante e restano se si ricarica', async () => {
  await premi('ArrowRight', { shift: true })
  if (segni().length) return 'visibili anche dopo'
  const s = JSON.parse(localStorage.getItem('vedit.segni'))
  if (s.path !== STATE.path || s.refs.length !== 2 || s.refs[1].w !== 0.25) return JSON.stringify(s)
  await click(root.querySelector('.clip-segno'))
  return segni().length === 2 || 'il segno in timeline non riporta li'
})
await prova('Esc su un segno appena messo lo toglie, Esc di nuovo chiude', async () => {
  const piano = root.querySelector('.segni-piano')
  if (!piano) return 'il modo si e chiuso da solo'
  await trascina(piano, [200, 200], [200, 200])
  await premi('Escape', {}, nota())
  if (segni().length !== 2) return 'il segno vuoto resta'
  await premi('Escape')
  return !root.querySelector('.segni-piano') && segni().length === 2
})
await prova('Send: parte un messaggio solo con tutte le note, senza scrivere altro', async () => {
  await premi('p')
  await click([...root.querySelectorAll('.barra-segni button')].find((b) => b.textContent === 'Send')); await pausa(80)
  const m = mandati.at(-1)
  return (m.message === '' && m.refs.map((r) => r.nota).join('|') === 'via il palo|piu luce' && !segni().length && !root.querySelector('.barra-segni')) || JSON.stringify(m)
})

const scheda = async (nome) => { await click([...root.querySelectorAll('.schede-clip button')].find((b) => b.textContent.startsWith(nome))); await pausa() }
await prova('il colore del titolo si sceglie dalla palette, non a parole', async () => {
  await vaiA(12); await premi('Escape')
  await punta(g(), 'pointerdown', 320, 180); await punta(W, 'pointerup', 320, 180)
  bottone('.tabs', 'Inspector').click(); await pausa()
  const campo = root.querySelector('.inspector .tinta-campo')
  if (!campo) return 'niente campo colore'
  await click(campo)
  const p = W.document.querySelector('.palette')
  if (!p || p.querySelectorAll('.palette-riga.tutti button').length !== 72) return 'niente palette'
  if (p.querySelector('.palette-riga button').title !== '#ffffff') return 'non parte dai colori del video'
  await click(p.querySelectorAll('.palette-riga.tutti button')[40])
  return ultima('set_text', (a) => a.clip_id === 'c5' && /^#[0-9a-f]{6}$/.test(a.color)) && !W.document.querySelector('.palette')
})
await prova('lo spettro scrive una volta sola, alla fine; Esc chiude solo la palette', async () => {
  await click(root.querySelector('.inspector .tinta-campo'))
  const s = W.document.querySelector('.palette input[type=color]')
  for (const c of ['#112233', '#223344', '#334455']) { s.value = c; s.dispatchEvent(new W.Event('input', { bubbles: true })); await pausa(10) }
  if (ops.length) return 'scrive a ogni movimento'
  s.dispatchEvent(new W.Event('change', { bubbles: true })); await pausa()
  if (ops.length !== 1 || ops[0][1].color !== '#334455') return 'non salva'
  await premi('Escape')
  return !W.document.querySelector('.palette') && scelte() === 'c5'
})

await prova('il font si sceglie leggendo il proprio titolo, e passandoci sopra si prova', async () => {
  await click(root.querySelector('.font-campo'))
  const righe = () => [...W.document.querySelectorAll('.font-riga')]
  if (righe().length !== 2 || righe()[0].querySelector('.scritta').textContent !== 'Ciao') return `righe ${righe().map((x) => x.textContent)}`
  righe()[1].dispatchEvent(new W.MouseEvent('mouseover', { bubbles: true })); await pausa()
  if (ops.length) return 'provare scrive nel progetto'
  if (!root.querySelector('.livetext span').style.fontFamily.includes('vf-ac')) return 'il monitor non lo prova'
  await click([...W.document.querySelectorAll('.font-categorie button')].find((b) => b.textContent === 'Handwritten'))
  if (righe().length !== 1) return 'la categoria non filtra'
  await click(righe()[0].querySelector('.font-nome'))
  if (!ultima('set_text', (a) => a.font === 'Caveat') || ops.length !== 1) return 'non lo applica'
  await premi('Escape')
  return !W.document.querySelector('.fonti') && scelte() === 'c5' && root.querySelector('.livetext span').style.fontFamily.includes('Arial')
})
await prova('uno stile di titolo e un clic solo', async () => {
  await click(root.querySelector('.look button'))
  return ultima('set_text', (a) => a.look === 'pop') && ops.length === 1
})
await prova('equalizzatore: si trascina il punto sulle onde, una scrittura alla fine', async () => {
  await premi('Escape'); await tocca('c6'); await pausa(60)
  await scheda('Effects'); await click(root.querySelectorAll('.effect-nome')[0])
  const graf = () => root.querySelector('.eqgrafico')
  if (!root.querySelector('.grafico-suono canvas') || root.querySelectorAll('.grafico-suono').length !== 1) return 'le onde non stanno nel grafico'
  const mie = onde.filter((o) => o.indice === 0)
  if (mie[0]?.durata !== 6 || mie.at(-1).durata !== 30) return `prima il pezzo sotto la testina: ${JSON.stringify(mie)}`
  if (!(profili['#7b8594'] < profili['#e8833a'])) return `spettro ${JSON.stringify(profili)}`
  const vera = profili['#e8833a']
  const punti = () => [...graf().querySelectorAll('.eqpunto')]
  await punta(punti()[0], 'pointerdown', 400, 100)
  await punta(W, 'pointermove', 360, 120); await punta(W, 'pointermove', 320, 90)
  await pausa(60)
  if (ops.length) return 'scrive mentre si trascina'
  if (!(profili['#e8833a'] < vera)) return 'lo spettro non segue la curva mentre si trascina'
  await punta(W, 'pointerup', 320, 90); await pausa()
  const b = ops.at(-1)?.[1].params.bands[0]
  if (ops.length !== 1 || b.freq !== 632 || Math.abs(b.gain - 10.1) > 0.05) return JSON.stringify(b)
  graf().dispatchEvent(new W.MouseEvent('dblclick', { bubbles: true, clientX: 100, clientY: 180 })); await pausa()
  if (ops.at(-1)[1].params.bands.length !== 2) return 'doppio clic non aggiunge'
  punti()[0].dispatchEvent(new W.MouseEvent('dblclick', { bubbles: true })); await pausa()
  return ops.at(-1)[1].params.bands.length === 0 || 'doppio clic non toglie'
})
await prova('compressore: la soglia si trascina sulla curva', async () => {
  await click(root.querySelectorAll('.effect-nome')[1])
  const p = root.querySelector('.dinamica .eqpunto.pieno')
  await trascina(p, [400, 100], [320, 180])
  return ops.length === 1 && ultima('update_effect', (a) => a.index === 1 && a.params.threshold === -30)
})
await prova('compressore: si vede il suono vero prima e dopo, con i livelli', async () => {
  await pausa(80)
  if (!onde.some((o) => o.dove === 'c6' && o.indice === 1) || !onde.some((o) => o.dove === 'c6' && o.indice === 0)) return JSON.stringify(onde)
  if (!(barre['#7b8594'] > barre['#e8833a'] && barre['#e8833a'] > 0)) return `barre ${JSON.stringify(barre)}`
  return root.querySelector('[data-n=in]').textContent === '-6' && root.querySelector('[data-n=gr]').textContent === '-14.1'
    || root.querySelector('.misure-dinamica').textContent
})
await prova('compressore: tirando la riga della soglia, l onda cambia mentre si trascina', async () => {
  const riga = root.querySelector('.eqsoglia'), ferma = barre['#e8833a']
  await punta(riga, 'pointerdown', 100, 108); await punta(W, 'pointermove', 100, 348); await pausa(60)
  if (ops.length) return 'scrive mentre si trascina'
  if (barre['#e8833a'] === ferma) return 'l onda non si muove'
  await punta(W, 'pointerup', 100, 348); await pausa()
  return ops.length === 1 && ultima('update_effect', (a) => a.index === 1 && a.params.threshold === -58) || JSON.stringify(ops)
})
await prova('ogni effetto audio ha il suono nel grafico: passa-alto con la frequenza da tirare, spettro o onda', async () => {
  await click(root.querySelectorAll('.effect-nome')[2])
  if (!root.querySelector('.grafico-suono canvas') || !root.querySelector('.eqfreq')) return 'niente grafico'
  await trascina(root.querySelector('.eqfreq'), [100, 100], [320, 100])
  if (!(ops.length === 1 && ultima('update_effect', (a) => a.index === 2 && a.params.freq === 632))) return JSON.stringify(ops)
  await click([...root.querySelectorAll('.effect .segmento button')].find((b) => b.textContent === 'Wave'))
  return !!root.querySelector('.solo-onda canvas') && !root.querySelector('.eqfreq')
})
await prova('se il server e piu vecchio della pagina lo dice, non aspetta per sempre', async () => {
  rifiuta = 405
  await click(root.querySelectorAll('.effect-nome')[1]); await pausa(60)
  const x = root.querySelector('.suono-errore')?.textContent || ''
  rifiuta = 0
  return x.includes('open it again') && !root.querySelector('.suono-attesa') || root.querySelector('.grafico-suono')?.textContent
})

await prova('chiave: un clic la mette gia regolata, col contagocce si indica il colore, la maschera si guarda', async () => {
  await vaiA(0); await premi('Escape'); await tocca('c1'); await pausa(60)
  await scheda('Effects')
  await click(root.querySelector('.aggiungi-fx'))
  await click([...root.querySelectorAll('.fxcard')].find((b) => b.textContent === 'Chroma key'))
  if (ops.length !== 1 || !ultima('auto_key', (a) => a.clip_id === 'c1' && a.effect === 'chromakey')) return 'non si regola da sola'
  STATE.project = JSON.parse(JSON.stringify(STATE.project))
  STATE.project.tracks[0].clips[0].effects = [{ i: 0, type: 'chromakey', enabled: true, params: {} }]
  await premi('n'); await premi('z', { ctrl: true }); await pausa(60)
  ops.length = 0
  const comando = (n) => bottone('.chiave', n)
  await click(comando('Matte'))
  if (!root.querySelector('.badge.prova')?.textContent.startsWith('Matte')) return 'niente maschera'
  await click(comando('Pick'))
  const vetro = root.querySelector('.prendi-colore')
  if (!vetro) return 'niente contagocce'
  vetro.dispatchEvent(new W.MouseEvent('click', { bubbles: true, clientX: 160, clientY: 270 })); await pausa(60)
  if (ops.length !== 1 || !ultima('auto_key', (a) => a.index === 0 && Math.abs(a.point[0] - 0.25) < 0.01 && Math.abs(a.point[1] - 0.75) < 0.01)) return 'punto sbagliato'
  if (root.querySelector('.prendi-colore')) return 'il contagocce resta acceso'
  await click(comando('Pick')); await premi('Escape')
  return !root.querySelector('.prendi-colore') && ops.length === 1
})

await prova('chiave senza niente di scelto: va sulla clip sotto la testina, non su tutto il video', async () => {
  await vaiA(0); await premi('Escape'); await premi('Escape')
  if (scelte()) return 'resta scelta una clip'
  await click([...root.querySelectorAll('.tabs button')].find((b) => b.textContent.trim() === 'Effects')); await pausa(60)
  const voce = [...root.querySelectorAll('.preset')].find((b) => b.textContent.startsWith('Chroma key'))
  if (!voce) return 'niente Chroma key nel browser'
  ops.length = 0
  await click(voce)
  return ops.length === 1 && ultima('auto_key', (x) => x.clip_id === 'c1') && scelte() === 'c1'
})

if (errori.length) console.log('errori:\n' + [...new Set(errori)].slice(0, 5).join('\n'))
console.log(male || errori.length ? `\n${male} prove fallite` : '\nindicazioni, colori, font ed equalizzatore rispondono')
process.exit(male || errori.length ? 1 : 0)
