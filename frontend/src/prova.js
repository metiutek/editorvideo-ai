/**
 * Guardare una regolazione mentre la si fa.
 *
 * I comandi chiamano sempre la stessa funzione (`onChange`, che finisce in
 * `run`). Durante il trascinamento la chiamano dentro `provando`: `run` se ne
 * accorge e invece di modificare il progetto la mostra soltanto. Cosi' ogni
 * cursore del programma ha l'anteprima, senza che nessun pannello lo sappia.
 */
let attiva = false

export const inProva = () => attiva

export function provando(fn) {
  attiva = true
  try { return fn() } finally { attiva = false }
}

/** La parte di una prova che il browser sa mostrare da solo, subito (vedi conRitocco). */
export function ritoccoDi(prova) {
  const a = prova?.args
  if (!a?.clip_id) return null
  const { clip_id: id, ...resto } = a
  if (prova.op === 'set_transform') return { id, transform: resto }
  if (prova.op === 'set_text') return { id, text: resto }
  if (prova.op === 'update_effect') return { id, effetto: { index: a.index, params: a.params || {} } }
  return null
}
