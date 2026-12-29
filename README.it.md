<p align="center"><img src="docs/logo/logo.png" alt="logo di vedit" width="120"/></p>

# vedit

> 🇬🇧 English version (and the PyPI page): [README.md](README.md).

Editor video non lineare con **tre modi di guidarlo sullo stesso motore**: un'interfaccia
web per montare a mano, un assistente in chat dentro l'editor, e un server MCP per farci
lavorare un agente da fuori.

![vedit: lo dici, l'agente monta in timeline, controlla il suo lavoro e tu resti al comando con Ctrl+Z](docs/vedit-promo.gif)

## Installazione — 3 passi

**1. Installa uv** (installa le app Python al posto tuo). Poi **chiudi e riapri il terminale**.

| Windows (PowerShell) | macOS | Linux |
|---|---|---|
| `winget install astral-sh.uv` | `brew install uv` | `curl -LsSf https://astral.sh/uv/install.sh \| sh` |

**2. Installa vedit e ffmpeg**

```bash
uv tool install vedit-mcp
vedit install-ffmpeg
```

Se il terminale dice che `vedit` non è riconosciuto: `uv tool update-shell`, poi chiudi e
riapri il terminale.

**3. Apri l'editor**

```bash
vedit ui
```

Si apre nel browser su <http://127.0.0.1:8760>. Fatto.

**Facoltativo — far montare a Claude Code:** `claude mcp add vedit -- vedit-mcp`. Questo
collega soltanto Claude Code a vedit, non installa niente: prima fai il passo 2.

Qualcosa non va? `vedit doctor` dice cosa manca e come sistemarlo.

**Aggiornare** all'ultima versione: `uv tool upgrade vedit-mcp`.

## Come si usa — il giro in 2 minuti

1. **Nuovo progetto** (barra in alto → *new*): scegli il formato — 16:9 per YouTube, 9:16
   per Reels/Shorts/TikTok, 1:1, 4:5… — e la qualità. Si cambia anche dopo dal pulsante del
   formato nella barra in alto.
2. **Aggiungi il materiale**: trascina i file sulla finestra, oppure cerca sul web dalla
   scheda **web** a sinistra e clicca *Add* su una foto o un video.
3. **Chiedi all'assistente** (pannello destro → *assistant*): la prima volta scegli un
   modello — se hai Claude Code installato non c'è niente da configurare. Poi scrivi cosa
   vuoi: *"fammi un video verticale di 30 secondi con queste clip, a tempo di musica, con
   i titoli"*. Il montaggio compare in timeline mentre lavora; Ctrl+Z annulla tutto.
   Un clic sulla pastiglia del modello in cima alla chat cambia modello e **sforzo**; ogni
   progetto tiene **la sua conversazione**, e riaprendolo riparti da dove eri.
4. **Voce fuori campo**: barra in alto → *voice*, scrivi il testo, *generate and add*. La
   voce di sistema funziona senza configurare niente; OpenAI, ElevenLabs o Piper suonano
   meglio.
5. **Esporta** (barra in alto → *export*), poi se vuoi **pubblica** su YouTube o TikTok
   (barra in alto → *publish*, accesso una volta sola).

**Codex con ChatGPT** funziona direttamente nel pannello dell'assistente. Installa la Codex
CLI aggiornata con `npm install -g @openai/codex`, poi `codex login` e scegli ChatGPT se non
hai ancora fatto l'accesso. In vedit clicca il modello attivo, apri **all model settings**,
seleziona **Codex** sotto **Claude Code** e clicca **use this**. Lascia vuoto il modello per
quello predefinito. Nessuna chiave API. Se l'eseguibile non e' nel PATH, indica il percorso
completo in `VEDIT_CODEX`.

Codex usa il server MCP dell'editor, con comandi di shell e server MCP esterni disattivati.
Ogni richiesta porta il contesto della conversazione del progetto e le immagini allegate.
Del girato Codex puo' guardare fotogrammi campionati, cambi di scena e trascrizioni; dell'audio
livelli, silenzi e battiti. La chat non manda al modello flussi audio o video completi.

L'assistente **ricorda le tue preferenze fra un progetto e l'altro** (formato abituale,
stile, voce…): le vedi e le correggi dal pulsante col segnalibro nella scheda assistente.
Nelle impostazioni del modello, *what the assistant can use* gli fa usare anche **le tue
skill, i server MCP, i plugin e Chrome** — o tutto il computer, se lo scegli tu.

---

Il progetto è un documento JSON. Il render è una funzione pura di quel documento, compilata
in un unico `filter_complex` di ffmpeg: niente stato nascosto, lo stesso progetto produce
sempre lo stesso file. Ed è il motivo per cui i tre modi non possono divergere — passano
tutti dalle stesse operazioni.

---

## Indice

- [Installazione — 3 passi](#installazione--3-passi)
- [Come si usa — il giro in 2 minuti](#come-si-usa--il-giro-in-2-minuti)
- [Usarlo senza installare niente](#usarlo-senza-installare-niente)
- [Installazione in un comando (per modificarlo)](#installazione-in-un-comando-per-modificarlo)
- [Darlo in mano a un agente](#darlo-in-mano-a-un-agente)
- [Requisiti](#requisiti)
- [Installazione](#installazione)
- [Avvio](#avvio)
- [L'interfaccia, pannello per pannello](#linterfaccia-pannello-per-pannello)
  - [Media](#1-media-pannello-sinistro-scheda-media)
  - [Effetti](#2-effetti-pannello-sinistro-scheda-effects)
  - [Monitor e anteprima](#3-monitor-e-anteprima-centro)
  - [Timeline e tracce](#4-timeline-e-tracce-in-basso)
  - [Inspector](#5-inspector-pannello-destro-scheda-inspector)
  - [Assistente](#6-assistente-pannello-destro-scheda-assistente)
  - [Esportare](#7-esportare)
- [Scorciatoie da tastiera](#scorciatoie-da-tastiera)
- [Riga di comando](#riga-di-comando)
- [Uso da agente (MCP)](#uso-da-agente-mcp)
- [Cosa sa fare](#cosa-sa-fare)
- [Keyframe](#keyframe)
- [Come è fatto](#come-è-fatto)
- [Test](#test)
- [Limiti noti](#limiti-noti)

---

## Usarlo senza installare niente

I tre passi sono [in cima alla pagina](#installazione--3-passi). Dettagli:

- Su PyPI il pacchetto si chiama **`vedit-mcp`** (il nome `vedit` era occupato; i comandi
  restano `vedit` e `vedit-mcp`). L'interfaccia compilata è già dentro: niente da costruire.
- `claude mcp add` *registra* soltanto il server in Claude Code, non installa niente. Senza il
  passo 2 il comando `vedit` non esiste.
- Senza installare in modo permanente: `uvx --from vedit-mcp vedit ui` lo scarica e lo avvia.
- Con pipx: `pipx install vedit-mcp` equivale a `uv tool install`.

Per gli altri client la stessa cosa in JSON (Cursor `.cursor/mcp.json`, Codex, VS Code):

```json
{ "mcpServers": { "vedit": { "command": "vedit-mcp", "args": [] } } }
```

**ffmpeg** è l'unica cosa che pip non può portare con sé, perché è un programma e non un
pacchetto Python. Se manca, non serve cercarlo in giro: `vedit install-ffmpeg` scarica una
build statica (ffmpeg *e* ffprobe) dentro `~/.vedit/bin` — niente amministratore, niente
modifiche al sistema, si disinstalla cancellando la cartella. L'agente ha lo stesso comando
come strumento `install_ffmpeg`. Se ffmpeg è già nel `PATH`, resta quello preferito: di solito
ha più encoder hardware.

Da agente si lavora a parole e si apre l'interfaccia solo quando serve guardare o mettere le
mani: lo strumento **`open_ui`** avvia l'editor nel browser **sullo stesso progetto in
memoria**, quindi le modifiche dell'agente si vedono subito nella timeline e viceversa, senza
salvare o riaprire niente.

**Non serve VS Code.** Chi scarica vedit lancia `vedit ui` (o `uvx --from vedit-mcp vedit ui`)
e lavora nel browser; l'assistente dentro l'app puo' essere Claude Code stesso (vedi
*Assistente*). E l'editor aperto **e' anche un server MCP**, su
`http://127.0.0.1:8760/mcp/`: chi si collega li' lavora sul progetto che si vede nel browser.

```bash
claude mcp add --transport http vedit-live http://127.0.0.1:8760/mcp/
```

---

## Installazione in un comando (per modificarlo)

```bash
git clone https://github.com/metiutek/editorvideo-ai.git
cd editorvideo-ai
python scripts/setup.py
```

Lo script fa tutto: dipendenze Python, interfaccia web compilata, server MCP registrato,
`vedit doctor` e i test veloci come verifica. Stampa una riga per passo e alla fine dice cosa
manca ancora e come rimediare. Rilanciarlo è sicuro: quello che è già a posto viene saltato.

```bash
python scripts/setup.py --venv             # dipendenze in .venv invece che nell'interprete corrente
python scripts/setup.py --install-ffmpeg   # prova a installare ffmpeg con winget / brew / apt
python scripts/setup.py --no-frontend      # solo CLI e MCP, niente interfaccia web
python scripts/setup.py --rebuild          # ricompila la UI dopo aver toccato frontend/src
python scripts/setup.py --json             # esito come JSON, per gli script e per gli agenti
```

Poi:

```bash
vedit ui                                   # http://127.0.0.1:8760
```

L'unica cosa che lo script non può inventarsi è **ffmpeg**: se manca e `--install-ffmpeg` non
riesce, installalo a mano ([ffmpeg.org](https://ffmpeg.org/download.html)) o indica i binari con
`VEDIT_FFMPEG` / `VEDIT_FFPROBE`. Chi preferisce i passaggi a mano li trova in
[Installazione](#installazione).

---

## Darlo in mano a un agente

Serve solo l'indirizzo della repo. Da incollare al proprio agente di codice:

> Clona `https://github.com/metiutek/editorvideo-ai.git`, entra nella cartella, leggi `AGENTS.md`
> e installa tutto seguendo quelle istruzioni. Poi dimmi com'è andata.

`AGENTS.md` (che `CLAUDE.md` importa, così vale per Claude Code, Codex, Cursor e gli altri)
contiene il comando di installazione, i guasti tipici col rimedio, come verificare, la mappa
del codice con le regole per modificarlo e l'uso del server MCP. Con Claude Code c'è anche il
comando `/setup`, che installa e riferisce l'esito.

Finita l'installazione l'agente può **usare** l'editor, non solo compilarlo: `.mcp.json` è già
nella repo e lo script lo allinea all'interprete giusto, quindi il server `vedit` coi suoi
strumenti è disponibile subito (vedi [Uso da agente](#uso-da-agente-mcp)).

---

## Requisiti

| | |
|---|---|
| Python | 3.10 o più recente |
| ffmpeg e ffprobe | nel `PATH`, scaricati con `vedit install-ffmpeg`, o indicati con `VEDIT_FFMPEG` / `VEDIT_FFPROBE` |
| Node.js | 18+, serve **solo** per compilare l'interfaccia la prima volta |
| GPU | facoltativa. NVIDIA/Intel/AMD vengono rilevate e usate da sole per il render |

Verifica ffmpeg con `ffmpeg -version`. Se manca: [ffmpeg.org/download](https://ffmpeg.org/download.html)
(su Windows la build "essentials" di gyan.dev va benissimo).

---

## Installazione

Gli stessi passi che fa `python scripts/setup.py`, uno per uno, per chi li vuole in mano.

```bash
git clone https://github.com/metiutek/editorvideo-ai.git
cd editorvideo-ai

pip install -e .                 # installa i comandi vedit e vedit-mcp
vedit doctor                     # controlla ffmpeg, encoder GPU, filtri disponibili

cd frontend
npm install
npm run build                    # compila l'interfaccia in frontend/dist
cd ..
```

`npm run build` va rifatto solo se modifichi il codice dell'interfaccia. Se ti dimentichi,
il server te lo dice invece di mostrare una pagina bianca.

**Assistente in chat (facoltativo).** Il modello si sceglie dentro l'app, nella scheda
*assistente*: Claude Code o Codex installati sul computer (nessuna chiave), Claude con chiave API,
oppure qualunque servizio compatibile OpenAI (OpenAI, Gemini, OpenRouter, Ollama…). Per usare
Claude con la chiave serve il pacchetto `anthropic`:

```bash
pip install -e ".[chat]"                     # aggiunge il pacchetto anthropic
```

Senza modello configurato tutto il resto funziona identico: la scheda *assistente* mostra
cosa manca invece di fingere di andare.

**Riconoscimento del soggetto (facoltativo).** `detect_subjects`, `track_mask`,
`auto_reframe`, `remove_background` e `pin_to_subject` usano YOLO, che si tira dietro torch — sono giga, quindi non arrivano
con l'installazione normale:

```bash
pip install -e ".[vision]"                   # aggiunge ultralytics
```

**Trascrizione e sottotitoli (facoltativo).** `transcribe`, `make_captions`,
`tighten_speech` e `censor_speech` girano su faster-whisper, che scarica un modello
e macina CPU:

```bash
pip install -e ".[transcribe]"               # aggiunge faster-whisper
```

**Grafica HTML (facoltativo).** Al render le clip html le fotografa Chromium tramite
Playwright, che usa Chrome o Edge gia' installati (senza: `python -m playwright install
chromium`). L'anteprima dal vivo nell'interfaccia funziona anche senza:

```bash
pip install -e ".[html]"                     # aggiunge playwright
```

**Plugin audio (facoltativo).** I plugin VST3 (e AU su Mac) li carica pedalboard; i vecchi
VST2 (`.dll`) non sono supportati:

```bash
pip install -e ".[plugin]"                   # aggiunge pedalboard
```

**Video dalle pagine web (facoltativo).** `web_download` scarica i file diretti da solo; per
le pagine dei video (YouTube, Vimeo, social) usa yt-dlp, che va tenuto aggiornato:

```bash
pip install -e ".[web]"                      # aggiunge yt-dlp
```

Senza gli extra, quegli strumenti dicono cosa manca e il resto dell'editor non se ne
accorge. `numpy` e Pillow invece arrivano sempre: non sono extra, ci stanno sopra
l'analisi del girato, il montaggio a tempo di musica e `preview_grid`.

---

## Avvio

```bash
vedit ui                                     # apre il browser su http://127.0.0.1:8760
vedit ui --project miofilm.json              # aprendo già un progetto
vedit ui --port 9000 --no-browser            # su un'altra porta, senza aprire il browser
```

Il primo progetto lo crei con **nuovo** nella barra in alto: scegli il file `.json` e il
formato (16:9, 9:16 per reel e short, 1:1, 4:5, 21:9, …) con la qualità. Il formato si
cambia anche dopo, dalla risoluzione nella barra di stato. Il `.json` è il progetto:
i video restano dove sono, non vengono copiati.

Un progetto nuovo parte con **una traccia video e una audio**. Ne aggiungi quante ne vuoi,
quando ti servono (vedi [Timeline e tracce](#4-timeline-e-tracce-in-basso)).

---

## L'interfaccia, pannello per pannello

```
┌──────────────────────────────────────────────────────────────────────┐
│ File Edit Clip Insert View Help      project        Publish [Export] │
├───────────────┬──────────────────────────────────┬───────────────────┤
│ Media         │  Program / Source                │ Assistant         │
│ Effects       │  ┌────────────────────────────┐  │ Inspector         │
│ Markers, Web  │  │        monitor             │  │  Video · Audio    │
│               │  └────────────────────────────┘  │  Effects · Timing │
│  (tabs)       │  00:00:01:06   |< < ▶ > >|       │                   │
│               ├──────────────────────────────────┤                   │
│               │  tools · snapping · zoom         │                   │
│               │  timeline: V3 V2 V1 A1 …         │                   │
├───────────────┴──────────────────────────────────┴───────────────────┤
│            Edit  ·  Effects  ·  Color  ·  Audio  ·  Deliver          │
├──────────────────────────────────────────────────────────────────────┤
│ 1920 × 1080 (16:9) · 30 fps · 48 kHz · clips and tracks              │
└──────────────────────────────────────────────────────────────────────┘
```

Ogni comando sta nella **barra dei menu**, con la scorciatoia accanto. Le zone si ridimensionano trascinando i divisori tra loro; le misure restano salvate.

**Pagine.** La barra in fondo cambia pagina, ognuna con solo ciò che serve a quel lavoro: *Edit*
(tutto: taglio, immagine, titoli), *Effects* (effetti speciali, come grafo a nodi),
*Color* (ruote, curve, scope e look, per la clip sotto la testina), *Audio* (mixer, effetti audio, voce,
solo le tracce che suonano) e *Deliver* (export e copertina). `Alt+1` … `Alt+5`, o il menu View. Ogni
pagina ricorda le sue schede; **All tracks** sopra la timeline riporta le tracce nascoste.

### 1. Media (pannello sinistro, scheda *media*)

- **Import** importa file *lasciandoli dove sono*; **importa cartella** prende una cartella
  intera con le sottocartelle (la scheda di una camera, un girato di centinaia di file).
- **Trascinare file dal desktop** dentro la finestra li **copia** in `media/` accanto al
  progetto (il browser non passa il percorso di origine). La copia va a pezzi, con
  avanzamento e pulsante per fermarla, e riprende da dove era rimasta: trascinare di nuovo
  gli stessi file non li ricopia. Per girati pesanti conviene **Import**, che non copia niente.
- Il **pulsante con la cartella** crea una cartella: è solo un'etichetta sul media, non sposta niente su disco.
- **Clic** su un media lo apre nel monitor *sorgente*; **doppio clic** lo accoda in timeline;
  **trascina** su una traccia per metterlo dove vuoi.

### 2. Effetti (pannello sinistro, scheda *Effects*)

Tutto ciò che si può applicare, con **l'immagine del risultato vero**: una cartella alla volta, e una
ricerca che le attraversa tutte.

| Cartella | Contenuto |
|---|---|
| **Effects** | gli effetti divisi per lavoro: colore, sfocatura e nitidezza, riparazione, chiave, stile… |
| **Looks** | catene già tarate: colore (cinema teal & orange, bianco e nero…), stilizzati, ritocco |
| **Transitions** | dissolvenza, iris, tendina e scorrimento nelle quattro direzioni |
| **Titles** | i blocchi animati, coi loro campi da compilare |
| **Particles** | neve, scintille, coriandoli… anche le tue |
| **Audio** | effetti audio e catene per voce e musica |

- **Passa sopra** un effetto video per vederlo sul monitor; **un clic lo applica**; oppure
  **trascinalo sopra una clip**. I campi di una grafica si riempiono dopo, nell'inspector.
- Senza clip selezionata effetti video e look vanno sul **master**, cioè su tutto il video. In
  fondo al pannello c'è sempre scritto dove finirà.
- Un look è solo una catena di effetti: si annulla con **un solo** Ctrl+Z e resta tutto
  regolabile dall'inspector.

La pagina *Effects* mostra il fotogramma sotto la testina come **nodi**: sorgenti, effetti, posizione,
fusioni e uscita, ognuno con la sua immagine vera. Si aggiunge un effetto sul filo, si trascina un nodo per
cambiare l'ordine o passarlo a un'altra clip, `V` manda sul monitor ciò che ne esce. Ogni effetto video
ha un **mix** e una **maschera** (ellisse o riquadro, sfumata, animabile) da piazzare sul monitor. È un'altra
vista delle stesse clip e degli stessi effetti: la timeline è a un pulsante, e non ci sono spazio 3D né
collegamenti liberi.

### 3. Monitor e anteprima (centro)

Due schede: **programma** (la timeline) e **sorgente** (un media da solo).

- Ciò che si vede è **renderizzato da ffmpeg** con lo stesso grafo dell'export, da fermo e in
  riproduzione.
- La timeline si prepara in sottofondo a pezzi di due secondi, dalla testina in poi: la riga verde sul
  righello dice cosa è pronto, e una modifica rifà solo i pezzi che tocca. Un pezzo si guarda mentre si
  sta ancora renderizzando, quindi il play non ne aspetta la fine. Le grafiche HTML in cima le disegna
  il browser dal vivo, con lo stesso motore che le fotografa nell'export. I cursori mostrano l'effetto
  mentre si trascinano. *View → Build proxies* rende tutto molto più rapido.
- **Tutto ciò che si vede si prende**: clic su un titolo, una grafica, un'immagine o una ripresa per
  selezionarla, trascina per spostarla, gli angoli per ridimensionarla, il pomello in alto per ruotarla;
  doppio clic su un titolo per riscriverlo lì. `Shift` tiene dritto, `Ctrl` ignora le guide, `Alt`
  prende quello dietro.
- **Highlight**: disegna un riquadro su qualcosa *dentro* la ripresa e scegli contorno, riflettore,
  sfocatura, mosaico, copertura o colore solo lì.
- **Point out** segna punti o zone per l'assistente; **Ask** fa partire la richiesta dall'elemento
  selezionato.
- Nel monitor *sorgente*: `[` e `]` segnano attacco e stacco, poi **inserisci** mette solo
  quel pezzo alla testina — o lo trascini sulla traccia che vuoi.

### 4. Timeline e tracce (in basso)

**Le tracce non hanno un numero fisso.** Un progetto nuovo ne ha una video e una audio; le
altre si aggiungono con **`+ video`** / **`+ audio`** nella riga in fondo alla colonna dei
nomi (o dal menu *Insert*).

Ogni traccia ha la sua testata:

| Comando | Cosa fa |
|---|---|
| **nome** | doppio clic per rinominarla (`riprese`, `titoli`, `musica`…) |
| **frecce** | sposta la traccia. Per il video l'ordine **è** la sovrapposizione: più in alto = disegnata sopra |
| **occhio / altoparlante** | nasconde il video / silenzia l'audio |
| **S** | *solo*: isola la traccia, le altre dello stesso tipo escono dal render |
| **lucchetto** | blocca: protegge le clip da spostamenti, tagli, effetti ed eliminazioni. È anche l'unico modo di sbloccarla |
| **cestino** | elimina la traccia (chiede conferma se contiene clip) |
| **cursore** | volume della traccia |

Una traccia esclusa dal render si vede subito: corsia sbiadita e nome barrato. Una bloccata
ha il tratteggio diagonale.

Sulle clip:

- **trascina** per spostarle, anche **da una traccia all'altra**;
- **trascina i bordi** per tagliarle;
- aggancio automatico ai bordi delle altre clip e alla testina;
- i **marker** (`M`) sono bandierine con nota, colore e durata: si trascinano, doppio clic per
  modificarli, oppure dalla scheda *Markers* a sinistra;
- le clip video mostrano i fotogrammi, quelle audio la forma d'onda.

Nella barra sopra la timeline ci sono due cursori: **Zoom** (scala dei tempi) e **Tracks**
(altezza). Abbassa l'altezza per tenerne una ventina sott'occhio: sotto una certa soglia
sparisce solo il cursore del volume, i pulsanti restano tutti.

> **Le tracce video servono a sovrapporre.** Un titolo sulla stessa traccia di una ripresa
> ci sta, ma per un PiP, un logo o due riprese sovrapposte a piacere serve una traccia in più.

### 5. Inspector (pannello destro, scheda *Inspector*)

Sezioni richiudibili per la clip selezionata: trasformazione, fusione e livello, audio, effetti,
dissolvenze e transizione, velocità, clip. Quelle chiuse restano chiuse. **Add effect** apre un
elenco con la ricerca; gli effetti applicati stanno nell'ordine in cui lavorano.

Il rombo accanto a un parametro lo rende **animato**: compare l'editor dei keyframe,
con i tempi relativi all'inizio della clip.

Senza selezione mostra il progetto: risoluzione, fps, sfondo, normalizzazione EBU R128 del
mix ed effetti sul master.

### 6. Assistente (pannello destro, scheda *assistente*)

Chiedi una modifica in italiano e viene fatta sul progetto:

> «togli i primi 2 secondi della prima clip»
> «metti una dissolvenza tra le due riprese»
> «rendi il video più cinematografico»
> «sposta la musica su una traccia sua e abbassala di 6 dB»

Gli strumenti che usa **sono le stesse operazioni dei pulsanti**: quello che fa compare in
timeline e lo annulli con Ctrl+Z, esattamente come una tua modifica. Sotto ogni risposta
vedi la lista di cosa ha toccato. Il cestino ricomincia la conversazione.

**Scegli il modello** dalla pastiglia in alto nella scheda, senza variabili d'ambiente e
senza riavviare:

- **Claude Code** installato sul computer: usa il tuo abbonamento, nessuna chiave. Lavora sul
  progetto aperto attraverso il server MCP dell'editor stesso, quindi vedi ogni modifica
  comparire in timeline mentre la fa;
- **Codex** (Codex CLI con accesso ChatGPT): nessuna chiave API, stesso server MCP, solo gli
  strumenti dell'editor;
- **Anthropic** (Claude) con una chiave API;
- qualunque servizio che parla il protocollo **chat/completions di OpenAI**: OpenAI, Google
  Gemini, OpenRouter, Groq, Mistral, DeepSeek, xAI, i modelli locali di **Ollama** o
  **LM Studio**, o un indirizzo qualsiasi che incolli tu.

Le chiavi restano su questo computer in `~/.vedit/llm.json`, mai nel file di progetto.

**Indica i punti.** Sotto la casella del messaggio: **istante** (la testina), **tratto**
(inizio, sposti, fine), **clip** (quella selezionata, oppure "chiedi" nell'inspector),
**area** (disegni un riquadro sull'inquadratura). Ognuno diventa una pastiglia numerata:
scrivi «ingrandisci il titolo nel 2» e il modello riceve il riferimento con il fotogramma
davanti — l'area segnata in rosso, e la sua posizione già convertita negli `x`/`y` di
`set_transform`. Allo stesso modo si aggiungono file (trascinati o incollati, anche uno
screenshot), link (una pagina arriva come testo, un video diretto viene scaricato) e cartelle.

**Chiede, non decide al posto tuo.** Quando una scelta spetta a te — stile, durata, formato,
quale versione tenere — l'assistente mostra una scheda di domande con le opzioni da cliccare
(`ask_user`, disponibile anche a qualunque agente MCP collegato all'editor aperto). **Non
esporta mai di sua iniziativa**: dentro l'editor ogni `render_video` prima ti chiede conferma,
e senza un sì non scrive niente. Ogni passaggio dice su cosa lavora e si apre sui parametri
esatti; **ferma** lo interrompe a metà.

**Stili di montaggio.** Ne scegli uno dalla pastiglia nella chat — cinematografico,
dinamico/social, documentario, vlog, trailer, videoclip, minimal, retro/VHS — e guida ogni
scelta: ritmo dei tagli, transizioni, colore, titoli, musica.

### 7. Esportare

**esporta** apre la finestra di render: file di destinazione, qualità
(`bozza` / `media` / `alta` / `massima`), codec (H.264, HEVC, AV1, VP9) ed eventualmente solo
una porzione della timeline. Per passare il montaggio a Premiere, Resolve, Avid o Final Cut ci
sono **ProRes** e **DNxHR** (ogni fotogramma a sé, 10 bit, in `.mov` o `.mxf`, audio PCM a
24 bit): la qualità sceglie il profilo — Proxy/LB, 422/SQ, HQ, 4444/HQX. L'estensione decide
il contenitore: `.mp4` `.mov` `.mkv` `.mxf` `.webm` `.gif` `.mp3` `.wav`. La barra mostra
l'avanzamento reale di ffmpeg.

Dalla stessa finestra esce la **timeline** per un altro montaggio, senza ricodificare niente:
**FCPXML** (Final Cut, Resolve), **OTIO** (OpenTimelineIO: Resolve, Premiere col plugin, Avid,
pipeline degli studi) con tutte le tracce, oppure un **EDL** CMX3600 per una traccia sola.
Escono tagli, posizioni, velocità (non in FCPXML) e dissolvenze, con i file originali dove
sono; effetti, colore, testi e grafica html restano a vedit, e gli avvisi dicono cosa non è
uscito. Al contrario, scegliendo o trascinando un `.fcpxml`, `.otio` o `.edl` in *importa*,
quella timeline si accoda al progetto con le dissolvenze ricostruite, in un solo passo di undo
(`export_timeline`, `import_timeline` per l'agente).

**Sottotitoli.** Un `.srt`, `.vtt` o `.ass` già fatto, scelto o trascinato in *importa*,
diventa una traccia *sottotitoli* di clip di testo da correggere, spostare e tagliare
(`import_subtitles`). All'export quella traccia esce **impressa** oppure come **traccia di
sottotitoli dentro il file** — il player li accende e spegne, YouTube li legge — con la sua
lingua (`mov_text` in .mp4/.mov, SRT in .mkv, WebVTT in .webm); *salva .srt* la scrive come
file a parte (`export_subtitles`).

Il render finale usa **sempre gli originali**, mai i proxy.

---

## Scorciatoie da tastiera

Con `?` nell'editor si apre l'elenco completo, con la ricerca. Su Mac `Ctrl` è `Cmd`.

| Tasto | Azione |
|---|---|
| `spazio` | play / pausa |
| `J` `K` `L` | indietro di un secondo / ferma / play (ancora: 2x, 4x, 8x); con `K` tenuto, `J` e `L` vanno di un fotogramma |
| `←` `→` | un fotogramma (con `shift`: un secondo) |
| `↑` `↓` | taglio precedente / successivo |
| `Home` / `Fine` | inizio / fine |
| `F` | monitor a schermo intero |
| `Ctrl+C` `Ctrl+X` `Ctrl+V` | copia / taglia / incolla alla testina, anche in un altro progetto (la clip tagliata resta sbiadita al suo posto finché non si incolla) |
| `Ctrl+Shift+V` | incolla e sposta in avanti il resto |
| `Ctrl+Alt+V` | incolla attributi (effetti, posizione, audio, dissolvenze) |
| `Ctrl+D` | duplica |
| `Ctrl+A` / `Esc` | seleziona tutto / niente |
| `S` (o `Ctrl+K`) | taglia alla testina; con `shift`, tutte le tracce |
| `Canc` | elimina la selezione (con `shift`: chiude il buco) |
| `Q` / `W` | ripple della clip selezionata fino alla testina: toglie la testa / la coda e chiude il buco |
| `Alt+←` `Alt+→` | sposta la selezione di un fotogramma (con `shift`: dieci) |
| `Alt+↑` `Alt+↓` | porta la selezione sulla traccia sopra / sotto |
| `,` `.` | slip di un fotogramma (con `shift`: dieci) |
| `Ctrl+←` `Ctrl+→` | slide di un fotogramma (con `shift`: dieci) |
| `Ctrl+L` / `Shift+E` | collega o scollega video e audio / accende o spegne le clip |
| `T` / `Shift+D` | titolo alla testina / dissolvenza |
| `I` `O` / `Alt+X` | segna attacco e stacco / li toglie; `Shift+Canc` senza selezione toglie il tratto |
| `M` / `Shift+M` | marker alla testina (di nuovo lì sopra: la sua nota) / marker successivo |
| `Alt+1` … `Alt+5` | pagine: Edit, Effects, Color, Audio, Deliver |
| `+` `-` / `Shift+Z` | zoom della timeline / tutto a vista |
| `N` | aggancio acceso / spento |
| `Ctrl+Z` / `Ctrl+Y` | annulla / ripeti |
| `Ctrl+S` `Ctrl+O` `Ctrl+I` `Ctrl+E` | salva / apri / importa / esporta |

`Ctrl` o `shift` + clic aggiunge una clip alla selezione, trascinando sul vuoto si disegna un
riquadro di selezione, il tasto destro apre un menu, `Ctrl` + rotella ingrandisce dove sta il
puntatore.

Trascinando in timeline: un bordo con `shift` fa il **ripple** (il seguito della traccia
segue), con `Ctrl` il **roll** (sposta il taglio con la clip vicina); la clip con `Ctrl` fa lo
**slip** (stesso posto, altro tratto della sorgente), con `shift` lo **slide** (scivola fra le
vicine). Il modo e lo scarto compaiono sulla clip mentre si trascina. `Alt` toglie l'aggancio.

---

## Riga di comando

Tutto quello che fa l'interfaccia si fa anche da terminale, sullo stesso file di progetto.

```bash
vedit new progetto.json --preset 1080p
vedit import progetto.json riprese/*.mp4 musica.mp3
vedit info progetto.json                 # media e timeline con gli id
vedit add progetto.json m1a2b3c4 --duration 8
vedit proxy progetto.json                # proxy 540p: anteprime molto più rapide
vedit frame progetto.json 12.5 controllo.jpg
vedit normalize progetto.json --lufs -14
vedit render progetto.json finale.mp4 --quality high
vedit render progetto.json master.mov --codec prores   # per finire altrove
vedit export-timeline progetto.json montaggio.fcpxml   # .fcpxml .otio .edl
vedit import-timeline progetto.json da_resolve.otio    # accodata alla timeline
vedit effects video                      # catalogo effetti e parametri
vedit doctor                             # ffmpeg, encoder, filtri
vedit update                             # ultima versione, per la copia installata dalla repo
vedit ui                                 # interfaccia web
```

Formati: qualunque rapporto — `16:9`, `9:16` (reel, short, TikTok), `1:1`, `4:5` (feed),
`4:3`, `3:4`, `21:9`, `2:3` — oppure `LARGHEZZAxALTEZZA`; `--size` è il lato corto (720,
1080, 2160). Restano i preset con nome: `1080p`, `1080p60`, `4k`, `720p`, `vertical`,
`vertical60`, `square`. Per cambiarlo dopo: `vedit format film.json 9:16 --fill`, il pulsante
del formato nella barra in alto, o `project_settings(format=...)` da MCP. La timeline resta,
cambia il fotogramma; `--fill` taglia le clip invece di lasciare le bande.

**Copertina.** La miniatura fatta a parte (un editor di immagini, un generatore, l'assistente)
va nella scheda *Cover*: intera nel formato del video e piccola accanto al titolo, come si vede
in un feed, con un avviso se la proporzione non è quella del video o se è troppo piccola o
troppo pesante per YouTube. *Make 6 from the video* crea opzioni di copertina dai fotogrammi
più nitidi del montaggio, col tuo titolo sopra; clic per vederle a schermo intero, sceglierne
una, scaricarla. Da MCP: `make_covers`, `add_covers`, `set_cover(path)`. Il render non la usa.

---

## Uso da agente (MCP)

Il file `.mcp.json` è già pronto: aprendo Claude Code in questa cartella il server `vedit`
viene proposto al primo avvio (va approvato una volta). Altrove:

```bash
claude mcp add vedit -- vedit-mcp
```

Per gli altri client (Cursor, Codex, VS Code) la configurazione equivalente e il flusso
consigliato degli strumenti stanno in [`AGENTS.md`](AGENTS.md).

148 strumenti: creazione progetto, import, taglio/split/trim, tracce (aggiungere,
riordinare, solo, blocco), velocità e reverse, transform con keyframe, effetti video e audio,
dissolvenze incrociate, normalizzazione EBU R128, render, e `preview_frame` che **restituisce
l'immagine vera** del fotogramma — così l'agente vede quello che ha montato invece di
indovinarlo.

**Meno token.** Ogni chiamata rilegge tutto il contesto dell'agente, quindi un montaggio
costa *chiamate × contesto*. Le risposte degli strumenti sono JSON compatto senza eco, e
`batch` applica una lista qualsiasi di modifiche (`[{"tool": "set_transform", "args": {...}},
...]`) in una chiamata atomica con un solo undo. `transcribe(media=["*"])` e
`preview_media(media=["*"])` lavorano su tutto il girato in una chiamata sola;
`preview_frame(t=[...])` mostra piu' istanti in un'immagine, e `add_html(vars=...)` riempie i
`{{segnaposto}}` di un file modello per tanti cartelli.

Gli agenti che montano annotano cio' che si rompe, e' scomodo o manca con lo strumento
`report_issue`, in [`SEGNALAZIONI.md`](SEGNALAZIONI.md) (da un clone) o
`~/.vedit/SEGNALAZIONI.md`: e' l'elenco da cui migliorare l'editor.

> **Un progetto alla volta per file.** Interfaccia e server MCP salvano da soli dopo ogni
> modifica: se tieni lo stesso `.json` aperto in tutti e due contemporaneamente, l'ultimo che
> salva vince. Lavora su uno per volta.

---

## Cosa sa fare

**Montaggio** — taglio, split, trim, spostamento anche tra tracce, ripple delete, chiusura
buchi, tracce video e audio in numero libero con ordine, solo e blocco, cartelle nel bin,
undo/redo.

**Transizioni** — dissolvenza, tendina nelle quattro direzioni, scorrimento nelle quattro
direzioni, iris. La clip successiva viene accostata e sovrapposta in automatico; l'audio
incrocia sempre in dissolvenza.

**Velocità** — da 0.01x a 100x con audio in tempo (`atempo` a catena), reverse, motion blur o
interpolazione di frame per lo slow motion.

**Colore** — esposizione in stop, luminosità, contrasto, saturazione, gamma (animabili),
vividezza, bilanciamento del bianco (temperatura e tinta verde-magenta) e automatico,
lift/gamma/gain per canale su ombre, mezzitoni e luci, livelli, rotazione della tonalità,
correzione di una sola famiglia di colori (cielo più blu, erba meno gialla), curve, LUT
`.cube`. **Scope** nella scheda *Scopes* dell'editor — waveform in IRE, parade RGB,
vettorscopio, istogramma logaritmico — misurati sugli originali, non sui proxy (`scope_image`
per l'agente). Ogni strumento colore ha un test che lo renderizza e controlla in che direzione si
spostano i pixel.

**Chiave** — *Chroma key*, *Colour key (RGB)* per qualunque tinta piatta e *Luma key* per i fondi neri o
bianchi. Appena messa misura il fondale e si regola da sola; **Auto** rimisura, **Pick** prende il colore da
un clic sul monitor, **Matte** mostra in bianco ciò che resta. Il bordo si rifinisce con pulizia di neri e
bianchi, restringi, ammorbidisci e via il riflesso. Per l'agente `auto_key`. Un colore per chiave: un
fondale illuminato male può volerne due, in fila.

**Composizione** — posizione, scala, rotazione, opacità per clip, tutte animabili con keyframe
ed easing; PiP, overlay grafici, testi con box/bordo/ombra, ritaglio, specchio,
pixelate, vignettatura, grana, glow, stabilizzazione, e **modalità di fusione** per clip
(screen, add, multiply, overlay, soft/hard light, darken, lighten, difference, exclusion,
dodge, burn).

**Correzione colore** — un effetto solo, `grade`: ruote lift/gamma/gain/offset, curve RGB e per
tinta, selezione di un colore, finestra ellittica o rettangolare che può seguire un soggetto, e
ingresso per i log delle camere (S-Log3, V-Log, LogC3, Canon Log 3, F-Log2, N-Log, Apple Log). Un
**livello di regolazione** (Shift+T, `add_adjustment`) corregge tutto ciò che ha sotto. Il render
passa a **10 bit** quando il girato o la correzione lo chiedono; HEVC, AV1 e ProRes li tengono nel
file. Restano a 8 bit i movimenti con scala animata, `color` e `vignette`. Niente
uscita HDR, tracciamento planare o di camera 3D.

**Effetti speciali** — glitch a raffiche (ripetibile: stesso seed, stessi fotogrammi colpiti),
aberrazione cromatica, distorsioni (onda, increspatura, vortice, rigonfiamento), obiettivo
fisheye o a cuscino, tremolio di camera che non scopre mai i bordi, **rotazione 3D** della clip
con prospettiva vera (yaw e pitch animabili), sostituzione del cielo togliendolo sopra una linea
d'orizzonte, rimozione di oggetti e loghi (rettangolo animabile). **Particelle** —
`add_particles`: neve, pioggia, scintille, coriandoli, pulviscolo, bokeh, stelle, lucciole,
oppure **particelle su misura** (`kind="custom"`: forma — cerchio, stella, cuore, anello,
emoji… —, moto — cadono, salgono, vento, fluttuano, esplosione, ferme —, colori, dimensioni,
velocità, rotazione, bagliore), disegnate nell'editor con l'anteprima dal vivo e salvate per
riusarle (`create_particles`); `set_particles` le cambia su una clip già in timeline. Clip
HTML trasparente calcolata in forma chiusa, quindi anteprima e render coincidono
fotogramma per fotogramma. *(extra `vision`)* **Scontorno con l'IA senza green screen** —
`remove_background` segmenta il soggetto fotogramma per fotogramma (qualunque classe COCO, o
al contrario per tenere solo lo sfondo); **motion tracking** — `pin_to_subject` aggancia un
titolo o una grafica a un soggetto che si muove. **Evidenziare** — `track_mask` segue un
soggetto con sfocatura, mosaico, cornice colorata, spotlight (tutto il resto scurito) o
riquadro colorato; con `box` segue *qualunque* oggetto indicato, non solo le 80 classi COCO
(tracking a modello in numpy, nessun extra). `highlight_subject` usa invece la sagoma vera:
alone, tinta o spotlight.

**Stili che montano davvero** — `apply_style` trasforma uno stile (cinematografico, dinamico,
documentario, vlog, trailer, videoclip, minimal, retro o uno tuo) in una base concreta sulla
timeline: look sul master, spinte o punch-in a keyframe, transizioni ai cambi di sezione,
dissolvenze d'apertura e chiusura, accenti e volume della musica che si muove. `review_edit`
legge la timeline e dice quando un montaggio è solo tagli — niente movimento, colore, grafica
o automazione della musica — e con quale strumento rimediare. L'agente può anche **creare
stili** da solo con `create_style`: una guida scritta più una ricetta (look, movimento,
transizioni, curva della musica, accenti) che finisce nel tuo menu stili e che `apply_style`
esegue davvero. `describe_media` annota cosa si vede in ogni file e `find_media` lo ritrova.
`preview_media` fa guardare il
girato importato senza metterlo in timeline.

**Grafica animata in HTML** — `add_html` mette in traccia un documento HTML/CSS/JS come una
clip: sottopancia, titoli animati, contatori, infografiche, schermate intere. Lo sfondo e'
trasparente e lascia vedere la ripresa sotto. L'orologio della pagina e' quello della clip:
animazioni e transizioni CSS, Web Animations, GSAP, `requestAnimationFrame` e `setTimeout`
avanzano un fotogramma alla volta, oppure definisci `window.veditRender = t => …` e disegni
tu ogni fotogramma. Nell'interfaccia la clip gira **dal vivo** in un iframe che segue la
testina, e il sorgente si modifica nell'inspector mentre scorre. Al render Chromium
ripassa gli stessi fotogrammi e li cattura con l'alpha: quello che hai visto e' quello che
esce.

**Audio** — guadagno in dB (animabile), pan, dissolvenze, equalizzatore a 3 bande ed
**equalizzatore parametrico** (fino a dieci bande — campana, scaffali, passa-alto e passa-basso,
notch — con la curva da trascinare), compressore, multibanda, saturazione a nastro, larghezza
stereo, effetti su una traccia intera (FX nel mixer), **compressore sidechain** (la musica si
abbassa da sola quando parla la voce), limiter, riduzione rumore, gate, **de-esser**, riverbero,
eco, pitch shift, normalizzazione dinamica, normalizzazione EBU R128 a due passaggi sul mix e
**plugin VST3/AU** tramite pedalboard (scegli un plugin installato e regoli i suoi parametri nel
pannello). Una scheda **mixer** con un canale per traccia più il master: fader in dB,
muto/solo e misuratori (picco, RMS, tenuta del picco) letti sotto la testina dai livelli che il
server misura renderizzando ogni traccia da sola — i livelli che finiranno nel file. **5.1
surround**: si passa il progetto a 5.1 e si instrada ogni traccia (davanti, centro per il
dialogo, dietro, tutto, LFE); il file esce a sei canali (AAC a bitrate doppio, Opus, PCM), un
`.mp3` ripiega in stereo (`project_settings(audio_layout=...)`, `set_track(surround=...)`).

**Voce dal testo** — `generate_voice` (o *Insert → Voiceover*) trasforma un testo in voce su
una traccia audio `VO`: una battuta alla testina, o tante in una chiamata, ognuna dopo la
precedente. Motori: **OpenAI** e qualunque servizio con la stessa forma `/audio/speech` —
anche server locali come Kokoro-FastAPI o LocalAI —, **ElevenLabs**, **Google Gemini** (ritmo e
tono detti a parole: *"fast, punchy explainer"*), **Piper** tutto offline,
oppure la **voce di sistema** (SAPI su Windows, `say` su macOS, `espeak-ng` su Linux) senza
installare niente. Le chiavi stanno in `~/.vedit/tts.json`; i file audio accanto al progetto,
e la stessa battuta con le stesse impostazioni non si genera due volte.

**Video raccontati da una voce** (explainer, short faceless, animazioni senza girato) si
montano al contrario: l'audio comanda, il video obbedisce. `speech_times` dice in che
secondo della *timeline* la voce dice ogni frase del copione — tenendo conto di posizione,
attacco e velocita' della clip, e cercando nell'ordine del copione, cosi' una frase detta due
volte cade sull'occorrenza giusta — e ogni animazione parte da quei tempi, mai a occhio.
L'assistente segue un metodo scritto per questi video: una fonte per ogni numero, un copione
scritto per la voce, il ritmo chiesto al motore della voce (mai una traccia accelerata), una
scena animata per capitolo con metafore visive invece di cartelli di testo, e piu' giri di
controllo sui fotogrammi.

**Una conversazione per progetto** — la chat si salva accanto al progetto
(`<progetto>.chat.json`) e torna quando lo riapri: con Claude Code riprende la sessione, con
i modelli via API ricarica la cronologia, e se nel frattempo hai cambiato modello gli passa
la conversazione come testo. Il cestino la fa ricominciare.

**Pubblicare** — il pulsante *publish* (o `publish_video`) carica un video esportato su
**YouTube** (un tuo client OAuth, accesso una volta nel browser; il caricamento parte
**privato** se non scegli altro) o nella casella **TikTok** come bozza da pubblicare dall'app
(access token della tua app TikTok for Developers). Niente si pubblica senza il tuo clic, o il
tuo sì quando lo chiede l'agente. Instagram non c'è: la sua API vuole un account
professionale legato a una pagina Facebook e un'app Meta approvata.

**Il web** — nessun sito fisso: `web_search` cerca in tutto il web (pagine, immagini, video,
notizie), `web_read` legge qualunque pagina ed elenca le sue immagini e i suoi video,
`web_download` scarica qualunque immagine, video o audio — anche dalle pagine video, con
yt-dlp — e lo importa nel bin, cartella `web`. La scheda *web* nel pannello sinistro fa lo
stesso a mano. La ricerca funziona senza chiave (DuckDuckGo, Bing per le immagini) o con
Brave, Tavily o un tuo SearXNG. La provenienza di ogni file va in `FONTI.md` accanto al
progetto: controlla la licenza prima di pubblicare. Gli indirizzi locali e di rete privata
sono sempre rifiutati.

**Le tue skill e i tuoi server MCP nell'assistente** — nelle impostazioni del modello, *what
the assistant can use*: **solo l'editor**; **editor + skill e server MCP** (con Claude Code
come modello carica i tuoi server MCP, le skill, i plugin, i connettori di claude.ai e Chrome:
le azioni sicure partono da sole, quelle rischiose vengono rifiutate; con i modelli via API
vedit si collega ai server MCP configurati in Claude Code, Claude Desktop o
`~/.vedit/mcp.json` e passa al modello le tue skill); oppure **accesso completo** (Claude Code
senza richieste di permesso: comandi, file, controllo del computer e del browser). Ogni server
MCP si può spegnere da solo.

**Imparare uno stile da un video** — fagli vedere un video montato che ti piace e vedit impara
come è tagliato. Nel menu stili, *learn a style from a video*: incolla un link (YouTube,
TikTok, Instagram, Vimeo — con yt-dlp, l'extra `web` — o un `.mp4` diretto), il percorso di un
file, oppure carica il video. vedit misura il ritmo (tagli al minuto, durata delle
inquadrature, quanto varia e se il montaggio accelera), gli stacchi sul battito rispetto ai
BPM della musica, dissolvenze e passaggi al nero, flash bianchi, zoom lenti e punch-in, scosse
sui tagli, colore e look più vicino, formato e bande nere, cartelli su nero, aperture e
chiusure. Ne fa uno stile personale: una guida con i numeri veri più una ricetta che
`apply_style` applica — compreso il colore vero del riferimento, portato su ogni ripresa con
`colormatch` — e lo apre perché tu lo legga e lo corregga. Misura anche ciò che fa un video raccontato:
se c'è una voce (quanto parla, durata di frasi e pause, quanti cambi di scena cadono su una
pausa), zoom lenti *e* panoramiche lente, quanto succede dentro una scena mentre la camera sta
ferma (animazione), la palette dominante in esadecimale e i cartelli di capitolo a colore
piatto. Testi, personaggi e grafica non si misurano: dall'app, il modello scelto nelle
impostazioni dell'assistente guarda due fogli (un fotogramma per inquadratura, e le
inquadrature più lunghe fotogramma per fotogramma) e scrive il *linguaggio visivo* nello stile
salvato; da chat o MCP l'agente riceve gli stessi fogli e lo aggiunge alla guida. Anche dalla chat ("montalo come questo video"), da MCP (`learn_style`) e
da terminale (`vedit style learn <link|file> --name … --max-seconds 600`). Di norma si
analizzano i primi dieci minuti, e da una pagina video si scarica solo quel tratto; i
download vanno in `~/.vedit/riferimenti`. YouTube vuole una yt-dlp recente con il suo
risolutore JavaScript: l'extra `web` installa `yt-dlp[default]`, e usa Node.js se manca Deno.

<p align="center"><img src="https://raw.githubusercontent.com/metiutek/editorvideo-ai/main/docs/blocchi/demo.gif" alt="Dieci dei blocchi pronti, montati e renderizzati da vedit stesso" width="560"/></p>

**Grafiche animate pronte** — `list_blocks` / `add_block` mette in traccia un'animazione già
tarata in una chiamata, senza CSS da scrivere. 52 blocchi in sei famiglie — titoli
(`lower_third`, `title`, `mask_reveal_title`, `glitch_title`, `word_cycle`, `countdown`,
`logo_shine`, `chapter_card`, `end_card`), testi (`caption_pill`, `kinetic_words`, `typewriter`,
`chat_messages`, `notification_toast`, `location_pin`, `ticker`, `sticker_text`, `speech_bubble`,
`quote`...), dati (`counter`, `bar_chart`, `donut_chart`, `line_chart`, `timeline`, `rating_stars`,
`price_tag`, `checklist`, `stat_card`, `steps`, `comparison`...), enfasi (`highlight_box`,
`circle_highlight`, `arrow_pointer`, `marker_highlight`, `subscribe_button`, `alert_banner`),
transizioni (`color_wipe`, `flash_frame`, `iris_wipe`, `blinds_wipe`) e stile (`letterbox`,
`vignette`, `film_grain`, `light_leak`, `scanlines`, `viewfinder`). Nell'app: *library → graphics*,
scegli, scrivi il testo e aggiungi alla testina.
[Eccoli tutti, renderizzati da vedit](docs/blocchi/README.md). Ogni parametro ha un default ed è controllato (un testo non è
mai letto come HTML), le misure sono relative — stesso aspetto in 16:9, 9:16 e 1:1 — e ognuno
esce in dissolvenza dentro la sua durata. Dopo è una clip come le altre: si sposta, si accorcia,
se ne apre l'HTML.

**Movimenti di camera** — `camera_move` mette sulla clip un movimento vero invece dei keyframe
scritti a mano: 16 ricette (`list_moves`) — spinta e allontanamento, panoramiche e inclinazioni, deriva
alla Ken Burns, colpo d'ingrandimento sul battito, zoom burst, whip pan, scossa d'impatto, un
battito di scala su ogni colpo della musica (col BPM di `music_beats`), camera a mano, dondolio,
orizzonte inclinato. Panoramiche e inclinazioni partono ingrandite quanto basta a non scoprire mai
i bordi, la scossa è un hash e non `random()` (stessa clip, stesso render) e un undo toglie tutto il
movimento.

**Un piano prima del lavoro** — per un montaggio lungo, o se genera immagini e video (costa),
`propose_plan` mette davanti a te l'elenco delle scene: cosa, quanti secondi, quale fonte, una
stima del costo per scena. Vedi i tempi e i totali e approvi o chiedi modifiche; prima di allora
non si monta e non si genera niente. Il piano approvato si salva accanto al progetto.

**Generare immagini e video** — `generate_media` crea un'immagine o un video da un prompt
(anche partendo da un'immagine, per tenere lo stesso soggetto fra più scene) e lo importa.
Servizi: OpenAI o qualunque servizio con la stessa forma di `/images/generations` (anche un
server locale), e fal.ai per immagini e video (Kling, Veo, Seedance, MiniMax... i modelli li
scegli tu). Le chiavi stanno in `~/.vedit/gen.json` — si danno nell'app (*Insert → Generated image or video*, che serve anche a generare a mano) o con `vedit gen-setup fal --key …` — mai nel
progetto. Costa crediti, quindi non è mai una decisione dell'agente: l'editor chiede prima a te,
e la stessa richiesta non si paga due volte (il file ha nome dalla sua impronta).

**Come plugin o skill** — la repo è anche un marketplace di plugin per Claude Code:
`claude plugin marketplace add metiutek/editorvideo-ai` e `claude plugin install vedit@vedit`
installano insieme il server MCP e la skill di montaggio; `npx skills add metiutek/editorvideo-ai`
installa solo la skill (`skills/vedit/SKILL.md`) per Codex, Cursor e altri agenti.

**Skill incluse di animazione e montaggio** — nove skill viaggiano dentro il pacchetto e
l'agente le legge *prima* di quel tipo di lavoro (`list_skills`, `use_skill`): `motion-craft`
(tempi, easing, molle, tenuta dei titoli, transizioni con una causa), `kinetic-typography`,
`data-animation` (contatori, grafici, classifiche), `short-form-video` (arco di ritenzione, gancio,
raggruppamento dei sottotitoli), `lower-thirds`, `explainer-styles` (arco narrativo, whiteboard),
`product-launch` (gancio / tease / rivelazione / montaggio sul drop), `talking-head-edit` (tagli
sul confine di parola, margini, dissolvenze audio, controlli) ed `external-engines` (cosa fare in
Manim, Remotion, HyperFrames o Three.js e come importarlo). Sono condensate e adattate agli
strumenti di vedit dalle skill MIT e Apache-2.0 di [iart.ai](https://github.com/iart-ai/motion-skills),
[HyperFrames](https://github.com/heygen-com/hyperframes),
[video-use](https://github.com/browser-use/video-use) e
[video-shotcraft](https://github.com/Vincentwei1021/video-shotcraft), con l'attribuzione in
`backend/vedit/skills_incluse/NOTICE.md`. Se scrivi una skill con lo stesso nome in
`~/.vedit/skills`, vince la tua.

**Skill di montaggio** — i tuoi modi di montare (un formato podcast, i reel di viaggio, il look
di un canale) salvati come skill: una cartella con un `SKILL.md`, lo stesso formato delle
skill di Claude Code. Si aggiungono dalle impostazioni del modello, sotto *editing skills*:
incolla un link GitHub (repo, cartella o `SKILL.md`), il percorso di un `.zip`, di un `.md` o
di una cartella, carica un file, oppure scrivine una lì (*write one*). Da terminale:
`vedit skill add <link|percorso>`, `vedit skill new <nome> -d "quando usarla" -f passi.md`,
`vedit skill list`, `vedit skill rm <nome>`. Stanno in `~/.vedit/skills` (e in
`.claude/skills` accanto al progetto) e valgono ovunque: l'assistente dell'editor a ogni
livello d'accesso (`/nome` la invoca), Claude Code dentro l'editor e qualunque agente MCP
(`list_skills`, `use_skill`, `create_skill`; `install_skill` prima chiede). Chiedi
all'assistente di *salvarlo come skill* e la scrive lui.

**Memoria fra i progetti** — `~/.vedit/MEMORIA.md`: l'assistente e l'agente MCP ci annotano
le tue preferenze durature (formato abituale, stile, voce, canale, cose che non vuoi) con
`remember` / `forget`, e le rileggono a ogni progetto. Si modifica a mano, o dal pulsante col
segnalibro nella scheda assistente.

**Impara dalle correzioni** — ogni volta che correggi l'assistente, la regola che ne esce va in
`~/.vedit/LEZIONI.md` (`learn_correction`) e viene riletta prima di ogni montaggio, in ogni
progetto. Le regole servite piu' volte stanno in cima. Contano anche le correzioni fatte *con le
mani*: l'editor confronta il progetto con com'era quando l'assistente ha finito e gli dice cosa hai
cambiato. Questa parte vale per l'assistente dell'editor; un agente MCP salva cio' che gli dici a parole.

**Impara il tuo stile** — ogni export intero viene misurato (durata delle inquadrature, titoli,
transizioni, effetti, volume della musica) in `~/.vedit/gusto.json`, insieme alle cose che ritocchi
sempre nello stesso verso. Assistente e agenti MCP partono da quei numeri; dentro una raccolta, dai
video di quella raccolta. Tutti e due si vedono dal pulsante della memoria nella scheda
dell'assistente (*Corrections*, *Your style*).

**Parlargli** — il microfono nella chat: un clic, parli, un altro clic per rileggere il testo, o
Invio per mandarlo. La voce si trascrive sul tuo computer con faster-whisper (extra `transcribe`; il
modello, circa 500 MB, si scarica la prima volta) e l'audio non si conserva.
`VEDIT_DETTATURA_DEVICE=cuda` la sposta sulla GPU.

**Raccolte** — una cartella per qualunque gruppo di video che stanno insieme: un canale
YouTube o TikTok, i video di famiglia, un cliente, una serie, un corso. Contiene tutti i suoi
video (un progetto ciascuno), piu' una **memoria della raccolta** e delle **immagini di
riferimento** (logo, miniature, palette, persone, grafiche, ognuna con una nota). Ogni video
dentro porta quel contesto all'assistente e all'agente MCP — descrizione, memoria e il foglio
dei riferimenti come immagine — cosi' aspetto, tono, persone e pubblico non si ripetono a ogni
video. Aprire una raccolta apre il suo spazio di lavoro, come un progetto di Claude: a sinistra i
video e **new video**, che porta subito nell'editor (senza chiedere il titolo: si rinomina
dopo), a destra il contesto comune. Le raccolte si creano e si aprono dalla schermata
iniziale; dalla testata di un suo video il nome della raccolta riporta li'. Per gli agenti: `collection_create`, `collection_list`,
`collection_info`, `collection_update`, `project_create(collection=...)` e
`remember(scope="collection")`.

Una raccolta puo' contenere anche **file di informazioni** (brief, copioni, note, dati, pdf:
i testi brevi arrivano interi all'assistente, quelli lunghi li legge quando servono con
`collection_file`) e **skill** sue, modi di montare che valgono solo per i suoi video
(`create_skill(collection=".")`).

**Memoria del progetto** — ogni video ha il suo quaderno, `<progetto>.memoria.md`: l'assistente
ci scrive da solo cosa hai chiesto, le scelte fatte e cosa resta da fare
(`remember(scope="project")`) e lo rilegge quando il progetto si riapre, in un'altra sessione o
con un altro modello. Viaggia col progetto; si corregge dal pulsante della memoria nella scheda
dell'assistente ("this project").

**Gestire i progetti** — ogni progetto ha un menu `…` (schermata iniziale, spazio della
raccolta, testata): rinomina (file e cartella seguono il nome), duplica (stessi media, chat
nuova), sposta in una raccolta o in una cartella, elimina. Si elimina anche dal cestino su ogni riga di
*Open project* e della schermata iniziale, o da *File → Delete project*. Eliminare porta il progetto nel
cestino di vedit, da cui si ripristina per 30 giorni; i media non si toccano mai. Per gli
agenti: `project_manage`.

---

## Keyframe

Ogni parametro animabile accetta, al posto di un numero, un blocco keyframe:

```json
{"kf": [{"t": 0, "v": 1.0, "ease": "ease_in_out"}, {"t": 3, "v": 1.4}]}
```

`t` è il tempo **relativo all'inizio della clip**. Easing: `linear`, `hold`, `ease_in`,
`ease_out`, `ease_in_out` e le varianti `_cubic`.

I keyframe diventano espressioni ffmpeg valutate frame per frame: l'animazione non costa un
passaggio di render in più.

---

## Come è fatto

```
backend/vedit/
  model.py       documento di progetto (dataclass <-> JSON)
  keyframes.py   keyframe -> espressioni ffmpeg
  effects.py     registro effetti: parametri, validazione, filtri
  presets.py     look, catene audio e transizioni già tarate
  graph.py       timeline -> filter_complex
  render.py      esecuzione, progresso, analisi (loudness, stabilizzazione)
  proxy.py       proxy, forme d'onda, miniature
  store.py       operazioni di editing + undo/redo + salvataggio
  chat.py        assistente: gli strumenti sono le operazioni di store
  tts.py         voce dal testo: compatibili OpenAI, ElevenLabs, Piper, voce di sistema
  social.py      pubblicare: YouTube (OAuth, caricamento a riprese), casella TikTok
  memoria.py     memoria fra i progetti (~/.vedit/MEMORIA.md)
  lezioni.py     correzioni diventate regole (~/.vedit/LEZIONI.md)
  gusto.py       lo stile dell'utente, misurato sui video esportati
  dettatura.py   il microfono della chat: voce in testo sul computer
  velocita.py    fermo immagine e rampe di velocita'
  sincrono.py    clip a sincrono ascoltandole (sync_audio)
  raccolte.py    raccolte: tanti video con memoria e immagini di riferimento comuni
  progetti.py    file dei progetti: duplicare, rinominare, spostare, eliminare nel cestino
  allinea.py     quando la voce dice cosa, in secondi di timeline (speech_times)
  conversazioni.py  la chat di ogni progetto, salvata accanto
  web.py         ricerca web, lettura di pagine, download di media da qualunque sito
  estensioni.py  skill e server MCP dell'utente per l'assistente nell'editor
  apprendi.py    imparare uno stile di montaggio da un video gia' montato
  mcp_server.py  strumenti MCP
  api.py         API REST/WebSocket per la UI
  cli.py         riga di comando
frontend/        interfaccia web (React + Vite)
tests/           test, inclusi render reali di ogni effetto
```

**Un solo punto di verità.** Interfaccia, assistente e agente MCP chiamano tutti i metodi di
`Store`. Non esiste una strada privilegiata per modificare il progetto, quindi non esiste il
caso "funziona da qui ma non da lì".

Note tecniche che spiegano le scelte meno ovvie:

- **Composizione**: canvas + un `overlay` per clip. Regge multi-traccia, PiP e dissolvenze
  senza casi particolari.
- **Posizionamento**: `tpad` con frame trasparenti invece di spostare i PTS, così `overlay`
  non resta in attesa di frame.
- **Ordine di disegno**: le tracce video si sovrappongono nell'ordine della lista. Dentro una
  traccia, la clip che inizia prima sta sopra (così la sua transizione in uscita scopre quella
  dopo); titoli e colori pieni fanno eccezione e stanno sempre sopra i media.
- **Anteprima**: `slice_project` ritaglia la porzione richiesta, quindi rendere il secondo 300
  non costa più che rendere il secondo 3. Le clip tagliate conservano il proprio tempo
  d'origine, così una dissolvenza inquadrata a metà mostra il fotogramma giusto — c'è un test
  che confronta anteprima e render finale.
- **Transizioni**: sfruttano l'ordine di disegno. Tendine e iris cancellano pixel della clip in
  uscita con una maschera `geq` sull'alpha; lo scorrimento aggiunge un termine alle espressioni
  `x`/`y` dell'overlay. Nessun secondo ramo del grafo, nessun costo di composizione in più.
- **Strisce di fotogrammi**: una sola immagine per media (`tile`), posizionata via CSS in base
  ad attacco, velocità e zoom. Zoomare la timeline non genera nessuna richiesta.
- **Cache di anteprima**: ogni fotogramma e ogni segmento vengono scritti su un file
  temporaneo e spostati a destinazione solo a lavoro finito. Senza, il player riceverebbe un
  mp4 ancora senza atomo `moov` e la riproduzione non partirebbe.
- **Salvataggio**: stessa idea, `os.replace` atomico. Un'interruzione a metà non può lasciare
  un progetto troncato.
- **Filtergraph su file** (`-filter_complex_script`): le timeline lunghe superano il limite di
  32k caratteri della riga di comando di Windows.
- **Render a pezzi**: un grafo unico tiene aperte tutte le clip per tutta la timeline, e i
  fotogrammi d'attesa di `tpad` fanno crescere il costo col quadrato dei tagli (un montaggio di
  2 minuti e 370 tagli andava a 1/69 del tempo reale). Sopra i 20 s l'export si divide in pezzi
  di circa 4 s sugli stacchi, ognuno compilato con le sole clip che lo toccano
  (`slice_project`), resi in parallelo entro un budget di memoria e incollati senza
  ricodifica; l'audio si mixa in un passaggio solo.
- **Cache dei pezzi**: il render e' una funzione pura del progetto, quindi un pezzo finito si
  conserva in `~/.vedit/pezzi` con una chiave fatta dal suo comando ffmpeg e dai file che
  legge (misura e data delle sorgenti, contenuto dei testi temporanei). Riesportare rifa' solo
  i pezzi che una modifica tocca, come il Render in Place di Resolve o le anteprime di
  Premiere: riesportare una timeline invariata costa pochi secondi. Tetto di 4 GB
  (`VEDIT_CACHE_PEZZI_MB`, `0` la spegne), svuotata da `clear_cache`. I pezzi
  dell'anteprima fedele usano la stessa chiave per contenuto: una modifica altrove nella
  timeline non butta via i pezzi gia' pronti.
- **Grafiche HTML a blocchi**: una clip html si fotografa a blocchi di 4 s allineati al suo
  tempo, ognuno in cache per conto suo; qualunque tratto (un segmento d'anteprima, un
  fotogramma, un pezzo d'export) riusa i blocchi che tocca, letti in fila da un elenco
  `ffconcat`. Un fotogramma solo fotografa solo i suoi fotogrammi. Le cache di render si
  potano dai file usati meno di recente, mai quelli usati nell'ultima ora
  (`VEDIT_CACHE_HTML_MB`, `VEDIT_CACHE_ANTEPRIMA_MB`).
- **I figli muoiono con vedit**: su Windows `vedit ui` e il server MCP entrano in un Job
  Object, cosi' chiuderli chiude anche gli ffmpeg e i Chromium che hanno lanciato.
- **Distorsioni su mappa ridotta**: `warp` e `glitch` calcolano l'espressione su una mappa
  qualche volta più piccola e la applicano con `displace` / `remap`, invece di `geq` su ogni
  pixel. Gli zoom che scendono sotto 1 usano `scale` per fotogramma invece di una tela 4x per
  `zoompan`.

---

## Test

```bash
pytest                  # tutto, render reali inclusi (~50s)
pytest -m "not slow"    # solo logica, senza ffmpeg

cd frontend
node test-util.mjs                       # funzioni pure della UI
npm run build && node smoke.mjs          # monta la UI compilata in jsdom
```

78 test Python: keyframe, operazioni di editing, compilazione del grafo, un render reale per
ognuno dei 28 effetti e delle 10 transizioni, corrispondenza tra anteprima e render finale,
strumenti MCP, API della UI, riga di comando.

---

## Limiti noti

- L'opacità animata e le tendine usano `geq` (valutazione per pixel): funzionano ma rallentano
  il render. Dissolvenze e scorrimenti non hanno questo costo.
- Anche `glitch`, `warp` e `sky_key` usano `geq`; le modalità di fusione aggiungono qualche
  passaggio a fotogramma intero per ogni clip fusa. `remove_background` è un rotoscopio
  veloce, non un compositing da cinema: capelli e bordi sottili restano approssimati.
  `remove_object` ricostruisce il rettangolo dai pixel del bordo — pulito su sfondi uniformi,
  una macchia morbida su quelli ricchi.
- La scala animata passa da `zoompan`: sotto 0.25x il valore viene limitato.
- La riproduzione in anteprima è a segmenti: il primo è da attendere, i successivi vengono
  preparati mentre guardi.
- I file trascinati dal desktop vengono copiati (il browser non passa il percorso di origine):
  per file grandi conviene il pulsante di import.
- Il riquadro di trasformazione non modifica i parametri animati: in quel caso si agisce sui
  keyframe.
- Se due processi tengono aperto lo stesso `.json` (per esempio interfaccia e server MCP), il
  salvataggio automatico dell'uno può sovrascrivere il lavoro dell'altro. Non c'è ancora un
  lock sul file di progetto.

---

made by https://metiu.xyz/
