// Sends a Web Push to every device in the room except the sender's, whenever a message is inserted.
// Called by a database trigger (see supabase/chat-admin-push.sql).
// Beta setup: the keys are written in this file on purpose so there are no secrets to configure.
// The private key stays here on the server. It must never go into chat.html or any file the site serves.
const VAPID_PUBLIC = "BHfVnLkfMewwrPy4j7ogoLrkda9Sv0OEPKM5aeJu4S7fJ4KT7mGWQsd4Amj973z9xZIbLK1JuCISAigoWMjLkHM";
const VAPID_PRIVATE = "PZWdMD6Xp7bP4IxZLtdEerOzibZK7IStpiQVivAzLLM";
const SHARED_SECRET = "ebeth-beta-push"; // must match the one in the SQL trigger
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
webpush.setVapidDetails(
  "mailto:admin@example.com",
  VAPID_PUBLIC,
  VAPID_PRIVATE,
);

Deno.serve(async (req) => {
  if (req.headers.get("x-webhook-secret") !== SHARED_SECRET) {
    return new Response("Forbidden", { status: 403 });
  }
  const { record } = await req.json().catch(() => ({}));
  if (!record?.id) return new Response("No record", { status: 400 });

  // Claim the message so a retried webhook can't notify twice. Read the real row, not the payload.
  const { data: msg } = await admin.from("messages").update({ push_sent: true })
    .eq("id", record.id).eq("push_sent", false).select("id,room,topic,uid,name,body,image,system").maybeSingle();
  if (!msg) return new Response("Already sent", { status: 200 });
  if (msg.system) return new Response("Status line, no push", { status: 200 });

  const [{ data: subs }, { data: topic }, { data: members }] = await Promise.all([
    admin.from("push_subscriptions").select("endpoint,p256dh,auth,uid").eq("room", msg.room).neq("uid", msg.uid),
    admin.from("topics").select("name").eq("id", msg.topic).maybeSingle(),
    admin.from("members").select("uid,name").eq("room", msg.room),
  ]);

  const who = members?.find((m) => m.uid === msg.uid)?.name || msg.name || "Someone";
  const where = msg.topic !== msg.room && topic?.name ? " · # " + topic.name : "";
  const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Same rule as the chat page: "@Name", "@everyone" or "@all" at a word boundary.
  const mentions = (uid: string) => {
    const name = members?.find((m) => m.uid === uid)?.name;
    return !!msg.body && new RegExp("@(" + [name, "everyone", "all"].filter(Boolean).map((n) => esc(n!)).join("|") + ")(?![\\p{L}\\p{N}_])", "iu").test(msg.body);
  };
  const body = (msg.body || "📷 Photo").slice(0, 140);

  const dead: string[] = [];
  await Promise.all((subs ?? []).map(async (s) => {
    const payload = JSON.stringify({
      title: mentions(s.uid) ? who + " mentioned you" + where : who + where,
      body, tag: "m-" + msg.id, room: msg.room, topic: msg.topic,
    });
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 3600, urgency: "high" });
    } catch (e) {
      // 404/410 mean the device unsubscribed or the browser data was cleared.
      if (e?.statusCode === 404 || e?.statusCode === 410) dead.push(s.endpoint);
    }
  }));
  if (dead.length) await admin.from("push_subscriptions").delete().eq("room", msg.room).in("endpoint", dead);

  return new Response(JSON.stringify({ sent: (subs?.length ?? 0) - dead.length }), { headers: { "content-type": "application/json" } });
});
