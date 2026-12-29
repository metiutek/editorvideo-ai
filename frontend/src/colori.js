/**
 * Colori da scegliere con gli occhi: conversioni e palette, senza browser.
 *
 * Nel progetto un colore puo' essere "#rrggbb", un nome ("white"), la forma di
 * ffmpeg ("0xRRGGBB") e portare l'opacita' in coda ("black@0.5"). Chi sceglie
 * vede un quadratino: il nome non si deve ne' leggere ne' sapere.
 */
const NOMI = { white: '#ffffff', black: '#000000', red: '#ff0000', green: '#008000', lime: '#00ff00', blue: '#0000ff',
  yellow: '#ffff00', cyan: '#00ffff', aqua: '#00ffff', magenta: '#ff00ff', fuchsia: '#ff00ff', orange: '#ffa500',
  purple: '#800080', violet: '#ee82ee', pink: '#ffc0cb', brown: '#a52a2a', gray: '#808080', grey: '#808080',
  silver: '#c0c0c0', gold: '#ffd700', navy: '#000080', teal: '#008080', maroon: '#800000', olive: '#808000',
  crimson: '#dc143c', tomato: '#ff6347', coral: '#ff7f50', salmon: '#fa8072', turquoise: '#40e0d0', indigo: '#4b0082',
  beige: '#f5f5dc', ivory: '#fffff0', khaki: '#f0e68c', lavender: '#e6e6fa', skyblue: '#87ceeb' }

/** "#rrggbb" del colore, o null se non lo si riconosce. L'opacita' in coda non conta. */
export function aHex(v) {
  const s = String(v ?? '').trim().toLowerCase().split('@')[0].replace(/^0x/, '#')
  if (NOMI[s]) return NOMI[s]
  if (/^#[0-9a-f]{3,4}$/.test(s)) return `#${[...s.slice(1, 4)].map((c) => c + c).join('')}`
  if (/^#[0-9a-f]{6}([0-9a-f]{2})?$/.test(s)) return s.slice(0, 7)
  const m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(s)
  if (m) return `#${m.slice(1, 4).map((n) => Math.min(255, +n).toString(16).padStart(2, '0')).join('')}`
  return null
}

/** Il colore scelto con l'opacita' che aveva quello di prima ("black@0.5" resta mezzo trasparente). */
export function conOpacita(nuovo, vecchio) {
  const s = String(vecchio ?? '').trim()
  const coda = /@[\d.]+$/.exec(s)
  if (coda) return nuovo + coda[0]
  if (/^#[0-9a-f]{8}$/i.test(s)) return nuovo + s.slice(7)
  const m = /^rgba\(.*[,/]\s*([\d.]+)\s*\)$/i.exec(s)
  if (m) return nuovo + Math.round(Math.min(1, +m[1]) * 255).toString(16).padStart(2, '0')
  return nuovo
}

const hsl = (h, s, l) => {
  const a = s * Math.min(l, 1 - l)
  const f = (n) => {
    const k = (n + h / 30) % 12
    return Math.round((l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255).toString(16).padStart(2, '0')
  }
  return `#${f(0)}${f(8)}${f(4)}`
}

/** Tinta (0-360) e saturazione (0-1) di un colore: per "correggi solo questo colore". */
export function tintaDi(v) {
  const x = aHex(v)
  if (!x) return null
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16) / 255)
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b)
  if (!d) return { h: 0, s: 0 }
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return { h: Math.round((h * 60 + 360) % 360), s: d / max }
}

const TINTE = [0, 22, 40, 52, 85, 140, 172, 198, 218, 255, 288, 330]
/** Dodici per riga: i grigi, poi le stesse tinte da chiare a scure. */
export const PALETTE = [
  Array.from({ length: 12 }, (_, i) => hsl(0, 0, 1 - i / 11)),
  ...[[0.9, 0.84], [0.95, 0.68], [0.92, 0.54], [0.85, 0.4], [0.75, 0.24]].map(([s, l]) => TINTE.map((h) => hsl(h, s, l))),
]

/** I colori gia' usati nel video, dal piu' usato: riprenderli tiene insieme la grafica. */
export function coloriUsati(project, massimo = 12) {
  const conta = new Map()
  const piu = (v) => { const h = aHex(v); if (h) conta.set(h, (conta.get(h) || 0) + 1) }
  for (const c of (project?.tracks || []).flatMap((t) => t.clips)) {
    if (c.type === 'color') piu(c.color)
    if (c.type === 'text') {
      piu(c.text?.color)
      if (c.text?.box) piu(c.text.box_color)
      if (c.text?.border_width > 0) piu(c.text.border_color)
    }
    if (c.type === 'html') for (const h of new Set(String(c.html || '').match(/#[0-9a-f]{6}\b/gi) || [])) piu(h)
    for (const e of c.effects || []) if (e.params?.color) piu(e.params.color)
  }
  return [...conta].sort((a, b) => b[1] - a[1]).slice(0, massimo).map(([h]) => h)
}
