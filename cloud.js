// Связь с Firebase: вход, синхронизация личных данных, общая база тестов.
// Конфиг веб-приложения Firebase — не секрет: доступ к данным защищают правила из firestore.rules.
const config = {
  apiKey: 'AIzaSyDCWyeul9KlKyHX5ERIR0Jx77SMNx7WtpY',
  authDomain: 'universal-tests.firebaseapp.com',
  projectId: 'universal-tests',
  storageBucket: 'universal-tests.firebasestorage.app',
  messagingSenderId: '429746757629',
  appId: '1:429746757629:web:fe3bc18c4e0df07b4dc394',
};

export const enabled = !!config;

const CDN = 'https://www.gstatic.com/firebasejs/10.12.2/';
let A, F, auth, db;
if (enabled) {
  // firestore-lite заметно легче полного SDK; realtime-подписки нам не нужны
  const [{ initializeApp }, a, f] = await Promise.all([
    import(CDN + 'firebase-app.js'), import(CDN + 'firebase-auth.js'), import(CDN + 'firebase-firestore-lite.js'),
  ]);
  A = a; F = f;
  const app = initializeApp(config);
  auth = A.getAuth(app);
  auth.languageCode = 'ru';
  db = F.getFirestore(app);
}

// ---------- Вход ----------
export const onUser = cb => A.onAuthStateChanged(auth, cb);
export const signIn = (email, pw) => A.signInWithEmailAndPassword(auth, email, pw);
export async function signUp(name, email, pw) {
  const { user } = await A.createUserWithEmailAndPassword(auth, email, pw);
  await A.updateProfile(user, { displayName: name });
  await A.sendEmailVerification(user);
  return user;
}
export const resetPassword = email => A.sendPasswordResetEmail(auth, email);
export const resendVerification = () => A.sendEmailVerification(auth.currentUser);
export const signOut = () => A.signOut(auth);
// После перехода по ссылке из письма токен ещё старый — обновляем, чтобы правила увидели email_verified
export async function refreshUser() {
  await auth.currentUser.reload();
  await auth.currentUser.getIdToken(true);
  return auth.currentUser;
}
export async function isAdmin(uid) {
  try { return (await F.getDoc(F.doc(db, 'admins', uid))).exists(); } catch { return false; }
}

// ---------- Личные данные ----------
// Каждый ключ localStorage — отдельный документ users/{uid}/kv/{key} с JSON-строкой:
// так не приходится подгонять данные под типы Firestore.
// shortcut: документ Firestore до 1 МБ — если у человека очень много своих тестов, myTests не влезет; тогда разбить по документам.
export async function pullAll(uid) {
  const snap = await F.getDocs(F.collection(db, 'users', uid, 'kv'));
  const out = {};
  snap.forEach(d => { try { out[d.id] = JSON.parse(d.data().json); } catch {} });
  return out;
}
export const push = (uid, key, val) => F.setDoc(F.doc(db, 'users', uid, 'kv', key), { json: JSON.stringify(val) });

// ---------- Общая база ----------
// tests/{id} — короткая карточка для списка, testData/{id} — сами вопросы (грузятся только при запуске).
export async function listTests() {
  const snap = await F.getDocs(F.query(F.collection(db, 'tests'), F.orderBy('createdAt', 'desc')));
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}
export async function getTest(id) {
  const d = await F.getDoc(F.doc(db, 'testData', id));
  if (!d.exists()) throw new Error('тест удалён');
  return JSON.parse(d.data().json);
}
export async function publish(user, title, questions) {
  const ref = F.doc(F.collection(db, 'tests'));
  const b = F.writeBatch(db);
  b.set(ref, { title, count: questions.length, authorUid: user.uid, authorName: user.displayName || 'Без имени', createdAt: F.serverTimestamp() });
  b.set(F.doc(db, 'testData', ref.id), { json: JSON.stringify(questions) });
  await b.commit();
  return ref.id;
}
export async function removeTest(id) {
  const b = F.writeBatch(db);
  b.delete(F.doc(db, 'testData', id));
  b.delete(F.doc(db, 'tests', id));
  await b.commit();
}
