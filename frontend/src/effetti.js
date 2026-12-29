/**
 * Il catalogo degli effetti, ordinato come lo cerca chi monta: per lavoro da
 * fare, non per tipo di filtro. Serve al browser di sinistra (Library.jsx) e
 * alla scelta rapida delle proprieta' (Inspector.jsx), che cosi' non possono
 * dare due ordini diversi. Un effetto nuovo del backend senza categoria finisce
 * in "Other": si vede lo stesso, e test-util.mjs lo segnala.
 */
export const CATEGORIE = {
  video: [
    ['Colour', ['grade', 'color', 'exposure', 'levels', 'curves', 'whitebalance', 'autowhite', 'temperature',
      'colorbalance', 'channels', 'hue', 'hsl', 'vibrance', 'tint', 'lut', 'colormatch']],
    ['Blur and sharpen', ['blur', 'sharpen', 'glow', 'motionblur']],
    ['Repair', ['denoise', 'stabilize', 'remove_object']],
    ['Keying', ['chromakey', 'colorkey', 'lumakey', 'matte', 'sky_key']],
    ['Transform', ['crop', 'mirror', 'tilt3d', 'lens', 'warp', 'shake']],
    ['Regions and callouts', ['mask_blur', 'mask_pixelate', 'mask_box', 'mask_outline', 'mask_spotlight']],
    ['Stylise', ['vignette', 'grain', 'pixelate', 'rgb_split', 'glitch']],
    ['Captions', ['subtitles']],
  ],
  audio: [
    ['Dynamics', ['compressor', 'multiband', 'limiter', 'gate', 'deesser', 'dynnorm']],
    ['EQ and filters', ['eqparam', 'eq3', 'highpass', 'lowpass']],
    ['Repair', ['adenoise', 'censor']],
    ['Space and character', ['reverb', 'echo', 'width', 'saturation', 'pitch']],
    ['Plugins', ['vst']],
  ],
}

/** Gli effetti di un tipo in gruppi [nome, effetti], saltando i gruppi vuoti. */
export function perCategoria(effects, kind) {
  const resto = new Map((effects || []).filter((e) => e.kind === kind).map((e) => [e.name, e]))
  const gruppi = CATEGORIE[kind].map(([nome, nomi]) => {
    const voci = nomi.map((n) => resto.get(n)).filter(Boolean)
    voci.forEach((e) => resto.delete(e.name))
    return [nome, voci]
  })
  if (resto.size) gruppi.push(['Other', [...resto.values()]])
  return gruppi.filter(([, voci]) => voci.length)
}

/**
 * I parametri dei titoli hanno nomi italiani: sono quelli dell'API (``vars``) e
 * dei progetti salvati, quindi non si toccano. Chi monta li legge in inglese.
 */
export const PARAMETRI = {
  nome: 'Name', ruolo: 'Role', colore: 'Colour', titolo: 'Title', sottotitolo: 'Subtitle', testo: 'Text',
  posizione: 'Position', sfondo: 'Background', da: 'From', a: 'To', decimali: 'Decimals', prefisso: 'Prefix',
  suffisso: 'Suffix', etichetta: 'Label', numero: 'Number', testo_colore: 'Text colour', autore: 'Author',
  dati: 'Data', x: 'X (%)', y: 'Y (%)', larghezza: 'Width', altezza: 'Height', handle: 'Handle', angolo: 'Angle',
  valore: 'Value', delta: 'Change', voci: 'Steps', sinistra: 'Left heading', sinistra_testo: 'Left text',
  destra: 'Right heading', destra_testo: 'Right text', direzione: 'Direction', forza: 'Strength', app: 'App',
  luogo: 'Place', dettaglio: 'Detail', fatto: 'Done text', prezzo: 'Price', vecchio: 'Old price', badge: 'Badge',
  strisce: 'Blinds',
}

/** Vero se ogni parola cercata sta in uno dei testi. */
export function corrisponde(q, ...testi) {
  const t = testi.filter(Boolean).join(' ').toLowerCase()
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((p) => t.includes(p))
}
