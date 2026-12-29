/**
 * Le mani sull'interfaccia vera: prendere gli elementi sul monitor, i marker
 * sul righello, le pagine. Ogni gesto deve arrivare al server come una sola
 * operazione, con i numeri giusti.
 *
 *   npm run build && node mani.mjs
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
STATE.effects.push({ name: 'fx2', kind: 'video', label: 'Secondo', desc: '', params: [] })
STATE.effects.push({ name: 'eq', kind: 'audio', label: 'EQ', desc: '', params: [] })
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
  _d: {},
  getItem(k) { return this._d[k] ?? null }, setItem(k, v) { this._d[k] = String(v) },
}
const rete = []      // le chiamate che non sono operazioni sul progetto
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
  if (opts?.method === 'DELETE') rete.push(String(url))
  if (path === '/api/browse') return { ok: true, status: 200, json: async () => ({ path: 'C:/v', parent: 'C:/', dirs: [], files: ['vecchio.json', 'vecchio.chat.json'].map((name) => ({ name, path: `C:/v/${name}`, size: 1e5 })) }) }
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

await prova('il monitor ha il riquadro anche in diretta', async () => { await vaiA(12.0); return !!g() || 'nessun riquadro' })
await prova('un clic sul testo lo seleziona senza cambiarlo', async () => {
  await punta(g(), 'pointerdown', 320, 180); await punta(W, 'pointerup', 320, 180)
  return scelte() === 'c5' && ops.length === 0
})
await prova('trascinare il testo lo sposta: una operazione sola, in pixel di progetto', async () => {
  await trascina(g(), [320, 180], [420, 230], { ctrlKey: true })
  return ops.length === 1 && ultima('set_transform', (a) => a.clip_id === 'c5' && Math.abs(a.x - 100 * K) < 1 && Math.abs(a.y - 50 * K) < 1)
})
await prova('Shift tiene lo spostamento dritto', async () => {
  await trascina(g(), [320, 180], [420, 190], { shiftKey: true, ctrlKey: true })
  return ultima('set_transform', (a) => Math.abs(a.x - 100 * K) < 1 && !a.y)
})
await prova('un angolo cambia il corpo del testo, non la scala', async () => {
  const br = g().querySelector('.br')
  if (!br) return 'niente maniglie'
  await trascina(br, [400, 220], [360, 200], { ctrlKey: true })
  const op = ops.find((o) => o[0] === 'set_text')
  return !!op && op[1].font_size < 64 && !ops.some((o) => o[1].scale !== undefined && o[1].scale !== 1)
})
await prova('il pomello ruota', async () => {
  await trascina(g().querySelector('.g-gira'), [320, 100], [420, 180], { ctrlKey: true })
  return ultima('set_transform', (a) => Math.abs(a.rotation) > 10)
})
await prova('Esc a meta gesto non cambia niente', async () => {
  await punta(g(), 'pointerdown', 320, 180); await punta(W, 'pointermove', 400, 200)
  await premi('Escape'); await punta(W, 'pointerup', 400, 200)
  return ops.length === 0
})
await prova('doppio clic: si riscrive sul posto e si salva', async () => {
  await punta(g(), 'dblclick', 320, 180)
  const campo = root.querySelector('.g-testo')
  if (!campo) return 'niente campo'
  Object.getOwnPropertyDescriptor(W.HTMLTextAreaElement.prototype, 'value').set.call(campo, 'Nuovo titolo')
  campo.dispatchEvent(new W.Event('input', { bubbles: true })); await pausa()
  await premi('Enter', { ctrl: true }, campo)
  return ops.filter((o) => o[0] === 'set_text').length === 1 && ultima('set_text', (a) => a.text === 'Nuovo titolo') && !root.querySelector('.g-testo')
})
await prova('la ripresa a tutto quadro non si sposta al primo tocco', async () => {
  await premi('Escape'); await vaiA(1)
  await trascina(g(), [100, 100], [200, 150])
  return ops.length === 0 && scelte() === 'c1'
})

await prova('marker: trascinarlo lo sposta, un clic porta li la testina', async () => {
  const m = root.querySelector('.ruler .marker')
  await trascina(m, [200, 5], [260, 5], { altKey: true })
  if (!ultima('set_marker', (a) => a.marker_id === 'k1' && a.t > 4)) return 'non spostato'
  ops.length = 0
  await punta(root.querySelector('.ruler .marker'), 'pointerdown', 200, 5); await punta(W, 'pointerup', 200, 5)
  await premi('m')
  // la testina e' sul marker: M ne apre la nota invece di metterne un altro
  return ops.length === 0 && root.querySelectorAll('.dialog .mk-colori button').length === 7
})
await prova('marker: colore e durata dalla finestra', async () => {
  root.querySelector('.dialog .mk-colori button[title=Red]').click(); await pausa()
  bottone('.dialog', 'Save').click(); await pausa()
  return ultima('set_marker', (a) => a.color === '#E5534B' && a.duration === 0 && a.note === 'nota')
})
await prova('marker: elenco a sinistra', async () => {
  bottone('.tabs', 'Markers').click(); await pausa()
  const riga = root.querySelector('.mk-riga')
  if (!riga) return 'elenco vuoto'
  riga.querySelector('.danger').click(); await pausa()
  return ultima('remove_marker', (a) => a.marker_id === 'k1')
})

const pagina = async (nome) => { bottone('.pagine', nome).click(); await pausa(60) }
const schede = () => [...root.querySelectorAll('.tabs')].map((t) => t.textContent).join('|')
const piste = () => root.querySelectorAll('.timeline .clip').length
await prova('pagina Audio: mixer, effetti audio, tracce che suonano', async () => {
  await pagina('Audio')
  const testo = root.querySelector('.effetti')?.textContent || ''
  if (testo.includes('Transitions') || !root.querySelector('.effetti .preset[data-voce="effect:audio:eq"]')) return 'cartelle sbagliate'
  return schede().includes('Mixer') && !schede().includes('Scopes') && !!clip('c6')
})
await prova('pagina Effects: niente tracce audio, "All tracks" le riporta', async () => {
  await pagina('Effects')
  if (!root.querySelector('.nodi')) return 'non si apre sui nodi'
  bottone('.segmento', 'Timeline').click(); await pausa()
  if (clip('c6') || !clip('c1')) return 'tracce sbagliate'
  bottone('.app, body, #root', 'All tracks')?.click(); await pausa()
  const ok = !!clip('c6')
  bottone('#root', 'All tracks')?.click(); await pausa()
  return ok || 'non tornano'
})
// i nodi: c1 con due effetti sotto la testina, un titolo sopra
const cambiaProgetto = async (fn) => {
  STATE.project = JSON.parse(JSON.stringify(STATE.project)); fn(STATE.project)
  await premi('n'); await premi('z', { ctrl: true })     // qualunque operazione riporta il documento
  ops.length = 0
}
const nodo = (id) => root.querySelector(`[data-nodo="${id}"]`)
/** Il centro di un filo, in pixel di schermo. */
const filo = (n) => {
  const [, x, y, z] = /translate\((.+)px, (.+)px\) scale\((.+)\)/.exec(root.querySelector('.nodi-piano').style.transform).map(Number)
  const b = root.querySelectorAll('.nodi-piu')[n].style
  return [x + parseFloat(b.left) * z, y + parseFloat(b.top) * z]
}
await prova('nodi: la catena sotto la testina, ognuno con la sua immagine', async () => {
  await vaiA(0); bottone('.segmento', 'Nodes').click()
  await cambiaProgetto((p) => {
    p.tracks[0].clips[0].effects = [{ i: 0, type: 'color', enabled: true, params: {} }, { i: 1, type: 'fx2', enabled: true, params: {} }]
  })
  const nomi = [...root.querySelectorAll('.nodo')].map((n) => n.dataset.nodo).join()
  return nomi === 's:c1,e:c1:0,e:c1:1,t:c1,uscita' || nomi
})
await prova('nodi: un clic sceglie il nodo e l inspector mostra solo quello', async () => {
  await punta(nodo('e:c1:1'), 'pointerdown', 10, 10); await punta(W, 'pointerup', 10, 10); await pausa()
  const carte = [...root.querySelectorAll('.inspector .effect')]
  return ops.length === 0 && carte.length === 1 && carte[0].textContent.includes('Secondo') && !!carte[0].querySelector('.dosaggio')
})
await prova('nodi: la maschera nasce da un clic', async () => {
  bottone('.maschere', 'Ellipse').click(); await pausa()
  return ops.length === 1 && ultima('update_effect', (a) => a.clip_id === 'c1' && a.index === 1 && a.mask.shape === 'ellipse' && a.mask.w === 768)
})
await prova('nodi: trascinato su un altro filo cambia posto', async () => {
  await trascina(nodo('e:c1:1'), [300, 300], filo(0))
  return ops.length === 1 && ultima('move_effect', (a) => a.clip_id === 'c1' && a.index === 1 && a.to === 0)
})
await prova('nodi: V mostra quel passo sul monitor, Canc toglie solo il nodo', async () => {
  await punta(nodo('e:c1:0'), 'pointerdown', 10, 10); await punta(W, 'pointerup', 10, 10)
  await premi('v')
  if (!root.querySelector('.badge.prova')?.textContent.includes('Correzione')) return 'niente vista'
  await premi('v')
  if (root.querySelector('.badge.prova')) return 'non torna al finale'
  await premi('Delete')
  return ops.length === 1 && ultima('remove_effect', (a) => a.clip_id === 'c1' && a.index === 0)
})
await prova('nodi: "+" sul filo aggiunge proprio li', async () => {
  root.querySelectorAll('.nodi-piu')[1].click(); await pausa()
  const voce = root.querySelector('.nodi-cerca .fxcard')
  if (!voce) return 'niente elenco'
  voce.click(); await pausa()
  return ops.length === 1 && ultima('add_effect', (a) => a.clip_id === 'c1' && a.index === 1)
})
await prova('nodi: un effetto dal browser va dopo il nodo scelto', async () => {
  await punta(nodo('s:c1'), 'pointerdown', 10, 10); await punta(W, 'pointerup', 10, 10); await pausa()
  root.querySelector('.effetti .preset[data-voce^="effect"]').click(); await pausa()
  return ops.length === 1 && ultima('add_effect', (a) => a.clip_id === 'c1' && a.index === 0)
})
await prova('nodi: la maschera si tira sul monitor', async () => {
  await cambiaProgetto((p) => { p.tracks[0].clips[0].effects[0].mask = { shape: 'ellipse', x: 600, y: 300, w: 600, h: 300, feather: 0.3, invert: false } })
  const a = g()?.querySelector('.g-area')
  if (!a) return 'niente area'
  await trascina(a, [300, 150], [330, 160])
  return ops.length === 1 && ultima('update_effect', (x) => x.index === 0 && x.mask.x === 690 && x.mask.y === 330 && !x.params)
})
await prova('pagina Color: la correzione parte dalla clip sotto la testina', async () => {
  await premi('Escape'); await vaiA(1); await premi('3', { alt: true })
  const b = bottone('#root', 'Start grading')
  if (!b) return 'niente pannello'
  b.click(); await pausa()
  return ultima('add_effect', (a) => a.effect === 'grade' && a.clip_id === 'c1')
})
await prova('pagina Deliver: l esportazione e gia li', async () => {
  await pagina('Deliver')
  return !!root.querySelector('.esporta-pagina') && !root.querySelector('.dialog')
})
await prova('Edit torna com era e la pagina si ricorda', async () => {
  await pagina('Effects')
  if (localStorage.getItem('vedit.pagina') !== 'effetti') return 'non ricordata'
  await pagina('Edit')
  return schede().includes('Assistant') && !schede().includes('Scopes') && piste() === 7
})

const inFinestra = (testo) => [...root.querySelectorAll('.dialog button')].filter((b) => b.textContent.trim() === testo).at(-1)
const premuto = async (b) => { b.click(); await pausa() }
await prova('Open project: il cestino di una riga chiede conferma, poi elimina quel progetto e non lo apre', async () => {
  await premi('o', { ctrl: true })
  const righe = [...root.querySelectorAll('.browser .item .danger')]
  if (righe.length !== 1) return `${righe.length} cestini: la chat del progetto non e' un progetto`
  await premuto(righe[0])
  if (rete.length) return 'eliminato senza chiedere'
  await premuto(inFinestra('Cancel'))
  if (rete.length || !root.querySelector('.browser')) return 'Cancel non annulla solo la conferma'
  await premuto(root.querySelector('.browser .item .danger'))
  await premuto(inFinestra('Move to trash'))
  const ok = rete.join() === `/api/progetto?path=${encodeURIComponent('C:/v/vecchio.json')}`
  await premuto(inFinestra('Cancel'))
  return ok || rete.join()
})
await prova('File > Delete project: dice che e\' aperto e lo manda nel cestino', async () => {
  rete.length = 0
  const voce = (t) => [...root.querySelectorAll('.menubar button')].find((b) => b.textContent.trim().startsWith(t))
  const file = voce('File')
  file.dispatchEvent(new W.MouseEvent('pointerdown', { bubbles: true })); await pausa()
  if (!voce('Delete project')) { file.click(); await pausa() }
  await premuto(voce('Delete project'))
  if (!root.querySelector('.dialog')?.textContent.includes('will be closed')) return 'non avvisa'
  await premuto(inFinestra('Move to trash'))
  return rete.join() === `/api/progetto?path=${encodeURIComponent('C:/tmp/p.json')}` || rete.join()
})

if (errori.length) console.log('errori:\n' + [...new Set(errori)].slice(0, 5).join('\n'))
console.log(male || errori.length ? `\n${male} gesti rotti` : '\nmonitor, marker e pagine rispondono')
process.exit(male || errori.length ? 1 : 0)
