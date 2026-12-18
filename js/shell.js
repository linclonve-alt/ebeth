/* Shared shell: icon sprite, skip link, top navigation and theme toggle.
   Loaded as the first element inside <body> on every page, so the bar is
   there before anything else paints.  Set <body data-nav="screen|notes|counter|home">. */
(function () {
  var current = document.body.getAttribute("data-nav") || "home";

  var sprite =
    '<svg width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false"><defs>' +
    '<symbol id="i-home" viewBox="0 0 24 24"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V9.5"/></symbol>' +
    '<symbol id="i-screen" viewBox="0 0 24 24"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/><path d="m9.5 11 2.5-2.5 2.5 2.5M12 8.5V13"/></symbol>' +
    '<symbol id="i-notes" viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/></symbol>' +
    '<symbol id="i-chat" viewBox="0 0 24 24"><path d="M21 12a8.5 8.5 0 0 1-12.4 7.5L3 21l1.5-5.4A8.5 8.5 0 1 1 21 12z"/></symbol>' +
    '<symbol id="i-sun" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></symbol>' +
    '<symbol id="i-moon" viewBox="0 0 24 24"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></symbol>' +
    '<symbol id="i-arrow" viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></symbol>' +
    '<symbol id="i-mic" viewBox="0 0 24 24"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v4"/></symbol>' +
    '<symbol id="i-mic-off" viewBox="0 0 24 24"><path d="m2 2 20 20"/><path d="M9 9v2a3 3 0 0 0 5.1 2.1M15 9.3V5a3 3 0 0 0-5.7-1.3"/><path d="M5 11a7 7 0 0 0 11.4 5.4M19 11a7 7 0 0 1-.7 3M12 18v4"/></symbol>' +
    '<symbol id="i-volume" viewBox="0 0 24 24"><path d="M11 5 6 9H3v6h3l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/></symbol>' +
    '<symbol id="i-volume-off" viewBox="0 0 24 24"><path d="M11 5 6 9H3v6h3l5 4V5z"/><path d="m22 9-6 6M16 9l6 6"/></symbol>' +
    '<symbol id="i-bell" viewBox="0 0 24 24"><path d="M18 9a6 6 0 0 0-12 0c0 6-2.5 8-2.5 8h17S18 15 18 9z"/><path d="M10 21h4"/></symbol>' +
    '<symbol id="i-like" viewBox="0 0 24 24"><path d="M7 10v11H4a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1z"/><path d="M7 10l4-7a2.5 2.5 0 0 1 3 2.9L13 9h6a2 2 0 0 1 2 2.4l-1.5 8A2 2 0 0 1 17.5 21H7"/></symbol>' +
    '<symbol id="i-maximize" viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></symbol>' +
    '<symbol id="i-zoom" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4M8 11h6M11 8v6"/></symbol>' +
    '<symbol id="i-pip" viewBox="0 0 24 24"><rect x="2" y="4" width="20" height="16" rx="2"/><rect x="12" y="12" width="7" height="5" rx="1"/></symbol>' +
    '<symbol id="i-link" viewBox="0 0 24 24"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></symbol>' +
    '<symbol id="i-stop" viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="2"/></symbol>' +
    '<symbol id="i-logout" viewBox="0 0 24 24"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/></symbol>' +
    '<symbol id="i-plus" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></symbol>' +
    '<symbol id="i-pen" viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16v4z"/><path d="m13.5 6.5 4 4"/></symbol>' +
    '<symbol id="i-send" viewBox="0 0 24 24"><path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4z"/></symbol>' +
    '<symbol id="i-list" viewBox="0 0 24 24"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/></symbol>' +
    '</defs></svg>';

  var links = [
    { id: "home",      href: "index.html",     label: "Home",        icon: "home" },
    { id: "screen",    href: "screen.html",    label: "Screen room", icon: "screen" },
    { id: "notes",     href: "notes.html",     label: "Notepad",     icon: "notes" },
    { id: "counter",   href: "counter.html",   label: "Bell counter", icon: "bell" },
    { id: "chat",      href: "chat.html",      label: "Group chat",   icon: "chat" }
  ];

  var mark =
    '<svg class="brand-mark" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" fill="var(--accent)"/>' +
    '<g fill="var(--accent-ink)"><rect x="7" y="7" width="8" height="8" rx="2"/><rect x="17" y="7" width="8" height="8" rx="2" opacity=".6"/>' +
    '<rect x="7" y="17" width="8" height="8" rx="2" opacity=".6"/><rect x="17" y="17" width="8" height="8" rx="2" opacity=".85"/></g></svg>';

  var html =
    sprite +
    '<a class="skip" href="#main">Skip to content</a>' +
    '<nav class="site-nav" aria-label="Main">' +
      '<a class="brand" href="index.html" aria-label="Workdesk home">' + mark + '<span class="brand-name">Workdesk</span></a>' +
      '<div class="nav-links">' +
        links.map(function (l) {
          return '<a href="' + l.href + '"' + (l.id === current ? ' aria-current="page"' : "") + ' aria-label="' + l.label + '">' +
                 '<svg class="ic" aria-hidden="true"><use href="#i-' + l.icon + '"/></svg><span>' + l.label + "</span></a>";
        }).join("") +
      "</div>" +
      '<div class="nav-end">' +
        '<button class="icon-btn" id="themeBtn" type="button" aria-label="Toggle dark mode" title="Toggle dark mode">' +
          '<svg class="ic ic-moon" aria-hidden="true"><use href="#i-moon"/></svg><svg class="ic ic-sun" aria-hidden="true"><use href="#i-sun"/></svg>' +
        "</button>" +
      "</div>" +
    "</nav>";

  document.body.insertAdjacentHTML("afterbegin", html);

  document.getElementById("themeBtn").addEventListener("click", function () {
    var next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    try { localStorage.setItem("theme", next); } catch (e) {}
  });

  /* ---------- unread group chat messages: red number on the chat icon ---------- */
  var CHAT_URL = "https://xhkgmiulwqelefrcqmcl.supabase.co";
  var CHAT_KEY = "sb_publishable_fgBaaQH4_Hh9kQ_0Aau8yg_7gMMlR8t";
  var client, busy = false, again = false;

  function chatClient() {
    if (window.chatDb) return Promise.resolve(window.chatDb); // on the chat page
    if (client) return Promise.resolve(client);
    function make() { return (client = window.supabase.createClient(CHAT_URL, CHAT_KEY)); }
    if (window.supabase) return Promise.resolve(make());
    return new Promise(function (resolve, reject) {
      var s = document.createElement("script");
      s.src = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.57.4/dist/umd/supabase.js";
      s.onload = function () { resolve(make()); };
      s.onerror = function () { s.remove(); reject(new Error("offline")); };
      document.head.appendChild(s);
    });
  }

  window.getChatClient = chatClient; // the bell counter posts its status lines through this
  // Bell counter lines, recognised by their wording in case the database has no "system" column.
  var BELL_LINE = window.BELL_LINE = /^(?:🟢 .+ timed in|☕ .+ is on break|▶️ .+ is back from break|🔴 .+ timed out|🎯 .+ reached \d+ tasks|🎉 .+ reached the 600 task bonus|📘 .+ reviewed the SOP \d+ times? today|💬 .+ commented on “.+”)$/u;

  function showUnread(byTopic) {
    var total = Object.keys(byTopic).reduce(function (n, t) { return n + byTopic[t]; }, 0);
    var link = document.querySelector('.nav-links a[href="chat.html"]');
    var badge = link.querySelector(".nav-badge");
    if (!badge) { badge = document.createElement("b"); badge.className = "nav-badge"; link.appendChild(badge); }
    badge.textContent = total > 99 ? "99+" : total;
    badge.hidden = !total;
    link.setAttribute("aria-label", total ? "Group chat, " + total + " unread" : "Group chat");
    window.unreadByTopic = byTopic;
    window.dispatchEvent(new Event("unread"));
  }

  async function countUnread() {
    var room = localStorage.getItem("chatRoom");
    // Only for someone who has already joined the chat on this device; never signs anyone in.
    if (!room || !localStorage.getItem("chatName") || !localStorage.getItem("sb-xhkgmiulwqelefrcqmcl-auth-token")) return;
    var db = await chatClient();
    var session = (await db.auth.getSession()).data.session;
    if (!session) return;
    var me = session.user.id;
    var cursors = await db.from("cursors").select("topic,seen_at").eq("room", room).eq("uid", me);
    if (cursors.error) return;
    // Topics never opened on this device count from the first time the counter ran.
    var since = localStorage.getItem("chatSince:" + room);
    if (!since) localStorage.setItem("chatSince:" + room, (since = new Date().toISOString()));
    var seen = {}, floor = since;
    cursors.data.forEach(function (c) {
      if (!c.seen_at) return;
      seen[c.topic] = c.seen_at;
      if (Date.parse(c.seen_at) < Date.parse(floor)) floor = c.seen_at;
    });
    var last = await db.from("messages").select("id").eq("room", room).order("created_at", { ascending: false }).limit(1);
    var key = JSON.stringify([last.data, floor, seen]);
    if (!last.error && key === unreadKey && lastCount) return showUnread(lastCount);
    function newer(columns) {
      return db.from("messages").select(columns).eq("room", room).neq("uid", me).gt("created_at", floor)
        .order("created_at", { ascending: false }).limit(200);
    }
    var res = await newer("topic,created_at,body,system");
    if (res.error) res = await newer("topic,created_at,body"); // database without the newer columns
    if (res.error) return;
    var byTopic = {};
    res.data.forEach(function (m) {
      if (m.system || BELL_LINE.test(m.body) || Date.parse(m.created_at) <= Date.parse(seen[m.topic] || since)) return;
      byTopic[m.topic] = (byTopic[m.topic] || 0) + 1;
    });
    unreadKey = key; lastCount = byTopic;
    showUnread(byTopic);
  }

  var unreadKey, lastCount;
  window.refreshUnread = async function () {
    if (busy) { again = true; return; }
    busy = true;
    try { do { again = false; await countUnread(); } while (again); }
    catch (e) {} // offline or storage blocked: leave the badge as it is
    busy = false;
  };
  function tick() { if (!document.hidden) window.refreshUnread(); }
  window.addEventListener("load", tick);
  window.addEventListener("focus", tick);
  document.addEventListener("visibilitychange", tick);
  setInterval(tick, 60000);
})();
