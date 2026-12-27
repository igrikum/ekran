#!/usr/bin/env node
/**
 * Проверка нажатий (пузырь main-repair-3, 19.12.2026): программа сама открывает Экран и нажимает главное, как человек мышью.
 * Зачем: самопроверка гоняет команды, а «проверка на дым» только смотрит, что страница нарисовалась. Нажатий не проверял никто,
 * и четыре повторные поломки из 32 (promises-audit) были видны только на экране: кнопка видео «на всё окно» в панели приложения
 * не работала (случаи 1, 2), кнопка комментария залезала на текст (случаи 10, 11).
 *
 * Запуск: node screen/tools/clicks.mjs   (входит в npm run smoke). Нужен Google Chrome; нет его — проверка пропущена.
 * Свои данные во временной папке и свой экран на свободном порту: настоящие данные и экран человека не трогает,
 * Chrome без окна — вперёд ничего не выходит.
 * Нажатие — настоящее: мышь в точку на экране. Если кнопку закрыло что-то другое, щелчок попадёт в него, и проба это скажет.
 * Панель приложения Claude не даёт странице настоящий полный экран — проба выключает его так же.
 */
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), 'screen.mjs');
const ROOT = path.resolve(path.dirname(CLI), '..', '..');
const CHROME = process.env.SCREEN_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const KEEP = process.argv.includes('--keep'); // не закрывать экран и Chrome после проб, пока не остановят (только руками)
const ONLY = process.argv.find((a) => a.startsWith('--only='))?.slice(7);

if (!fs.existsSync(CHROME)) {
  console.log('нет Google Chrome — проверка нажатий пропущена');
  process.exit(0);
}
if (!fs.existsSync(path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'))) {
  console.log('нет библиотек (node_modules) — проверка нажатий пропущена');
  process.exit(0);
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ekran-clicks-'));
const DATA = path.join(TMP, 'data');
const HOME = path.join(TMP, 'home');
fs.mkdirSync(HOME, { recursive: true });
const freePort = () =>
  new Promise((res) => {
    const srv = net.createServer().listen(0, '127.0.0.1', () => {
      const p = srv.address().port;
      srv.close(() => res(String(p)));
    });
  });
const PORT = await freePort();
// всё фоновое выключено: проба нажимает экран, а не ждёт сторожа; SCREEN_OFF — пробный экран показывает исходники и не собирает страницу
// SCREEN_OPEN_DRY — щелчок по пути к файлу только говорит, что открыл бы: настоящий Finder проба не открывает
const env = { ...process.env, SCREEN_DATA: DATA, SCREEN_PORT: PORT, SCREEN_OFF: '1', SCREEN_OPEN_DRY: '1', SCREEN_SPEND: '0', SCREEN_SIDE_RULE: '0', SCREEN_WATCH: '0', SCREEN_QUEUE: '0', SCREEN_IDLE_WORK: '0', SCREEN_ATTACH_CHECK: '0', SCREEN_REWAKE: '0', SCREEN_RELEASES: path.join(TMP, 'releases'), HOME };
delete env.SCREEN_NOW;
const run = (args) => {
  const r = spawnSync('node', [CLI, ...args], { env, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`screen ${args.join(' ')}: ${(r.stdout + r.stderr).trim()}`);
  return r.stdout;
};
const put = (f, v) => {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v, null, 2));
};
const json = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => new Date().toISOString();

/* ── пробные данные: то, что человек нажимает каждый день ── */
put(path.join(TMP, 'cats.json'), [{ id: 'build', title: 'Постройка', hue: 200 }]);
run(['init', '--name', 'Проба нажатий', '--categories', path.join(TMP, 'cats.json')]);
const LONG = 'Длинная строка текста, чтобы она шла от края до края колонки и любая кнопка поверх неё была видна. ';
const add = (id, title) => run(['add', id, '--title', title, '--summary', 'проба нажатий', '--category', 'build']);
add('open-me', 'Открыть щелчком');
add('ask-me', 'Вопрос с кнопками');
add('done-me', 'Готовая задача');
add('video-me', 'Отчёт с видео');
add('text-me', 'Отчёт с текстом');
add('pano-me', 'Панорама');
const report = (id, form, tldr, blocks) => put(path.join(DATA, 'reports', `${id}.json`), { bubbleId: id, form, tldr, updatedAt: now(), blocks: blocks.map((b, i) => ({ id: `b${i + 1}`, ...b })) });
report('open-me', 'answer', 'Отчёт открылся.', [{ type: 'text', md: 'Этот отчёт открывают щелчком по пузырю.' }]);
report('ask-me', 'choice', 'Нужен ответ.', [
  { type: 'text', md: 'Вариант готов.' },
  { type: 'needs', items: [{ id: 'q-take', question: 'Берём этот вариант?', options: ['Беру', 'Переделать'] }] },
]);
run(['status', 'ask-me', 'waiting', '--note', 'Берём этот вариант?']);
report('done-me', 'fix', 'Починил.', [
  { type: 'text', md: 'Сделано.' },
  { type: 'checklist', title: 'Что проверено и как', items: [{ text: 'проверил нажатием', done: true }] },
]);
run(['status', 'done-me', 'done', '--note', 'проба', '--no-picture', 'проба', '--unverified', 'проба нажатий']);
// «Принять готовые» у группы (пузырь group-accept): две готовые с отчётом и одна готовая без отчёта — она остаётся
for (const [id, rep] of [['grp-a', true], ['grp-b', true], ['grp-c', false]]) {
  add(id, `Группа ${id}`);
  if (rep) report(id, 'answer', 'Готово.', [{ type: 'text', md: 'Сделано.' }]);
  run(['status', id, 'done', '--note', 'проба', '--no-picture', 'проба', '--unverified', 'проба нажатий']);
}
// настоящие ролики на две секунды: пульт видео появляется только после пуска, а пустой ролик не пускается
const FFMPEG = ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/usr/bin/ffmpeg'].find((f) => fs.existsSync(f)) ?? 'ffmpeg';
fs.mkdirSync(path.join(DATA, 'media'), { recursive: true });
const HAS_VIDEO = ['clip', 'a', 'b', 'c'].every(
  (n) => spawnSync(FFMPEG, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x2266aa:s=320x180:d=2', '-c:v', 'libvpx-vp9', '-b:v', '50k', path.join(DATA, 'media', `${n}.webm`)], { timeout: 30000 }).status === 0,
);
report('video-me', 'answer', 'Видео.', [
  { type: 'video', src: 'clip.webm', caption: 'Отдельное видео' },
  { type: 'gallery', layout: 'strip', items: [{ src: 'a.webm', caption: 'Первое' }, { src: 'b.webm', caption: 'Второе' }, { src: 'c.webm', caption: 'Третье' }] },
]);
// две развёртки 2:1 (pano-inside): пёстрая, чтобы поворот был виден, и она же другого цвета
const HAS_PANO = HAS_VIDEO && [['pano-a', 'null'], ['pano-b', 'negate']].every(
  ([n, vf]) => spawnSync(FFMPEG, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=1024x512:d=1', '-vf', vf, '-frames:v', '1', path.join(DATA, 'media', `${n}.png`)], { timeout: 30000 }).status === 0,
);
report('pano-me', 'answer', 'Панорама.', [{ type: 'pano', items: [{ src: 'pano-a.png', label: 'День' }, { src: 'pano-b.png', label: 'Ночь' }] }]);
// четыре вертикальных ролика на доске сравнения (compare-vertical)
const HAS_TALL = HAS_VIDEO && ['t1', 't2', 't3', 't4'].every(
  (n) => spawnSync(FFMPEG, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0xaa6622:s=180x320:d=2', '-c:v', 'libvpx-vp9', '-b:v', '50k', path.join(DATA, 'media', `${n}.webm`)], { timeout: 30000 }).status === 0,
);
add('tall-me', 'Вертикальные ролики');
report('tall-me', 'answer', 'Четыре вертикальных ролика.', [{ type: 'compare', items: ['t1', 't2', 't3', 't4'].map((n) => ({ src: `${n}.webm`, label: n })) }]);
report('text-me', 'answer', 'Много текста.', [
  { type: 'text', title: 'Часть с заголовком', md: `${LONG.repeat(3)}\n\n- ${LONG}\n- ${LONG}` },
  { type: 'checklist', title: 'Что проверено и как', items: [{ text: LONG, done: true }, { text: LONG, done: false, note: LONG }] },
  { type: 'text', role: 'more', title: 'Подробнее', md: LONG.repeat(4) },
  { type: 'wasnow', was: LONG, now: LONG, why: LONG },
  { type: 'files', items: [{ path: 'screen/tools/clicks.mjs', change: 'added', note: LONG }] },
]);
// голые пути в тексте (пузырь file-path-links): файл есть в папке проекта — нажимается, нет — простой текст
add('paths-me', 'Пути в тексте');
report('paths-me', 'answer', 'Пути.', [{ type: 'text', md: '- Проба лежит в screen/tools/clicks.mjs, пункт списка.\n- Черновик docs/нет-такого-файла.md пока не написан.' }]);

// длинный пузырь (feed-tuck): семь заходов, старые складываются в строку «Раньше»
add('long-me', 'Длинный пузырь');
{
  const at = (i) => new Date(Date.now() - (60 - i) * 60e3).toISOString();
  const n = 7;
  put(path.join(DATA, 'reports', 'long-me.json'), {
    bubbleId: 'long-me', form: 'answer', tldr: 'Ролик готов.', updatedAt: at(n * 2), lastId: n,
    blocks: Array.from({ length: n }, (_, i) => ({ id: `b${i + 1}`, type: 'text', md: `Ответ номер ${i + 1}. ${LONG.repeat(2)}` })),
    log: Array.from({ length: n }, (_, i) => ({ at: at(i * 2 + 1), what: `ответ ${i + 1}`, changed: [], added: [`b${i + 1}`] })),
  });
  put(path.join(DATA, 'comments.json'), Array.from({ length: n - 1 }, (_, i) => ({ id: `c-long-${i}`, bubbleId: 'long-me', author: 'user', text: `Просьба ${i + 2}`, at: at(i * 2 + 2), read: true })));
}

/* ── пробный экран ── */
const vite = spawn('node', [path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', PORT, '--strictPort'], { cwd: ROOT, env, stdio: 'ignore' });
const BASE = `http://127.0.0.1:${PORT}`;
let up = false;
for (let i = 0; i < 120 && !up; i++) {
  up = await fetch(`${BASE}/api/data`).then((r) => r.json()).then((d) => d?.graph?.project?.name === 'Проба нажатий').catch(() => false);
  if (!up) await sleep(250);
}

/* ── Chrome без окна, управление через его порт отладки (без сторонних библиотек: WebSocket есть в Node 22+) ── */
const profile = path.join(TMP, 'chrome');
let chrome = null;
let ws = null;
const cleanup = () => {
  try {
    ws?.close();
  } catch {}
  chrome?.kill('SIGKILL');
  vite.kill('SIGKILL');
  fs.rmSync(TMP, { recursive: true, force: true });
  fs.rmSync(path.join(os.tmpdir(), `ekran-vite-${PORT}`), { recursive: true, force: true });
};
process.on('exit', cleanup);
// остановили (Ctrl+C, предел времени) — Chrome и экран не остаются висеть
process.on('SIGINT', () => process.exit(130));
process.on('SIGTERM', () => process.exit(143));
process.on('SIGHUP', () => process.exit(129));

let seq = 0;
const waiting = new Map();
const send = (method, params = {}) =>
  new Promise((res, rej) => {
    const id = ++seq;
    const timer = setTimeout(() => (waiting.delete(id), rej(new Error(`Chrome не ответил на ${method}`))), 30000);
    waiting.set(id, { res: (v) => (clearTimeout(timer), res(v)), rej: (e) => (clearTimeout(timer), rej(e)) });
    ws.send(JSON.stringify({ id, method, params }));
  });
const W = 1130;
const H = 890;
async function startChrome() {
  chrome = spawn(CHROME, ['--headless=new', '--use-mock-keychain', '--password-store=basic', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--mute-audio', `--user-data-dir=${profile}`, `--window-size=${W},${H}`, '--remote-debugging-port=0', 'about:blank'], { stdio: 'ignore' });
  const portFile = path.join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await sleep(100);
  const dport = fs.readFileSync(portFile, 'utf8').split('\n')[0].trim();
  const pages = await fetch(`http://127.0.0.1:${dport}/json/list`).then((r) => r.json());
  const page = pages.find((p) => p.type === 'page');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => ((ws.onopen = res), (ws.onerror = rej)));
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && waiting.has(m.id)) {
      const w = waiting.get(m.id);
      waiting.delete(m.id);
      m.error ? w.rej(new Error(m.error.message)) : w.res(m.result);
    }
  };
  await send('Page.enable');
  await send('Runtime.enable');
  // как панель приложения Claude: имя программы в адресе браузера и нет настоящего полного экрана
  const ua = (await send('Browser.getVersion')).userAgent.replace('HeadlessChrome', 'Chrome');
  await send('Emulation.setUserAgentOverride', { userAgent: `${ua} Claude/1.0 Electron/37.0.0` });
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => {
      const no = function () { return Promise.reject(new TypeError('Полный экран недоступен в панели приложения')); };
      Element.prototype.requestFullscreen = no;
      Element.prototype.webkitRequestFullscreen = no;
      Object.defineProperty(Document.prototype, 'fullscreenEnabled', { get: () => false });
      try { localStorage.setItem('ekran:seen-tour', '1'); } catch {}
    })();`,
  });
}
await startChrome().catch((e) => {
  console.log(`Chrome не запустился для проверки нажатий: ${e.message}`);
  process.exit(1);
});

const size = (w, h) => send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
/** Выполнить код на странице и вернуть значение */
const ev = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(`на странице: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
  return r.result.value;
};
/** Ждать, пока условие на странице станет правдой */
const until = async (expr, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await ev(expr).catch(() => false)) return true;
    await sleep(100);
  }
  return false;
};
// ?nomedia=1 — без роликов: Chrome без окна иногда ждёт их без конца (как в smoke.mjs); ролики грузит только проба видео
const open = async (hash, withMedia = false) => {
  await send('Page.navigate', { url: `${BASE}/${withMedia ? '' : '?nomedia=1'}#${hash}` });
  await until(`document.readyState === 'complete' && !!document.querySelector('#root > *')`, 20000);
  await sleep(600);
};
// общий код на странице: найти видимый элемент по селектору и тексту, его середина и что лежит в этой точке
const FIND = `
  const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 2 && r.height > 2 && s.visibility !== 'hidden' && +s.opacity > 0.05; };
  const pick = (sel, text, within) => [...(within ? document.querySelector(within) ?? document : document).querySelectorAll(sel)].filter(vis).find((el) => !text || (el.innerText || el.getAttribute('aria-label') || '').trim().includes(text));
`;
/**
 * Нажать мышью видимый элемент. Возвращает null, если нажато, или строку — почему нельзя:
 * не найден, или в его середине лежит другой элемент (щелчок пришёлся бы в него).
 */
async function click(sel, text, within) {
  const spot = await ev(`(() => { ${FIND}
    const el = pick(${JSON.stringify(sel)}, ${JSON.stringify(text ?? '')}, ${JSON.stringify(within ?? '')});
    if (!el) return { miss: true };
    el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const top = document.elementFromPoint(x, y);
    const name = (n) => n ? n.tagName.toLowerCase() + (n.className && typeof n.className === 'string' ? '.' + n.className.trim().split(/\\s+/).join('.') : '') : 'ничего';
    return { x, y, covered: top && (top === el || el.contains(top)) ? null : name(top) };
  })()`);
  if (spot.miss) return `не нашёл ${sel}${text ? ` «${text}»` : ''}`;
  if (spot.covered) return `${sel}${text ? ` «${text}»` : ''} закрыт: в его середине ${spot.covered}`;
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: spot.x, y: spot.y });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: spot.x, y: spot.y, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: spot.x, y: spot.y, button: 'left', clickCount: 1 });
  return null;
}
/** Подвести мышь к элементу (кнопки, что видны только под мышью) */
async function hover(sel) {
  const spot = await ev(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  if (!spot) return `не нашёл ${sel}`;
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: spot.x, y: spot.y });
  await sleep(250);
  return null;
}
const key = async (k, code = k, keyCode = 0) => {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: keyCode });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: keyCode });
};
const data = () => fetch(`${BASE}/api/data`).then((r) => r.json());
const bubble = async (id) => (await data()).graph.bubbles.find((b) => b.id === id);
const commentsOf = async (id) => ((await data()).comments ?? []).filter((c) => c.bubbleId === id);

/* ── пробы ── */
const results = [];
const t = async (name, fn) => {
  if (ONLY && !name.includes(ONLY)) return;
  let why;
  try {
    why = await fn();
  } catch (e) {
    why = e.message;
  }
  const ok = why === true || why == null;
  results.push({ name, ok, why: ok ? '' : String(why) });
  console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : ' — ' + why}`);
};
if (!up) {
  console.log('✗ пробный экран не запустился');
  process.exit(1);
}
await size(W, H);
// разогрев: пробный экран при первом открытии дособирает библиотеки и сам перезагружает страницу — пробы ждут, пока он успокоится
const VISIBLE_BUBBLE = `[...document.querySelectorAll('.bubble')].some((b) => getComputedStyle(b).visibility !== 'hidden' && b.getBoundingClientRect().width > 10)`;
for (let i = 0; i < 2; i++) {
  await open('/');
  await until(VISIBLE_BUBBLE, 30000);
  await sleep(1500);
}

// 1. Открыть пузырь щелчком на графе
await t('щелчок по пузырю на графе открывает его отчёт', async () => {
  await open('/');
  if (!(await until(`(() => { const b = document.querySelector('.bubble[data-id="open-me"]'); return !!b && getComputedStyle(b).visibility !== 'hidden' && b.getBoundingClientRect().width > 10; })()`, 15000))) return 'пузыря на графе не видно';
  await sleep(800); // граф раскладывается: пузыри ещё плывут на свои места
  const miss = await click('.bubble[data-id="open-me"] .bubble-title');
  if (miss) return miss;
  const opened = await until(`location.hash.includes('/b/open-me') && [...document.querySelectorAll('.sheet')].some((s) => s.innerText.includes('Этот отчёт открывают щелчком'))`);
  return opened || `отчёт не открылся: адрес ${await ev('location.hash')}`;
});

// 2. Ответ на вопрос кнопкой
await t('ответ на вопрос кнопкой записан, а вопрос больше не ждёт ответа', async () => {
  await open('/b/ask-me');
  // вопрос с кнопками стоит под полем ввода, а где поля нет — блоком в отчёте
  const OPTS = '.move-options button, .b-needs-options button';
  if (!(await until(`[...document.querySelectorAll(${JSON.stringify(OPTS)})].some((b) => b.innerText.trim() === 'Беру')`))) return 'кнопок ответа нет';
  const miss = await click(OPTS, 'Беру');
  if (miss) return miss;
  let saved = null;
  for (let i = 0; i < 40 && !saved; i++) {
    saved = (await commentsOf('ask-me')).find((c) => c.answerTo === 'q-take' && c.text === 'Беру' && c.author === 'user');
    if (!saved) await sleep(150);
  }
  if (!saved) return 'ответ не записан в данные';
  // вопрос не висит: кнопок ответа больше нигде нет, под полем ввода его нет, а ответ виден в разговоре
  const gone = await until(`![...document.querySelectorAll(${JSON.stringify(OPTS)})].some((b) => /^(Беру|Переделать)$/.test(b.innerText.trim())) && ![...document.querySelectorAll('.move-card')].some((m) => m.innerText.includes('Берём этот вариант?'))`, 5000);
  if (!gone) return 'ответ записан, а вопрос с кнопками всё ещё висит';
  return (await until(`document.querySelector('.sheet-talk')?.innerText.includes('Беру')`, 3000)) || 'ответа не видно в разговоре';
});

// 3. «Принять» готовую задачу
await t('«Принять» уносит готовую задачу с графа', async () => {
  await open('/b/done-me');
  if (!(await until(`[...document.querySelectorAll('button')].some((b) => b.innerText.trim() === 'Принять')`))) return 'кнопки «Принять» нет';
  const miss = await click('button', 'Принять', '.sheet');
  if (miss) return miss;
  for (let i = 0; i < 40; i++) {
    const b = await bubble('done-me');
    if (b?.archived?.by === 'user') return true;
    await sleep(150);
  }
  return 'задача не принята: в данных нет отметки';
});

// 4. Комментарий из поля ввода
await t('комментарий из поля ввода доходит до данных и виден в разговоре', async () => {
  await open('/b/open-me');
  const miss = await click('.sheet textarea');
  if (miss) return miss;
  const words = 'Проба: сделай фон темнее';
  await send('Input.insertText', { text: words });
  await key('Enter', 'Enter', 13);
  let saved = null;
  for (let i = 0; i < 40 && !saved; i++) {
    saved = (await commentsOf('open-me')).find((c) => c.text === words && c.author === 'user');
    if (!saved) await sleep(150);
  }
  if (!saved) return 'комментарий не записан в данные';
  const shown = await until(`document.querySelector('.sheet')?.innerText.includes(${JSON.stringify(words)}) && !document.querySelector('.sheet textarea')?.value`);
  return shown || 'в отчёте комментария не видно или поле не очистилось';
});

// 5–6. Видео на всё окно — как в панели приложения, где настоящего полного экрана нет (случаи 1 и 2)
const fills = `(() => { const s = document.querySelector('.videop[data-full]'); if (!s) return 'не раскрылось';
  const r = s.getBoundingClientRect();
  if (r.left > 1 || r.top > 1 || r.width < innerWidth - 2 || r.height < innerHeight - 2) return 'раскрылось не на всё окно: ' + [r.left, r.top, r.width, r.height].map(Math.round).join(' ');
  const top = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
  if (!top || !s.contains(top)) return 'видео на всё окно закрыто сверху: ' + (top ? top.tagName.toLowerCase() + '.' + top.className : 'ничего');
  return true; })()`;
const back = `!document.querySelector('.videop[data-full]') && [...document.querySelectorAll('.videop')].every((s) => s.getBoundingClientRect().width < innerWidth - 40)`;
await t('видео в отчёте раскрывается на всё окно и без полного экрана браузера, Esc сворачивает', async () => {
  if (!HAS_VIDEO) return 'нет ffmpeg — не из чего сделать пробный ролик';
  await open('/b/video-me', true);
  if (!(await until(`!!document.querySelector('.b-video .videop')`))) return 'видео в отчёте нет';
  // пульт появляется после пуска: большая кнопка посередине
  const play = await click('.b-video .videop-big');
  if (play) return play;
  if (!(await until(`document.querySelector('.b-video .videop')?.classList.contains('is-started')`, 5000))) return 'видео не пустилось';
  await hover('.b-video .videop');
  const miss = await click('.b-video .videop .audiop-ic[aria-label="На всё окно"]');
  if (miss) return miss;
  await sleep(300);
  const f = await ev(fills);
  if (f !== true) return f;
  await key('Escape', 'Escape', 27);
  return (await until(back, 3000)) || 'Esc не свернул видео';
});
// Откуда звук (compare-sound-mark): значок стоит на ролике под курсором, нажал — слышно именно его, увёл мышь на другой — значок и звук переходят туда
await t('значок звука на доске сравнения стоит на том ролике, который слышно, и переходит за курсором', async () => {
  if (!HAS_TALL) return 'нет ffmpeg — не из чего сделать пробный ролик';
  await open('/b/tall-me', true);
  const look = `(() => { const ts = [...document.querySelectorAll('.cmp .cmp-tile')]; const m = [...document.querySelectorAll('.cmp .cmp-snd')];
    return { marks: m.length, at: ts.findIndex((x) => x.contains(m[0])), seen: m[0] ? getComputedStyle(m[0]).opacity === '1' : false, on: m[0]?.getAttribute('aria-pressed') === 'true', heard: ts.map((x, i) => (x.querySelector('video').muted ? -1 : i)).filter((i) => i >= 0) }; })()`;
  if (!(await until(`document.querySelectorAll('.cmp .cmp-tile').length === 4 && document.querySelectorAll('.cmp .cmp-snd').length === 1`, 6000))) return 'значка нет: ' + JSON.stringify(await ev(look));
  const hover = async (i) => {
    const p = await ev(`(() => { const x = document.querySelectorAll('.cmp .cmp-tile')[${i}]; x.scrollIntoView({ block: 'center' }); const r = x.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x - 3, y: p.y });
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y });
  };
  await hover(1);
  if (!(await until(`(({ at, seen, on, heard }) => at === 1 && seen && !on && !heard.length)(${look})`, 3000))) return 'звук выключен, навёл на второй: ' + JSON.stringify(await ev(look));
  const miss = await click('.cmp .cmp-snd');
  if (miss) return miss;
  if (!(await until(`(({ at, on, heard }) => at === 1 && on && heard.join() === '1')(${look})`, 3000))) return 'нажал на значок, а слышно не второй: ' + JSON.stringify(await ev(look));
  await hover(2);
  return (await until(`(({ marks, at, on, heard }) => marks === 1 && at === 2 && on && heard.join() === '2')(${look})`, 3000)) || 'навёл на третий, а значок и звук не перешли: ' + JSON.stringify(await ev(look));
});
// Вертикальные ролики на доске (compare-vertical): четыре в ряд, и каждый виден целиком — и в ряд, и в два ряда
await t('четыре вертикальных ролика на доске сравнения стоят в ряд и видны целиком, в два ряда — тоже', async () => {
  if (!HAS_TALL) return 'нет ffmpeg — не из чего сделать пробный ролик';
  await open('/b/tall-me', true);
  const look = `(() => { const ts = [...document.querySelectorAll('.cmp .cmp-tile')]; const vs = ts.map((x) => x.querySelector('video'));
    if (vs.length !== 4 || vs.some((v) => !v?.videoWidth)) return null;
    const cut = ts.filter((x, i) => { const a = x.getBoundingClientRect(), b = vs[i].getBoundingClientRect(); return b.left < a.left - 1.5 || b.top < a.top - 1.5 || b.right > a.right + 1.5 || b.bottom > a.bottom + 1.5; }).length;
    return { cut, rows: new Set(ts.map((x) => Math.round(x.getBoundingClientRect().top))).size }; })()`;
  if (!(await until(`(${look})?.rows === 1`, 6000))) return 'не встали в один ряд: ' + JSON.stringify(await ev(look));
  await sleep(300);
  const one = await ev(look);
  if (one.cut) return `в один ряд обрезаны: ${one.cut}`;
  const miss = await click('.cmp button[aria-label="Больше рядов"]');
  if (miss) return miss;
  if (!(await until(`(${look})?.rows === 2`, 3000))) return 'в два ряда не встали';
  await sleep(300);
  const two = await ev(look);
  return two.cut ? `в два ряда обрезаны: ${two.cut}` : true;
});
// «Пометка» (time-notes): из раскрытого ролика — в поле ввода, с файлом и секундой; слова уходят комментарием к этой части
await t('«Пометка» на раскрытом видео сворачивает его и ставит файл и секунду над полем ввода', async () => {
  if (!HAS_VIDEO) return 'нет ffmpeg — не из чего сделать пробный ролик';
  await open('/b/video-me', true);
  if (!(await until(`!!document.querySelector('.b-video .videop')`))) return 'видео в отчёте нет';
  // страница та же, что в пробе выше: ролик там уже пускали, и большой кнопки может не быть
  if (!(await ev(`document.querySelector('.b-video .videop').classList.contains('is-started')`))) {
    const play = await click('.b-video .videop-big');
    if (play) return play;
  }
  if (!(await until(`document.querySelector('.b-video .videop')?.classList.contains('is-started')`, 5000))) return 'видео не пустилось';
  await hover('.b-video .videop');
  const wide = await click('.b-video .videop .audiop-ic[aria-label="На всё окно"]');
  if (wide) return wide;
  await sleep(300);
  await hover('.videop[data-full]');
  const miss = await click('.videop[data-full] .audiop-ic[aria-label="Пометка"]');
  if (miss) return 'кнопки «Пометка» не нажать: ' + miss;
  if (!(await until(back, 3000))) return 'видео не свернулось';
  if (!(await until(`/\\.\\w+, \\d+:\\d\\d(:\\d\\d)?(, кадр \\d+)?$/.test(document.querySelector('.composer-quote')?.innerText ?? '') && document.activeElement?.matches('.composer textarea')`, 3000))) return 'над полем нет файла и секунды или курсор не в поле: ' + (await ev(`document.querySelector('.composer')?.innerText`));
  if (!(await ev(`document.querySelector('.b-video .videop video').paused`))) return 'ролик не встал на паузу';
  const words = 'Проба: музыку тише';
  await send('Input.insertText', { text: words });
  await key('Enter', 'Enter', 13);
  let saved = null;
  for (let i = 0; i < 40 && !saved; i++) {
    saved = (await commentsOf('video-me')).find((c) => c.text === words && c.author === 'user');
    if (!saved) await sleep(150);
  }
  if (!saved) return 'пометка не записана в данные';
  return (/\.\w+, \d+:\d\d(:\d\d)?(, кадр \d+)?$/.test(saved.quote ?? '') && !!saved.blockId) || 'в пометке нет файла, секунды или части: ' + JSON.stringify(saved);
});
// Кадры (frame-names): ролик встал — видно имя кадра; ⌥ и стрелка — ровно один кадр; имя уходит в поле ввода
await t('у вставшего ролика есть имя кадра, ⌥ со стрелкой листает по одному, нажатие ставит имя над полем ввода', async () => {
  if (!HAS_VIDEO) return 'нет ffmpeg — не из чего сделать пробный ролик';
  await open('/b/video-me', true);
  if (!(await until(`!!document.querySelector('.b-video .videop')`))) return 'видео в отчёте нет';
  if (!(await ev(`document.querySelector('.b-video .videop').classList.contains('is-started')`))) {
    const play = await click('.b-video .videop-big');
    if (play) return play;
    await until(`document.querySelector('.b-video .videop')?.classList.contains('is-started')`, 5000);
  }
  await ev(`(() => { const b = document.querySelector('.b-video .videop'); b.querySelector('video').pause(); b.focus(); b.querySelector('video').currentTime = 0.5; })()`);
  const name = `document.querySelector('.b-video .videop-frame b')?.innerText ?? ''`;
  if (!(await until(`/^1-\\d+$/.test(${name})`, 4000))) return 'имени кадра нет или в нём нет номера ролика: ' + (await ev(name));
  const alt = async (k, keyCode) => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code: k, windowsVirtualKeyCode: keyCode, modifiers: 1 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k, windowsVirtualKeyCode: keyCode, modifiers: 1 });
    await sleep(250);
  };
  const num = async () => Number((await ev(name)).split('-')[1]);
  await alt('ArrowRight', 39); // встали ровно на кадр
  const from = await num();
  await alt('ArrowRight', 39);
  await alt('ArrowRight', 39);
  if ((await num()) !== from + 2) return `два шага вперёд от ${from} — вышел кадр ${await num()}`;
  await alt('ArrowLeft', 37);
  if ((await num()) !== from + 1) return `шаг назад — вышел кадр ${await num()}, ждали ${from + 1}`;
  // время в пульте — с кадрами и про тот же кадр (frame-timecode)
  const watch = await ev(`document.querySelector('.b-video .videop .audiop-time')?.innerText.replace(/\\s+/g, '') ?? ''`);
  if (!/^\d\d:\d\d:\d\d\/?\d\d:\d\d:\d\d$/.test(watch)) return 'время в пульте без кадров: ' + watch;
  const fps = await ev(`fetch('/api/media/frames', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: decodeURIComponent(new URL(document.querySelector('.b-video .videop video').currentSrc).pathname.slice(7)) }) }).then((r) => r.json()).then((j) => j.result.fps)`);
  const [, mm, ss, ff] = /^(\d\d):(\d\d):(\d\d)/.exec(watch);
  if ((Number(mm) * 60 + Number(ss)) * Math.round(fps) + Number(ff) + 1 !== from + 1) return `время ${watch} — не кадр ${from + 1}`;
  const miss = await click('.b-video .videop-frame');
  if (miss) return miss;
  return (await until(`(document.querySelector('.composer-quote')?.innerText ?? '').includes('кадр ${from + 1}')`, 3000)) || 'над полем нет имени кадра: ' + (await ev(`document.querySelector('.composer')?.innerText`));
});
// Красный маркер (frame-marker): обвёл место на стоящем кадре, написал, отправил — комментарий с двумя картинками, ролик на том же кадре
await t('место на стоящем кадре обводится красным и уходит комментарием с двумя картинками', async () => {
  if (!HAS_VIDEO) return 'нет ffmpeg — не из чего сделать пробный ролик';
  await open('/b/video-me', true);
  if (!(await until(`!!document.querySelector('.b-video .videop')`))) return 'видео в отчёте нет';
  if (!(await ev(`document.querySelector('.b-video .videop').classList.contains('is-started')`))) {
    const play = await click('.b-video .videop-big');
    if (play) return play;
    await until(`document.querySelector('.b-video .videop')?.classList.contains('is-started')`, 5000);
  }
  await ev(`(() => { const v = document.querySelector('.b-video .videop video'); v.pause(); v.currentTime = 0.5; v.scrollIntoView({ block: 'center', behavior: 'instant' }); })()`);
  if (!(await until(`/\\d/.test(document.querySelector('.b-video .videop-frame b')?.innerText ?? '')`, 4000))) return 'ролик не встал на кадр';
  await sleep(300);
  const time = `document.querySelector('.b-video .videop video').currentTime`;
  const was = await ev(time);
  const b = await ev(`(() => { const r = document.querySelector('.b-video .videop video').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`);
  const loop = async (cx, cy) => {
    const p = (a) => ({ x: b.x + b.w * (cx + 0.07 * Math.cos(a)), y: b.y + b.h * (cy + 0.1 * Math.sin(a)) });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...p(0), button: 'left', buttons: 1, clickCount: 1 });
    for (let i = 1; i <= 16; i++) await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...p((i / 16) * 6.3), button: 'left', buttons: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...p(6.3), button: 'left', clickCount: 1 });
    await sleep(200);
  };
  const text = `(document.querySelector('.mk-bar textarea')?.value ?? '')`;
  await loop(0.3, 0.4);
  if (!(await until(`${text} === '1 — ' && document.activeElement?.matches('.mk-bar textarea')`, 3000))) return 'поле с номером не появилось у кадра: ' + (await ev(text));
  await send('Input.insertText', { text: 'заблюрить' });
  await sleep(800); // раньше росчерк рядом считался бы частью той же обводки
  await loop(0.7, 0.4);
  if (!(await until(`${text} === '1 — заблюрить\\n2 — '`, 3000))) return 'вторая обводка не получила номер 2: ' + (await ev(text));
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'z', code: 'KeyZ', windowsVirtualKeyCode: 90, modifiers: 4 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'z', code: 'KeyZ', windowsVirtualKeyCode: 90, modifiers: 4 });
  if (!(await until(`${text} === '1 — заблюрить' && document.querySelectorAll('.mk-layer text').length === 1`, 3000))) return '⌘Z не снял последнюю обводку: ' + (await ev(text));
  await key('Enter', 'Enter', 13);
  let saved = null;
  for (let i = 0; i < 60 && !saved; i++) {
    saved = (await commentsOf('video-me')).find((c) => c.text === '1 — заблюрить' && c.author === 'user');
    if (!saved) await sleep(150);
  }
  if (!saved) return 'пометка не записана в данные: ' + (await ev(`document.querySelector('.mk-bar')?.innerText`));
  if (!/, кадр 1-\d+$/.test(saved.quote ?? '') || !saved.blockId) return 'в пометке нет имени кадра или части: ' + JSON.stringify(saved);
  const [marked, clean] = (saved.files ?? []).map((f) => fs.readFileSync(path.join(DATA, 'media', f)));
  if (!marked || !clean || marked.equals(clean)) return 'нет двух разных картинок: ' + JSON.stringify(saved.files);
  const real = await ev(`(() => { const v = document.querySelector('.b-video .videop video'); return [v.videoWidth, v.videoHeight].join('×'); })()`);
  const dims = [marked, clean].map((f) => `${f.readUInt32BE(16)}×${f.readUInt32BE(20)}`);
  if (dims.some((d) => d !== real)) return `картинки не в родном размере: ${dims.join(', ')}, а ролик ${real}`;
  if (!(await until(`!document.querySelector('.mk-bar textarea')`, 3000))) return 'поле осталось после отправки';
  if (Math.abs((await ev(time)) - was) > 0.05 || !(await ev(`document.querySelector('.b-video .videop video').paused`))) return 'ролик ушёл с кадра';
  return (await until(`!!document.querySelector('button.talk-file.is-marked')`, 4000)) || 'в разговоре нет миниатюры с пометками';
});
// Панорама (pano-inside): тянешь — взгляд едет; другой вариант — взгляд на месте; правая кнопка — меню картинки
await t('панорама крутится мышью, другой вариант не сбивает взгляд, правая кнопка открывает меню', async () => {
  if (!HAS_PANO) return 'нет ffmpeg — не из чего сделать пробную панораму';
  await open('/b/pano-me', true);
  if (await until(`!!document.querySelector('.pano-stage.is-flat')`, 1500)) return 'видеокарта недоступна: видна плоская развёртка';
  if (!(await until(`document.querySelector('.pano-stage canvas')?.dataset.ready === '0'`, 6000))) return 'панорама не показалась';
  const box = await ev(`(() => { const s = document.querySelector('.pano-stage'); s.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = s.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; })()`);
  // середина окна без подсказки и подписей
  const eye = { x: box.x + box.width * 0.3, y: box.y + box.height * 0.25, width: box.width * 0.4, height: box.height * 0.4, scale: 1 };
  const look = async () => {
    await sleep(900);
    return (await send('Page.captureScreenshot', { format: 'png', clip: eye })).data;
  };
  const first = await look();
  const y = box.y + box.height / 2;
  const x = box.x + box.width / 2;
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
  for (let i = 1; i <= 6; i++) await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x - i * 25, y, button: 'left', buttons: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x - 150, y, button: 'left', clickCount: 1 });
  const turned = await look();
  if (turned === first) return 'потянул, а взгляд не сдвинулся';
  const two = await click('.b-pano .cmp-chip', 'Ночь');
  if (two) return two;
  if (!(await until(`document.querySelector('.pano-stage canvas').dataset.ready === '1'`, 4000))) return 'второй вариант не показался';
  if ((await look()) === turned) return 'второй вариант выглядит как первый';
  await click('.b-pano .cmp-chip', 'День');
  await until(`document.querySelector('.pano-stage canvas').dataset.ready === '0'`, 4000);
  if ((await look()) !== turned) return 'вернулся к первому варианту, а взгляд сбился';
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'right', buttons: 2, clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'right', clickCount: 1 });
  if (!(await until(`!!document.querySelector('.mmenu')`, 3000))) return 'меню правой кнопки не открылось';
  await key('Escape', 'Escape', 27);
  return true;
});
await t('маленькое видео в ленте раскрывается на всё окно своей кнопкой', async () => {
  if (!HAS_VIDEO) return 'нет ffmpeg — не из чего сделать пробный ролик';
  await open('/b/video-me', true);
  if (!(await until(`!!document.querySelector('.videop.is-tile')`))) return 'маленьких видео в ленте нет';
  // кнопка «раскрыть» видна, когда над видео мышь
  await hover('.videop.is-tile');
  const miss = await click('.videop.is-tile .videop-open');
  if (miss) return miss;
  await sleep(300);
  const f = await ev(fills);
  if (f !== true) return f;
  await hover('.videop[data-full]');
  const close = await click('.videop[data-full] .audiop-ic[aria-label="Свернуть видео"]');
  if (close) return 'на всё окно нет кнопки «Свернуть»: ' + close;
  return (await until(back, 3000)) || 'кнопка «Свернуть» не свернула видео';
});

// 7. Ни одна кнопка отчёта не лежит на тексте (случаи 10 и 11: кнопка комментария залезала на текст) — в панели и уже
const OVER = `(() => {
  const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 2 && r.height > 2 && s.visibility !== 'hidden' && +s.opacity > 0.05; };
  const sheet = document.querySelector('.sheet'); if (!sheet) return ['отчёта нет'];
  const btns = [...sheet.querySelectorAll('button, [role="button"]')].filter(vis);
  // видимая часть строки: то, что ушло прокруткой за край своей колонки, человек не видит
  const clip = (el, r) => {
    let x0 = r.left, y0 = r.top, x1 = r.right, y1 = r.bottom;
    for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
      const s = getComputedStyle(a);
      if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
      const c = a.getBoundingClientRect();
      x0 = Math.max(x0, c.left); y0 = Math.max(y0, c.top); x1 = Math.min(x1, c.right); y1 = Math.min(y1, c.bottom);
    }
    return x1 - x0 > 1 && y1 - y0 > 1 ? { left: x0, top: y0, right: x1, bottom: y1 } : null;
  };
  const rects = [];
  const walk = document.createTreeWalker(sheet, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (!n.textContent.trim() || !n.parentElement || !vis(n.parentElement)) continue;
    const rg = document.createRange(); rg.selectNodeContents(n);
    for (const r0 of rg.getClientRects()) { const r = r0.width > 1 && clip(n.parentElement, r0); if (r) rects.push({ r, n }); }
  }
  const out = [];
  for (const b of btns) {
    const br = clip(b, b.getBoundingClientRect());
    if (!br) continue;
    for (const { r, n } of rects) {
      if (b.contains(n) || n.parentElement.closest('button, [role="button"]')?.contains(b)) continue;
      const w = Math.min(br.right, r.right) - Math.max(br.left, r.left), h = Math.min(br.bottom, r.bottom) - Math.max(br.top, r.top);
      if (w > 3 && h > 3) { out.push((b.getAttribute('aria-label') || b.title || b.className || b.tagName) + ' на тексте «' + n.textContent.trim().slice(0, 30) + '»'); break; }
    }
  }
  return [...new Set(out)];
})()`;
for (const [w, h] of [[W, H], [760, 890]]) {
  await t(`кнопки отчёта не лежат на тексте (${w}×${h}), и когда мышь над частью`, async () => {
    await size(w, h);
    await open('/b/text-me');
    if (!(await until(`!!document.querySelector('.sheet .block')`))) return 'отчёт не открылся';
    // раскрыть свёрнутое, чтобы проверить и его
    await ev(`document.querySelectorAll('.sheet details:not([open])').forEach((d) => d.open = true)`);
    await sleep(300);
    const blocks = await ev(`[...document.querySelectorAll('.sheet .block')].length`);
    const bad = new Set(await ev(OVER));
    for (let i = 0; i < blocks; i++) {
      const spot = await ev(`(() => { const b = document.querySelectorAll('.sheet .block')[${i}]; b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); return { x: r.left + Math.min(40, r.width / 2), y: r.top + Math.min(20, r.height / 2) }; })()`);
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: spot.x, y: spot.y });
      await sleep(350);
      for (const x of await ev(OVER)) bad.add(x);
    }
    await size(W, H);
    return bad.size ? [...bad].slice(0, 4).join('; ') : true;
  });
}

// 8. «Принять готовые» у группы на графе (пузырь group-accept): галочка у названия, вопрос, принять, «Отменить»
await t('галочка у группы принимает её готовые задачи только после вопроса, «Отменить» возвращает все', async () => {
  await size(W, H);
  await open('/');
  const BADGE = '.cluster-label[data-key="build"] .cluster-accept';
  // готовы с отчётом grp-a и grp-b (и done-me, если проба 3 её ещё не приняла); grp-c готова, но без отчёта
  const d0 = await data();
  const ready = d0.graph.bubbles.filter((b) => b.status === 'done' && !b.archived && d0.reports[b.id]).map((b) => b.id);
  if (!(await until(`(() => { const b = document.querySelector(${JSON.stringify(BADGE)}); return !!b && b.innerText.trim() === '${ready.length}' && +getComputedStyle(b.closest('.cluster-label')).opacity > 0.5; })()`, 15000)))
    return `галочки «${ready.length}» у группы нет: ${await ev(`document.querySelector(${JSON.stringify(BADGE)})?.innerText ?? 'не найдена'`)}`;
  await sleep(800);
  const miss = await click(BADGE);
  if (miss) return miss;
  if (!(await until(`!!document.querySelector('.qmenu-accept')`, 4000))) return 'вопроса «Принять готовые?» нет';
  await sleep(600);
  if ((await bubble('grp-a'))?.archived) return 'приняла сразу, без вопроса';
  const yes = await click('.qmenu-accept button', `Принять ${ready.length}`);
  if (yes) return yes;
  let ok = false;
  for (let i = 0; i < 40 && !ok; i++) {
    const d = await data();
    ok = ready.every((id) => d.graph.bubbles.find((b) => b.id === id)?.archived?.by === 'user');
    if (!ok) await sleep(150);
  }
  if (!ok) return 'готовые не приняты: в данных нет отметки';
  if ((await bubble('grp-c'))?.archived) return 'принята задача без отчёта';
  if ((await bubble('ask-me'))?.archived || (await bubble('open-me'))?.archived) return 'принята незаконченная задача';
  if (!(await until(`!document.querySelector(${JSON.stringify(BADGE)})`, 5000))) return 'галочка осталась, хотя принимать больше нечего';
  const undo = await click('.toast .toast-do', 'Отменить');
  if (undo) return 'на плашке нет «Отменить»: ' + undo;
  for (let i = 0; i < 40; i++) {
    const d = await data();
    if (ready.every((id) => !d.graph.bubbles.find((b) => b.id === id)?.archived)) return true;
    await sleep(150);
  }
  return '«Отменить» не вернуло группу';
});

// Старые ответы длинного пузыря — одной строкой, свежий виден сразу (пузырь feed-tuck)
await t('в длинном пузыре старые ответы лежат строкой «Раньше», свежий раскрыт; нажал — открылись все', async () => {
  await size(W, H);
  await open('/b/long-me');
  if (!(await until(`!!document.querySelector('.feed-old')`, 10000))) return 'строки «Раньше» нет';
  const seen = () => ev(`(() => ({ n: document.querySelector('.feed-old > summary em')?.innerText, cards: [...document.querySelectorAll('.feed-card')].filter((c) => c.offsetParent && c.getBoundingClientRect().height > 0 && c.checkVisibility()).length, last: !!document.querySelector('.feed > .feed-card.is-last[open]') }))()`);
  const was = await seen();
  if (was.n !== '6' || was.cards !== 1 || !was.last) return 'до нажатия: ' + JSON.stringify(was);
  const miss = await click('.feed-old > summary');
  if (miss) return miss;
  if (!(await until(`document.querySelector('.feed-old')?.open`, 3000))) return 'строка не раскрылась';
  const got = await seen();
  return got.cards === 7 || 'после нажатия: ' + JSON.stringify(got);
});

// 7. Голый путь к файлу в тексте отчёта — ссылка, щелчок показывает файл в Finder; несуществующий путь — текст
await t('путь к файлу в тексте без кавычек нажимается и показывает файл; несуществующий остаётся текстом', async () => {
  await size(W, H);
  await open('/b/paths-me');
  if (!(await until(`[...document.querySelectorAll('.b-text .fpath code')].some((c) => c.innerText === 'screen/tools/clicks.mjs')`, 10000))) return 'путь screen/tools/clicks.mjs не стал ссылкой';
  const plain = await ev(`(() => { const li = [...document.querySelectorAll('.b-text li')].find((l) => l.innerText.includes('нет-такого-файла')); return !!li && !li.querySelector('code, .fpath') && li.innerText.includes('docs/нет-такого-файла.md'); })()`);
  if (!plain) return 'несуществующий путь не остался простым текстом';
  await ev(`(() => { window.__opened = []; const f = window.fetch; window.fetch = (u, o) => f(u, o).then((r) => { if (String(u).includes('/api/file/open')) r.clone().json().then((j) => window.__opened.push({ body: o?.body, j })); return r; }); return true; })()`);
  const miss = await click('.b-text .fpath code', 'screen/tools/clicks.mjs');
  if (miss) return miss;
  if (!(await until(`window.__opened.length > 0`, 5000))) return 'щелчок не дошёл до сервера';
  const got = await ev(`window.__opened[0]`);
  const body = JSON.parse(got.body ?? '{}');
  if (body.inside !== true) return 'голый путь спросил сервер без inside: ' + got.body;
  return (got.j?.ok && got.j.result?.ran?.[1] === '-R' && String(got.j.result?.ran?.[2]).endsWith('/screen/tools/clicks.mjs')) || 'сервер не показал файл: ' + JSON.stringify(got.j);
});

const bad = results.filter((r) => !r.ok).length;
console.log(`\n${bad ? 'НЕ ПРОШЛО' : 'Всё прошло'}: нажатия ${results.length - bad} из ${results.length}`);
if (KEEP) {
  console.log(`оставлено для разглядывания: экран ${BASE}, данные ${DATA}. Ctrl+C — закрыть и убрать`);
  await new Promise(() => {});
}
process.exit(bad ? 1 : 0);
