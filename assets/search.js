// Client-side search over assets/search-<lang>.json (built by build_static.mjs). No libraries, no network
// beyond this site's own files. Latin-script queries match all words; CJK queries match as a substring.
// The index holds each page's sections (one per heading), so a result opens the section where the words are,
// with ?highlight=<query>; the opened page then marks the words and brings the first one into view, as the old
// (mdBook) Anki manual did. Clicking a marked word or pressing Esc clears the marks.
// Also the site's other page behaviour: the language switch keeps the reading position, the mobile menu closes.
(function () {
  const body = document.body;
  const lang = body.dataset.lang || "en";
  const root = body.dataset.root || "";
  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  // --- pure search helpers (run by tests/test_static.py; they use only `body.dataset`) ---
  const cjk = (s) => /[぀-ヿ㐀-鿿豈-﫿]/.test(s);
  // Lower case for comparing. Turkish: JavaScript turns İ into i + a combining dot and I into i, and a reader may
  // type i for ı, so every i is alike here (GAP-511). Harmless elsewhere: other languages have neither letter.
  // Arabic, Persian, Uyghur, Hebrew and Yiddish: vowel points, tatweel and joiners are left out, and letters that
  // readers type either way are one (أ إ آ ا; ي ى ی; ك ک; ة ه). Greek: accents are left out (πώς, πως), ς is σ (H4).
  const SAME = { "ا": "اأإآٱ", "ي": "يىیئ", "ك": "كک", "ه": "هةۀ", "و": "وؤ",
    "α": "αά", "ε": "εέ", "η": "ηή", "ι": "ιίϊΐ", "ο": "οό", "υ": "υύϋΰ", "ω": "ωώ", "σ": "σς" };
  const ONE = {};
  for (const [k, v] of Object.entries(SAME)) for (const c of v) ONE[c] = k;
  const MARKS = "\\u0591-\\u05bd\\u05bf\\u05c1\\u05c2\\u05c4\\u05c5\\u05c7\\u064b-\\u065f\\u0670\\u0640\\u200c-\\u200f\\u2066-\\u2069";
  const MARKS_RE = new RegExp(`[${MARKS}]`, "g");
  const POINTED = /[\u0370-\u03ff\u0590-\u06ff]/;
  // Uzbek: the pages have the new letters (ö ğ ş ç, D94); readers type either the old ones (oʻ gʻ sh ch) or these, or
  // leave the sign out, so all are one.
  const UZ = body.dataset.lang === "uz";
  const LATIN = { "ö": "o", "ğ": "g", "ş": "sh", "ç": "ch" };
  const low = (s) => {
    s = s.toLowerCase().replace(/i\u0307/g, "i").replace(/\u0131/g, "i");
    if (UZ) return s.replace(/([og])[ʻʼ'‘’`]/g, "$1").replace(/[öğşç]/g, (c) => LATIN[c]);
    return POINTED.test(s) ? s.replace(MARKS_RE, "").replace(/[\u0370-\u06ff]/g, (c) => ONE[c] || c) : s;
  };
  const flat = (s) => low(s).replace(/\s+/g, "");

  function terms(q) {
    q = low(q.trim());
    if (!q) return [];
    if (cjk(q)) return [q.replace(/\s+/g, "")];
    // Arabic: the article (and a conjunction or preposition before it) is left off: البطاقة finds بطاقة
    const words = q.split(/\s+/).filter(Boolean).map((w) => w.replace(/^(?:[وفبك]?ال|لل)(?=[\u0620-\u064a]{3})/, ""));
    // Languages that inflect or take suffixes (config search_stem: ru, pt-BR, id) match the stem
    // (колода/колоды, sincronizar/sincronização, tambahkan/tambahan)
    return body.dataset.stem ? words.map((w) => (w.length >= 6 ? w.slice(0, -2) : w.length >= 5 ? w.slice(0, -1) : w)) : words;
  }
  // The words as they appear in text: a CJK query may have spaces or line breaks between its characters there;
  // a word (or stem) is marked to the end of the word it starts or sits in (колод → колоды, deck → decks).
  function wordsRe(ts) {
    const e = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const sorted = [...ts].sort((a, b) => b.length - a.length);
    if (cjk(ts[0])) return new RegExp(sorted.map((t) => [...t].map(e).join("\\s*")).join("|"), "giu");
    // an i of the query marks i, I, ı and İ on the page (GAP-511)
    const anyI = (t) => e(t).replace(/i/g, "(?:i\\u0307?|\\u0131|\\u0130)");
    // and a letter of the scripts above marks each of its forms, with the marks that may stand between two letters
    // Uzbek: either spelling; a stem may end in the middle of sh or ch
    const anyUz = (t) => anyI(t).replace(/sh/g, "(?:sh|ş)").replace(/ch/g, "(?:ch|ç)").replace(/s$/, "[sş]").replace(/c$/, "[cç]")
      .replace(/o/g, "(?:ö|o[ʻʼ'‘’`]?)").replace(/g/g, "(?:ğ|g[ʻʼ'‘’`]?)");
    const anyForm = (t) => (POINTED.test(t) ? [...t].map((c) => (SAME[c] ? `[${SAME[c]}]` : e(c)) + `[${MARKS}]*`).join("") : UZ ? anyUz(t) : anyI(t));
    return new RegExp("(?:" + sorted.map(anyForm).join("|") + ")[\\p{L}\\p{M}\\p{N}\\u200c]*", "giu");
  }
  // --- end of the pure search helpers ---

  // ------------------------------------------------------------ marking the search words on an opened page
  function highlight() {
    const q = new URLSearchParams(location.search).get("highlight");
    const art = document.querySelector("main article");
    const ts = q ? terms(q) : [];
    if (!ts.length || !art) return;
    const re = wordsRe(ts);
    // text nodes grouped by their block, so a match may span <strong>, <code> or a link inside one paragraph
    const runs = new Map();
    const walker = document.createTreeWalker(art, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.parentElement.closest("script,style,abbr.en-tag,a.anchor,.katex") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    for (let n; (n = walker.nextNode()); ) {
      const block = n.parentElement.closest("p,li,h1,h2,h3,h4,h5,h6,td,th,pre,dt,dd,figcaption,blockquote,div") || art;
      if (!runs.has(block)) runs.set(block, []);
      runs.get(block).push(n);
    }
    const parts = new Map(); // text node -> [[start, end], ...]
    for (const nodes of runs.values()) {
      let str = "";
      const starts = nodes.map((n) => ((str += n.data), str.length - n.data.length));
      re.lastIndex = 0;
      for (let m; (m = re.exec(str)); ) {
        if (!m[0]) { re.lastIndex++; continue; }
        const a = m.index, b = a + m[0].length;
        nodes.forEach((n, k) => {
          const s = Math.max(a, starts[k]), e = Math.min(b, starts[k] + n.data.length);
          if (s < e) (parts.get(n) || parts.set(n, []).get(n)).push([s - starts[k], e - starts[k]]);
        });
      }
    }
    if (!parts.size) return;
    const tip = body.dataset.unmark || "";
    for (const [n, list] of parts) {
      for (const [s, e] of list.sort((x, y) => y[0] - x[0])) {
        n.splitText(e);
        const word = n.splitText(s);
        const m = document.createElement("mark");
        m.className = "hl";
        if (tip) m.title = tip;
        word.parentNode.insertBefore(m, word);
        m.appendChild(word);
      }
    }
    const marks = [...art.querySelectorAll("mark.hl")];
    const clear = () => {
      for (const m of art.querySelectorAll("mark.hl")) {
        const p = m.parentNode;
        m.replaceWith(...m.childNodes);
        p.normalize();
      }
      const u = new URL(location.href);
      u.searchParams.delete("highlight");
      history.replaceState(history.state, "", u);
    };
    marks.forEach((m) => m.addEventListener("click", clear));
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !(e.target.closest && e.target.closest(".search"))) clear();
    });
    // bring the first marked word of the opened section into view (the browser has scrolled to its heading);
    // not on reload or back/forward, where the browser restores the reader's own position
    const nav = performance.getEntriesByType ? performance.getEntriesByType("navigation")[0] : null;
    if (nav && nav.type !== "navigate") return;
    const id = location.hash ? decodeURIComponent(location.hash.slice(1)) : "";
    const target = id ? document.getElementById(id) : null;
    const first = (target && marks.find((m) => target.compareDocumentPosition(m) & Node.DOCUMENT_POSITION_FOLLOWING)) || marks[0];
    const reveal = () => {
      const r = first.getBoundingClientRect();
      const top = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
      if (r.top < top || r.bottom > innerHeight) first.scrollIntoView({ block: "center" });
    };
    if (document.readyState === "complete") requestAnimationFrame(reveal);
    else addEventListener("load", () => requestAnimationFrame(reveal), { once: true });
  }
  highlight();

  // ------------------------------------------------------------ switching language keeps the reading position
  // Every language has the same blocks (paragraphs, list items, code, tables, headings) in the same order once
  // notes are left out (callouts: translator's notes and the [EN] note exist only in translations), and the same
  // heading ids. The switch remembers (sessionStorage) the block at the top of the window and how far into it the
  // reader is, and the other language opens there; at the bottom of a page it opens at the bottom. If the block
  // count differs (a page not translated to the same structure) it falls back to the same share of the section,
  // and without storage the URL's #heading still opens the section.
  const article = document.querySelector("main article");
  const KEY = "ankidocs-lang-switch";
  const docTop = (el) => el.getBoundingClientRect().top + scrollY;
  const pad = () => parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
  const end = () => docTop(article) + article.offsetHeight;
  const blocks = () => [...article.querySelectorAll("p,li,pre,table,h2,h3,h4,h5,h6")].filter((b) => !b.closest(".callout"));
  const headings = () => [...article.querySelectorAll("h2[id],h3[id],h4[id],h5[id],h6[id]")];
  // [index, share] of the element of `list` holding document position y (-1 when above the first one)
  function at(list, y) {
    let k = -1;
    list.forEach((b, i) => { if (docTop(b) <= y + 1) k = i; });
    if (k < 0) return [-1, 0];
    const a = docTop(list[k]), b = k + 1 < list.length ? docTop(list[k + 1]) : end();
    return [k, b > a ? Math.min(1, Math.max(0, (y - a) / (b - a))) : 0];
  }
  function to(list, k, share) {
    const a = docTop(list[k]), b = k + 1 < list.length ? docTop(list[k + 1]) : end();
    scrollTo(0, Math.round(a + share * (b - a) - pad()));
  }
  window.langSwitch = function (sel) {
    const opt = sel.selectedOptions && sel.selectedOptions[0];
    let href = sel.value;
    // D55: an explicit choice wins over the browser's languages the next time the reader arrives at the front page
    try { if (opt && opt.dataset.lang) localStorage.setItem("ankidocs-lang", opt.dataset.lang); } catch (e) { /* blocked */ }
    if (article && opt && opt.hasAttribute("data-same") && scrollY > 0) {
      const y = scrollY + pad(), bl = blocks(), hs = headings();
      const [k, share] = at(bl, y), [h, hshare] = at(hs, y);
      if (h >= 0) href += "#" + hs[h].id;
      const bottom = scrollY + innerHeight >= document.documentElement.scrollHeight - 2;
      try {
        sessionStorage.setItem(KEY, JSON.stringify({ path: new URL(href, location.href).pathname, n: bl.length, k, share, h, hshare, bottom }));
      } catch (e) { /* storage blocked: the #heading still opens the section */ }
    }
    location.href = href;
  };
  (function restorePosition() {
    let p = null;
    try {
      p = JSON.parse(sessionStorage.getItem(KEY) || "null");
      sessionStorage.removeItem(KEY);
    } catch (e) { return; }
    if (!p || !article || p.path !== location.pathname) return;
    const go = () => {
      if (p.bottom) return scrollTo(0, document.documentElement.scrollHeight);
      const bl = blocks(), hs = headings();
      if (p.k >= 0 && bl.length === p.n) to(bl, p.k, p.share);
      else if (p.h >= 0 && p.h < hs.length) to(hs, p.h, p.hshare);
    };
    if (document.readyState === "complete") requestAnimationFrame(go);
    else addEventListener("load", () => requestAnimationFrame(go), { once: true });
  })();

  // ------------------------------------------------------------ the search box
  const input = document.querySelector(".search input");
  const box = document.querySelector(".search .results");
  if (!input || !box) return;
  let index = null;
  let loading = null;
  const prep = (d) => ({
    u: d.u, t: d.t, tl: low(d.t), tf: flat(d.t),
    s: d.s.map(([id, label, text]) => ({ id, label, text, ll: low(label), lf: flat(label), xl: low(text), xf: flat(text) })),
  });
  const load = () =>
    loading ||
    (loading = fetch(root + "assets/search-" + lang + ".json")
      .then((r) => r.json())
      .then((d) => (index = d.map(prep)))
      .catch(() => (index = [])));

  function snippet(text, re) {
    re.lastIndex = 0;
    const hit = re.exec(text);
    const s = Math.max(0, (hit ? hit.index : 0) - 60);
    const part = text.slice(s, s + 180);
    let out = "", last = 0;
    re.lastIndex = 0;
    for (let m; (m = re.exec(part)); ) {
      if (!m[0]) { re.lastIndex++; continue; }
      out += esc(part.slice(last, m.index)) + "<mark>" + esc(m[0]) + "</mark>";
      last = m.index + m[0].length;
    }
    return (s ? "…" : "") + out + esc(part.slice(last)) + (s + 180 < text.length ? "…" : "");
  }
  // A page matches when every word is in its title, a heading or its text. The result opens the section holding
  // the most of the words (headings first, then the earliest); a query that is all in the page title opens the top.
  function search(q) {
    const ts = terms(q);
    if (!ts.length || !index) return [];
    const f = cjk(ts[0]);
    const out = [];
    for (const d of index) {
      const title = f ? d.tf : d.tl;
      const per = d.s.map(() => ({ n: 0, h: 0 }));
      let score = 0, ok = true;
      for (const t of ts) {
        const inTitle = title.includes(t);
        let inHead = false, inText = false;
        d.s.forEach((s, k) => {
          const h = (f ? s.lf : s.ll).includes(t), x = (f ? s.xf : s.xl).includes(t);
          if (h || x) per[k].n++;
          if (h) (per[k].h++, (inHead = true));
          if (x) inText = true;
        });
        if (!inTitle && !inHead && !inText) { ok = false; break; }
        score += (inTitle ? 10 : 0) + (inHead ? 4 : 0) + (inText ? 1 : 0);
      }
      if (!ok) continue;
      let best = -1;
      if (!ts.every((t) => title.includes(t))) {
        per.forEach((p, k) => {
          if (p.n && (best < 0 || p.n > per[best].n || (p.n === per[best].n && p.h > per[best].h))) best = k;
        });
      }
      out.push({ d, score, sec: best >= 0 ? d.s[best] : null });
    }
    return out.sort((a, b) => b.score - a.score).slice(0, 20);
  }
  function show(q) {
    if (!q.trim()) { box.hidden = true; return; }
    const res = search(q);
    box.hidden = false;
    if (!res.length) { box.innerHTML = '<div class="empty">' + esc(body.dataset.noresults || "No results") + "</div>"; return; }
    const re = wordsRe(terms(q));
    box.innerHTML = res
      .map((r) => {
        const href = root + r.d.u + "?highlight=" + encodeURIComponent(q.trim()) + (r.sec && r.sec.id ? "#" + r.sec.id : "");
        const from = [r.sec, ...r.d.s].filter(Boolean).find((s) => ((re.lastIndex = 0), re.test(s.text)));
        return '<a href="' + esc(href) + '"><div class="r-title">' + esc(r.d.t) + "</div>" +
          (r.sec && r.sec.label ? '<div class="r-sub">' + esc(r.sec.label) + "</div>" : "") +
          '<div class="r-snip">' + snippet(from ? from.text : (r.d.s[0] || { text: "" }).text, re) + "</div></a>";
      })
      .join("");
  }
  let timer;
  input.addEventListener("focus", load);
  input.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(() => load().then(() => show(input.value)), 120);
  });
  input.addEventListener("keydown", (e) => {
    const links = [...box.querySelectorAll("a")];
    if (!links.length) return;
    let i = links.findIndex((a) => a.classList.contains("active"));
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (i >= 0) links[i].classList.remove("active");
      i = e.key === "ArrowDown" ? Math.min(i + 1, links.length - 1) : Math.max(i - 1, 0);
      links[i].classList.add("active");
      links[i].scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter") {
      location.href = (links[i >= 0 ? i : 0]).getAttribute("href");
    } else if (e.key === "Escape") {
      box.hidden = true;
    }
  });
  document.addEventListener("click", (e) => { if (!e.target.closest(".search")) box.hidden = true; });
  // ?q=… opens with a search (shareable search links)
  const q0 = new URLSearchParams(location.search).get("q");
  if (q0) { input.value = q0; load().then(() => show(q0)); }
  // close the mobile menu after following a link
  document.querySelectorAll("nav.side a").forEach((a) => a.addEventListener("click", () => body.classList.remove("nav-open")));
})();
