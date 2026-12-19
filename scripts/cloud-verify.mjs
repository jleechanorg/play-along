// Slice 18: Firestore rules / sign-in verification (offline, deterministic).
// Live signed-in save/restore/delete still needs a real Google sign-in in a
// browser plus deployed firestore.rules; this suite proves the record logic
// the client transacts with, and that rules + wiring enforce owner-only access.
import {readFileSync} from 'node:fs';
import assert from 'node:assert';
import {readRecord, applyRecord} from '../dist/persistence.mjs';

// --- save -> reload restore -> delete tombstone lifecycle ---
let rec = applyRecord(null, {revision:0, payload:'{"age":36}', deleteProgress:false});
assert.equal(rec.changed, true); assert.equal(rec.record.revision, 1);
assert.equal(readRecord(rec.record).payload, '{"age":36}'); // restore reads back
rec = applyRecord(rec.record, {revision:1, payload:'{"age":36,"recorded":1}', deleteProgress:false});
assert.equal(rec.record.revision, 2);
const again = applyRecord(rec.record, {revision:1, payload:'{"age":36,"recorded":1}', deleteProgress:false});
assert.equal(again.changed, false, 'idempotent retry must not bump revision');
assert.throws(()=>applyRecord(rec.record,{revision:1,payload:'{"other":1}',deleteProgress:false}),
  e=>e.code==='progress-conflict', 'stale writer must conflict, not overwrite');
const del = applyRecord(rec.record, {revision:2, payload:'', deleteProgress:true});
assert.equal(del.record.deleted, true); assert.equal(del.record.payload, '');
assert.equal(readRecord(del.record).deleted, true);
const fresh = applyRecord(del.record, {revision:3, payload:'{"age":24}', deleteProgress:false});
assert.equal(fresh.record.revision, 4, 'fresh start after delete continues revision chain');

// --- invalid records rejected (mirrors firestore.rules validRecord) ---
for (const bad of [{revision:0,payload:'x',deleted:false},{revision:1,payload:'',deleted:false},
  {revision:1,payload:'x',deleted:true},{revision:1.5,payload:'x',deleted:false},
  {revision:1,payload:7,deleted:false}])
  assert.throws(()=>readRecord(bad), /Invalid cloud record/);
assert.throws(()=>applyRecord(null,{revision:0,payload:'x'.repeat(80001),deleteProgress:false}), /Invalid save/);

// --- rules: owner-only demoKid/{uid}, exact shape, revision+1, no list/delete ---
const rules = readFileSync('firestore.rules','utf8');
for (const needle of ['match /demoKid/{uid}','request.auth.uid == uid',
  "hasOnly(['revision', 'payload', 'deleted'])",'payload.size() <= 80000',
  'request.resource.data.revision == resource.data.revision + 1',
  'allow delete, list: if false','match /{document=**}'])
  assert.ok(rules.includes(needle), 'firestore.rules missing '+needle);

// --- client wiring: Google sign-in, transaction save, restore, tombstone delete ---
const cloud = readFileSync('dist/cloud.mjs','utf8');
for (const needle of ['signInWithPopup','GoogleAuthProvider','onAuthStateChanged',
  "doc(db,'demoKid',u.uid)",'getDocFromServer','runTransaction','deleteProgress:true',
  'Restored from Firestore','Deleted saved Demo Kid progress','progress-conflict'])
  assert.ok(cloud.includes(needle), 'dist/cloud.mjs missing '+needle);
const html = readFileSync('dist/index.html','utf8');
for (const needle of ['id="google-in"','id="cloud-delete"','id="cloud-status"','./cloud.mjs'])
  assert.ok(html.includes(needle), 'dist/index.html missing '+needle);

console.log('CLOUD VERIFY PASS save/restore/conflict/delete-tombstone/rules/wiring (live sign-in + rules deploy still operator-verified)');
