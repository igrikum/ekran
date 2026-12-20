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
