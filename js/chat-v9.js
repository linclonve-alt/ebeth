const db = supabase.createClient("https://xhkgmiulwqelefrcqmcl.supabase.co", "sb_publishable_fgBaaQH4_Hh9kQ_0Aau8yg_7gMMlR8t");
const $ = id => document.getElementById(id);
const url = new URL(location.href);
// Use the invite link's room, else the last room opened on this device, else a new one.
let room = url.searchParams.get("room");
try { room = room || localStorage.getItem("chatRoom"); } catch (e) {}
room = room || crypto.randomUUID();
try { localStorage.setItem("chatRoom", room); } catch (e) {}
url.searchParams.set("room", room); history.replaceState(null, "", url);
let me, myName, topic = room, members = [], msgs = [], cursors = [], seq = 0, timer, channel;
const signed = {};

function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.filter(Boolean));
  return e;
}
function toast(t) { $("toast").textContent = t; $("toast").hidden = false; setTimeout(() => $("toast").hidden = true, 5000); }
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
  const f = { schema: "public", filter: "room=eq." + room };
  channel = db.channel("room:" + room, { config: { presence: { key: me } } });
  for (const table of ["messages", "topics", "members", "cursors", "reactions"].slice(0, 4))
    for (const event of ["INSERT", "UPDATE"]) channel.on("postgres_changes", { ...f, table, event }, later);
  channel.on("postgres_changes", { schema: "public", table: "messages", event: "DELETE" }, later)
    .on("broadcast", { event: "changed" }, later)
    .on("presence", { event: "sync" }, () => {
      const people = Object.values(channel.presenceState()).map(p => p[0].name);
      $("count").textContent = people.length;
      $("online").replaceChildren(...people.map(n => el("div", { className: "person" }, avatar(n), el("small", { textContent: n }))));
      $("sub").textContent = people.length + " online";
    })
    .subscribe(status => { if (status === "SUBSCRIBED") { channel.track({ name: myName }); later(); } });
  refresh();
}
// Tell everyone else in the room to reload, without waiting on database events.
function ping() { channel?.send({ type: "broadcast", event: "changed", payload: {} }); later(); }
setInterval(() => { if (me && !document.hidden) later(); }, 20000);
function later() { clearTimeout(timer); timer = setTimeout(refresh, 200); }

async function refresh() {
  const n = ++seq, t = topic;
  const from = table => db.from(table).select("*").eq("room", room);
  const [tp, mb, cs, ms, pins, last] = await Promise.all([
    ok(from("topics").order("created_at")), ok(from("members")), ok(from("cursors")),
    ok(from("messages").eq("topic", t).order("created_at", { ascending: false }).limit(200)),
    ok(from("messages").eq("topic", t).eq("pinned", true).order("created_at")),
    ok(from("messages").order("created_at", { ascending: false }).limit(1))]);
  const rx = await db.from("reactions").select("*").eq("room", room);
  const paths = ms.map(m => m.image).filter(p => p && !signed[p]);
  if (paths.length) for (const s of await ok(db.storage.from("chat").createSignedUrls(paths, 86400))) signed[s.path] = s.signedUrl;
  if (n !== seq) return;
  reactions = rx.data || []; members = mb; cursors = cs; msgs = ms.reverse();
  $("topics").replaceChildren(...tp.map(x => el("button", { className: x.id === topic ? "on" : "", onclick: () => { topic = x.id; document.body.classList.add("chat"); $("list").scrollTop = 1e9; refresh(); } }, el("span", { className: "av", textContent: "#" }), el("span", { textContent: x.name }))));
  $("title").textContent = "# " + (tp.find(x => x.id === topic)?.name || "General");
  $("pins").replaceChildren(...pins.map(p => el("div", { textContent: "📌 " + p.name + ": " + (p.body || "Photo"), onclick: () => $(p.id)?.scrollIntoView({ block: "center" }) })));
  render();
  markRead(last[0]);
}

function receipt(m) {
  const after = v => v && Date.parse(v) >= Date.parse(m.created_at);
  const nameOf = id => members.find(x => x.uid === id)?.name || "Someone";
  const seen = cursors.filter(c => c.topic === m.topic && c.uid !== me && after(c.seen_at)).map(c => nameOf(c.uid));
  if (seen.length) return "✓✓ Seen by " + seen.join(", ");
  const got = members.filter(x => x.uid !== me && after(x.delivered_at)).map(x => x.name);
  return got.length ? "✓✓ Delivered to " + got.join(", ") : "✓ Sent";
}

let openId, reactions = [], held = false;
const pending = new Map(), nodes = new Map();
const FACES = [["👍", "Like"], ["😂", "Laugh"], ["😢", "Sad"], ["😡", "Angry"], ["❤️", "Heart"]];
function avatar(n) {
  const a = el("span", { className: "av", textContent: [...n][0].toUpperCase() });
  a.style.background = `hsl(${[...n].reduce((h, c) => h + c.codePointAt(0) * 37, 0) % 360} 55% 45%)`;
  return a;
}
const panel = el("div", { className: "react-panel", hidden: true });
const viewer = el("div", { className: "viewer", hidden: true }, el("img", { alt: "Photo" }), el("button", { textContent: "✕", ariaLabel: "Close photo" }));
document.body.append(panel, viewer);
viewer.onclick = e => { if (e.target.tagName !== "IMG") viewer.hidden = true; };
document.addEventListener("keydown", e => { if (e.key === "Escape") viewer.hidden = panel.hidden = true; });
document.addEventListener("pointerdown", e => { held = false; if (!panel.contains(e.target)) panel.hidden = true; });
$("list").addEventListener("scroll", () => panel.hidden = true);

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
const snippet = m => (m.body || "📷 Photo").slice(0, 80);
function startReply(m) {
  replying = m;
  replyBar.replaceChildren(el("div", {}, el("b", { textContent: "Replying to " + (m.uid === me ? "yourself" : nameFor(m)) }), el("small", { textContent: snippet(m) })),
    el("button", { textContent: "✕", ariaLabel: "Cancel reply", onclick: cancelReply }));
  replyBar.hidden = false;
  $("text").focus();
}
function cancelReply() { replying = null; replyBar.hidden = true; }
function jumpTo(id) {
  const row = $(id);
  if (!row) return;
  row.scrollIntoView({ block: "center", behavior: "smooth" });
  row.classList.add("flash");
  setTimeout(() => row.classList.remove("flash"), 1200);
}
function showPanel(m, bubble) {
  const item = (text, label, fn) => el("button", { textContent: text, title: label, ariaLabel: label, onclick: () => { panel.hidden = true; fn(); } });
  panel.replaceChildren(
    el("div", {}, ...FACES.map(([e, label]) => item(e, label, () => react(m, e)))),
    el("div", { className: "more" },
      item("↩ Reply", "Reply", () => startReply(m)),
      item(m.pinned ? "Unpin" : "📌 Pin", "Pin", async () => { await ok(db.from("messages").update({ pinned: !m.pinned }).eq("id", m.id)); ping(); }),
      m.uid === me && item("Unsend for everyone", "Unsend", () => unsend(m))));
  panel.hidden = false;
  const r = bubble.getBoundingClientRect();
  panel.style.top = Math.max(8, r.top - panel.offsetHeight - 6) + "px";
  panel.style.left = Math.max(8, Math.min(r.left, innerWidth - panel.offsetWidth - 8)) + "px";
  navigator.vibrate?.(15);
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

function render() {
  if (replying && replying.topic !== topic) cancelReply();
  const list = $("list"), bottom = list.scrollHeight - list.scrollTop - list.clientHeight < 80, top = list.scrollTop;
  const all = [...msgs, ...[...pending.values()].filter(p => p.topic === topic && !msgs.some(m => m.id === p.id))];
  const shown = all;
  const lastMine = shown.findLast(m => m.uid === me);
  const stick = () => { if (bottom) list.scrollTop = list.scrollHeight; };
  let prev;
  const rows = shown.flatMap(m => {
    const mine = m.uid === me, at = new Date(m.created_at), who = members.find(x => x.uid === m.uid)?.name || m.name;
    const gap = !prev || at - new Date(prev.created_at) > 900000, first = gap || prev.uid !== m.uid;
    prev = m;
    const when = at.toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    const sending = pending.has(m.id) && !msgs.some(x => x.id === m.id);
    const info = sending ? "Sending…" : mine ? receipt(m) + " · " + when : when;
    const mineR = reactions.filter(r => r.message_id === m.id);
    const original = m.reply_to && all.find(x => x.id === m.reply_to);
    const quote = m.reply_to ? (original ? nameFor(original) + ": " + snippet(original) : "Original message unavailable") : "";
    const sig = JSON.stringify([quote, m.body, m.pinned, who, first, gap, m === lastMine, m.id === openId, info, mineR.map(r => r.emoji + r.uid), signed[m.image]]);
    let node = nodes.get(m.id);
    if (node?.sig !== sig) {
      const content = holdable(el("div", { className: "content" },
        m.image && el("img", { className: "photo", src: signed[m.image], alt: "Shared photo", draggable: false, onload: stick, onclick: e => { e.stopPropagation(); if (held) return; viewer.firstChild.src = signed[m.image]; viewer.hidden = false; } }),
        m.body && el("div", { className: "bubble", textContent: m.body })), m);
      const tool = (icon, label, fn) => el("button", { textContent: icon, title: label, ariaLabel: label, onclick: e => { e.stopPropagation(); fn(); } });
      const line = el("div", { className: "line" }, content,
        !sending && el("div", { className: "tools" }, tool("😊", "React", () => showPanel(m, content)), tool("↩", "Reply", () => startReply(m))));
      const faces = [...new Set(mineR.map(r => r.emoji))].join("");
      const row = el("div", { id: m.id, className: ["msg", mine && "me", first && "first", m === lastMine && "last", m.id === openId && "open", sending && "sending", !node && "enter"].filter(Boolean).join(" "),
        onclick: () => { if (held) return; openId = openId === m.id ? null : m.id; render(); },
        onanimationend: e => e.currentTarget.classList.remove("enter") },
        first && !mine ? avatar(who) : el("span", { className: "gap" }),
        el("div", { className: "col" },
          first && !mine && el("small", { textContent: who }),
          m.pinned && el("span", { className: "tag", textContent: "📌 Pinned" }),
          quote && el("button", { className: "quote", textContent: "↩ " + quote, onclick: e => { e.stopPropagation(); jumpTo(m.reply_to); } }),
          line,
          faces && el("button", { className: "reacts", textContent: faces + " " + mineR.length, title: mineR.map(r => r.emoji + " " + (members.find(x => x.uid === r.uid)?.name || "Someone")).join(", "), onclick: e => { e.stopPropagation(); showPanel(m, content); } }),
          el("small", { className: "meta", textContent: info })));
      node = { sig, row, time: gap && el("small", { className: "time", textContent: when }) };
      nodes.set(m.id, node);
    }
    return node.time ? [node.time, node.row] : [node.row];
  });
  if (!rows.length) rows.push(el("small", { className: "time", textContent: "No messages here yet. Post the first clue." }));
  // Only touch what changed, so photos and scrolling don't flicker.
  rows.forEach((row, i) => { if (list.children[i] !== row) list.insertBefore(row, list.children[i] || null); });
  while (list.children.length > rows.length) list.lastChild.remove();
  list.scrollTop = bottom ? list.scrollHeight : top;
}

async function markRead(newest) {
  const mine = members.find(x => x.uid === me);
  if (newest && !(Date.parse(mine?.delivered_at) >= Date.parse(newest.created_at)))
    await ok(db.from("members").upsert({ room, uid: me, name: myName, delivered_at: newest.created_at }, { onConflict: "room,uid" })), ping();
  const latest = msgs.at(-1), cur = cursors.find(c => c.uid === me && c.topic === topic);
  if (latest && latest.topic === topic && !document.hidden && $("list").offsetParent && !$("settings").open && !(Date.parse(cur?.seen_at) >= Date.parse(latest.created_at)))
    await ok(db.from("cursors").upsert({ room, topic, uid: me, seen_at: latest.created_at }, { onConflict: "topic,uid" })), ping();
}

let joinError = "", step = "starting";
async function post(extra, work) {
  if (!me) { const why = joinError || "Still signing in. Try again in a moment."; toast(why); throw new Error(why); }
  const row = { id: crypto.randomUUID(), room, topic, name: myName, ...(replying && { reply_to: replying.id }), ...extra };
  const answered = replying;
  cancelReply();
  pending.set(row.id, { ...row, uid: me, created_at: new Date().toISOString() });
  render(); $("list").scrollTop = $("list").scrollHeight;
  try {
    if (work) await work();
    await ok(db.from("messages").insert(row));
  } catch (e) { pending.delete(row.id); nodes.delete(row.id); if (answered) startReply(answered); render(); throw e; }
  ping();
}
async function send() {
  const body = $("text").value.trim();
  if (!body) return;
  $("text").value = "";
  try { await post({ body }); } catch { $("text").value = body; }
}
async function unsend(m) {
  if (!confirm("Delete this for everyone?")) return;
  if (m.image) await ok(db.storage.from("chat").remove([m.image]));
  await ok(db.from("messages").delete().eq("id", m.id));
  pending.delete(m.id); msgs = msgs.filter(x => x.id !== m.id); render(); ping();
}

$("send").onclick = send;
$("back").onclick = () => document.body.classList.remove("chat");
$("text").onkeydown = e => { if (e.key === "Enter" && !e.isComposing) send(); };
$("pic").onclick = () => $("file").click();
$("file").onchange = async () => {
  const file = $("file").files[0];
  $("file").value = "";
  if (!file) return;
  if (file.size > 10e6) return toast("Choose a photo under 10 MB.");
  const path = `${room}/${me}/${crypto.randomUUID()}.${file.name.split(".").pop()}`;
  signed[path] = URL.createObjectURL(file);
  const body = $("text").value.trim() || null;
  $("text").value = "";
  try { await post({ image: path, body }, () => ok(db.storage.from("chat").upload(path, file))); }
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
document.onvisibilitychange = () => { if (!document.hidden && me) later(); };
$("settings").onclose = later;

// First visit goes to the name page, keeping the invite room.
let needsName = false;
try {
  myName = localStorage.getItem("chatName");
  needsName = !myName;
  if (needsName) location.replace("name.html?room=" + encodeURIComponent(room));
} catch (e) {}
myName = myName || "Member " + Math.floor(1000 + Math.random() * 9000);
const nameInput = el("input", { value: myName, maxLength: 30, ariaLabel: "Your name", placeholder: "Your name" });
$("online").before(el("h2", { textContent: "Your name (tap to change)" }), nameInput);
nameInput.onchange = async () => {
  myName = nameInput.value.trim() || myName;
  nameInput.value = myName;
  try { localStorage.setItem("chatName", myName); } catch (e) {}
  if (!me) return;
  await ok(db.from("members").upsert({ room, uid: me, name: myName }, { onConflict: "room,uid" }));
  channel.track({ name: myName });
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
