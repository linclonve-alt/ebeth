const db = supabase.createClient("https://xhkgmiulwqelefrcqmcl.supabase.co", "sb_publishable_fgBaaQH4_Hh9kQ_0Aau8yg_7gMMlR8t");
const $ = id => document.getElementById(id);
const url = new URL(location.href);
// Use the invite link's room, else the last room opened on this device, else a new one.
let room = url.searchParams.get("room");
try { room = room || localStorage.getItem("chatRoom"); } catch (e) {}
room = room || crypto.randomUUID();
try { localStorage.setItem("chatRoom", room); } catch (e) {}
url.searchParams.set("room", room); history.replaceState(null, "", url);
let topicNames = {};
let me, myName, topic = url.searchParams.get("topic") || room, members = [], msgs = [], cursors = [], seq = 0, timer, channel;
// Built-in section (not a chat topic): "SOP files" holds admin-made drop-down subsections.
const SOP_TOPIC = "sop";
const REVIEW = { [SOP_TOPIC]: { kind: "sop", title: "SOP files", icon: "📘", blurb: "Standard operating procedures. Open a subsection to review it, then leave a comment." } };
const isReview = t => t in REVIEW;
let hasReview = false, hasArchive = false, showArchived = false, hasAvatar = false, people = [];
let sections = [], reviewViews = [], reviewComments = [], commentReacts = [];
// Who is online. Presence events flap whenever a phone sleeps or the socket is rebuilt, so a person only
// drops off the list after they have been gone for a while, and avatars are re-used instead of redrawn.
const PRESENCE_GRACE = 12000;
const seenOnline = new Map(), onlineNodes = new Map(); // uid -> { name, uid, at } / uid -> { sig, node }
let lostAt = 0;
function syncPresence() {
  const now = Date.now();
  for (const metas of Object.values(channel ? channel.presenceState() : {}))
    for (const p of metas) if (p && p.uid) seenOnline.set(p.uid, { name: p.name || "Someone", uid: p.uid, at: now });
  if (me) seenOnline.set(me, { name: myName, uid: me, at: now });
  for (const [uid, p] of seenOnline) if (now - p.at > PRESENCE_GRACE) seenOnline.delete(uid);
  people = [...seenOnline.values()].sort((a, b) => (b.uid === me) - (a.uid === me) || a.name.localeCompare(b.name));
  $("count").textContent = people.length;
  updateSub();
  renderOnline();
}
setInterval(syncPresence, 4000);
function updateSub() {
  if (typeof joinError !== "undefined" && joinError) return;
  const s = $("sub"), up = connected || Date.now() - lostAt < 4000;
  s.classList.toggle("live", !!me && up);
  s.textContent = !me ? "Signing in…" : up ? people.length + " online" : "Reconnecting…";
}
function renderOnline() {
  const keep = new Set(), box = $("online");
  const nodes = people.map(p => {
    keep.add(p.uid);
    const mem = members.find(x => x.uid === p.uid), nm = mem?.name || p.name, you = p.uid === me;
    const sig = nm + "|" + (mem && signed[mem.avatar] ? mem.avatar : "") + "|" + you;
    let c = onlineNodes.get(p.uid);
    if (!c || c.sig !== sig) onlineNodes.set(p.uid, c = { sig, node: el("div", { className: "person" + (you ? " you" : ""), title: nm }, avatar(nm, p.uid), el("small", { textContent: you ? "You" : nm })) });
    return c.node;
  });
  for (const k of [...onlineNodes.keys()]) if (!keep.has(k)) onlineNodes.delete(k);
  nodes.forEach((n, i) => { if (box.children[i] !== n) box.insertBefore(n, box.children[i] || null); });
  while (box.children.length > nodes.length) box.lastChild.remove();
}
const SVGNS = "http://www.w3.org/2000/svg";
function icon(id, cls = "ic") {
  const s = document.createElementNS(SVGNS, "svg"), u = document.createElementNS(SVGNS, "use");
  s.setAttribute("class", cls); s.setAttribute("aria-hidden", "true"); u.setAttribute("href", "#" + id); s.append(u);
  return s;
}
let adminError = "";
let admins = [], connected = false, reconnectTimer, retry = 0;
const signed = {};
// Photo links are kept on this device. A new link looks like a new picture to the browser, which downloads it again.
const LINK_SECONDS = 7 * 86400, linkExpiry = {};
const linkCache = (() => { try { return JSON.parse(localStorage.getItem("chatLinks")) || {}; } catch (e) { return {}; } })();
for (const [path, [link, until]] of Object.entries(linkCache)) {
  if (until - Date.now() > 86400e3) { signed[path] = link; linkExpiry[path] = until; }
  else delete linkCache[path];
}
const needsLink = p => !signed[p] || (linkExpiry[p] && linkExpiry[p] - Date.now() < 86400e3);
function keepLink(path, link) {
  signed[path] = link;
  linkExpiry[path] = Date.now() + LINK_SECONDS * 1000;
  linkCache[path] = [link, linkExpiry[path]];
}
function saveLinks() { try { localStorage.setItem("chatLinks", JSON.stringify(linkCache)); } catch (e) {} }

// Messages already downloaded. A reload asks only for ids and change times, then fetches the rows that differ.
const rowCache = new Map(), loadedPhotos = new Set();
let hasStamp = false;
async function cachedRows(build) {
  if (!hasStamp) return ok(build("*")); // reduce-downloads.sql not run yet
  const heads = await ok(build("id,updated_at"));
  const stale = heads.filter(h => rowCache.get(h.id)?.updated_at !== h.updated_at).map(h => h.id);
  for (let i = 0; i < stale.length; i += 100)
    for (const row of await ok(db.from("messages").select("*").in("id", stale.slice(i, i + 100)))) rowCache.set(row.id, row);
  return heads.map(h => rowCache.get(h.id)).filter(Boolean).map(row => ({ ...row }));
}
const isAdmin = () => admins.includes(me);

function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.filter(Boolean));
  return e;
}
// Phone keyboards: iPhones slide the page up and hide the message box. Keep the whole chat inside the part of the
// screen the keyboard leaves free, and hide the top menu while typing so there is room for the messages.
if (window.visualViewport) {
  const vv = visualViewport;
  let wasKb = false;
  const fit = () => {
    const kb = window.innerHeight - vv.height > 100;
    document.body.classList.toggle("kb", kb);
    document.body.style.height = kb ? vv.height + "px" : "";
    if (kb && (window.scrollY || vv.offsetTop)) scrollTo(0, 0);
    if (kb && !wasKb) { const l = document.getElementById("list"); if (l) l.scrollTop = l.scrollHeight; }
    wasKb = kb;
  };
  vv.addEventListener("resize", fit);
  vv.addEventListener("scroll", fit);
}
let toastTimer;
function toast(t) { clearTimeout(toastTimer); $("toast").textContent = t; $("toast").hidden = false; toastTimer = setTimeout(() => $("toast").hidden = true, 4500); }
async function ok(query) { const r = await query; if (r.error) { toast(r.error.message); throw r.error; } return r.data; }


async function start() {
  step = "checking for a saved sign-in";
  let { data: { session } } = await db.auth.getSession();
  step = "signing in";
  if (!session) session = (await ok(db.auth.signInAnonymously())).session;
  step = "joining the room";
  me = session.user.id;
  joinError = "";
  await ok(db.from("members").upsert({ room, uid: me, name: myName }, { onConflict: "room,uid" }));
  await ok(db.from("topics").upsert({ id: room, room, name: "General" }, { onConflict: "id", ignoreDuplicates: true }));
  await db.realtime.setAuth(session.access_token);
  // Anonymous sessions refresh their token about once an hour. Hand every new token to realtime,
  // otherwise the socket keeps running but silently stops delivering events (stale "Seen").
  db.auth.onAuthStateChange((_event, s) => { if (s) db.realtime.setAuth(s.access_token); });
  hasReview = !(await db.from("review_sections").select("id").limit(1)).error;
  hasArchive = !(await db.from("topics").select("archived").limit(1)).error;
  hasAvatar = !(await db.from("members").select("avatar").limit(1)).error;
  hasXmas = !(await db.from("room_settings").select("christmas").limit(1)).error;
  hasStamp = !(await db.from("messages").select("updated_at").limit(1)).error;
  connect();
  syncPresence();
  refresh();
  setupNotifications();
}
// (Re)build the realtime channel. Phones drop the socket when the screen sleeps, so this can run many times.
function connect() {
  clearTimeout(reconnectTimer);
  if (channel) { db.removeChannel(channel); channel = null; }
  connected = false;
  const f = { schema: "public", filter: "room=eq." + room };
  const ch = channel = db.channel("room:" + room, { config: { presence: { key: me } } });
  for (const event of ["INSERT", "UPDATE"]) {
    ch.on("postgres_changes", { ...f, table: "messages", event }, e => { if (event === "INSERT") showIncoming(e.new); later(); });
    ch.on("postgres_changes", { ...f, table: "topics", event }, later);
    if (hasReview) for (const table of ["review_sections", "review_views", "review_comments", "review_comment_reactions"]) ch.on("postgres_changes", { ...f, table, event }, () => { if (isReview(topic)) later(); });
    // "Seen" and "Delivered" updates are frequent and tiny: apply them in place, no reload.
    for (const table of ["members", "cursors"]) ch.on("postgres_changes", { ...f, table, event }, e => applyRow(table, e.new));
  }
  ch.on("postgres_changes", { schema: "public", table: "messages", event: "DELETE" }, e => { dropMessage(e.old?.id); later(); })
    .on("broadcast", { event: "changed" }, later)
    .on("broadcast", { event: "row" }, ({ payload: p }) => {
      // Only read markers are accepted from other browsers; everything else comes from the database.
      if (p?.table === "cursors") applyRow("cursors", { topic: p.row.topic, uid: p.row.uid, seen_at: p.row.seen_at });
      else if (p?.table === "members") applyRow("members", { uid: p.row.uid, delivered_at: p.row.delivered_at });
    })
    .on("presence", { event: "sync" }, () => { if (ch === channel) syncPresence(); })
    .subscribe(status => {
      if (ch !== channel) return;
      if (status === "SUBSCRIBED") { connected = true; retry = 0; ch.track({ name: myName, uid: me }); syncPresence(); later(); return; }
      // CHANNEL_ERROR, TIMED_OUT or CLOSED: rebuild the channel and catch up on what we missed.
      if (connected) lostAt = Date.now();
      connected = false;
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(connect, Math.min(1000 * 2 ** retry++, 15000));
    });
}
// Tell everyone else in the room to reload, without waiting on database events.
function ping() { if (connected) channel?.send({ type: "broadcast", event: "changed", payload: {} }); later(); }
// Backup refresh: fast while the socket is down, slow when realtime is working.
(function poll() { if (me && !document.hidden) later(); setTimeout(poll, connected ? 180000 : 15000); })(); // only a safety net: live events do the work
// Group bursts of events into one reload. The timer is not pushed back by new events, so a busy room still updates.
function later() { if (!timer) timer = setTimeout(() => { timer = 0; refresh().catch(() => {}); }, 150); }

// Changes are drawn at most once per screen frame.
let frame = 0, msgsTopic;
function renderSoon() { if (!frame) frame = requestAnimationFrame(() => { frame = 0; if (msgsTopic === topic) render(); }); }
function applyRow(table, row) {
  if (!row?.uid) return;
  if (table === "cursors") {
    const i = cursors.findIndex(c => c.uid === row.uid && c.topic === row.topic);
    if (i < 0) cursors.push(row); else cursors[i] = { ...cursors[i], ...row };
  } else {
    const x = members.find(m => m.uid === row.uid);
    if (!x) return later(); // someone new
    const changed = ("name" in row && row.name !== x.name) || ("avatar" in row && row.avatar !== x.avatar);
    Object.assign(x, row);
    if (changed) later(); // needs a new photo link or admin list
  }
  renderSoon();
}
// Show a new text message right away; the reload that follows fills in the rest.
function showIncoming(row) {
  if (!row?.id || row.image || row.uid === me || row.topic !== topic || msgsTopic !== topic || msgs.some(m => m.id === row.id)) return;
  const bell = row.system || window.BELL_LINE.test(row.body);
  pending.set(row.id, { ...row, ...(bell && { system: true, uid: "system" }), sent: true });
  renderSoon();
}
function dropMessage(id) {
  if (!id) return;
  pending.delete(id); msgs = msgs.filter(m => m.id !== id); renderSoon();
}
// Coming back to the app (unlock, tab switch, wifi back) must reconnect and re-read right away.
function wake() { if (!me) return; if (!connected) connect(); else channel?.track({ name: myName, uid: me }); later(); }
addEventListener("focus", wake); addEventListener("pageshow", wake); addEventListener("online", wake);

// One reload at a time. Before, each new event threw away the reload already running,
// so on a slow connection the screen could stay behind for a long time.
let loading = null, loadingTopic, queued = null;
function refresh() {
  if (loading && loadingTopic === topic) return queued ||= loading.catch(() => {}).then(() => { queued = null; return refresh(); });
  loadingTopic = topic;
  let stop;
  const run = loading = Promise.race([load(), new Promise((_, rej) => stop = setTimeout(() => rej(new Error("Reload timed out")), 15000))])
    .finally(() => { clearTimeout(stop); if (loading === run) loading = null; });
  return run;
}
let depth = null; // { topic, n }: load further back after jumping to an old search result
async function load() {
  const n = ++seq, t = topic;
  if (depth && depth.topic !== t) depth = null;
  const from = (table, columns = "*") => db.from(table).select(columns).eq("room", room);
  const review = isReview(t) && hasReview;
  const [tp, mb, cs, ms, pins, last, adm, mentionRows, secRows, viewRows, cmRows, crRows, rx, look] = await Promise.all([
    ok(from("topics").order("created_at")), ok(from("members")), ok(from("cursors")),
    isReview(t) ? Promise.resolve([]) : cachedRows(c => from("messages", c).eq("topic", t).order("created_at", { ascending: false }).limit(depth?.n || 200)),
    isReview(t) ? Promise.resolve([]) : cachedRows(c => from("messages", c).eq("topic", t).eq("pinned", true).order("created_at")),
    ok(from("messages").order("created_at", { ascending: false }).limit(1)),
    from("room_admins"),
    cachedRows(c => from("messages", c).neq("uid", me).ilike("body", "%@%").order("created_at", { ascending: false }).limit(50))
      .then(data => ({ data }), () => ({ data: [] })),
    review ? from("review_sections").eq("kind", REVIEW[t].kind).order("position").order("created_at") : Promise.resolve({ data: [] }),
    review ? from("review_views") : Promise.resolve({ data: [] }),
    review ? from("review_comments").order("created_at") : Promise.resolve({ data: [] }),
    review ? from("review_comment_reactions") : Promise.resolve({ data: [] }),
    from("reactions", "message_id,uid,emoji"),
    hasXmas ? db.from("room_settings").select("christmas").eq("room", room) : null]);
  if (review) { sections = secRows.data || []; reviewViews = viewRows.data || []; reviewComments = cmRows.data || []; commentReacts = crRows.data || []; }
  if (review) await linkSectionFiles().catch(() => {});
  // (room_admins and the mention lookup are not wrapped in ok(): the chat still works before the admin SQL is run
  admins = (adm.data || []).map(a => a.uid);
  adminError = adm.error?.message || "";
  mentionList = (mentionRows.data || []).filter(mentionsMe);
  const paths = [...new Set([...ms.map(m => m.image), ...mb.map(x => x.avatar)])].filter(p => p && needsLink(p));
  const pics = paths.filter(p => !isFile(p)), docs = paths.filter(isFile);
  if (pics.length) for (const s of await ok(db.storage.from("chat").createSignedUrls(pics, LINK_SECONDS))) if (s.signedUrl) keepLink(s.path, s.signedUrl);
  // Files get a link that saves them under their real name instead of opening in the tab.
  await Promise.all(docs.map(async p => {
    const r = await db.storage.from("chat").createSignedUrl(p, LINK_SECONDS, { download: fileName(p) });
    if (r.data) keepLink(p, r.data.signedUrl);
  }));
  if (paths.length) saveLinks();
  if (n !== seq || t !== topic) return;
  if (look && !look.error) applyXmas(!!look.data[0]?.christmas);
  // Bell-counter updates ("ara timed in") are posted under an admin's uid; show them as plain status lines instead.
  for (const m of [...ms, ...last]) if (m.system || (!m.image && window.BELL_LINE.test(m.body))) { m.system = true; m.uid = "system"; }
  topicNames = Object.fromEntries(tp.map(x => [x.id, x.name]));
  reactions = rx.data || []; members = mb; cursors = cs; msgs = ms.reverse(); msgsTopic = t;
  for (const m of msgs) pending.delete(m.id); // confirmed by the database
  topicList = tp;
  $("title").textContent = isReview(topic) ? REVIEW[topic].icon + " " + REVIEW[topic].title : "# " + (tp.find(x => x.id === topic)?.name || "General");
  $("pins").replaceChildren(...pins.map(p => el("div", { className: "pin", onclick: () => jumpTo(p.id) }, icon("c-pin"), el("span", { textContent: p.name + ": " + (p.body || attached(p).replace(/^\S+ /, "") || "Photo") }))));
  render();
  renderReview();
  renderOnline(); renderProfile();
  alertMentions(mentionList);
  alertNew(last[0]);
  updateOpened();
  renderTopics();
  markRead(last[0]);
}

// Messenger style: each person's "Seen" marker sits under the newest of my messages they have read,
// and moves down as they read more. Returns Map(message id -> [names]).
function seenMap(shown) {
  const out = new Map(), mine = shown.filter(m => m.uid === me && !pending.has(m.id));
  for (const c of cursors) {
    if (c.uid === me || c.topic !== topic || !c.seen_at) continue;
    const upTo = mine.findLast(m => Date.parse(m.created_at) <= Date.parse(c.seen_at));
    if (!upTo) continue;
    const who = members.find(x => x.uid === c.uid)?.name || "Someone";
    out.set(upTo.id, [...(out.get(upTo.id) || []), who]);
  }
  return out;
}
function receipt(m, seen) {
  if (seen?.length) return "✓✓ Seen by " + (seen.length > 3 ? seen.slice(0, 2).join(", ") + " and " + (seen.length - 2) + " others" : seen.join(", "));
  const after = v => v && Date.parse(v) >= Date.parse(m.created_at);
  const got = members.filter(x => x.uid !== me && after(x.delivered_at)).map(x => x.name);
  return got.length ? "✓✓ Delivered to " + got.join(", ") : "✓ Sent";
}

let openId, reactions = [], held = false;
const pending = new Map(), nodes = new Map();
const FACES = [["👍", "Like"], ["😂", "Laugh"], ["😢", "Sad"], ["😡", "Angry"], ["❤️", "Heart"]];
function avatar(n, uid) {
  const a = el("span", { className: "av", textContent: [...(n || "?")][0].toUpperCase() });
  a.style.background = `hsl(${[...(n || "?")].reduce((h, c) => h + c.codePointAt(0) * 37, 0) % 360} 55% 45%)`;
  const path = members.find(x => uid ? x.uid === uid : x.name === n)?.avatar;
  if (path && signed[path]) { a.textContent = ""; a.style.background = `center / cover no-repeat url("${signed[path]}")`; }
  return a;
}
const panel = el("div", { className: "react-panel", hidden: true });
const viewer = el("div", { className: "viewer", hidden: true }, el("img", { alt: "Photo" }), el("button", { textContent: "✕", ariaLabel: "Close photo" }));
document.body.append(panel, viewer);
viewer.onclick = e => { if (e.target.tagName !== "IMG") viewer.hidden = true; };
document.addEventListener("keydown", e => { if (e.key === "Escape") viewer.hidden = panel.hidden = true; });
document.addEventListener("pointerdown", e => { held = false; if (!panel.contains(e.target)) panel.hidden = true; });
let atBottom = true; // kept up to date so a late photo never yanks you down while reading older messages
$("list").addEventListener("scroll", () => { const l = $("list"); atBottom = l.scrollHeight - l.scrollTop - l.clientHeight < 80; panel.hidden = true; }, { passive: true });

async function react(m, emoji) {
  const old = reactions.find(r => r.message_id === m.id && r.uid === me);
  reactions = reactions.filter(r => r !== old);
  const remove = old?.emoji === emoji;
  if (!remove) reactions.push({ message_id: m.id, uid: me, emoji });
  render();
  try {
    await ok(remove ? db.from("reactions").delete().eq("message_id", m.id).eq("uid", me)
      : db.from("reactions").upsert({ message_id: m.id, room, uid: me, emoji }, { onConflict: "message_id,uid" }));
  } finally { ping(); }
}
let replying = null;
const replyBar = el("div", { className: "reply-bar", hidden: true });
document.querySelector("#chat footer").before(replyBar);
const nameFor = m => members.find(x => x.uid === m.uid)?.name || m.name;
// Photos and files share the messages.image column. File paths carry the original name after "__"; photo paths never do.
const isFile = p => !!p && p.split("/").pop().includes("__");
const fileName = p => { const n = p.split("/").pop(); return n.slice(n.indexOf("__") + 2); };
const attached = m => m.image ? (isFile(m.image) ? "📎 " + fileName(m.image) : "📷 Photo") : "";
const snippet = m => (m.body || attached(m) || "📷 Photo").slice(0, 80);
let editing = null, draft = "";
const canEdit = m => m.uid === me && !m.system && !isReview(topic) && !(pending.has(m.id) && !pending.get(m.id).sent);
function startEdit(m) {
  if (!editing) draft = $("text").value;
  cancelReply();
  editing = m;
  addMenu(false);
  replyBar.replaceChildren(el("div", {}, el("b", { textContent: "Editing message" }), el("small", { textContent: snippet(m) })),
    el("button", { type: "button", ariaLabel: "Cancel edit", onclick: cancelEdit }, icon("c-x")));
  replyBar.hidden = false;
  $("text").value = m.body || "";
  $("text").focus();
  $("text").setSelectionRange($("text").value.length, $("text").value.length);
}
function cancelEdit() {
  if (!editing) return;
  editing = null; replyBar.hidden = true;
  $("text").value = draft; draft = "";
}
async function saveEdit() {
  const m = editing, body = $("text").value.trim();
  if (!body && !m.image) return toast("A message can't be empty. Use Unsend to delete it.");
  mbox.hidden = true;
  if (body === (m.body || "")) return cancelEdit();
  cancelEdit();
  try {
    const changed = await ok(db.from("messages").update({ body: body || null }).eq("id", m.id).eq("uid", me).select("id"));
    if (!changed?.length) throw toast("The database didn't allow this edit.");
    for (const x of [...msgs, ...pending.values()]) if (x.id === m.id) x.body = body || null;
    render(); ping();
  } catch (e) { startEdit(m); $("text").value = body; } // keep what was typed
}
function startReply(m) {
  cancelEdit();
  replying = m;
  replyBar.replaceChildren(el("div", {}, el("b", { textContent: "Replying to " + (m.uid === me ? "yourself" : nameFor(m)) }), el("small", { textContent: snippet(m) })),
    el("button", { type: "button", ariaLabel: "Cancel reply", onclick: cancelReply }, icon("c-x")));
  replyBar.hidden = false;
  $("text").focus();
}
function cancelReply() { replying = null; replyBar.hidden = true; }
function copyText(m) {
  navigator.clipboard.writeText(m.body).then(() => toast("Message copied"), () => toast("Couldn't copy. Allow clipboard access and try again."));
}
async function togglePin(m) {
  await ok(db.from("messages").update({ pinned: !m.pinned }).eq("id", m.id));
  m.pinned = !m.pinned; render(); ping();
}
function jumpTo(id, behavior = "smooth") {
  const row = $(id);
  if (!row) return;
  row.scrollIntoView({ block: "center", behavior });
  row.classList.add("flash");
  setTimeout(() => row.classList.remove("flash"), 1200);
}
function showPanel(m, bubble) {
  const item = (text, label, fn) => el("button", { type: "button", textContent: text, title: label, ariaLabel: label, onclick: () => { panel.hidden = true; fn(); } });
  const row = (ic, text, fn, cls = "") => el("button", { type: "button", className: cls, onclick: () => { panel.hidden = true; fn(); } }, icon(ic), text);
  panel.replaceChildren(
    el("div", {}, ...FACES.map(([e, label]) => item(e, label, () => react(m, e)))),
    el("div", { className: "more" },
      row("c-reply", "Reply", () => startReply(m)),
      m.body && row("c-copy", "Copy", () => copyText(m)),
      canEdit(m) && row("i-pen", "Edit", () => startEdit(m)),
      isAdmin() && !pending.has(m.id) && row("c-pin", m.pinned ? "Unpin" : "Pin", () => togglePin(m)),
      m.uid === me && row("c-trash", "Unsend for everyone", () => unsend(m), "danger")));
  panel.hidden = false;
  const r = bubble.getBoundingClientRect();
  panel.style.top = Math.max(8, r.top - panel.offsetHeight - 6) + "px";
  panel.style.left = Math.max(8, Math.min(r.left, innerWidth - panel.offsetWidth - 8)) + "px";
  navigator.vibrate?.(15);
}
// Tap the reaction count to see who reacted. (A hover tooltip never worked on phones, tablets or Macs.)
function showReactors(m, anchor) {
  const list = reactions.filter(r => r.message_id === m.id);
  const rows = FACES.map(([e, label]) => [e, label, list.filter(r => r.emoji === e)]).filter(x => x[2].length);
  panel.replaceChildren(el("div", { className: "reactors" },
    el("b", { textContent: "Reactions · " + list.length }),
    ...rows.flatMap(([e, label, rs]) => rs.map(r => el("div", { className: "reactor" }, avatar(members.find(x => x.uid === r.uid)?.name || "?", r.uid),
      el("span", { textContent: (r.uid === me ? "You" : members.find(x => x.uid === r.uid)?.name || "Someone") }), el("span", { className: "em", textContent: e, title: label }))))));
  panel.hidden = false;
  const r = anchor.getBoundingClientRect();
  panel.style.top = Math.max(8, Math.min(r.bottom + 6, innerHeight - panel.offsetHeight - 8)) + "px";
  panel.style.left = Math.max(8, Math.min(r.left, innerWidth - panel.offsetWidth - 8)) + "px";
}
// Press and hold on phones. Desktop uses the hover icons.
function holdable(target, m) {
  let t, x, y;
  const show = () => { held = true; showPanel(m, target); };
  const stop = () => clearTimeout(t);
  let kind = "mouse";
  target.oncontextmenu = e => { if (kind !== "mouse") e.preventDefault(); };
  target.onpointerdown = e => { kind = e.pointerType; x = e.clientX; y = e.clientY; if (e.pointerType !== "mouse") t = setTimeout(show, 450); };
  target.onpointermove = e => { if (Math.hypot(e.clientX - x, e.clientY - y) > 10) stop(); };
  target.onpointerup = target.onpointercancel = target.onpointerleave = stop;
  return target;
}

// Phones: swipe a message to the right to reply to it. Up and down still scrolls the list.
function swipeable(row, m) {
  const PULL = 56; // how far to drag before letting go counts as a reply
  const hint = el("span", { className: "swipe-hint" }, icon("c-reply"));
  row.prepend(hint);
  let x = 0, y = 0, dx = 0, state = null; // null: idle, "wait": not sure yet, "swipe": following the finger
  const reset = () => {
    state = null; dx = 0;
    row.classList.remove("swiping", "armed");
    row.style.removeProperty("--dx");
  };
  row.addEventListener("touchstart", e => {
    reset();
    if (e.touches.length === 1) { x = e.touches[0].clientX; y = e.touches[0].clientY; state = "wait"; }
  }, { passive: true });
  row.addEventListener("touchmove", e => {
    if (!state || held) return;
    const mx = e.touches[0].clientX - x, my = e.touches[0].clientY - y;
    if (state === "wait") {
      if (Math.hypot(mx, my) < 10) return;
      if (mx <= Math.abs(my) * 1.3) { state = null; return; } // scrolling, or swiping left
      state = "swipe";
      row.classList.add("swiping");
    }
    if (e.cancelable) e.preventDefault();
    dx = Math.max(0, Math.min(mx, 80));
    row.style.setProperty("--dx", dx + "px");
    const armed = dx >= PULL;
    if (armed && !row.classList.contains("armed")) navigator.vibrate?.(10);
    row.classList.toggle("armed", armed);
  }, { passive: false });
  row.addEventListener("touchend", e => {
    if (state === "swipe") {
      if (e.cancelable) e.preventDefault(); // a swipe is not also a tap
      held = true;
      if (dx >= PULL) startReply(m);
    }
    reset();
  });
  row.addEventListener("touchcancel", reset);
}

function render() {
  if (replying && replying.topic !== topic) cancelReply();
  if (editing && editing.topic !== topic) cancelEdit();
  const list = $("list"), bottom = list.scrollHeight - list.scrollTop - list.clientHeight < 80, top = list.scrollTop;
  const all = [...msgs, ...[...pending.values()].filter(p => p.topic === topic && !msgs.some(m => m.id === p.id))];
  const shown = all;
  const lastMine = shown.findLast(m => m.uid === me);
  const inReview = isReview(topic);
  document.querySelector("#chat footer").hidden = inReview;
  $("list").hidden = inReview;
  $("review").hidden = !inReview;
  if (inReview) return;
  const seenBy = seenMap(shown), nameKey = members.map(x => x.name + (signed[x.avatar] ? "#" : "")).join("|");
  const stick = () => { if (atBottom) list.scrollTop = list.scrollHeight; };
  let prev;
  const rows = shown.flatMap(m => {
    if (m.system) {
      prev = undefined;
      // Rebuilt when the line changes: "reviewed the SOP 5 times today" is updated in place as the count grows.
      const ssig = m.body + "|" + (m.ref || "") + "|" + m.created_at, cid = /^comment:(.+)$/.exec(m.ref || "")?.[1];
      let sn = nodes.get(m.id);
      if (!sn || sn.sig !== ssig) nodes.set(m.id, sn = { sig: ssig, row: el("div", { id: m.id, className: "sysmsg" + (/^🎉/u.test(m.body) ? " bonus" : /^🎯/u.test(m.body) ? " goal" : /^📘/u.test(m.body) ? " sop" : "") },
        el("small", { textContent: m.body + " · " + new Date(m.created_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) }),
        cid && el("button", { type: "button", className: "sys-go", textContent: "View it now", onclick: () => openComment(cid).catch(() => toast("Couldn't open that comment. Try again.")) })) });
      return [sn.row];
    }
    const mine = m.uid === me, at = new Date(m.created_at), who = members.find(x => x.uid === m.uid)?.name || m.name;
    const gap = !prev || at - new Date(prev.created_at) > 900000, first = gap || prev.uid !== m.uid;
    prev = m;
    const when = at.toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    const sending = pending.has(m.id) && !pending.get(m.id).sent && !msgs.some(x => x.id === m.id);
    const seers = seenBy.get(m.id), showMeta = m === lastMine || !!seers;
    const info = sending ? "Sending…" : mine ? receipt(m, seers) + " · " + when : when;
    const mineR = reactions.filter(r => r.message_id === m.id);
    const original = m.reply_to && all.find(x => x.id === m.reply_to);
    const quote = m.reply_to ? (original ? nameFor(original) + ": " + snippet(original) : "Original message unavailable") : "";
    const sig = JSON.stringify([quote, m.body, m.pinned, who + admins.includes(m.uid), nameKey, mentionsMe(m), isAdmin(), topicNames[m.topic], first, gap, showMeta, m.id === openId, info, mineR.map(r => r.emoji + r.uid), signed[m.image]]);
    let node = nodes.get(m.id);
    if (node?.sig !== sig) {
      const content = holdable(el("div", { className: "content" },
        m.image && isFile(m.image) && el("a", { className: "file", href: signed[m.image], download: fileName(m.image), target: "_blank", rel: "noopener noreferrer",
          onclick: e => { e.stopPropagation(); if (held) e.preventDefault(); } },
          el("span", { className: "ficon" }, icon("c-file")),
          el("span", { className: "fmeta" }, el("b", { textContent: fileName(m.image) }), el("small", { textContent: "Tap to download" }))),
        m.image && !isFile(m.image) && el("img", { className: loadedPhotos.has(m.image) ? "photo loaded" : "photo", loading: "lazy", src: signed[m.image], alt: "Shared photo", decoding: "async", draggable: false, onload: e => { loadedPhotos.add(m.image); e.target.classList.add("loaded"); stick(); }, onclick: e => { e.stopPropagation(); if (held) return; viewer.firstChild.src = signed[m.image]; viewer.hidden = false; } }),
        m.body && el("div", { className: "bubble" }, ...richText(m.body))), m);
      const tool = (ic, label, fn) => el("button", { type: "button", title: label, ariaLabel: label, onclick: e => { e.stopPropagation(); fn(); } }, icon(ic));
      const line = el("div", { className: "line" }, content,
        !sending && el("div", { className: "tools" }, tool("c-smile", "React", () => showPanel(m, content)),
          tool("c-reply", "Reply", () => startReply(m)),
          m.body && tool("c-copy", "Copy", () => copyText(m)),
          canEdit(m) && Object.assign(tool("i-pen", "Edit", () => startEdit(m)), { className: "edit" }),
          isAdmin() && tool("c-pin", m.pinned ? "Unpin" : "Pin", () => togglePin(m)),
          mine && tool("c-trash", "Unsend for everyone", () => unsend(m))));
      const faces = [...new Set(mineR.map(r => r.emoji))].join("");
      const row = el("div", { id: m.id, className: ["msg", mine && "me", first && "first", showMeta && "last", mentionsMe(m) && "mentioned", m.id === openId && "open", sending && "sending", !node && "enter"].filter(Boolean).join(" "),
        onclick: () => { if (held) return; openId = openId === m.id ? null : m.id; render(); },
        onanimationend: e => e.currentTarget.classList.remove("enter") },
        first ? avatar(who, m.uid) : el("span", { className: "gap" }),
        el("div", { className: "col" },
          first && !mine && el("small", { textContent: who + (admins.includes(m.uid) ? " · admin" : "") }),
          m.pinned && el("span", { className: "tag" }, icon("c-pin"), "Pinned"),
          quote && el("button", { type: "button", className: "quote", textContent: quote, onclick: e => { e.stopPropagation(); jumpTo(m.reply_to); } }),
          line,
          faces && el("button", { type: "button", className: "reacts", textContent: faces + " " + mineR.length, title: "See who reacted", onclick: e => { e.stopPropagation(); showReactors(m, e.currentTarget); } }),
          el("small", { className: "meta", textContent: info })));
      if (!sending) swipeable(row, m);
      node = { sig, row, time: gap && el("small", { className: "time", textContent: when }) };
      nodes.set(m.id, node);
    }
    return node.time ? [node.time, node.row] : [node.row];
  });
  if (!rows.length) rows.push(el("small", { className: "time", textContent: "No messages here yet. Post the first clue." }));
  // Only touch what changed, so photos and scrolling don't flicker.
  // Remove outdated rows first, otherwise one changed message makes every row below it move.
  const keep = new Set(rows);
  for (const c of [...list.children]) if (!keep.has(c)) c.remove();
  rows.forEach((row, i) => { if (list.children[i] !== row) list.insertBefore(row, list.children[i] || null); });
  list.scrollTop = bottom ? list.scrollHeight : top;
}

let marking = false, unreadKey;
async function markRead(newest) {
  if (marking) return;
  marking = true;
  let wrote = false;
  try { wrote = await markReadNow(newest); }
  finally {
    marking = false;
    // The top-bar counter runs its own queries, so only ask when something actually changed.
    const key = newest?.id + "|" + topic;
    if (wrote || key !== unreadKey) { unreadKey = key; window.refreshUnread?.(); }
  }
}
async function markReadNow(newest) {
  const mine = members.find(x => x.uid === me);
  let wrote = false;
  // Tell the others with a tiny message they apply in place, instead of making everyone reload.
  const share = (table, row) => { if (connected) channel?.send({ type: "broadcast", event: "row", payload: { table, row } }); applyRow(table, row); };
  if (newest && !(Date.parse(mine?.delivered_at) >= Date.parse(newest.created_at))) {
    await ok(db.from("members").upsert({ room, uid: me, name: myName, delivered_at: newest.created_at }, { onConflict: "room,uid" }));
    share("members", { uid: me, delivered_at: newest.created_at }); wrote = true;
  }
  const latest = msgs.at(-1), cur = cursors.find(c => c.uid === me && c.topic === topic);
  if (latest && latest.topic === topic && !document.hidden && $("list").offsetParent && !$("settings").open && !(Date.parse(cur?.seen_at) >= Date.parse(latest.created_at))) {
    await ok(db.from("cursors").upsert({ room, topic, uid: me, seen_at: latest.created_at }, { onConflict: "topic,uid" }));
    share("cursors", { topic, uid: me, seen_at: latest.created_at }); wrote = true;
  }
  return wrote;
}

let joinError = "", step = "starting";
async function post(extra, work) {
  if (isReview(topic)) { toast("Pick a chat topic to send a message."); throw new Error("locked"); }
  if (!me) { const why = joinError || "Still signing in. Try again in a moment."; toast(why); throw new Error(why); }
  const row = { id: crypto.randomUUID(), room, topic, name: myName, ...(replying && { reply_to: replying.id }), ...extra };
  const answered = replying;
  cancelReply();
  pending.set(row.id, { ...row, uid: me, created_at: new Date().toISOString() });
  render(); $("list").scrollTop = $("list").scrollHeight;
  try {
    if (work) await work();
    await ok(db.from("messages").insert(row));
    const p = pending.get(row.id);
    if (p) { p.sent = true; render(); } // saved: don't wait for the reload to stop saying "Sending…"
  } catch (e) { pending.delete(row.id); nodes.delete(row.id); if (answered) startReply(answered); render(); throw e; }
  ping();
}
async function send() {
  if (editing) return saveEdit();
  const body = $("text").value.trim();
  if (!body) return;
  $("text").value = "";
  mbox.hidden = true;
  try { await post({ body }); } catch { $("text").value = body; }
}
async function unsend(m) {
  if (!(await ask("Delete this message?", "It will be removed for everyone in the room.", "Delete"))) return;
  if (m.image) await ok(db.storage.from("chat").remove([m.image]));
  await ok(db.from("messages").delete().eq("id", m.id));
  pending.delete(m.id); msgs = msgs.filter(x => x.id !== m.id); render(); ping();
}

$("send").onclick = send;
$("back").onclick = () => document.body.classList.remove("chat");
$("text").onkeydown = e => {
  if (!mbox.hidden && !e.isComposing) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); mIndex = (mIndex + (e.key === "ArrowDown" ? 1 : mItems.length - 1)) % mItems.length; updateMention(); return; }
    if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); pickMention(mItems[mIndex]); return; }
    if (e.key === "Escape") { mbox.hidden = true; return; }
  }
  if (e.key === "Escape") { cancelEdit(); cancelReply(); return; }
  if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); send(); } // no new line left behind in the box
};
// Camera photos are often 3 to 10 MB. Shrink them before upload so everyone loads them quickly.
async function shrink(file) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return file; // leave GIFs and others alone
  try {
    const img = await createImageBitmap(file, { imageOrientation: "from-image" });
    const k = Math.min(1, Math.sqrt(3e6 / (img.width * img.height))); // about 3 megapixels, so screenshots stay readable
    const c = el("canvas", { width: Math.round(img.width * k), height: Math.round(img.height * k) }), g = c.getContext("2d");
    g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise(r => c.toBlob(r, "image/jpeg", .85));
    return blob && blob.size < file.size ? blob : file;
  } catch (e) { return file; }
}
$("pic").onclick = () => isReview(topic) ? toast("Pick a chat topic to send a message.") : editing ? toast("Finish or cancel your edit first.") : $("file").click();
$("file").onchange = async () => {
  const file = $("file").files[0];
  $("file").value = "";
  if (!file) return;
  if (file.size > 10e6) return toast("Choose a photo under 10 MB.");
  const path = `${room}/${me}/${crypto.randomUUID()}.${file.name.split(".").pop()}`;
  signed[path] = URL.createObjectURL(file);
  const body = $("text").value.trim() || null;
  $("text").value = "";
  try { await post({ image: path, body }, async () => ok(db.storage.from("chat").upload(path, await shrink(file), { cacheControl: "31536000" }))); }
  catch { $("text").value = body || ""; }
};
function addMenu(open) {
  $("addMenu").hidden = !open;
  $("plus").setAttribute("aria-expanded", open);
}
$("plus").onclick = () => {
  if (isReview(topic)) return toast("Pick a chat topic to send a message.");
  if (editing) return toast("Finish or cancel your edit first.");
  addMenu($("addMenu").hidden);
  if (!$("addMenu").hidden) $("attach").focus({ preventScroll: true });
};
$("attach").onclick = () => { addMenu(false); $("doc").click(); };
document.addEventListener("pointerdown", e => { if (!e.target.closest("#addMenu, #plus")) addMenu(false); });
document.addEventListener("keydown", e => { if (e.key === "Escape" && !$("addMenu").hidden) { addMenu(false); $("plus").focus(); } });
$("addMenu").addEventListener("focusout", e => { if (e.relatedTarget && e.relatedTarget !== $("plus")) addMenu(false); });
$("doc").onchange = async () => {
  const file = $("doc").files[0];
  $("doc").value = "";
  if (!file) return;
  if (file.size > 25e6) return toast("Choose a file under 25 MB.");
  const safe = file.name.replace(/\s+/g, "_").replace(/[^\w.\-]+/g, "").replace(/_{2,}/g, "_").slice(-80) || "file";
  const path = `${room}/${me}/${crypto.randomUUID()}__${safe}`;
  signed[path] = URL.createObjectURL(file);
  const body = $("text").value.trim() || null;
  $("text").value = "";
  try { await post({ image: path, body }, () => ok(db.storage.from("chat").upload(path, file, { contentType: file.type || "application/octet-stream", cacheControl: "31536000" }))); }
  catch { $("text").value = body || ""; }
};
$("newTopic").onsubmit = async e => {
  e.preventDefault();
  const name = $("topicName").value.trim();
  if (!name) return;
  const row = await ok(db.from("topics").insert({ room, name }).select().single());
  topic = row.id; $("topicName").value = ""; refresh(); ping();
};
$("copy").onclick = () => navigator.clipboard.writeText(location.href).then(() => toast("Room link copied"), () => toast(location.href));
$("gear").onclick = async () => {
  renderSettings();
  $("settings").showModal();
  const u = await ok(db.rpc("usage_stats"));
  const bar = (label, used, max, text) => el("p", {}, `${label}: ${text}`, el("progress", { value: used, max }));
  const mb = b => (b / 1048576).toFixed(1) + " MB";
  $("usage").replaceChildren(
    bar("Database", u.db, 500 * 1048576, mb(u.db) + " of 500 MB"),
    bar("Photo storage", u.files, 1073741824, mb(u.files) + " of 1 GB"),
    bar("Realtime connections (this room)", +$("count").textContent, 200, $("count").textContent + " of 200"),
    el("small", { textContent: u.messages + " chat messages stored" }));
};
document.onvisibilitychange = () => { if (!document.hidden) { clearUnread(); wake(); } };
addEventListener("focus", clearUnread);
$("settings").onclose = later;


window.chatDb = db; // the top bar's unread counter shares this connection (see shell.js)
addEventListener("unread", () => renderTopics());

/* ---------- Christmas theme ---------- */
// One setting per room (room_settings table), so switching it changes the chat for everyone.
let hasXmas = false, xmas = false;
function applyXmas(on) {
  xmas = on;
  document.body.classList.toggle("xmas", on);
  $("xmas").setAttribute("aria-pressed", on);
  $("xmas").title = $("xmas").ariaLabel = on ? "Turn off the Christmas theme for everyone" : "Turn on the Christmas theme for everyone";
  try { localStorage.setItem("chatXmas:" + room, on ? "on" : "off"); } catch (e) {}
}
async function toggleXmas() {
  if (!me) return toast("Still signing in. Try again in a moment.");
  if (!hasXmas) return toast("To use the Christmas theme, run supabase/christmas-theme.sql in Supabase, then reload.");
  const on = !xmas;
  applyXmas(on);
  try {
    await ok(db.from("room_settings").upsert({ room, christmas: on }, { onConflict: "room" }));
    toast("Christmas theme " + (on ? "on" : "off") + " for everyone");
  } catch (e) { applyXmas(!on); }
  ping();
}
$("xmas").onclick = toggleXmas;
try { applyXmas(localStorage.getItem("chatXmas:" + room) === "on"); } catch (e) {} // no flash of the plain theme on reload

/* ---------- Sound, notifications and admins ---------- */
// Public half of the Web Push key. The private half lives only in the Supabase function's secrets.
const VAPID_PUBLIC = "BHfVnLkfMewwrPy4j7ogoLrkda9Sv0OEPKM5aeJu4S7fJ4KT7mGWQsd4Amj973z9xZIbLK1JuCISAigoWMjLkHM";
const store = { get: k => { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} } };
const pushSupported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const iOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const installed = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
const baseTitle = document.title;
let soundOn = store.get("chatSound") !== "off", audio, unread = 0, lastAlertAt = null, swReg;

function unlockAudio() {
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === "suspended") audio.resume();
  } catch (e) {}
}
for (const ev of ["pointerdown", "keydown", "touchend"]) addEventListener(ev, unlockAudio, { passive: true });
function tones(list) {
  if (!soundOn) return;
  unlockAudio();
  if (!audio || audio.state !== "running") return;
  const t = audio.currentTime;
  for (const [freq, delay] of list) {
    const o = audio.createOscillator(), g = audio.createGain();
    o.type = "sine"; o.frequency.value = freq;
    g.gain.setValueAtTime(.0001, t + delay);
    g.gain.exponentialRampToValueAtTime(.3, t + delay + .02);
    g.gain.exponentialRampToValueAtTime(.0001, t + delay + .4);
    o.connect(g).connect(audio.destination);
    o.start(t + delay); o.stop(t + delay + .45);
  }
}
// Made in code, so there are no sound files to load.
const ding = () => tones([[880, 0], [1320, .13]]);
const chime = () => tones([[1047, 0], [1319, .12], [1568, .24], [1319, .55], [1568, .67]]); // longer, for @mentions
function badge() {
  document.title = (unread ? "(" + unread + ") " : "") + baseTitle;
  try { unread ? navigator.setAppBadge?.(unread) : navigator.clearAppBadge?.(); } catch (e) {}
}
function clearUnread() {
  if (!unread) return;
  unread = 0; badge();
  swReg?.getNotifications().then(list => list.forEach(n => n.close())).catch(() => {});
}
// Called with the newest message in the room (any topic) after every refresh.
function alertNew(m) {
  if (!m) { if (lastAlertAt === null) lastAlertAt = 0; return; }
  const at = Date.parse(m.created_at);
  if (lastAlertAt === null) { lastAlertAt = at; return; } // first load: stay quiet about old messages
  if (at <= lastAlertAt) return;                           // also ignores the "newest" changing after an unsend
  lastAlertAt = at;
  if (m.uid === me || m.system || mentionsMe(m)) return; // mentions get their own, louder alert
  ding();
  if (document.hasFocus() && !document.hidden) return;
  unread++; badge();
  // Show it from here too, with the same tag the server push uses, so the two collapse into one.
  if (swReg && Notification.permission === "granted" && store.get("chatPush") === "on")
    swReg.showNotification((m.name || "Someone") + (m.topic !== room && topicNames[m.topic] ? " · # " + topicNames[m.topic] : ""), {
      body: (m.body || attached(m) || "📷 Photo").slice(0, 140), tag: "m-" + m.id, icon: "apple-touch-icon.png", badge: "favicon-32.png",
      data: { room, topic: m.topic }
    }).catch(() => {});
}

function b64(s) {
  const raw = atob((s + "=".repeat((4 - s.length % 4) % 4)).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}
function pushState() {
  if (!pushSupported) return "unsupported";
  if (Notification.permission === "denied") return "blocked";
  return Notification.permission === "granted" && store.get("chatPush") === "on" ? "on" : "off";
}
async function savePush(reg) {
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(VAPID_PUBLIC) });
  const j = sub.toJSON();
  await ok(db.from("push_subscriptions").upsert({ room, uid: me, endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, name: myName }, { onConflict: "room,endpoint" }));
}
async function enablePush() {
  if (!pushSupported || (iOS && !installed)) {
    toast(iOS && !installed ? "On iPhone: tap Share, then Add to Home Screen, and open the chat from there to turn on notifications." : "This browser can't show push notifications.");
    return;
  }
  unlockAudio();
  if (await Notification.requestPermission() !== "granted") { toast("Notifications are blocked. Allow them in this site's browser settings."); return updateBell(); }
  try {
    await savePush(swReg || await navigator.serviceWorker.ready);
    store.set("chatPush", "on");
    toast("Notifications are on");
  } catch (e) { toast("Couldn't turn on notifications: " + (e.message || e)); }
  updateBell();
}
async function disablePush() {
  store.set("chatPush", "off");
  try {
    const sub = await (swReg || await navigator.serviceWorker.ready).pushManager.getSubscription();
    if (sub) await db.from("push_subscriptions").delete().eq("room", room).eq("endpoint", sub.endpoint);
  } catch (e) {}
  updateBell();
}
function updateBell() {
  const state = pushState();
  $("bell").classList.toggle("on", state === "on");
  $("bell").title = $("bell").ariaLabel = state === "on" ? "Notifications on (tap to turn off)" : "Turn on notifications";
}
$("bell").onclick = async () => { await (pushState() === "on" ? disablePush() : enablePush()); };

async function setupNotifications() {
  updateBell();
  if ("serviceWorker" in navigator) {
    try { swReg = await navigator.serviceWorker.register("sw.js"); } catch (e) {}
    navigator.serviceWorker.addEventListener("message", e => {
      if (e.data?.type !== "open-topic") return;
      topic = e.data.topic; document.body.classList.add("chat"); refresh();
    });
  }
  // Keep this device's subscription fresh (browsers rotate them) without asking again.
  if (pushState() === "on" && swReg) { try { await savePush(await navigator.serviceWorker.ready); } catch (e) {} }
  else if (pushState() === "off" && store.get("chatPush") === null && !(iOS && !installed)) setTimeout(() => toast("Tap the bell to get notifications with sound"), 2500);
  updateBell();
}

async function setAdmin(x, make) {
  await ok(db.rpc("set_room_admin", { p_room: room, p_uid: x.uid, p_admin: make }));
  ping(); await refresh(); renderSettings();
}
// Same list as builtin_admin_names() in the SQL; the server is what enforces it.
const BUILTIN_ADMINS = ["makru", "beth"];
function renderSettings() {
  const state = pushState();
  const btn = (text, fn, props = {}) => el("button", { type: "button", textContent: text, onclick: fn, ...props });
  const toggle = (label, hint, on, fn, extra) => {
    const sw = btn("", fn, { className: "switch", role: "switch", ariaLabel: label });
    sw.setAttribute("aria-checked", on);
    return el("div", { className: "set-row" }, el("span", {}, label, el("small", { textContent: hint })), extra, sw);
  };
  const pushHint = state === "on" ? "On for this device"
    : state === "blocked" ? "Blocked. Allow it in your browser settings."
    : iOS && !installed ? "iPhone: Share, Add to Home Screen, then open from there."
    : state === "unsupported" ? "Not supported in this browser" : "Off";
  $("notify").replaceChildren(
    toggle("Notifications", pushHint, state === "on", async () => { await (state === "on" ? disablePush() : enablePush()); renderSettings(); }),
    toggle("Sound", soundOn ? "On" : "Off", soundOn, () => { soundOn = !soundOn; store.set("chatSound", soundOn ? "on" : "off"); ding(); renderSettings(); },
      btn("Test", () => { const was = soundOn; soundOn = true; ding(); soundOn = was; }, { className: "small" })),
    toggle("Christmas theme", hasXmas ? "Changes the chat for everyone" : "Needs supabase/christmas-theme.sql", xmas, async () => { await toggleXmas(); renderSettings(); }));

  const sorted = [...members].sort((a, b) => admins.includes(b.uid) - admins.includes(a.uid) || a.name.localeCompare(b.name));
  const names = [...new Set(sorted.filter(x => admins.includes(x.uid)).map(x => x.name))];
  $("memberSummary").textContent = adminError ? "Couldn't load admins"
    : members.length + " · Admins: " + (names.join(", ") || "none yet");
  $("people").replaceChildren(
    el("small", { textContent: adminError || "Only admins can pin messages and add Error review / SOP subsections." }),
    ...sorted.map(x => {
      const admin = admins.includes(x.uid), builtin = admin && BUILTIN_ADMINS.includes(x.name.trim().toLowerCase());
      return el("div", { className: "person-row" }, avatar(x.name, x.uid),
        el("span", { className: "who" }, x.name + (x.uid === me ? " (you)" : ""), admin && el("small", { textContent: builtin ? "Admin · built in" : "Admin" })),
        isAdmin() && x.uid !== me && !builtin && btn(admin ? "Remove" : "Make admin", () => setAdmin(x, !admin), { className: "small", ariaLabel: (admin ? "Remove admin from " : "Make admin: ") + x.name }));
    }));
}


/* ---------- @mentions ---------- */
const esc = t => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const mentionRe = (name = myName) => new RegExp("@(" + [name, "everyone", "all"].map(esc).join("|") + ")(?![\\p{L}\\p{N}_])", "iu");
const mentionsMe = m => !!m.body && m.uid !== me && mentionRe().test(m.body);
let topicList = [], mentionList = [], ringUntil = {}, mentionsReady = false, lastMentionAt = 0;
let opened = {}, openedPrimed = false;
try { opened = JSON.parse(localStorage.getItem("chatOpen:" + room)) || {}; } catch (e) {}

// Turn "@Name" into a highlighted span, for every name in the room.
// Web addresses in a message become real links (they open in a new tab); @names get their highlight.
const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"]+/giu;
function richText(text) {
  const names = [...new Set([...members.map(x => x.name), "everyone", "all"])].filter(Boolean).sort((a, b) => b.length - a.length);
  const re = new RegExp("@(" + names.map(esc).join("|") + ")(?![\\p{L}\\p{N}_])", "giu"), out = [];
  const mentions = chunk => {
    let i = 0, x;
    re.lastIndex = 0;
    while ((x = re.exec(chunk))) {
      if (x.index > i) out.push(chunk.slice(i, x.index));
      out.push(el("span", { className: "mention", textContent: x[0] }));
      i = x.index + x[0].length;
    }
    if (i < chunk.length) out.push(chunk.slice(i));
  };
  let last = 0, u;
  URL_RE.lastIndex = 0;
  while ((u = URL_RE.exec(text))) {
    let link = u[0], tail = "";
    // punctuation right after a link belongs to the sentence, not the address
    const t = link.match(/[.,!?;:'")\]]+$/);
    if (t) { tail = t[0]; link = link.slice(0, -tail.length); }
    if (!/^(https?:\/\/|www\.)\S+/i.test(link) || link.length < 8) continue;
    mentions(text.slice(last, u.index));
    out.push(el("a", { className: "link", href: /^www\./i.test(link) ? "https://" + link : link, textContent: link, target: "_blank", rel: "noopener noreferrer",
      onclick: e => { e.stopPropagation(); if (held) e.preventDefault(); } }));
    last = u.index + link.length;
    URL_RE.lastIndex = last;
  }
  mentions(text.slice(last));
  return out;
}

// Remember how far I've read each topic, so an unread @mention keeps its glow until I open that topic.
function updateOpened() {
  if (!openedPrimed) { openedPrimed = true; for (const t of topicList) if (opened[t.id] === undefined) opened[t.id] = Date.now(); } // only on first load, so old mentions don't glow
  const newest = Math.max(0, ...msgs.map(m => Date.parse(m.created_at)));
  if (newest && !document.hidden && $("list").offsetParent) opened[topic] = Math.max(opened[topic] || 0, newest);
  try { localStorage.setItem("chatOpen:" + room, JSON.stringify(opened)); } catch (e) {}
}
// A small in-page confirmation (replaces the browser's plain confirm box). Resolves true or false.
function ask(title, text, yes = "Confirm") {
  return new Promise(resolve => {
    const d = $("askDlg");
    let done = false;
    const end = v => { if (done) return; done = true; if (d.open) d.close(); resolve(v); };
    $("askTitle").textContent = title; $("askText").textContent = text; $("askYes").textContent = yes;
    $("askYes").onclick = () => end(true);
    $("askNo").onclick = () => end(false);
    d.onclose = () => end(false);
    d.showModal();
  });
}
const archivedBar = el("div", { className: "archived-bar", hidden: true }, icon("c-archive"), el("span", { textContent: "This topic is archived. It is kept for reference." }),
  el("button", { type: "button", textContent: "Unarchive", onclick: () => setArchived(topic, false).catch(() => {}) }));
$("pins").after(archivedBar);

let topicsSig = "";
function renderTopics() {
  const now = Date.now();
  let other = false;
  const open = t => { topic = t; document.body.classList.add("chat"); $("list").scrollTop = 1e9; refresh(); };
  const cur = topicList.find(x => x.id === topic);
  const canArchive = hasArchive && isAdmin() && cur && topic !== room && !isReview(topic);
  const live = topicList.filter(x => !x.archived), old = topicList.filter(x => x.archived);
  const openNow = showArchived || old.some(x => x.id === topic);
  const unreadOf = (x, archived) => !archived && mentionList.some(m => m.topic === x.id && Date.parse(m.created_at) > (opened[x.id] || 0));
  for (const x of live) if (unreadOf(x, false) && x.id !== topic) other = true;

  // Only rebuild the list when something visible changed, so taps are never lost to a background refresh.
  const sig = JSON.stringify([topic, openNow, hasReview, hasArchive && isAdmin(),
    topicList.map(x => [x.id, x.name, !!x.archived, unreadOf(x, !!x.archived), ringUntil[x.id] > now, window.unreadByTopic?.[x.id] || 0])]);
  if (sig !== topicsSig) {
    topicsSig = sig;
    const canMove = hasArchive && isAdmin();
    const row = (x, archived) => {
      const unread = unreadOf(x, archived), nw = !archived && window.unreadByTopic?.[x.id];
      return el("div", { role: "listitem", className: ["trow", x.id === topic && "on", unread && "has-mention", ringUntil[x.id] > now && "ring", archived && "archived"].filter(Boolean).join(" ") },
        el("button", { type: "button", className: "topic", onclick: () => open(x.id), ariaCurrent: x.id === topic ? "true" : "false" },
          el("span", { className: "tile", textContent: "#" }), el("span", { className: "tname", textContent: x.name }),
          unread && el("span", { className: "badge at", textContent: "@" }), nw && el("span", { className: "badge new", textContent: nw })),
        canMove && x.id !== room && el("button", { type: "button", className: "trow-act", title: archived ? "Unarchive" : "Archive", ariaLabel: (archived ? "Unarchive " : "Archive ") + x.name,
          onclick: e => { e.stopPropagation(); setArchived(x.id, !archived).catch(() => {}); } }, icon(archived ? "c-unarchive" : "c-archive")));
    };
    const important = Object.keys(REVIEW).map(id => el("div", { role: "listitem", className: "trow important" + (topic === id ? " on" : "") },
      el("button", { type: "button", className: "topic", onclick: () => open(id), ariaCurrent: topic === id ? "true" : "false" },
        el("span", { className: "tile", textContent: REVIEW[id].icon }), el("span", { className: "tname", textContent: REVIEW[id].title }),
        el("span", { className: "badge star", textContent: "Important" }))));
    const parts = [...important, el("div", { className: "divider" }), ...live.map(x => row(x, false))];
    // Archived topics stay tucked into one collapsible group until it is opened.
    if (old.length) {
      const body = el("div", { className: "archive-list" + (openNow ? " open" : ""), inert: !openNow }, el("div", { role: "list" }, ...old.map(x => row(x, true))));
      const head = el("button", { type: "button", className: "archive-head", ariaExpanded: String(openNow) },
        el("span", { className: "tile" }, icon("c-archive")), el("span", { className: "tname", textContent: "Archived" }),
        el("span", { className: "badge count", textContent: old.length }), icon("c-chev", "ic chev"));
      head.onclick = () => {
        const next = head.getAttribute("aria-expanded") !== "true";
        showArchived = next && !old.some(x => x.id === topic) ? true : next;
        head.setAttribute("aria-expanded", String(next)); body.classList.toggle("open", next); body.inert = !next;
        topicsSig = JSON.stringify([topic, next, hasReview, hasArchive && isAdmin(),
          topicList.map(x => [x.id, x.name, !!x.archived, unreadOf(x, !!x.archived), ringUntil[x.id] > Date.now(), window.unreadByTopic?.[x.id] || 0])]);
      };
      parts.push(el("div", { className: "divider" }), head, body);
    }
    $("topics").replaceChildren(...parts);
  }
  $("back").classList.toggle("dot", other);
  document.querySelector("#chat header").classList.toggle("ring", ringUntil[topic] > now);
  $("title").dataset.topic = topic;
  archivedBar.hidden = !(cur && cur.archived);
  archivedBar.lastChild.hidden = !isAdmin() || !hasArchive;
  $("archive").hidden = !canArchive;
  if (canArchive) {
    const key = cur.archived ? "u" : "a";
    if ($("archive").dataset.k !== key) {
      $("archive").dataset.k = key;
      $("archive").replaceChildren(icon(cur.archived ? "c-unarchive" : "c-archive"));
      $("archive").title = $("archive").ariaLabel = cur.archived ? "Unarchive this topic" : "Archive this topic";
    }
  }
}
async function setArchived(id, to) {
  const t = topicList.find(x => x.id === id);
  if (!t || t.id === room) return;
  if (to && !(await ask("Archive # " + t.name + "?", "It moves to the Archived list. You can unarchive it any time.", "Archive"))) return;
  await ok(db.rpc("set_topic_archived", { p_id: t.id, p_archived: to }));
  toast(to ? "Archived # " + t.name : "Unarchived # " + t.name);
  if (to && id === topic) { topic = room; document.body.classList.remove("chat"); }
  else if (!to) showArchived = true;
  refresh(); ping();
}
$("archive").onclick = () => setArchived(topic, !topicList.find(x => x.id === topic)?.archived).catch(() => {});
// Light up a topic for 1.8 seconds, however quickly the list redraws.
function ringTopic(t) {
  ringUntil[t] = Date.now() + 1800;
  renderTopics();
  setTimeout(renderTopics, 1850);
}
function alertMentions(list) {
  const first = !mentionsReady;
  mentionsReady = true;
  const at = list[0] ? Date.parse(list[0].created_at) : 0;
  if (first) { lastMentionAt = at; return; }       // first load: don't ring for old mentions
  const fresh = list.filter(m => Date.parse(m.created_at) > lastMentionAt);
  if (!fresh.length) return;
  lastMentionAt = at;
  for (const t of new Set(fresh.map(m => m.topic))) ringTopic(t);
  chime();
  if (document.hasFocus() && !document.hidden) return;
  unread++; badge();
  const m = fresh[0];
  if (swReg && Notification.permission === "granted" && store.get("chatPush") === "on")
    swReg.showNotification((m.name || "Someone") + " mentioned you" + (m.topic !== room && topicNames[m.topic] ? " · # " + topicNames[m.topic] : ""), {
      body: (m.body || "").slice(0, 140), tag: "m-" + m.id, icon: "apple-touch-icon.png", badge: "favicon-32.png", data: { room, topic: m.topic }
    }).catch(() => {});
}

// Type @ to pick someone from the room.
const mbox = el("div", { className: "mention-box", hidden: true });
document.querySelector("#chat footer").append(mbox);
let mItems = [], mIndex = 0;
function mentionQuery() {
  const t = $("text"), before = t.value.slice(0, t.selectionStart), x = /(?:^|\s)@([^\s@]*)$/.exec(before);
  return x ? { q: x[1].toLowerCase(), start: before.length - x[1].length - 1 } : null;
}
function updateMention() {
  const mq = mentionQuery();
  mItems = mq ? [...new Set([...members.filter(x => x.uid !== me).map(x => x.name), "everyone"])].filter(n => n && n.toLowerCase().startsWith(mq.q)).slice(0, 6) : [];
  if (!mItems.length) { mbox.hidden = true; return; }
  mIndex = Math.min(mIndex, mItems.length - 1);
  mbox.replaceChildren(...mItems.map((n, i) => el("button", { type: "button", className: i === mIndex ? "on" : "", textContent: "@" + n, onpointerdown: e => { e.preventDefault(); pickMention(n); } })));
  mbox.hidden = false;
}
function pickMention(n) {
  const mq = mentionQuery(), t = $("text");
  if (!mq) return;
  const after = t.value.slice(t.selectionStart), head = t.value.slice(0, mq.start) + "@" + n + " ";
  t.value = head + after;
  t.setSelectionRange(head.length, head.length);
  mbox.hidden = true;
  t.focus();
}
$("text").oninput = updateMention;
$("text").onclick = updateMention;


/* ---------- Find messages ---------- */
// Searches the whole history (not only what's on screen). Read-only.
let findAll = false, findTimer, findSeq = 0;
const findInput = el("input", { type: "search", placeholder: "Find in messages", ariaLabel: "Find in messages", maxLength: 100, enterKeyHint: "search", autocomplete: "off" });
const findScope = el("button", { type: "button", className: "find-scope", textContent: "This topic", title: "Switch where to search" });
const findNote = el("small", { role: "status" }), findList = el("div", { className: "find-list" });
const findBox = el("div", { className: "find-box", hidden: true },
  el("div", { className: "find-row" }, findInput, findScope, el("button", { type: "button", className: "find-close", ariaLabel: "Close find", onclick: () => closeFind() }, icon("c-x"))),
  findNote, findList);
$("pins").before(findBox);
function closeFind() { findBox.hidden = true; findSeq++; clearTimeout(findTimer); }
function marked(text, q) {
  const low = text.toLowerCase(), i = low.indexOf(q.toLowerCase());
  if (i < 0) return [text.slice(0, 160)];
  const from = Math.max(0, i - 50);
  return [(from ? "…" : "") + text.slice(from, i), el("mark", { textContent: text.slice(i, i + q.length) }), text.slice(i + q.length, i + q.length + 100)];
}
async function runFind() {
  const q = findInput.value.trim(), n = ++findSeq;
  if (!q || !me) { findList.replaceChildren(); findNote.textContent = me ? "" : "Still signing in."; return; }
  findNote.textContent = "Searching…";
  let query = db.from("messages").select("*").eq("room", room).ilike("body", "%" + q.replace(/[\\%_]/g, "\\$&") + "%");
  if (!findAll) query = query.eq("topic", topic);
  const r = await query.order("created_at", { ascending: false }).limit(50);
  if (n !== findSeq) return; // a newer search is running
  if (r.error) { findNote.textContent = "Search failed: " + r.error.message; return; }
  const found = r.data.filter(m => !m.system && !window.BELL_LINE.test(m.body));
  findNote.textContent = !found.length ? "No messages found." : r.data.length === 50 ? "Showing the newest matches. Type more to narrow them." : found.length + (found.length === 1 ? " match" : " matches");
  findList.replaceChildren(...found.map(m => el("button", { type: "button", onclick: () => goTo(m).catch(() => toast("Couldn't open that message. Try again.")) },
    el("small", { textContent: [nameFor(m), "# " + (topicNames[m.topic] || "General"), new Date(m.created_at).toLocaleString([], { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })].join(" · ") }),
    el("span", {}, ...marked(m.body, q)))));
}
async function goTo(m) {
  const target = m.topic;
  closeFind();
  if (target !== topic || !msgs.some(x => x.id === m.id)) {
    depth = null;
    const newer = await db.from("messages").select("id", { count: "exact", head: true }).eq("room", room).eq("topic", target).gte("created_at", m.created_at);
    if (newer.count > 180) depth = { topic: target, n: Math.min(newer.count + 20, 1000) };
    topic = target; document.body.classList.add("chat");
    loadingTopic = null; // start a fresh load with the new range
    await refresh();
  }
  if (!$(m.id)) return toast("That message is too far back to open here.");
  atBottom = false;
  jumpTo(m.id, "auto"); // instant, so a redraw can't interrupt it halfway
}
$("find").onclick = () => {
  if (!findBox.hidden) return closeFind();
  findBox.hidden = false; findInput.focus(); findInput.select(); runFind();
};
findInput.oninput = () => { clearTimeout(findTimer); findTimer = setTimeout(runFind, 300); };
findInput.onkeydown = e => { if (e.key === "Escape") closeFind(); else if (e.key === "Enter") { clearTimeout(findTimer); runFind(); } };
findScope.onclick = () => { findAll = !findAll; findScope.textContent = findAll ? "All topics" : "This topic"; runFind(); findInput.focus(); };

/* ---------- Profile picture ---------- */
const BOX = 260, OUT = 256;
let crop = null; // { img, zoom, x, y } where x,y is the pan in box pixels
function renderProfile() {
  if (!$("profile")) return;
  $("profile").hidden = !hasAvatar;
  const mine = members.find(x => x.uid === me);
  $("profileAv").replaceChildren(avatar(myName, me));
  $("removePhoto").hidden = !mine?.avatar;
}
function layoutCrop() {
  const { img, zoom } = crop, scale = BOX / Math.min(img.width, img.height) * zoom;
  const w = img.width * scale, h = img.height * scale;
  crop.x = Math.max(-(w - BOX) / 2, Math.min((w - BOX) / 2, crop.x));
  crop.y = Math.max(-(h - BOX) / 2, Math.min((h - BOX) / 2, crop.y));
  Object.assign($("cropImg").style, { width: w + "px", height: h + "px", left: (BOX - w) / 2 + crop.x + "px", top: (BOX - h) / 2 + crop.y + "px" });
  crop.scale = scale;
}
async function openCropper(file) {
  let img;
  try { img = await createImageBitmap(file, { imageOrientation: "from-image" }); }
  catch (e) { img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(file); }).catch(() => null); }
  if (!img) return toast("That photo couldn't be opened. Try a JPG or PNG.");
  // The preview needs a normal image element; draw the bitmap to a canvas once.
  const c = document.createElement("canvas"); c.width = img.width; c.height = img.height;
  c.getContext("2d").drawImage(img, 0, 0);
  crop = { img: c, zoom: 1, x: 0, y: 0 };
  $("cropImg").src = c.toDataURL("image/jpeg", .92);
  $("zoom").value = 1;
  layoutCrop();
  $("cropper").showModal();
}
{
  const box = $("cropBox");
  let drag = null;
  box.onpointerdown = e => { drag = { px: e.clientX, py: e.clientY, x: crop.x, y: crop.y }; box.setPointerCapture(e.pointerId); };
  box.onpointermove = e => { if (!drag) return; crop.x = drag.x + e.clientX - drag.px; crop.y = drag.y + e.clientY - drag.py; layoutCrop(); };
  box.onpointerup = box.onpointercancel = () => { drag = null; };
  box.onwheel = e => { e.preventDefault(); $("zoom").value = Math.min(4, Math.max(1, +$("zoom").value - e.deltaY / 500)); $("zoom").oninput(); };
  $("zoom").oninput = () => { crop.zoom = +$("zoom").value; layoutCrop(); };
}
$("cropCancel").onclick = () => $("cropper").close();
$("cropSave").onclick = async () => {
  const k = OUT / BOX, c = document.createElement("canvas"); c.width = c.height = OUT;
  const g = c.getContext("2d");
  g.fillStyle = "#fff"; g.fillRect(0, 0, OUT, OUT);
  g.drawImage(crop.img, (BOX - crop.img.width * crop.scale) / 2 * k + crop.x * k, (BOX - crop.img.height * crop.scale) / 2 * k + crop.y * k, crop.img.width * crop.scale * k, crop.img.height * crop.scale * k);
  const blob = await new Promise(r => c.toBlob(r, "image/jpeg", .85));
  $("cropSave").disabled = true;
  try {
    const old = members.find(x => x.uid === me)?.avatar;
    const path = `${room}/${me}/avatar-${Date.now()}.jpg`;
    await ok(db.storage.from("chat").upload(path, blob, { contentType: "image/jpeg", cacheControl: "31536000" }));
    await ok(db.from("members").upsert({ room, uid: me, name: myName, avatar: path }, { onConflict: "room,uid" }));
    signed[path] = URL.createObjectURL(blob);
    const mine = members.find(x => x.uid === me); if (mine) mine.avatar = path;
    if (old) db.storage.from("chat").remove([old]).catch(() => {});
    $("cropper").close(); toast("Profile photo updated");
    ping(); render(); renderProfile(); renderOnline();
  } catch (e) {} finally { $("cropSave").disabled = false; }
};
$("changePhoto").onclick = () => $("avatarFile").click();
$("avatarFile").onchange = () => { const f = $("avatarFile").files[0]; $("avatarFile").value = ""; if (f) openCropper(f); };
$("removePhoto").onclick = async () => {
  const old = members.find(x => x.uid === me)?.avatar;
  await ok(db.from("members").upsert({ room, uid: me, name: myName, avatar: null }, { onConflict: "room,uid" }));
  if (old) db.storage.from("chat").remove([old]).catch(() => {});
  const mine = members.find(x => x.uid === me); if (mine) mine.avatar = null;
  ping(); render(); renderProfile(); renderOnline();
};

// First visit goes to the name page, keeping the invite room.
let needsName = false;
try {
  myName = localStorage.getItem("chatName");
  needsName = !myName;
  if (needsName) location.replace("name.html?room=" + encodeURIComponent(room));
} catch (e) {}
myName = myName || "Member " + Math.floor(1000 + Math.random() * 9000);
const nameInput = el("input", { value: myName, maxLength: 30, ariaLabel: "Your name", placeholder: "Your name" });
nameInput.setAttribute("autocomplete", "off");
$("nameSlot").append(nameInput);
renderProfile();
nameInput.onchange = async () => {
  myName = nameInput.value.trim() || myName;
  nameInput.value = myName;
  try { localStorage.setItem("chatName", myName); } catch (e) {}
  if (!me) return;
  await ok(db.from("members").upsert({ room, uid: me, name: myName }, { onConflict: "room,uid" }));
  channel?.track({ name: myName, uid: me });
  syncPresence();
  ping();
};
$("rename").onclick = () => { location.href = "name.html?room=" + encodeURIComponent(room); };
$("sub").textContent = "Signing in…";
setTimeout(() => { if (!me && !joinError) $("sub").textContent = "Stuck at: " + step; }, 12000);
if (!needsName) start().catch(err => {
  joinError = "Could not sign in: " + [err.status, err.code, err.message].filter(Boolean).join(" ");
  $("sub").textContent = joinError;
  $("sub").style.whiteSpace = "normal";
});


/* ---------- Error reviews + SOP files ---------- */
// Each section holds admin-made drop-down subsections. Opening one counts as a review for that person;
// the count is kept by the database (record_review), so nobody can edit their own number.
const BONUS_DATE = "Dec 31";
const openSections = new Set();
let reviewSig = "";
const reviewBox = el("div", { id: "review", hidden: true });
$("list").before(reviewBox);

const countsFor = id => reviewViews.filter(v => v.section_id === id && v.views > 0).sort((a, b) => b.views - a.views || a.last_viewed_at.localeCompare(b.last_viewed_at));
const nameOf = uid => uid === me ? "You" : members.find(x => x.uid === uid)?.name || "Someone";
const times = n => n === 1 ? "1 time" : n + " times";

// Attachments (PDFs and images) live in the private "chat" bucket, in the uploader's own folder like chat photos.
const ATT_MAX = 20e6, ATT_LIMIT = 12;
const kindOf = f => f.type.startsWith("image/") ? "image" : (f.type === "application/pdf" || /\.pdf$/i.test(f.name)) ? "pdf" : null;
const sizeText = n => n > 1e6 ? (n / 1e6).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1e3)) + " KB";
const forms = {}; // unsaved form state per subsection ("new" or its id), kept when the list redraws
async function linkSectionFiles() {
  const need = sections.flatMap(x => x.attachments || []).map(a => a.path).filter(needsLink);
  if (!need.length) return;
  await Promise.all(need.map(async p => {
    const r = await db.storage.from("chat").createSignedUrl(p, LINK_SECONDS);
    if (r.data?.signedUrl) keepLink(p, r.data.signedUrl);
  }));
  saveLinks();
}
async function uploadAttachment(file) {
  const kind = kindOf(file), safe = file.name.replace(/\s+/g, "_").replace(/[^\w.\-]+/g, "").replace(/_{2,}/g, "_").slice(-80) || "file";
  const body = kind === "image" ? await shrink(file) : file, path = `${room}/${me}/${crypto.randomUUID()}__${safe}`;
  await ok(db.storage.from("chat").upload(path, body, { contentType: kind === "pdf" ? "application/pdf" : (body.type || file.type), cacheControl: "31536000" }));
  return { path, name: file.name, type: kind, size: body.size };
}
const dropFiles = paths => paths.length && db.storage.from("chat").remove(paths).catch(() => {});
async function saveSection(sec, f) {
  const title = f.title.trim();
  if (!title) throw new Error("Give the subsection a title.");
  const added = [];
  try { for (const file of f.add) added.push(await uploadAttachment(file)); }
  catch (e) { await dropFiles(added.map(a => a.path)); throw e; }
  const attachments = [...f.keep, ...added];
  try {
    await ok(db.rpc("save_review_section", { p_room: room, p_kind: REVIEW[topic].kind, p_title: title, p_body: f.body.trim(), p_id: sec?.id || null, p_attachments: attachments }));
  } catch (e) { await dropFiles(added.map(a => a.path)); throw e; }
  if (sec) await dropFiles((sec.attachments || []).filter(a => !f.keep.some(k => k.path === a.path)).map(a => a.path));
  toast(sec ? "Subsection updated" : "Subsection added");
  ping();
}
async function removeSection(sec) {
  if (!(await ask("Delete “" + sec.title + "”?", "Its text, files and everyone's review counts will be removed.", "Delete"))) return;
  await ok(db.rpc("delete_review_section", { p_id: sec.id }));
  await dropFiles((sec.attachments || []).map(a => a.path));
  openSections.delete(sec.id); delete forms[sec.id]; ping();
}
// Opening a subsection counts one review (the database ignores repeats within 10 minutes).
async function countReview(sec) {
  try {
    const n = await ok(db.rpc("record_review", { p_id: sec.id }));
    if (n == null) return;
    const mine = reviewViews.find(v => v.section_id === sec.id && v.uid === me);
    if (mine) { mine.views = n; mine.last_viewed_at = new Date().toISOString(); }
    else reviewViews.push({ section_id: sec.id, uid: me, room, views: n, last_viewed_at: new Date().toISOString() });
    reviewSig = ""; renderReview(); ping();
  } catch (e) {}
}

// Adding and editing happen in a sheet of their own (full screen on phones), so Save is always in reach
// and a background refresh can never rebuild the form while someone is typing.
const secDlg = el("dialog", { id: "secDlg" });
document.body.append(secDlg);
function fitDlg() {
  const vv = window.visualViewport;
  if (!secDlg.open || !vv || innerWidth > 640) { secDlg.style.height = secDlg.style.top = ""; return; }
  secDlg.style.height = vv.height + "px"; secDlg.style.top = vv.offsetTop + "px"; // follows the keyboard
}
window.visualViewport?.addEventListener("resize", fitDlg); window.visualViewport?.addEventListener("scroll", fitDlg);
secDlg.addEventListener("close", () => { secDlg.style.height = secDlg.style.top = ""; });

function openSectionDialog(sec) {
  const key = sec?.id || "new";
  const f = forms[key] ||= { title: sec?.title || "", body: sec?.body || "", keep: [...(sec?.attachments || [])], add: [] };
  const err = el("div", { className: "sd-err", role: "alert", hidden: true });
  const note = msg => { err.textContent = msg || ""; err.hidden = !msg; };
  const title = el("input", { value: f.title, maxLength: 80, placeholder: "e.g. Clothing Deformation", ariaLabel: "Subsection title", enterKeyHint: "next" });
  const body = el("textarea", { value: f.body, rows: 8, maxLength: 8000, placeholder: "What reviewers should read: rules, examples, what to check…", ariaLabel: "Subsection content" });
  title.oninput = () => { f.title = title.value; note(""); }; body.oninput = () => f.body = body.value;
  const chips = el("div", { className: "rv-chips" });
  const drawChips = () => {
    const chip = (name, meta, kind, remove) => el("span", { className: "rv-chip" }, el("span", { textContent: (kind === "image" ? "🖼 " : "📄 ") + name }), el("small", { textContent: meta }),
      el("button", { type: "button", ariaLabel: "Remove " + name, textContent: "✕", onclick: remove }));
    chips.replaceChildren(
      ...f.keep.map(a => chip(a.name, sizeText(a.size || 0), a.type, () => { f.keep = f.keep.filter(x => x !== a); drawChips(); })),
      ...f.add.map(a => chip(a.name, sizeText(a.size) + " · new", kindOf(a), () => { f.add = f.add.filter(x => x !== a); drawChips(); })));
  };
  drawChips();
  const pick = el("input", { type: "file", accept: "application/pdf,.pdf,image/*", multiple: true, hidden: true });
  pick.onchange = () => {
    note("");
    for (const file of pick.files) {
      if (!kindOf(file)) note("“" + file.name + "” isn't a PDF or an image.");
      else if (file.size > ATT_MAX) note("“" + file.name + "” is over 20 MB.");
      else if (f.keep.length + f.add.length >= ATT_LIMIT) note("Up to " + ATT_LIMIT + " files per subsection.");
      else f.add.push(file);
    }
    pick.value = ""; drawChips();
  };
  const close = el("button", { type: "button", className: "sd-x", ariaLabel: "Close", onclick: () => secDlg.close() }, icon("c-x"));
  const cancel = el("button", { type: "button", textContent: "Cancel", onclick: () => { delete forms[key]; secDlg.close(); } });
  const label = text => el("label", {}, el("span", { textContent: text }));
  const go = el("button", { type: "button", className: "primary", textContent: sec ? "Save changes" : "Add subsection" });
  go.onclick = async () => {
    go.disabled = cancel.disabled = true; go.textContent = "Saving…"; note("");
    try {
      await saveSection(sec, f);
      delete forms[key]; secDlg.close(); reviewSig = ""; await refresh();
    } catch (e) { note(e?.message || "Couldn't save. Check your connection and try again."); }
    finally { go.disabled = cancel.disabled = false; go.textContent = sec ? "Save changes" : "Add subsection"; }
  };
  const field = (text, input) => { const l = label(text); l.append(input); return l; };
  secDlg.replaceChildren(
    el("div", { className: "sd-head" }, el("b", { textContent: sec ? "Edit subsection" : "New subsection" }), el("small", { textContent: REVIEW[topic].title }), close),
    el("div", { className: "sd-body" }, field("Title", title), field("Content", body),
      el("div", { className: "sd-files" }, el("button", { type: "button", className: "rv-attach", onclick: () => pick.click() }, icon("c-clip"), "Attach PDF or image"), el("small", { textContent: "PDFs and photos, up to 20 MB each" }), pick), chips),
    el("div", { className: "sd-foot" }, err, el("div", { className: "sd-btns" }, cancel, go)));
  secDlg.showModal(); fitDlg();
  if (!sec) title.focus({ preventScroll: true });
}

function attachmentList(sec) {
  const list = sec.attachments || [];
  if (!list.length) return null;
  const imgs = list.filter(a => a.type === "image"), pdfs = list.filter(a => a.type === "pdf");
  return el("div", { className: "rv-files" },
    ...pdfs.map(a => el("a", { className: "file rv-file", href: signed[a.path] || "#", target: "_blank", rel: "noopener noreferrer", onclick: e => { e.stopPropagation(); if (!signed[a.path]) { e.preventDefault(); toast("Still loading the file. Try again in a moment."); } } },
      el("span", { className: "ficon" }, icon("c-file")), el("span", { className: "fmeta" }, el("b", { textContent: a.name }), el("small", { textContent: "PDF · " + sizeText(a.size || 0) + " · Tap to open" })))),
    imgs.length ? el("div", { className: "rv-imgs" }, ...imgs.map(a => el("img", { className: "rv-img", src: signed[a.path], alt: a.name, loading: "lazy", decoding: "async", title: a.name,
      onclick: () => { viewer.firstChild.src = signed[a.path]; viewer.hidden = false; } }))) : null);
}

function sectionCard(sec) {
  const rows = countsFor(sec.id), mine = rows.find(r => r.uid === me), isOpen = openSections.has(sec.id);
  const d = el("details", { className: "rv-sec", open: isOpen });
  d.append(el("summary", {},
    el("span", { className: "rv-title", textContent: sec.title }),
    el("span", { className: "rv-meta" },
      mine ? el("span", { className: "rv-you", textContent: "You: " + mine.views + "×" }) : el("span", { className: "rv-new", textContent: "Not reviewed yet" }),
      el("span", { className: "rv-count", textContent: rows.length + (rows.length === 1 ? " reviewer" : " reviewers") })),
    icon("c-chev", "ic chev")));
  const inner = el("div", { className: "rv-body" });
  inner.append(el("div", { className: "rv-text", textContent: sec.body || (sec.attachments?.length ? "" : "No content yet.") }), attachmentList(sec));
  if (isAdmin()) inner.append(el("div", { className: "rv-actions" },
    el("button", { type: "button", textContent: "Edit", onclick: () => openSectionDialog(sec) }),
    el("button", { type: "button", className: "danger", textContent: "Delete", onclick: () => removeSection(sec).catch(() => {}) })));
  inner.append(el("div", { className: "rv-who" }, el("b", { textContent: "Who reviewed this" }),
    ...(rows.length ? rows.map(r => el("div", { className: "rv-row" }, avatar(nameOf(r.uid), r.uid),
      el("span", { textContent: nameOf(r.uid) + " reviewed this section " + times(r.views) })))
      : [el("small", { textContent: "Nobody yet. Be the first." })])));
  inner.append(commentsBlock(sec));
  d.append(inner);
  d.addEventListener("toggle", () => {
    if (d.open && !openSections.has(sec.id)) { openSections.add(sec.id); countReview(sec); }
    else if (!d.open) openSections.delete(sec.id);
  });
  return d;
}

function renderReview() {
  if (!isReview(topic)) return;
  const cfg = REVIEW[topic];
  if (!hasReview) {
    reviewBox.replaceChildren(el("div", { className: "rv-intro" }, el("b", { textContent: cfg.title }),
      el("p", { textContent: "This section needs a one-time database update. Run supabase/review-sections.sql in the Supabase SQL editor, then reload." })));
    return;
  }
  // Rebuild only when something visible changed, so an open drop-down is never closed by a background refresh.
  const sig = JSON.stringify([topic, isAdmin(), sections.map(x => [x.id, x.title, x.body, x.updated_at, (x.attachments || []).map(a => !!signed[a.path])]),
    reviewViews.map(v => [v.section_id, v.uid, v.views]), reviewComments.map(c => [c.id, c.body]), commentReacts.map(r => [r.comment_id, r.uid, r.emoji]), members.map(x => x.name), [...openSections]]);
  if (sig === reviewSig) return;
  reviewSig = sig;
  const myTotal = reviewViews.filter(v => v.uid === me && sections.some(x => x.id === v.section_id)).reduce((n, v) => n + v.views, 0);
  const totals = new Map();
  for (const v of reviewViews) if (sections.some(x => x.id === v.section_id)) totals.set(v.uid, (totals.get(v.uid) || 0) + v.views);
  const board = [...totals].sort((a, b) => b[1] - a[1]);
  const kids = [
    el("div", { className: "rv-intro" },
      el("b", { textContent: cfg.icon + " " + cfg.title }), el("p", { textContent: cfg.blurb }),
      el("div", { className: "rv-bonus" }, el("span", { textContent: "🎁" }),
        el("span", {}, el("b", { textContent: "Mystery bonus on " + BONUS_DATE }), " for people who review. Every time you open a subsection it counts as a review.")),
      sections.length ? el("small", { className: "rv-mine", textContent: "Your reviews in this section: " + myTotal }) : null),
    isAdmin() && el("button", { type: "button", className: "rv-addbtn", onclick: () => openSectionDialog(null) }, icon("i-plus"), "Add subsection"),
    ...(sections.length ? sections.map(sectionCard) : [el("small", { className: "time", textContent: isAdmin() ? "No subsections yet. Add the first one above." : "No subsections yet. An admin will add them here." })]),
    board.length && el("details", { className: "rv-board" }, el("summary", { textContent: "Review totals · " + board.length + (board.length === 1 ? " person" : " people") }),
      ...board.map(([uid, n], i) => el("div", { className: "rv-row" }, el("span", { className: "rank", textContent: i + 1 }), avatar(nameOf(uid), uid),
        el("span", { textContent: nameOf(uid) + " · " + times(n) }))))];
  const scroll = reviewBox.scrollTop, a = document.activeElement, keep = a && reviewBox.contains(a) && a.dataset.cid ? [a.dataset.cid, a.selectionStart, a.selectionEnd] : null;
  reviewBox.replaceChildren(...kids.filter(Boolean));
  reviewBox.scrollTop = scroll;
  if (keep) { const n = reviewBox.querySelector('[data-cid="' + keep[0] + '"]'); if (n) { n.focus({ preventScroll: true }); n.setSelectionRange(keep[1], keep[2]); } } // typing isn't interrupted by a live update
}


/* ---------- Comments + reactions on each SOP subsection ---------- */
const commentDrafts = {};
const reactionsOn = id => commentReacts.filter(r => r.comment_id === id);
$("review").addEventListener("scroll", () => { panel.hidden = true; }, { passive: true });

async function postComment(sec, input, btn) {
  const body = input.value.trim();
  if (!body) return;
  btn.disabled = true;
  try {
    await ok(db.rpc("add_review_comment", { p_section: sec.id, p_body: body }));
    commentDrafts[sec.id] = ""; input.value = "";
    reviewSig = ""; ping(); await refresh();
  } catch (e) {} finally { btn.disabled = false; }
}
async function deleteComment(c) {
  if (!(await ask("Delete this comment?", "It will be removed for everyone.", "Delete"))) return;
  await ok(db.rpc("delete_review_comment", { p_id: c.id }));
  reviewComments = reviewComments.filter(x => x.id !== c.id); reviewSig = ""; renderReview(); ping();
}
async function reactToComment(c, emoji) {
  const old = commentReacts.find(r => r.comment_id === c.id && r.uid === me);
  commentReacts = commentReacts.filter(r => r !== old);
  const remove = old?.emoji === emoji;
  if (!remove) commentReacts.push({ comment_id: c.id, uid: me, room, emoji });
  reviewSig = ""; renderReview();
  try { await ok(db.rpc("set_comment_reaction", { p_comment: c.id, p_emoji: remove ? null : emoji })); }
  catch (e) { await refresh(); } finally { ping(); }
}
function pickReaction(c, anchor) {
  panel.replaceChildren(el("div", {}, ...FACES.map(([e, label]) => el("button", { type: "button", textContent: e, title: label, ariaLabel: label,
    onclick: () => { panel.hidden = true; reactToComment(c, e).catch(() => {}); } }))));
  panel.hidden = false;
  const r = anchor.getBoundingClientRect();
  panel.style.top = Math.max(8, Math.min(r.top - panel.offsetHeight - 6, innerHeight - panel.offsetHeight - 8)) + "px";
  panel.style.left = Math.max(8, Math.min(r.left, innerWidth - panel.offsetWidth - 8)) + "px";
}
function commentNode(c) {
  const rs = reactionsOn(c.id), mineR = rs.find(r => r.uid === me)?.emoji;
  const groups = FACES.map(([e, label]) => [e, label, rs.filter(r => r.emoji === e)]).filter(g => g[2].length);
  const when = new Date(c.created_at).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const who = nameOf(c.uid);
  const node = el("div", { className: "rc" }, avatar(who, c.uid),
    el("div", { className: "rc-main" },
      el("div", { className: "rc-head" }, el("b", { textContent: who }), admins.includes(c.uid) && el("span", { className: "rc-admin", textContent: "admin" }), el("small", { textContent: when })),
      el("div", { className: "rc-text" }, ...richText(c.body)),
      el("div", { className: "rc-bar" },
        ...groups.map(([e, label, list]) => el("button", { type: "button", className: "rc-chip" + (mineR === e ? " mine" : ""), textContent: e + " " + list.length,
          title: label + ": " + list.map(r => nameOf(r.uid)).join(", "), onclick: () => reactToComment(c, e).catch(() => {}) })),
        el("button", { type: "button", className: "rc-add", title: "React", ariaLabel: "React to this comment", onclick: ev => pickReaction(c, ev.currentTarget) }, icon("c-smile")),
        (c.uid === me || isAdmin()) && el("button", { type: "button", className: "rc-del", title: "Delete comment", ariaLabel: "Delete comment", onclick: () => deleteComment(c).catch(() => {}) }, icon("c-trash")))));
  node.dataset.comment = c.id;
  return node;
}
// "Makru commented on …  View it now" in General lands here: open SOP files, open that subsection, scroll to the comment.
async function openComment(id) {
  let c = reviewComments.find(x => x.id === id);
  if (!c) c = (await db.from("review_comments").select("*").eq("id", id).maybeSingle()).data;
  if (!c) return toast("That comment was deleted.");
  closeFind();
  openSections.add(c.section_id);   // opened from a link: shown, but not counted as a review
  if (topic !== SOP_TOPIC) { topic = SOP_TOPIC; document.body.classList.add("chat"); }
  reviewSig = ""; loadingTopic = null;
  await refresh();
  const node = reviewBox.querySelector('[data-comment="' + id + '"]');
  if (!node) return toast("That comment was deleted.");
  node.scrollIntoView({ block: "center", behavior: "auto" });
  node.classList.add("flash");
  setTimeout(() => node.classList.remove("flash"), 2200);
}
function commentsBlock(sec) {
  const list = reviewComments.filter(c => c.section_id === sec.id);
  const input = el("textarea", { rows: 1, maxLength: 1000, placeholder: "Write a comment…", ariaLabel: "Write a comment", enterKeyHint: "send", value: commentDrafts[sec.id] || "" });
  input.dataset.cid = sec.id;
  const send = el("button", { type: "button", className: "rc-send", ariaLabel: "Post comment", title: "Post comment", onclick: () => postComment(sec, input, send) }, icon("i-send"));
  const grow = () => { input.style.height = "auto"; input.style.height = Math.min(input.scrollHeight, 140) + "px"; };
  input.oninput = () => { commentDrafts[sec.id] = input.value; grow(); };
  input.onkeydown = e => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); postComment(sec, input, send); } };
  requestAnimationFrame(grow);
  return el("div", { className: "rv-comments" }, el("b", { textContent: "Comments" + (list.length ? " · " + list.length : "") }),
    ...(list.length ? list.map(commentNode) : [el("small", { textContent: "No comments yet. Share a tip or ask a question." })]),
    el("div", { className: "rc-compose" }, input, send));
}
