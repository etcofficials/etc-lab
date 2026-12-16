// ETC LABS website builder. No dependencies: Node 20+.
//
// Reads catalog/projects.json (curated text), asks the GitHub API for each repository's releases, and writes a static
// site to dist/. Every version, date, changelog and download link on the site comes from a real GitHub release; a
// project without release files shows no download button. In GitHub Actions the workflow's own GITHUB_TOKEN is used
// for the API (never written into the site). Usage: node scripts/build.mjs   (env: BASE=/ETC-LABS/  GITHUB_TOKEN=...)

import { readFile, writeFile, mkdir, cp, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "dist");
const BASE = (process.env.BASE ?? "/ETC-LABS/").replace(/\/?$/, "/");
const SITE = process.env.SITE_URL ?? "https://etcofficials.github.io/ETC-LABS/";
const token = process.env.GITHUB_TOKEN ?? "";

const catalog = JSON.parse(await readFile(join(root, "catalog/projects.json"), "utf8"));
const owner = catalog.owner;

async function gh(path) {
  const res = await fetch(`https://api.github.com/${path}`, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "etc-labs-site", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GitHub ${path}: ${res.status} ${await res.text()}`);
  return res.json();
}

// ---- gather real data

const platformOf = (name) => {
  const n = name.toLowerCase();
  if (n.endsWith(".apk")) return { platform: "Android", kind: "APK" };
  if (n.endsWith(".msi")) return { platform: "Windows", kind: "MSI installer" };
  if (n.endsWith(".exe")) return { platform: "Windows", kind: /setup|install/.test(n) ? "Installer (EXE)" : "App (EXE)" };
  if (n.endsWith(".zip") && /win|windows|portable|x64/.test(n)) return { platform: "Windows", kind: "Portable ZIP" };
  if (n.endsWith(".dmg")) return { platform: "macOS", kind: "DMG" };
  if (n.endsWith(".appimage")) return { platform: "Linux", kind: "AppImage" };
  if (/sha256|checksum/.test(n)) return { platform: null, kind: "Checksums" };
  if (n.endsWith(".zip")) return { platform: null, kind: "ZIP" };
  return { platform: null, kind: "File" };
};

const projects = [];
for (const p of catalog.projects) {
  const repo = await gh(`repos/${owner}/${p.repo}`);
  if (!repo) { console.warn(`skipped ${p.repo}: not found (not published yet)`); continue; }
  const releases = ((await gh(`repos/${owner}/${p.repo}/releases?per_page=12`)) ?? []).filter((r) => !r.draft);
  const rel = releases.map((r) => ({
    tag: r.tag_name,
    name: r.name || r.tag_name,
    date: r.published_at,
    prerelease: r.prerelease,
    url: r.html_url,
    notes: r.body ?? "",
    assets: r.assets.map((a) => ({ name: a.name, url: a.browser_download_url, size: a.size, downloads: a.download_count, ...platformOf(a.name) })),
  }));
  const latest = rel.find((r) => !r.prerelease) ?? rel[0] ?? null;
  // downloads: for each platform, the files of the newest release that has any for it (stable releases first), so a
  // project that releases Android and Windows separately offers both, not only whichever came out last
  const downloads = [];
  for (const r of [...rel.filter((r) => !r.prerelease), ...rel.filter((r) => r.prerelease)])
    for (const a of r.assets)
      if (a.platform && !downloads.some((d) => d.platform === a.platform && d.tag !== r.tag)) downloads.push({ ...a, tag: r.tag });
  projects.push({ ...p, repoUrl: repo.html_url, stars: repo.stargazers_count, pushed: repo.pushed_at, archived: repo.archived, homepage: p.homepage ?? repo.homepage ?? null, releases: rel, latest, downloads, status: repo.archived ? "Archived" : p.status });
}

// ---- helpers

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");
const fmtSize = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const href = (p) => BASE + p;
const monogram = (name) => name.replace(/[^A-Za-z0-9 ]/g, "").split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase();

// release notes: a small, safe Markdown subset (headings, lists, bold, code, links)
// the credit footer every REPLAY release carries is shown once, in the page's Source panel, not repeated per release
const notesOf = (text) => String(text ?? "").replace(/\r/g, "").replace(/\n[ \t]+(?=\S)/g, " ").replace(/\n*---\s*\n+REPLAY is free software under GPL-3\.0, developed by ETC LABS[^\n]*\s*$/, "").replace(/ETC Labs/g, "ETC LABS");

// a product page lists its stable releases, newest six (all of them when there is no stable release yet); the full
// history, betas included, stays on GitHub and on the Updates page
const shownReleases = (p) => { const stable = p.releases.filter((r) => !r.prerelease); return (stable.length ? stable : p.releases).slice(0, 6); };

function md(text) {
  const lines = esc(text).split(/\r?\n/);
  let html = "", inList = false;
  for (const raw of lines) {
    const line = raw
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" rel="noopener">$1</a>');
    if (/^\s*[-*] /.test(raw)) { if (!inList) { html += "<ul>"; inList = true; } html += `<li>${line.replace(/^\s*[-*] /, "")}</li>`; continue; }
    if (inList) { html += "</ul>"; inList = false; }
    if (/^#{1,6} /.test(raw)) html += `<h4>${line.replace(/^#{1,6} /, "")}</h4>`;
    else if (raw.trim()) html += `<p>${line}</p>`;
  }
  if (inList) html += "</ul>";
  return html;
}

const logo = (p, size = "") =>
  p.logo ? `<img class="logo ${size}" src="${href(p.logo)}" alt="" width="64" height="64" loading="lazy">` : `<span class="logo mono ${size}" aria-hidden="true">${esc(monogram(p.name))}</span>`;
const statusBadge = (s) => `<span class="status status-${s.toLowerCase().replace(/\s+/g, "-")}">${esc(s)}</span>`;
const platformChips = (p) => p.platforms.map((x) => `<span class="chip">${esc(x)}</span>`).join("");

function downloadButtons(p, { compact = false } = {}) {
  const files = p.downloads;
  if (!files.length) {
    if (p.homepage) return `<a class="btn ghost" href="${esc(p.homepage)}" rel="noopener">Open the project site</a>`;
    return `<p class="muted small">No downloadable files in its latest release yet. <a href="${esc(p.repoUrl)}" rel="noopener">Source on GitHub</a>.</p>`;
  }
  const several = new Set(files.map((a) => a.tag)).size > 1;
  return `<div class="downloads${compact ? " compact" : ""}">${files
    .map((a) => `<a class="btn dl" data-platform="${esc(a.platform)}" href="${esc(a.url)}" download><span class="dl-kind">${esc(a.platform)} · ${esc(a.kind)}</span><span class="dl-meta">${esc(a.name)}${several ? ` · ${esc(a.tag)}` : ""} · ${fmtSize(a.size)}</span></a>`)
    .join("")}</div>`;
}

function page({ title, description, path, body, bodyClass = "" }) {
  const canonical = SITE + path;
  return `<!doctype html>
<html lang="en" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${esc(canonical)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:type" content="website">
<meta property="og:url" content="${esc(canonical)}">
<meta name="theme-color" content="#0e0d0c">
<link rel="icon" href="${href("assets/favicon.svg")}" type="image/svg+xml">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">
<link rel="stylesheet" href="${href("assets/site.css")}">
<script>try{var t=localStorage.getItem("etc-theme");if(t)document.documentElement.dataset.theme=t;else if(matchMedia("(prefers-color-scheme: light)").matches)document.documentElement.dataset.theme="light"}catch(e){}</script>
</head>
<body class="${bodyClass}">
<a class="skip" href="#main">Skip to content</a>
<header class="top">
  <a class="brand" href="${href("")}"><span class="brand-mark">ETC</span><span class="brand-name">LABS</span></a>
  <button class="nav-toggle" aria-expanded="false" aria-controls="nav" aria-label="Menu"><span></span><span></span></button>
  <nav id="nav">
    <a href="${href("software/")}">Apps</a>
    <a href="${href("downloads/")}">Downloads</a>
    <a href="${href("updates/")}">Updates</a>
    <a href="${href("about/")}">About</a>
    <a href="${href("contact/")}">Support</a>
    <button class="theme-toggle" aria-label="Switch between light and dark theme"><span class="sun">Light</span><span class="moon">Dark</span></button>
  </nav>
</header>
<main id="main">
${body}
</main>
<footer class="foot">
  <div><span class="brand-mark">ETC</span> LABS · Software made with care.</div>
  <div class="foot-links"><a href="https://discord.gg/dBdV8BDQQB" rel="noopener">Discord</a><a href="mailto:etcofficials28@gmail.com">etcofficials28@gmail.com</a><a href="https://www.instagram.com/etcofficials?bqrl=MWw0N3RydTVxemR1Mw==" rel="noopener">Instagram @etcofficials</a><a href="https://github.com/${owner}" rel="noopener">GitHub</a></div>
  <div class="muted small">Downloads link straight to GitHub releases. Built ${fmtDate(new Date())}.</div>
</footer>
<script src="${href("assets/site.js")}" defer></script>
</body>
</html>`;
}

// ---- pages

const released = projects.filter((p) => p.latest);
const updates = projects.flatMap((p) => p.releases.map((r) => ({ p, r }))).sort((a, b) => new Date(b.r.date) - new Date(a.r.date));
const featured = projects.filter((p) => p.featured);
const categories = [...new Set(projects.map((p) => p.category))];
const platforms = [...new Set(projects.flatMap((p) => p.platforms))];

const card = (p) => `<article class="card" data-name="${esc(p.name.toLowerCase())}" data-category="${esc(p.category)}" data-platforms="${esc(p.platforms.join(","))}" data-status="${esc(p.status)}" data-date="${esc(p.latest?.date ?? p.pushed)}">
  <a class="card-link" href="${href(`software/${p.slug}/`)}">
    <div class="card-head">${logo(p)}<div><h3>${esc(p.name)}</h3><p class="muted small">${esc(p.category)}</p></div>${statusBadge(p.status)}</div>
    <p class="card-tag">${esc(p.tagline)}</p>
    <div class="card-foot"><span class="chips">${platformChips(p)}</span><span class="ver">${p.latest ? esc(p.latest.tag) : "No release"}</span></div>
  </a>
</article>`;

const home = page({
  title: "ETC LABS · Software",
  description: "ETC LABS makes software for Android and Windows: REPLAY, GPUFusion, LumaForge, MicFix, DayOS and more. Download the latest releases.",
  path: "",
  bodyClass: "home",
  body: `
<section class="hero">
  <p class="eyebrow">ETC LABS</p>
  <h1>Small tools, <em>made properly.</em></h1>
  <p class="lede">Music, video, audio, system and productivity software for Android and Windows. Built to run well on ordinary computers and phones, and published openly on GitHub.</p>
  <div class="hero-actions"><a class="btn" href="${href("software/")}">Browse the software</a><a class="btn ghost" href="${href("downloads/")}">Downloads</a></div>
</section>
${(() => {
  const r = projects.find((p) => p.slug === "replay");
  if (!r) return "";
  const files = r.downloads.filter((d) => d.kind !== "Checksums" && d.platform);
  return `<section class="spotlight">
  <div class="spot-copy">
    <p class="eyebrow">Our music app</p>
    <h2 class="spot-title">REPLAY</h2>
    <p class="spot-tag">${esc(r.tagline)}</p>
    <p class="lede">Music picked for you, a library that follows you from phone to PC, and friends listening along in sync. Free, with no ads, on Android and Windows.</p>
    <div class="hero-actions">${files.map((d) => `<a class="btn" href="${esc(d.url)}" data-platform="${esc(d.platform)}" download>${esc(d.platform)} <span class="btn-meta">${esc(d.tag.replace(/^[a-z]+-v/i, "v"))}</span></a>`).join("")}<a class="btn ghost" href="${href("software/replay/")}">About REPLAY</a></div>
  </div>
  <div class="spot-shots" aria-hidden="true">
    <img src="${href("assets/screens/replay/android-home.jpg")}" width="540" height="1200" alt="" decoding="async">
    <img src="${href("assets/screens/replay/android-player.jpg")}" width="540" height="1200" alt="" loading="lazy" decoding="async">
  </div>
</section>`;
})()}
<section class="featured">
  <div class="section-head"><h2>More from ETC LABS</h2><a href="${href("software/")}" class="more">All software →</a></div>
  <div class="feature-grid">${featured.filter((p) => p.slug !== "replay").map((p, i) => `<a class="feature f${i}" href="${href(`software/${p.slug}/`)}">${logo(p, "lg")}<div><p class="muted small">${esc(p.category)} · ${esc(p.platforms.join(" & "))}</p><h3>${esc(p.name)}</h3><p>${esc(p.tagline)}</p><p class="ver">${p.latest ? `Latest ${esc(p.latest.tag)} · ${fmtDate(p.latest.date)}` : "Not released yet"}</p></div></a>`).join("")}</div>
</section>
<section class="split">
  <div><h2>Latest releases</h2><ol class="timeline">${updates.slice(0, 5).map(({ p, r }) => `<li><time>${fmtDate(r.date)}</time><a href="${href(`software/${p.slug}/`)}">${esc(p.name)} ${esc(r.tag)}</a></li>`).join("")}</ol><a class="more" href="${href("updates/")}">All updates →</a></div>
  <div><h2>By platform</h2><ul class="plain">${platforms.map((pl) => `<li><a href="${href(`software/?platform=${encodeURIComponent(pl)}`)}">${esc(pl)}</a><span class="muted"> · ${projects.filter((p) => p.platforms.includes(pl)).length}</span></li>`).join("")}</ul>
  <h2 class="mt">By category</h2><ul class="plain">${categories.map((c) => `<li><a href="${href(`software/?category=${encodeURIComponent(c)}`)}">${esc(c)}</a></li>`).join("")}</ul></div>
</section>
<section class="about-strip"><h2>About ETC LABS</h2><p>ETC LABS is an independent software maker. Every project here is built and maintained in the open, with its source on GitHub and releases you can download directly. <a href="${href("about/")}">More about us</a>.</p></section>`,
});

const software = page({
  title: "Software · ETC LABS",
  description: "Every ETC LABS project: search, filter by platform and category, and see the latest version.",
  path: "software/",
  body: `
<section class="page-head"><p class="eyebrow">Catalogue</p><h1>Software</h1><p class="lede">${projects.length} projects. Status, versions and downloads come from each project's GitHub releases.</p></section>
<section class="filters" aria-label="Filter the catalogue">
  <input type="search" id="q" placeholder="Search software" aria-label="Search software">
  <select id="platform" aria-label="Platform"><option value="">All platforms</option>${platforms.map((x) => `<option>${esc(x)}</option>`).join("")}</select>
  <select id="category" aria-label="Category"><option value="">All categories</option>${categories.map((x) => `<option>${esc(x)}</option>`).join("")}</select>
  <select id="status" aria-label="Status"><option value="">Any status</option>${["Released", "Beta", "In Development", "Experimental", "Archived"].map((x) => `<option>${x}</option>`).join("")}</select>
  <select id="sort" aria-label="Sort"><option value="recent">Recently updated</option><option value="name">Name</option></select>
</section>
<section class="grid" id="catalogue">${projects.map(card).join("")}</section>
<p id="none" class="muted" hidden>No software matches those filters.</p>`,
});

// ---- product page (REPLAY): everything here comes from the catalogue and the project's own GitHub releases

// the newest stable release that carries a file for [platform], with that file
const platformRelease = (p, platform) => {
  for (const r of [...p.releases.filter((x) => !x.prerelease), ...p.releases.filter((x) => x.prerelease)]) {
    const file = r.assets.find((a) => a.platform === platform && a.kind !== "Checksums");
    if (file) return { r, file };
  }
  return null;
};

// the first section of a release's notes (its headline changes), for "What's new"
const firstSection = (notes) => {
  const lines = notesOf(notes).split("\n");
  const start = lines.findIndex((l) => /^###\s/.test(l));
  if (start < 0) return notesOf(notes).split("\n").slice(0, 8).join("\n");
  const end = lines.findIndex((l, i) => i > start && /^###\s/.test(l));
  return lines.slice(start, end < 0 ? undefined : end).join("\n");
};

const shot = (p, file, caption, w, h, eager = false) =>
  `<figure class="shot"><img src="${href(`assets/screens/${p.slug}/${file}`)}" width="${w}" height="${h}" alt="${esc(caption)}" ${eager ? "" : 'loading="lazy" '}decoding="async"><figcaption>${esc(caption)}</figcaption></figure>`;

const product = (p) => {
  const plats = p.platforms.map((pl) => ({ pl, got: platformRelease(p, pl) }));
  const getRow = ({ pl, got }) => got
    ? `<div class="get-row"><div><strong>${esc(pl)}</strong><span class="muted small">${esc(got.r.tag.replace(/^[a-z]+-v/i, "v"))} · ${fmtDate(got.r.date)} · ${fmtSize(got.file.size)}</span></div><a class="btn" href="${esc(got.file.url)}" data-platform="${esc(pl)}" download>Download for ${esc(pl)}</a></div>`
    : `<div class="get-row"><div><strong>${esc(pl)}</strong><span class="muted small">No release yet</span></div></div>`;
  const platformBlock = ({ pl, got }) => `
    <article class="platform" id="${esc(pl.toLowerCase())}">
      <p class="eyebrow">${esc(pl)}</p>
      <h3 class="platform-title">${got ? `REPLAY ${esc(got.r.tag.replace(/^[a-z]+-v/i, ""))}` : "Coming soon"}</h3>
      ${got ? `<p class="muted small">Released ${fmtDate(got.r.date)} · ${esc(got.file.name)} · ${fmtSize(got.file.size)}</p>
      <p><a class="btn" href="${esc(got.file.url)}" data-platform="${esc(pl)}" download>Download for ${esc(pl)}</a></p>` : ""}
      <h4>Install</h4>
      <ol class="steps">${(p.install?.[pl] ?? []).map((s) => `<li>${esc(s)}</li>`).join("")}</ol>
      <h4>Requirements</h4>
      <p>${esc(p.requirements?.[pl] ?? "")}</p>
      ${got ? `<h4>What's new</h4><div class="notes">${md(firstSection(got.r.notes))}</div><p class="small"><a href="${esc(got.r.url)}" rel="noopener">Full release notes and checksum →</a></p>` : ""}
    </article>`;
  return page({
    title: `${p.name} · ETC LABS`,
    description: `${p.name} by ETC LABS: ${p.description}`.slice(0, 300),
    path: `software/${p.slug}/`,
    bodyClass: "product",
    body: `
<section class="prod-hero">
  <div class="prod-id">
    ${logo(p, "xl")}
    <p class="eyebrow">${esc(p.category)} · ETC LABS</p>
    <h1>${esc(p.name)}</h1>
    <p class="prod-tagline">${esc(p.tagline)}</p>
    <p class="lede">${esc(p.description)}</p>
  </div>
  <div class="prod-get" aria-label="Downloads">
    ${plats.map(getRow).join("")}
    <p class="small muted">Free · No ads · Files come straight from <a href="${esc(p.repoUrl)}/releases" rel="noopener">GitHub releases</a></p>
  </div>
</section>

<section class="prod-shots" aria-label="Screenshots">
  <div class="shot-strip">${(p.screens?.phone ?? []).map(([f, c], i) => shot(p, f, c, 540, 1200, i < 2)).join("")}</div>
</section>

<section class="prod-features">
  <h2>What ${esc(p.name)} does</h2>
  <div class="feature-groups">${(p.featureGroups ?? []).map((g) => `<div class="fgroup"><h3>${esc(g.title)}</h3><ul>${g.items.map((i) => `<li>${esc(i)}</li>`).join("")}</ul></div>`).join("")}</div>
</section>

${(p.screens?.desktop ?? []).length ? `<section class="prod-desktop">${p.screens.desktop.map(([f, c]) => shot(p, f, c, 1000, 617)).join("")}</section>` : ""}

<section class="prod-platforms" id="download">
  <h2>Download</h2>
  <div class="platforms">${plats.map(platformBlock).join("")}</div>
</section>

<section class="prod-faq">
  <h2>Questions</h2>
  ${(p.faq ?? []).map(([q, a]) => `<details class="faq"><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join("")}
</section>

<section class="prod-support">
  <h2>Support and community</h2>
  <ul class="support-list">
    <li><a href="https://discord.gg/dBdV8BDQQB" rel="noopener"><strong>Discord</strong><span class="muted small">Updates, previews, help and feedback</span></a></li>
    <li><a href="mailto:etcofficials28@gmail.com"><strong>Email</strong><span class="muted small">etcofficials28@gmail.com</span></a></li>
    <li><a href="https://www.instagram.com/etcofficials?bqrl=MWw0N3RydTVxemR1Mw==" rel="noopener"><strong>Instagram</strong><span class="muted small">@etcofficials</span></a></li>
    <li><a href="${esc(p.repoUrl)}/issues" rel="noopener"><strong>Report a bug</strong><span class="muted small">GitHub Issues</span></a></li>
  </ul>
</section>

<section class="prod-history">
  <h2>Release history</h2>
  ${shownReleases(p).map((r) => `<details class="release"><summary><strong>${esc(r.name)}</strong> <span class="muted">${esc(r.tag)} · ${fmtDate(r.date)}</span></summary><div class="notes">${md(notesOf(r.notes)) || '<p class="muted">No release notes.</p>'}</div><a class="small" href="${esc(r.url)}" rel="noopener">On GitHub →</a></details>`).join("")}
  <p class="small"><a href="${esc(p.repoUrl)}/releases" rel="noopener">Every release, including betas →</a></p>
  <p class="small muted legal">${esc(p.name)} is free software under ${esc(p.license ?? "GPL-3.0")}. Developed by ETC LABS from the open-source Mochy Music project by realidkroo. <a href="${esc(p.repoUrl)}#license-and-acknowledgements" rel="noopener">Acknowledgements</a> · <a href="${esc(p.repoUrl)}" rel="noopener">Source code</a></p>
</section>`,
  });
};

const detailBasic = (p) => page({
  title: `${p.name} · ETC LABS`,
  description: `${p.name}: ${p.tagline} ${p.description}`.slice(0, 300),
  path: `software/${p.slug}/`,
  body: `
<section class="detail-head">
  ${logo(p, "xl")}
  <div><p class="eyebrow">${esc(p.category)} · ${statusBadge(p.status)}</p><h1>${esc(p.name)}</h1><p class="lede">${esc(p.tagline)}</p><div class="chips">${platformChips(p)}</div></div>
</section>
<section class="detail-grid">
  <div class="detail-main">
    <p class="big">${esc(p.description)}</p>
    <h2>Features</h2><ul class="features">${p.features.map((f) => `<li>${esc(f)}</li>`).join("")}</ul>
    <h2>Release history</h2>
    ${p.releases.length ? shownReleases(p).map((r) => `<details class="release"${r === p.latest ? " open" : ""}><summary><strong>${esc(r.name)}</strong> <span class="muted">${esc(r.tag)} · ${fmtDate(r.date)}${r.prerelease ? " · pre-release" : ""}</span></summary><div class="notes">${md(notesOf(r.notes)) || '<p class="muted">No release notes.</p>'}</div>${r.assets.length ? `<ul class="assets">${r.assets.map((a) => `<li><a href="${esc(a.url)}">${esc(a.name)}</a> <span class="muted">${fmtSize(a.size)}</span></li>`).join("")}</ul>` : ""}<a class="small" href="${esc(r.url)}" rel="noopener">On GitHub →</a></details>`).join("") : `<p class="muted">No releases published yet.</p>`}
  </div>
  <aside class="detail-side">
    <div class="panel">
      <h2>Download</h2>
      ${p.latest ? `<p class="muted small">Latest: <strong>${esc(p.latest.tag)}</strong> · ${fmtDate(p.latest.date)}</p>` : ""}
      ${downloadButtons(p)}
      ${(p.latest?.assets ?? []).some((a) => a.kind === "Checksums") ? `<p class="small muted">Checksums are attached to the release.</p>` : ""}
    </div>
    <div class="panel"><h2>Requirements</h2><dl>${Object.entries(p.requirements ?? {}).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl></div>
    <div class="panel"><h2>Source</h2><p><a href="${esc(p.repoUrl)}" rel="noopener">github.com/${owner}/${esc(p.repo)}</a></p>${p.license ? `<p class="muted small">License: ${esc(p.license)}</p>` : ""}${p.slug === "replay" ? `<p class="muted small">Developed by ETC LABS from the open-source Mochy Music project by realidkroo (GPL-3.0). <a href="https://github.com/${owner}/REPLAY#license-and-acknowledgements" rel="noopener">Acknowledgements</a></p>` : ""}<p class="small"><a href="${esc(p.repoUrl)}#readme" rel="noopener">Documentation (README)</a> · <a href="${esc(p.repoUrl)}/issues" rel="noopener">Known issues</a></p></div>
  </aside>
</section>`,
});

const detail = (p) => (p.page === "product" ? product(p) : detailBasic(p));

const downloads = page({
  title: "Downloads · ETC LABS",
  description: "Direct downloads of the latest ETC LABS releases for Windows and Android, straight from GitHub.",
  path: "downloads/",
  body: `
<section class="page-head"><p class="eyebrow">Downloads</p><h1>Get the latest</h1><p class="lede">Every button below is a file attached to the project's latest GitHub release. Your platform is highlighted.</p></section>
<section class="dl-list">${projects.map((p) => `<article class="dl-row">${logo(p)}<div class="dl-info"><h3><a href="${href(`software/${p.slug}/`)}">${esc(p.name)}</a> ${statusBadge(p.status)}</h3><p class="muted small">${p.latest ? `${esc(p.latest.tag)} · ${fmtDate(p.latest.date)}` : "No release yet"} · ${esc(p.platforms.join(", "))}</p></div>${downloadButtons(p, { compact: true })}</article>`).join("")}</section>`,
});

const updatesPage = page({
  title: "Updates · ETC LABS",
  description: "Recently published ETC LABS releases with their notes.",
  path: "updates/",
  body: `
<section class="page-head"><p class="eyebrow">Updates</p><h1>What's new</h1></section>
<section class="updates">${updates.slice(0, 30).map(({ p, r }) => `<article class="update"><time>${fmtDate(r.date)}</time><div><h3><a href="${href(`software/${p.slug}/`)}">${esc(p.name)}</a> <span class="muted">${esc(r.tag)}</span></h3><div class="notes clamp">${md(notesOf(r.notes)) || '<p class="muted">No release notes.</p>'}</div><a class="small" href="${esc(r.url)}" rel="noopener">Full release →</a></div></article>`).join("") || '<p class="muted">No releases yet.</p>'}</section>`,
});

const about = page({
  title: "About · ETC LABS",
  description: "ETC LABS designs, builds and publishes its own software for Android and Windows, including REPLAY.",
  path: "about/",
  body: `
<section class="page-head"><p class="eyebrow">About</p><h1>ETC LABS</h1></section>
<section class="prose">
  <p class="big">ETC LABS is an independent software company. We design, build and publish our own apps: REPLAY for music, LumaForge for video editing, LumaCapture for screen recording, MicFix for clean microphone audio, GPUFusion for graphics cards and DayOS for planning the day.</p>
  <p>We build for the computers and phones people actually own. Our apps are made to stay fast and light on older PCs and everyday phones, and to respect the people who use them: no ads, no tracking for its own sake, and updates you choose to install.</p>
  <p>Our software is open source and published on <a href="https://github.com/${owner}" rel="noopener">GitHub</a>, with every release and its notes. This site reads those releases directly, so the versions and downloads you see here are exactly what's published.</p>
  <h2>Community and support</h2>
  <p>Join the <a href="https://discord.gg/dBdV8BDQQB" rel="noopener">ETC LABS Discord</a> for updates, previews and help, write to <a href="mailto:etcofficials28@gmail.com">etcofficials28@gmail.com</a>, or follow <a href="https://www.instagram.com/etcofficials?bqrl=MWw0N3RydTVxemR1Mw==" rel="noopener">@etcofficials</a> on Instagram.</p>
  <h2>The software</h2>
  <ul class="plain">${projects.map((p) => `<li><a href="${href(`software/${p.slug}/`)}">${esc(p.name)}</a> <span class="muted">· ${esc(p.tagline)}</span></li>`).join("")}</ul>
</section>`,
});

const contact = page({
  title: "Support · ETC LABS",
  description: "Help and community for ETC LABS software: Discord, email, Instagram and GitHub issues.",
  path: "contact/",
  body: `
<section class="page-head"><p class="eyebrow">Support</p><h1>We're here to help</h1><p class="lede">Questions, problems or ideas: the Discord community is the fastest way to reach us and other people using our apps.</p></section>
<section class="contact">
  <a class="contact-card" href="https://discord.gg/dBdV8BDQQB" rel="noopener"><span class="muted small">Discord community</span><strong>Join the ETC LABS Discord</strong></a>
  <a class="contact-card" href="mailto:etcofficials28@gmail.com"><span class="muted small">Email</span><strong>etcofficials28@gmail.com</strong></a>
  <a class="contact-card" href="https://www.instagram.com/etcofficials?bqrl=MWw0N3RydTVxemR1Mw==" rel="noopener"><span class="muted small">Instagram</span><strong>@etcofficials</strong></a>
  <p class="muted">Found a bug? Each app has an issue tracker on GitHub, linked from its page. Include your app version and device.</p>
</section>`,
});

// REPLAY Listen Together invitations: https://etcofficials.github.io/ETC-LABS/listen/?c=<CODE>. Opens REPLAY when it's
// installed (Android: an intent link that falls back to this page; elsewhere the replay:// link), and otherwise says
// REPLAY is needed, links its official page and shows the code to type in after installing. The code is only read
// from the address here, never sent anywhere; joining always happens in REPLAY, after the person taps Join.
const listen = page({
  title: "Listen with me · REPLAY · ETC LABS",
  description: "An invitation to listen together on REPLAY.",
  path: "listen/",
  body: `<section class="page-head center listen">
  <p class="eyebrow">REPLAY · Listen Together</p>
  <h1>Listen with me</h1>
  <p class="lede" id="listen-lede">You've been invited to listen together on REPLAY: the same song, at the same moment, each on your own device.</p>
  <p class="listen-code" id="listen-code" hidden></p>
  <p id="listen-actions" hidden>
    <a class="btn" id="listen-open" href="#">Open in REPLAY</a>
    <a class="btn ghost" href="${href("software/replay/")}">Get REPLAY</a>
  </p>
  <div class="muted" id="listen-help" hidden>
    <p><strong>Don't have REPLAY yet?</strong> REPLAY is needed to join. Download it from its <a href="${href("software/replay/")}">official page</a>, then open REPLAY → Settings → Listen Together → Join with a code, and enter the code above.</p>
    <p>Invitations last up to an hour. You'll see who invited you and what they're playing before you decide to join.</p>
    <p class="small">Works with REPLAY on Android and on Windows.</p>
  </div>
  <p class="muted" id="listen-bad" hidden>This link doesn't contain a valid invitation code. Ask for a new invitation, or <a href="${href("software/replay/")}">learn about REPLAY</a>.</p>
</section>
<script>
(function () {
  var raw = new URLSearchParams(location.search).get("c") || "";
  var code = raw.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  var ok = /^[A-HJ-NP-Z2-9]{10}$/.test(code);
  function show(id) { document.getElementById(id).hidden = false; }
  if (!ok) { show("listen-bad"); return; }
  var pretty = code.slice(0, 5) + "-" + code.slice(5);
  var codeEl = document.getElementById("listen-code");
  codeEl.textContent = "Invitation code: " + pretty;
  show("listen-code"); show("listen-actions"); show("listen-help");
  var android = /Android/i.test(navigator.userAgent);
  var back = location.origin + location.pathname + "?c=" + code + "&app=missing";
  var openUrl = android
    ? "intent://listen/" + code + "#Intent;scheme=replay;package=com.etclabs.replay;S.browser_fallback_url=" + encodeURIComponent(back) + ";end"
    : "replay://listen/" + code;
  document.getElementById("listen-open").href = openUrl;
  if (new URLSearchParams(location.search).get("app") === "missing") {
    document.getElementById("listen-lede").textContent = "REPLAY isn't installed on this device yet. Install it, then enter the invitation code in REPLAY.";
  } else if (android) {
    location.href = openUrl;
  }
})();
</script>`,
});

const notFound = page({
  title: "Not found · ETC LABS",
  description: "This page doesn't exist.",
  path: "404.html",
  body: `<section class="page-head center"><p class="eyebrow">404</p><h1>Nothing here.</h1><p class="lede">The page you were looking for doesn't exist, or has moved.</p><p><a class="btn" href="${href("")}">Back home</a> <a class="btn ghost" href="${href("software/")}">Browse software</a></p></section>`,
});

// ---- write

await rm(out, { recursive: true, force: true });
const write = async (rel, content) => { const f = join(out, rel); await mkdir(dirname(f), { recursive: true }); await writeFile(f, content); };
await cp(join(root, "src/assets"), join(out, "assets"), { recursive: true });
await write("index.html", home);
await write("software/index.html", software);
for (const p of projects) await write(`software/${p.slug}/index.html`, detail(p));
await write("downloads/index.html", downloads);
await write("updates/index.html", updatesPage);
await write("about/index.html", about);
await write("contact/index.html", contact);
await write("404.html", notFound);
await write("listen/index.html", listen);
await write("data/catalog.json", JSON.stringify(projects.map(({ releases, ...p }) => ({ ...p, latest: p.latest && { tag: p.latest.tag, date: p.latest.date, assets: p.latest.assets } })), null, 2));
await write("robots.txt", `User-agent: *\nAllow: /\nDisallow: ${BASE}listen/\nSitemap: ${SITE}sitemap.xml\n`);
await write("sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${["", "software/", "downloads/", "updates/", "about/", "contact/", ...projects.map((p) => `software/${p.slug}/`)].map((u) => `  <url><loc>${SITE}${u}</loc></url>`).join("\n")}\n</urlset>\n`);
await write(".nojekyll", "");
console.log(`built ${projects.length} projects, ${updates.length} releases → dist/ (base ${BASE})`);
for (const p of projects) console.log(`  ${p.name}: ${p.latest ? p.latest.tag + " · " + p.downloads.length + " download(s)" : "no release"}`);
