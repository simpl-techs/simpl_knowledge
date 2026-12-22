# Architettura

`simpl_knowledge` è un hub di distribuzione del contesto agentico. Non è un monolite applicativo: è un insieme di file Markdown, plugin Claude Code, regole Cursor, script e workflow.

L’idea centrale è avere una sola fonte verificabile per ogni tipo di knowledge:

- standard trasversali nel marketplace (`simpl-standards`);
- catalogo librerie in `simpl-libraries`;
- istruzioni pubbliche di una libreria nel suo `.agent/SKILL.md`;
- note interne di una libreria nel suo `.agent/INTERNAL.md`.

```mermaid
flowchart TB
  subgraph lib [Repo libreria]
    SM[.agent/SKILL.md]
    IN[.agent/INTERNAL.md]
  end
  subgraph hub [simpl_knowledge]
    MP[marketplace.json]
    PL[plugins]
    CR[cursor-rules zip release]
  end
  SM -->|PR sync| PL
  PL --> MP
  PL --> CR
```

## I tre livelli

### 1. Hub: `simpl-techs/simpl_knowledge`

Questo repo contiene ciò che viene distribuito agli strumenti:

- plugin Claude Code sotto `plugins/`;
- catalogo generato `catalog.md` / `catalog.json`;
- script per install e sync;
- template per repo libreria;
- regole Cursor generate e pubblicate come release asset.

Il repo è il punto di arrivo delle PR di sync dei repo libreria.

### 2. Repo libreria

Ogni libreria resta proprietaria della propria knowledge pubblica:

- `.agent/SKILL.md`: come usare la libreria da altri repo;
- `.agent/INTERNAL.md`: come lavorare dentro quella libreria;
- workflow `sync-skill-to-marketplace`: copia lo skill nel marketplace dopo merge.

Questo evita che `simpl_knowledge` diventi una copia manuale e obsoleta di tutte le librerie.

### 3. Macchina del developer

Il developer riceve il contenuto in quattro modi:

- Claude Code: marketplace + plugin installati.
- Cursor: file `.mdc` in `~/.cursor/rules/` + hook `session-refresh` e `simpl-checks`.
- Codex: skill in `~/.agents/skills` e `~/.codex/skills` (symlink alla cache) + blocco gestito in `~/.codex/AGENTS.md` + `~/.codex/hooks.json`.
- Antigravity: plugin gestito in `~/.gemini/config/plugins/simpl-knowledge/` (`plugin.json`, `rules/AGENTS.md`, `hooks.json`, `scripts/adapter.js`, `catalog.md`, `skills/` copiati come file reali).

## Da repo libreria agli agent del team

1. Nel repo della libreria, la **fonte pubblica** è `.agent/SKILL.md` (INTERNAL resta locale).
2. Su merge in `main` che tocca `SKILL.md`, **`sync-skill-to-marketplace`** (dal template) crea/aggiorna il plugin `*-context` in **`simpl-techs/simpl_knowledge`** con push diretto su `main` (nessuna PR; se un'altra libreria ha pushato prima, riprova sul `main` aggiornato).
3. Appena il sync è su `main`, **Claude Code** aggiorna i plugin al SessionStart (`plugin-refresh`), **Cursor** sincronizza **`simpl-*.mdc`** da `cursor-rules/` (commit CI su `main`) o dalla release **`cursor-rules-rolling`**, e **Codex** legge gli stessi skill via symlink nella cache.
4. **`catalog.md` / `catalog.json`** riassumono ogni `*-context` così gli agent evitano duplicazioni.

## Esempio concreto

Se il repo `simpl_tracker` cambia il modo corretto di tracciare eventi:

1. il maintainer aggiorna `.agent/SKILL.md` in `simpl_tracker`;
2. merge su `main`;
3. il workflow pubblica direttamente su `main` di `simpl-techs/simpl_knowledge`;
4. il plugin `simpl_tracker-context` e il catalogo vengono aggiornati;
5. alla sessione successiva, plugin Claude e regole Cursor sono già aggiornati;
6. quando chiede all’agent di aggiungere tracking, l’agent sa usare `simpl_tracker` invece di inventare una soluzione nuova.

## Hook condivisi (Claude ↔ Cursor ↔ Codex ↔ Antigravity)

Stesso codice Node in `scripts/shared-hooks/`: Cursor passa da `scripts/cursor-hooks/adapter.js` (e `simpl-checks.js cursor`); Codex chiama `session-refresh.js --codex-session-hook` e `simpl-checks.js codex`; Antigravity passa da `scripts/antigravity-hooks/adapter.js` per `SessionStart` e `simpl-checks.js antigravity` per i controlli `change-loop`; Claude Code chiama gli stessi script direttamente o con shim.

Questo serve a non mantenere implementazioni diverse per gli stessi controlli. Per esempio `session-refresh.js`:

- aggiorna la cache git locale di `simpl_knowledge`;
- sincronizza regole Cursor `simpl-*.mdc`;
- allinea skill e hook Codex (`sync-codex-knowledge.js`);
- aggiorna il plugin Antigravity (`sync-antigravity-knowledge.js`);
- può lanciare controlli sul template repo;
- fallisce in modo non bloccante, così non rompe l’IDE.

```mermaid
flowchart LR
  cc[Claude SessionStart] --> shim[session-start-refresh.sh]
  cur[Cursor sessionStart] --> ad[cursor adapter.js]
  agy[Antigravity SessionStart] --> agyad[antigravity adapter.js]
  shim --> sr[session-refresh.js]
  ad --> sr
  agyad --> sr
  sr --> rules["simpl-*.mdc in ~/.cursor/rules"]
  sr --> codex["sync-codex-knowledge.js"]
  sr --> agysync["sync-antigravity-knowledge.js"]
  codex --> skills["~/.agents/skills, ~/.codex/skills + AGENTS.md"]
  agysync --> agyplugin["~/.gemini/config/plugins/simpl-knowledge/"]
```

## Dove vive cosa

| Cosa | Dove | Note |
|------|------|------|
| Standard org-wide | `plugins/simpl-standards/skills/` | PR dirette su `simpl-techs/simpl_knowledge` |
| Memoria / instinct | `plugins/simpl-memory/` | Dati locali sotto `~/.claude/simpl-memory/` |
| Integrazione lib X | `plugins/<repo>-context/` | **Generato** da sync da `.agent/SKILL.md` |
| Regole Cursor | Release `cursor-rules-rolling` | Da `SKILL.md`, non editare a mano |
| Skill Codex | `~/.agents/skills` + `~/.codex/skills` (symlink alla cache) | Blocco gestito in `~/.codex/AGENTS.md`, fuori dai marker resta del dev |
| Plugin Antigravity | `~/.gemini/config/plugins/simpl-knowledge/` | `rules/AGENTS.md` (always-on da `always-on.json` + `doppler`), `hooks.json`, `scripts/adapter.js`, `catalog.md`, `skills/` copiati dalla cache (file reali, nessun symlink esterno) |
| Audit sync | `provenance.jsonl` | Una riga JSON per sync |
| Scaffold repo libreria | `library-repo-template/` dentro `simpl_knowledge` | Drift vs template: report `.claude/.simpl-repo-report.json` + skill `repo-context-bootstrap` / `/bootstrap-repo-context` (solo dopo conferma utente) |

## Due aggiornamenti

1. **`/update-skill`** nel repo libreria (intenzionale).  
2. **Push `main`** su `.agent/SKILL.md` → workflow apre PR su `simpl-techs/simpl_knowledge`.  

## Cosa non fa

- Non installa dipendenze runtime nei progetti.
- Non sostituisce review umana delle skill.
- Non decide da solo cosa diventa standard org-wide.
- Non mantiene documentazione interna privata dei repo: quella resta in `.agent/INTERNAL.md`.
