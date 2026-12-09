# Governance (GitHub)

> Per il setup iniziale completo passo-passo, vedi [ADMIN_SETUP.md](ADMIN_SETUP.md). Questa pagina descrive le **regole** che la configurazione deve rispettare.

## `simpl-techs/simpl_knowledge`

- **Every change goes through a pull request**, as in every other repository (`git-workflow`). Decided 2026-12-09; it replaces the direct push to `main` decided 2026-09-24. A PR bumps the plugin version and passes `scripts/ci/validate-agent-infra.sh` and `node --test tests/*.test.js`; CI (`Validate agent infra`) runs them on the PR.
- **Only the automated pushes land on `main` directly**: the library syncs (`sync-skill-to-marketplace`, with `SIMPL_KNOWLEDGE_PAT`; the `SKILL.md` was reviewed in the library's own PR) and the Cursor rules release (`Release Cursor rules`, with `GITHUB_TOKEN`).
- **The ruleset on `main`** is the org's `main-via-pr`: one approval from team `core`, no force push, no deletion; the core members bypass, and so must the owner of `SIMPL_KNOWLEDGE_PAT` and GitHub Actions, or the automated pushes stop.
- **CODEOWNERS**: vedi [.github/CODEOWNERS](../../.github/CODEOWNERS) (sostituisci team con il tuo `@simpl-techs/...`).

## Repo libreria (template)

- Stessi principi su `main`; workflow sync usa `SIMPL_KNOWLEDGE_PAT` con scope solo su `simpl_knowledge`.

## Prompt injection / skill

- Le `SKILL.md` sono **input fidati** per l’agent: trattale come codice produzione.
- Il workflow `auto-update-skill` **sanitizza** il digest git e **vieta** modifiche fuori da `.agent/SKILL.md` (fail della CI).
- [Inference] Riduce il rischio; non sostituisce review umana e cultura security.

## AgentShield + hook

- CI: `ecc-agentshield` su PR che toccano `plugins/`.
- Locale: `secret-scan.js` sugli hook Cursor/Claude (regex + euristica entropia).
