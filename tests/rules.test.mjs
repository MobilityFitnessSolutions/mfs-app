// Security rule tests. Run in the Firestore emulator by GitHub Actions before rules are deployed.
import test, { before, after } from 'node:test';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc, collection, query, where, getDocs } from 'firebase/firestore';

let env;
const ADMIN = '5ecudollars@gmail.com', JOHNNY = 'johnny@test.com', SAM = 'sam@test.com', CLIENT = 'barb@test.com', OTHER = 'stranger@test.com';
const as = email => env.authenticatedContext(email, { email, email_verified: true }).firestore();
const appt = (o = {}) => ({ clientId: 'c1', trainerId: 'tJ', date: '2027-01-05', time: '09:00', dur: 60, outcome: null, cancelled: false, team: ['tA', 'tJ'], ...o });

before(async () => {
  env = await initializeTestEnvironment({ projectId: 'demo-mfs', firestore: { rules: readFileSync('firestore.rules', 'utf8'), host: '127.0.0.1', port: 8080 } });
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'staff', JOHNNY), { trainerId: 'tJ', name: 'Johnny' });
    await setDoc(doc(db, 'staff', SAM), { trainerId: 'tS', name: 'Sam' });
    await setDoc(doc(db, 'clientAccess', CLIENT), { clientId: 'c1', name: 'Barb' });
    await setDoc(doc(db, 'trainers', 'tJ'), { name: 'Johnny Calhoun' });
    await setDoc(doc(db, 'trainerPay', 'tJ'), { perSession: 40 });
    await setDoc(doc(db, 'pkgPrice', 'p1'), { price: 900, clientId: 'c1' });
    await setDoc(doc(db, 'clientRate', 'c1'), { rate: 95 });
    await setDoc(doc(db, 'clients', 'c1'), { name: 'Barb', trainerId: 'tJ', team: ['tA', 'tJ'], health: 'knee' });
    await setDoc(doc(db, 'clients', 'c2'), { name: 'Frank', trainerId: 'tA', team: ['tA'], health: 'hip' });
    await setDoc(doc(db, 'packages', 'p1'), { clientId: 'c1', sessions: 10, team: ['tA', 'tJ'] });
    await setDoc(doc(db, 'packages', 'p2'), { clientId: 'c2', sessions: 10, team: ['tA'] });
    await setDoc(doc(db, 'appts', 'a1'), appt());
    await setDoc(doc(db, 'appts', 'a2'), appt({ clientId: 'c2', trainerId: 'tA', team: ['tA'] }));
    await setDoc(doc(db, 'appts', 'a3'), appt({ outcome: 'completed' }));
    await setDoc(doc(db, 'apptNotes', 'a3'), { note: 'sore knee', clientId: 'c1', trainerId: 'tJ', team: ['tA', 'tJ'], date: '2027-01-05' });
    await setDoc(doc(db, 'settings', 'rollup'), { before: '2026-07-01', used: { c1: 3 } });
    await setDoc(doc(db, 'settings', 'main'), { low: 2 });
  });
});
after(async () => { await env.cleanup(); });

test('admin can read everything', async () => {
  const db = as(ADMIN);
  for (const p of ['clients/c2', 'trainerPay/tJ', 'apptNotes/a3', 'settings/rollup']) await assertSucceeds(getDoc(doc(db, p)));
});
test('trainer sees team clients only (query and single read)', async () => {
  const db = as(JOHNNY);
  await assertSucceeds(getDocs(query(collection(db, 'clients'), where('team', 'array-contains', 'tJ'))));
  await assertSucceeds(getDoc(doc(db, 'clients', 'c1')));
  await assertFails(getDoc(doc(db, 'clients', 'c2')));
  await assertFails(getDocs(collection(db, 'clients')));
});
test('trainer sees team appointments, packages and notes only', async () => {
  const db = as(JOHNNY);
  for (const col of ['appts', 'packages', 'apptNotes']) {
    await assertSucceeds(getDocs(query(collection(db, col), where('team', 'array-contains', 'tJ'))));
    await assertFails(getDocs(collection(db, col)));
  }
  await assertFails(getDoc(doc(db, 'appts', 'a2')));
  await assertFails(getDoc(doc(db, 'packages', 'p2')));
});
test('trainer cannot read pay or the history summary', async () => {
  const db = as(JOHNNY);
  await assertFails(getDoc(doc(db, 'trainerPay', 'tJ')));
  await assertFails(getDoc(doc(db, 'settings', 'rollup')));
  await assertSucceeds(getDoc(doc(db, 'settings', 'main')));
});
test('trainer can book a team client under own name', async () => {
  await assertSucceeds(setDoc(doc(as(JOHNNY), 'appts', 'n1'), appt()));
});
test('trainer cannot book a client outside the team, for someone else, or with a fake team', async () => {
  const db = as(JOHNNY);
  await assertFails(setDoc(doc(db, 'appts', 'n2'), appt({ clientId: 'c2', team: ['tA', 'tJ'] })));
  await assertFails(setDoc(doc(db, 'appts', 'n3'), appt({ trainerId: 'tA' })));
  await assertFails(setDoc(doc(db, 'appts', 'n4'), appt({ team: ['tJ'] })));
  await assertFails(setDoc(doc(db, 'appts', 'n5'), appt({ note: 'x' })));
  await assertFails(setDoc(doc(db, 'appts', 'n6'), appt({ dur: 5 })));
});
test('trainer can log, cannot switch a logged result, can undo', async () => {
  const db = as(JOHNNY);
  await assertSucceeds(updateDoc(doc(db, 'appts', 'a1'), { outcome: 'completed' }));
  await assertFails(updateDoc(doc(db, 'appts', 'a1'), { outcome: 'noshow' }));
  await assertSucceeds(updateDoc(doc(db, 'appts', 'a1'), { outcome: null }));
  await assertFails(updateDoc(doc(db, 'appts', 'a1'), { clientId: 'c2' }));
  await assertFails(updateDoc(doc(db, 'appts', 'a1'), { trainerId: 'tA' }));
  await assertFails(deleteDoc(doc(db, 'appts', 'a1')));
});
test('trainer can write notes for own appointment only', async () => {
  const db = as(JOHNNY);
  await assertSucceeds(setDoc(doc(db, 'apptNotes', 'a1'), { note: 'ok', clientId: 'c1', trainerId: 'tJ', team: ['tA', 'tJ'], date: '2027-01-05' }));
  await assertFails(setDoc(doc(db, 'apptNotes', 'a2'), { note: 'x', clientId: 'c2', trainerId: 'tA', team: ['tA'], date: '2027-01-05' }));
});
test('a trainer outside the team sees nothing of that client', async () => {
  const db = as(SAM);
  await assertFails(getDoc(doc(db, 'clients', 'c1')));
  await assertSucceeds(getDocs(query(collection(db, 'appts'), where('team', 'array-contains', 'tS'))));
  await assertFails(setDoc(doc(db, 'appts', 'n7'), appt({ trainerId: 'tS', team: ['tA', 'tJ', 'tS'] })));
});
test('client sees own appointments and packages, never notes, others or profiles', async () => {
  const db = as(CLIENT);
  await assertSucceeds(getDocs(query(collection(db, 'appts'), where('clientId', '==', 'c1'))));
  await assertSucceeds(getDocs(query(collection(db, 'packages'), where('clientId', '==', 'c1'))));
  await assertFails(getDocs(query(collection(db, 'appts'), where('clientId', '==', 'c2'))));
  await assertFails(getDoc(doc(db, 'apptNotes', 'a3')));
  await assertFails(getDoc(doc(db, 'clients', 'c1')));
  await assertFails(getDoc(doc(db, 'trainerPay', 'tJ')));
  await assertFails(setDoc(doc(db, 'clientAccess', OTHER), { clientId: 'c2' }));
});
test('nobody can grant themselves access', async () => {
  await assertFails(setDoc(doc(as(OTHER), 'staff', OTHER), { trainerId: 'tJ' }));
  await assertFails(setDoc(doc(as(JOHNNY), 'staff', OTHER), { trainerId: 'tJ' }));
  await assertFails(setDoc(doc(as(JOHNNY), 'clientAccess', OTHER), { clientId: 'c1' }));
  await assertFails(getDoc(doc(as(OTHER), 'clients', 'c1')));
});
test('trainer can reschedule own appointment and undo a log with its notes', async () => {
  const db = as(JOHNNY);
  await assertSucceeds(updateDoc(doc(db, 'appts', 'a3'), { date: '2027-01-06', time: '10:30', dur: 45 }));
  await assertSucceeds(updateDoc(doc(db, 'appts', 'a3'), { outcome: null }));
  await assertSucceeds(deleteDoc(doc(db, 'apptNotes', 'a3')));
  await assertFails(updateDoc(doc(as(SAM), 'appts', 'a1'), { date: '2027-02-01' }));
});
test('client app can read trainer first names; strangers cannot', async () => {
  await env.withSecurityRulesDisabled(async ctx => setDoc(doc(ctx.firestore(), 'pub', 'trainers'), { names: { tJ: 'Johnny' } }));
  await assertSucceeds(getDoc(doc(as(CLIENT), 'pub', 'trainers')));
  await assertFails(getDoc(doc(as(OTHER), 'pub', 'trainers')));
});
test('package prices are owner-only', async () => {
  await assertSucceeds(getDoc(doc(as(ADMIN), 'pkgPrice', 'p1')));
  await assertFails(getDoc(doc(as(JOHNNY), 'pkgPrice', 'p1')));
  await assertFails(getDoc(doc(as(CLIENT), 'pkgPrice', 'p1')));
});
test('trainer can record drive minutes on own session, within limits', async () => {
  const db = as(JOHNNY);
  await assertSucceeds(updateDoc(doc(db, 'appts', 'n1'), { drive: 25 }));
  await assertFails(updateDoc(doc(db, 'appts', 'n1'), { drive: 'lots' }));
  await assertFails(updateDoc(doc(db, 'appts', 'n1'), { drive: 900 }));
});
test('client rates are owner-only', async () => {
  await assertSucceeds(getDoc(doc(as(ADMIN), 'clientRate', 'c1')));
  await assertFails(getDoc(doc(as(JOHNNY), 'clientRate', 'c1')));
  await assertFails(getDoc(doc(as(CLIENT), 'clientRate', 'c1')));
  await assertFails(setDoc(doc(as(JOHNNY), 'clientRate', 'c1'), { rate: 1 }));
});
test('reminders are private to their owner', async () => {
  const ev = { owner: JOHNNY, title: 'Call prospect', date: '2027-01-06', time: '12:00', dur: 30 };
  await assertSucceeds(setDoc(doc(as(JOHNNY), 'events', 'e1'), ev));
  await assertSucceeds(getDocs(query(collection(as(JOHNNY), 'events'), where('owner', '==', JOHNNY))));
  await assertSucceeds(updateDoc(doc(as(JOHNNY), 'events', 'e1'), { title: 'Call prospect back' }));
  await assertFails(getDoc(doc(as(ADMIN), 'events', 'e1')));
  await assertFails(getDocs(query(collection(as(SAM), 'events'), where('owner', '==', JOHNNY))));
  await assertFails(updateDoc(doc(as(JOHNNY), 'events', 'e1'), { owner: SAM }));
  await assertFails(setDoc(doc(as(SAM), 'events', 'e2'), { ...ev }));
  await assertFails(setDoc(doc(as(CLIENT), 'events', 'e3'), { ...ev, owner: CLIENT }));
  await assertSucceeds(deleteDoc(doc(as(JOHNNY), 'events', 'e1')));
});
test('paid time: admin manages, trainer reads only their own', async () => {
  const sh = { trainerId: 'tJ', title: 'Shadowing Alex', date: '2027-01-07', time: '09:00', dur: 120, pay: null, drive: null, note: '' };
  await assertSucceeds(setDoc(doc(as(ADMIN), 'shifts', 's1'), sh));
  await assertSucceeds(setDoc(doc(as(ADMIN), 'shifts', 's2'), { ...sh, trainerId: 'tS', pay: 80 }));
  await assertSucceeds(getDoc(doc(as(JOHNNY), 'shifts', 's1')));
  await assertSucceeds(getDocs(query(collection(as(JOHNNY), 'shifts'), where('trainerId', '==', 'tJ'))));
  await assertFails(getDoc(doc(as(JOHNNY), 'shifts', 's2')));
  await assertFails(getDocs(collection(as(JOHNNY), 'shifts')));
  await assertFails(getDoc(doc(as(CLIENT), 'shifts', 's1')));
  await assertFails(updateDoc(doc(as(JOHNNY), 'shifts', 's1'), { pay: 500 }));
  await assertFails(setDoc(doc(as(JOHNNY), 'shifts', 's3'), sh));
  await assertFails(deleteDoc(doc(as(JOHNNY), 'shifts', 's1')));
  await assertFails(setDoc(doc(as(ADMIN), 'shifts', 's4'), { ...sh, pay: -5 }));
  await assertFails(setDoc(doc(as(ADMIN), 'shifts', 's5'), { ...sh, title: '' }));
  await assertSucceeds(deleteDoc(doc(as(ADMIN), 'shifts', 's1')));
});
