/* Service worker for the group chat: shows push notifications when the page is closed or in the background. */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));

self.addEventListener("push", e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { body: e.data && e.data.text() }; }
  e.waitUntil((async () => {
    // If the chat is open and in front, the page already plays the sound. Don't show a second alert.
    const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    if (open.some(c => c.visibilityState === "visible" && c.focused)) return;
    await self.registration.showNotification(d.title || "New message", {
      body: d.body || "",
      tag: d.tag || "chat",          // same tag as the in-page alert, so they collapse into one
      icon: "apple-touch-icon.png",
      badge: "favicon-32.png",
      silent: false,                 // let the phone or computer play its notification sound
      data: { room: d.room, topic: d.topic }
    });
  })());
});

self.addEventListener("notificationclick", e => {
  e.notification.close();
  const { room, topic } = e.notification.data || {};
  const target = "chat.html" + (room ? "?room=" + encodeURIComponent(room) + (topic ? "&topic=" + encodeURIComponent(topic) : "") : "");
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const same = wins.find(c => room && c.url.includes("room=" + encodeURIComponent(room))) || wins.find(c => c.url.includes("chat.html"));
    if (same) { await same.focus(); same.postMessage({ type: "open-topic", topic }); return; }
    await self.clients.openWindow(target);
  })());
});
