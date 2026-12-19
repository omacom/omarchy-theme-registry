# overrides/

Curator-only settings that sit on top of the registry entries. They are applied when the catalog is built and are never touched by submissions, so re-submitting a theme cannot undo a curator decision. Edit these files by hand (or via a pull request); the build workflow picks them up on push to `master`.

The files are validated against `Overrides` in `packages/schema/src/index.ts`. A slug must be a valid theme slug (`^[a-z0-9_][a-z0-9._+-]*$`, the same rule Omarchy applies to install names); unknown keys are rejected.

## `featured.json`

An array of slugs to show as featured on the site. Order does not matter — the site sorts. The site only shows its "Featured" filter (and uses it as the default) when this list is non-empty.

```json
["aetheria", "vhs80", "blackgold"]
```

Each listed theme gets `"featured": true` in the catalog. A slug that is not currently in the catalog (excluded, missing, or hidden) is simply ignored.

## `hidden.json`

An object of `slug → reason`. A hidden theme is left out of the catalog but keeps its `themes/<slug>.json` entry, so the slug stays claimed and nobody else can take the name. Use it for temporary removals — a theme with a problem screenshot, a takedown request, a duplicate — and delete the registry entry instead when a theme is gone for good.

```json
{
	"vaporwave-dupe": "Duplicate of vaporwave; author asked to keep the slug",
	"some-theme": "Preview contains personal data; waiting for the author to replace it"
}
```

The reason is for maintainers and appears in `dist/report.json` under `hidden`; it is not published to the site.

## `wallpaper-previews.json`

An object of `slug → git blob id of the preview`: listed themes whose preview is just the wallpaper. It holds two kinds. The themes that were already listed when the check was introduced were checked once, outside the build, and the ones it found are recorded here, because the build only compares a preview with the wallpapers when the file changes. And the validator cannot tell for a collage of wallpapers, a poster, or a wallpaper that was edited or is not in `backgrounds/`, so a curator adds those by hand. The build flags every theme listed here the same way (`PREVIEW_IS_WALLPAPER`): the warning goes into the catalog and the artist is asked for a screenshot along with everyone else.

Do not edit it by hand. Look at the theme's preview, then:

```sh
just flag-preview some-theme another-theme
just flag-preview --remove some-theme
```

The opposite case, a good preview the validator flags, is not an override file: it is recorded on the theme's own entry. For a listed theme run `just accept-preview some-theme` and push; for a submission, comment `/accept-preview` on its issue. Accepting a theme removes it from this file, and flagging one withdraws its acceptance.

The id is that of the preview file the repository has at that moment, so the entry applies only to the preview you looked at. When the artist pushes a different `preview.png` it stops applying by itself, and the validator judges the new one; stale entries are harmless and can be removed whenever.

## `collections.json`

Seasonal collections: an array, each a hand-picked list of themes with the days of the year it is shown.

```json
[
	{
		"slug": "winter",
		"title": "Winter collection",
		"description": "Snow, frost and a little Christmas, for the cold months.",
		"from": "12-01",
		"until": "01-05",
		"themes": ["omaclaus", "snow", "frost"]
	}
]
```

`from` and `until` are `MM-DD`, both days included, and repeat every year; a window may run over New Year. Inside its window a collection takes turns with Featured at the top of the site's home page, showing its first three themes, so order matters here. Outside it the home page shows nothing of it. Its own page (`/collections/<slug>` on the site) lists every theme and works all year, so links to it keep working.

`slug` is the page address (lowercase words joined by hyphens) and `description` is optional. To retire a collection, delete it; to rest it for a year, leave it and it comes back by itself. A theme that is not in the catalog is left out of the published collection, and a collection with no themes left is not published.

## Slugs, not names

Slugs are what Omarchy derives from the repository name (`omarchy-` prefix and `-theme` suffix removed, lowercased), so they can differ from the display name: "Black Gold" is `blackgold`, "Harbor Dark" is `harbordark`. Check `themes/` for the file name if in doubt.
