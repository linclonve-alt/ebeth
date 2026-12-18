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
* SOP files: an important section pinned at the top of the topic list (Error reviews was removed). Run `supabase/review-sections.sql` once (it also returns any old "solved" messages to their topics and removes Solved Cases). Only admins see "+ Add a subsection", where they give it a title and its content (for example "Clothing Deformation", "Body Deformation") and can edit or delete it later. Everyone else sees each subsection as a drop-down. Opening a subsection counts as one review for that person (re-opening within 10 minutes doesn't count again), and each subsection lists who reviewed it, like "Lalyn reviewed this section 3 times". A "Review totals" list at the bottom of each section adds up everyone's reviews, which is handy for picking who gets the Dec 31 mystery bonus. Counts are written by the database only, so people can't edit their own number. Every subsection also has a Comments area: anyone can comment, react (👍 😂 😢 😡 ❤️, one per person per comment), and delete their own comments; admins can delete any.
* Profile photo: in the left panel tap "Change photo", pick from your gallery, drag and zoom to fit the circle, Save. Needs the SQL file re-run too (adds `members.avatar`).
* Built-in admins: the names **makru** and **beth** are always admins (any room, any device). Because the chat has no passwords, anyone who types one of those names also gets admin. Edit the list in `builtin_admin_names()` in the SQL.
* Bell counter feed: the counter posts status lines into the chat General topic ("ara timed in", "ara is on break", "ara is back from break", "ara timed out", "ara reached 100 tasks", ... and "ara reached the 600 task bonus"). It needs the updated SQL (adds `post_bell_event` and a `system` column) and the new `js/counter/chat-feed.js`. Nothing is stored on the counter side.
* Files and links: the + button, then "Add file", attaches any file (up to 25 MB) and shows it as a download card; web addresses typed in a message are clickable. Files use the existing private "chat" bucket, so no SQL is needed. If uploading fails with a "mime type" error, set the bucket's allowed MIME types to empty (Storage, chat, Edit bucket).
* Bell counter lines that fail to send (offline, SQL not run yet) are kept on that device and retried every 30 seconds for up to 2 hours.
