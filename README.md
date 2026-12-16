# ETC LABS

The home of ETC LABS software: a catalogue of every project with direct downloads.

**Website:** https://etcofficials.github.io/ETC-LABS/

## How it works

The site is static and data-driven. It has no backend and no tracking.

- [`catalog/projects.json`](catalog/projects.json) holds the curated text for each project: name, tagline,
  description, features, category, status, platforms and requirements.
- [`scripts/build.mjs`](scripts/build.mjs) reads that file, asks the GitHub API for each repository's releases, and
  writes the site to `dist/`:
  - Home, Software (search, platform/category/status filters, sorting), one page per project, Downloads, Updates,
    About, Contact and a 404 page;
  - a sitemap, `robots.txt` and `data/catalog.json`.
- **Every version, date, changelog and download button comes from a real GitHub release.** A project whose latest
  release has no files shows no download button. Nothing on the site is a made-up link.
- [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) builds and publishes to GitHub Pages on every push,
  once a day (so new releases appear without editing anything), and on demand. It uses the workflow's own
  `GITHUB_TOKEN` for the API, which is never written into the site.

## Adding a project or a release

- **A new release** of a listed project appears by itself at the next daily build. To show it at once, run the
  workflow by hand (Actions → Build and deploy → Run workflow).
- **A new project:** add an entry to `catalog/projects.json` with `"repo"` set to the repository name, then push.
  An optional square logo goes in `src/assets/logos/` (set `"logo"`); without one, the site shows a monogram.
- Status values: `Released`, `Beta`, `In Development`, `Experimental`, `Archived`. An archived repository is shown as
  Archived automatically.

## Building locally

```
node scripts/build.mjs          # Node 20+, no packages needed
npx serve dist                  # or any static file server; open http://localhost:3000/ETC-LABS/
```

`BASE` sets the path the site lives under (default `/ETC-LABS/`), and `SITE_URL` the canonical address. In Git Bash
on Windows, prefix with `MSYS_NO_PATHCONV=1`, so `/ETC-LABS/` isn't turned into a Windows path.

## Design

- **Palette:** paper and ink, with one signal colour (vermilion).
- **Type:** Instrument Serif for display and Inter for text.
- **Themes:** dark and light. The choice is saved; on a first visit the site follows the system setting.
- **Motion:** small and purposeful (hover lifts, scroll reveals, view transitions for theme and filtering). All of it
  is off with reduced motion.
- **Mobile:** a dedicated navigation, single-column layouts, and the visitor's platform highlighted among the
  download buttons.

## Contact

ETC LABS · etcofficials28@gmail.com ·
[Instagram @etcofficials](https://www.instagram.com/etcofficials?bqrl=MWw0N3RydTVxemR1Mw==)
