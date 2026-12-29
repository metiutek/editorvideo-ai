/**
 * L'istante che si sta sentendo, al fotogramma.
 *
 * Durante la riproduzione la testina di React si aggiorna dieci volte al
 * secondo: basta ai numeri, non a un'onda che scorre. Chi disegna a ogni
 * fotogramma chiede qui, e fra un aggiornamento e l'altro il tempo continua.
 */
const stato = { t: 0, quando: 0, velocita: 0 }

/** Lo scrive App a ogni spostamento della testina; velocita 0 = ferma. */
export function segnaTempo(t, velocita = 0, adesso = performance.now()) {
  Object.assign(stato, { t, velocita, quando: adesso })
}

/** Se gli aggiornamenti si fermano (il video aspetta) si ferma anche il tempo. */
export const tempoOra = (adesso = performance.now()) =>
  stato.t + stato.velocita * Math.max(0, Math.min(0.3, (adesso - stato.quando) / 1000))

export const scorre = () => stato.velocita > 0
