/**
 * Verifiche delle funzioni pure della UI (niente DOM).
 *
 *   node test-util.mjs
 */
import * as tela from './src/tela.js'
import { PAGINE, SCHEDE, corsie, pagina } from './src/pagine.js'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { CATEGORIE, corrisponde, perCategoria } from './src/effetti.js'
import { leggiTrascinati } from './src/trascina.js'
import { BLOCCO, PEZZO, caricaTrascinati, importaPercorsi, mandaFile } from './src/caricamento.js'
import { COMANDI, combinazione, comandoDi, daDividere, leggibile, sottoTestina, staScrivendo, tagli, vicino } from './src/scorciatoie.js'
import { IN_PARALLELO, _azzera, chiedi } from './src/mediaAssets.js'
import { dettaglioStrumento, impronta, rispostaEq, isKf, sampleKf, natura, mostraEsatto, conRitocco,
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

test('diretta: fotogramma esatto da fermi dove il browser non basta', () => {
  const base = { diretta: true, prova: null, approssimato: true, playing: false, url: 'f.jpg', pending: false }
  assert.equal(mostraEsatto(base), true)
  // in riproduzione resta la diretta: il fotogramma esatto sarebbe fermo
  assert.equal(mostraEsatto({ ...base, playing: true }), false)
  // mentre arriva quello nuovo non si mostra il vecchio, che e' di un altro istante
  assert.equal(mostraEsatto({ ...base, pending: true }), false)
  // il browser rifa' tutto: niente da sostituire
  assert.equal(mostraEsatto({ ...base, approssimato: false }), false)
  // in fedele e durante la prova di un effetto il monitor mostra gia' il fotogramma
  assert.equal(mostraEsatto({ ...base, diretta: false }), false)
  assert.equal(mostraEsatto({ ...base, prova: { label: 'glow' } }), false)
  assert.equal(mostraEsatto({ ...base, url: null }), false)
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
  assert.equal(pagina('boh').id, 'edit')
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
  assert.equal(comandoDi(tasto('v')), null)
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

test('catalogo effetti: ogni effetto del backend ha una categoria, una volta sola', () => {
  const py = readFileSync(new URL('../backend/vedit/effects.py', import.meta.url), 'utf8')
  const nomi = [...py.matchAll(/EffectDef\(\s*"(\w+)", "(?:video|audio)"/g)].map((m) => m[1])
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
