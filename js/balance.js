// Package balance math for MFS Session Manager. Pure functions, no Firebase, so they can be tested.
export const COUNT = ['completed', 'late', 'noshow'];

// Capacity of a package: a closed package keeps only the sessions it had used when it was closed.
export const capOf = p => {
  const n = +p.sessions || 0;
  return p.closed && p.forfeit != null ? Math.max(0, n - Math.min(+p.forfeit || 0, n)) : n;
};

const pkgOrder = (a, b) => (a.date || '').localeCompare(b.date || '') || (a.created || 0) - (b.created || 0);
const apptOrder = (a, b) => ((a.date || '') + (a.time || '')).localeCompare((b.date || '') + (b.time || ''));

/**
 * Balance for one client.
 * pkgs:  that client's packages (open and closed)
 * appts: that client's appointments that are loaded
 * opts.before: only appointments on/after this date are counted from `appts` (older ones are in `rolled`)
 * opts.rolled: number of session-using appointments before `before` (summarised history)
 * opts.rolledLast: last completed date inside the summarised history
 */
export function calcBalance(pkgs, appts, opts = {}) {
  const before = opts.before || '';
  const rolled = +opts.rolled || 0;
  const used = appts.filter(a => COUNT.includes(a.outcome) && (!before || (a.date || '') >= before)).sort(apptOrder);
  const usedN = rolled + used.length;
  let rem = usedN;
  const pk = [...pkgs].sort(pkgOrder).map(p => {
    const cap = capOf(p);
    const u = Math.min(cap, rem);
    rem -= u;
    return { ...p, cap, used: u, left: cap - u };
  });
  const total = pk.reduce((s, p) => s + (+p.sessions || 0), 0);
  const forfeited = pk.reduce((s, p) => s + ((+p.sessions || 0) - p.cap), 0);
  const done = used.filter(a => a.outcome === 'completed');
  let last = done.length ? done[done.length - 1].date : null;
  if (opts.rolledLast && (!last || opts.rolledLast > last)) last = opts.rolledLast;
  return { total, used: usedN, forfeited, left: total - forfeited - usedN, over: rem, pk, last };
}

// Sessions still unused in one package right now (used when closing it).
export function remainingIn(pkgId, pkgs, appts, opts) {
  const b = calcBalance(pkgs, appts, opts);
  const p = b.pk.find(x => x.id === pkgId);
  return p ? p.left : 0;
}

// ---------- money ----------
// Which package each session-using appointment drew from (oldest package first). Full history required.
export function allocate(pkgs, appts) {
  const pk = [...pkgs].sort(pkgOrder).map(p => ({ ...p, cap: capOf(p), used: 0 }));
  const used = appts.filter(a => COUNT.includes(a.outcome)).sort(apptOrder);
  const byAppt = {};
  let i = 0;
  for (const a of used) {
    while (i < pk.length && pk[i].used >= pk[i].cap) i++;
    if (i < pk.length) { pk[i].used++; byAppt[a.id] = pk[i].id; } else byAppt[a.id] = null;
  }
  return { byAppt, pk };
}
export const rateOf = p => (p && p.price != null && +p.sessions > 0 ? +p.price / +p.sessions : null);
// Travel pay: $10 for every started 30 minutes of one drive.
export const travelPay = (min, per = 10, block = 30) => (+min > 0 ? Math.ceil(+min / block) * per : 0);
// Trainer pay for one logged session. Rates are for a 60-minute session and scale with length
// (30 min = half, 90 min = 1.5x).
export const lengthFactor = a => (+a.dur > 0 ? +a.dur : 60) / 60;
export const sessionPay = (a, t) => {
  if (!t) return 0;
  let base = 0;
  if (a.outcome === 'completed') base = +t.perSession || 0;
  else if (a.outcome === 'late' || a.outcome === 'noshow') base = +(t.lateNoShow ?? 0) || 0;
  return Math.round(base * lengthFactor(a) * 100) / 100;
};
// Paid non-client time (training, shadowing). A custom amount wins; otherwise the trainer's
// regular per-60-minute rate, scaled by length. Counts once its date has arrived.
export const shiftPay = (s, t) => {
  if (s && s.pay != null && s.pay !== '' && !isNaN(+s.pay)) return Math.round(+s.pay * 100) / 100;
  return sessionPay({ dur: s?.dur, outcome: 'completed' }, t);
};
