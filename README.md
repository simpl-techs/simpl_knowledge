# simpl_knowledge

`simpl_knowledge` è il punto centrale dove **simpl-techs** distribuisce contesto agli agenti AI del team.

Il problema che risolve è semplice: ogni repo ha convenzioni, librerie interne e decisioni tecniche che un agent non conosce da solo. Senza un sistema comune, ogni developer deve rispiegare le stesse cose oppure l’agent rischia di duplicare codice già esistente. Questo bundle dà agli agenti una base condivisa e aggiornata.

In pratica contiene:

- **Un marketplace Claude Code**: `team-bootstrap.sh` lo aggiunge e installa i plugin `@simpl`; le sessioni successive si aggiornano da sole.
- **Regole Cursor**: gli stessi contenuti vengono convertiti in file `.mdc` e installati in `~/.cursor/rules/`.
- **Skill Codex**: gli stessi skill vengono linkati in `~/.agents/skills` e `~/.codex/skills`, con un blocco gestito in `~/.codex/AGENTS.md`.
- **Plugin Antigravity**: `sync-antigravity-knowledge.js` installa un plugin gestito in `~/.gemini/config/plugins/simpl-knowledge/` (solo Google Antigravity, distinto da Gemini CLI standalone) con regole always-on (`rules/AGENTS.md`), skill copiati come file reali, `SessionStart` refresh/instincts e hook `simpl-checks`.
- **Un catalogo delle librerie interne**: `catalog.md` / `catalog.json` dicono all’agent quali librerie esistono e quando usarle.
- **Un template per repo libreria**: ogni libreria può pubblicare il proprio `.agent/SKILL.md` dentro questo marketplace.
- **Hook condivisi**: aggiornano cache, regole Cursor, skill Codex, plugin Antigravity e controlli `simpl-checks` senza duplicare logica tra gli strumenti.

## Modello mentale

Ci sono due flussi distinti:

1. **Il developer consuma la knowledge**: installa il marketplace e le regole; da quel momento gli agent ricevono standard, catalogo e skill.
2. **Il maintainer di una libreria pubblica knowledge**: aggiorna `.agent/SKILL.md` nel repo della libreria; il workflow lo pubblica direttamente su `main` di `simpl_knowledge`; alla sessione successiva gli altri developer ricevono l’aggiornamento.

```mermaid
flowchart LR
  libraryRepo[Repo libreria] --> skillFile[.agent/SKILL.md]
  skillFile --> syncPr[Push su main di simpl_knowledge]
  syncPr --> marketplace[Marketplace Claude]
  syncPr --> cursorRules[Regole Cursor]
  syncPr --> codexSkills[Skill Codex]
  syncPr --> agyPlugin[Plugin Antigravity]
  marketplace --> devAgent[Agent del developer]
  cursorRules --> devAgent
  codexSkills --> devAgent
  agyPlugin --> devAgent
```

## Componenti principali

- **`simpl-standards`**: convenzioni condivise su codice, git, test, struttura dei repo. È il plugin che spiega “come lavoriamo a simpl”.
- **`simpl-memory`**: raccoglie pattern ricorrenti a fine sessione e li propone come “instinct”. Non promuove nulla da solo: serve review umana.
- **`simpl-libraries`**: contiene il catalogo delle librerie interne. L’agent lo consulta prima di implementare integrazioni o utility già disponibili.
- **`<repo>-context`**: plugin specifico di una libreria, generato dal suo `.agent/SKILL.md`. Si installa solo quando serve dettaglio pieno su quella libreria.
- **`library-repo-template/`**: scaffold per aggiungere `.agent/`, hook e workflow di sync a un repo libreria.

## Nomenclatura

| Concetto | Valore |
|----------|--------|
| Org GitHub | `simpl-techs` |
| Repo di questo bundle | `simpl-techs/simpl_knowledge` |
| Alias marketplace (comandi `/plugin install …@…`) | `simpl` |

Config di riferimento: [config/simpl.json](config/simpl.json).

| Audience | Start |
|----------|--------|
| Developer (uso quotidiano) | [docs/human/QUICKSTART.md](docs/human/QUICKSTART.md) |
| Admin (configurare l’org) | [docs/human/ADMIN_SETUP.md](docs/human/ADMIN_SETUP.md) |
| Maintainer libreria | [docs/human/QUICKSTART.md#sei-maintainer-di-una-libreria](docs/human/QUICKSTART.md#sei-maintainer-di-una-libreria) |
| Architettura completa | [docs/human/ARCHITECTURE.md](docs/human/ARCHITECTURE.md) |
| Agenti AI | [docs/agent/CONTEXT.md](docs/agent/CONTEXT.md) + skill `simpl_knowledge_system` |

## Install

- Developer (uso quotidiano): segui [docs/human/QUICKSTART.md](docs/human/QUICKSTART.md). Con il repo già clonato: dalla root, `bash scripts/team-bootstrap.sh`.
- Admin (setup iniziale dell'org): segui [docs/human/ADMIN_SETUP.md](docs/human/ADMIN_SETUP.md).

## Repo layout

- `library-repo-template/` — scaffold per repo libreria (`.agent/`, hook, workflow sync marketplace); usabile da agenti via cache plugin
- `plugins/simpl-standards` — policy condivise + meta-skill `simpl_knowledge_system`
- `plugins/simpl-memory` — instinct / continuous learning
- `plugins/simpl-libraries` — catalogo librerie interne (`catalog.md` / `catalog.json` generati in CI)
- `plugins/<lib>-context` — mirror di `.agent/SKILL.md` dal repo della libreria
- `catalog.md` / `catalog.json` — indice auto-generato di tutti i `*-context`
- `provenance.jsonl` — log append-only dei sync
- `config/simpl.json` — costanti org/repo/modelli

## CI

Il workflow [lanes](.github/workflows/lanes.yml) usa un runner GitHub per eseguire il pacchetto Lanes del ramo `main` di DevOps. [GitHub permette ai repository pubblici di richiamare solo workflow pubblici](https://docs.github.com/en/actions/reference/workflows-and-actions/reusing-workflow-configurations#access-to-reusable-workflows). Le regole di valutazione restano in DevOps.

Il job usa l’ambiente `lanes`, limitato a `main`. Un token di sola lettura scarica DevOps e un token separato opera su Knowledge. Il job legge la PR tramite API. La validazione del codice della PR rimane in `validate-agent-infra.yml`, senza le credenziali di Lanes.

Lanes crea o aggiorna il commento sulla PR prima di salvare l’artefatto `lanes-verdict`. Il token per Knowledge richiede la scrittura su `Pull requests` e `Issues` perché [GitHub può rifiutare i commenti sulle PR con la sola scrittura su Issues](https://github.com/github/rest-api-description/issues/6994). Il permesso di scrittura su `Contents` resta limitato alle PR interne verso `main`.

Il workflow [review](.github/workflows/review.yml) segnala l’apertura, la riapertura, i nuovi commit, il passaggio da bozza a pronta, le modifiche alle etichette e l’invio o la revoca di una revisione. Non scarica codice e ha i permessi disattivati. Al termine di `review` e di `Validate agent infra`, GitHub avvia Lanes su `main` tramite `workflow_run`. Rimane attiva la [protezione di GitHub per i repository pubblici](https://docs.github.com/en/actions/reference/security/securely-using-pull_request_target#default-policy-for-pull_request_target).

Se GitHub omette il numero della PR di un fork, il job di sola lettura cerca una sola PR aperta verso `main` con lo stesso repository, ramo e commit di origine. [GitHub sospende gli eventi `pull_request` in presenza di conflitti](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#pull_request). Risolverli prima di verificare l’avvio.

Solo le PR interne verso `main` possono ricevere un token con permesso di merge. Per i fork, il verdetto di Lanes resta consultabile e il merge è manuale dopo la revisione. Rimuovere l’eventuale etichetta `simpl-merge` per evitare un tentativo di merge che GitHub rifiuterebbe.

Dopo il merge verificare su una nuova PR verso `main` che **review** attivi **lanes** e che **Validate agent infra** lo riattivi a fine test. Controllare separatamente l’artefatto `lanes-verdict` e il commento riferito all’ultimo commit della PR.

`bash scripts/ci/validate-agent-infra.sh` validates hooks, matching plugin versions, and that no two skills map to the same `cursor-rules/*.mdc` (library syncs run it before pushing, so a stale skill copy blocks the sync instead of silently overwriting a rule).
Use `VALIDATE_BASE_REF=main` to check release bumps against the PR base, including local pending edits.
`node --test tests/*.test.js` exercises bootstrap, refresh and library sync in disposable homes and clones; GitHub labels and Claude updates are mocked at the CLI/API boundary. No network, credentials or npm packages are required.
Library sync increments `simpl-standards` whenever it updates the bundled `CHANGES.md`, in addition to the integration plugin version.

Il repo centrale include [.github/workflows/release-cursor-rules.yml](.github/workflows/release-cursor-rules.yml), che rigenera la release GitHub `cursor-rules-rolling` quando cambiano gli skill sotto `plugins/**/SKILL.md` (o lo script generatore). Nei repo libreria pre-configurati c'è `sync-skill-to-marketplace.yml` ([library-repo-template/.github/workflows/](library-repo-template/.github/workflows/)). Dettagli sulla release Cursor: [docs/human/ADMIN_SETUP.md](docs/human/ADMIN_SETUP.md) (Passo 6).
