// Storage. Two modes:
//   - Firestore (shared, live) when a room code is set and Firebase loads
//   - this device only (localStorage) otherwise
// Notes live at  rooms/{room}/notes/{id}  and  rooms/{room}/templates/{id}
// Nobody can list rooms, so the room code works like a shared password.

window.makeLocalStore = function (onChange, onStatus) {
  const load = function (k) { try { return JSON.parse(localStorage.getItem(k) || "[]"); } catch (e) { return []; } };
  const save = function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
  const sync = function () { onChange({ notes: load("np_notes"), tpls: load("np_tpls") }); };
  sync();
  onStatus("local");
  return {
    mode: "local",
    addNote: async function (n) { const a = load("np_notes"); a.push(n); save("np_notes", a); sync(); },
    updateNote: async function (n) { save("np_notes", load("np_notes").map(function (x) { return x.id === n.id ? n : x; })); sync(); },
    delNote: async function (id) { save("np_notes", load("np_notes").filter(function (x) { return x.id !== id; })); sync(); },
    bumpCopy: async function (id) { save("np_notes", load("np_notes").map(function (x) { if (x.id === id) x.copies = (x.copies || 0) + 1; return x; })); sync(); },
    addTpl: async function (t) { const a = load("np_tpls"); a.push(t); save("np_tpls", a); sync(); },
    close: function () {}
  };
};

window.makeFirestoreStore = async function (room, onChange, onStatus) {
  const v = window.FIREBASE_VERSION;
  const base = "https://www.gstatic.com/firebasejs/" + v + "/";
  const withTimeout = function (p, ms) {
    return Promise.race([p, new Promise(function (_, rej) { setTimeout(function () { rej(new Error("timeout")); }, ms); })]);
  };
  const mods = await withTimeout(Promise.all([
    import(base + "firebase-app.js"),
    import(base + "firebase-firestore.js")
  ]), 12000);
  const A = mods[0], F = mods[1];
  const app = A.getApps().length ? A.getApp() : A.initializeApp(window.FIREBASE_CONFIG);
  const db = F.getFirestore(app);
  const notesCol = F.collection(db, "rooms", room, "notes");
  const tplCol = F.collection(db, "rooms", room, "templates");
  const state = { notes: [], tpls: [] };
  const emit = function () { onChange({ notes: state.notes.slice(), tpls: state.tpls.slice() }); };
  const rows = function (snap) { return snap.docs.map(function (d) { return Object.assign({}, d.data(), { id: d.id }); }); };
  let failed = false;
  const fail = function (e) {
    if (failed) return;
    failed = true;
    onStatus(e && e.code === "permission-denied" ? "denied" : "error");
  };
  const un1 = F.onSnapshot(notesCol, function (s) { state.notes = rows(s); onStatus("live"); emit(); }, fail);
  const un2 = F.onSnapshot(tplCol, function (s) { state.tpls = rows(s); emit(); }, function () {});
  return {
    mode: "firestore",
    addNote: function (n) { return F.setDoc(F.doc(db, "rooms", room, "notes", n.id), n); },
    // Needs the updated firestore.rules (allow update). If the old rules are still
    // published, fall back to delete + re-create, which the old rules allow.
    updateNote: function (n) {
      const ref = F.doc(db, "rooms", room, "notes", n.id);
      return F.setDoc(ref, n).catch(function (e) {
        if (!e || e.code !== "permission-denied") throw e;
        return F.deleteDoc(ref).then(function () { return F.setDoc(ref, n); });
      });
    },
    delNote: function (id) { return F.deleteDoc(F.doc(db, "rooms", room, "notes", id)); },
    // Atomic +1 so two people copying at once both count. If the rules block a
    // partial update, fall back to rewriting the whole note with copies + 1.
    bumpCopy: function (id, note) {
      const ref = F.doc(db, "rooms", room, "notes", id);
      return F.updateDoc(ref, { copies: F.increment(1) }).catch(function () {
        return F.setDoc(ref, Object.assign({}, note, { copies: (note.copies || 0) + 1 }));
      });
    },
    addTpl: function (t) { return F.setDoc(F.doc(db, "rooms", room, "templates", t.id), t); },
    close: function () { try { un1(); un2(); } catch (e) {} }
  };
};
