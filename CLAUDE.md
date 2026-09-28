# Omarchy Theme Registry

Source of truth for the community themes listed on **themes.omarchy.org**. One small JSON file per theme goes in (`themes/<slug>.json`), a validated catalog and processed preview images come out and are uploaded to Cloudflare R2. The website (`../omarchy-marketplace-site`, Rails) and later the Omarchy CLI only ever read the published catalog; nothing here talks to the site's database.

## Working rules

- **Never `git commit` or `git push`.** Leave changes in the working tree and report them; the user reviews and commits. Applies to every repo in this project.
- Branch is `master` (no `main`). Workflows and `validate.ts --changed` diff against `origin/master`.
- **`preview.png` at the repo root is mandatory** (`PREVIEW_MISSING` is an error). Omarchy's theme switcher shows that exact file, so the site must too; never add fallbacks to wallpapers or other images.
- Never write the R2 dev URL (`pub-*.r2.dev`) into README, examples, docs or code. It lives only in the gitignored `.env` and the GitHub environment `R2-dev` (`CDN_BASE_URL`, `R2_BUCKET`, `R2_*` secrets).
- TypeScript is pinned to 6.x because typescript-eslint does not support 7 yet; do not bump it.
- Mirror Omarchy, don't reinvent: slug derivation, denied-on-install files, the files a marketplace install checks out (`INSTALLED_THEME_FILES` + `installedFiles`, mirroring the sparse-checkout patterns in `bin/omarchy-theme-files`: no per-app colour files, since Omarchy generates them from `colors.toml`; case-sensitive, like git), background extensions and palette keys are copied from `omacom/omarchy` into `packages/schema/src/constants.ts`. Change behaviour there, with a test.
- A theme may ship anything it likes in its repository; Omarchy's sparse checkout decides what a marketplace install puts on disk, and `facts.installed_files` only reports it. Do not add denylist-style errors for scripts or other non-theme content.
- If files change on disk from outside the session, say so and wait for instructions rather than fixing them.

## Layout

- `packages/schema` — Zod schemas and constants: `RegistryEntry`, `Overrides`, `CatalogTheme`/`Catalog`, `ValidationReport`, `INSTALLED_THEME_FILES`, `TAG_DENYLIST`/`TAG_DENY_PATTERN`, size limits, built-in theme names.
- `packages/validator` — `validateTheme` (errors block, warnings publish; `facts.installed_files` is what a marketplace install checks out), `installedFiles`, `deriveSlug`/`assignSlug` (the install name the registry assigns: derived from the repo name, or `<derived>-<owner>` when a listed or built-in theme has it; the CLI installs into it)/`canonicalRepoUrl`, palette parsing and hue bucketing, repo inspection, `GithubClient` (retries; `repos` batches metadata and default-branch HEAD for the build through GraphQL, 50 repos per request, sent one at a time as GitHub asks; `repo` is the single REST lookup for submit/validate; `controlsRepo` for ownership), `cloneRepo`, `parseIssueForm`, `deriveTags` (catalog tags from GitHub topics minus boilerplate), `reportToMarkdown`, `renderDigest`/`installedChanges` (the build's change digest). Tests in `packages/validator/test` (vitest).
- `scripts/` — `validate.ts` (a URL, a slug, or `--changed`), `submit.ts` (issue form or flags → validated entry, `--write --json`), `build-catalog.ts` (clones every repo at default-branch HEAD, validates, renders WebP previews, writes `dist/v1/…`; a cached report is reused only for the same commit and the same `validatorVersion()`, a hash of the validation sources, so rule changes reach every theme on the next build; drops themes whose repo fails, keeps the last published entry only when the build can't reach GitHub), `upload.ts` (R2 via S3 API, immutable preview keys), `lib.ts` (paths, `CDN_BASE_URL`, registry/overrides loaders).
- `themes/*.json` entries, each pinned to its GitHub `repo_id` (the build refuses a repo whose id changed: `REPO_REPLACED`, or an entry without one: `REPO_UNPINNED`); `overrides/featured.json` + `hidden.json` (curator-only, see `overrides/README.md`).
- Published catalog: `/v1/catalog.json`, `catalog.min.json`, `catalog.json.sha256`, `themes/<slug>.json`, `previews/<slug>/<sha>/{1200,480}.webp`. `upload.ts` deletes anything under `v1/` a build did not produce (a theme that left the catalog, keeping older previews of listed themes for the digest), unless the build lost over 10% of themes at once. `dist/report.json` is for maintainers and is not published.

## Automation (`.github/workflows`)

- `submit.yml` — issues from the "Submit a theme" form (label `submission`, not yet `published`) and `/recheck` comments: validate, comment the report, on green write the entry and open/refresh a `submit/<slug>` PR (`auto-approve` when the submitter owns the repo; the PR body links the theme repo). Two jobs: `validate` handles the untrusted repo with a read-only token and no stored credentials and passes its result as an artifact; `publish` holds the write token, and on a crash tells the submitter to `/recheck` later. Slugs in open `submit/*` PRs count as taken (`GithubClient.pendingSubmissions`). The PR runs no checks by design — `submit.ts` has already validated the theme and the branch is only pushed on green. Uses `SUBMIT_TOKEN` if set, otherwise `GITHUB_TOKEN`.
- `published.yml` — when a `submit/<slug>` PR merges: notify and close the issue, label `published`, delete the branch.
- `validate-pr.yml` — PRs touching `overrides/` only. It deliberately does **not** watch `themes/`: `submit.yml` has already validated the entry before the `submit/<slug>` PR exists, and a second run only added a held `action_required` check for a maintainer to click.
- `build.yml` — on push to master (code/`overrides/` only — **not** `themes/`, so merging a queue of submissions does not rebuild once per merge), every 6 h, and on dispatch: build and upload to R2, then write the change digest (`digest.ts`: what each build changed for installers, against the catalog that was live; only files a marketplace install checks out, minus README/LICENSE) to the run summary and, when something changed, as a comment on the pinned `catalog-digest` issue. A merged theme therefore goes live at the next scheduled build; user-facing copy must say so rather than promising it immediately.
  After that, `notify-artists.ts` (`health.ts`) tells artists when a listed theme is out because of its repository (validation or missing; not build-side failures or curator hides): it reopens the theme's submission issue, or opens one, labelled `theme-broken`, mentioning the owner (and a different submitter); comments again only when the error codes change (a `<!-- theme-health … -->` marker records them), counting a `theme-broken` issue someone closed as still the theme's (reopened only when the codes change); and comments, unlabels and closes once the theme is listed again. Codes only a maintainer can fix (`MAINTAINER_CODES`) are never sent to artists. At most 10 first notices per build. `submit.yml` ignores issues labelled `theme-broken`.
- `ci.yml` — lint, type-check, tests.

The `submission` label must exist before the first issue arrives (the workflow creates the others).

## Commands

`just` lists everything; `just ci` = lint + type-check + tests (same as `ci.yml`). `just validate <url|slug>`, `just submit <repo> <login>`, `just build`, `just upload-dry`. The justfile loads `.env` and takes `GITHUB_TOKEN` from `gh auth token` when unset. Node 24 runs `.ts` directly; pnpm 12 workspace; `pnpm format` before checking lint.

A full build clones every repo (cached in `.work/`) and takes minutes; use `validate`/`submit` for single repos.
