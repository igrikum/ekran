#!/usr/bin/env node
/**
 * Стресс-тест статусов пузырей (пузырь bubble-stress, 13.12.2026). Основные данные не трогает: каждый seed — своя временная папка.
 * Тысячи случайных, но повторяемых (seed) цепочек настоящих команд Экрана: заводим, берём, заканчиваем с вопросом и без,
 * меняем статус во все стороны, отвечаем в чате и кнопкой на экране, снимаем и откладываем вопросы, связываем задачи,
 * кончаем ход (обычный, --soft, второй раз), жмём «стоп», запускаем отдельные чаты и помощников, откладываем, убираем, возвращаем.
 * После КАЖДОГО шага сверяем правду: данные, то, что рисует экран (те же функции из src/lib.ts: claudeTurn, queueOf,
 * turnLineOf, turnCardOf, userStopOf, guideQueue), и то, что видит Claude в сводке (prime --json).
 *
 *   npm run stress                         — 5 seed по 1200 шагов, параллельно
 *   npm run stress -- --seeds 7 --steps 300 --verbose
 * Выход 0 — нарушений нет. Иначе — список: какое правило, на каком шаге, после каких команд.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
// --cli <путь> — прогнать тот же тест на другой копии программы (например, на версии до починки)
const CLI = process.argv.includes('--cli') ? path.resolve(process.argv[process.argv.indexOf('--cli') + 1]) : path.join(HERE, 'screen.mjs');
const LIB = pathToFileURL(path.join(HERE, '..', '..', 'src', 'lib.ts')).href;

const argv = process.argv.slice(2);
const arg = (k, d) => {
  const i = argv.indexOf(`--${k}`);
  return i < 0 ? d : argv[i + 1];
};
const flag = (k) => argv.includes(`--${k}`);
const STEPS = Number(arg('steps', 1200));
const SEEDS = String(arg('seeds', '1,2,3,4,5')).split(',').map(Number).filter((x) => Number.isFinite(x));

/* ───────────── главный процесс: по процессу на seed ───────────── */
if (!flag('child')) {
  const t0 = Date.now();
  const runs = await Promise.all(
    SEEDS.map(
      (seed) =>
        new Promise((done) => {
          const p = spawn(process.execPath, [fileURLToPath(import.meta.url), '--child', '--seed', String(seed), '--steps', String(STEPS), ...(flag('verbose') ? ['--verbose'] : []), ...(flag('cli') ? ['--cli', CLI] : [])], { stdio: ['ignore', 'pipe', 'inherit'] });
          let out = '';
          p.stdout.on('data', (d) => (out += d));
          p.on('close', () => {
            const last = out.trim().split('\n').at(-1);
            try {
              done(JSON.parse(last));
            } catch {
              done({ seed, crashed: out.slice(-2000) });
            }
          });
        }),
    ),
  );
  let bad = 0;
  let steps = 0;
  let chains = 0;
  let cmds = 0;
  const byInv = new Map();
  for (const r of runs) {
    if (r.crashed) {
      bad++;
      console.log(`✗ seed ${r.seed}: тест упал\n${r.crashed}`);
      continue;
    }
    steps += r.steps;
    chains += r.turns;
    cmds += r.cmds;
    for (const v of r.violations) {
      bad++;
      const k = v.inv;
      if (!byInv.has(k)) byInv.set(k, []);
      byInv.get(k).push(v);
    }
  }
  const sum = (k) => runs.reduce((n, r) => n + (r.cover?.[k] ?? 0), 0);
  const act = {};
  for (const r of runs) for (const [k, v] of Object.entries(r.acts ?? {})) ((act[k] ??= { ok: 0, no: 0 }).ok += v.ok, (act[k].no += v.no));
  if (flag('cover')) {
    console.log('Шагов, где было: ' + ['waiting', 'blocked', 'chainYou', 'turnYou', 'queueWaits', 'asleep', 'reminded', 'sideChats', 'helpers', 'turnEnds'].map((k) => `${k} ${sum(k)}`).join(', '));
    console.log('Команды (прошли/отказ): ' + Object.entries(act).map(([k, v]) => `${k} ${v.ok}/${v.no}`).join(', '));
  }
  console.log(`\nСтресс-тест статусов: ${SEEDS.length} seed, ${steps} шагов, ${chains} ходов, ${cmds} команд, ${Math.round((Date.now() - t0) / 1000)} с`);
  for (const [k, list] of byInv) {
    console.log(`\n✗ ${k} — ${list.length}`);
    for (const v of list.slice(0, 3)) console.log(`   seed ${v.seed}, шаг ${v.step}, ${v.bubble ?? ''}: ${v.detail}\n     после: ${v.trail.join(' | ')}`);
  }
  if (!bad) console.log('✓ нарушений нет');
  if (flag('json')) fs.writeFileSync(arg('json'), JSON.stringify(runs, null, 2));
  process.exit(bad ? 1 : 0);
}

/* ───────────── один seed ───────────── */
const SEED = Number(arg('seed', 1));
const VERBOSE = flag('verbose');
// повторяемый случай: mulberry32
let st = SEED >>> 0 || 1;
const rnd = () => {
  st = (st + 0x6d2b79f5) >>> 0;
  let t = st;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (a) => a[Math.floor(rnd() * a.length)];
const chance = (p) => rnd() < p;

// экран в node: модулю интерфейса нужен только location.search (флаги ?try=), здесь его нет
const L = await import(LIB);

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), `ekran-stress-${SEED}-`));
const DATA = path.join(TMP, 'ws', 'stress');
const HOME = path.join(TMP, 'home');
fs.mkdirSync(path.join(HOME, '.local', 'bin'), { recursive: true });
const MAIN = 'main-stress';
const baseEnv = { ...process.env, SCREEN_SPEND: '0', SCREEN_SIDE_RULE: '0', SCREEN_WATCH: '0', SCREEN_ATTACH_CHECK: '0', SCREEN_REWAKE: '0', SCREEN_DATA: DATA, SCREEN_PORT: '5196', SCREEN_LOCK_WAIT: '3000', SCREEN_RELEASES: path.join(TMP, 'releases'), HOME, SCREEN_WEB_FAKE: path.join(TMP, 'web-none.json') };
for (const k of ['SCREEN_NOW', 'SCREEN_OFF', 'SCREEN_AUTOSAVE', 'SCREEN_BACKUPS', 'SCREEN_IDLE_WORK', 'SCREEN_QUEUE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SESSION_ID']) delete baseEnv[k];
fs.writeFileSync(baseEnv.SCREEN_WEB_FAKE, JSON.stringify({ github: [{ items: [] }] }));
let cmds = 0;
const cli = (args, { input, sid = MAIN } = {}) => {
  cmds++;
  const r = spawnSync(process.execPath, [CLI, ...args], { env: { ...baseEnv, CLAUDE_CODE_SESSION_ID: sid }, input: input ?? '', encoding: 'utf8' });
  return { ok: r.status === 0, out: `${r.stdout}${r.stderr}`.trim() };
};
const F = {
  graph: path.join(DATA, 'graph.json'),
  comments: path.join(DATA, 'comments.json'),
  reports: path.join(DATA, 'reports'),
  messages: path.join(DATA, 'messages'),
  helpers: path.join(DATA, 'attached.helpers.json'),
  now: path.join(DATA, 'attached.now.json'),
  chats: path.join(DATA, 'attached.chats.json'),
  sidechats: path.join(DATA, 'attached.sidechats.json'),
};
const read = (f, d) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return d;
  }
};
const write = (f, v) => fs.writeFileSync(f, JSON.stringify(v, null, 2));
const jsonFiles = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.endsWith('.json')) : []);
const snap = () => {
  const g = read(F.graph, { bubbles: [], links: [] });
  const reports = Object.fromEntries(jsonFiles(F.reports).map((n) => [n.slice(0, -5), read(path.join(F.reports, n), null)]).filter(([, r]) => r));
  const comments = read(F.comments, []);
  const messages = jsonFiles(F.messages).map((n) => read(path.join(F.messages, n), null)).filter(Boolean);
  return { g, reports, comments, messages };
};

/* ───────────── подготовка ───────────── */
fs.writeFileSync(path.join(TMP, 'cats.json'), JSON.stringify([{ id: 'work', title: 'Работа', hue: 200 }]));
if (!cli(['init', '--name', 'Стресс', '--categories', path.join(TMP, 'cats.json')]).ok) throw new Error('init не прошёл');
const IDS = Array.from({ length: 9 }, (_, i) => `s${i + 1}`);
const title = (id) => `Задача ${id}`;
let qn = 0;
let cn = 0;
let tu = 0;
const tmpFile = (v) => {
  const f = path.join(TMP, `r-${++qn}.json`);
  write(f, v);
  return f;
};
/** Отчёт пузыря: первый раз — целиком (с проверкой), дальше — дописка. withQ — ещё один вопрос с кнопками. */
const reportArgs = (id, withQ) => {
  const has = fs.existsSync(path.join(F.reports, `${id}.json`));
  const q = withQ ? [{ type: 'needs', items: [{ id: `q-${id}-${++qn}`, question: `Какой вариант для ${id}?`, options: ['Первый', 'Второй'] }] }] : [];
  if (!has) return [tmpFile({ form: 'fix', tldr: 'проба', blocks: [{ type: 'text', md: 'сделано' }, { type: 'checklist', title: 'Что проверено и как', items: [{ text: 'проверил пробой', done: true }] }, ...q] }), '--no-picture', 'проба'];
  return [tmpFile({ tldr: 'проба', add: q.length ? q : [{ type: 'text', md: `ещё шаг ${qn++}` }] }), '--what', 'проба', '--no-picture', 'проба'];
};
const openQs = (s, id) => {
  const r = s.reports[id];
  const answered = L.answeredOf(s.comments, id);
  return (r?.blocks ?? []).filter((b) => b.type === 'needs').flatMap((b) => b.items ?? []).filter((q) => !q.dropped && !answered.has(q.id));
};

/* ───────────── действия: настоящие команды Экрана ───────────── */
const trail = [];
// строка шага для отчёта о нарушении: команда без путей к пробным файлам
const label = (a) => a.filter((x) => !['--summary', 'проба', '--category', 'work', '--what', '--no-picture', '--why', '--title'].includes(x) && !/^Задача /.test(x)).map((x) => (x.startsWith(TMP) ? '‹отчёт›' : x)).join(' ');
let turnOpen = false;
let foreignBefore = [];
let foreignOwner = new Map();
// кто взял задачу в работу — по командам самой пробы, а не по данным программы (иначе старая программа ничего бы не показала)
const owner = new Map();
let lastActor = null;
let before = new Map();
const sideOf = (id) => `side-${id}`;
// незаписанный чат рядом с главным: второе окно или запуск по расписанию (находки S1, S2 разбора проекта студии)
const OTHER = 'other-k';
let endBy = MAIN;
const A = [
  // пузыри
  [6, 'add', (s) => {
    const free = IDS.filter((id) => !s.g.bubbles.some((b) => b.id === id));
    if (!free.length) return null;
    const id = pick(free);
    const status = pick(['new', 'new', 'new', 'working', 'idea']);
    return ['add', id, '--title', title(id), '--summary', 'проба', '--category', 'work', '--weight', String(pick([1, 1, 2, 3])), '--status', status];
  }],
  [8, 'begin', (s, b) => b && ['begin', b.id]],
  [6, 'finish-done', (s, b) => b && ['finish', b.id, ...reportArgs(b.id, false)]],
  [7, 'finish-ask', (s, b) => b && ['finish', b.id, ...reportArgs(b.id, true), '--needs', 'выбери вариант']],
  [2, 'finish-blocked', (s, b) => b && ['finish', b.id, ...reportArgs(b.id, false), '--blocked', 'пришли файл']],
  [4, 'report-ask', (s, b) => b && ['report', b.id, ...reportArgs(b.id, true)]],
  [10, 'status', (s, b) => {
    if (!b) return null;
    const to = pick(['new', 'working', 'waiting', 'blocked', 'done', 'idea', 'working', 'new']);
    const extra = to === 'waiting' ? (chance(0.6) ? ['--needs', 'ответь'] : chance(0.3) ? ['--no-buttons', 'проба'] : []) : to === 'blocked' ? (chance(0.8) ? ['--needs', 'нужно действие'] : []) : to === 'done' ? ['--unverified', 'проба'] : chance(0.3) ? ['--note', 'проба'] : [];
    return ['status', b.id, to, ...extra];
  }],
  // случай из проекта: «ждёт» без кнопок, а нужно дело (находка S4) — программа должна отказать
  [2, 'status-wait-action', (s, b) => b && ['status', b.id, 'waiting', '--needs', pick(['Войти в Cloudflare', 'Выбрать аккаунт Google для почты', 'Установить приложение и прислать код', 'Напиши название проекта']), '--no-buttons', 'вариантов нет']],
  // случай из проекта: Claude ставит «новая» с заметкой «жду твоего выбора в другом пузыре»
  [3, 'status-new-note', (s, b) => {
    const other = s.g.bubbles.filter((x) => !x.archived && b && x.id !== b.id);
    if (!b || !other.length) return null;
    const o = pick(other);
    return ['status', b.id, 'new', '--note', pick([`начну, как только выберешь схему в пузыре ${o.id}`, `жду твоего ответа в ${o.id}`, `после ${o.id}`, 'ждёт отзывов по версиям сайта', 'жду одобрения плана'])];
  }],
  // ответы
  [7, 'answer-chat', (s, b) => {
    const live = s.g.bubbles.filter((x) => !x.archived && openQs(s, x.id).length);
    if (!live.length) return null;
    const x = pick(live);
    const qs = openQs(s, x.id);
    return ['comment', x.id, 'вот мой ответ', '--user', '--via-chat', '--answer', chance(0.3) ? 'all' : pick(qs).id];
  }],
  [6, 'answer-button', (s) => {
    const live = s.g.bubbles.filter((x) => !x.archived && openQs(s, x.id).length);
    if (!live.length) return null;
    const x = pick(live);
    // кнопка на экране: сервер кладёт ответ непрочитанным (server/screen-plugin.ts, case 'comment')
    return { ui: () => write(F.comments, [...read(F.comments, []), { id: `c-ui-${++cn}`, bubbleId: x.id, answerTo: pick(openQs(s, x.id)).id, author: 'user', text: 'Первый', at: new Date().toISOString(), read: false }]), label: `кнопка-ответ ${x.id}` };
  }],
  [4, 'comment-screen', (s, b) => b && { ui: () => write(F.comments, [...read(F.comments, []), { id: `c-ui-${++cn}`, bubbleId: b.id, author: 'user', text: 'а ещё вот что', at: new Date().toISOString(), read: false }]), label: `слова на экране ${b.id}` }],
  [5, 'reply', (s) => {
    const un = s.comments.filter((c) => c.author === 'user' && !c.read);
    if (!un.length) return null;
    const c = pick(un);
    return ['comment', c.bubbleId, 'понял, делаю', '--reply', c.id];
  }],
  [4, 'question', (s) => {
    const live = s.g.bubbles.filter((x) => !x.archived && openQs(s, x.id).length);
    if (!live.length) return null;
    const x = pick(live);
    return ['question', x.id, pick(openQs(s, x.id)).id, pick(['keep', 'drop', 'later']), '--why', 'проба'];
  }],
  // связи
  [8, 'link', (s, b) => {
    const other = s.g.bubbles.filter((x) => b && x.id !== b.id);
    return b && other.length ? ['link', b.id, pick(other).id, 'depends'] : null;
  }],
  [3, 'unlink', (s) => {
    const l = s.g.links.filter((x) => x.kind === 'depends');
    return l.length ? ['unlink', ...(({ from, to }) => [from, to])(pick(l))] : null;
  }],
  // ходы
  [5, 'turn', (s) => ({ cli: ['pulse', '--hook', 'UserPromptSubmit'], input: JSON.stringify({ session_id: MAIN, prompt: `просьба ${++qn}`, hook_event_name: 'UserPromptSubmit' }), turn: 'start' })],
  [3, 'bind-msg', (s, b) => {
    const loose = s.messages.filter((m) => !(m.fragments ?? []).length && m.text);
    const m = loose.length ? pick(loose) : null;
    return b && m ? ['fragment', m.id, b.id, '--quote', m.text] : null;
  }],
  [6, 'stop', () => ({ cli: ['stop-check'], input: JSON.stringify({ session_id: MAIN }), turn: 'stop1' })],
  [5, 'stop-again', () => ({ cli: ['stop-check'], input: JSON.stringify({ session_id: MAIN, stop_hook_active: true }), turn: 'end' })],
  [2, 'stop-soft', () => ({ cli: ['stop-check', '--soft'], input: JSON.stringify({ session_id: MAIN, stop_hook_active: true }), turn: 'end' })],
  [3, 'interrupt', () => ({ cli: ['interrupt', '--hook'], input: JSON.stringify({ session_id: MAIN, source: 'user' }), turn: 'end' })],
  [3, 'other-begin', (s, b) => b && !['done', 'idea'].includes(b.status) && !b.archived && { cli: ['begin', b.id], sid: OTHER }],
  [3, 'other-stop', () => ({ cli: ['stop-check'], input: JSON.stringify({ session_id: OTHER, stop_hook_active: chance(0.6) }), sid: OTHER, turn: 'other' })],
  [1, 'other-interrupt', () => ({ cli: ['interrupt', '--hook'], input: JSON.stringify({ session_id: OTHER, source: 'user' }), sid: OTHER, turn: 'other' })],
  // отдельные чаты и помощники
  [2, 'chat-link', (s, b) => b && ['chat', 'link', b.id, `local_${b.id}`]],
  [3, 'side-chat', (s, b) => b && { cli: ['chat', b.id], sid: sideOf(b.id) }],
  [3, 'side-begin', (s) => {
    const mine = read(F.chats, []).filter((c) => s.g.bubbles.some((b) => b.id === c.bubble && !b.archived));
    if (!mine.length) return null;
    const c = pick(mine);
    return { cli: ['begin', c.bubble], sid: c.session };
  }],
  [3, 'side-stop', (s) => {
    const mine = read(F.chats, []);
    if (!mine.length) return null;
    const c = pick(mine);
    return { cli: ['stop-check'], input: JSON.stringify({ session_id: c.session, stop_hook_active: chance(0.5) }), sid: c.session, side: c.bubble };
  }],
  [3, 'side-off', (s) => {
    const mine = read(F.chats, []);
    return mine.length ? { cli: ['chat', 'off'], sid: pick(mine).session } : null;
  }],
  [2, 'helper-start', () => ({ cli: ['helper', '--hook'], input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_use_id: `tu-${++tu}`, tool_input: { description: 'помощник' }, session_id: MAIN }) })],
  // главный чат запускает помощника на названный пузырь, а в фокусе другой (находка S3)
  [2, 'helper-named', (s, b) => b && !b.archived && !['done', 'idea'].includes(b.status) && { cli: ['helper', '--hook'], input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_use_id: `tu-${++tu}`, tool_input: { description: chance(0.5) ? `проверка ${b.id}` : 'помощник', prompt: `Ты помогаешь с задачей (пузырь ${b.id}). Сверь s0 и всё прочее.` }, session_id: MAIN }), helperFor: { id: `tu-${tu}`, bubble: b.id } }],
  [5, 'helper-end', () => {
    const hs = read(F.helpers, []);
    return hs.length ? { cli: ['helper', '--hook'], input: JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'Agent', tool_use_id: pick(hs).id, tool_response: {}, session_id: MAIN }) } : null;
  }],
  // отложить, убрать, вернуть
  [3, 'remind-claude', (s, b) => b && ['remind', b.id, '+30m', '--claude']],
  [1, 'remind-me', (s, b) => b && ['remind', b.id, '+30m']],
  [2, 'remind-off', (s) => {
    const r = s.g.bubbles.filter((b) => b.remind);
    return r.length ? ['remind', pick(r).id, '--off'] : null;
  }],
  [3, 'time-passes', (s) => {
    const r = s.g.bubbles.filter((b) => b.remind && !b.archived);
    if (!r.length) return null;
    const x = pick(r);
    // часы пробы не ждут полчаса: срок переводится в прошлое, и напоминание срабатывает как настоящее
    return { ui: () => {
      const g = read(F.graph, null);
      const b = g.bubbles.find((y) => y.id === x.id);
      if (b?.remind) b.remind.at = new Date(Date.now() - 60e3).toISOString();
      write(F.graph, g);
      cli(['remind', 'tick', '--no-notify', '--quiet']);
    }, label: `срок напоминания ${x.id} наступил` };
  }],
  [2, 'archive', (s, b) => b && ['archive', b.id, '--reason', 'проба']],
  [2, 'restore', (s) => {
    const a = s.g.bubbles.filter((b) => b.archived);
    return a.length ? ['restore', pick(a).id] : null;
  }],
  [1, 'idea', (s, b) => b && ['status', b.id, 'idea']],
];
const TOTAL = A.reduce((n, [w]) => n + w, 0);
const chooseAction = () => {
  let x = rnd() * TOTAL;
  for (const a of A) if ((x -= a[0]) < 0) return a;
  return A[0];
};

/* ───────────── правда экрана ───────────── */
const violations = [];
const active = new Map(); // нарушение длится — сообщаем один раз, пока не пройдёт
let step = 0;
const report = (inv, bubble, detail, seen) => {
  const key = `${inv}|${bubble ?? ''}`;
  seen.add(key);
  if (active.has(key)) return;
  active.set(key, step);
  violations.push({ seed: SEED, step, inv, bubble, detail, trail: trail.slice(-8) });
  if (VERBOSE) console.error(`✗ seed ${SEED} шаг ${step} ${inv} ${bubble ?? ''}: ${detail}\n   ${trail.slice(-8).join(' | ')}`);
};
const fresh = (at, ms) => Date.now() - +new Date(at) < ms;
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const setEq = (a, b) => same([...a].sort(), [...b].sort());

const cover = { waiting: 0, blocked: 0, chainYou: 0, turnYou: 0, queueWaits: 0, asleep: 0, reminded: 0, sideChats: 0, helpers: 0, turnEnds: 0 };
const acts = {};
function inspect(phase) {
  const s = snap();
  const seen = new Set();
  const g = s.g;
  const by = new Map(g.bubbles.map((b) => [b.id, b]));
  // задача стала «в работе» от команды какого-то чата (ответ записан, вопрос снят, вернули с Изнанки) — теперь она его
  for (const b of g.bubbles) if (b.status === 'working' && before.get(b.id) !== 'working') lastActor ? owner.set(b.id, lastActor) : owner.delete(b.id);
  for (const id of [...owner.keys()]) if (by.get(id)?.status !== 'working') owner.delete(id);
  const finished = (id) => !by.get(id) || by.get(id).status === 'done' || !!by.get(id).archived;
  const turns = L.claudeTurn(g, s.reports, s.comments, s.messages);
  const queue = L.queueOf(g, turns);
  const live = g.bubbles.filter((b) => !b.archived && b.status !== 'idea');
  const U = new Set();
  for (const b of live) {
    const asleep = L.asleep(b);
    const turn = turns.has(b.id);
    const oq = L.openQsOf(s.reports[b.id], s.comments, b.id, s.messages);
    const stop = ['new', 'waiting', 'blocked'].includes(b.status) ? L.userStopOf(g, b, turns) : null;
    // остановленную человеком («стоп», пауза) не ведёт и цепочка: ответ там её не сдвинет (пузырь logic-audit)
    const userNeeded = !turn && !asleep && (b.status === 'waiting' || b.status === 'blocked' || (b.status === 'new' && !!stop && !b.stopped));
    if (userNeeded) U.add(b.id);
    const card = L.turnCardOf(g, s.reports, s.comments, b, { turn, openQs: oq.shown, lang: 'ru', turns });
    const line = L.turnLineOf(g, b, { turn, turns, lang: 'ru', queue, openQs: b.status === 'waiting' || b.status === 'blocked' ? oq.shown.length : undefined, helpers: 0, brief: true });
    const ownOpen = openQs(s, b.id).filter((q) => !q.later);
    // 1. «ждёт тебя» — только с вопросом (или осознанно без кнопок) и словами «что нужно»
    if (b.status === 'waiting' && !b.reminded && !turn && !asleep && !(b.needs && (oq.open.length || b.noButtons))) report('waiting без вопроса или подписи', b.id, `needs=${JSON.stringify(b.needs ?? null)}, открытых вопросов ${oq.open.length}, noButtons=${!!b.noButtons}`, seen);
    if (b.status === 'blocked' && !b.needs) report('blocked без слов о деле', b.id, 'needs пуст', seen);
    // 2. «новая», пока его вопрос с кнопками открыт: экран пишет «в очереди», а от него нужен ответ.
    // («Готово» с вопросом — можно: работа сделана, вопрос — про дальнейшее, рядом «Принять».)
    if (b.status === 'new' && !asleep && !turn && oq.shown.some((q) => ownOpen.some((o) => o.id === q.id))) report(`${b.status} при открытом вопросе`, b.id, `вопросы: ${oq.shown.map((q) => q.id).join(', ')}; карточка «${card?.title}»`, seen);
    // 3. что нужно от пользователя — одинаково в карточке отчёта, в подписи под пузырём и в очереди
    if (['new', 'waiting', 'blocked'].includes(b.status) && !turn) {
      if ((card?.tone === 'you') !== userNeeded) report('карточка отчёта не о том, чей ход', b.id, `статус ${b.status}, нужен пользователь=${userNeeded}, карточка ${card?.tone}: «${card?.title}»`, seen);
      if (!asleep && (line?.who === 'you') !== userNeeded) report('подпись под пузырём не о том, чей ход', b.id, `статус ${b.status}, нужен пользователь=${userNeeded}, подпись ${line?.who}: «${line?.text}»`, seen);
    }
    const hint = L.statusHintOf(g, b, turns, 'ru');
    if ((b.status === 'waiting' || b.status === 'blocked') && /в отч[её]те/.test(hint) && !oq.open.length && b.needs) report('подсказка зовёт к вопросу, которого нет', b.id, `«${hint}», нужно: ${b.needs}`, seen);
    if (b.status === 'waiting' && b.noButtons && /войти|аккаунт|установить/i.test(b.needs ?? '')) report('«ждёт ответа» для дела', b.id, b.needs, seen);
    if (b.status === 'new' && userNeeded && /возьм[её]тся по очереди/.test(hint) && !/ответ/.test(hint)) report('подсказка статуса «возьмётся по очереди», а ждёт тебя', b.id, hint, seen);
    // «Сначала A, а она ждёт B»: B и правда за A по цепочке, и A — та, кого эта задача ждёт напрямую
    const via = /Сначала «(.+?)», а она ждёт «(.+?)»/.exec(card?.text ?? '');
    if (via) {
      const A = g.bubbles.find((x) => x.title === via[1]);
      const B = g.bubbles.find((x) => x.title === via[2]);
      const reach = (from, to, seenR = new Set()) => from.id === to.id || (!seenR.has(from.id) && (seenR.add(from.id), L.blockersOf(g, from).some((y) => reach(y, to, seenR))));
      if (!A || !B || !L.blockersOf(g, b).some((y) => y.id === A.id) || !reach(A, B) || L.blockersOf(g, b).some((y) => y.id === B.id)) report('«Сначала A, а она ждёт B» — неправда', b.id, card.text, seen);
    }
    if (queue.has(b.id) && userNeeded) report('в очереди, хотя ждёт пользователя', b.id, `№${queue.get(b.id).n}`, seen);
    // 4. закрытая зависимость не «ждёт»
    for (const t of [card?.title, card?.text, line?.text].filter(Boolean)) {
      const gone = g.bubbles.find((x) => x.id !== b.id && finished(x.id) && t.includes(`«${x.title}»`) && /жд[её]т|после|сначала/i.test(t));
      if (gone) report('ждёт закрытую задачу', b.id, `«${t}» — а «${gone.title}» ${gone.archived ? 'убрана' : 'готова'}`, seen);
    }
    // 5. заметка «жду твоего … в X» у новой задачи — значит, задача ждёт X: экран должен знать это из связи, а не из текста
    if (b.status === 'new' && phase === 'note' && b.id === noteOn) {
      // та же «новая» с новой заметкой пишется в историю записью note, а не status
      const last = [...(b.history ?? [])].reverse().find((h) => h.by === 'claude' && h.note && ((h.type === 'status' && h.to === 'new') || h.type === 'note'));
      const named = last?.by === 'claude' && last.note ? g.bubbles.find((x) => x.id !== b.id && !finished(x.id) && new RegExp(`(^|[^a-z0-9-])${x.id}($|[^a-z0-9-])`).test(last.note)) : null;
      if (named && !g.links.some((l) => l.kind === 'depends' && l.from === b.id && l.to === named.id)) report('заметка «жду X» без связи', b.id, `«${last.note}», а экран: «${card?.title}»`, seen);
      // «ждёт отзывов» — его отзывов: «новая» с такой заметкой и без связи показала бы «в очереди» (находка S6)
      if (/отзыв|одобрени/.test(last?.note ?? '') && !L.blockersOf(g, b).length) report('«новая» ждёт отзывов пользователя', b.id, `«${last.note}», а экран: «${card?.title}»`, seen);
    }
  }
  // очередь — только новые, и только то, что Claude правда возьмёт
  cover.waiting += live.some((b) => b.status === 'waiting') ? 1 : 0;
  cover.blocked += live.some((b) => b.status === 'blocked') ? 1 : 0;
  cover.chainYou += live.some((b) => b.status === 'new' && U.has(b.id)) ? 1 : 0;
  cover.turnYou += turns.size ? 1 : 0;
  cover.queueWaits += [...queue.values()].some((q) => q.waits.length) ? 1 : 0;
  cover.asleep += live.some((b) => L.asleep(b)) ? 1 : 0;
  cover.reminded += live.some((b) => b.reminded) ? 1 : 0;
  cover.sideChats += read(F.chats, []).length ? 1 : 0;
  cover.helpers += read(F.helpers, []).length ? 1 : 0;
  if (phase === 'end') cover.turnEnds++;
  for (const [id, q] of queue) {
    if (by.get(id)?.status !== 'new') report('в очереди не новая', id, by.get(id)?.status, seen);
    for (const w of q.waits) if (finished(w)) report('в очереди ждёт закрытую', id, w, seen);
  }
  // 6. цикл зависимостей не вешает очередь: что-то из очереди Claude может взять
  if (queue.size) {
    // стоит — когда каждая задача очереди ждёт только задачи из той же очереди (круг); ждать работу, сон до срока или другой чат — не круг
    const free = [...queue].some(([, q]) => !q.waits.length || q.waits.some((w) => !queue.has(w)));
    if (!free) report('очередь стоит', null, [...queue].map(([id, q]) => `${id}←${q.waits.join(',')}`).join(' '), seen);
  }
  // чужая работа переживает конец хода и «стоп» другого чата (находка S1)
  for (const id of foreignBefore) if (by.get(id) && !by.get(id).archived && by.get(id).status !== 'working') report('конец хода сбросил чужую работу', id, `ход кончал ${trail.at(-1)}, а задачу вёл ${foreignOwner.get(id)} — стала «${by.get(id).status}»`, seen);
  // 7. к концу хода «в работе» — только то, над чем трудится помощник или отдельный чат
  if (phase === 'end') {
    const helping = new Set([
      ...read(F.helpers, []).filter((h) => h?.bubble && fresh(h.at, 3600e3)).map((h) => h.bubble),
      ...Object.values(read(F.now, {})?.helpers ?? {}).filter((h) => h?.bubble && fresh(h.at, 15 * 60e3)).map((h) => h.bubble),
      ...read(F.chats, []).map((c) => c.bubble),
      ...read(F.sidechats, []).filter((c) => fresh(c.since, 15 * 60e3)).map((c) => c.bubble),
    ]);
    // задачу ведёт другой чат (он недавно ею двигал) — не этот конец хода
    for (const b of live) if (b.status === 'working' && !b.autopilot?.on && !helping.has(b.id) && !(owner.get(b.id) && owner.get(b.id) !== endBy)) report('в работе после конца хода', b.id, `ни помощника, ни отдельного чата (кончил ход ${endBy})`, seen);
    const chk = cli(['check']);
    if (!chk.ok) report('данные не проходят проверку', null, chk.out.split('\n').slice(0, 4).join(' / '), seen);
  }
  if (phase && phase.side) {
    const b = by.get(phase.side);
    // его помощник ещё трудится над задачей — «в работе» по праву, как у главного чата (решение 354)
    const helped = [...read(F.helpers, []).filter((h) => h?.bubble && fresh(h.at, 3600e3)).map((h) => h.bubble), ...Object.entries(read(F.now, {})?.helpers ?? {}).filter(([k, h]) => k !== `chat:${phase.sid}` && h?.bubble && fresh(h.at, 15 * 60e3)).map(([, h]) => h.bubble)].includes(b?.id);
    if (phase.second && b && !b.archived && b.status === 'working' && !helped && read(F.chats, []).some((c) => c.bubble === b.id && c.session === phase.sid)) report('отдельный чат кончил ход, а задача в работе', b.id, '', seen);
  }
  // 8. сводка Claude и экран говорят одно и то же
  const p = cli(['prime', '--json']);
  let cliv = null;
  try {
    cliv = JSON.parse(p.out.split('\n').at(-1));
  } catch {
    report('сводка не читается', null, p.out.slice(0, 200), seen);
  }
  if (cliv) {
    const uiQ = [...queue].sort((a, b) => a[1].n - b[1].n).map(([id]) => id);
    // побудка (находка S5): сторож будит на первую задачу очереди, которую можно начать; дождалась зависимости — будит на неё
    // ждёт внешнего (статус new с заметкой Claude, пузырь side-chat-many) — сторож к ней не зовёт: её разбудит само задание
    const extW = (id) => { const w = g.bubbles.find((b) => b.id === id)?.waitsFor; return !!w?.why && Date.now() - +new Date(w.at) < 6 * 3600e3; };
    const free = [...queue].sort((a, b) => a[1].n - b[1].n).find(([id, q]) => !q.waits.length && !extW(id))?.[0] ?? null;
    if ((cliv.nudge ?? null) !== free) report('побудка не о той задаче', cliv.nudge, `сторож разбудит на ${cliv.nudge}, а первая свободная в очереди ${free}`, seen);
    // задача, чьи зависимости все закрыты, — в очереди без «ждёт», если от пользователя ничего не нужно
    for (const b of live) if (b.status === 'new' && !L.asleep(b) && !U.has(b.id) && !L.offQueueOf(g, b) && L.blockersOf(g, b).length === 0 && g.links.some((l) => l.kind === 'depends' && l.from === b.id) && !queue.has(b.id)) report('дождалась зависимости, а не в очереди', b.id, '', seen);
    if (!same(uiQ, cliv.queue.map((x) => x.id))) report('очередь: экран ≠ сводка', null, `экран ${uiQ.join(',')} | сводка ${cliv.queue.map((x) => x.id).join(',')}`, seen);
    for (const x of cliv.queue) if (queue.has(x.id) && !setEq(queue.get(x.id).waits, x.waits)) report('очередь: «ждёт» экран ≠ сводка', x.id, `${queue.get(x.id).waits} | ${x.waits}`, seen);
    const parked = live.filter((b) => b.status === 'new' && !b.stopped && !L.asleep(b) && L.userStopOf(g, b, turns)).map((b) => b.id);
    if (!setEq(parked, cliv.parked.map((x) => x.id))) report('«не в очереди, ждёт тебя»: экран ≠ сводка', null, `экран ${parked} | сводка ${cliv.parked.map((x) => x.id)}`, seen);
    const ask = L.guideQueue(g, s.reports, s.comments, null).filter((x) => x.why === 'answer').map((x) => x.bubble.id);
    if (!setEq(ask, cliv.waiting)) report('«ждёт тебя N»: экран ≠ сводка', null, `экран ${ask.length} (${ask}) | сводка ${cliv.waiting.length} (${cliv.waiting})`, seen);
    const youNow = live.filter((b) => (b.status === 'waiting' || b.status === 'blocked') && U.has(b.id)).map((b) => b.id);
    if (!setEq(youNow, ask)) report('счётчик «ждут тебя» ≠ карточкам', null, `карточки ${youNow} | счётчик ${ask}`, seen);
    for (const c of s.comments.filter((c) => c.author === 'user' && !c.read && !c.answerTo)) {
      const b = by.get(c.bubbleId);
      if (b && !b.archived && b.status !== 'working' && !turns.has(b.id)) report('непрочитанные слова, а экран не «ты ответил»', b.id, c.id, seen);
    }
    for (const b of live.filter((b) => b.status === 'new' && U.has(b.id))) {
      const stop = L.userStopOf(g, b, turns);
      // X, которую ты сам отложил до срока, не в «ждут тебя» до срока — карточка говорит, что она отложена
      if (stop && !ask.includes(stop.id) && !(L.asleep(stop) && /отложил/.test(L.turnCardOf(g, s.reports, s.comments, b, { turn: false, openQs: [], lang: 'ru', turns })?.text ?? ''))) report('«ждёт твоего ответа в X», а X не среди «ждут тебя»', b.id, stop.id, seen);
    }
    for (const id of cliv.answered) if (!turns.has(id)) report('«ответил на все» в сводке, а экран не «ты ответил»', id, '', seen);
    const ready = [...queue].filter(([, q]) => !q.waits.length).map(([id]) => id);
    if (!setEq(ready, cliv.ready.filter((id) => queue.has(id) || !L.userStopOf(g, by.get(id), turns)))) report('«можно брать»: экран ≠ сводка', null, `экран ${ready} | сводка ${cliv.ready}`, seen);
  }
  for (const k of [...active.keys()]) if (!seen.has(k)) active.delete(k);
}

/* ───────────── прогон ───────────── */
let turns = 0;
let noteOn = null;
for (step = 1; step <= STEPS; step++) {
  const s = snap();
  const live = s.g.bubbles.filter((b) => !b.archived);
  const b = live.length ? pick(live) : null;
  const [, name, make] = chooseAction();
  const act = make(s, b);
  if (!act) {
    step--;
    continue;
  }
  let phase = null;
  noteOn = name === 'status-new-note' ? act[1] : null;
  if (noteOn) phase = 'note';
  foreignBefore = [];
  before = new Map(s.g.bubbles.map((x) => [x.id, x.status]));
  lastActor = Array.isArray(act) ? MAIN : act.ui ? null : (act.sid ?? MAIN);
  const tally = (ok) => ((acts[name] ??= { ok: 0, no: 0 })[ok ? 'ok' : 'no']++);
  if (Array.isArray(act)) {
    const r = cli(act);
    tally(r.ok);
    if (r.ok && (act[0] === 'begin' || (act[0] === 'status' && act[2] === 'working'))) owner.set(act[1], MAIN);
    // отклонённая команда заметку не записала — сверять нечего (иначе прочтём прежнюю)
    if (!r.ok && noteOn) noteOn = phase = null;
    trail.push(`${label(act)}${r.ok ? '' : ' ✗'}`);
  } else if (act.ui) {
    act.ui();
    tally(true);
    trail.push(act.label);
  } else {
    const actor = act.sid ?? MAIN;
    foreignBefore = [];
    foreignOwner = new Map();
    if (act.turn)
      for (const x of s.g.bubbles) if (!x.archived && x.status === 'working' && owner.get(x.id) && owner.get(x.id) !== actor) (foreignBefore.push(x.id), foreignOwner.set(x.id, owner.get(x.id)));
    const r = cli(act.cli, { input: act.input, sid: act.sid });
    if (r.ok && (act.cli[0] === 'begin' || (act.cli[0] === 'status' && act.cli[2] === 'working'))) owner.set(act.cli[1], actor);
    tally(r.ok);
    trail.push(`${act.sid && act.sid !== MAIN ? `[${act.sid}] ` : ''}${act.cli.join(' ')}${act.input && /stop_hook_active":true/.test(act.input) ? ' (второй)' : ''}${r.ok ? '' : ' ✗'}`);
    if (act.turn === 'start') turnOpen = true;
    // конец хода — любой второй stop-check и «стоп»: хук зовёт их только в конце хода
    if (act.turn === 'end') {
      phase = 'end';
      endBy = MAIN;
      turnOpen = false;
      turns++;
    }
    // ход незаписанного чата кончился (второй stop-check или «стоп») — та же проверка конца хода, только от его имени
    if (act.turn === 'other' && (/stop_hook_active":true/.test(act.input) || act.cli[0] === 'interrupt')) {
      phase = 'end';
      endBy = OTHER;
    }
    if (act.side) phase = { side: act.side, sid: act.sid, second: /stop_hook_active":true/.test(act.input) };
    if (act.helperFor && r.ok) {
      const h = read(F.helpers, []).find((x) => x.id === act.helperFor.id);
      if (h?.bubble !== act.helperFor.bubble) violations.push({ seed: SEED, step, inv: 'помощник не на своём пузыре', detail: `${act.helperFor.bubble}: помощник «${h?.title}» висит на ${h?.bubble}`, trail: trail.slice(-8) });
    }
  }
  if (trail.length > 40) trail.splice(0, trail.length - 40);
  try {
    inspect(phase);
  } catch (e) {
    violations.push({ seed: SEED, step, inv: 'проверка упала', detail: String(e.stack).slice(0, 400), trail: trail.slice(-8) });
  }
  if (VERBOSE && step % 100 === 0) console.error(`seed ${SEED}: шаг ${step}, нарушений ${violations.length}`);
}
if (!flag('keep')) fs.rmSync(TMP, { recursive: true, force: true });
else console.error(`данные: ${DATA}`);
console.log(JSON.stringify({ seed: SEED, steps: STEPS, turns, cmds, violations, cover, acts }));
