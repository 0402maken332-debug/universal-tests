// Хранилище: localStorage, а не cookies — у cookies лимит ~4 КБ, тесты туда не помещаются.
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { alert('Не удалось сохранить в браузере'); } queueSync(k); },
};

// ---------- Firebase (необязательно: без конфига в cloud.js сайт работает только с localStorage) ----------
const SYNC_KEYS = ['myTests', 'results', 'mistakes', 'progress'];
let cloud = null, user = null, admin = false, cloudTests = null; // cloudTests: null — ещё грузится
const dirty = new Set(); let flushTimer;
function queueSync(k) {
  if (!user || !SYNC_KEYS.includes(k)) return;
  dirty.add(k); clearTimeout(flushTimer); flushTimer = setTimeout(flush, 1000);
}
function flush() {
  if (!user) return Promise.resolve();
  const jobs = [...dirty].map(k => cloud.push(user.uid, k, store.get(k, null)).catch(e => console.warn('sync', k, e)));
  dirty.clear();
  return Promise.all(jobs);
}
addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });

// id своих тестов — это индекс в myTests; сдвигает ключи my:i → my:(i+delta) начиная с from
function shiftMy(from, delta, count) {
  for (const [key, pre] of [['results', ''], ['mistakes', ''], ['progress', 'run/'], ['progress', 'retry/']]) {
    const o = store.get(key, {}), k = j => pre + 'my:' + j, moved = {};
    for (const [name, v] of Object.entries(o)) {
      const m = name.startsWith(pre + 'my:') && +name.slice(pre.length + 3);
      if (m === false || m < from) continue;
      delete o[name];
      if (m + delta >= from && m + delta < count) moved[k(m + delta)] = v;
    }
    store.set(key, Object.assign(o, moved));
  }
}

async function onAuth(u) {
  user = u; admin = u ? await cloud.isAdmin(u.uid) : false;
  const owner = localStorage.getItem('owner');
  if (u) {
    try {
      const remote = await cloud.pullAll(u.uid);
      if (owner === u.uid) {
        // это устройство уже привязано к аккаунту — облако главнее
        for (const k of SYNC_KEYS) remote[k] == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(remote[k]));
      } else {
        // первый вход на этом устройстве: добавляем то, что было без аккаунта, к данным из облака
        const rTests = remote.myTests || [], lTests = store.get('myTests', []);
        if (rTests.length) shiftMy(0, rTests.length, rTests.length + lTests.length);
        localStorage.setItem('myTests', JSON.stringify([...rTests, ...lTests]));
        for (const k of ['results', 'mistakes', 'progress']) localStorage.setItem(k, JSON.stringify({ ...store.get(k, {}), ...(remote[k] || {}) }));
        localStorage.setItem('owner', u.uid);
        SYNC_KEYS.forEach(k => dirty.add(k)); flush();
      }
    } catch (e) { console.warn('pull', e); }
  } else if (owner) {
    // вышли из аккаунта — его данные остаются в облаке, а с устройства убираем
    SYNC_KEYS.forEach(k => localStorage.removeItem(k)); localStorage.removeItem('owner');
  }
  const acct = document.getElementById('acct');
  acct.hidden = false; acct.textContent = u ? (u.displayName || 'Аккаунт') : 'Войти';
  rerenderIdle();
}
// Перерисовать страницу, если человек не проходит тест прямо сейчас
const rerenderIdle = () => { if (!/^#(run|retry)\//.test(location.hash)) route(); };
async function loadCloudTests() {
  try { cloudTests = await cloud.listTests(); } catch (e) { console.warn(e); cloudTests = []; }
  rerenderIdle();
}
const authErr = e => ({
  'auth/invalid-credential': 'Неверная почта или пароль', 'auth/wrong-password': 'Неверная почта или пароль',
  'auth/user-not-found': 'Пользователь не найден', 'auth/invalid-email': 'Некорректная почта',
  'auth/email-already-in-use': 'Эта почта уже зарегистрирована', 'auth/weak-password': 'Пароль должен быть не короче 6 символов',
  'auth/missing-password': 'Введите пароль', 'auth/too-many-requests': 'Слишком много попыток, попробуйте позже',
  'auth/network-request-failed': 'Нет связи с сервером',
}[e.code] || e.message);
const app = document.getElementById('app');
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const shuffle = a => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
// Перемешивает вопросы и варианты один раз на прохождение — порядок сохраняется вместе с прогрессом
const deal = items => shuffle(items).map(x => ({ ...x, options: shuffle(x.options) }));

// Приводит JSON к виду [{q, options: [текст], correct: текст}]; бросает ошибку с понятным текстом.
function normalize(data) {
  const qs = Array.isArray(data) ? data : data?.questions;
  if (!Array.isArray(qs) || !qs.length) throw new Error('Ожидается массив вопросов');
  return qs.map((x, n) => {
    const where = `Вопрос ${n + 1}: `;
    if (!x || typeof x.q !== 'string' || !x.q.trim()) throw new Error(where + 'нет поля "q"');
    const opts = [];
    for (let i = 1; i <= 9; i++) if (x['v' + i] != null && String(x['v' + i]) !== '') opts.push([i, String(x['v' + i])]);
    if (opts.length < 2) throw new Error(where + 'нужно минимум 2 варианта v1…v9');
    const vt = String(x.vt ?? '').trim();
    const idx = /^v?\d$/i.test(vt) ? +vt.replace(/v/i, '') : null;
    const hit = opts.find(([i, t]) => i === idx) || opts.find(([, t]) => t === vt);
    if (!hit) throw new Error(where + `"vt" (${esc(vt)}) не указывает на существующий вариант`);
    return { q: x.q, options: opts.map(o => o[1]), correct: hit[1] };
  });
}

// Переход по адресу; если адрес тот же, hashchange не сработает — тогда рисуем сами.
const go = h => { if (decodeURIComponent(location.hash.slice(1)) === h) route(); else location.hash = h; };
// Ошибки хранятся по id теста: { title, list: [{ q, yours, correct, item }] }
const saveMistakes = (id, title, list) => {
  const m = store.get('mistakes', {});
  if (list.length) m[id] = { title, list }; else delete m[id];
  store.set('mistakes', m);
};
const reviewHtml = list => list.length ? `<ol class="review">${list.map(w => `<li><div class="rq">${esc(w.q)}</div>
  <div class="ra bad">Ваш ответ: ${esc(w.yours)}</div><div class="ra ok">Правильно: ${esc(w.correct)}</div></li>`).join('')}</ol>`
  : '<div class="empty">Ошибок нет — все ответы верные.</div>';

// Незаконченные прохождения: { 'run/<id>' | 'retry/<id>': { title, qs, n, score, wrong } }
const setProgress = (key, val) => { const p = store.get('progress', {}); if (val) p[key] = val; else delete p[key]; store.set('progress', p); };

let shared = [];
async function loadShared() {
  try { shared = await (await fetch('tests/index.json')).json(); } catch { shared = []; }
}

function home() {
  const mine = store.get('myTests', []);
  const results = store.get('results', {});
  const mistakes = store.get('mistakes', {});
  const progress = store.get('progress', {});
  const all = [...shared, ...(cloudTests || [])];
  const runLabel = id => { const p = progress['run/' + id]; return p ? `Продолжить (${p.n}/${p.qs.length})` : 'Пройти'; };
  const res = id => results[id] ? ` · последний: <b>${results[id].score}/${results[id].total}</b>` : '';
  const card = (t, id, extra = '') => `<li class="card"><div class="t">${esc(t.title)}</div>
    <div class="muted">${t.count ?? '?'} вопр.${t.authorName ? ` · автор: ${esc(t.authorName)}` : ''}${res(id)}</div>
    <div class="actions"><button class="primary" data-run="${esc(id)}">${runLabel(id)}</button>${mistakes[id] ? `<button data-mis="${esc(id)}">Ошибки (${mistakes[id].list.length})</button>` : ''}${extra}</div></li>`;
  app.innerHTML = `
    <h1>Тесты</h1>
    <div class="toolbar"><button class="primary" id="upload">Загрузить тест (.json)</button><input type="file" accept=".json,application/json" hidden id="file">
    <a href="#docs">Формат файла</a></div>
    <p id="msg" class="err"></p>
    <h2>Мои тесты</h2>
    ${mine.length ? `<ul class="grid">${mine.map((t, i) => card({ ...t, count: t.questions.length }, 'my:' + i,
      `${user ? `<button data-pub="${i}">Опубликовать</button>` : ''}<button data-del="${i}" aria-label="Удалить тест">✕</button>`)).join('')}</ul>` : '<div class="empty">Пока нет. Загрузите свой JSON.</div>'}
    <h2>Общая база</h2>
    ${cloud && !user ? '<p class="muted"><a href="#login">Войдите</a>, чтобы публиковать свои тесты в общую базу и синхронизировать прогресс.</p>' : ''}
    ${all.length ? `<ul class="grid">${all.map(t => t.id
      ? card(t, 'fb:' + t.id, user && (t.authorUid === user.uid || admin) ? `<button data-unpub="${esc(t.id)}" aria-label="Удалить из общей базы">✕</button>` : '')
      : card(t, 'db:' + t.file)).join('')}</ul>` : ''}
    ${cloud && cloudTests === null ? '<p class="muted">Загружаю тесты пользователей…</p>' : ''}
    ${!all.length && !(cloud && cloudTests === null) ? '<div class="empty">Не удалось загрузить список.</div>' : ''}`;

  document.getElementById('upload').onclick = () => document.getElementById('file').click();

  document.getElementById('file').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      normalize(data);
      const title = data.title || f.name.replace(/\.json$/i, '');
      store.set('myTests', [...mine, { title, questions: Array.isArray(data) ? data : data.questions }]);
      home();
    } catch (err) { document.getElementById('msg').textContent = 'Ошибка в файле: ' + err.message; }
  };
  app.querySelectorAll('[data-del]').forEach(b => b.onclick = () => {
    if (!confirm('Удалить тест?')) return;
    const i = +b.dataset.del;
    mine.splice(i, 1); store.set('myTests', mine);
    shiftMy(i, -1, mine.length); // сдвигаем сохранённые результаты, ошибки и прогресс
    home();
  });
  app.querySelectorAll('[data-pub]').forEach(b => b.onclick = async () => {
    const t = mine[+b.dataset.pub], msg = document.getElementById('msg');
    if (!user.emailVerified) { alert('Сначала подтвердите почту — ссылка в письме. Затем нажмите «Я подтвердил» на странице аккаунта.'); return go('login'); }
    if (!confirm(`Опубликовать «${t.title}» в общую базу? Его увидят все посетители сайта.`)) return;
    b.disabled = true;
    try {
      normalize(t.questions);
      if (JSON.stringify(t.questions).length > 900000) throw new Error('тест слишком большой (больше ~900 КБ)');
      await cloud.publish(user, t.title.slice(0, 200), t.questions);
      await loadCloudTests();
    } catch (e) { b.disabled = false; msg.textContent = 'Не удалось опубликовать: ' + (e.code === 'permission-denied' ? 'нет прав (подтверждена ли почта?)' : e.message); }
  });
  app.querySelectorAll('[data-unpub]').forEach(b => b.onclick = async () => {
    if (!confirm('Удалить тест из общей базы для всех?')) return;
    b.disabled = true;
    try { await cloud.removeTest(b.dataset.unpub); await loadCloudTests(); }
    catch (e) { b.disabled = false; document.getElementById('msg').textContent = 'Не удалось удалить: ' + e.message; }
  });
  app.querySelectorAll('[data-run]').forEach(b => b.onclick = () => go('run/' + b.dataset.run));
  app.querySelectorAll('[data-mis]').forEach(b => b.onclick = () => go('mistakes/' + b.dataset.mis));
}

// retry = { title, items } — пройти заново только ошибки, без загрузки и без записи счёта
async function run(id, retry) {
  const pkey = (retry ? 'retry/' : 'run/') + id;
  const saved = store.get('progress', {})[pkey];
  let title, raw, qs;
  if (saved) ({ title, qs } = saved);
  else if (retry) { title = retry.title; qs = deal(retry.items); }
  else try {
    if (id.startsWith('my:')) ({ title, questions: raw } = store.get('myTests', [])[+id.slice(3)]);
    else if (id.startsWith('fb:')) {
      const m = await cloudP;
      if (!m) throw new Error('общая база недоступна');
      raw = await m.getTest(id.slice(3));
      title = cloudTests?.find(t => t.id === id.slice(3))?.title || 'Тест';
    } else {
      const file = id.slice(3);
      if (!/^[\w.-]+\.json$/.test(file)) throw new Error('bad file');
      raw = await (await fetch('tests/' + file)).json();
      title = shared.find(t => t.file === file)?.title || raw.title || file;
    }
    qs = deal(normalize(raw));
  } catch (e) { app.innerHTML = `<p class="err">Не удалось открыть тест: ${esc(e.message)}</p><a href="#">← назад</a>`; return; }

  let n = saved?.n ?? 0, score = saved?.score ?? 0;
  const wrong = saved?.wrong ?? [];
  const show = () => {
    if (n === qs.length) {
      if (!retry) {
        const results = store.get('results', {});
        results[id] = { score, total: qs.length, date: new Date().toISOString() };
        store.set('results', results);
      }
      setProgress(pkey, null);
      setProgress('retry/' + id, null);  // список ошибок сейчас поменяется, старый проход по ним неактуален
      // после полного теста — его ошибки; после прохода по ошибкам — то, что осталось неверным
      saveMistakes(id, title, wrong.map(w => ({ q: w.q, yours: w.yours, correct: w.correct, item: w.item })));
      app.innerHTML = `<div class="result"><div class="muted">${esc(title)}${retry ? ' · только ошибки' : ''}</div>
        <div class="score">${score}/${qs.length}</div><div>${Math.round(score / qs.length * 100)}% правильных ответов</div>
        <div class="toolbar">${wrong.length ? `<button class="primary" id="retry">Пройти заново только ошибки (${wrong.length})</button>` : ''}
        <button class="${wrong.length ? '' : 'primary'}" id="again">${retry ? 'Весь тест заново' : 'Ещё раз'}</button><button id="back">К списку</button></div></div>
        <h2>Работа над ошибками</h2>${reviewHtml(wrong)}`;
      document.getElementById('again').onclick = () => go('run/' + id);
      if (wrong.length) document.getElementById('retry').onclick = () => go('retry/' + id);
      document.getElementById('back').onclick = () => go('');
      return;
    }
    const item = qs[n];
    app.innerHTML = `<div class="quiz"><div class="toolbar muted"><span>${esc(title)} · вопрос ${n + 1} из ${qs.length} · верно: ${score}</span>
      ${n ? '<button class="small" id="restart">Начать заново</button>' : ''}</div>
      <div class="bar"><i style="width:${n / qs.length * 100}%"></i></div>
      <h2 class="question">${esc(item.q)}</h2>
      <div class="opts">${item.options.map(o => `<button class="opt">${esc(o)}</button>`).join('')}</div><div id="next"></div></div>`;
    document.getElementById('restart')?.addEventListener('click', () => {
      if (!confirm('Сбросить прогресс и начать заново?')) return;
      setProgress(pkey, null); n = 0; score = 0; wrong.length = 0; qs = deal(qs); show();
    });
    const btns = [...app.querySelectorAll('.opt')];
    btns.forEach(b => b.onclick = () => {
      const ok = b.textContent === item.correct;
      if (ok) score++; else { b.classList.add('bad'); wrong.push({ q: item.q, yours: b.textContent, correct: item.correct, item }); }
      btns.forEach(x => { x.disabled = true; if (x.textContent === item.correct) x.classList.add('ok'); });
      // ответ засчитан — при перезагрузке продолжим со следующего вопроса
      setProgress(pkey, { title, qs, n: n + 1, score, wrong });
      const next = document.createElement('button');
      next.className = 'primary';
      next.textContent = n + 1 === qs.length ? 'Результат' : 'Далее →';
      next.onclick = () => { n++; show(); scrollTo(0, 0); };
      document.getElementById('next').append(next); next.focus();
    });
  };
  show();
}

function accountPage(mode = 'in') {
  if (!cloud) { app.innerHTML = '<p class="muted">Загрузка…</p>'; cloudP.then(m => m || go('')); return; }
  if (user) {
    app.innerHTML = `<div class="docs"><h1>Аккаунт</h1>
      <p><b>${esc(user.displayName || 'Без имени')}</b><br>${esc(user.email)} · ${user.emailVerified ? 'почта подтверждена' : '<span class="err">почта не подтверждена</span>'}</p>
      ${user.emailVerified ? '' : `<p>Мы отправили письмо со ссылкой на ${esc(user.email)}. Подтвердите почту, чтобы публиковать тесты в общую базу.</p>
        <div class="toolbar"><button class="primary" id="check">Я подтвердил</button><button id="resend">Отправить письмо ещё раз</button></div>`}
      <p class="muted">Свои тесты, результаты, ошибки и прогресс синхронизируются между всеми устройствами, где вы вошли.</p>
      ${admin ? '<p>Вы администратор: можете удалять любые тесты из общей базы.</p>' : ''}
      <p class="muted">Ваш ID: <code>${esc(user.uid)}</code></p>
      <p id="authMsg"></p><button id="logout">Выйти</button></div>`;
    document.getElementById('logout').onclick = async () => { await flush(); await cloud.signOut(); go(''); };
    const msg = document.getElementById('authMsg');
    document.getElementById('resend')?.addEventListener('click', async () => {
      try { await cloud.resendVerification(); msg.textContent = 'Письмо отправлено.'; } catch (e) { msg.textContent = authErr(e); }
    });
    document.getElementById('check')?.addEventListener('click', async () => {
      user = await cloud.refreshUser();
      if (user.emailVerified) accountPage(); else msg.textContent = 'Почта ещё не подтверждена. Откройте ссылку из письма (проверьте «Спам»).';
    });
    return;
  }
  const M = { in: ['Вход', 'Войти'], up: ['Регистрация', 'Зарегистрироваться'], reset: ['Сброс пароля', 'Отправить письмо'] }[mode];
  app.innerHTML = `<div class="docs auth"><h1>${M[0]}</h1>
    <form id="authForm">
      ${mode === 'up' ? '<label>Имя <span class="muted">(видно другим как автор тестов)</span><input name="name" required maxlength="60" autocomplete="nickname"></label>' : ''}
      <label>Почта<input name="email" type="email" required autocomplete="email"></label>
      ${mode !== 'reset' ? `<label>Пароль<input name="pw" type="password" required minlength="6" autocomplete="${mode === 'up' ? 'new-password' : 'current-password'}"></label>` : ''}
      <button class="primary" type="submit">${M[1]}</button>
      <p id="authMsg" class="err"></p>
    </form>
    <p>${mode !== 'in' ? '<a href="#login">Уже есть аккаунт? Войти</a>' : '<a href="#login/up">Нет аккаунта? Регистрация</a> · <a href="#login/reset">Забыли пароль?</a>'}</p></div>`;
  const form = document.getElementById('authForm'), msg = document.getElementById('authMsg');
  form.onsubmit = async e => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(form)), btn = form.querySelector('button');
    btn.disabled = true; msg.textContent = '';
    try {
      if (mode === 'in') await cloud.signIn(f.email, f.pw);
      else if (mode === 'up') { user = await cloud.signUp(f.name.trim(), f.email, f.pw); document.getElementById('acct').textContent = user.displayName; }
      else { await cloud.resetPassword(f.email); msg.className = ''; msg.textContent = 'Если такой аккаунт есть, письмо для сброса пароля уже отправлено.'; btn.disabled = false; return; }
      go('login'); // onAuth перерисует страницу аккаунта
    } catch (err) { msg.textContent = authErr(err); btn.disabled = false; }
  };
}

async function route() {
  const h = decodeURIComponent(location.hash.slice(1));
  scrollTo(0, 0);
  if (h === 'login' || h.startsWith('login/')) accountPage(h.slice(6) || 'in');
  else if (h === 'docs') app.innerHTML = `<div class="docs">${document.getElementById('docs-tpl').innerHTML}</div>`;
  else if (h.startsWith('run/')) await run(h.slice(4));
  else if (h.startsWith('retry/') || h.startsWith('mistakes/')) {
    const id = h.slice(h.indexOf('/') + 1), m = store.get('mistakes', {})[id];
    if (!m) return go('');
    if (h.startsWith('retry/')) return run(id, { title: m.title, items: m.list.map(w => w.item) });
    app.innerHTML = `<h1>${esc(m.title)}</h1><p class="muted">Сохранённые ошибки: ${m.list.length}</p>
      <div class="toolbar"><button class="primary" id="retry">Пройти заново только ошибки (${m.list.length})</button><button id="back">К списку</button></div>
      <h2>Работа над ошибками</h2>${reviewHtml(m.list)}`;
    document.getElementById('retry').onclick = () => go('retry/' + id);
    document.getElementById('back').onclick = () => go('');
  }
  else home();
}
window.onhashchange = route;
loadShared().then(route);
// Firebase грузится после первой отрисовки, чтобы не тормозить открытие сайта
const cloudP = import('./cloud.js').then(m => m.enabled ? m : null).catch(e => { console.warn('cloud', e); return null; });
cloudP.then(m => {
  if (!m) return;
  cloud = m;
  m.onUser(onAuth);
  loadCloudTests();
});
