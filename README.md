# Omarchy Theme Registry

The list of community themes behind [themes.omarchy.org](https://themes.omarchy.org). Every theme here is a public GitHub repository that `omarchy theme install` can clone; this repo only records which ones are listed, checks them automatically, and publishes the catalog that the website reads.

## Submit your theme

1. Make a theme. The [Omarchy manual](https://omarchy.org/manual/making-your-own-theme/) has the full guide; the short version is a public GitHub repo named `omarchy-<name>-theme` with a `theme.toml` or `colors.toml`, a `backgrounds/` folder and a 16:9 `preview.png` at its root.
2. [**Submit a theme**](https://github.com/omacom/omarchy-theme-registry/issues/new?template=submit-theme.yml).
3. Within a few minutes a bot comments a validation report on the issue.
   - **Passed:** a pull request is opened for you and a maintainer merges it. The bot tells you on the issue; your theme appears on the site at the next catalog build, which runs every six hours.
   - **Needs changes:** fix what the report lists in your repo, then comment `/recheck` on the issue. No need to open a new one.

Once listed, the marketplace follows your repository's default branch: push changes and the listing updates on the next refresh (every six hours). Updates never need a new submission.

If a change breaks the theme (or the repository goes missing), it drops off the marketplace at the next refresh and the bot tells you: it reopens your submission issue, or opens a new one, mentions you, and lists what to fix. Push the fix and the theme comes back on the next refresh; the issue closes itself.

If your theme's `preview.png` is just its wallpaper, the theme stays listed, and the bot opens one issue asking for a screenshot of the theme in use. Every listed theme needs a preview that shows it in use; push a new one and the issue closes itself. From 8 January 2027 a theme that still has a wallpaper for a preview is taken off the marketplace until it has a real one.

### What gets checked

The validator enforces what `omarchy theme install` enforces, plus a few things that make a good listing. Errors block; warnings are shown on your theme page as hints.

**Errors** — repository missing or private; theme not at the repo root; symlinks; no palette (`theme.toml`, `colors.toml`, or a legacy `alacritty.toml` to derive from) or one missing required keys (for each mode a `theme.toml` has); no `preview.png` at the root, one narrower than 1000 px, or one that is mostly a wallpaper from `backgrounds/` (also cropped or in a frame) rather than a screenshot of the theme in use (for themes already listed this is a warning until 8 January 2027 and takes the theme off the marketplace from then on); images over 50 MB / 40 MP; theme files over 400 MB in total, or a repository over 1 GB with its git history; an install name Omarchy refuses (rename the repo).

**Warnings** — archived repo; files Omarchy drops on install (`*.lua`, terminal configs, `vscode.json`); undeclared or conflicting `mode`; heavy or oddly named backgrounds, backgrounds in other subfolders, or an intro or loop video with no still of the same name; no README or LICENSE; no `omarchy-theme` topic; unconventional repo name; scripts or binaries in the repo (a marketplace install never checks them out).

A `theme.toml` holds a whole theme, light and dark included, and Omarchy then ignores a `colors.toml` beside it; ship both only for older Omarchy versions. With both modes in it, the listing shows the colors of the one it starts in. Its wallpapers can also be in `backgrounds/light/` and `backgrounds/dark/`, for one mode each.

The report also lists what `omarchy theme install <name>` puts on a machine, which is only the kinds of file a theme is made of: `*.toml`, `light.mode`, pictures, videos, sounds, fonts, `*.frag` shaders, `*.txt`, and your LICENSE and README (lowercase extensions). An `alacritty.toml` is only downloaded for a theme with no `theme.toml` or `colors.toml`, to get its colors. Omarchy uses the wallpapers directly in `backgrounds/`, with their intro and loop videos in `backgrounds/intros/` and `backgrounds/loops/`. It generates every app's colours (btop, Chromium, Helix and the rest) from your palette, the boot splash and login screen included (optionally `splash_background`, `splash_foreground`, `splash_accent`, `splash_error`), and icon sets (`icons.theme`) are chosen separately. Anything else, such as scripts, plugins and configs for other apps, stays in your repository and never reaches a user's machine.

### Superthemes

A supertheme changes the desktop beyond colors and wallpapers. The marketplace marks a theme as one by itself, with nothing to fill in, when it has a `theme.toml` and at least one of these pieces:

- arranged in `theme.toml`: titlebars or window frames (`[windows]`), the bar or dock (`[bar]`, `[dock]`), desktop icons or widgets (`[desktop]`), the lock screen (`[lock]`)
- shipped as files: `icons/`, `cursors/`, `fonts/`, `screensaver/`, `splash/`, or a `startup.mp3`, `.ogg` or `.wav`

Naming one of Omarchy's own icon or cursor sets doesn't count. Omarchy reads `theme.toml` from v4.7. A theme with no `colors.toml` beside it is listed as needing that version.

### What shows up on the theme page

Everything comes from your repository, so keep it tidy there:

- **Name** from the issue form (defaults to the repo name), **author** from the GitHub owner.
- **Description** is the GitHub repository description.
- **Tags** are your repository's GitHub topics, minus boilerplate such as `omarchy-theme`, `hyprland` or `dark`. Add descriptive topics like `warm`, `neon`, `anime`, `minimal`.
- **Mode, colours and hue** from `theme.toml` or `colors.toml`; **license** and **stars** from GitHub; the **preview** is your `preview.png`, the same image Omarchy shows in its theme switcher.

## Browse and install

Browse at [themes.omarchy.org](https://themes.omarchy.org), or in Omarchy with `omarchy theme browse` (menu → Install → Style → Theme). Each theme page has the one-line install command:

```sh
omarchy theme install <name>
```

Installing by name checks out the commit the registry validated, and only the files Omarchy reads; `omarchy theme update` moves it to the next validated commit.

## Something wrong with a listed theme?

Problems with a theme itself (it does not install, colors are off) belong in that theme's own issue tracker; the theme page links to it. If someone else's listing should be taken down, open an issue here and a maintainer will review it.

## Remove your theme

Fill out the [**Remove a theme**](https://github.com/omacom/omarchy-theme-registry/issues/new?template=remove-theme.yml) form from the GitHub account that owns the theme's repository, or that submitted the theme. A pull request is opened for you; once a maintainer merges it, the theme leaves the marketplace at the next catalog build. Copies people have installed are not touched, and you can submit the theme again later. Closing the request before it is merged withdraws it.

---

## For maintainers and developers

Read `CLAUDE.md` for the working conventions. The short version of everything else:

**Pipeline.** `themes/<slug>.json` (one file per theme, so submissions never conflict) → validator → `dist/v1/` catalog and WebP previews → Cloudflare R2 under `/v1/`. The catalog carries the default-branch commit that passed validation. A theme whose repo fails (missing, private, or failing validation) drops out of the next build; its `themes/<slug>.json` entry stays, so it returns on the first build it passes. Only a failure on the build's side, such as a GitHub outage, keeps the previously published entry.

**Entry format.** Only what cannot be read from the repo:

```json
// sunset-drive.json
{
	"slug": "sunset-drive",
	"repo": "https://github.com/tahayvr/omarchy-sunset-drive-theme",
	"repo_id": 1081229482,
	"name": "Sunset Drive",
	"submitted_by": "tahayvr",
	"added_at": "2026-09-07"
}
```

`slug` is the install name, and `omarchy theme install <slug>` installs into a directory of that name. The registry assigns it at submission: what Omarchy derives from the repo name (`omarchy-` prefix and `-theme` suffix stripped, lowercased), or, if a listed or built-in theme already has that name, the same with the owner's login appended (`gruvbox-oldjobobo`). `repo_id` is GitHub's numeric id for the repository, recorded at submission. It survives renames and transfers, but a repository deleted and re-created under the same name gets a new one, so the build drops the theme (`REPO_REPLACED`) until a maintainer reviews it; an entry without one is not published (`REPO_UNPINNED`). An optional `tags` array adds curator tags ahead of the ones derived from topics. An optional `accepted_preview` is the git blob id of a preview a maintainer accepted although the validator takes it for the wallpaper; it applies to that file only.

**Curator overrides.** `overrides/hidden.json` (`{ "slug": "reason" }`, hides without giving up the slug) and `overrides/wallpaper-previews.json` (listed themes whose preview is just the wallpaper: the ones found when the check was introduced, plus any the validator misses; add one with `just flag-preview <slug>`). `overrides/collections.json` holds the curators' collections, each a titled, ordered list of themes with an optional `curator` (the GitHub login to credit): seasonal ones have a `from`/`until` window (`MM-DD`) and are on the site's home page inside it every year, permanent ones have none, and the one with the slug `featured` is the featured themes. The catalog build compares a listed theme's preview with its wallpapers only when the preview file changes. See `overrides/README.md`.

**Submission queue.** [Open PRs labelled `auto-approve`](https://github.com/omacom/omarchy-theme-registry/pulls?q=is%3Apr+is%3Aopen+label%3Aauto-approve) were submitted by the repo owner: the PR description shows the preview, the theme's facts and colors, its warnings and (folded) its wallpapers; check that the preview is a desktop with apps open, comparing it with the wallpapers folded under the description if in doubt (the validator only catches a preview made of the theme's own wallpapers, not a poster, a collage or a palette card), merge. PRs labelled `submission` without `auto-approve` came from someone else; confirm the author is fine with it first. Never hand-edit a submission PR; comment `/recheck` on its issue to regenerate it. If the report blocks a submission with `PREVIEW_IS_WALLPAPER` but the preview really is a screenshot of the theme in use, comment `/accept-preview` on the issue instead (maintainers only; it re-runs validation and records the accepted file in the entry, so make it the last command on the issue). For a theme already listed, run `just accept-preview <slug>` and push. The opposite: if a submission passed but its preview is not a screenshot of the theme in use (a poster, a collage, a wallpaper the check missed), comment `/reject-preview` on the pull request or the issue. Anything you write after the command on the same line is quoted to the submitter as the reason, for example `/reject-preview only one small window is open`. The submitter is told what to change, the pull request is closed, and that preview file is refused on every later `/recheck` until they push a different one, which opens a new pull request. Both commands are for maintainers only and work on the issue or its pull request. To reject, close the issue. The `submission` label must exist before the first issue arrives; the workflow creates the rest.

**Removal requests.** Issues from the "Remove a theme" form carry the `removal` label. The check compares the account that opened the issue with the listing, and the pull request (`Remove theme: …`, branch `remove/<slug>`) says what it found:

- ✅ the requester owns the repository, confirmed with GitHub. The pull request is labelled `auto-approve`: merge it.
- ⚠️ the repository is gone and the requester has the account name it was listed under, or the requester submitted the theme without owning the repository. Usually fine; look at the reason given and merge.
- No pull request, issue labelled `needs-maintainer`: nothing ties the requester to the theme (a private member of the owning organization, a second account, or someone else altogether). Once you are satisfied the request is the artist's, comment `/remove` on the issue and the pull request is opened; otherwise close the issue.

Merging deletes `themes/<slug>.json` and takes the theme out of the override files, so the name is free again. To keep a name claimed, or for a takedown that may be undone, add the theme to `overrides/hidden.json` instead and close the request. Closing a request closes its pull request. `/recheck` runs the check again. The `removal` label must exist before the first request arrives.

**Workflows.** `submit.yml` (issue → validate → PR, `/recheck`), `remove.yml` (removal issue → ownership check → PR deleting the entry, `/recheck`, `/remove`), `published.yml` (merged submission or removal PR → notify and close the issue), `validate-pr.yml` (PRs to `overrides/`), `build.yml` (push to master excluding `themes/`, every 6 h, dispatch → build, upload, then post what changed to the pinned "Catalog changes" issue, tell artists whose theme dropped out, and ask up to ten artists per build whose previews are just the wallpaper for a screenshot: one issue per artist, labelled `preview-nudge`), `ci.yml` (lint, type-check, tests). Repository configuration: environment `R2-dev` with variables `CDN_BASE_URL`, `R2_BUCKET` and secrets `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`; without `R2_BUCKET` the build only attaches the catalog as an artifact. Optional `SUBMIT_TOKEN` secret so bot-opened PRs trigger checks.

**Published files** under `/v1/`: `catalog.json`, `catalog.min.json` (for the CLI), `catalog.json.sha256`, `themes/<slug>.json`, `previews/<slug>/<sha>/{1200,480}.webp` (immutable). Only live themes are on the CDN: the upload deletes the files of a theme that leaves the catalog. The build report (`dist/report.json`) stays with the build run.

**Working locally.** Node 24, pnpm 12, `just`:

```sh
just install
just check                    # lint, type-check, tests
just validate <url|slug>      # one repo, same rules as the build
just submit <repo> <login>    # dry-run a submission (--write creates the entry)
just remove <theme> <login>   # dry-run a removal request (--write deletes the entry)
just build                    # full catalog into dist/v1 (clones every repo; cached in .work/)
just upload-dry               # what would go to R2 (needs R2_* in .env)
```

Rules live in `packages/validator/src/validate.ts`; constants mirrored from `omacom/omarchy` in `packages/schema/src/constants.ts`. Change behaviour there, with a test.
