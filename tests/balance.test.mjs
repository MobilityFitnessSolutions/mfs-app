import test from 'node:test';
import assert from 'node:assert/strict';
import { calcBalance, remainingIn } from '../js/balance.js';

const P = (id, sessions, date, extra = {}) => ({ id, sessions, date, ...extra });
const A = (date, outcome, extra = {}) => ({ date, time: '09:00', outcome, ...extra });
const many = (n, start, outcome = 'completed') => Array.from({ length: n }, (_, i) => A(`${start}-${String(i + 1).padStart(2, '0')}`, outcome));

test('10-session package starts at 10', () => {
  assert.equal(calcBalance([P('a', 10, '2026-01-01')], []).left, 10);
});
test('completed, late cancel and no-show each use one; scheduled and cancelled do not', () => {
  const b = calcBalance([P('a', 10, '2026-01-01')], [A('2026-01-02', 'completed'), A('2026-01-03', 'late'), A('2026-01-04', 'noshow'), A('2026-01-05', null), A('2026-01-06', null, { cancelled: true })]);
  assert.equal(b.left, 7);
  assert.equal(b.used, 3);
});
test('FIFO: oldest package fills first', () => {
  const b = calcBalance([P('new', 10, '2026-03-01'), P('old', 10, '2026-01-01')], many(12, '2026-02'));
  assert.equal(b.pk.find(p => p.id === 'old').used, 10);
  assert.equal(b.pk.find(p => p.id === 'new').used, 2);
  assert.equal(b.left, 8);
});
test('ChatGPT example: closing a fully used package does not touch the new one', () => {
  const appts = many(10, '2026-02');
  const pk = [P('jan', 10, '2026-01-01', { closed: true, forfeit: 0 }), P('mar', 10, '2026-03-01')];
  assert.equal(calcBalance(pk, appts).left, 10);
});
test('closing a part-used package forfeits only its unused sessions', () => {
  const appts = many(6, '2026-02');
  const open = [P('a', 10, '2026-01-01'), P('b', 10, '2026-03-01')];
  const f = remainingIn('a', open, appts);
  assert.equal(f, 4);
  const closed = [P('a', 10, '2026-01-01', { closed: true, forfeit: f }), P('b', 10, '2026-03-01')];
  const b = calcBalance(closed, appts);
  assert.equal(b.left, 10);
  assert.equal(b.forfeited, 4);
  // later sessions go to package b
  assert.equal(calcBalance(closed, [...appts, A('2026-04-01', 'completed')]).left, 9);
});
test('reopening a closed package restores its sessions', () => {
  const appts = many(6, '2026-02');
  assert.equal(calcBalance([P('a', 10, '2026-01-01', { closed: false, forfeit: null })], appts).left, 4);
});
test('summarised history counts the same as loaded history', () => {
  const pk = [P('a', 10, '2026-01-01'), P('b', 10, '2026-06-01')];
  const appts = [...many(8, '2026-02'), ...many(5, '2026-07')];
  const full = calcBalance(pk, appts);
  const rolled = calcBalance(pk, appts, { before: '2026-07-01', rolled: 8, rolledLast: '2026-02-08' });
  assert.equal(rolled.left, full.left);
  assert.equal(rolled.last, full.last);
  // appointments before the cutoff that are still loaded are not double counted
  assert.equal(calcBalance(pk, appts, { before: '2026-07-01', rolled: 8 }).used, 13);
});
test('using more sessions than bought goes negative instead of hiding it', () => {
  const b = calcBalance([P('a', 2, '2026-01-01')], many(3, '2026-02'));
  assert.equal(b.left, -1);
  assert.equal(b.over, 1);
});
test('couples share one package balance', () => {
  const b = calcBalance([P('a', 20, '2026-01-01')], [A('2026-01-02', 'completed'), A('2026-01-02', 'completed', { time: '10:00' })]);
  assert.equal(b.left, 18);
});

import { allocate, rateOf, travelPay, sessionPay, shiftPay } from '../js/balance.js';
test('allocation follows FIFO and marks overflow', () => {
  const pk = [{ id: 'a', sessions: 2, date: '2026-01-01', price: 200 }, { id: 'b', sessions: 2, date: '2026-02-01', price: 300 }];
  const ap = ['01', '02', '03', '04', '05'].map((d, i) => ({ id: 'x' + i, date: '2026-03-' + d, time: '09:00', outcome: 'completed' }));
  const { byAppt } = allocate(pk, ap);
  assert.deepEqual(Object.values(byAppt), ['a', 'a', 'b', 'b', null]);
  assert.equal(rateOf(pk[0]), 100);
  assert.equal(rateOf(pk[1]), 150);
});
test('closed package stops taking sessions after its used count', () => {
  const pk = [{ id: 'a', sessions: 10, date: '2026-01-01', closed: true, forfeit: 8 }, { id: 'b', sessions: 10, date: '2026-02-01' }];
  const ap = [1, 2, 3].map(i => ({ id: 'x' + i, date: '2026-01-0' + i, time: '09:00', outcome: 'completed' }));
  assert.deepEqual(Object.values(allocate(pk, ap).byAppt), ['a', 'a', 'b']);
});
test('travel pay rounds each drive up to 30-minute blocks', () => {
  assert.deepEqual([0, 1, 15, 30, 31, 50, 60, 61].map(m => travelPay(m)), [0, 10, 10, 10, 20, 20, 20, 30]);
});
test('session pay: flat per session, separate late/no-show amount', () => {
  const t = { perSession: 40, lateNoShow: 20 };
  assert.equal(sessionPay({ outcome: 'completed' }, t), 40);
  assert.equal(sessionPay({ outcome: 'noshow' }, t), 20);
  assert.equal(sessionPay({ outcome: null }, t), 0);
  assert.equal(sessionPay({ outcome: 'late' }, { perSession: 40 }), 0);
});

test('trainer pay scales with session length (rates are per 60 minutes)', () => {
  const t = { perSession: 50, lateNoShow: 20 };
  assert.equal(sessionPay({ outcome: 'completed', dur: 30 }, t), 25);
  assert.equal(sessionPay({ outcome: 'completed', dur: 60 }, t), 50);
  assert.equal(sessionPay({ outcome: 'completed', dur: 45 }, t), 37.5);
  assert.equal(sessionPay({ outcome: 'completed', dur: 90 }, t), 75);
  assert.equal(sessionPay({ outcome: 'completed' }, t), 50);
  assert.equal(sessionPay({ outcome: 'noshow', dur: 30 }, t), 10);
});

test('paid time: regular rate by length, or a custom amount', () => {
  const t = { perSession: 50, lateNoShow: 20 };
  assert.equal(shiftPay({ dur: 60 }, t), 50);
  assert.equal(shiftPay({ dur: 120 }, t), 100);
  assert.equal(shiftPay({ dur: 30 }, t), 25);
  assert.equal(shiftPay({ dur: 120, pay: 75 }, t), 75);
  assert.equal(shiftPay({ dur: 60, pay: 0 }, t), 0);
  assert.equal(shiftPay({ dur: 60, pay: null }, t), 50);
  assert.equal(shiftPay({ dur: 60 }, null), 0);
});
