// Invoices and payment details. Shared by the timesheet and admin pages (load after common.js).
//
// Data (all inside the existing workers/{uid} document, so the current Firestore rules keep working):
//   payment:  { method, holder, number, bank?, updated }
//   invoices: { '2026-12': { no, lines, totals, rate, generatedAt, due, paidAt? ... } }
//
// The site is static, so there is no server to wake up at 10:00 PM. Instead the invoice is created by
// whichever page (a worker's timesheet or the admin dashboard) is open at or after the cut-off. It is
// created in a transaction that only writes when the invoice does not exist yet, so it is made exactly
// once no matter how many people have the site open.

// To bill another period, change this block (or ask for it to be made recurring).
const PERIOD = {
  id: '2026-12',
  label: 'December 2026',
  lastDay: '2026-12-31',                 // work dates up to and including this day are billed
  cutoff: '2026-12-31T22:00:00+08:00',   // 10:00 PM Philippine time: invoice is generated
  due: '2026-12-31T23:00:00+08:00'       // 11:00 PM Philippine time: payment is due
};

const PAY_METHODS = {
  gcash:  { label: 'GCash',         numLabel: 'GCash mobile number', hint: '0917 123 4567',      kind: 'mobile' },
  maya:   { label: 'Maya',          numLabel: 'Maya mobile number',  hint: '0917 123 4567',      kind: 'mobile' },
  bank:   { label: 'Bank transfer', numLabel: 'Account number',      hint: '1234 5678 9012',     kind: 'bank' },
  paypal: { label: 'PayPal',        numLabel: 'PayPal email',        hint: 'name@example.com',   kind: 'email' }
};

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
const at = iso => new Date(iso).getTime();
const when = iso => new Date(iso).toLocaleString('en-US', {
  timeZone: 'Asia/Manila', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit'
}) + ' PHT';
const cutoffPassed = () => Date.now() >= at(PERIOD.cutoff);
const timeLeft = ms => {
  const m = Math.floor(ms / 60000), d = Math.floor(m / 1440), h = Math.floor(m % 1440 / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m % 60}m` : m ? `${m}m` : 'less than a minute';
};
const round2 = n => Math.round(n * 100) / 100;

// ---------- payment details ----------
function payText(p) {
  if (!p || !p.method) return '';
  const m = PAY_METHODS[p.method] || { label: p.method };
  return [m.label + (p.method === 'bank' && p.bank ? ' (' + p.bank + ')' : ''), p.holder, p.number].filter(Boolean).join(' · ');
}
// Returns { error } or { value } for the fields of the payment form.
function checkPayment(f) {
  const m = PAY_METHODS[f.method];
  if (!m) return { error: 'Choose how you want to be paid.' };
  const holder = (f.holder || '').trim(), bank = (f.bank || '').trim();
  let number = (f.number || '').trim();
  if (holder.length < 2) return { error: 'Enter the name on the account.' };
  if (m.kind === 'bank' && !bank) return { error: 'Enter the bank name.' };
  if (m.kind === 'mobile') {
    number = number.replace(/[\s-]/g, '');
    if (!/^(09\d{9}|\+639\d{9})$/.test(number)) return { error: 'Enter a Philippine mobile number like 09171234567.' };
  } else if (m.kind === 'email') {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(number)) return { error: 'Enter the email address of your PayPal account.' };
  } else if (!/^\d{6,20}$/.test(number.replace(/[\s-]/g, ''))) {
    return { error: 'Enter your account number (6 to 20 digits).' };
  }
  const value = { method: f.method, holder, number, updated: new Date().toISOString() };
  if (m.kind === 'bank') value.bank = bank;
  return { value };
}

// ---------- building and generating ----------
// A frozen copy of everything the worker earned up to the cut-off, at the exchange rate of that moment.
function buildInvoice(w, bonuses) {
  const lines = Object.entries(w.days || {})
    .filter(([date]) => date <= PERIOD.lastDay)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, d]) => ({ date, in: d.in, out: d.out, breaks: d.breaks || '', min: worked(d), cases: d.cases, usd: round2(usd(d.cases)) }));
  const caseUsd = lines.reduce((t, l) => t + usd(l.cases), 0);
  const casesPhp = round2(caseUsd * rate);
  const trainingPhp = TRAINING.date <= PERIOD.lastDay ? TRAINING.php : 0;
  const bl = bonuses.filter(b => b.uid === w.id && b.date <= PERIOD.lastDay)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(b => ({ date: b.date, note: b.note || '', amount: b.amount }));
  const bonusPhp = round2(bl.reduce((t, b) => t + b.amount, 0));
  return {
    no: 'INV-' + PERIOD.id.replace('-', '') + '-' + w.id.slice(0, 5).toUpperCase(),
    period: PERIOD.id, label: PERIOD.label,
    cutoff: PERIOD.cutoff, due: PERIOD.due,
    generatedAt: new Date().toISOString(),
    name: w.name || w.id,
    rate, rateLive,
    lines,
    totalCases: lines.reduce((t, l) => t + l.cases, 0),
    minutes: lines.reduce((t, l) => t + l.min, 0),
    caseUsd: round2(caseUsd), casesPhp,
    trainingPhp,
    bonuses: bl, bonusPhp,
    totalPhp: round2(casesPhp + trainingPhp + bonusPhp)
  };
}
const invoiceOf = w => (w && w.invoices && w.invoices[PERIOD.id]) || null;
const invoiceNeeded = w => cutoffPassed() && !invoiceOf(w);

// Creates the invoice only if it does not exist yet (or when force is set by the admin's Regenerate).
function generateInvoice(ref, bonuses, force) {
  return db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    if (!snap.exists) return null;
    const cur = snap.data();
    if (!force && cur.invoices && cur.invoices[PERIOD.id]) return null;
    const inv = buildInvoice({ ...cur, id: ref.id }, bonuses);
    tx.update(ref, { ['invoices.' + PERIOD.id]: inv });
    return inv;
  });
}

// ---------- status ----------
function invoiceStatus(inv) {
  if (inv.paidAt) return { cls: 'ok', text: 'Paid' };
  const ms = at(inv.due) - Date.now();
  return ms > 0 ? { cls: 'warn', text: 'Due in ' + timeLeft(ms) } : { cls: 'bad', text: 'Overdue' };
}
function tag(status) { return el('span', 'tag ' + status.cls, status.text) }

// ---------- printable invoice ----------
function invoiceSheet(inv, payment) {
  const s = el('article', 'inv-sheet');
  const top = el('div', 'inv-top');
  const title = el('div');
  title.append(el('h2', null, 'Invoice'), el('p', 'inv-no', inv.no));
  const meta = el('dl', 'inv-meta');
  [['Period', inv.label], ['Cut-off', when(inv.cutoff)], ['Issued', when(inv.generatedAt)], ['Payment due', when(inv.due)]]
    .forEach(([k, v]) => meta.append(el('dt', null, k), el('dd', null, v)));
  top.append(title, meta);

  const parties = el('div', 'inv-parties');
  const from = el('div'), to = el('div'), pay = el('div');
  from.append(el('h3', null, 'From'), el('p', null, inv.name));
  to.append(el('h3', null, 'Billed to'), el('p', null, 'Workdesk'));
  pay.append(el('h3', null, 'Pay to'));
  const pt = payText(payment);
  pay.append(el('p', pt ? null : 'inv-missing', pt || 'No payment details provided'));
  parties.append(from, to, pay);

  const table = el('table', 'inv-table');
  const head = table.createTHead().insertRow();
  ['Date', 'Shift', 'Hours', 'Cases', 'USD'].forEach((t, i) => { const th = el('th', i > 1 ? 'r' : null, t); head.append(th) });
  const body = table.createTBody();
  const row = (cells) => { const tr = body.insertRow(); cells.forEach((c, i) => { const td = tr.insertCell(); td.textContent = c; if (i > 1) td.className = 'r' }); return tr };
  if (!inv.lines.length) { const td = body.insertRow().insertCell(); td.colSpan = 5; td.textContent = 'No work days logged up to the cut-off.' }
  inv.lines.forEach(l => row([nice(l.date), l.in + ' – ' + l.out, hm(l.min), l.cases.toLocaleString(), money(l.usd, '$')]));
  const foot = table.createTFoot().insertRow();
  ['Total', '', hm(inv.minutes), inv.totalCases.toLocaleString(), money(inv.caseUsd, '$')]
    .forEach((c, i) => { const td = foot.insertCell(); td.textContent = c; if (i > 1) td.className = 'r' });
  const wrap = el('div', 'inv-scroll'); wrap.append(table);

  const sum = el('dl', 'inv-sum');
  const line = (k, v, cls) => { const a = el('dt', cls, k), b = el('dd', cls, v); sum.append(a, b) };
  line(`Case earnings (${money(inv.caseUsd, '$')} × ₱${inv.rate.toFixed(2)})`, money(inv.casesPhp, '₱'));
  if (inv.trainingPhp) line('Training pay (' + nice(TRAINING.date) + ')', money(inv.trainingPhp, '₱'));
  inv.bonuses.forEach(b => line('Bonus, ' + nice(b.date) + (b.note ? ' · ' + b.note : ''), money(b.amount, '₱')));
  line('Total due', money(inv.totalPhp, '₱'), 'grand');

  const note = el('p', 'inv-note', `Exchange rate $1 = ₱${inv.rate.toFixed(2)}, ${inv.rateLive ? 'the live rate' : 'the default rate because the live rate was unavailable'} when this invoice was generated.`);
  s.append(top, parties, wrap, sum, note);
  return s;
}

function closeInvoice() {
  const o = document.getElementById('invOverlay');
  if (o) o.remove();
  document.body.classList.remove('invoicing');
}
function showInvoice(inv, payment) {
  closeInvoice();
  const o = el('div', 'inv-overlay'); o.id = 'invOverlay';
  o.setAttribute('role', 'dialog'); o.setAttribute('aria-modal', 'true'); o.setAttribute('aria-label', 'Invoice ' + inv.no);
  const bar = el('div', 'inv-bar');
  const print = el('button', 'btn primary', 'Print or save as PDF'); print.type = 'button'; print.onclick = () => window.print();
  const close = el('button', 'btn', 'Close'); close.type = 'button'; close.onclick = closeInvoice;
  bar.append(print, close);
  o.append(bar, invoiceSheet(inv, payment));
  o.addEventListener('keydown', e => { if (e.key === 'Escape') closeInvoice() });
  document.body.append(o);
  document.body.classList.add('invoicing');
  close.focus();
}
