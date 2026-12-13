// ===== Screen room =====
// Realtime signalling, presence, chat and the WebRTC logic are unchanged from the
// original makruebeth_videoshare. Added since: likes, the who-is-talking
// indicator and the floating window (which also opens when you share).

// ===== SUPABASE DETAILS (unchanged) =====
const SUPABASE_URL = 'https://onmugwllkaqigdmxseeb.supabase.co';
const SUPABASE_KEY = 'sb_publishable_lY_27D_KQ4GlvH-_gcROpA_8PEvDoOU';
// TURN relay (Metered)
const ICE = [
  {urls:'stun:stun.relay.metered.ca:80'},
  {urls:'turn:standard.relay.metered.ca:80', username:'9942db35c7bb86c378e3a3fa', credential:'UwJo2e971JtB0/6G'},
  {urls:'turn:standard.relay.metered.ca:80?transport=tcp', username:'9942db35c7bb86c378e3a3fa', credential:'UwJo2e971JtB0/6G'},
  {urls:'turn:standard.relay.metered.ca:443', username:'9942db35c7bb86c378e3a3fa', credential:'UwJo2e971JtB0/6G'},
  {urls:'turns:standard.relay.metered.ca:443?transport=tcp', username:'9942db35c7bb86c378e3a3fa', credential:'UwJo2e971JtB0/6G'},
];
const MAX_BITRATE = 10_000_000; // per viewer; lower it if your upload is slow
// ============================================

const $ = id => document.getElementById(id);
// Kept as variables so they still work inside the floating window
const box = document.querySelector('aside'), logEl = $('log'), msgEl = $('msg');
const pick = a => a[Math.random()*a.length|0];
const myId = crypto.randomUUID();
const peers = new Map();
let channel, mic, screen, speakerOn = true, myName;
// likes + who is talking (kept as variables: these can live in the floating window)
const likesEl = $('likes'), talkingEl = $('talking'), likePop = $('likePop');
const LIKE_MS = 30_000;          // how long a like stays on screen
const TALK_LEVEL = 0.02;         // mic loudness that counts as talking
const likes = new Map();         // id -> {name, until}
let talking = new Set();         // ids talking right now
let audioCtx, myMeter, floatWin = null, floatByShare = false;

// UI helper: buttons keep their icon, only the text label changes
const setLabel = (id, text) => { const l = $(id).querySelector('.lbl'); (l || $(id)).textContent = text; };

if (!location.hash) location.hash = 'beth';
const room = location.hash.slice(1);
addEventListener('hashchange', () => location.reload());
$('roomName').textContent = room;
const randomName = pick(['Swift','Calm','Bright','Lucky','Bold']) + ' ' +
  pick(['Otter','Falcon','Panda','Tiger','Dolphin']) + ' ' + (Math.random()*90+10|0);
if (!navigator.mediaDevices?.getDisplayMedia) $('share').hidden = true;

let joined = false;
const db = supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {realtime:{params:{eventsPerSecond:50}}});
channel = db.channel('room:' + room, {config:{presence:{key:myId}}});
channel
  .on('broadcast', {event:'signal'}, ({payload}) => joined && payload.to === myId && onSignal(payload))
  .on('presence', {event:'sync'}, sync)
  .on('broadcast', {event:'like'}, ({payload}) => joined && addLike(payload.id, payload.name))
  .on('broadcast', {event:'chat'}, ({payload}) => joined && (addChat(payload.name, payload.text), notify(payload.name, payload.text)))
  .subscribe(status => {
    if (status === 'SUBSCRIBED') { $('join').disabled = false; if (joined) announce(); }
    if (status === 'CHANNEL_ERROR') $('people').textContent = $('err').textContent = 'Cannot reach Supabase. Check your connection and refresh.';
  });

$('join').onclick = async () => {
  $('join').disabled = true;
  myName = $('name').value.trim() || randomName;
  // created during the click so the browser allows it to run
  try { audioCtx = new AudioContext(); audioCtx.resume(); } catch {}
  try {
    mic = await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true}});
    mic.getAudioTracks()[0].enabled = false;
    myMeter = makeMeter(mic);
  } catch { setLabel('mic', 'Mic unavailable'); $('mic').disabled = true; }
  joined = true;
  $('lobby').hidden = true;
  await announce();
  sync();
};
$('name').addEventListener('keydown', e => { if (e.key === 'Enter' && !$('join').disabled) $('join').click(); });

function addChat(name, text) {
  const line = document.createElement('p'), who = document.createElement('b');
  who.textContent = name + ': ';
  line.append(who, text);
  logEl.append(line);
  logEl.scrollTop = logEl.scrollHeight;
}
function notify(name, text) {
  const toast = document.createElement('div');
  toast.textContent = `${name}: ${text}`;
  $('toasts').append(toast);
  toast.onanimationend = () => toast.remove();
  if ($('toasts').children.length > 4) $('toasts').firstChild.remove();
  box.classList.remove('glow');
  void box.offsetWidth; // restart the glow
  box.classList.add('glow');
}
// ---------- floating window (stays on top of every app) ----------
const canFloat = !!window.documentPictureInPicture;
if (!canFloat) $('pop').hidden = true;

async function openFloat() {
  if (!canFloat || floatWin) return;
  const win = await documentPictureInPicture.requestWindow({width:300, height:420});
  floatWin = win;
  // copy every stylesheet (and the theme) into the floating window
  document.querySelectorAll('link[rel="stylesheet"], style').forEach(n => {
    const c = n.cloneNode(true);
    if (c.tagName === 'LINK') c.href = n.href;
    win.document.head.append(c);
  });
  win.document.title = 'Screen room';
  win.document.documentElement.setAttribute('data-theme', document.documentElement.getAttribute('data-theme'));
  win.document.body.style.margin = '0';
  box.classList.add('popped');
  win.document.body.append(box);
  logEl.scrollTop = logEl.scrollHeight;
  win.addEventListener('pagehide', () => {
    floatWin = null; floatByShare = false;
    box.classList.remove('popped'); $('room').append(box);
    floatHint();
  });
  floatHint();
}
$('pop').onclick = () => floatWin ? floatWin.close() : openFloat().catch(console.warn);
$('floatOpen').onclick = () => openFloat().then(() => floatByShare = !!floatWin).catch(console.warn);

// shown to the sharer while the floating window is closed
function floatHint() {
  $('floatHint').hidden = !screen || !!floatWin;
  $('floatOpen').hidden = !canFloat;
  $('floatHintText').textContent = canFloat
    ? 'See likes and who is talking while you use other apps.'
    : 'This browser cannot float a window. Use Chrome or Edge on a computer to see likes over other apps.';
}

// ---------- likes ----------
function addLike(id, name) {
  likes.set(id, {name, until:Date.now() + LIKE_MS});
  addChat(name, '\u{1F44D} liked this');
  popLike($('reactions'), name);
  popLike(likePop, name);
  box.classList.remove('glow'); void box.offsetWidth; box.classList.add('glow');
  renderLive();
  // browsers without a floating window: system notification while you're elsewhere
  if (!canFloat && screen && document.hidden && window.Notification?.permission === 'granted')
    new Notification(`\u{1F44D} ${name} liked`);
}
function popLike(where, name) {
  const el = document.createElement('div');
  el.className = 'like-pop';
  const hand = document.createElement('span'), who = document.createElement('b');
  hand.textContent = '\u{1F44D}'; who.textContent = name;
  el.append(hand, who);
  where.append(el);
  setTimeout(() => el.remove(), 3500);
}
$('like').onclick = () => {
  channel.send({type:'broadcast', event:'like', payload:{id:myId, name:myName}});
  addLike(myId, myName);
  $('like').disabled = true;
  setTimeout(() => $('like').disabled = false, 2000);
};

// ---------- who is talking ----------
// Each browser measures the incoming voices itself, so nothing extra is sent.
function makeMeter(stream) {
  if (!audioCtx) return null;
  try {
    const src = audioCtx.createMediaStreamSource(stream), an = audioCtx.createAnalyser();
    an.fftSize = 1024;
    src.connect(an);
    return {src, an, buf:new Float32Array(an.fftSize), last:0};
  } catch { return null; }
}
function loud(m, now) {
  if (!m) return false;
  m.an.getFloatTimeDomainData(m.buf);
  let sum = 0;
  for (const v of m.buf) sum += v * v;
  if (Math.sqrt(sum / m.buf.length) > TALK_LEVEL) m.last = now;
  return now - m.last < 700; // small hold so names don't flicker between words
}
function listen() {
  const now = Date.now(), next = new Set();
  if (loud(myMeter, now) && mic?.getAudioTracks()[0].enabled) next.add(myId);
  peers.forEach((p, id) => p.meters.forEach(m => loud(m, now) && next.add(id)));
  let changed = next.size !== talking.size || [...next].some(id => !talking.has(id));
  for (const [id, l] of likes) if (l.until < now) { likes.delete(id); changed = true; }
  talking = next;
  if (changed) renderLive();
}
// A worker timer keeps ticking at full speed while this tab is in the background
new Worker(URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 120)'], {type:'text/javascript'})))
  .onmessage = () => joined && listen();

function renderLive() {
  const state = channel.presenceState();
  const nameOf = id => id === myId ? 'You' : state[id]?.[0].name || 'Someone';
  const who = [...talking].map(nameOf);
  const line = who.length
    ? `\u{1F3A4} ${who.join(', ')} ${who.length > 1 || who[0] === 'You' ? 'are' : 'is'} talking`
    : '\u{1F3A4} Nobody is talking';
  talkingEl.textContent = line;
  talkingEl.classList.toggle('on', !!who.length);
  $('talkBadge').textContent = line;
  $('talkBadge').hidden = !who.length;
  const liked = [...likes].map(([id, l]) => id === myId ? 'You' : l.name);
  likesEl.textContent = liked.length ? `\u{1F44D} ${liked.length}: ${liked.join(', ')}` : '\u{1F44D} No likes yet';
  likesEl.classList.toggle('on', !!liked.length);
  renderPeople();
}
function renderPeople() {
  const state = channel.presenceState(), ids = Object.keys(state);
  const parts = [`${ids.length} in room: `];
  ids.forEach((id, i) => {
    const el = document.createElement('span');
    el.textContent = (talking.has(id) ? '\u{1F3A4} ' : '') + state[id][0].name + (likes.has(id) ? ' \u{1F44D}' : '');
    if (talking.has(id)) el.className = 'talking';
    if (i) parts.push(', ');
    parts.push(el);
  });
  $('people').replaceChildren(...parts);
}

$('chat').onsubmit = e => {
  e.preventDefault();
  const text = msgEl.value.trim();
  if (!text) return;
  channel.send({type:'broadcast', event:'chat', payload:{name:myName, text}});
  addChat(myName, text);
  msgEl.value = '';
};

const announce = () => channel.track({name:myName, sharing:!!screen});
const send = (to, data) => channel.send({type:'broadcast', event:'signal', payload:{to, from:myId, ...data}});

function sync() {
  const state = channel.presenceState();
  const ids = Object.keys(state);
  if (!joined) {
    const names = ids.map(id => state[id][0].name).join(', ');
    $('join').textContent = `Join the room (${ids.length} online)`;
    $('online').textContent = ids.length ? 'Inside now: ' + names : 'Nobody is inside yet.';
    return;
  }
  ids.filter(id => id !== myId).forEach(getPeer);
  for (const [id, p] of peers) if (!state[id]) drop(id, p);
  render(); status(); renderLive();
}

function status() {
  const all = [...peers.values()];
  const ok = all.filter(p => p.pc.connectionState === 'connected').length;
  const blocked = all.some(p => p.pc.connectionState === 'failed');
  $('conn').textContent = !all.length ? 'Nobody else is in this room' :
    ok === all.length ? 'Connected' :
    blocked ? 'Connection blocked (TURN needed)' : `Connecting ${ok}/${all.length}`;
  // colour of the status pill (display only)
  $('conn').dataset.state = !all.length ? 'idle' : ok === all.length ? 'ok' : blocked ? 'bad' : 'wait';
}

function getPeer(id) {
  if (peers.has(id)) return peers.get(id);
  const pc = new RTCPeerConnection({iceServers:ICE});
  const p = {pc, audios:new Map(), meters:new Map(), senders:[], making:false, ignore:false, polite:myId > id};
  peers.set(id, p);
  pc.createDataChannel('keepalive');
  mic?.getTracks().forEach(t => pc.addTrack(t, mic));
  if (screen) addScreen(p);

  pc.onnegotiationneeded = async () => {
    try { p.making = true; await pc.setLocalDescription(); send(id, {sdp:pc.localDescription}); }
    finally { p.making = false; }
  };
  pc.onicecandidate = e => e.candidate && send(id, {ice:e.candidate});
  pc.onsignalingstatechange = () => pc.signalingState === 'stable' && p.senders.forEach(tune);
  pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed') pc.restartIce(); status(); };
  pc.ontrack = ({track, streams}) => {
    if (track.kind === 'video') { p.video = new MediaStream([track]); return render(); }
    const a = new Audio();
    a.srcObject = new MediaStream([track]);
    a.muted = !speakerOn;
    a.play().catch(() => {});
    p.audios.set(track.id, a);
    // only voices count as talking: a shared screen's sound arrives in a stream with video
    if (!streams[0]?.getVideoTracks().length) {
      const m = makeMeter(a.srcObject);
      if (m) p.meters.set(track.id, m);
    }
    if (streams[0]) streams[0].onremovetrack = e => {
      p.audios.get(e.track.id)?.pause(); p.audios.delete(e.track.id);
      p.meters.get(e.track.id)?.src.disconnect(); p.meters.delete(e.track.id);
    };
  };
  return p;
}

async function onSignal({from, sdp, ice}) {
  const p = getPeer(from), pc = p.pc;
  try {
    if (sdp) {
      const clash = sdp.type === 'offer' && (p.making || pc.signalingState !== 'stable');
      p.ignore = !p.polite && clash;
      if (p.ignore) return;
      await pc.setRemoteDescription(sdp);
      if (sdp.type === 'offer') { await pc.setLocalDescription(); send(from, {sdp:pc.localDescription}); }
    } else if (ice) await pc.addIceCandidate(ice);
  } catch (e) { if (!p.ignore) console.error(e); }
}

function drop(id, p) {
  p.pc.close(); p.audios.forEach(a => a.pause()); p.meters.forEach(m => m.src.disconnect());
  peers.delete(id); likes.delete(id); talking.delete(id);
}

// Keep full resolution: drop frame rate before sharpness
async function tune(sender) {
  if (sender.track?.kind !== 'video') return;
  const params = sender.getParameters();
  if (!params.encodings?.length) return;
  params.degradationPreference = 'maintain-resolution';
  Object.assign(params.encodings[0], {maxBitrate:MAX_BITRATE, scaleResolutionDownBy:1});
  await sender.setParameters(params).catch(console.warn);
}

function addScreen(p) { p.senders = screen.getTracks().map(t => p.pc.addTrack(t, screen)); }

$('share').onclick = async () => {
  if (screen) return stopShare();
  try {
    screen = await navigator.mediaDevices.getDisplayMedia({
      video:{width:{ideal:3840}, height:{ideal:2160}, frameRate:{ideal:30}}, audio:true});
  } catch { return; }
  const v = screen.getVideoTracks()[0];
  v.contentHint = 'detail';
  v.onended = stopShare;
  peers.forEach(addScreen);
  setLabel('share', 'Stop sharing'); $('share').classList.add('on');
  announce(); render();
  // Float right away. If picking the screen took too long the browser refuses,
  // and the "Float on my screen" button covers that with one click.
  await openFloat().then(() => floatByShare = !!floatWin).catch(() => {});
  floatHint();
  // Chrome can also open it by itself when you switch away from this tab
  try { navigator.mediaSession.setActionHandler('enterpictureinpicture', () => openFloat().then(() => floatByShare = !!floatWin)); } catch {}
  if (!canFloat && window.Notification?.permission === 'default') Notification.requestPermission();
};

function stopShare() {
  if (!screen) return;
  screen.getTracks().forEach(t => t.stop());
  peers.forEach(p => { p.senders.forEach(s => p.pc.removeTrack(s)); p.senders = []; });
  screen = null;
  setLabel('share', 'Share screen'); $('share').classList.remove('on');
  try { navigator.mediaSession.setActionHandler('enterpictureinpicture', null); } catch {}
  if (floatByShare) floatWin?.close();
  floatHint();
  announce(); render();
}

function render() {
  const state = channel.presenceState();
  const sharer = [...peers].find(([id, p]) => state[id]?.some(m => m.sharing) && p.video);
  const stream = screen || sharer?.[1].video || null;
  if ($('video').srcObject !== stream) $('video').srcObject = stream;
  $('video').hidden = !stream; $('empty').hidden = !!stream;
  if (!stream) $('res').textContent = '';
}

$('video').onresize = () => $('res').textContent = `${$('video').videoWidth} × ${$('video').videoHeight}`;
$('mic').onclick = () => {
  const t = mic.getAudioTracks()[0];
  t.enabled = !t.enabled;
  setLabel('mic', t.enabled ? 'Mic on' : 'Mic off');
  $('mic').classList.toggle('on', t.enabled);
};
$('spk').onclick = () => {
  speakerOn = !speakerOn;
  peers.forEach(p => p.audios.forEach(a => { a.muted = !speakerOn; a.play().catch(() => {}); }));
  setLabel('spk', speakerOn ? 'Speaker on' : 'Speaker off');
  $('spk').classList.toggle('on', speakerOn);
};
$('zoom').onclick = () => $('zoom').classList.toggle('on', $('stage').classList.toggle('actual'));
$('full').onclick = () => ($('stage').requestFullscreen || $('stage').webkitRequestFullscreen)?.call($('stage'));
$('invite').onclick = async () => {
  try { await navigator.clipboard.writeText(location.href); setLabel('invite', 'Link copied'); setTimeout(() => setLabel('invite', 'Copy invite link'), 2200); }
  catch { prompt('Copy this link', location.href); }
};
