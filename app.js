// Хранилище: localStorage, а не cookies — у cookies лимит ~4 КБ, тесты туда не помещаются.
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { alert('Не удалось сохранить в браузере'); } },
};
const app = document.getElementById('app');
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const shuffle = a => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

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

let shared = [];
async function loadShared() {
  try { shared = await (await fetch('tests/index.json')).json(); } catch { shared = []; }
}

function home() {
  const mine = store.get('myTests', []);
  const results = store.get('results', {});
  const res = id => results[id] ? ` · последний: <b>${results[id].score}/${results[id].total}</b>` : '';
  const card = (t, id, extra = '') => `<li class="card"><div class="t">${esc(t.title)}</div>
    <div class="muted">${t.count ?? '?'} вопр.${res(id)}</div>
    <div class="actions"><button class="primary" data-run="${esc(id)}">Пройти</button>${extra}</div></li>`;
  app.innerHTML = `
    <h1>Тесты</h1>
    <div class="toolbar"><button class="primary" id="upload">Загрузить тест (.json)</button><input type="file" accept=".json,application/json" hidden id="file">
    <a href="#docs">Формат файла</a></div>
    <p id="msg" class="err"></p>
    <h2>Мои тесты</h2>
    ${mine.length ? `<ul class="grid">${mine.map((t, i) => card({ ...t, count: t.questions.length }, 'my:' + i, `<button data-del="${i}" aria-label="Удалить тест">✕</button>`)).join('')}</ul>` : '<div class="empty">Пока нет. Загрузите свой JSON.</div>'}
    <h2>Общая база</h2>
    ${shared.length ? `<ul class="grid">${shared.map(t => card(t, 'db:' + t.file)).join('')}</ul>` : '<div class="empty">Не удалось загрузить список.</div>'}`;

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
    mine.splice(+b.dataset.del, 1); store.set('myTests', mine); home();
  });
  app.querySelectorAll('[data-run]').forEach(b => b.onclick = () => { location.hash = 'run/' + encodeURIComponent(b.dataset.run); });
}

// retry = { title, items } — пройти заново только ошибки, без загрузки и без записи результата
async function run(id, retry) {
  let title, raw;
  if (retry) { title = retry.title; var qs = shuffle(retry.items); }
  else try {
    if (id.startsWith('my:')) ({ title, questions: raw } = store.get('myTests', [])[+id.slice(3)]);
    else {
      const file = id.slice(3);
      if (!/^[\w.-]+\.json$/.test(file)) throw new Error('bad file');
      raw = await (await fetch('tests/' + file)).json();
      title = shared.find(t => t.file === file)?.title || raw.title || file;
    }
    var qs = shuffle(normalize(raw));
  } catch (e) { app.innerHTML = `<p class="err">Не удалось открыть тест: ${esc(e.message)}</p><a href="#">← назад</a>`; return; }

  let n = 0, score = 0;
  const wrong = [];
  const show = () => {
    if (n === qs.length) {
      if (!retry) {
        const results = store.get('results', {});
        results[id] = { score, total: qs.length, date: new Date().toISOString() };
        store.set('results', results);
      }
      app.innerHTML = `<div class="result"><div class="muted">${esc(title)}${retry ? ' · только ошибки' : ''}</div>
        <div class="score">${score}/${qs.length}</div><div>${Math.round(score / qs.length * 100)}% правильных ответов</div>
        <div class="toolbar">${wrong.length ? `<button class="primary" id="retry">Пройти заново только ошибки (${wrong.length})</button>` : ''}
        <button class="${wrong.length ? '' : 'primary'}" id="again">${retry ? 'Весь тест заново' : 'Ещё раз'}</button><button id="back">К списку</button></div></div>
        <h2>Работа над ошибками</h2>
        ${wrong.length ? `<ol class="review">${wrong.map(w => `<li><div class="rq">${esc(w.q)}</div>
          <div class="ra bad">Ваш ответ: ${esc(w.yours)}</div><div class="ra ok">Правильно: ${esc(w.correct)}</div></li>`).join('')}</ol>`
        : '<div class="empty">Ошибок нет — все ответы верные.</div>'}`;
      document.getElementById('again').onclick = () => run(id);
      if (wrong.length) document.getElementById('retry').onclick = () => { run(id, { title, items: wrong.map(w => w.item) }); scrollTo(0, 0); };
      document.getElementById('back').onclick = () => { location.hash = ''; };
      return;
    }
    const item = qs[n];
    app.innerHTML = `<div class="quiz"><div class="muted">${esc(title)} · вопрос ${n + 1} из ${qs.length} · верно: ${score}</div>
      <div class="bar"><i style="width:${n / qs.length * 100}%"></i></div>
      <h2 class="question">${esc(item.q)}</h2>
      <div class="opts">${shuffle(item.options).map(o => `<button class="opt">${esc(o)}</button>`).join('')}</div><div id="next"></div></div>`;
    const btns = [...app.querySelectorAll('.opt')];
    btns.forEach(b => b.onclick = () => {
      const ok = b.textContent === item.correct;
      if (ok) score++; else { b.classList.add('bad'); wrong.push({ q: item.q, yours: b.textContent, correct: item.correct, item }); }
      btns.forEach(x => { x.disabled = true; if (x.textContent === item.correct) x.classList.add('ok'); });
      const next = document.createElement('button');
      next.className = 'primary';
      next.textContent = n + 1 === qs.length ? 'Результат' : 'Далее →';
      next.onclick = () => { n++; show(); scrollTo(0, 0); };
      document.getElementById('next').append(next); next.focus();
    });
  };
  show();
}

async function route() {
  const h = decodeURIComponent(location.hash.slice(1));
  scrollTo(0, 0);
  if (h === 'docs') app.innerHTML = `<div class="docs">${document.getElementById('docs-tpl').innerHTML}</div>`;
  else if (h.startsWith('run/')) await run(h.slice(4));
  else home();
}
window.onhashchange = route;
loadShared().then(route);
