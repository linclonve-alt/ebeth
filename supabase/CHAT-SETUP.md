# Group chat: admin, @mentions and push notifications

Beta setup, two steps. The keys are already written into the code.

## 1. Database
Supabase dashboard, SQL Editor: paste and run `supabase/chat-admin-push.sql`. (Safe to run again.)

* The first person to join a room is its admin. For existing rooms, whoever posted first is made admin.
* To make a specific person admin: run
  `insert into room_admins (room, uid) select room, uid from members where name = 'THEIR NAME' on conflict do nothing;`
* Admin belongs to the browser/device (the chat signs in anonymously), so make a second admin as a backup (gear, then "Make admin").

Then run `supabase/fix-message-edit.sql` the same way. It lets people edit their own messages (without it: "permission denied for table messages").

Also run `supabase/reduce-downloads.sql`, so the chat downloads only new or changed messages.

## 2. Push function
With the Supabase CLI, from this folder:

```
supabase login
supabase link --project-ref xhkgmiulwqelefrcqmcl
supabase functions deploy send-push --no-verify-jwt
```

The SQL in step 1 already calls this function on every new message.

The public key is in `js/chat-v10.js`; the private key is only in `supabase/functions/send-push/index.ts`. Don't copy the private key into any page.

## 3. Using it
* Christmas theme: run `supabase/christmas-theme.sql` once in the SQL Editor. Then anyone in the room can switch it with the tree button in the chat header (or gear, "Christmas theme"). It changes for everyone and adds Santa hats to profile circles.
* Upload the whole site (including `sw.js`, `manifest.webmanifest`, `icon-*.png`).
* Tap the bell in the chat header and allow notifications.
* iPhone/iPad: open the invite link in Safari, Share, Add to Home Screen, open the chat from that icon, then tap the bell.
* Type `@` to pick a name (or `@everyone`). A mentioned person hears a longer chime, and that topic's row lights up (gold glow, an "@" badge until they open it).
* Reactions: tap the reaction count under a message to see who reacted (works on phones, Macs and Windows).
* Solved Cases: only admins can mark a message solved. Hover a message and click ✅ (on phones, press and hold, then "Mark as solved"), then fill in **why it happened** and **how it was solved** (both required). The message moves to the built-in, read-only "Solved Cases" topic with that note shown under it. Only admins can reopen. Solved Cases only shows up after you re-run the SQL file.
* Profile photo: in the left panel tap "Change photo", pick from your gallery, drag and zoom to fit the circle, Save. Needs the SQL file re-run too (adds `members.avatar`).
* Built-in admins: the names **makru** and **beth** are always admins (any room, any device). Because the chat has no passwords, anyone who types one of those names also gets admin. Edit the list in `builtin_admin_names()` in the SQL.
* Bell counter feed: the counter posts status lines into the chat General topic ("ara timed in", "ara is on break", "ara is back from break", "ara timed out", "ara reached 100 tasks", ... and "ara reached the 600 task bonus"). It needs the updated SQL (adds `post_bell_event` and a `system` column) and the new `js/counter/chat-feed.js`. Nothing is stored on the counter side.
* Files and links: the + button, then "Add file", attaches any file (up to 25 MB) and shows it as a download card; web addresses typed in a message are clickable. Files use the existing private "chat" bucket, so no SQL is needed. If uploading fails with a "mime type" error, set the bucket's allowed MIME types to empty (Storage, chat, Edit bucket).
* Bell counter lines that fail to send (offline, SQL not run yet) are kept on that device and retried every 30 seconds for up to 2 hours.
