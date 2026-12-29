/**
 * Verifiche delle funzioni pure della UI (niente DOM).
 *
 *   node test-util.mjs
 */
import * as tela from './src/tela.js'
import { dopoDi, filoVicino, grafo, mascheraNuova, mossa } from './src/nodi.js'
import { altezza, colonnaA, copre, decodifica, dinamica, freqBanda, livelliDa, picco, simula } from './src/onde.js'
import { segnaTempo, tempoOra } from './src/orologio.js'
import { PAGINE, SCHEDE, corsie, pagina, paginaDi } from './src/pagine.js'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { CATEGORIE, corrisponde, perCategoria } from './src/effetti.js'
import { leggiTrascinati } from './src/trascina.js'
import { BLOCCO, PEZZO, caricaTrascinati, importaPercorsi, mandaFile } from './src/caricamento.js'
import { COMANDI, combinazione, comandoDi, daDividere, leggibile, sottoTestina, staScrivendo, tagli, vicino } from './src/scorciatoie.js'
import { IN_PARALLELO, _azzera, chiedi } from './src/mediaAssets.js'
import { Frammenti, Pellicola, daAttaccare, daTogliere, mezzo, nuovaMappa, unisci, viveA, viveFra } from './src/monitor.js'
import { inProva, provando, ritoccoDi } from './src/prova.js'
import { famigliaDi, stileDi, vestito } from './src/caratteri.js'
import { dettaglioStrumento, impronta, rispostaEq, isKf, sampleKf, natura, conRitocco,
  dimensioni, formatoDi, vociComando, curvaMorbida, daRuota, aRuota, timecode } from './src/util.js'

let ok = 0
const test = (name, fn) => {
  try { fn(); ok++; console.log('ok   ' + name) }
  catch (e) { console.log('FAIL ' + name + ': ' + e.message); process.exitCode = 1 }
}

test('menu "/": comandi dell\'editor, poi le skill', () => {
  const skill = [{ name: 'caveman:caveman', description: 'talk short' }, { name: 'titoli', description: 'big titles' }]
  assert.equal(vociComando('ciao', skill), null)
  // con lo spazio si stanno scrivendo gli argomenti: il menu si chiude
  assert.equal(vociComando('/titoli tre righe', skill), null)
  const tutte = vociComando('/', skill)
  assert.equal(tutte[0].name, 'clear')
  assert.ok(tutte[0].locale && tutte.some((v) => v.name === 'titoli' && !v.locale))
  // prima chi comincia cosi', poi chi lo contiene
  assert.deepEqual(vociComando('/ti', skill).map((v) => v.name), ['titoli', 'settings'])
  assert.deepEqual(vociComando('/st', skill).map((v) => v.name), ['stop', 'style'])
  assert.deepEqual(vociComando('/man', skill).map((v) => v.name), ['caveman:caveman'])
  assert.deepEqual(vociComando('/big', skill).map((v) => v.name), ['titoli'])
})

test('testo in scrittura: la bozza va sopra al documento solo nella sua clip', () => {
  const p = { tracks: [
    { id: 'V1', clips: [{ id: 'c1', type: 'media' }] },
    { id: 'V2', clips: [{ id: 't1', type: 'text', text: { text: 'Text', font_size: 80 } }] },
  ] }
  assert.equal(conRitocco(p, null), p)
  assert.equal(conRitocco(p, { id: 'nessuna', text: { text: 'x' } }), p)
  const v = conRitocco(p, { id: 't1', text: { text: 'Ciao' } })
  assert.deepEqual(v.tracks[1].clips[0].text, { text: 'Ciao', font_size: 80 })
  // il documento del server non si tocca, le tracce estranee restano le stesse
  assert.equal(p.tracks[1].clips[0].text.text, 'Text')
  assert.equal(v.tracks[0], p.tracks[0])
})

test('monitor: i livelli del quadro non escono sopra a maniglie e finestre', () => {
  const css = readFileSync(new URL('./src/styles.css', import.meta.url), 'utf8')
  assert.match(css.match(/^\.livecanvas \{[^}]*\}/m)[0], /isolation: isolate/)
})

test('monitor esatto: un pezzo letto a bocconi torna intero, frammento per frammento', () => {
  const scatola = (tipo, n) => { const b = new Uint8Array(8 + n).fill(7); new DataView(b.buffer).setUint32(0, b.length); [...tipo].forEach((c, i) => { b[4 + i] = c.charCodeAt(0) }); return [...b] }
  const testa = [...scatola('ftyp', 4), ...scatola('moov', 30)]
  const uno = [...scatola('moof', 10), ...scatola('mdat', 50)]
  const due = [...scatola('moof', 12), ...scatola('mdat', 20)]
  const tutto = [...testa, ...uno, ...due, ...scatola('mfra', 9)]
  for (const passo of [1, 7, 64, 1000]) {
    const f = new Frammenti()
    const usciti = []
    for (let i = 0; i < tutto.length; i += passo) { const x = f.leggi(new Uint8Array(tutto.slice(i, i + passo))); if (x) usciti.push([...x]) }
    assert.deepEqual(usciti.flatMap((x) => x.slice(testa.length)), [...uno, ...due], `a passi di ${passo}`)
    assert.ok(usciti.every((x) => x.slice(0, testa.length).join() === testa.join()), 'ognuno si attacca da solo')
  }
})

test('monitor esatto: si parte coi secondi arrivati, non coi pezzi interi', () => {
  const p = Object.create(Pellicola.prototype)
  p.mappa = { video: [[0, 0, 2, 'v0'], [1, 2, 4, 'v1']], audio: [[0, 0, 4, 'a0']] }
  p.tenuti = { video: new Map([[0, { chiave: 'v0', fino: 0.5 }]]), audio: new Map([[0, { chiave: 'a0', fino: 4 }]]) }
  assert.ok(Math.abs(p.scorta(0.1) - 0.4) < 1e-9)
  assert.equal(p.coperto(1), false)
  p.tenuti.video.set(0, { chiave: 'v0', fino: 2 }).set(1, { chiave: 'v1', fino: 3 })
  assert.equal(p.scorta(0), 3)
  p.tenuti.video.set(1, { chiave: 'vecchia', fino: 4 })
  assert.equal(p.scorta(0), 2, 'una versione superata non conta')
})

test('monitor esatto: le grafiche dal vivo valgono solo nei pezzi che lo dicono', () => {
  nuovaMappa({ revision: 1, video: [[0, 0, 2, 'a', 1], [1, 2, 4, 'b', 1]], audio: [], dal_vivo: { 1: ['h1'] } })
  assert.deepEqual([viveA(1), viveA(2), viveA(9)], [[], ['h1'], []])
  assert.deepEqual([...viveFra(0, 3)], ['h1'])
  nuovaMappa(null)
  assert.deepEqual(viveA(2), [])
})

test('monitor esatto: si attacca prima cio\' che si guarda, e solo cio\' che e\' cambiato', () => {
  const pezzi = Array.from({ length: 40 }, (_, i) => [i, i * 2, i * 2 + 2, `k${i}`])
  const pronte = new Set(pezzi.map((p) => p[3]))
  const primi = daAttaccare(pezzi, new Map(), pronte, 21).map((p) => p[0])
  assert.deepEqual(primi.slice(0, 3), [10, 11, 12])
  assert.ok(!primi.includes(35), 'troppo avanti')
  // Senza eventi websocket il decoder ha comunque margine prima della giunta.
  assert.deepEqual(daAttaccare(pezzi, new Map(), new Set(), 21).map((p) => p[0]), [10, 11, 12])
  assert.equal(daAttaccare([[1, 10, 20, 'a']], new Map(), new Set(), 9.75).length, 1)
  const tenuti = new Map([[10, { chiave: 'k10', a: 20, b: 22 }], [11, { chiave: 'vecchio', a: 22, b: 24 }], [0, { chiave: 'k0', a: 0, b: 2 }]])
  assert.ok(!daAttaccare(pezzi, tenuti, pronte, 21).some((p) => p[0] === 10))
  assert.deepEqual(daTogliere(pezzi, tenuti, 21), [11])
  assert.deepEqual(daTogliere(pezzi, tenuti, 70).sort(), [0, 10, 11], 'lontani: il browser non tiene tutto')
  assert.deepEqual(unisci(pezzi, new Set(['k0', 'k1', 'k5'])), [[0, 4], [10, 12]])
  assert.ok(Math.abs(mezzo(1, 25) - 1.02) < 1e-9)
})

test('regolazioni in prova: si vedono e non restano accese', () => {
  assert.equal(inProva(), false)
  assert.equal(provando(() => inProva()), true)
  assert.throws(() => provando(() => { throw new Error('x') }))
  assert.equal(inProva(), false, 'un errore non lascia la prova attiva')
  assert.deepEqual(ritoccoDi({ op: 'set_transform', args: { clip_id: 'c', x: 5 } }), { id: 'c', transform: { x: 5 } })
  assert.deepEqual(ritoccoDi({ op: 'update_effect', args: { clip_id: 'c', index: 1, params: { a: 2 } } }), { id: 'c', effetto: { index: 1, params: { a: 2 } } })
  assert.equal(ritoccoDi(null), null)
})

test('font: il nome trova lo stesso stile del render', () => {
  const s = (nome, stile, peso, corsivo = false) => ({ nome, stile, peso, corsivo, id: nome })
  const f = [{ famiglia: 'Montserrat', stili: [s('Montserrat Medium', 'Medium', 500), s('Montserrat Black', 'Black', 900)] },
    { famiglia: 'Anton', stili: [s('Anton', 'Regular', 400)] },
    { famiglia: 'Arial', stili: [s('Arial Narrow', 'Narrow', 400), s('Arial Regular', 'Regular', 400)] }]
  assert.equal(stileDi(f, 'montserrat black').id, 'Montserrat Black')
  assert.equal(stileDi(f, 'Montserrat').id, 'Montserrat Medium')
  assert.equal(stileDi(f, 'Anton Regular').id, 'Anton')
  assert.equal(stileDi(f, 'Arial').id, 'Arial Regular')
  assert.equal(stileDi(f, 'Nope'), null)
  assert.equal(famigliaDi(f, 'Montserrat Black'), 'Montserrat')
  assert.equal(vestito({ campi: { font: 'Anton', border_width: 5 } }, 128).border_width, 10)
})

test('passi dell\'assistente: su cosa lavorano, in parole', () => {
  const project = {
    media: [{ id: 'm1', name: 'ripresa.mp4' }],
    tracks: [{ id: 'V1', clips: [{ id: 'c1', name: 'intro' }] }],
  }
  assert.equal(dettaglioStrumento('set_transform', { clip_id: 'c1', x: 10, scale: 2 }, project),
    'clip intro · x, scale')
  assert.equal(dettaglioStrumento('add_clip', { media_id: 'm1', start: 2, duration: 3 }, project),
    'ripresa.mp4 · 0:02.0 → 0:05.0')
  assert.equal(dettaglioStrumento('import_media', { paths: ['C:\\video\\a.mp4'] }, project), 'a.mp4')
  assert.equal(dettaglioStrumento('project_info', {}, project), '')
  assert.equal(dettaglioStrumento('x', null, project), '')
  assert.equal(dettaglioStrumento('ask_user', { domande: [{ titolo: 'Export', domanda: 'Esporto?' }] }, project),
    'Export')
})

test('curva dell\'equalizzatore: campane, scaffali e filtri al posto giusto', () => {
  const vicino = (a, b, tol = 0.6) => assert.ok(Math.abs(a - b) < tol, `${a} invece di ${b}`)
  vicino(rispostaEq([{ type: 'peak', freq: 1000, gain: -12, q: 2 }], 1000), -12)
  vicino(rispostaEq([{ type: 'peak', freq: 1000, gain: -12, q: 2 }], 100), 0)
  vicino(rispostaEq([{ type: 'lowshelf', freq: 200, gain: 6, q: 0.7 }], 30), 6, 1)
  vicino(rispostaEq([{ type: 'highshelf', freq: 8000, gain: -6, q: 0.7 }], 18000), -6, 1)
  assert.ok(rispostaEq([{ type: 'highpass', freq: 100, q: 0.7 }], 20) < -20)
  assert.ok(rispostaEq([{ type: 'lowpass', freq: 5000, q: 0.7 }], 15000) < -15)
  // banda spenta = piatto
  vicino(rispostaEq([{ type: 'peak', freq: 1000, gain: 12, q: 1, on: false }], 1000), 0)
})

test('impronta: stabile, e cambia col documento della clip html', () => {
  assert.equal(impronta('<p>a</p>'), impronta('<p>a</p>'))
  assert.notEqual(impronta('<p>a</p>'), impronta('<p>b</p>'))
  assert.equal(typeof impronta(undefined), 'string')
})

test('isKf torna sempre un booleano (uno 0 in JSX si stampa)', () => {
  assert.equal(isKf(0), false)
  assert.equal(isKf(null), false)
  assert.equal(isKf({ kf: [] }), true)
})

test('keyframe interpolati come nel backend', () => {
  const v = { kf: [{ t: 0, v: 0 }, { t: 2, v: 10 }] }
  assert.equal(isKf(v), true)
  assert.equal(sampleKf(v, -1), 0)
  assert.equal(sampleKf(v, 1), 5)
  assert.equal(sampleKf(v, 9), 10)
  assert.equal(sampleKf(3.5, 1), 3.5)
})

test('easing: ease_in_out passa da meta a meta strada', () => {
  const v = { kf: [{ t: 0, v: 0, ease: 'ease_in_out' }, { t: 1, v: 1 }] }
  assert.equal(sampleKf(v, 0.5), 0.5)
  assert.ok(sampleKf(v, 0.2) < 0.2)
})

const HD = { w: 1920, h: 1080 }
const quasi = (a, b, d = 1e-6) => assert.ok(Math.abs(a - b) <= d, `${a} != ${b}`)

test('monitor: scala e rotazione girano intorno al centro del quadro, come nel render', () => {
  assert.deepEqual(tela.forma({ x: 0, y: 0, w: 1920, h: 1080 }, { x: 480, y: -270, scale: 0.5, rotation: 0 }),
    { cx: 480, cy: -270, w: 960, h: 540, rot: 0 })
  const f = tela.forma({ x: 100, y: 0, w: 10, h: 10 }, { x: 0, y: 0, scale: 2, rotation: 90 })
  quasi(f.cx, 0); quasi(f.cy, 200)
})

test('monitor: dal quadro alla clip e ritorno', () => {
  const tr = { x: 37, y: -12, scale: 1.7, rotation: 33 }
  const f = tela.forma({ x: 210, y: -80, w: 1, h: 1 }, tr)
  const p = tela.versoLocale({ x: f.cx, y: f.cy }, tr)
  quasi(p.x, 210); quasi(p.y, -80)
  assert.ok(tela.dentro({ x: f.cx, y: f.cy }, f))
  assert.ok(!tela.dentro({ x: f.cx + 50, y: f.cy }, f))
})

test('monitor: con contain le bande nere non sono la clip', () => {
  const v = tela.rettMedia({ fit: 'contain' }, { resolution: '1080x1920' }, HD)
  assert.deepEqual([v.w, v.h], [607.5, 1080])
  assert.deepEqual(tela.rettMedia({ fit: 'none' }, { resolution: '200x120' }, HD), { x: 0, y: 0, w: 200, h: 120 })
  assert.ok(tela.pieno({ w: 1920, h: 1080 }, HD) && !tela.pieno(v, HD))
})

test('monitor: ingrandire tiene fermo il centro dell elemento', () => {
  const rett = { x: -600, y: 400, w: 300, h: 80 }, tr = { x: 10, y: 20, scale: 1, rotation: 0 }
  const prima = tela.forma(rett, tr), dopo = tela.forma(rett, tela.attornoAlCentro(rett, tr, { scale: 2, rotation: 40 }))
  quasi(prima.cx, dopo.cx); quasi(prima.cy, dopo.cy)
  assert.equal(dopo.w, 600)
})

test('monitor: la calamita aggancia centro e bordi, da lontano no', () => {
  const vicino = tela.calamita({ cx: 6, cy: 300, w: 200, h: 100, rot: 0 }, HD, 10)
  assert.equal(vicino.dx, -6); assert.equal(vicino.dy, 0); assert.equal(vicino.guide.x, 0)
  assert.equal(tela.calamita({ cx: 855, cy: 0, w: 200, h: 100, rot: 0 }, HD, 10).dx, 5)
})

test('monitor: su un parametro animato si scrive un keyframe, non si cancella l animazione', () => {
  assert.equal(tela.conChiave(3, 1, 9), 9)
  const a = { kf: [{ t: 0, v: 0, ease: 'hold' }, { t: 2, v: 10 }] }
  assert.deepEqual(tela.conChiave(a, 1, 7).kf.map((k) => [k.t, k.v]), [[0, 0], [1, 7], [2, 10]])
  assert.deepEqual(tela.conChiave(a, 0.01, 4).kf[0], { t: 0, v: 4, ease: 'hold' })
})

test('monitor: il testo ingrandito cambia corpo e porta con se bordo e riquadro', () => {
  assert.deepEqual(tela.testoScalato({ font_size: 60, border_width: 4, box_padding: 20 }, 1.5),
    { font_size: 90, border_width: 6, box_padding: 30 })
  assert.equal(tela.testoScalato({ font_size: 10 }, 0.01).font_size, 6)
})

test('monitor: un area disegnata finisce al posto giusto anche su una clip spostata', () => {
  const area = { x: 0.5, y: 0.5, w: 0.25, h: 0.25 }
  assert.deepEqual(tela.areaSuClip(area, { transform: {} }, 0, HD), { x: 960, y: 540, w: 480, h: 270 })
  assert.deepEqual(tela.areaSuClip(area, { transform: { scale: 2 } }, 0, HD), { x: 960, y: 540, w: 240, h: 135 })
  assert.deepEqual(tela.areaSuClip(area, { transform: { x: 100 } }, 0, HD), { x: 860, y: 540, w: 480, h: 270 })
})

test('monitor: tirare un area non la fa uscire dal quadro ne rovesciare', () => {
  const a = { x: 100, y: 100, w: 200, h: 100 }
  assert.deepEqual(tela.tiraArea(a, 'move', -500, 20, HD), { x: 0, y: 120, w: 200, h: 100 })
  assert.deepEqual(tela.tiraArea(a, 'br', 50, 10, HD), { x: 100, y: 100, w: 250, h: 110 })
  assert.equal(tela.tiraArea(a, 'tl', 900, 0, HD).w, 16)
})

test('monitor: sopra sta la traccia piu alta, le nascoste e le spente non si prendono', () => {
  const c = (id, extra = {}) => ({ id, type: 'media', start: 0, end: 5, ...extra })
  const project = { tracks: [
    { kind: 'video', clips: [c('testo', { type: 'text' }), c('ripresa')] },
    { kind: 'video', clips: [c('sopra'), c('spenta', { enabled: false }), c('dopo', { start: 5, end: 9 })] },
    { kind: 'video', hidden: true, clips: [c('nascosta')] },
    { kind: 'audio', clips: [c('musica')] },
  ] }
  assert.deepEqual(tela.inQuadro(project, 1).map((v) => v.clip.id), ['ripresa', 'testo', 'sopra'])
})

test('pagine: ogni scheda esiste, ogni pagina ha l assistente e la sua scorciatoia', () => {
  for (const p of PAGINE) {
    for (const s of [...p.sinistra, ...p.destra]) assert.ok(SCHEDE[s], `${p.id}: ${s}`)
    assert.ok(p.destra.includes('chat'), p.id)
    assert.ok(COMANDI.some((c) => c.id === `pagina-${p.id}`), p.id)
  }
  assert.equal(pagina('titoli').id, 'edit', 'le pagine tolte riaprono Edit')
  assert.equal(pagina('boh').id, 'edit')
})

test('pagine: ogni effetto video sta in Effects o in Color, mai in tutte e due', () => {
  const di = (id) => pagina(id).gruppi.Effects
  const tutti = [...di('effetti'), ...di('colore')]
  assert.equal(new Set(tutti).size, tutti.length)
  for (const [g] of CATEGORIE.video) assert.ok(tutti.includes(g), g)
})

test('pagine: una scheda che qui non c e porta alla pagina che la mostra', () => {
  assert.equal(paginaDi('edit', 'destra', 'props'), 'edit')
  assert.deepEqual(['mixer', 'scope', 'cover'].map((s) => paginaDi('edit', 'destra', s)), ['audio', 'colore', 'consegna'])
  assert.equal(paginaDi('colore', 'sinistra', 'marker'), 'edit')
})

test('pagine: sull audio restano le riprese che suonano', () => {
  const media = [{ id: 'a', audio: true }, { id: 'm', audio: false }]
  const tr = [{ id: 'V1', kind: 'video', clips: [{ media: 'a' }] }, { id: 'V2', kind: 'video', clips: [{ media: 'm' }] },
    { id: 'V3', kind: 'video', clips: [{ media: 'a', audio: { mute: true } }] }, { id: 'A1', kind: 'audio', clips: [] }]
  const id = (q) => corsie(tr, q, media).map((t) => t.id).join()
  assert.equal(id('audio'), 'V1,A1'); assert.equal(id('video'), 'V1,V2,V3'); assert.equal(id(null), 'V1,V2,V3,A1')
})

test('natura della clip: cosa produce davvero, quindi cosa mostrare', () => {
  const project = {
    media: [{ id: 'mv', audio: true }, { id: 'muto', audio: false }, { id: 'ma', audio: true }],
    tracks: [
      { id: 'V1', kind: 'video', clips: [
        { id: 'c1', type: 'media', media: 'mv' }, { id: 'c2', type: 'media', media: 'muto' },
        { id: 't1', type: 'text' }, { id: 'h1', type: 'html' }] },
      { id: 'A1', kind: 'audio', clips: [{ id: 'a1', type: 'media', media: 'ma' }] },
    ],
  }
  const n = (id) => natura(project.tracks.flatMap((t) => t.clips).find((c) => c.id === id), project)
  assert.deepEqual(n('c1'), { video: true, audio: true })
  assert.deepEqual(n('c2'), { video: true, audio: false })
  assert.deepEqual(n('t1'), { video: true, audio: false })
  assert.deepEqual(n('h1'), { video: true, audio: false })
  assert.deepEqual(n('a1'), { video: false, audio: true })
  assert.deepEqual(natura(null, project), { video: false, audio: false })
})


{
  // cartella trascinata dal desktop: il contenuto va letto dalle entry, a blocchi
  const f = (name) => ({ isFile: true, name, file: (ok) => ok({ name }) })
  const d = (name, figli, blocco = 2) => ({
    isDirectory: true, name,
    createReader: () => {
      let i = 0
      return { readEntries: (ok) => { ok(figli.slice(i, i + blocco)); i += blocco } }
    },
  })
  const sfx = d('SFX', [f('whoosh.wav'), f('boom.mp3'), d('Canzoni', [f('a.flac')]), f('note.txt')])
  const dt = { items: [{ kind: 'file', webkitGetAsEntry: () => sfx },
                       { kind: 'file', webkitGetAsEntry: () => f('clip.mp4') }] }
  const voci = await leggiTrascinati(dt)
  const nomi = voci.map((v) => `${v.cartella}|${v.file.name}`).sort()
  test('trascinare una cartella legge anche le sottocartelle', () => {
    assert.deepEqual(nomi, ['SFX/Canzoni|a.flac', 'SFX|boom.mp3', 'SFX|note.txt', 'SFX|whoosh.wav', '|clip.mp4'].sort())
  })

  const vecchio = await leggiTrascinati({ files: [{ name: 'x.mp4' }] })
  test('senza entry restano i file', () => assert.deepEqual(vecchio, [{ file: { name: 'x.mp4' }, cartella: '' }]))
}

{
  // upload a pezzi: riprende da dove il server si era fermato, ritenta i guasti
  const finto = (name, size, lastModified = 7) => ({ name, size, lastModified, slice: (a, b) => ({ a, b }) })
  const server = (opts = {}) => {
    const ricevuti = new Map(opts.gia || [])
    const chiamate = { pezzi: [], import: [] }
    let guasti = opts.guasti || 0
    return {
      chiamate,
      uploadStato: async (q) => {
        const r = ricevuti.get(q.nome) || 0
        return { ricevuti: r, completo: r === q.size, path: r === q.size ? `/m/${q.nome}` : undefined }
      },
      uploadPezzo: async (q, off, pezzo) => {
        if (opts.rifiuta === q.nome) throw Object.assign(new Error('no'), { status: 400 })
        if (guasti > 0) { guasti -= 1; throw Object.assign(new Error('guasto'), { status: 503 }) }
        assert.equal(off, ricevuti.get(q.nome) || 0)
        chiamate.pezzi.push([q.nome, pezzo.a, pezzo.b])
        ricevuti.set(q.nome, pezzo.b)
        return { ricevuti: pezzo.b, completo: pezzo.b === q.size, path: `/m/${q.nome}` }
      },
      importa: async (paths, cartella) => {
        chiamate.import.push([cartella, paths])
        return { scartati: paths.filter((p) => p.includes('rotto')).map((path) => ({ path, errore: 'x' })) }
      },
    }
  }

  const s1 = server({ gia: [['grande.mov', PEZZO]], guasti: 1 })
  let byte = 0
  const path = await mandaFile(s1, finto('grande.mov', 2 * PEZZO + 5), { onByte: (n) => { byte += n } })
  test('upload: riprende dal pezzo che mancava e ritenta un guasto', () => {
    assert.equal(path, '/m/grande.mov')
    assert.deepEqual(s1.chiamate.pezzi, [['grande.mov', PEZZO, 2 * PEZZO], ['grande.mov', 2 * PEZZO, 2 * PEZZO + 5]])
    assert.equal(byte, 2 * PEZZO + 5)
  })

  const s2 = server({ rifiuta: 'no.mp4', gia: [['fatto.mp4', 10]] })
  const voci = [
    { file: finto('a.mp4', 3), cartella: 'scheda/A001' },
    { file: finto('no.mp4', 3), cartella: '' },
    { file: finto('fatto.mp4', 10), cartella: 'scheda/A001' },
    { file: finto('rotto.mp4', 3), cartella: '' },
  ]
  const stati = []
  const fine = await caricaTrascinati(s2, voci, { onProgress: (s) => stati.push(s) })
  test('trascinati: i file buoni entrano, i rifiutati sono scartati, non bloccano', () => {
    assert.equal(fine.fatti, 4)
    assert.deepEqual(fine.scartati.map((s) => s.path).sort(), ['/m/rotto.mp4', 'no.mp4'])
    const importati = s2.chiamate.import.flatMap(([c, ps]) => ps.map((p) => `${c}|${p}`)).sort()
    assert.deepEqual(importati, ['scheda/A001|/m/a.mp4', 'scheda/A001|/m/fatto.mp4', '|/m/rotto.mp4'].sort())
    // il file gia' arrivato non si rimanda
    assert.ok(!s2.chiamate.pezzi.some(([n]) => n === 'fatto.mp4'))
    assert.equal(stati.at(-1).importati, 2)
  })

  const s3 = server()
  const tanti = Array.from({ length: 120 }, (_, i) => ({ path: `/d/c${i}.mp4`, cartella: i < 60 ? 'x' : 'y' }))
  const fine3 = await importaPercorsi(s3, tanti)
  test('dal disco: a blocchi per cartella, tutti contati', () => {
    assert.ok(s3.chiamate.import.every(([, ps]) => ps.length <= BLOCCO))
    assert.equal(s3.chiamate.import.flatMap(([, ps]) => ps).length, 120)
    assert.equal(fine3.fatti, 120)
    assert.equal(fine3.importati, 120)
  })

  const ctrl = new AbortController()
  ctrl.abort()
  const s4 = server()
  const fine4 = await importaPercorsi(s4, tanti, { signal: ctrl.signal })
  test('dal disco: fermato, non manda altro', () => {
    assert.ok(fine4.interrotto)
    assert.equal(s4.chiamate.import.length, 0)
  })
}

{
  // strisce e forme d'onda: poche alla volta, la timeline prima del pannello
  _azzera()
  const sblocca = []
  let attive = 0
  let picco = 0
  const ordine = []
  const lavoro = (nome) => () => new Promise((ok) => {
    attive += 1; picco = Math.max(picco, attive); ordine.push(nome)
    sblocca.push(() => { attive -= 1; ok(nome) })
  })
  for (let i = 0; i < 8; i += 1) chiedi(`bin${i}`, lavoro(`bin${i}`), 1)
  chiedi('timeline', lavoro('timeline'), 0)
  chiedi('bin7', lavoro('doppio'), 0)   // gia' in coda: sale di priorita', non si duplica
  while (sblocca.length) { sblocca.shift()(); await new Promise((r) => setTimeout(r, 0)) }
  test('coda anteprime: al massimo IN_PARALLELO, priorita\' rispettata, niente doppioni', () => {
    assert.ok(picco <= IN_PARALLELO)
    assert.deepEqual(ordine.slice(IN_PARALLELO, IN_PARALLELO + 2).sort(), ['bin7', 'timeline'])
    assert.equal(ordine.length, 9)
  })
}

test('formati: stesso conto del backend (store.risoluzione)', () => {
  assert.deepEqual(dimensioni('16:9', 1080), [1920, 1080])
  assert.deepEqual(dimensioni('9:16', 1080), [1080, 1920])
  assert.deepEqual(dimensioni('4:5', 1080), [1080, 1350])
  assert.deepEqual(dimensioni('21:9', 1080), [2520, 1080])
  assert.deepEqual(dimensioni('16:9', 2160), [3840, 2160])
  assert.equal(dimensioni('boh', 1080), null)
  assert.equal(formatoDi(1080, 1920), '9:16')
  assert.equal(formatoDi(1280, 720), '16:9')
  assert.equal(formatoDi(1000, 1234), null)
})

const tasto = (key, m = {}) => ({ key, code: m.code || '', ctrlKey: !!m.ctrl, altKey: !!m.alt, shiftKey: !!m.shift, metaKey: !!m.meta,
  getModifierState: (n) => n === 'AltGraph' && !!m.altgr })

test('scorciatoie: nessun tasto fa due cose', () => {
  const tutti = COMANDI.flatMap((x) => x.tasti)
  assert.equal(new Set(tutti).size, tutti.length)
  assert.equal(new Set(COMANDI.map((x) => x.id)).size, COMANDI.length)
})

const conNodi = () => {
  const k = (id, start, end, extra = {}) => ({ id, start, end, type: 'media', effects: [], transform: {}, ...extra })
  return { settings: { resolution: '1920x1080' }, master: { effects: [{ type: 'vignette' }] }, tracks: [
    { id: 'V1', kind: 'video', clips: [k('a', 0, 4, { effects: [{ type: 'blur' }, { type: 'compressor' }, { type: 'glow', mask: { shape: 'ellipse' }, mix: 0.5 }] }), k('z', 5, 6)] },
    { id: 'V2', kind: 'video', clips: [k('b', 0, 4, { type: 'text', effects: [{ type: 'blur' }] })] },
    { id: 'V3', kind: 'video', clips: [k('r', 0, 4, { type: 'adjust', effects: [{ type: 'glow' }] })] },
    { id: 'V4', kind: 'video', clips: [k('c', 0, 4, { blend: 'screen' })] }] }
}
const CATALOGO = [['blur', 'video'], ['glow', 'video'], ['vignette', 'video'], ['compressor', 'audio']].map(([name, kind]) => ({ name, kind, label: name }))

test('nodi: sorgente, effetti, fusioni, regolazione, master e uscita, nell ordine del render', () => {
  const g = grafo(conNodi(), 1, CATALOGO)
  const di = Object.fromEntries(g.nodi.map((n) => [n.id, n]))
  assert.deepEqual(g.nodi.filter((n) => n.riga === 0).sort((a, b) => a.col - b.col).map((n) => n.id),
    ['s:a', 'e:a:0', 'e:a:2', 't:a', 'm:b', 'e:r:0', 'm:c', 'e:master:0', 'uscita'])
  assert.equal(di['e:a:2'].vista, 'c:a:3'); assert.equal(di['e:r:0'].vista, 'm:r:1'); assert.equal(di.uscita.vista, 'u:1')
  assert.equal(di['e:a:2'].maschera, 'ellipse'); assert.equal(di['m:c'].modo, 'screen'); assert.ok(di['t:a'].neutro)
  assert.equal(new Set(g.nodi.map((n) => `${n.col},${n.riga}`)).size, g.nodi.length)       // nessuno sopra un altro
  // ogni strato sale nella sua fusione dritto da sotto, senza passare dietro a un nodo
  for (const f of g.fili.filter((x) => x.sale)) {
    const a = di[f.da], b = di[f.a]
    assert.equal(a.col, b.col)
    assert.ok(!g.nodi.some((n) => n.col === a.col && n.riga > 0 && n.riga < a.riga))
  }
  assert.equal(grafo(conNodi(), 4.5, CATALOGO).nodi.length, 0)
  assert.deepEqual(grafo(null, 0, []).nodi, [])
})

test('nodi: lasciare un effetto su un filo', () => {
  const g = grafo(conNodi(), 1, CATALOGO)
  const n = (id) => g.nodi.find((x) => x.id === id), filo = (id) => g.fili.find((x) => x.id === id)
  assert.equal(mossa(n('e:a:0'), filo('s:a>e:a:0').punto), null)            // resta dov'e'
  assert.deepEqual(mossa(n('e:a:0'), filo('e:a:2>t:a').punto).args, { clip_id: 'a', index: 0, to: 2 })
  assert.deepEqual(mossa(n('e:a:2'), filo('s:a>e:a:0').punto).args, { clip_id: 'a', index: 2, to: 0 })
  assert.deepEqual(mossa(n('e:a:0'), filo('e:master:0>uscita').punto).args, { clip_id: 'a', index: 0, to_clip: null, to: 1 })
  assert.equal(mossa(n('s:a'), filo('e:a:2>t:a').punto), null)
  const f = filo('e:a:0>e:a:2'), [[x0, y0], [x1]] = f.punti
  assert.equal(filoVicino(g, (x0 + x1) / 2, y0 + 5).id, f.id)
  assert.equal(filoVicino(g, x0, -500), null)
  assert.deepEqual(dopoDi(n('e:a:0')), { clip: 'a', indice: 1 }); assert.deepEqual(dopoDi(n('s:b')), { clip: 'b', indice: 0 })
  assert.deepEqual(dopoDi(n('uscita')), { clip: null, indice: null })
})

test('le maschere degli effetti si tirano sul monitor come le altre aree', () => {
  const [a] = tela.areeDi({ effects: [{ i: 0, type: 'blur', params: {}, mask: { shape: 'ellipse', x: { kf: [{ t: 0, v: 0 }, { t: 2, v: 100 }] }, y: 5, w: 50, h: 60 } }] }, 1)
  assert.ok(a.maschera && a.tonda); assert.deepEqual([a.id, a.x, a.y, a.w, a.h], ['m0', 50, 5, 50, 60])
  assert.deepEqual(mascheraNuova('ellipse', { w: 1000, h: 1000 }), { shape: 'ellipse', x: 300, y: 250, w: 400, h: 500 })
})

test('onde: livelli, dinamica e simulazione', () => {
  const l = livelliDa(btoa(String.fromCharCode(0, 255, 128)))
  assert.ok(l[0] === -60 && l[1] === 0 && Math.abs(l[2] + 29.9) < 0.1)
  assert.equal(dinamica('compressor', { soglia: -20, rapporto: 4 }, 0), -15); assert.equal(dinamica('compressor', { soglia: -20, rapporto: 4 }, -30), -30)
  assert.equal(dinamica('limiter', { soglia: -6 }, 0), -6); assert.equal(dinamica('gate', { soglia: -30, rapporto: 2 }, -40), -50)
  // forte per un secondo, piano per un secondo: si abbassa con l'attacco e risale col rilascio
  const prima = Float32Array.from({ length: 200 }, (_, i) => (i < 100 ? -6 : -40))
  const dopo = simula('compressor', prima, 0.01, { soglia: -30, rapporto: 10, attacco: 20, rilascio: 100 })
  assert.ok(dopo[0] > -20 && Math.abs(dopo[90] + 27.6) < 0.5); assert.ok(dopo[101] < -45 && Math.abs(dopo[199] + 40) < 0.5)
  assert.ok(simula('compressor', prima, 0.01, { soglia: 0, rapporto: 2, guadagno: 6 })[50] === 0)
  assert.equal(altezza(-60), 0); assert.equal(altezza(0), 1)
  assert.equal(picco(prima, 0.01, 0.99, 1.2), -6); assert.equal(picco(prima, 0.01, 1.0, 1.2), -40); assert.equal(picco(prima, 0.01, -3, -1), -60)
})

test('onde: lo spettro alla testina, sfumato fra due istantanee', () => {
  const b = (...v) => btoa(String.fromCharCode(...v))
  const d = decodifica({ da: 10, n: 200, passo: 0.01, prima: b(0), dopo: b(255), spettro: { passo: 0.5, bande: 2, prima: b(0, 255, 255, 0), dopo: b(0, 0, 0, 0) } })
  assert.deepEqual([...colonnaA(d.spettro, 'prima', 0)], [0, 1]); assert.deepEqual([...colonnaA(d.spettro, 'prima', 0.25)], [0.5, 0.5])
  assert.deepEqual([...colonnaA(d.spettro, 'prima', 99)], [1, 0]); assert.deepEqual([...colonnaA(d.spettro, 'prima', -1)], [0, 1])
  assert.ok(copre(d, 10) && copre(d, 11.9) && !copre(d, 12) && !copre(d, 9.9) && !copre(null, 0))
  assert.ok(Math.abs(freqBanda(0, 72) - 20) < 1e-9 && Math.abs(freqBanda(71, 72) - 20000) < 1e-6)
})

test('l orologio corre fra un aggiornamento e l altro e si ferma se non ne arrivano', () => {
  segnaTempo(10, 1, 1000); assert.equal(tempoOra(1100), 10.1); assert.equal(tempoOra(9000), 10.3)
  segnaTempo(4, 0, 1000); assert.equal(tempoOra(2000), 4)
})

test('scorciatoie: dal tasto al comando', () => {
  assert.equal(comandoDi(tasto('c', { ctrl: true })), 'copia')
  assert.equal(comandoDi(tasto('C', { ctrl: true })), 'copia')            // blocco maiuscole
  assert.equal(comandoDi(tasto('v', { meta: true })), 'incolla')          // Mac
  assert.equal(comandoDi(tasto('V', { ctrl: true, shift: true })), 'incolla-inserendo')
  assert.equal(comandoDi(tasto('с', { ctrl: true, code: 'KeyC' })), 'copia')   // tastiera cirillica
  assert.equal(comandoDi(tasto(' ')), 'play')
  assert.equal(comandoDi(tasto('?', { shift: true })), 'guida')
  assert.equal(comandoDi(tasto(';', { shift: true })), 'slip--')
  assert.equal(comandoDi(tasto('Delete', { shift: true })), 'elimina-ripple')
  assert.equal(comandoDi(tasto('v')), 'nodo-vedi')
  assert.equal(comandoDi(tasto(' ', { shift: true })), 'nodo-aggiungi')
  assert.equal(comandoDi(tasto('z')), null)
  assert.equal(combinazione(tasto('@', { ctrl: true, alt: true, altgr: true })), null)   // AltGr scrive
  assert.equal(leggibile('Ctrl+Shift+ArrowLeft'), 'Ctrl+Shift+←')
  assert.equal(leggibile('+'), '+')
})

test('scorciatoie: i cursori usano solo le frecce, i campi tutto', () => {
  const range = { tagName: 'INPUT', type: 'range' }
  assert.equal(staScrivendo(range, tasto(' ')), false)
  assert.equal(staScrivendo(range, tasto('ArrowLeft')), true)
  assert.equal(staScrivendo({ tagName: 'INPUT', type: 'text' }, tasto('c', { ctrl: true })), true)
  assert.equal(staScrivendo({ tagName: 'TEXTAREA' }, tasto('s')), true)
  assert.equal(staScrivendo({ tagName: 'BUTTON' }, tasto('s')), false)
})

test('tagli, dividi e selezione sotto la testina', () => {
  const k = (id, start, end) => ({ id, start, end })
  const p = { tracks: [
    { id: 'V1', kind: 'video', clips: [k('a', 0, 3), k('b', 3, 6)] },
    { id: 'V2', kind: 'video', clips: [k('t', 1, 2)] },
    { id: 'A1', kind: 'audio', clips: [k('m', 0, 9)] }] }
  assert.deepEqual(tagli(p), [0, 1, 2, 3, 6, 9])
  assert.equal(vicino(tagli(p), 3, 1), 6)
  assert.equal(vicino(tagli(p), 3, -1), 2)
  assert.equal(vicino(tagli(p), 9, 1), undefined)
  assert.deepEqual(daDividere(p, [], 1.5), ['t'])        // quella che si vede
  assert.deepEqual(daDividere(p, ['a', 'm'], 1.5), ['a', 'm'])
  assert.deepEqual(daDividere(p, ['b'], 1.5), [])        // selezione altrove: niente a sorpresa
  assert.deepEqual(daDividere(p, [], 8), ['m'])
  assert.equal(sottoTestina(p, 3), 'b')
  assert.equal(sottoTestina(p, 20), null)
})

test('ruote e curve del colore: andata e ritorno, e stesse curve del motore', () => {
  const v = daRuota(0.3, -0.4)
  const { x, y } = aRuota(v)
  assert.ok(Math.abs(x - 0.3) < 0.01 && Math.abs(y + 0.4) < 0.01)
  assert.ok(Math.abs(v.r + v.g + v.b) < 0.003)            // il colore non cambia la luce
  const su = daRuota(0, -1)
  assert.ok(su.r > 0 && su.g < 0 && su.b < 0)             // in alto c'e' il rosso
  assert.deepEqual(aRuota({}), { x: 0, y: -0 })
  const p = [[0, 0], [0.25, 0.1], [0.3, 0.6], [1, 1]]
  for (const [a, b] of p) assert.ok(Math.abs(curvaMorbida(p, a) - b) < 1e-9)
  for (let i = 1; i <= 200; i++) assert.ok(curvaMorbida(p, i / 200) >= curvaMorbida(p, (i - 1) / 200) - 1e-9)
})

// La pulizia dei segmenti vecchi riapre MediaSource anche dopo l'ultimo append.
{
  const film = Object.create(Pellicola.prototype)
  const video = { buffered: { length: 1, start: () => 32, end: () => 73.399999 } }
  const audio = { buffered: { length: 1, start: () => 30, end: () => 73.4 } }
  const fonte = { readyState: 'open', endOfStream() { this.readyState = 'ended' } }
  Object.assign(film, { fonte, viva: true, fila: Promise.resolve(), operazione: 0,
    nastri: { video, audio }, t: 70, mappa: { durata: 73.4 }, onErrore: e => { throw e } })
  await film.accoda(() => { fonte.readyState = 'open' })
  await film.accoda(() => { fonte.readyState = 'open' })
  test('monitor: la pulizia non lascia il decoder in attesa alla fine', () => {
    assert.equal(fonte.readyState, 'ended')
  })
}

test('catalogo effetti: ogni effetto del backend ha una categoria, una volta sola', () => {
  const py = readFileSync(new URL('../backend/vedit/effects.py', import.meta.url), 'utf8')
  // Gli strumenti interni del monitor (es. _alpha) non sono effetti applicabili.
  const pubblici = py.split('_INTERNI =')[0]
  const nomi = [...pubblici.matchAll(/EffectDef\(\s*"(\w+)", "(?:video|audio)"/g)].map((m) => m[1])
  assert.ok(nomi.length > 40, `letti ${nomi.length} effetti`)
  const messi = Object.values(CATEGORIE).flat().flatMap(([, l]) => l)
  assert.equal(new Set(messi).size, messi.length)
  assert.deepEqual(nomi.filter((n) => !messi.includes(n)), [])
  const g = perCategoria([{ name: 'blur', kind: 'video' }, { name: 'nuovo', kind: 'video' }], 'video')
  assert.deepEqual(g.map(([n]) => n), ['Blur and sharpen', 'Other'])   // mai perso
  assert.ok(corrisponde('col wh', 'White balance', '', 'Colour') && !corrisponde('zzz', 'Blur'))
})

test('timecode: ore, minuti, secondi e fotogrammi', () => {
  assert.equal(timecode(0), '00:00:00:00')
  assert.equal(timecode(61.5, 30), '00:01:01:15')
  assert.equal(timecode(3600, 25), '01:00:00:00')
  assert.equal(timecode(NaN), '00:00:00:00')
})

console.log(`\n${ok} verifiche superate`)
