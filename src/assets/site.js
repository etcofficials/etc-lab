// ETC Labs website: theme switching, mobile navigation, catalogue search and filters, platform-aware downloads,
// scroll reveals. Small and dependency-free; motion is skipped when the visitor prefers less of it.
(() => {
  const root = document.documentElement;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;

  // theme
  document.querySelector(".theme-toggle")?.addEventListener("click", () => {
    const next = root.dataset.theme === "light" ? "dark" : "light";
    const apply = () => { root.dataset.theme = next; try { localStorage.setItem("etc-theme", next); } catch (e) {} };
    if (document.startViewTransition && !reduce) document.startViewTransition(apply); else apply();
  });

  // navigation
  const toggle = document.querySelector(".nav-toggle");
  const nav = document.getElementById("nav");
  toggle?.addEventListener("click", () => {
    const open = toggle.getAttribute("aria-expanded") !== "true";
    toggle.setAttribute("aria-expanded", String(open));
    nav.classList.toggle("open", open);
  });
  const here = location.pathname.replace(/index\.html$/, "");
  nav?.querySelectorAll("a").forEach((a) => {
    const p = new URL(a.href).pathname;
    if (here.startsWith(p) && p.split("/").filter(Boolean).length > 1) a.setAttribute("aria-current", "page");
  });
  const top = document.querySelector(".top");
  addEventListener("scroll", () => top?.classList.toggle("scrolled", scrollY > 8), { passive: true });

  // downloads: highlight the visitor's platform
  const ua = navigator.userAgent;
  const mine = /Android/i.test(ua) ? "Android" : /Windows/i.test(ua) ? "Windows" : /Mac OS X/i.test(ua) && !/iPhone|iPad/.test(ua) ? "macOS" : /Linux/i.test(ua) ? "Linux" : null;
  if (mine) document.querySelectorAll(`.btn.dl[data-platform="${mine}"]`).forEach((b, i, all) => {
    // one highlighted button per project: the first installer for this platform
    const group = b.closest(".downloads");
    if (!group.querySelector(".yours")) b.classList.add("yours");
  });
  document.querySelectorAll(".btn.dl").forEach((b) => b.addEventListener("click", () => { b.classList.remove("clicked"); void b.offsetWidth; b.classList.add("clicked"); }));

  // catalogue
  const grid = document.getElementById("catalogue");
  if (grid) {
    const q = document.getElementById("q"), platform = document.getElementById("platform"), category = document.getElementById("category"), status = document.getElementById("status"), sort = document.getElementById("sort");
    const params = new URLSearchParams(location.search);
    if (params.get("platform")) platform.value = params.get("platform");
    if (params.get("category")) category.value = params.get("category");
    if (params.get("q")) q.value = params.get("q");
    const cards = [...grid.children];
    const run = () => {
      const term = q.value.trim().toLowerCase();
      let shown = 0;
      cards.forEach((c) => {
        const ok = (!term || c.dataset.name.includes(term) || c.textContent.toLowerCase().includes(term))
          && (!platform.value || c.dataset.platforms.split(",").includes(platform.value))
          && (!category.value || c.dataset.category === category.value)
          && (!status.value || c.dataset.status === status.value);
        c.hidden = !ok; if (ok) shown++;
      });
      const sorted = [...cards].sort((a, b) => sort.value === "name" ? a.dataset.name.localeCompare(b.dataset.name) : new Date(b.dataset.date) - new Date(a.dataset.date));
      const apply = () => sorted.forEach((c) => grid.appendChild(c));
      if (document.startViewTransition && !reduce) document.startViewTransition(apply); else apply();
      document.getElementById("none").hidden = shown > 0;
    };
    [q, platform, category, status, sort].forEach((el) => el.addEventListener("input", run));
    run();
  }

  // gentle reveal of sections as they come into view
  if (!reduce && "IntersectionObserver" in window) {
    const els = document.querySelectorAll(".feature, .card, .dl-row, .update, .split > div, .about-strip");
    const io = new IntersectionObserver((entries) => entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } }), { rootMargin: "0px 0px -8% 0px" });
    els.forEach((el) => { el.classList.add("reveal"); io.observe(el); });
  }
})();
