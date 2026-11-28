// Firebase 연결 (Auth + Firestore)
// 웹 앱 설정값은 공개용 식별자(비밀 아님)이므로 코드에 포함한다.
// 접근 제어는 Firestore 보안 규칙(firestore.rules)과 Authentication 이 담당한다.
// .env.local 의 VITE_FIREBASE_* 값이 있으면 그것을 우선 사용한다(다른 프로젝트로 테스트할 때).
import { initializeApp } from 'firebase/app';
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signInAnonymously,
  signOut,
} from 'firebase/auth';
import { getFirestore, doc, getDoc, setDoc, addDoc, collection, serverTimestamp, getDocs, query, orderBy, limit } from 'firebase/firestore';

const DEFAULT_CONFIG = {
  apiKey: 'AIzaSyCMz9t62IiCqJmOGoIdBNLma2bdjxXsHjo',
  authDomain: 'causchoolbasebal.firebaseapp.com',
  projectId: 'causchoolbasebal',
  storageBucket: 'causchoolbasebal.firebasestorage.app',
  messagingSenderId: '1059988012373',
  appId: '1:1059988012373:web:3b4744f264942c109603dc',
  measurementId: 'G-ETRJN769KX',
};

const env = import.meta.env;
const config = env.VITE_FIREBASE_API_KEY
  ? {
      apiKey: env.VITE_FIREBASE_API_KEY,
      authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
      projectId: env.VITE_FIREBASE_PROJECT_ID,
      storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET,
      messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID,
      appId: env.VITE_FIREBASE_APP_ID,
    }
  : DEFAULT_CONFIG;

// ?offline 을 붙이면 Firebase 없이 브라우저 저장소로만 동작 (개발·테스트용)
const forceOffline = typeof location !== 'undefined' && new URLSearchParams(location.search).has('offline');
export const firebaseEnabled = !forceOffline && Boolean(config.apiKey && config.projectId);

let auth = null;
let db = null;
if (firebaseEnabled) {
  const app = initializeApp(config);
  auth = getAuth(app);
  db = getFirestore(app);
}

// ---------- 로컬 모드 대체 구현 ----------
const LOCAL_USER_KEY = 'cau-baseball:user';
const localListeners = new Set();
function readLocalUser() {
  try { return JSON.parse(localStorage.getItem(LOCAL_USER_KEY)); } catch { return null; }
}
function setLocalUser(u) {
  try { u ? localStorage.setItem(LOCAL_USER_KEY, JSON.stringify(u)) : localStorage.removeItem(LOCAL_USER_KEY); } catch {}
  localListeners.forEach((fn) => fn(u));
}

export function watchAuth(cb) {
  if (firebaseEnabled) {
    return onAuthStateChanged(auth, (u) => cb(u ? { uid: u.uid, email: u.email, isGuest: u.isAnonymous } : null));
  }
  localListeners.add(cb);
  cb(readLocalUser());
  return () => localListeners.delete(cb);
}

export async function loginWithEmail(email, password) {
  if (!firebaseEnabled) {
    setLocalUser({ uid: 'local-' + email, email, isGuest: false });
    return;
  }
  await signInWithEmailAndPassword(auth, email, password);
}

export async function signUpWithEmail(email, password) {
  if (!firebaseEnabled) {
    setLocalUser({ uid: 'local-' + email, email, isGuest: false });
    return;
  }
  await createUserWithEmailAndPassword(auth, email, password);
}

export async function loginAsGuest() {
  if (!firebaseEnabled) {
    setLocalUser({ uid: 'local-guest', email: null, isGuest: true });
    return;
  }
  await signInAnonymously(auth);
}

export async function logout() {
  if (!firebaseEnabled) return setLocalUser(null);
  await signOut(auth);
}

// ---------- 데이터 ----------
// users/{uid} : { team, opponentId, settings, updatedAt }
export async function loadProfile(uid) {
  if (!firebaseEnabled) {
    try { return JSON.parse(localStorage.getItem('cau-baseball:profile:' + uid)); } catch { return null; }
  }
  const snap = await getDoc(doc(db, 'users', uid));
  return snap.exists() ? snap.data() : null;
}

export async function saveProfile(uid, data) {
  if (!firebaseEnabled) {
    try { localStorage.setItem('cau-baseball:profile:' + uid, JSON.stringify(data)); } catch {}
    return;
  }
  await setDoc(doc(db, 'users', uid), { ...data, updatedAt: serverTimestamp() }, { merge: true });
}

// users/{uid}/games : 경기 결과 기록
export async function saveGameResult(uid, result) {
  if (!firebaseEnabled) {
    try {
      const key = 'cau-baseball:games:' + uid;
      const list = JSON.parse(localStorage.getItem(key) || '[]');
      list.unshift({ ...result, playedAt: Date.now() });
      localStorage.setItem(key, JSON.stringify(list.slice(0, 50)));
    } catch {}
    return;
  }
  await addDoc(collection(db, 'users', uid, 'games'), { ...result, playedAt: serverTimestamp() });
}

// 최근 경기 기록 (최신순)
export async function loadGames(uid, n = 100) {
  if (!firebaseEnabled) {
    try { return JSON.parse(localStorage.getItem('cau-baseball:games:' + uid) || '[]').slice(0, n); } catch { return []; }
  }
  const snap = await getDocs(query(collection(db, 'users', uid, 'games'), orderBy('playedAt', 'desc'), limit(n)));
  return snap.docs.map((d) => {
    const g = d.data();
    return { id: d.id, ...g, playedAt: g.playedAt?.toMillis?.() ?? g.playedAt ?? null };
  });
}

export function authErrorMessage(e) {
  const map = {
    'auth/invalid-email': '이메일 형식이 올바르지 않습니다.',
    'auth/missing-password': '비밀번호를 입력하세요.',
    'auth/weak-password': '비밀번호는 6자 이상이어야 합니다.',
    'auth/email-already-in-use': '이미 가입된 이메일입니다.',
    'auth/invalid-credential': '이메일 또는 비밀번호가 올바르지 않습니다.',
    'auth/user-not-found': '가입되지 않은 이메일입니다.',
    'auth/wrong-password': '비밀번호가 올바르지 않습니다.',
    'auth/too-many-requests': '시도가 너무 많습니다. 잠시 후 다시 시도하세요.',
    'auth/operation-not-allowed': 'Firebase 콘솔에서 해당 로그인 방식을 활성화하세요.',
  };
  return map[e?.code] || e?.message || '알 수 없는 오류';
}
