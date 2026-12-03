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
  const res = id => results[id] ? `<span class="muted">последний: ${results[id].score}/${results[id].total}</span>` : '';
  const row = (t, id, extra = '') => `<li><span>${esc(t.title)} <span class="muted">(${t.count ?? '?'} вопр.)</span></span>${res(id)}<button class="small" data-run="${esc(id)}">Пройти</button>${extra}</li>`;
  app.innerHTML = `
    <h1>Тесты</h1>
    <p><label><button onclick="this.nextElementSibling.click()">Загрузить тест (.json)</button><input type="file" accept=".json,application/json" hidden id="file"></label>
    <span class="muted"> · <a href="#docs">формат файла</a></span></p>
    <p id="msg" class="err"></p>
    <h2>Мои тесты</h2>
    ${mine.length ? `<ul class="list">${mine.map((t, i) => row({ ...t, count: t.questions.length }, 'my:' + i, `<button class="small" data-del="${i}" aria-label="Удалить">✕</button>`)).join('')}</ul>` : '<p class="muted">Пока нет. Загрузите свой JSON.</p>'}
    <h2>Общая база</h2>
    ${shared.length ? `<ul class="list">${shared.map(t => row(t, 'db:' + t.file)).join('')}</ul>` : '<p class="muted">Не удалось загрузить список.</p>'}`;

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

async function run(id) {
  let title, raw;
  try {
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
  const show = () => {
    if (n === qs.length) {
      const results = store.get('results', {});
      results[id] = { score, total: qs.length, date: new Date().toISOString() };
      store.set('results', results);
      app.innerHTML = `<h1>${esc(title)}</h1><p>Результат: <b>${score} из ${qs.length}</b></p>
        <button onclick="location.hash='';location.hash='run/${encodeURIComponent(id)}'">Ещё раз</button> <a href="#">К списку</a>`;
      return;
    }
    const item = qs[n];
    app.innerHTML = `<p class="muted">${esc(title)} · вопрос ${n + 1} из ${qs.length}</p><h2>${esc(item.q)}</h2>
      <div>${shuffle(item.options).map(o => `<button class="opt">${esc(o)}</button>`).join('')}</div><p id="next"></p>`;
    const btns = [...app.querySelectorAll('.opt')];
    btns.forEach(b => b.onclick = () => {
      const ok = b.textContent === item.correct;
      if (ok) score++; else b.classList.add('bad');
      btns.forEach(x => { x.disabled = true; if (x.textContent === item.correct) x.classList.add('ok'); });
      const next = document.createElement('button');
      next.textContent = n + 1 === qs.length ? 'Результат' : 'Далее →';
      next.onclick = () => { n++; show(); };
      document.getElementById('next').append(next); next.focus();
    });
  };
  show();
}

async function route() {
  const h = decodeURIComponent(location.hash.slice(1));
  if (h === 'docs') app.innerHTML = document.getElementById('docs-tpl').innerHTML;
  else if (h.startsWith('run/')) await run(h.slice(4));
  else home();
}
window.onhashchange = route;
loadShared().then(route);
