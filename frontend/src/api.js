// Unico punto di contatto con il backend.

async function req(url, options) {
  const res = await fetch(url, options)
  if (!res.ok) {
    let detail = res.statusText
    try {
      detail = (await res.json()).detail || detail
    } catch { /* risposta non JSON */ }
    const err = new Error(detail)
    err.status = res.status    // chi riprova distingue un rifiuto da un guasto
    throw err
  }
  return res.status === 204 ? null : res.json()
}

export const api = {
  state: () => req('/api/state'),
  // solo progetto, percorso e revisione: si chiede a ogni evento "project"
  project: () => req('/api/project'),
  recenti: () => req('/api/recenti'),

  // i file dei progetti (progetti.py): duplicare, rinominare, spostare, eliminare nel cestino
  chiudiProgetto: () => req('/api/project/close', { method: 'POST' }),
  duplicaProgetto: (path, nome, raccolta) => req('/api/progetto/duplica', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, nome, raccolta }) }),
  rinominaProgetto: (path, nome) => req('/api/progetto/rinomina', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, nome }) }),
  spostaProgetto: (path, dove) => req('/api/progetto/sposta', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, ...dove }) }),
  eliminaProgetto: (path) => req(`/api/progetto?path=${encodeURIComponent(path)}`, { method: 'DELETE' }),
  cestino: () => req('/api/progetti/cestino'),
  ripristina: (id) => req('/api/progetti/cestino/ripristina', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) }),
  svuotaCestino: (id) => req(`/api/progetti/cestino${id ? `?id=${encodeURIComponent(id)}` : ''}`, { method: 'DELETE' }),
  // raccolte: tanti video con memoria e riferimenti comuni (raccolte.py)
  raccolte: () => req('/api/raccolte'),
  creaRaccolta: (nome, cartella, descrizione) => req('/api/raccolte', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nome, cartella, descrizione }) }),
  dimenticaRaccolta: (path) => req(`/api/raccolte?path=${encodeURIComponent(path)}`, { method: 'DELETE' }),
  raccolta: (path) => req(`/api/raccolta?path=${encodeURIComponent(path)}`),
  modificaRaccolta: (path, nome, descrizione) => req('/api/raccolta', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, nome, descrizione }) }),
  memoriaRaccolta: (path, testo) => req('/api/raccolta/memoria', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, testo }) }),
  aggiungiRiferimenti: (path, files) => req('/api/raccolta/riferimenti', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, files }) }),
  // file di informazioni e skill della raccolta
  aggiungiDocumenti: (path, files) => req('/api/raccolta/documenti', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, files }) }),
  caricaDocumenti: (path, files) => {
    const fd = new FormData()
    fd.append('path', path)
    for (const f of files) fd.append('files', f)
    return req('/api/raccolta/documenti/carica', { method: 'POST', body: fd })
  },
  documento: (path, file) => req(`/api/raccolta/documento?path=${encodeURIComponent(path)}&file=${encodeURIComponent(file)}`),
  scriviDocumento: (path, file, testo) => req('/api/raccolta/documento', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, file, testo }) }),
  togliDocumento: (path, file) => req(`/api/raccolta/documento?path=${encodeURIComponent(path)}&file=${encodeURIComponent(file)}`, { method: 'DELETE' }),
  creaSkillRaccolta: (path, body) => req('/api/raccolta/skill', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, ...body }) }),
  installaSkillRaccolta: (path, source) => req('/api/raccolta/skill/installa', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, source }) }),
  caricaSkillRaccolta: (path, file) => {
    const fd = new FormData()
    fd.append('path', path)
    fd.append('file', file)
    return req('/api/raccolta/skill/carica', { method: 'POST', body: fd })
  },
  togliSkillRaccolta: (path, nome) => req(`/api/raccolta/skill?path=${encodeURIComponent(path)}&nome=${encodeURIComponent(nome)}`, { method: 'DELETE' }),
  caricaRiferimenti: (path, files) => {
    const fd = new FormData()
    fd.append('path', path)
    for (const f of files) fd.append('files', f)
    return req('/api/raccolta/riferimenti/carica', { method: 'POST', body: fd })
  },
  notaRiferimento: (path, file, nota) => req('/api/raccolta/riferimento', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, file, nota }) }),
  togliRiferimento: (path, file) => req(`/api/raccolta/riferimento?path=${encodeURIComponent(path)}&file=${encodeURIComponent(file)}`, { method: 'DELETE' }),
  // v: cambia quando cambiano i riferimenti, cosi' un file sostituito non resta in cache
  immagineRaccolta: (path, file, v = 0) => `/api/raccolta/immagine?path=${encodeURIComponent(path)}&file=${encodeURIComponent(file)}&v=${v}`,
  videoRaccolta: (body) => req('/api/raccolta/video', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),

  // preset: un nome ('1080p') o un formato ('9:16'); extra: { size, fps }
  createProject: (path, name, preset, extra = {}) =>
    req('/api/project/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, name, preset, ...extra }),
    }),

  openProject: (path) =>
    req('/api/project/open', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path }),
    }),

  // Ogni modifica passa di qui: stesso metodo che usa l'agente via MCP.
  op: (name, args = {}) =>
    req(`/api/op/${name}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    }),

  browse: (path) => req(`/api/browse${path ? `?path=${encodeURIComponent(path)}` : ''}`),
  waveform: (id) => req(`/api/media/${id}/waveform`),
  strip: (id, height = 44) => req(`/api/media/${id}/strip?height=${height}`),
  // quando il proxy e' pronto l'indirizzo cambia: il <video> lo ricarica invece
  // di restare sul file originale che non sapeva decodificare
  streamUrl: (id, media) => `/api/media/${id}/stream${media?.proxy ? '?p=1' : ''}`,
  // documento di una clip html con l'orologio virtuale: v cambia col contenuto
  htmlUrl: (id, v) => `/api/html/${id}?v=${v}`,

  // un link letto (pagina) o scaricato (immagine, video, audio) come riferimento
  chatLink: (url) =>
    req('/api/chat/link', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    }),

  // plugin audio VST installati e i parametri di uno
  plugins: () => req('/api/plugins'),
  pluginParams: (file) => req(`/api/plugin/parametri?file=${encodeURIComponent(file)}`),

  // file allegati a un messaggio per l'assistente (immagini, PDF, testi, media)
  allega: (files) => {
    const form = new FormData()
    for (const f of files) form.append('files', f)
    return req('/api/chat/allega', { method: 'POST', body: form })
  },

  // import per riferimento, a blocchi: i file illeggibili tornano in ``scartati``
  importa: (paths, folder = '') =>
    req('/api/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paths, folder }),
    }),
  // tutti i file multimediali di una cartella, sottocartelle comprese
  scan: (path) => req(`/api/scan?path=${encodeURIComponent(path)}`),

  // upload a pezzi dei file trascinati (caricamento.js)
  uploadSpazio: () => req('/api/upload/spazio'),
  uploadStato: (q) => req(`/api/upload/stato?${new URLSearchParams(q)}`),
  uploadPezzo: (q, offset, blob, signal) =>
    req(`/api/upload/pezzo?${new URLSearchParams({ ...q, offset })}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: blob,
      signal,
    }),

  // il monitor esatto: quali pezzi servono attorno a t, e ognuno di loro (monitor.js)
  caratteri: () => req('/api/fonts'),
  preferenzeCaratteri: (campi) => req('/api/fonts/preferenze', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(campi) }),
  installaCarattere: (fonte) => req('/api/fonts/installa', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fonte }) }),
  caricaCarattere: (file) => {
    const fd = new FormData()
    fd.append('file', file)
    return req('/api/fonts/carica', { method: 'POST', body: fd })
  },
  // il suono prima e dopo un effetto, trenta secondi di timeline da `da`
  onde: (body) => req('/api/onde', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  monitor: (t) => req(`/api/monitor?t=${t.toFixed(3)}`),
  // `arriva` riceve i byte man mano: il server manda il pezzo mentre lo renderizza
  pezzo: async (chiave, signal, arriva) => {
    const r = await fetch(`/api/monitor/${chiave}`, { signal })
    if (!r.ok) throw Object.assign(new Error((await r.json().catch(() => null))?.detail || 'preview failed'), { status: r.status })
    if (!r.body?.getReader) { arriva(new Uint8Array(await r.arrayBuffer())); return }
    const lettore = r.body.getReader()
    for (;;) {
      const { done, value } = await lettore.read().catch((e) => {
        if (e.name === 'AbortError') throw e
        throw Object.assign(new Error('preview interrupted'), { status: 410, tagliato: true })
      })
      if (done) return
      arriva(value)
    }
  },
  // il fotogramma con una regolazione non ancora confermata
  bozza: async (op, args, t, width = 960) => {
    const r = await fetch('/api/frame/bozza', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op, args, t, width }) })
    if (!r.ok) throw new Error('preview failed')
    return r.blob()
  },

  // prova = {effect, clip}: il fotogramma esce come se quell'effetto fosse
  // applicato, ma il progetto non viene toccato
  // inviluppo dei livelli di tracce e master per i misuratori (review.livelli)
  mixerLevels: (revision) => req(`/api/mixer/levels?r=${revision}`),
  // scope grafico del fotogramma (review.SCOPI): la revisione invalida la cache
  scopeUrl: (t, view, revision) =>
    `/api/scope?t=${t.toFixed(3)}&view=${encodeURIComponent(view)}&r=${revision}`,
  frameUrl: (t, revision, width = 960, prova = null) =>
    `/api/frame?t=${t.toFixed(3)}&width=${width}&r=${revision}`
    + (prova?.effect ? `&effect=${encodeURIComponent(prova.effect)}` : '')
    + (prova?.preset ? `&preset=${encodeURIComponent(prova.preset)}` : '')
    + ((prova?.effect || prova?.preset) && prova.clip ? `&clip=${prova.clip}` : '')
    + (prova?.nodo ? `&nodo=${encodeURIComponent(prova.nodo)}` : ''),

  annullaRender: (id) => req(`/api/render/${id}`, { method: 'DELETE' }),
  render: (body) =>
    req('/api/render', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  renderStatus: (id) => req(`/api/render/${id}`),
  buildProxies: () => req('/api/proxies?height=540', { method: 'POST' }),
  loudness: () => req('/api/loudness', { method: 'POST' }),

  // un preset = piu' effetti, applicati in un colpo solo (una sola voce di undo)
  applyPreset: (preset_id, clip_id = null) =>
    req('/api/preset/apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ preset_id, clip_id }),
    }),

  chatReset: () => req('/api/chat/reset', { method: 'POST' }),
  // la conversazione del progetto aperto: si salva accanto al progetto
  chatStoria: () => req('/api/chat/storia'),
  // modello e sforzo del motore attivo, senza perdere la conversazione
  llmRapido: (body) =>
    req('/api/llm/rapido', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  // ferma il turno in corso: le modifiche gia' fatte restano e si annullano con Ctrl+Z
  chatStop: () => req('/api/chat/stop', { method: 'POST' }),
  // un messaggio per il turno in corso: il modello lo legge al prossimo strumento
  chatPosta: (message) =>
    req('/api/chat/posta', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message }),
    }),
  // domande dell'assistente in attesa di risposta (ask_user, conferma export)
  domanda: () => req('/api/domanda'),
  rispondi: (qid, risposte) =>
    req(`/api/domanda/${qid}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ risposte }),
    }),

  // stili di montaggio scritti dall'utente (restano su questo computer)
  stili: () => req('/api/stili'),
  salvaStile: (body) =>
    req('/api/stili', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  eliminaStile: (id) => req(`/api/stili/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  // stile imparato da un video di riferimento (apprendi.py)
  imparaStile: (source, nome) => req('/api/stili/impara', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ source, nome }) }),
  imparaStileFile: (file, nome) => {
    const fd = new FormData()
    fd.append('file', file)
    fd.append('nome', nome || '')
    return req('/api/stili/impara/carica', { method: 'POST', body: fd })
  },

  // una traccia di testi come .srt o .vtt
  esportaSottotitoli: (track, path) =>
    req('/api/subtitles/export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ track, path }),
    }),

  // timeline per e da altri montaggi (interscambio.py): .edl .fcpxml .otio
  esportaTimeline: (path, track = null) =>
    req('/api/timeline/export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, track }),
    }),
  importaTimeline: (path, testo = null) =>
    req('/api/timeline/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, testo }),
    }),

  // particelle su misura: cosa si puo' scegliere, anteprima, quelle salvate
  particelle: () => req('/api/particelle'),
  anteprimaParticelle: (spec, signal) =>
    req('/api/particelle/anteprima', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ spec }),
      signal,
    }),
  salvaParticelle: (body) =>
    req('/api/particelle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  eliminaParticelle: (id) => req(`/api/particelle/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // modello dell'assistente: quale usare e con che chiave (resta su questo computer)
  // voce generata dal testo (tts.py)
  tts: () => req('/api/tts'),
  setTts: (body) =>
    req('/api/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  generaVoce: (body) =>
    req('/api/tts/genera', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  // immagini e video generati (generativo.py)
  gen: () => req('/api/gen'),
  setGen: (body) =>
    req('/api/gen', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  generaMedia: (body) =>
    req('/api/gen/genera', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  // skill e server MCP dell'utente per l'assistente (estensioni.py)
  estensioni: () => req('/api/estensioni'),
  setEstensioni: (body) => req('/api/estensioni', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  collegaEstensioni: () => req('/api/estensioni/collega', { method: 'POST' }),
  // skill di montaggio in ~/.vedit/skills: valgono a ogni livello d'accesso
  creaSkill: (body) => req('/api/estensioni/skill', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  installaSkill: (source) => req('/api/estensioni/skill/installa', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ source }) }),
  caricaSkill: (file) => {
    const fd = new FormData()
    fd.append('file', file)
    return req('/api/estensioni/skill/carica', { method: 'POST', body: fd })
  },
  eliminaSkill: (nome) => req(`/api/estensioni/skill/${encodeURIComponent(nome)}`, { method: 'DELETE' }),
  // web: cercare, scaricare (web.py)
  web: () => req('/api/web'),
  setWeb: (body) => req('/api/web', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  cercaWeb: (query, tipo, signal) =>
    req('/api/web/cerca', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query, tipo }), signal }),
  scaricaWeb: (urls) => req('/api/web/scarica', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ urls }) }),
  // pubblicare sui social (social.py)
  social: () => req('/api/social'),
  setSocial: (body) => req('/api/social', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  loginYoutube: () => req('/api/social/login/youtube', { method: 'POST' }),
  scollegaSocial: (p) => req(`/api/social/scollega/${p}`, { method: 'POST' }),
  pubblica: (body) => req('/api/social/pubblica', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  statoPubblica: (id) => req(`/api/social/pubblica/${id}`),
  // memoria comune a tutti i progetti (~/.vedit/MEMORIA.md)
  memoria: (scope = 'all') => req(`/api/memoria?scope=${scope}`),
  copertina: () => req('/api/cover'),
  // copertine dai fotogrammi migliori del montaggio (Store.make_covers)
  faiCopertine: (body) => req('/api/cover/make', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  // stile misurato sui video esportati (gusto.py)
  gusto: () => req('/api/gusto'),
  azzeraGusto: () => req('/api/gusto', { method: 'DELETE' }),
  // microfono della chat: la voce diventa testo su questo computer (dettatura.py)
  dettatura: () => req('/api/dettatura'),
  preparaDettatura: () => req('/api/dettatura/prepara', { method: 'POST' }),
  trascriviVoce: (audio, lingue) => {
    const form = new FormData()
    form.append('file', audio, 'voce')
    form.append('lingue', lingue)
    return req('/api/dettatura', { method: 'POST', body: form })
  },
  salvaMemoria: (testo, scope = 'all') =>
    req(`/api/memoria?scope=${scope}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ testo }),
    }),
  llm: () => req('/api/llm'),
  setLlm: (body) =>
    req('/api/llm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
}

/**
 * Un turno con l'assistente. Gli eventi arrivano mentre il modello lavora
 * (testo, strumenti in esecuzione), quindi si legge il flusso invece di
 * aspettare la risposta completa.
 */
export async function chat(message, refs, stile, onEvent, signal) {
  const res = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message, refs, stile }),
    signal,
  })
  if (!res.ok) {
    let detail = res.statusText
    try { detail = (await res.json()).detail || detail } catch { /* non JSON */ }
    throw new Error(detail)
  }
  const reader = res.body.getReader()
  const dec = new TextDecoder()
  let buf = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buf += dec.decode(value, { stream: true })
    // SSE: un evento per blocco separato da riga vuota
    let i
    while ((i = buf.indexOf('\n\n')) !== -1) {
      const line = buf.slice(0, i).trim()
      buf = buf.slice(i + 2)
      if (line.startsWith('data:')) {
        try { onEvent(JSON.parse(line.slice(5))) } catch { /* blocco parziale */ }
      }
    }
  }
}

export function connectEvents(onEvent) {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws'
  let sock
  let closed = false
  let retry
  const open = () => {
    sock = new WebSocket(`${proto}://${location.host}/ws`)
    sock.onmessage = (e) => onEvent(JSON.parse(e.data))
    sock.onclose = () => {
      if (closed) return
      onEvent({ type: 'disconnected' })
      retry = setTimeout(open, 1500)
    }
  }
  open()
  return () => { closed = true; clearTimeout(retry); sock?.close() }
}
