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

for (const t of ["Evidence", "Suspect", "Witness", "Theory", "Timeline"]) { $("tag").append(el("option", { textContent: t })); $("filter").append(el("option", { textContent: t })); }
for (const e of "😀 😂 😊 😍 🤔 🧐 😮 😱 😢 😡 👍 👎 👏 🙏 💪 👀 🔥 ❤️ ✅ ❌ ❓ ❗ 🔍 🕵️ 🔪 🩸 👣 📌 📸 🗺️ ⏰ 🚨".split(" "))
  $("emojis").append(el("button", { textContent: e, onclick: () => { $("text").value += e; $("text").focus(); } }));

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
  const f = { schema: "public", filter: "room=eq." + room };
  channel = db.channel("room:" + room, { config: { presence: { key: me } } });
  for (const table of ["messages", "topics", "members", "cursors"])
    for (const event of ["INSERT", "UPDATE"]) channel.on("postgres_changes", { ...f, table, event }, later);
  channel.on("postgres_changes", { schema: "public", table: "messages", event: "DELETE" }, later)
    .on("presence", { event: "sync" }, () => {
      const people = Object.values(channel.presenceState()).map(p => p[0].name);
      $("count").textContent = people.length;
      $("online").replaceChildren(...people.map(n => el("div", { className: "person" }, avatar(n), el("small", { textContent: n }))));
      $("sub").textContent = people.length + " online";
    })
    .subscribe(status => { if (status === "SUBSCRIBED") { channel.track({ name: myName }); later(); } });
  refresh();
}
function later() { clearTimeout(timer); timer = setTimeout(refresh, 200); }

async function refresh() {
  const n = ++seq, t = topic;
  const from = table => db.from(table).select("*").eq("room", room);
  const [tp, mb, cs, ms, pins, last] = await Promise.all([
    ok(from("topics").order("created_at")), ok(from("members")), ok(from("cursors")),
    ok(from("messages").eq("topic", t).order("created_at", { ascending: false }).limit(200)),
    ok(from("messages").eq("topic", t).eq("pinned", true).order("created_at")),
    ok(from("messages").order("created_at", { ascending: false }).limit(1))]);
  const paths = ms.map(m => m.image).filter(p => p && !signed[p]);
  if (paths.length) for (const s of await ok(db.storage.from("chat").createSignedUrls(paths, 86400))) signed[s.path] = s.signedUrl;
  if (n !== seq) return;
  members = mb; cursors = cs; msgs = ms.reverse();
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

let openId;
function avatar(n) {
  const a = el("span", { className: "av", textContent: [...n][0].toUpperCase() });
  a.style.background = `hsl(${[...n].reduce((h, c) => h + c.codePointAt(0) * 37, 0) % 360} 55% 45%)`;
  return a;
}
function render() {
  const list = $("list"), bottom = list.scrollHeight - list.scrollTop - list.clientHeight < 80, top = list.scrollTop;
  const shown = msgs.filter(m => !$("filter").value || m.tag === $("filter").value);
  const lastMine = shown.findLast(m => m.uid === me);
  let prev;
  list.replaceChildren(...shown.flatMap(m => {
    const mine = m.uid === me, at = new Date(m.created_at), who = members.find(x => x.uid === m.uid)?.name || m.name;
    const gap = !prev || at - new Date(prev.created_at) > 900000, first = gap || prev.uid !== m.uid;
    prev = m;
    const when = at.toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    const row = el("div", { id: m.id, className: ["msg", mine && "me", first && "first", m === lastMine && "last", m.id === openId && "open"].filter(Boolean).join(" "),
      onclick: () => { openId = openId === m.id ? null : m.id; render(); } },
      first && !mine ? avatar(who) : el("span", { className: "gap" }),
      el("div", { className: "col" },
        first && !mine && el("small", { textContent: who }),
        (m.tag || m.pinned) && el("span", { className: "tag", textContent: [m.pinned && "📌", m.tag].filter(Boolean).join(" ") }),
        m.image && el("img", { className: "photo", src: signed[m.image], alt: "Shared photo", onclick: e => { e.stopPropagation(); open(signed[m.image]); } }),
        m.body && el("div", { className: "bubble", textContent: m.body }),
        el("div", { className: "acts" },
          el("button", { textContent: m.pinned ? "Unpin" : "Pin", onclick: async e => { e.stopPropagation(); await ok(db.from("messages").update({ pinned: !m.pinned }).eq("id", m.id)); later(); } }),
          mine && el("button", { textContent: "Unsend for everyone", onclick: e => { e.stopPropagation(); unsend(m); } })),
        el("small", { className: "meta", textContent: mine ? receipt(m) + " · " + when : when })));
    return gap ? [el("small", { className: "time", textContent: when }), row] : [row];
  }));
  if (!shown.length) list.append(el("small", { className: "time", textContent: "No messages here yet. Post the first clue." }));
  list.scrollTop = bottom ? list.scrollHeight : top;
}

async function markRead(newest) {
  const mine = members.find(x => x.uid === me);
  if (newest && !(Date.parse(mine?.delivered_at) >= Date.parse(newest.created_at)))
    await ok(db.from("members").upsert({ room, uid: me, name: myName, delivered_at: newest.created_at }, { onConflict: "room,uid" }));
  const latest = msgs.at(-1), cur = cursors.find(c => c.uid === me && c.topic === topic);
  if (latest && latest.topic === topic && !document.hidden && $("list").offsetParent && !$("filter").value && !$("settings").open && !(Date.parse(cur?.seen_at) >= Date.parse(latest.created_at)))
    await ok(db.from("cursors").upsert({ room, topic, uid: me, seen_at: latest.created_at }, { onConflict: "topic,uid" }));
}

let joinError = "", step = "starting";
async function post(extra) {
  if (!me) {
    const why = joinError || "Not signed in yet. Stuck at: " + step;
    alert(why);
    throw new Error(why);
  }
  await ok(db.from("messages").insert({ room, topic, name: myName, tag: $("tag").value || null, ...extra }));
  later();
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
  later();
}

$("send").onclick = send;
$("back").onclick = () => document.body.classList.remove("chat");
$("text").onkeydown = e => { if (e.key === "Enter" && !e.isComposing) send(); };
$("emo").onclick = () => $("emojis").hidden = !$("emojis").hidden;
$("pic").onclick = () => $("file").click();
$("file").onchange = async () => {
  const file = $("file").files[0];
  $("file").value = "";
  if (!file) return;
  if (file.size > 10e6) return toast("Choose a photo under 10 MB.");
  toast("Uploading photo…");
  const path = `${room}/${me}/${crypto.randomUUID()}.${file.name.split(".").pop()}`;
  await ok(db.storage.from("chat").upload(path, file));
  await post({ image: path, body: $("text").value.trim() || null });
  $("text").value = "";
};
$("newTopic").onsubmit = async e => {
  e.preventDefault();
  const name = $("topicName").value.trim();
  if (!name) return;
  const row = await ok(db.from("topics").insert({ room, name }).select().single());
  topic = row.id; $("topicName").value = ""; refresh();
};
$("filter").onchange = () => { render(); later(); };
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
  later();
};
$("rename").onclick = () => { location.href = "name.html?room=" + encodeURIComponent(room); };
$("sub").textContent = "Signing in…";
setTimeout(() => { if (!me && !joinError) $("sub").textContent = "Stuck at: " + step; }, 12000);
if (!needsName) start().catch(err => {
  joinError = "Could not sign in: " + [err.status, err.code, err.message].filter(Boolean).join(" ");
  $("sub").textContent = joinError;
  $("sub").style.whiteSpace = "normal";
});
