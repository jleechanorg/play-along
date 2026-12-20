// Web Firebase backend for cloudSync (Lane C slice 2). Config is the same
// public web config the legacy dist/cloud.mjs client used; access is
// enforced by Firestore rules (owner-only demoKid/{uid}), not this
// identifier. Native sign-in is out of web-only scope: App only creates
// this backend on web, so guest flow is untouched elsewhere.
import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore, runTransaction } from 'firebase/firestore';
import type { CloudBackend } from './cloudSync.ts';

const app = initializeApp({
apiKey:'AIzaSyCSqzWnYWMM2pgTdWSTKjjN0L_rz6R_--s',
  authDomain:'play-trails-demo.firebaseapp.com',
  projectId:'play-trails-demo',
  appId:'1:1079315884362:web:4d121d2189e9678564b9b3',
});
const auth = getAuth(app);
const db = getFirestore(app);

export function createWebCloudBackend(): CloudBackend {
  return {
    onAuth: cb => onAuthStateChanged(auth, u => cb(u?.uid ?? null)),
    signIn: async () => { await signInWithPopup(auth, new GoogleAuthProvider()); },
    signOut: async () => { await signOut(auth); },
    load: async uid => {
      const snap = await getDocFromServer(doc(db, 'demoKid', uid));
      return snap.exists() ? snap.data() : null;
    },
    transact: (uid, fn) => runTransaction(db, async tx => {
      const ref = doc(db, 'demoKid', uid);
      const snap = await tx.get(ref);
      const out = fn(snap.exists() ? snap.data() : null);
      if (out.changed) tx.set(ref, out.record);
      return out.record;
    }),
  };
}
