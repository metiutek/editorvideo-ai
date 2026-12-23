/**
 * Le pagine dell'editor, scelte dalla barra in basso: lo stesso progetto, ma
 * con davanti solo gli strumenti di quel lavoro. "Edit" ha tutto.
 *
 *   sinistra   schede del pannello di sinistra
 *   cartelle   cartelle del browser degli effetti (null = tutte)
 *   destra     schede del pannello di destra; la prima e' quella che si apre
 *   sezioni    sezioni dell'inspector (null = tutte)
 *   tracce     'video' | 'audio' | null: quali corsie mostra la timeline
 *   misure     dove si ricordano larghezza a destra e altezza della timeline
 */
export const PAGINE = [
  { id: 'edit', nome: 'Edit', icona: 'taglia', aiuto: 'Everything: cut, arrange, all the tools',
    sinistra: ['media', 'libreria', 'marker', 'web'], destra: ['chat', 'props', 'scope', 'mixer', 'cover'] },
  { id: 'video', nome: 'Video', icona: 'video', aiuto: 'Picture only: effects, transitions, position, speed',
    sinistra: ['libreria', 'media', 'marker'], media: 'video', cartelle: ['Video effects', 'Transitions', 'Generators'],
    destra: ['props', 'chat'], sezioni: ['transform', 'compositing', 'fx-video', 'fades', 'speed', 'clip', 'format'], tracce: 'video' },
  { id: 'titoli', nome: 'Titles', icona: 'testo', aiuto: 'Text, titles, graphics and particles',
    sinistra: ['libreria', 'marker'], cartelle: ['Titles and graphics', 'Generators'],
    destra: ['props', 'cover', 'chat'], sezioni: ['text', 'transform', 'compositing', 'fades', 'clip', 'html'], tracce: 'video' },
  { id: 'colore', nome: 'Color', icona: 'grade', aiuto: 'Grade: wheels, curves, scopes and looks',
    sinistra: ['libreria', 'marker'], cartelle: ['Looks'],
    destra: ['colore', 'scope', 'props', 'chat'], sezioni: ['fx-video', 'compositing'], tracce: 'video', misure: 'colore' },
  { id: 'audio', nome: 'Audio', icona: 'audio', aiuto: 'Sound only: mixer, voice, audio effects, loudness',
    sinistra: ['libreria', 'media', 'marker'], media: 'audio', cartelle: ['Audio effects', 'Audio presets'],
    destra: ['mixer', 'props', 'chat'], sezioni: ['audio', 'fx-audio', 'clip', 'loudness', 'ducking'], tracce: 'audio', misure: 'audio' },
  { id: 'consegna', nome: 'Deliver', icona: 'esporta', aiuto: 'Export the file, make the cover, publish',
    sinistra: ['esporta', 'marker'], destra: ['cover', 'chat'] },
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

export const pagina = (id) => PAGINE.find((p) => p.id === id) || PAGINE[0]

/** Il nome della scheda in questa pagina: la libreria dei soli titoli non si chiama "Effects". */
export const nomeScheda = (p, s) => (s === 'libreria' && p.id === 'titoli' ? 'Titles'
  : s === 'libreria' && p.id === 'colore' ? 'Looks' : s === 'media' && p.id === 'audio' ? 'Sounds' : SCHEDE[s][0])

/** Le corsie da mostrare: sulla pagina audio restano le riprese che suonano. */
export const corsie = (tracks, quali, media) => {
  if (!quali) return tracks
  if (quali === 'video') return tracks.filter((t) => t.kind === 'video')
  const suona = new Set((media || []).filter((m) => m.audio).map((m) => m.id))
  return tracks.filter((t) => t.kind === 'audio' || t.clips.some((c) => suona.has(c.media) && !c.audio?.mute))
}
