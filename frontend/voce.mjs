/**
 * Il microfono della chat, montato davvero: registra, trascrive, manda, si
 * annulla, e spegne sempre la spia. Il server e il microfono sono finti.
 *
 *   npm run build && node voce.mjs
 */
import { readdirSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { JSDOM } from 'jsdom'

const STATE = {
  path: 'C:/tmp/p.json', revision: 'r1', presets: [], transitions: [], effects: [],
  system: { ffmpeg: 'finto', encoders: {}, hw: [] },
  chat: { ok: true, model: 'test-one', provider: 'codex', nome: 'Codex', modelli: [], providers: [] },
  project: { name: 'prova', duration: 0, media: [], tracks: [], markers: [],
    settings: { resolution: '1920x1080', fps: 30, sample_rate: 48000, background: 'black' },
    master: { loudnorm: { enabled: false }, effects: [], volume: 1 } },
}
const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
  url: 'http://localhost:8765/', pretendToBeVisual: true })
const errori = []
dom.virtualConsole.on('jsdomError', (e) => errori.push(String(e)))
for (const k of ['window', 'document', 'HTMLElement', 'Node', 'Element', 'Event', 'CustomEvent', 'MouseEvent',
  'KeyboardEvent', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'DOMParser',
  'MutationObserver', 'DocumentFragment', 'Text', 'Range', 'CSS', 'FormData', 'Blob', 'navigator', 'location']) {
  Object.defineProperty(globalThis, k, { value: dom.window[k], configurable: true, writable: true })
}
globalThis.self = dom.window
globalThis.WebSocket = class { close() {} }
globalThis.ResizeObserver = class { observe() {} disconnect() {} }
dom.window.Element.prototype.scrollIntoView = () => {}
globalThis.localStorage = { _d: {}, getItem(k) { return this._d[k] ?? null }, setItem(k, v) { this._d[k] = String(v) } }

// microfono finto
let accese = 0
let nega = null
Object.defineProperty(dom.window.navigator, 'mediaDevices', { configurable: true, value: {
  getUserMedia: async () => {
    if (nega) throw Object.assign(new Error('no'), { name: nega })
    accese++
    return { getTracks: () => [{ stop: () => { accese-- } }] }
  } } })
globalThis.MediaRecorder = class {
  constructor() { this.state = 'inactive'; this.mimeType = 'audio/webm' }
  start() { this.state = 'recording' }
  stop() { this.state = 'inactive'; setTimeout(() => { this.ondataavailable({ data: new dom.window.Blob(['voce']) }); this.onstop() }) }
}
let testo = 'taglia la prima clip'
let senza = false
const mandati = []
const trascritte = []
const rispondi = (v, status = 200) => ({ ok: status < 400, status, statusText: '', json: async () => v })
globalThis.fetch = async (url, opts = {}) => {
  const path = String(url).split('?')[0]
  if (path === '/api/state') return rispondi(STATE)
  if (path === '/api/llm') return rispondi(STATE.chat)
  if (path === '/api/chat/storia') return rispondi({ vista: [] })
  if (path === '/api/dettatura/prepara') {
    return senza ? rispondi({ detail: 'faster-whisper not installed' }, 400) : rispondi({ disponibile: true })
  }
  if (path === '/api/dettatura' && opts.method === 'POST') {
    trascritte.push([opts.body.get('file')?.size, opts.body.get('lingue')])
    return rispondi({ testo, lingua: 'it' })
  }
  if (path === '/api/chat') {
    mandati.push(JSON.parse(opts.body).message)
    return { ok: true, status: 200, body: { getReader: () => ({ read: async () => ({ done: true }) }) } }
  }
  return rispondi({ result: {}, project: STATE.project, revision: 'r1' })
}

const bundle = readdirSync('dist/assets').find((f) => f.endsWith('.js'))
await import(pathToFileURL(`dist/assets/${bundle}`).href)
const W = dom.window
const root = W.document.getElementById('root')
const pausa = (ms = 40) => new Promise((r) => setTimeout(r, ms))
const mic = () => root.querySelector('.chatbar button.mic')
for (let i = 0; i < 200 && !mic(); i++) await pausa()
if (!mic()) { console.log('FAIL: il pulsante del microfono non c\'e\'', errori.slice(0, 3)); process.exit(1) }
const area = () => root.querySelector('.chat textarea')
const clic = async (el) => { el.dispatchEvent(new W.MouseEvent('click', { bubbles: true })); await pausa() }
const tasto = async (key) => { area().dispatchEvent(new W.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); await pausa(80) }
const scrivi = async (v) => {
  Object.getOwnPropertyDescriptor(W.HTMLTextAreaElement.prototype, 'value').set.call(area(), v)
  area().dispatchEvent(new W.Event('input', { bubbles: true })); await pausa()
}
const parla = async () => { await clic(mic()); await pausa(420) }

let male = 0
const prova = async (nome, fn) => {
  let esito
  try { esito = await fn() } catch (e) { esito = e.stack }
  if (esito === true && accese !== 0) esito = 'microfono rimasto acceso'
  if (esito === true) console.log('ok   ' + nome)
  else { male++; console.log(`FAIL ${nome}: ${esito}`) }
}

await prova('mic, parla, mic: il testo va nella casella e non parte', async () => {
  await scrivi('intanto')
  await parla()
  if (!root.querySelector('.ascolto') || accese !== 1) return 'non ascolta'
  await clic(mic()); await pausa(80)
  return area().value === 'intanto taglia la prima clip' && mandati.length === 0 && trascritte[0][0] === 4 && !!trascritte[0][1]
})
await prova('Invio mentre si parla: finisce la frase e manda', async () => {
  await scrivi('')
  testo = 'metti un titolo'
  await parla(); await tasto('Enter')
  await pausa(80)
  return (mandati.join() === 'metti un titolo' && area().value === '') || `mandati: ${mandati}`
})
await prova('Esc butta la registrazione', async () => {
  const n = trascritte.length
  await parla(); await tasto('Escape')
  return trascritte.length === n && !root.querySelector('.ascolto') && area().value === ''
})
await prova('un doppio clic per sbaglio non trascrive niente', async () => {
  const n = trascritte.length
  await clic(mic()); await clic(mic())
  return trascritte.length === n && !root.querySelector('.ascolto')
})
await prova('permesso negato: dice cosa fare', async () => {
  nega = 'NotAllowedError'
  await clic(mic())
  nega = null
  return /blocked the microphone/.test(W.document.body.textContent) && !root.querySelector('.ascolto')
})
await prova('senza faster-whisper lo dice subito e si ferma', async () => {
  senza = true
  await clic(mic()); await pausa(60)
  senza = false
  return /faster-whisper not installed/.test(W.document.body.textContent) && !root.querySelector('.ascolto')
})

if (errori.length) console.log('errori:\n' + [...new Set(errori)].slice(0, 5).join('\n'))
console.log(male || errori.length ? '\nil microfono non va' : '\nil microfono va')
process.exit(male || errori.length ? 1 : 0)
