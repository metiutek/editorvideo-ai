/**
 * Le scorciatoie da tastiera, in un posto solo.
 *
 * La tabella serve a tre cose: decidere che comando corrisponde a un tasto
 * (App.jsx lo esegue), riempire la finestra della guida e scrivere il tasto
 * accanto alle voci del menu contestuale. Cosi' la guida non puo' dire una cosa
 * e la tastiera farne un'altra.
 *
 * I nomi delle combinazioni: modificatori nell'ordine Ctrl, Alt, Shift (Ctrl vale
 * anche per Cmd su Mac), poi il tasto. Per i segni (?, +, ;) lo Shift non si
 * scrive: dove stia dipende dalla tastiera.
 */
export const COMANDI = [
  { id: 'play', gruppo: 'Playback', tasti: ['Space'], cosa: 'play / pause' },
  { id: 'avanti', gruppo: 'Playback', tasti: ['L'], cosa: 'play; again: 2x, 4x, 8x' },
  { id: 'ferma', gruppo: 'Playback', tasti: ['K'], cosa: 'pause; held, J and L move by one frame' },
  { id: 'indietro', gruppo: 'Playback', tasti: ['J'], cosa: 'back one second' },
  { id: 'fotogramma-', gruppo: 'Playback', tasti: ['ArrowLeft'], cosa: 'previous frame' },
  { id: 'fotogramma+', gruppo: 'Playback', tasti: ['ArrowRight'], cosa: 'next frame' },
  { id: 'secondo-', gruppo: 'Playback', tasti: ['Shift+ArrowLeft'], cosa: 'back one second' },
  { id: 'secondo+', gruppo: 'Playback', tasti: ['Shift+ArrowRight'], cosa: 'forward one second' },
  { id: 'taglio-', gruppo: 'Playback', tasti: ['ArrowUp'], cosa: 'previous cut' },
  { id: 'taglio+', gruppo: 'Playback', tasti: ['ArrowDown'], cosa: 'next cut' },
  { id: 'inizio', gruppo: 'Playback', tasti: ['Home'], cosa: 'start of the timeline' },
  { id: 'fine', gruppo: 'Playback', tasti: ['End'], cosa: 'end of the timeline' },
  { id: 'schermo', gruppo: 'Playback', tasti: ['F'], cosa: 'full-screen monitor' },

  { id: 'copia', gruppo: 'Clipboard and selection', tasti: ['Ctrl+C'], cosa: 'copy the selected clips' },
  { id: 'taglia', gruppo: 'Clipboard and selection', tasti: ['Ctrl+X'], cosa: 'cut the selected clips' },
  { id: 'incolla', gruppo: 'Clipboard and selection', tasti: ['Ctrl+V'], cosa: 'paste at the playhead, on a free track if the spot is taken' },
  { id: 'incolla-inserendo', gruppo: 'Clipboard and selection', tasti: ['Ctrl+Shift+V'], cosa: 'paste and push the rest forward' },
  { id: 'incolla-attributi', gruppo: 'Clipboard and selection', tasti: ['Ctrl+Alt+V'], cosa: 'paste attributes: effects, position, audio, fades' },
  { id: 'duplica', gruppo: 'Clipboard and selection', tasti: ['Ctrl+D'], cosa: 'duplicate right after' },
  { id: 'tutto', gruppo: 'Clipboard and selection', tasti: ['Ctrl+A'], cosa: 'select every clip' },
  { id: 'niente', gruppo: 'Clipboard and selection', tasti: ['Escape', 'Ctrl+Shift+A'], cosa: 'deselect' },
  { id: 'sotto-testina', gruppo: 'Clipboard and selection', tasti: ['D'], cosa: 'select the clip under the playhead' },

  { id: 'dividi', gruppo: 'Editing', tasti: ['S', 'Ctrl+K', 'Ctrl+B'], cosa: 'split at the playhead' },
  { id: 'dividi-tutte', gruppo: 'Editing', tasti: ['Shift+S', 'Ctrl+Shift+K'], cosa: 'split every track at the playhead' },
  { id: 'fermo-immagine', gruppo: 'Editing', tasti: ['Shift+F'], cosa: 'freeze the frame at the playhead for one second' },
  { id: 'elimina', gruppo: 'Editing', tasti: ['Delete', 'Backspace'], cosa: 'delete the selection, or empty the in/out range' },
  { id: 'elimina-ripple', gruppo: 'Editing', tasti: ['Shift+Delete', 'Shift+Backspace'], cosa: 'delete and close the gap' },
  { id: 'ripple-testa', gruppo: 'Editing', tasti: ['Q'], cosa: 'trim the start up to the playhead (ripple)' },
  { id: 'ripple-coda', gruppo: 'Editing', tasti: ['W'], cosa: 'trim the end down to the playhead (ripple)' },
  { id: 'sposta-', gruppo: 'Editing', tasti: ['Alt+ArrowLeft'], cosa: 'nudge the selection back one frame' },
  { id: 'sposta+', gruppo: 'Editing', tasti: ['Alt+ArrowRight'], cosa: 'nudge the selection forward one frame' },
  { id: 'sposta--', gruppo: 'Editing', tasti: ['Alt+Shift+ArrowLeft'], cosa: 'nudge back ten frames' },
  { id: 'sposta++', gruppo: 'Editing', tasti: ['Alt+Shift+ArrowRight'], cosa: 'nudge forward ten frames' },
  { id: 'traccia+', gruppo: 'Editing', tasti: ['Alt+ArrowUp'], cosa: 'move the selection one track up' },
  { id: 'traccia-', gruppo: 'Editing', tasti: ['Alt+ArrowDown'], cosa: 'move the selection one track down' },
  { id: 'slip-', gruppo: 'Editing', tasti: [','], cosa: 'slip one frame back' },
  { id: 'slip+', gruppo: 'Editing', tasti: ['.'], cosa: 'slip one frame forward' },
  { id: 'slip--', gruppo: 'Editing', tasti: [';', '<'], cosa: 'slip ten frames back (Shift + ,)' },
  { id: 'slip++', gruppo: 'Editing', tasti: [':', '>'], cosa: 'slip ten frames forward (Shift + .)' },
  { id: 'slide-', gruppo: 'Editing', tasti: ['Ctrl+ArrowLeft'], cosa: 'slide one frame back' },
  { id: 'slide+', gruppo: 'Editing', tasti: ['Ctrl+ArrowRight'], cosa: 'slide one frame forward' },
  { id: 'slide--', gruppo: 'Editing', tasti: ['Ctrl+Shift+ArrowLeft'], cosa: 'slide ten frames back' },
  { id: 'slide++', gruppo: 'Editing', tasti: ['Ctrl+Shift+ArrowRight'], cosa: 'slide ten frames forward' },
  { id: 'accendi', gruppo: 'Editing', tasti: ['Shift+E'], cosa: 'turn the clips on / off' },
  { id: 'collega', gruppo: 'Editing', tasti: ['Ctrl+L'], cosa: 'link / unlink picture and sound' },
  { id: 'transizione', gruppo: 'Editing', tasti: ['Shift+D'], cosa: 'dissolve at the end of the clip' },
  { id: 'regolazione', gruppo: 'Editing', tasti: ['Shift+T'], cosa: 'adjustment layer: one grade for everything below' },
  { id: 'titolo', gruppo: 'Editing', tasti: ['T'], cosa: 'title at the playhead' },

  { id: 'segna-in', gruppo: 'Range and markers', tasti: ['I'], cosa: 'mark in' },
  { id: 'segna-out', gruppo: 'Range and markers', tasti: ['O'], cosa: 'mark out' },
  { id: 'vai-in', gruppo: 'Range and markers', tasti: ['Shift+I'], cosa: 'go to the in point' },
  { id: 'vai-out', gruppo: 'Range and markers', tasti: ['Shift+O'], cosa: 'go to the out point' },
  { id: 'togli-tratto', gruppo: 'Range and markers', tasti: ['Alt+X'], cosa: 'clear in and out' },
  { id: 'marker', gruppo: 'Range and markers', tasti: ['M'], cosa: 'marker at the playhead; again on it: write its note' },
  { id: 'marker+', gruppo: 'Range and markers', tasti: ['Shift+M'], cosa: 'next marker' },
  { id: 'marker-', gruppo: 'Range and markers', tasti: ['Alt+M'], cosa: 'previous marker' },

  { id: 'zoom+', gruppo: 'View', tasti: ['+', '='], cosa: 'zoom in on the timeline' },
  { id: 'zoom-', gruppo: 'View', tasti: ['-'], cosa: 'zoom out' },
  { id: 'adatta', gruppo: 'View', tasti: ['Shift+Z'], cosa: 'fit the whole timeline' },
  { id: 'aggancio', gruppo: 'View', tasti: ['N'], cosa: 'snapping on / off (Alt while dragging: off)' },

  { id: 'pagina-edit', gruppo: 'Pages', tasti: ['Alt+1'], cosa: 'Edit: everything' },
  { id: 'pagina-effetti', gruppo: 'Pages', tasti: ['Alt+2'], cosa: 'Effects' },
  { id: 'pagina-colore', gruppo: 'Pages', tasti: ['Alt+3'], cosa: 'Color' },
  { id: 'pagina-audio', gruppo: 'Pages', tasti: ['Alt+4'], cosa: 'Audio' },
  { id: 'pagina-consegna', gruppo: 'Pages', tasti: ['Alt+5'], cosa: 'Deliver' },

  { id: 'nodo-aggiungi', gruppo: 'Nodes (Effects page)', tasti: ['Shift+Space'], cosa: 'add a node after the selected one' },
  { id: 'nodo-vedi', gruppo: 'Nodes (Effects page)', tasti: ['V'], cosa: 'show the selected step on the monitor / the final picture' },

  { id: 'chiedi', gruppo: 'Assistant', tasti: ['A'], cosa: 'ask about the selected element, right on the picture' },
  { id: 'indica', gruppo: 'Assistant', tasti: ['P'], cosa: 'point at spots in the picture and write what to fix' },

  { id: 'annulla', gruppo: 'Project', tasti: ['Ctrl+Z'], cosa: 'undo' },
  { id: 'ripeti', gruppo: 'Project', tasti: ['Ctrl+Y', 'Ctrl+Shift+Z'], cosa: 'redo' },
  { id: 'salva', gruppo: 'Project', tasti: ['Ctrl+S'], cosa: 'save' },
  { id: 'apri', gruppo: 'Project', tasti: ['Ctrl+O'], cosa: 'open a project' },
  { id: 'importa', gruppo: 'Project', tasti: ['Ctrl+I'], cosa: 'import files' },
  { id: 'esporta', gruppo: 'Project', tasti: ['Ctrl+E'], cosa: 'export' },
  { id: 'guida', gruppo: 'Project', tasti: ['?', 'F1'], cosa: 'this list' },
]

/** Gesti col mouse: non sono tasti, ma chi cerca una scorciatoia li cerca qui. */
export const GESTI = [
  ['Ctrl / Shift + click', 'add a clip to the selection, or take it out'],
  ['Drag on an empty lane', 'select with a box'],
  ['Right click', 'menu of the clip, of the lane or of the marker'],
  ['Ctrl + wheel', 'zoom on the pointer'],
  ['Shift + wheel', 'scroll sideways'],
  ['Drag an edge', 'trim (Shift: ripple, Ctrl: roll)'],
  ['Drag a clip', 'move (Ctrl: slip, Shift: slide, Esc: cancel)'],
  ['Drag a marker', 'move it in time'],
  ['Click an effect, look, title', 'apply it right away (hover: preview)'],
  ['Nodes: drag a node onto a wire', 'change its place in the chain, or move it to another layer'],
  ['Nodes: drag the background, Ctrl + wheel', 'move around, zoom'],
  ['On the monitor: click', 'select what is under the pointer (Alt: the one behind)'],
  ['On the monitor: drag', 'move it (Shift: straight, Ctrl: no snapping)'],
  ['On the monitor: corners, top knob', 'resize, rotate (Shift: steps of 15°)'],
  ['On the monitor: double click', 'rewrite a title on the picture'],
]

const DA_TASTO = new Map(COMANDI.flatMap((c) => c.tasti.map((t) => [t, c.id])))
const PER_ID = new Map(COMANDI.map((c) => [c.id, c]))

/** La combinazione premuta, col nome usato nella tabella; null se si sta scrivendo un carattere. */
export function combinazione(e) {
  // AltGr su Windows arriva come Ctrl+Alt: li' si scrive @ o €, non si comanda
  if (e.getModifierState?.('AltGraph')) return null
  let k = e.key
  if (!k || k === 'Dead' || k === 'Process') return null
  const mod = e.ctrlKey || e.metaKey
  if (k === ' ') k = 'Space'
  // con Alt su Mac, o con una tastiera non latina, ``key`` e' un altro segno:
  // la lettera si prende dalla posizione del tasto
  if (e.altKey && /^Digit\d$/.test(e.code || '')) k = e.code[5]
  if ((e.altKey || mod) && !/^[a-z]$/i.test(k) && k.length === 1 && /^Key[A-Z]$/.test(e.code || '')) k = e.code[3]
  const lettera = /^[a-z]$/i.test(k)
  if (lettera) k = k.toUpperCase()
  const segno = k.length === 1 && !lettera
  return [mod && 'Ctrl', e.altKey && 'Alt', e.shiftKey && !segno && 'Shift', k].filter(Boolean).join('+')
}

/** Id del comando per questo evento, o null. */
export const comandoDi = (e) => DA_TASTO.get(combinazione(e)) || null

const NOMI = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Delete: 'Del', Escape: 'Esc' }

/** Una combinazione come si legge: "Ctrl+Shift+←". */
export const leggibile = (t) => t.split('+').map((x) => NOMI[x] || x).join('+').replace(/^$/, '+')

/** Il primo tasto di un comando, da scrivere accanto alla voce di un menu. */
export const tastoDi = (id) => {
  const t = PER_ID.get(id)?.tasti[0]
  return t ? (t === '+' ? '+' : leggibile(t)) : ''
}

/** Vero se il fuoco e' in un campo dove i tasti servono a scrivere o a scegliere. */
export function staScrivendo(el, e) {
  if (!el?.tagName) return false
  if (el.isContentEditable || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true
  if (el.tagName !== 'INPUT') return false
  if (el.type === 'range') {
    // un cursore usa solo le frecce: dopo aver toccato lo zoom, spazio e S
    // devono continuare a funzionare
    return !e.ctrlKey && !e.metaKey && !e.altKey && /^(Arrow|Home$|End$|Page)/.test(e.key)
  }
  return !['checkbox', 'radio', 'button', 'submit', 'color', 'file'].includes(el.type)
}

// ---- appunti ---------------------------------------------------------------

// nel localStorage: valgono fra progetti, schede e ricariche della pagina. Se
// il pacchetto non ci sta (grafiche html pesanti) resta in memoria.
const CHIAVE = 'vedit.appunti'
let inMemoria = null

export function scriviAppunti(pacco) {
  inMemoria = pacco
  try { localStorage.setItem(CHIAVE, JSON.stringify(pacco)) } catch {
    // quelli vecchi non devono tornare fuori al posto di questi
    try { localStorage.removeItem(CHIAVE) } catch { /* basta la memoria */ }
  }
}

export function leggiAppunti() {
  try {
    const p = JSON.parse(localStorage.getItem(CHIAVE))
    if (p?.vedit === 'clips' && p.clips?.length) return p
  } catch { /* illeggibili: valgono quelli in memoria */ }
  return inMemoria
}

// ---- calcoli sulla timeline ------------------------------------------------

/** Istanti dei tagli (bordi di ogni clip), in ordine e senza doppioni. */
export function tagli(project) {
  const t = [0]
  for (const tr of project?.tracks || []) for (const c of tr.clips) t.push(c.start, c.end)
  return [...new Set(t.map((x) => Math.round(x * 1000) / 1000))].sort((a, b) => a - b)
}

/** Il primo istante dell'elenco prima (verso -1) o dopo (+1) di ``t``. */
export function vicino(istanti, t, verso) {
  return verso > 0 ? istanti.find((x) => x > t + 2e-3) : istanti.filter((x) => x < t - 2e-3).pop()
}

/**
 * Cosa taglia "dividi": le clip selezionate che passano sotto la testina;
 * senza, la clip che si vede in quel punto (la traccia video piu' alta) o, se
 * non c'e' immagine, l'audio.
 */
export function daDividere(project, selezione, t) {
  const passa = (c) => t > c.start + 1e-4 && t < c.end - 1e-4
  const libere = (project?.tracks || []).filter((tr) => !tr.locked)
  const scelte = libere.flatMap((tr) => tr.clips).filter((c) => selezione.includes(c.id) && passa(c))
  if (scelte.length) return scelte.map((c) => c.id)
  // con una selezione altrove non si taglia di nascosto un'altra clip
  if (selezione.length) return []
  const video = libere.filter((tr) => tr.kind === 'video' && !tr.hidden).reverse()
  for (const tr of [...video, ...libere.filter((x) => x.kind === 'audio')]) {
    const c = tr.clips.find(passa)
    if (c) return [c.id]
  }
  return []
}

/** La clip visibile sotto la testina: la traccia video piu' alta, poi l'audio. */
export function sottoTestina(project, t) {
  const tr = project?.tracks || []
  for (const x of [...tr.filter((k) => k.kind === 'video' && !k.hidden).reverse(), ...tr.filter((k) => k.kind === 'audio')]) {
    const c = x.clips.find((k) => t >= k.start - 1e-4 && t < k.end - 1e-4)
    if (c) return c.id
  }
  return null
}
