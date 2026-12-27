import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

const STATE_KEY = '__playAlongCloudTestState';

function resetState() {
  globalThis[STATE_KEY] = {
    initCalls: [],
    getAuthCalls: [],
    getFirestoreCalls: [],
    onAuthCalls: [],
    signInCalls: [],
    signOutCalls: [],
    docCalls: [],
    getDocCalls: [],
    transactionCalls: [],
    txGetCalls: [],
    txSetCalls: [],
    authUnsubscribe: () => {},
    snapshot: { exists: () => false, data: () => undefined },
    errors: {},
  };
}

resetState();

const appMock = `
const st = () => globalThis.${STATE_KEY};
export function initializeApp(config) {
  const app = { __mockApp: true, config };
  st().initCalls.push(config);
  return app;
}
`;

const authMock = `
const st = () => globalThis.${STATE_KEY};
export class GoogleAuthProvider {
  constructor() { this.__mockGoogleProvider = true; }
}
export function getAuth(app) {
  const auth = { __mockAuth: true, app };
  st().getAuthCalls.push(app);
  return auth;
}
export function onAuthStateChanged(auth, cb) {
  st().onAuthCalls.push({ auth, cb });
  return st().authUnsubscribe;
}
export async function signInWithPopup(auth, provider) {
  st().signInCalls.push({ auth, provider });
  if (st().errors.signIn) throw st().errors.signIn;
  return { user: { uid: 'popup-user' } };
}
export async function signOut(auth) {
  st().signOutCalls.push(auth);
  if (st().errors.signOut) throw st().errors.signOut;
}
`;

const firestoreMock = `
const st = () => globalThis.${STATE_KEY};
export function getFirestore(app) {
  const db = { __mockDb: true, app };
  st().getFirestoreCalls.push(app);
  return db;
}
export function doc(db, collection, id) {
  const ref = { __mockDoc: true, db, collection, id };
  st().docCalls.push({ db, collection, id });
  return ref;
}
export async function getDocFromServer(ref) {
  st().getDocCalls.push(ref);
  if (st().errors.getDoc) throw st().errors.getDoc;
  return st().snapshot;
}
export async function runTransaction(db, updater) {
  st().transactionCalls.push(db);
  if (st().errors.runTransaction) throw st().errors.runTransaction;
  const tx = {
    get: async (ref) => {
      st().txGetCalls.push(ref);
      return st().snapshot;
    },
    set: (ref, record) => {
      st().txSetCalls.push({ ref, record });
    },
  };
  return await updater(tx);
}
`;

const mocks = {
  'firebase/app': `data:text/javascript;base64,${Buffer.from(appMock).toString('base64')}`,
  'firebase/auth': `data:text/javascript;base64,${Buffer.from(authMock).toString('base64')}`,
  'firebase/firestore': `data:text/javascript;base64,${Buffer.from(firestoreMock).toString('base64')}`,
};

const hookSource = `
const mocks = ${JSON.stringify(mocks)};
export async function resolve(specifier, context, nextResolve) {
  if (specifier in mocks) {
    return { url: mocks[specifier], shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
`;

register(`data:text/javascript;base64,${Buffer.from(hookSource).toString('base64')}`);

const { createWebCloudBackend } = await import('../src/cloud.ts');

const initSnapshot = {
  initCalls: [...globalThis[STATE_KEY].initCalls],
  getAuthCalls: [...globalThis[STATE_KEY].getAuthCalls],
  getFirestoreCalls: [...globalThis[STATE_KEY].getFirestoreCalls],
};

function clearRuntimeCalls() {
  const s = globalThis[STATE_KEY];
  s.onAuthCalls.length = 0;
  s.signInCalls.length = 0;
  s.signOutCalls.length = 0;
  s.docCalls.length = 0;
  s.getDocCalls.length = 0;
  s.transactionCalls.length = 0;
  s.txGetCalls.length = 0;
  s.txSetCalls.length = 0;
  s.snapshot = { exists: () => false, data: () => undefined };
  s.errors = {};
}

test('initializes Firebase app, auth, and firestore with demo project config', () => {
  assert.equal(initSnapshot.initCalls.length, 1);
  const cfg = initSnapshot.initCalls[0];
  assert.equal(cfg.projectId, 'play-trails-demo');
  assert.equal(cfg.authDomain, 'play-trails-demo.firebaseapp.com');
  assert.equal(cfg.appId, '1:1079315884362:web:4d121d2189e9678564b9b3');
  assert.equal(typeof cfg.apiKey, 'string');
  assert.ok(cfg.apiKey.length > 0);
  assert.equal(initSnapshot.getAuthCalls.length, 1);
  assert.equal(initSnapshot.getFirestoreCalls.length, 1);
  assert.equal(initSnapshot.getAuthCalls[0].__mockApp, true);
  assert.equal(initSnapshot.getFirestoreCalls[0].__mockApp, true);
});

test('onAuth maps user uid or null and returns unsubscribe callback', () => {
  clearRuntimeCalls();
  const s = globalThis[STATE_KEY];
  const unsub = () => {};
  s.authUnsubscribe = unsub;

  const backend = createWebCloudBackend();
  const seen = [];
  const returned = backend.onAuth(uid => seen.push(uid));

  assert.equal(returned, unsub);
  assert.equal(s.onAuthCalls.length, 1);
  assert.equal(s.onAuthCalls[0].auth.__mockAuth, true);

  s.onAuthCalls[0].cb({ uid: 'uid-123' });
  s.onAuthCalls[0].cb(null);
  s.onAuthCalls[0].cb(undefined);
  assert.deepEqual(seen, ['uid-123', null, null]);
});

test('signIn uses GoogleAuthProvider popup and resolves void', async () => {
  clearRuntimeCalls();
  const s = globalThis[STATE_KEY];
  const backend = createWebCloudBackend();

  const result = await backend.signIn();
  assert.equal(result, undefined);
  assert.equal(s.signInCalls.length, 1);
  assert.equal(s.signInCalls[0].auth.__mockAuth, true);
  assert.equal(s.signInCalls[0].provider.__mockGoogleProvider, true);
});

test('signOut delegates to Firebase auth signOut', async () => {
  clearRuntimeCalls();
  const s = globalThis[STATE_KEY];
  const backend = createWebCloudBackend();

  const result = await backend.signOut();
  assert.equal(result, undefined);
  assert.equal(s.signOutCalls.length, 1);
  assert.equal(s.signOutCalls[0].__mockAuth, true);
});

test('load reads demoKid/{uid} from server and handles missing vs existing docs', async () => {
  clearRuntimeCalls();
  const s = globalThis[STATE_KEY];
  const backend = createWebCloudBackend();

  s.snapshot = { exists: () => false, data: () => ({ stale: true }) };
  assert.equal(await backend.load('u-missing'), null);
  assert.deepEqual(
    s.docCalls.map(c => ({ collection: c.collection, id: c.id })),
    [{ collection: 'demoKid', id: 'u-missing' }],
  );
  assert.equal(s.getDocCalls.length, 1);

  const payload = { version: 2, payload: 'abc' };
  s.snapshot = { exists: () => true, data: () => payload };
  assert.deepEqual(await backend.load('u-found'), payload);
  assert.deepEqual(s.docCalls[1], { db: s.docCalls[1].db, collection: 'demoKid', id: 'u-found' });
});

test('transact writes only when fn returns changed: true and always returns out.record', async () => {
  clearRuntimeCalls();
  const s = globalThis[STATE_KEY];
  const backend = createWebCloudBackend();

  const existing = { version: 1, payload: 'old' };
  const next = { version: 2, payload: 'new' };
  s.snapshot = { exists: () => true, data: () => existing };

  let received = undefined;
  const outChanged = await backend.transact('u-tx', current => {
    received = current;
    return { changed: true, record: next };
  });
  assert.deepEqual(received, existing);
  assert.deepEqual(outChanged, next);
  assert.equal(s.transactionCalls.length, 1);
  assert.equal(s.txGetCalls.length, 1);
  assert.equal(s.txSetCalls.length, 1);
  assert.equal(s.txSetCalls[0].ref.collection, 'demoKid');
  assert.equal(s.txSetCalls[0].ref.id, 'u-tx');
  assert.deepEqual(s.txSetCalls[0].record, next);

  clearRuntimeCalls();
  s.snapshot = { exists: () => false, data: () => ({ ignored: true }) };
  let missingReceived = 'unset';
  const kept = { version: 0, payload: '' };
  const outUnchanged = await backend.transact('u-noop', current => {
    missingReceived = current;
    return { changed: false, record: kept };
  });
  assert.equal(missingReceived, null);
  assert.deepEqual(outUnchanged, kept);
  assert.equal(s.txGetCalls.length, 1);
  assert.equal(s.txSetCalls.length, 0);
});

test('propagates Firebase errors from signIn, signOut, load, and transact', async () => {
  clearRuntimeCalls();
  const s = globalThis[STATE_KEY];
  const backend = createWebCloudBackend();

  s.errors.signIn = new Error('popup-closed');
  await assert.rejects(() => backend.signIn(), /popup-closed/);

  s.errors.signOut = new Error('signout-failed');
  await assert.rejects(() => backend.signOut(), /signout-failed/);

  s.errors.getDoc = new Error('offline');
  await assert.rejects(() => backend.load('u-err'), /offline/);

  s.errors.runTransaction = new Error('aborted');
  await assert.rejects(() => backend.transact('u-err', () => ({ changed: false, record: null })), /aborted/);
});
