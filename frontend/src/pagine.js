/**
 * Le pagine dell'editor, scelte dalla barra in basso: lo stesso progetto, ma
 * con davanti solo gli strumenti di quel lavoro. Una scheda sta nella pagina a
 * cui serve e basta: gli strumenti di misura su Color, il mixer su Audio, la
 * copertina su Deliver. Tutte in fila su Edit non si capiva dove guardare.
 *
 *   sinistra   schede del pannello di sinistra
 *   cartelle   cartelle del browser degli effetti (null = tutte)
 *   gruppi     di una cartella, solo questi gruppi e in quest'ordine
 *   destra     schede del pannello di destra; la prima e' quella che si apre
 *   sezioni    sezioni dell'inspector (null = tutte)
 *   tracce     'video' | 'audio' | null: quali corsie mostra la timeline
 *   misure     dove si ricordano larghezza a destra e altezza della timeline
 */
export const PAGINE = [
  { id: 'edit', nome: 'Edit', icona: 'taglia', aiuto: 'Cut, arrange, titles, effects',
    sinistra: ['media', 'libreria', 'marker', 'web'], destra: ['chat', 'props'] },
  { id: 'effetti', nome: 'Effects', icona: 'nodi', aiuto: 'Compositing with nodes: chain, reorder and mask effects step by step',
    sinistra: ['libreria'], cartelle: ['Effects', 'Transitions', 'Particles'],
    gruppi: { Effects: ['Keying', 'Stylise', 'Blur and sharpen', 'Transform', 'Regions and callouts', 'Repair', 'Captions', 'Other'] },
    destra: ['props', 'chat'], sezioni: ['text', 'fx-video', 'compositing', 'fades', 'html'], tracce: 'video', misure: 'effetti', nodi: true },
  { id: 'colore', nome: 'Color', icona: 'grade', aiuto: 'Grade: wheels, curves, scopes and looks',
    sinistra: ['libreria'], cartelle: ['Looks', 'Effects'], gruppi: { Effects: ['Colour'] },
    destra: ['colore', 'scope', 'props', 'chat'], sezioni: ['fx-video', 'compositing'], tracce: 'video', misure: 'colore' },
  { id: 'audio', nome: 'Audio', icona: 'audio', aiuto: 'Sound only: mixer, voice, audio effects, loudness',
    sinistra: ['libreria', 'media'], media: 'audio', cartelle: ['Audio'],
    destra: ['mixer', 'props', 'chat'], sezioni: ['audio', 'fx-audio', 'clip', 'loudness', 'ducking'], tracce: 'audio', misure: 'audio' },
  { id: 'consegna', nome: 'Deliver', icona: 'esporta', aiuto: 'Export the file, make the cover, publish',
    sinistra: ['esporta'], destra: ['cover', 'chat'] },
]

export const SCHEDE = {
  media: ['Media', 'Files imported in this project'],
  libreria: ['Effects', 'Effects, looks, transitions, titles and generators'],
  marker: ['Markers', 'Notes and points on the timeline'],
  web: ['Web', 'Search the web for images, videos and facts'],
  esporta: ['Export', 'File, codec and quality'],
  props: ['Inspector', 'Properties of the selected clip, or of the project'],
  chat: ['Assistant', 'Ask for a change in your own words'],
  colore: ['Grade', 'Wheels, curves and areas for the clip under the playhead'],
  scope: ['Scopes', 'Waveform, parade, vectorscope, histogram'],
  mixer: ['Mixer', 'Faders, mute and solo, meters, stereo or 5.1'],
  cover: ['Cover', 'The thumbnail of the video, full size and as it looks in a feed'],
}

/** La pagina che ha una scheda: questa se ce l'ha, se no la prima che la mostra. */
export const paginaDi = (id, lato, scheda) => (pagina(id)[lato].includes(scheda) ? id
  : (PAGINE.find((p) => p[lato].includes(scheda)) || PAGINE[0]).id)

export const pagina = (id) => PAGINE.find((p) => p.id === id) || PAGINE[0]

/** Il nome della scheda in questa pagina: quella del colore non si chiama "Effects". */
export const nomeScheda = (p, s) => (s === 'libreria' && p.id === 'colore' ? 'Colour' : s === 'media' && p.id === 'audio' ? 'Sounds' : SCHEDE[s][0])

/** Le corsie da mostrare: sulla pagina audio restano le riprese che suonano. */
export const corsie = (tracks, quali, media) => {
  if (!quali) return tracks
  if (quali === 'video') return tracks.filter((t) => t.kind === 'video')
  const suona = new Set((media || []).filter((m) => m.audio).map((m) => m.id))
  return tracks.filter((t) => t.kind === 'audio' || t.clips.some((c) => suona.has(c.media) && !c.audio?.mute))
}
