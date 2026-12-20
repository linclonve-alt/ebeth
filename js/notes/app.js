(function () {
"use strict";
var MIN = window.MIN_WORDS, CATS = window.CATS, SHORT = window.SHORT, REFS = window.REFS,
    CLOSE = window.CLOSE, WORDS = window.WORDS, SOP = window.SOP, B = window.BUILTIN;

var $ = function (id) { return document.getElementById(id); };
var wc = function (s) { return (s.trim().match(/\S+/g) || []).length; };
function mk(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
function ls(k, v) { try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) {} return null; }
function toast(m) { var t = $("toast"); t.textContent = m; t.classList.add("on"); clearTimeout(toast.t); toast.t = setTimeout(function () { t.classList.remove("on"); }, 1600); }
function refById(id) { for (var i = 0; i < REFS.length; i++) if (REFS[i].id === id) return REFS[i]; return null; }
function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

async function copyText(s) {
  try { await navigator.clipboard.writeText(s); return true; } catch (e) {}
  try { var a = document.createElement("textarea"); a.value = s; a.style.cssText = "position:fixed;opacity:0"; document.body.appendChild(a); a.select(); var ok = document.execCommand("copy"); a.remove(); return ok; } catch (e) { return false; }
}

var cat = null, sub = null, ref = 0, filter = "ALL", subF = "ALL", refF = "ALL",
    notes = [], custom = [], store = null, meName = ls("np_name") || "", pgN = 0, pgS = 0, room = ls("np_room") || "";
$("me").value = meName;
$("me").addEventListener("input", function (e) { meName = e.target.value.trim(); ls("np_name", meName); });

/* fixed-height paging so nothing ever scrolls */
function paged(host, items, itemH, gap, page, setPage, pgEl, draw) {
  var per = Math.max(1, Math.floor((host.clientHeight + gap) / (itemH + gap)));
  var pages = Math.max(1, Math.ceil(items.length / per));
  if (page >= pages) { page = pages - 1; setPage(page); }
  host.textContent = "";
  items.slice(page * per, page * per + per).forEach(function (i) { host.appendChild(draw(i)); });
  pgEl.textContent = "";
  if (pages > 1) {
    var p = mk("button", null, "‹"), n = mk("button", null, "›"); p.type = n.type = "button";
    p.disabled = page === 0; n.disabled = page >= pages - 1;
    p.onclick = function () { setPage(page - 1); }; n.onclick = function () { setPage(page + 1); };
    pgEl.append(p, mk("span", null, (page + 1) + "/" + pages), n);
  }
}

/* ---------- composer ---------- */
function buildCats() {
  var box = $("cats"); box.textContent = "";
  Object.keys(CATS).forEach(function (c) {
    var b = mk("button", "chip c-" + CATS[c].key, c); b.type = "button"; b.setAttribute("aria-pressed", cat === c);
    b.onclick = function () { cat = c; sub = null; if (c !== "CLOTHING") ref = 0; pgS = 0; buildCats(); buildSubs(); buildRefs(); buildWords(); renderSug(); update(); };
    box.appendChild(b);
  });
}
function buildSubs() {
  var box = $("subs"); box.textContent = "";
  if (!cat) { box.appendChild(mk("span", "empty", "Pick a category first.")); return; }
  CATS[cat].subs.forEach(function (s) {
    var b = mk("button", "chip", SHORT[s] || s); b.type = "button"; b.title = s; b.setAttribute("aria-pressed", sub === s);
    b.onclick = function () { sub = sub === s ? null : s; pgS = 0; buildSubs(); buildWords(); renderSug(); update(); };
    box.appendChild(b);
  });
}
function buildRefs() {
  $("refWrap").hidden = cat !== "CLOTHING";
  var box = $("refs"); box.textContent = "";
  var cur = refById(ref);
  $("refSel").textContent = cur ? "· Ref " + cur.id + " " + cur.name : "";
  $("refZoom").hidden = !cur;
  REFS.forEach(function (r) {
    var b = mk("button", "rf"); b.type = "button"; b.title = "Ref " + r.id + " · " + r.name; b.setAttribute("aria-pressed", ref === r.id);
    var im = mk("img"); im.src = r.img; im.alt = r.name; b.append(im, mk("span", null, "Ref " + r.id));
    b.onclick = function () { ref = ref === r.id ? 0 : r.id; buildRefs(); };
    box.appendChild(b);
  });
}
$("refZoom").onclick = function () { var r = refById(ref); if (r) showRef(r); };
function showRef(r) { $("lbImg").src = r.img; $("lbImg").alt = r.name; $("lbCap").textContent = "Ref " + r.id + " · " + r.name; $("lb").classList.add("on"); }
function buildWords() {
  var box = $("words"); box.textContent = "";
  if (!cat) { box.appendChild(mk("span", "empty", "Choose a category to see words like “warped”.")); return; }
  if (sub && CLOSE[cat + "|" + sub]) {
    var g = mk("button", "chip w go", "＋ conclusion"); g.type = "button"; g.title = CLOSE[cat + "|" + sub];
    g.onclick = function () { addText(CLOSE[cat + "|" + sub]); }; box.appendChild(g);
  }
  WORDS[cat].forEach(function (w) { var b = mk("button", "chip w", w); b.type = "button"; b.onclick = function () { addWord(w); }; box.appendChild(b); });
}
function addWord(w) {
  var ta = $("txt"), v = ta.value, m = v.match(/\[[^\]]*\]/);
  if (m) { ta.value = v.slice(0, m.index) + w + v.slice(m.index + m[0].length); }
  else {
    var s = ta.selectionStart == null ? v.length : ta.selectionStart, pre = v.slice(0, s), post = v.slice(s);
    ta.value = pre + (pre && !/\s$/.test(pre) ? " " : "") + w + (post && !/^[\s.,;]/.test(post) ? " " : "") + post;
  }
  ta.focus(); update();
}
function addText(t) { var ta = $("txt"), v = ta.value.trim(); ta.value = v ? v + (/[.!?]$/.test(v) ? " " : ". ") + t : t; ta.focus(); update(); }
var COLOR = /^#[0-9a-f]{6}$/i;
var hl = [], lastVal = "", hlColor = ls("np_hl") && COLOR.test(ls("np_hl")) ? ls("np_hl") : "#ffff00";
$("hlColor").value = hlColor;
$("hlColor").addEventListener("input", function (e) { hlColor = e.target.value; ls("np_hl", hlColor); });
/* keep highlight ranges attached to the right words while the text is edited */
function shiftHl(oldV, newV) { hl = shiftRanges(hl, oldV, newV); }
function shiftRanges(ranges, oldV, newV) {
  if (oldV === newV) return ranges;
  var a = 0, max = Math.min(oldV.length, newV.length);
  while (a < max && oldV.charCodeAt(a) === newV.charCodeAt(a)) a++;
  var b = 0;
  while (b < max - a && oldV.charCodeAt(oldV.length - 1 - b) === newV.charCodeAt(newV.length - 1 - b)) b++;
  var oe = oldV.length - b, ne = newV.length - b, d = ne - oe, out = [];
  ranges.forEach(function (r) {
    if (r.e <= a) { out.push(r); return; }
    if (r.s >= oe) { out.push({ s: r.s + d, e: r.e + d, c: r.c }); return; }
    if (a === oe) { out.push({ s: r.s, e: r.e + d, c: r.c }); return; }
    if (r.s < a) out.push({ s: r.s, e: a, c: r.c });
    if (r.e > oe) out.push({ s: ne, e: r.e + d, c: r.c });
  });
  return out.filter(function (r) { return r.e > r.s; });
}
function cutHl(a, b) { hl = cutRanges(hl, a, b); }
function cutRanges(ranges, a, b) {
  var out = [];
  ranges.forEach(function (r) {
    if (r.e <= a || r.s >= b) { out.push(r); return; }
    if (r.s < a) out.push({ s: r.s, e: a, c: r.c });
    if (r.e > b) out.push({ s: b, e: r.e, c: r.c });
  });
  return out;
}
function selRange() { return selRangeOf($("txt")); }
function selRangeOf(ta) {
  var v = ta.value, s = ta.selectionStart, e = ta.selectionEnd;
  while (s < e && /\s/.test(v[s])) s++;
  while (e > s && /\s/.test(v[e - 1])) e--;
  return s < e ? [s, e] : null;
}
function paintMirror() { var ta = $("txt"), m = $("mirror"); paintInto(m, ta.value, hl); m.scrollTop = ta.scrollTop; }
$("txt").addEventListener("scroll", function () { $("mirror").scrollTop = $("txt").scrollTop; });
["hlApply", "hlRemove"].forEach(function (id) { $(id).addEventListener("mousedown", function (e) { e.preventDefault(); }); });
$("hlApply").onclick = function () {
  var r = selRange(); if (!r) { toast("Select some text first"); return; }
  cutHl(r[0], r[1]); hl.push({ s: r[0], e: r[1], c: hlColor }); paintMirror();
  var ta = $("txt"); ta.focus(); ta.setSelectionRange(r[1], r[1]);
};
$("hlRemove").onclick = function () {
  var r = selRange(); if (!r) { toast("Select highlighted text first"); return; }
  cutHl(r[0], r[1]); paintMirror();
  var ta = $("txt"); ta.focus(); ta.setSelectionRange(r[1], r[1]);
};
/* same whitespace clean-up as before, but the highlight ranges follow the text */
function normalize(v, ranges) {
  var out = "", map = new Array(v.length + 1), prevWs = true, i;
  for (i = 0; i < v.length; i++) {
    map[i] = out.length;
    if (/\s/.test(v[i])) { if (!prevWs) out += " "; prevWs = true; }
    else { out += v[i]; prevWs = false; }
  }
  map[v.length] = out.length;
  if (out.charAt(out.length - 1) === " ") out = out.slice(0, -1);
  var rs = [];
  ranges.forEach(function (r) {
    var s = Math.min(map[r.s], out.length), e = Math.min(map[r.e], out.length);
    if (e > s) rs.push({ s: s, e: e, c: r.c });
  });
  return { text: out, hl: rs };
}
function update() {
  var v = $("txt").value, n = wc(v), ok = n >= MIN;
  shiftHl(lastVal, v); lastVal = v; paintMirror();
  var c = $("count"); c.textContent = n + " / " + MIN + " words"; c.className = "count" + (ok ? "" : " near");
  var m = $("meter"); m.style.width = Math.min(100, n / MIN * 100) + "%"; m.style.background = ok ? "var(--ok)" : "var(--warn)";
  $("hint").textContent = ok ? "" : (n ? "Need " + (MIN - n) + " more word" + (MIN - n > 1 ? "s" : "") + " to post." : "Tap a suggestion below to start.");
  $("post").disabled = !ok;
}
$("txt").addEventListener("input", update);
$("txt").addEventListener("keydown", function (e) {
  if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !$("post").disabled) { $("post").click(); return; }
  if (e.key === "Tab" && !e.shiftKey) {
    var ta = e.target, v = ta.value, re = /\[[^\]]*\]/g, m;
    while ((m = re.exec(v))) { if (m.index > ta.selectionStart) { e.preventDefault(); ta.setSelectionRange(m.index, m.index + m[0].length); return; } }
  }
});
$("clear").onclick = function () { hl = []; $("txt").value = ""; update(); $("txt").focus(); };
$("post").onclick = function () {
  var nz = normalize($("txt").value, hl), text = nz.text;
  if (wc(text) < MIN) return;
  var n = { id: uid(), cat: cat || "", sub: sub || "", ref: cat === "CLOTHING" ? ref : 0, text: text, by: meName || "Anonymous", ts: Date.now() };
  if (nz.hl.length) n.hl = nz.hl;
  $("txt").value = ""; hl = []; update(); toast("Posted");
  Promise.resolve().then(function () { return store.addNote(n); }).catch(function () { toast("Could not post — check the room / rules"); });
};

/* ---------- suggestions (small, search-bar style) ---------- */
function sugItems() {
  if (!cat) return [];
  var out = [];
  CATS[cat].subs.forEach(function (s) {
    if (sub && s !== sub) return;
    custom.filter(function (t) { return t.cat === cat && t.sub === s; }).forEach(function (t) { out.push(t); });
    (B[cat + "|" + s] || []).forEach(function (t) { out.push(t); });
  });
  return out;
}
function renderSug() {
  var host = $("tpls");
  $("saveTpl").style.display = cat && sub ? "" : "none";
  if (!cat) { host.textContent = ""; $("pgS").textContent = ""; host.appendChild(mk("p", "empty", "Pick a category to see suggestions.")); return; }
  paged(host, sugItems(), 28, 4, pgS, function (p) { pgS = p; renderSug(); }, $("pgS"), function (t) {
    var d = mk("div", "tpl"); d.title = t.text;
    d.append(mk("span", "sb", SHORT[t.sub] || t.sub), mk("span", "tx", t.text));
    d.onclick = function () {
      sub = t.sub; buildSubs(); buildWords();
      var ta = $("txt"); hl = []; ta.value = t.text; update(); ta.focus();
      var i = t.text.indexOf("["); if (i >= 0) { var j = t.text.indexOf("]", i); ta.setSelectionRange(i, j > 0 ? j + 1 : i); }
    };
    return d;
  });
}
$("saveTpl").onclick = function () {
  var text = $("txt").value.trim().replace(/\s+/g, " ");
  if (!text) { toast("Write a note first"); return; }
  Promise.resolve().then(function () { return store.addTpl({ id: uid(), cat: cat, sub: sub, text: text, by: meName || "Anonymous", ts: Date.now() }); })
    .then(function () { toast("Suggestion saved"); }).catch(function () { toast("Could not save"); });
};


/* ---------- manual highlights ---------- */
function contrast(hex) {
  var n = parseInt(hex.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  return (0.299 * r + 0.587 * g + 0.114 * b) > 150 ? "#1a1a1a" : "#ffffff";
}
function validRanges(text, ranges) {
  return (Array.isArray(ranges) ? ranges : []).filter(function (r) {
    return r && Number.isInteger(r.s) && Number.isInteger(r.e) && r.s >= 0 && r.e > r.s && r.e <= text.length && COLOR.test(r.c || "");
  }).sort(function (a, b) { return a.s - b.s; });
}
function paintInto(el, text, ranges) {
  el.textContent = "";
  var pos = 0;
  validRanges(text, ranges).forEach(function (r) {
    if (r.s < pos) return;
    if (r.s > pos) el.appendChild(document.createTextNode(text.slice(pos, r.s)));
    var m = mk("mark", "hl", text.slice(r.s, r.e)); m.style.background = r.c; m.style.color = contrast(r.c);
    el.appendChild(m); pos = r.e;
  });
  if (pos < text.length) el.appendChild(document.createTextNode(text.slice(pos)));
}
function highlight(el, text, ranges) { paintInto(el, text, ranges); }

/* ---------- notes ---------- */
var catOrder = function (c) { var i = Object.keys(CATS).indexOf(c); return i < 0 ? 99 : i; };
var subOrder = function (c, s) { var i = CATS[c] ? CATS[c].subs.indexOf(s) : -1; return i < 0 ? 99 : i; };
var hue = function (n) { var h = 0; for (var i = 0; i < n.length; i++) h = (h * 31 + n.charCodeAt(i)) % 360; return "hsl(" + h + " 32% 52%)"; };
var authorF = "ALL", terms = [], sortMode = ls("np_sort") || "group";
if (["group", "new", "old", "most", "least"].indexOf(sortMode) < 0) sortMode = "group";
var minCopies = parseInt(ls("np_mincopies"), 10) || 0;
var copiesOf = function (n) { return n.copies > 0 ? Math.floor(n.copies) : 0; };
function buildSort() { $("sortSel").value = sortMode; }
$("sortSel").onchange = function () { sortMode = this.value; ls("np_sort", sortMode); render(); $("list").scrollTop = 0; };
$("minF").value = String(minCopies);
$("minF").onchange = function () { minCopies = parseInt(this.value, 10) || 0; ls("np_mincopies", String(minCopies)); pgN = 0; render(); $("list").scrollTop = 0; };
$("byF").onchange = function () { authorF = this.value; render(); $("list").scrollTop = 0; };
function shown() {
  return notes.filter(function (n) {
    if (terms.length) { var low = n.text.toLowerCase(); if (!terms.every(function (t) { return low.indexOf(t) >= 0; })) return false; }
    if (authorF !== "ALL" && (n.by || "?") !== authorF) return false;
    if (minCopies && copiesOf(n) < minCopies) return false;
    return (filter === "ALL" || n.cat === filter) && (subF === "ALL" || n.sub === subF) && (refF === "ALL" || n.ref === refF);
  }).sort(function (a, b) {
    if (sortMode === "new") return b.ts - a.ts;
    if (sortMode === "old") return a.ts - b.ts;
    if (sortMode === "most") return copiesOf(b) - copiesOf(a) || b.ts - a.ts;
    if (sortMode === "least") return copiesOf(a) - copiesOf(b) || b.ts - a.ts;
    return catOrder(a.cat) - catOrder(b.cat) || subOrder(a.cat, a.sub) - subOrder(b.cat, b.sub) || b.ts - a.ts;
  });
}
function buildFilters() {
  var box = $("filters"); box.textContent = "";
  ["ALL"].concat(Object.keys(CATS)).forEach(function (f) {
    var cnt = f === "ALL" ? notes.length : notes.filter(function (n) { return n.cat === f; }).length;
    var b = mk("button", "chip" + (f === "ALL" ? "" : " c-" + CATS[f].key), f === "ALL" ? "All" : f); b.type = "button";
    b.appendChild(mk("span", "n", cnt)); b.setAttribute("aria-pressed", filter === f);
    b.onclick = function () { filter = f; subF = "ALL"; refF = "ALL"; pgN = 0; render(); $("list").scrollTop = 0; };
    box.appendChild(b);
  });
  var sf = $("subf"); sf.textContent = "";
  if (filter !== "ALL") {
    var mkc = function (label, val, cnt) {
      var b = mk("button", "chip", label); b.type = "button"; b.appendChild(mk("span", "n", cnt)); b.setAttribute("aria-pressed", subF === val);
      b.onclick = function () { subF = val; pgN = 0; render(); $("list").scrollTop = 0; }; sf.appendChild(b);
    };
    mkc("All " + filter.toLowerCase(), "ALL", notes.filter(function (n) { return n.cat === filter; }).length);
    CATS[filter].subs.forEach(function (sb) { mkc(SHORT[sb] || sb, sb, notes.filter(function (n) { return n.cat === filter && n.sub === sb; }).length); });
  }
  var rf = $("reff"); rf.textContent = "";
  if (filter === "CLOTHING") {
    var all = mk("button", "chip", "All refs"); all.type = "button"; all.setAttribute("aria-pressed", refF === "ALL");
    all.onclick = function () { refF = "ALL"; pgN = 0; render(); $("list").scrollTop = 0; }; rf.appendChild(all);
    REFS.forEach(function (r) {
      var b = mk("button", "rf"); b.type = "button"; b.title = r.name; b.setAttribute("aria-pressed", refF === r.id);
      var im = mk("img"); im.src = r.img; im.alt = r.name;
      var cnt = notes.filter(function (n) { return n.cat === "CLOTHING" && n.ref === r.id; }).length;
      b.append(im, mk("span", null, "Ref " + r.id + " · " + cnt));
      b.onclick = function () { refF = r.id; pgN = 0; render(); $("list").scrollTop = 0; }; rf.appendChild(b);
    });
  }
}
function markSearch(el) {
  if (!terms.length) return;
  var re = new RegExp(terms.map(function (t) { return t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }).join("|"), "gi");
  var w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), nodes = [], x;
  while ((x = w.nextNode())) nodes.push(x);
  nodes.forEach(function (tn) {
    var v = tn.nodeValue, m, last = 0, frag = document.createDocumentFragment(), hit = false;
    re.lastIndex = 0;
    while ((m = re.exec(v))) {
      if (!m[0]) { re.lastIndex++; continue; }
      hit = true;
      if (m.index > last) frag.appendChild(document.createTextNode(v.slice(last, m.index)));
      frag.appendChild(mk("span", "sh", m[0])); last = m.index + m[0].length;
    }
    if (!hit) return;
    if (last < v.length) frag.appendChild(document.createTextNode(v.slice(last)));
    tn.parentNode.replaceChild(frag, tn);
  });
}
function setQuery() {
  var v = $("q").value;
  terms = v.toLowerCase().split(/\s+/).filter(Boolean);
  $("qx").hidden = !v;
  pgN = 0; render(); $("list").scrollTop = 0;
}
$("q").addEventListener("input", setQuery);
$("q").addEventListener("keydown", function (e) { if (e.key === "Escape" && $("q").value) { $("q").value = ""; setQuery(); } });
$("qx").onclick = function () { $("q").value = ""; setQuery(); $("q").focus(); };

function buildAuthors() {
  var sel = $("byF"), cnt = {}, names = [];
  notes.forEach(function (n) { var k = n.by || "?"; if (!(k in cnt)) { cnt[k] = 0; names.push(k); } cnt[k]++; });
  if (authorF !== "ALL" && !(authorF in cnt)) authorF = "ALL";
  sel.hidden = !names.length;
  names.sort(function (a, b) { return cnt[b] - cnt[a] || a.localeCompare(b); });
  var sig = notes.length + "|" + names.map(function (k) { return k + ":" + cnt[k]; }).join(",");
  if (sel.dataset.sig !== sig) { /* only rebuild when something changed, so an open dropdown isn't closed */
    sel.dataset.sig = sig; sel.textContent = "";
    var o = mk("option", null, "All authors"); o.value = "ALL"; sel.appendChild(o);
    names.forEach(function (k) { var x = mk("option", null, k + " (" + cnt[k] + ")"); x.value = k; sel.appendChild(x); });
  }
  sel.value = authorF;
}
var PENCIL = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M13.5 6.5l4 4" stroke="currentColor" stroke-width="2"/></svg>';
function tagFor(n) {
  var tag = mk("div", "tag");
  if (n.cat) { tag.appendChild(mk("span", "cc", n.cat)); if (n.sub) tag.appendChild(mk("b", null, n.sub)); } else tag.appendChild(mk("span", "cc", "No category"));
  return tag;
}
function appendTh(el, n) {
  var r = n.ref ? refById(n.ref) : null;
  if (!r) return;
  var th = mk("button", "th"); th.type = "button"; th.title = "Reference " + r.id + ": " + r.name;
  var im = mk("img"); im.src = r.img; im.alt = r.name; th.append(im, mk("span", null, "Ref " + r.id));
  th.onclick = function () { showRef(r); };
  el.appendChild(th);
}

/* ---------- edit dialog: text, highlights, category, subcategory, reference ---------- */
var ed = null;
function edCats() {
  var box = $("edCats"); box.textContent = "";
  Object.keys(CATS).forEach(function (c) {
    var b = mk("button", "chip c-" + CATS[c].key, c); b.type = "button"; b.setAttribute("aria-pressed", ed.cat === c);
    b.onclick = function () { if (ed.cat === c) return; ed.cat = c; ed.sub = ""; if (c !== "CLOTHING") ed.ref = 0; edBuild(); };
    box.appendChild(b);
  });
}
function edSubs() {
  var box = $("edSubs"); box.textContent = "";
  if (!ed.cat || !CATS[ed.cat]) { box.appendChild(mk("span", "empty", "Pick a category first.")); return; }
  CATS[ed.cat].subs.forEach(function (sb) {
    var b = mk("button", "chip", SHORT[sb] || sb); b.type = "button"; b.title = sb; b.setAttribute("aria-pressed", ed.sub === sb);
    b.onclick = function () { ed.sub = ed.sub === sb ? "" : sb; edSubs(); };
    box.appendChild(b);
  });
}
function edRefs() {
  $("edRefWrap").hidden = ed.cat !== "CLOTHING";
  var box = $("edRefs"); box.textContent = "";
  REFS.forEach(function (r) {
    var b = mk("button", "rf"); b.type = "button"; b.title = "Ref " + r.id + " · " + r.name; b.setAttribute("aria-pressed", ed.ref === r.id);
    var im = mk("img"); im.src = r.img; im.alt = r.name; b.append(im, mk("span", null, "Ref " + r.id));
    b.onclick = function () { ed.ref = ed.ref === r.id ? 0 : r.id; edRefs(); };
    box.appendChild(b);
  });
}
function edBuild() { edCats(); edSubs(); edRefs(); }
function edPaint() { var ta = $("edTxt"), m = $("edMirror"); paintInto(m, ta.value, ed.ranges); m.scrollTop = ta.scrollTop; }
function edUpdate() {
  var v = $("edTxt").value, n = wc(v), ok = n >= MIN;
  ed.ranges = shiftRanges(ed.ranges, ed.last, v); ed.last = v; edPaint();
  var c = $("edCount"); c.textContent = n + " / " + MIN + " words"; c.className = "count" + (ok ? "" : " near");
  var m = $("edMeter"); m.style.width = Math.min(100, n / MIN * 100) + "%"; m.style.background = ok ? "var(--ok)" : "var(--warn)";
  $("edSave").disabled = !ok;
}
function openEdit(n) {
  ed = { id: n.id, cat: n.cat || "", sub: n.sub || "", ref: n.ref || 0, last: n.text,
         ranges: (Array.isArray(n.hl) ? n.hl : []).map(function (r) { return { s: r.s, e: r.e, c: r.c }; }) };
  $("edTxt").value = n.text; $("edHlColor").value = hlColor;
  edBuild(); edUpdate(); $("edSave").disabled = false; edUpdate();
  $("edOv").classList.add("on");
  var ta = $("edTxt"); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
}
function closeEdit() { ed = null; $("edOv").classList.remove("on"); }
$("edTxt").addEventListener("input", edUpdate);
$("edTxt").addEventListener("scroll", function () { $("edMirror").scrollTop = $("edTxt").scrollTop; });
$("edTxt").addEventListener("keydown", function (e) { if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !$("edSave").disabled) $("edSave").click(); });
document.addEventListener("keydown", function (e) { if (e.key === "Escape" && ed) closeEdit(); });
$("edHlColor").addEventListener("input", function (e) { hlColor = e.target.value; ls("np_hl", hlColor); $("hlColor").value = hlColor; });
$("hlColor").addEventListener("input", function (e) { $("edHlColor").value = e.target.value; });
["edHlApply", "edHlRemove"].forEach(function (id) { $(id).addEventListener("mousedown", function (e) { e.preventDefault(); }); });
$("edHlApply").onclick = function () {
  var ta = $("edTxt"), r = selRangeOf(ta); if (!r) { toast("Select some text first"); return; }
  ed.ranges = cutRanges(ed.ranges, r[0], r[1]); ed.ranges.push({ s: r[0], e: r[1], c: hlColor }); edPaint();
  ta.focus(); ta.setSelectionRange(r[1], r[1]);
};
$("edHlRemove").onclick = function () {
  var ta = $("edTxt"), r = selRangeOf(ta); if (!r) { toast("Select highlighted text first"); return; }
  ed.ranges = cutRanges(ed.ranges, r[0], r[1]); edPaint();
  ta.focus(); ta.setSelectionRange(r[1], r[1]);
};
$("edCancel").onclick = closeEdit;
$("edSave").onclick = function () {
  if (!ed) return;
  var n = null; for (var i = 0; i < notes.length; i++) if (notes[i].id === ed.id) n = notes[i];
  if (!n) { closeEdit(); return; }
  var nz = normalize($("edTxt").value, ed.ranges);
  if (wc(nz.text) < MIN) return;
  var cat = ed.cat, sub = ed.sub, ref = cat === "CLOTHING" ? ed.ref : 0;
  var same = nz.text === n.text && cat === (n.cat || "") && sub === (n.sub || "") && ref === (n.ref || 0) &&
             JSON.stringify(validRanges(nz.text, nz.hl)) === JSON.stringify(validRanges(n.text, n.hl));
  if (same) { closeEdit(); return; }
  var u = Object.assign({}, n, { cat: cat, sub: sub, ref: ref, text: nz.text, edited: Date.now() });
  if (nz.hl.length) u.hl = nz.hl; else delete u.hl;
  var btn = $("edSave"); btn.disabled = true;
  Promise.resolve().then(function () { return store.updateNote(u); })
    .then(function () { closeEdit(); toast("Note updated"); })
    .catch(function () { btn.disabled = false; toast("Could not save — check the room / rules"); });
};

function render() {
  buildSort(); buildAuthors(); buildFilters();
  var s = shown();
  $("total").textContent = "(" + s.length + ")";
  $("copyAll").style.display = s.length ? "" : "none";
  $("copyAll").textContent = "Copy all " + s.length + " shown";
  var host = $("list");
  if (!s.length) { host.textContent = ""; $("pgN").textContent = ""; host.appendChild(mk("p", "empty", terms.length ? "No notes contain “" + $("q").value.trim() + "”." : "No notes here yet.")); return; }
  $("pgN").textContent = ""; var st = host.scrollTop; host.textContent = "";
  var rankN = 1;
  s.forEach(function (n) { host.appendChild((function (n) {
    var el = mk("article", "note " + (CATS[n.cat] ? CATS[n.cat].key : ""));
    var nb = mk("div", "nb");
    var tag = tagFor(n);
    nb.appendChild(tag);
    var t = mk("p", "t"); highlight(t, n.text, n.hl); markSearch(t);
    nb.appendChild(t);
    var meta = mk("div", "meta"), who = mk("span", "who"), dot = mk("span", "dot"); dot.style.background = hue(n.by || "?");
    who.append(dot, document.createTextNode((n.by || "?") + " · " + new Date(n.ts).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) + " · " + wc(n.text) + " words" + (n.edited ? " · edited" : "")));
    var acts = mk("div", "acts");
    var del = mk("button", "sm del", "✕"); del.type = "button"; del.title = "Delete";
    del.onclick = function () {
      if (!del.classList.contains("armed")) { del.classList.add("armed"); del.textContent = "Sure?"; setTimeout(function () { del.classList.remove("armed"); del.textContent = "✕"; }, 2200); return; }
      Promise.resolve().then(function () { return store.delNote(n.id); }).catch(function () { toast("Could not delete"); });
    };
    del.onclick = (function (f) { return function (e) { e.stopPropagation(); f(e); }; })(del.onclick);
    var eb = mk("button", "sm edit"); eb.type = "button"; eb.title = "Edit"; eb.setAttribute("aria-label", "Edit note"); eb.innerHTML = PENCIL;
    eb.onclick = function (e) { e.stopPropagation(); openEdit(n); };
    var cc = copiesOf(n), cp = mk("span", "cp" + (cc ? " hot" : ""));
    cp.title = cc ? "Copied " + cc + " time" + (cc > 1 ? "s" : "") : "Not copied yet";
    cp.innerHTML = '<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M5 15V6a2 2 0 0 1 2-2h9" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>';
    cp.appendChild(document.createTextNode(String(cc)));
    if (sortMode === "most" || sortMode === "least") { var rk = mk("span", "rk", "#" + (rankN++)); cp.insertBefore(rk, cp.firstChild); }
    acts.append(cp, eb, del); meta.append(who, acts); nb.appendChild(meta);
    el.appendChild(nb);
    el.tabIndex = 0; el.setAttribute("role", "button"); el.setAttribute("aria-label", "Copy note: " + n.text);
    var fx = mk("div", "fx"), ok = mk("div", "ok");
    ok.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    ok.appendChild(mk("span", null, "Copied"));
    fx.appendChild(ok); el.appendChild(fx);
    var copyNote = async function (x, y) {
      var good = await copyText(n.text);
      toast(good ? "Copied" : "Copy failed");
      if (!good) return;
      bump(n);
      clearTimeout(el._ct); el.classList.remove("copied"); void el.offsetWidth; el.classList.add("copied");
      var rp = mk("i", "rip"); rp.style.left = x + "px"; rp.style.top = y + "px"; fx.appendChild(rp);
      setTimeout(function () { rp.remove(); }, 700);
      el._ct = setTimeout(function () { el.classList.remove("copied"); }, 1300);
    };
    el.onclick = function (e) {
      if (e.target.closest(".del, .edit, .th")) return;
      var sel = window.getSelection && window.getSelection().toString();
      if (sel) return; /* user is selecting text, not tapping to copy */
      var r = el.getBoundingClientRect();
      copyNote(e.clientX ? e.clientX - r.left : r.width / 2, e.clientY ? e.clientY - r.top : r.height / 2);
    };
    el.onkeydown = function (e) {
      if (e.target !== el || (e.key !== "Enter" && e.key !== " ")) return;
      e.preventDefault(); copyNote(el.offsetWidth / 2, el.offsetHeight / 2);
    };
    appendTh(el, n);
    return el;
  })(n)); });
  host.scrollTop = st;
}
function bump(n) {
  /* +1 on the shared note; Firestore shows it locally at once, then syncs to everyone */
  Promise.resolve().then(function () { return store.bumpCopy(n.id, n); }).catch(function () {});
}
$("copyAll").onclick = async function () { var list = shown(), ok = await copyText(list.map(function (n) { return n.text; }).join("\n")); toast(ok ? "Copied " + list.length + " notes" : "Copy failed"); if (ok) list.forEach(bump); };
$("lb").onclick = function () { $("lb").classList.remove("on"); };

/* ---------- SOP dialog + mobile tabs ---------- */
(function () { var box = $("sopBox"); Object.keys(SOP).forEach(function (k) { box.appendChild(mk("h3", null, k)); var u = mk("ul"); SOP[k].forEach(function (t) { u.appendChild(mk("li", null, t)); }); box.appendChild(u); }); })();
$("sopBtn").onclick = function () { $("ov").classList.add("on"); };
$("ovx").onclick = function () { $("ov").classList.remove("on"); };
$("ov").onclick = function (e) { if (e.target === $("ov")) $("ov").classList.remove("on"); };
function tab(t) { $("app").dataset.tab = t; $("tabW").setAttribute("aria-selected", t === "write"); $("tabN").setAttribute("aria-selected", t === "notes"); requestAnimationFrame(function () { render(); renderSug(); }); }
$("tabW").onclick = function () { tab("write"); }; $("tabN").onclick = function () { tab("notes"); };
if (window.ResizeObserver) { var ro = new ResizeObserver(function () { render(); renderSug(); }); ro.observe($("list")); ro.observe($("tpls")); }
else addEventListener("resize", function () { render(); renderSug(); });

/* ---------- room + storage ---------- */
function onData(d) { notes = d.notes; custom = d.tpls; if (ed && !notes.some(function (n) { return n.id === ed.id; })) { closeEdit(); toast("That note was deleted"); } render(); renderSug(); }
function onStatus(s) {
  var b = $("status");
  var map = {
    local: ["this device only", ""],
    live: ["● " + (room || "live"), "live"],
    denied: ["⚠ rules block access", "bad"],
    error: ["⚠ can’t reach Firebase", "bad"],
    connecting: ["connecting…", ""]
  };
  var m = map[s] || map.local; b.textContent = m[0]; b.className = "status" + (m[1] ? " " + m[1] : "");
  if (s === "denied") toast("Firestore rules are blocking this. See README step 3.");
}
async function connect() {
  if (store) store.close();
  if (!room) { store = window.makeLocalStore(onData, onStatus); return; }
  onStatus("connecting");
  try { store = await window.makeFirestoreStore(room, onData, onStatus); }
  catch (e) { store = window.makeLocalStore(onData, function () {}); onStatus("error"); }
}
function openRoom() { $("roomIn").value = room; $("roomErr").textContent = ""; $("roomOv").classList.add("on"); setTimeout(function () { $("roomIn").focus(); }, 30); }
$("status").onclick = openRoom;
$("roomX").onclick = function () { $("roomOv").classList.remove("on"); };
$("roomLocal").onclick = function () { room = ""; ls("np_room", null); ls("np_local", "1"); $("roomOv").classList.remove("on"); connect(); };
function joinRoom() {
  var v = $("roomIn").value.trim().toLowerCase().replace(/\s+/g, "-");
  if (!/^[a-z0-9_-]{8,40}$/.test(v)) { $("roomErr").textContent = "Use 8–40 letters, numbers, - or _ (no spaces)."; return; }
  room = v; ls("np_room", v); ls("np_local", null); $("roomOv").classList.remove("on"); connect();
}
$("roomGo").onclick = joinRoom;
$("roomIn").addEventListener("keydown", function (e) { if (e.key === "Enter") joinRoom(); });

buildCats(); buildSubs(); buildRefs(); buildWords(); update(); render(); renderSug();
connect();
if (!room && !ls("np_local")) openRoom();
})();
