/**
 * Правила пользователя, железные правила и проверки хука перед шагом (корзина, данные руками, опасные команды).
 * Часть screen.mjs (разрезан 20.12.2026, шаг 6 главного ремонта): точка входа — screen/tools/screen.mjs.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { DATA, F, ROOT, RULES, RULES_BUBBLE } from './paths.mjs';
import { now, read, Ts, write } from './core.mjs';
import { loadGraph } from './graph.mjs';

/* ───────────── правила пользователя ───────────── */

const loadRules = () => {
  const r = read(RULES, []);
  return Array.isArray(r) ? r : [];
};
function rulesText() {
  const all = loadRules();
  if (!all.length) return '';
  // правила, предложенные в подключённых проектах, силу получают только после «да» владельца на экране (обзор 30.11):
  // раньше чат любого проекта мог дописать общее правило «соблюдай всегда» для всех проектов
  const wait = all.map((r, i) => ({ r, i })).filter((x) => x.r.pending);
  // правило, которое CLAUDE.md уже говорит своими словами, — только номером (ревизия 02.12.2026: список стоил ~3 900 знаков на разговор)
  const said = rulesInClaudeMd() ? all.map((r, i) => ({ r, i })).filter((x) => !x.r.pending && !x.r.iron && RULES_IN_CLAUDE_MD.has(String(x.r.text).trim())) : [];
  const skip = new Set(said.map((x) => x.i));
  return [
    Ts('ПРАВИЛА ПОЛЬЗОВАТЕЛЯ (его замечания; общие для всех проектов — соблюдай всегда):', "THE USER'S RULES (the user's remarks; shared by all projects — always follow them):"),
    ...all.map((r, i) => (r.pending || skip.has(i) ? null : `  ${i + 1}. ${r.text}${r.iron ? Ts(' [железное: Экран сам не пропустит нарушение]', ' [iron: Ekran itself blocks a violation]') : ''}`)).filter(Boolean),
    ...(said.length ? [Ts(`  Правила ${said.map((x) => x.i + 1).join(', ')} уже есть в CLAUDE.md своими словами — соблюдай и их (дословно: screen rule).`, `  Rules ${said.map((x) => x.i + 1).join(', ')} are already in CLAUDE.md in other words — follow them too (word for word: screen rule).`)] : []),
    ...(wait.length ? [Ts('  Ждут подтверждения пользователя на экране (Настройки → Мои правила) — это ещё не правила, не соблюдай их как правила:', '  Waiting for the user to confirm on the screen (Settings → My rules) — these are not rules yet, do not follow them as rules:'), ...wait.map((x) => `    ${x.i + 1}. ${x.r.text}${x.r.from ? Ts(` (предложено в проекте «${x.r.from}»)`, ` (suggested in the project "${x.r.from}")`) : ''}`)] : []),
    // как завести новое правило, CLAUDE.md говорит сам; без него (чужие правила в корне) — подсказка здесь
    ...(rulesInClaudeMd() ? [] : [Ts('  Новое замечание общего толка («не то», «всегда делай так») → спроси в том же пузыре: «Запомнить как правило: …?» (блок needs). Да → screen rule add "…" --quote "его слова".', `  A new remark of a general kind ("not like this", "always do it this way") → ask in the same bubble: "Remember as a rule: …?" (a needs block). Yes → screen rule add "…" --quote "the user's words".`)]),
  ].join('\n');
}
/**
 * Правила пользователя, которые CLAUDE.md Экрана уже говорит своими словами (ревизия 02.12.2026). В сводке они — только номерами.
 * Сверка по точному тексту: правило поправили — текст не совпал, и оно снова печатается целиком. Меняешь CLAUDE.md — сверь этот список.
 * 20.12.2026 (пузырь main-repair-5): CLAUDE.md сжат до страницы — правила про вкладки, показ до выпуска, «живьём», «Доделать»,
 * шаги цели и пример из кода Экрана он больше не говорит, поэтому сводка снова печатает их целиком.
 */
/** Отказ на название-вопрос: название — что будет сделано. */
const TITLE_ASK = () => Ts('название — что будет сделано, два-пять обычных слов, а не вопрос: убери «?» («Почему падает сборка?» → «Причина падения сборки»)', 'a title is what will be done, two to five ordinary words, not a question: drop the "?" ("Why does the build fail?" → "Cause of the build failure")');
const RULES_IN_CLAUDE_MD = new Set([
  'Отвечать коротко: на Экране — ответ одной фразой и до трёх пунктов; в чате — одна строка со ссылкой',
  'Писать простыми словами, без своих терминов.',
  'Не пересказывать мою речь и не подражать ей.',
  'Каждая просьба и каждый вопрос — пузырь.',
  'Объяснять рисунком — своим под каждую задачу, нарисованным кодом.',
  'Старое в отчёте не переписывать. Новое дописывать на место.',
  'В чужих проектах ничего не менять без моего слова.',
  'В Идеи ничего не уходит само. Всё сначала на граф; в Идеи — только моим словом или кнопкой',
  'Пишет, выделив что-то в пузыре, — это комментарий к нему. Новый пузырь не создавать.',
  'Вопросы — только в пузыре (needs); в чате не повторять, кроме тех, что Экран задать не может',
  'Название пузыря — суть в нескольких словах. Главная фраза отчёта его не повторяет, а продолжает и поясняет.',
  'Где есть Экран, главное — в пузырях; в чате одна строка и ссылка, остальное — то, чего Экран не умеет',
]);
/** В корне лежат правила самого Экрана (а не чужие): их чат прочёл в начале разговора. */
function rulesInClaudeMd() {
  try {
    return /^# (Экран Claude — как работать|Ekran — how to work)/m.test(fs.readFileSync(path.join(ROOT, 'CLAUDE.md'), 'utf8'));
  } catch {
    return false;
  }
}
/** Список правил пользователь видит в настройках экрана. Пузырь «Мои правила» (был один день) убираем, если остался. */
function syncRulesBubble() {
  if (!fs.existsSync(F.graph)) return;
  const g = loadGraph();
  const b = g.bubbles.find((x) => x.id === RULES_BUBBLE && !x.archived);
  if (b) {
    const at = now();
    b.archived = { at, by: 'claude', reason: 'Правила переехали в настройки' };
    b.history.push({ at, type: 'archived', by: 'claude', note: 'Правила переехали в настройки' });
  }
  // запись в граф дёргает открытый экран — он перечитает список правил
  g.updatedAt = now();
  write(F.graph, g);
}

/* ───────────── железные правила (решение 304) ─────────────
   Правило, которое видно по тексту, можно сделать «железным»: тогда его соблюдает не память Claude, а сам Экран — как плагин
   hookify. Нарушение не проходит в отчёт, название, описание и комментарий (команды Экрана), а правка файла интерфейса
   с нарушением отклоняется ещё до записи (хук перед действием, тот же, что пишет строку «что делается сейчас»).
   У правила поле iron: { pattern — регулярное выражение, where — ['report', 'code'], say — что сделать вместо }. */
const IRON_WHERE = ['report', 'code'];
/** Файлы интерфейса: правка в них проверяется. Комментарии в коде не проверяются — их человек не видит. */
const IRON_CODE_EXT = /\.(tsx|jsx|ts|js|mjs|cjs|html|css|vue|svelte|astro)$/i;
// пробы и самопроверка — не интерфейс: названия проб видит только терминал, а образцы нарушений в них и есть суть проверки
// (пузырь patch-hunt: правило 36 не давало дописать пробу самого правила 36)
const IRON_TESTS = /(^|\/)(selftest|smoke)\.mjs$|\.(test|spec)\.[cm]?[jt]sx?$|(^|\/)(__tests__|tests?)\//i;
const IRON_CODE = { test: (f) => IRON_CODE_EXT.test(String(f)) && !IRON_TESTS.test(String(f)) };
const ironRe = (pattern) => {
  try {
    return new RegExp(pattern, 'gu');
  } catch {
    return null;
  }
};
const ironRules = () =>
  loadRules()
    .map((r, i) => ({ r, n: i + 1, re: !r.pending && r.iron?.pattern ? ironRe(r.iron.pattern) : null }))
    .filter((x) => x.re);
const ironCount = (re, s) => (String(s ?? '').match(re) ?? []).length;
/** Видимый текст рисунка: без тегов, стилей и скриптов; «&middot;» — та же точка. */
const ironHtml = (s) =>
  String(s ?? '')
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&middot;|&#183;|&#xb7;/gi, '·')
    .replace(/&nbsp;/gi, ' ');
/** Код без комментариев (грубо, но с запасом: «//» после двоеточия — это адрес, а не комментарий). */
const ironCode = (s) =>
  String(s ?? '')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:\\'"`])\/\/[^\n]*/g, '$1')
    .replace(/&middot;|&#183;|&#xb7;|\\u00b7/gi, '·');
const ironSample = (re, s) => {
  re.lastIndex = 0;
  const m = re.exec(String(s ?? ''));
  re.lastIndex = 0;
  if (!m) return '';
  const t = String(s);
  return t.slice(Math.max(0, m.index - 18), m.index + m[0].length + 18).replace(/\s+/g, ' ').trim();
};
const ironLine = (x, sample) =>
  Ts(
    `железное правило №${x.n} «${x.r.text}»${sample ? `: «…${sample}…»` : ''}${x.r.iron.say ? ` — ${x.r.iron.say}` : ''}`,
    `iron rule #${x.n} "${x.r.text}"${sample ? `: "…${sample}…"` : ''}${x.r.iron.say ? ` — ${x.r.iron.say}` : ''}`,
  );
/** Нарушения железных правил в текстах (where — 'report' или 'code'). */
function ironProblems(texts, where = 'report') {
  const out = [];
  for (const x of ironRules()) {
    if (!(x.r.iron.where ?? IRON_WHERE).includes(where)) continue;
    const hit = texts.find((s) => ironCount(x.re, s) > 0);
    if (hit != null) out.push(ironLine(x, ironSample(x.re, hit)));
  }
  return out;
}
/** Строки части отчёта, которые видит человек (без служебных полей), и видимый текст её рисунка. */
const IRON_SKIP = new Set(['id', 'type', 'src', 'poster', 'under', 'after', 'role', 'layout', 'level', 'href', 'url', 'ask', 'quote', 'kind', 'form', 'bubbleId']);
function ironBlockTexts(b) {
  const out = [];
  const walk = (v, k) => {
    if (IRON_SKIP.has(k)) return;
    if (typeof v === 'string') out.push(v);
    else if (Array.isArray(v)) v.forEach((x) => walk(x, ''));
    else if (v && typeof v === 'object') for (const [kk, vv] of Object.entries(v)) walk(vv, kk);
  };
  walk(b, '');
  if (b?.type === 'art' && typeof b.src === 'string' && /\.(html?|svg)$/i.test(b.src)) {
    try {
      out.push(ironHtml(fs.readFileSync(path.join(F.media, b.src), 'utf8')));
    } catch {
      /* рисунка нет — об этом скажет проверка отчёта */
    }
  }
  return out;
}
/** Хук перед действием: правка файла интерфейса, которая добавляет нарушение железного правила, не проходит.
    Считается прибавка: в файле, где «·» уже стояла, правка рядом не блокируется — блокируется только новое. */
function ironGate(ev) {
  const rules = ironRules().filter((x) => (x.r.iron.where ?? IRON_WHERE).includes('code'));
  if (!rules.length) return '';
  const tool = String(ev?.tool_name ?? '');
  const inp = ev?.tool_input ?? {};
  const file = String(inp.file_path ?? inp.path ?? '');
  const pairs = []; // [было, стало]
  if (tool === 'Write' && IRON_CODE.test(file)) {
    let old = '';
    try {
      old = fs.readFileSync(path.resolve(String(ev.cwd ?? ROOT), file), 'utf8');
    } catch {
      old = '';
    }
    pairs.push([ironCode(old), ironCode(inp.content)]);
  } else if (tool === 'Edit' && IRON_CODE.test(file)) pairs.push([ironCode(inp.old_string), ironCode(inp.new_string)]);
  else if (tool === 'MultiEdit' && IRON_CODE.test(file)) for (const e of inp.edits ?? []) pairs.push([ironCode(e.old_string), ironCode(e.new_string)]);
  else if (tool === 'Bash') {
    // запись в файл командой (sed -i, перенаправление, heredoc, tee) — тот же обход, что и правка; сообщение коммита — не интерфейс
    // (поиск «grep "·" … 2>&1» ничего не пишет — его не трогаем)
    const c = String(inp.command ?? '');
    const w = c.replace(/\d*>&\d|&>\s*\/dev\/null|\d*>\s*\/dev\/null/g, ' ');
    if (/\bgit\s+commit\b/.test(c) || !/(>|\btee\b|\bsed\s+-i|\bperl\s+-[a-z]*i|<<|writeFile)/.test(w)) return '';
    // данные, а не текст: ответ приложения Claude для «Мой Claude» (названия окон лимитов с точкой-разделителем) правило
    // не касается; и команда, которая не пишет в файл интерфейса (вызов самой программы Экрана не в счёт), тоже (02.12.2026)
    if (/\bclaude-usage\b/.test(c)) return '';
    if (!/\.(tsx|jsx|ts|js|cjs|html|css|vue|svelte|astro)\b/i.test(c.replace(/[\w./-]*screen(?:\.mjs|\/tools\/[\w.-]+\.mjs)/g, ' '))) return '';
    // куда команда пишет: если все цели известны и ни одна не файл интерфейса (пробы, скрипты, данные) — правило не касается
    // (пузырь patch-hunt: правка самопроверки с этим знаком в названии пробы отклонялась, потому что в тексте упоминался .tsx)
    {
      const UI = { test: (f) => IRON_CODE.test(f) };
      const targets = [
        ...[...c.matchAll(/(?:^|[^<>&\d])>>?\s*(['"]?)([^\s'";&|]+)\1/g)].map((m) => m[2]),
        ...[...c.matchAll(/\btee\s+(?:-a\s+)?(['"]?)([^\s'";&|]+)\1/g)].map((m) => m[2]),
        ...[...c.matchAll(/\bopen\(\s*(['"])([^'"]+)\1\s*,\s*['"][wa]/g)].map((m) => m[2]),
        ...[...c.matchAll(/^\s*p\s*=\s*(['"])([^'"]+)\1/gm)].map((m) => m[2]),
      ].filter((x) => x && !/^\/dev\//.test(x));
      const viaSed = /\bsed\s+-i|\bperl\s+-[a-z]*i|writeFile/.test(c);
      if (targets.length && !viaSed && !targets.some((x) => UI.test(x))) return '';
    }
    // образец поиска (grep "·" …) — не текст, который попадёт на экран: та же команда может и писать файл, но искомое
    // в счёт не идёт (пузырь patch-hunt: правило 36 остановило команду, которая искала точку, чтобы её убрать)
    pairs.push(['', c.replace(/\b(?:grep|egrep|fgrep|rg|ag)\b[^|;&\n]*/g, ' ')]);
  }
  if (!pairs.length) return '';
  const bad = rules.filter((x) => pairs.some(([a, b]) => ironCount(x.re, b) > ironCount(x.re, a)));
  if (!bad.length) return '';
  const sample = (x) => ironSample(x.re, pairs.map(([, b]) => b).find((b) => ironCount(x.re, b)) ?? '');
  return Ts(
    `Экран не пропустил правку: ${bad.map((x) => ironLine(x, sample(x))).join('; ')}. Это железное правило пользователя — исправь текст и повтори.`,
    `Ekran blocked the edit: ${bad.map((x) => ironLine(x, sample(x))).join('; ')}. This is the user's iron rule — fix the text and try again.`,
  );
}

/* ───────────── уборка по маске вне проекта (журнал «убрал чужие файлы», проект с роликами, 19.12.2026) ─────────────
   «Приберись на столе, забери свои медиа, лишнее в корзину» → чат спросил про остаток, он нажал «Всё в Корзину», и чат
   убрал весь рабочий стол циклом «for f in *» — вместе с его рендерами и чужими папками. «Всё» в ответе — это всё из списка
   чата, а не вся папка. Хук перед действием не пропускает удаление по маске в папке вне проекта: только списком по именам. */
const TRASH_ACT = /(?:^|[\s;&|(])(?:rm|trash|unlink|rmdir)\s|\.Trash\b|\bmove_to_trash\b|send2trash|-delete\b|-exec\s+rm\b|\bdelete\s+(?:every|file|POSIX)/;
/** Где убирать по маске можно: в проекте, в рабочей папке чата и во временных папках — но не в остальной домашней. */
function trashSafe(ev) {
  const real = (r) => {
    const out = [path.resolve(r)];
    try {
      out.push(fs.realpathSync(r));
    } catch {
      /* нет такой папки — хватит пути как есть */
    }
    return out;
  };
  const att = read(path.join(DATA, 'attached.json'), null);
  const home = path.resolve(os.homedir());
  const own = [att?.project, ev?.cwd, ROOT].filter((x) => typeof x === 'string' && x).flatMap(real).filter((r) => r !== home && r !== '/');
  const tmp = [os.tmpdir(), '/tmp', '/private/tmp', '/private/var/folders', '/var/folders'].flatMap(real);
  const under = (d, list) => list.some((r) => d === r || d.startsWith(r + path.sep));
  // папка пользователя — не «проект», даже если чат открыт в ней: Рабочий стол и Загрузки по маске не метут
  return (d) => under(d, own) || (!under(d, [home]) && under(d, tmp));
}
/** Путь из команды: ~ и $HOME раскрыты, кавычки сняты; неизвестная переменная — null (не судим). */
function trashPath(p, cwd) {
  let s = String(p ?? '').trim().replace(/^(['"])(.*)\1$/, '$2').replace(/["']/g, '');
  if (!s) return null;
  s = s.replace(/^~(?=\/|$)/, os.homedir()).replace(/^\$\{?HOME\}?(?=\/|$)/, os.homedir());
  if (/\$/.test(s)) return null;
  return path.resolve(cwd, s);
}
/** Хук перед действием: команда убирает (rm, в Корзину, find -delete) по маске в папке вне проекта → причина отказа, иначе ''. */
function trashGate(ev) {
  if (String(ev?.tool_name ?? '') !== 'Bash' || process.env.SCREEN_TRASH_GATE === '0') return '';
  const c = String(ev?.tool_input?.command ?? '');
  if (!TRASH_ACT.test(c)) return '';
  const home = os.homedir();
  let cwd = String(ev?.cwd || process.cwd());
  // где стоит маска: идём по команде слева направо и помним, куда перешёл cd
  const spots = [];
  const re = /(?:^|[;&|\n(]\s*|\bthen\s+|\bdo\s+)cd\s+("[^"]+"|'[^']+'|[^\s;&|)]+)|\bfor\s+\w+\s+in\s+([^;\n]*?)(?=;|\n|\bdo\b)|\bfind\s+("[^"]+"|'[^']+'|[^\s;&|-][^\s;&|]*)[^;\n|]*?(?:-delete\b|-exec\s+rm\b)|(?:^|[\s;&|(])(?:rm|trash|mv)\s+((?:[^;&|\n]*?))(?=$|[;&|\n])/g;
  for (const m of c.matchAll(re)) {
    if (m[1]) {
      const to = trashPath(m[1], cwd);
      if (to) cwd = to;
      continue;
    }
    const globs = (m[2] ?? m[4] ?? '').split(/\s+/).filter((w) => /[*?]/.test(w) && !/^-/.test(w));
    if (m[3]) {
      const d = trashPath(m[3], cwd);
      if (d) spots.push({ dir: d, what: `find ${m[3]} … -delete` });
      continue;
    }
    // цикл по маске — уборка, только если внутри цикла что-то убирают (кадры со стола для просмотра — не уборка)
    if (m[2] != null) {
      const from = m.index + m[0].length;
      const end = c.indexOf('done', from);
      if (!TRASH_ACT.test(c.slice(from, end < 0 ? undefined : end))) continue;
    }
    // mv по маске — уборка, только если кладёт в Корзину
    if (m[4] != null && /^\s*mv\b/.test(m[0].replace(/^[\s;&|(]/, '')) && !/\.Trash\b/.test(m[4])) continue;
    for (const gl of globs) {
      const full = trashPath(gl, cwd);
      if (!full) continue;
      const dir = /[*?]/.test(path.basename(full)) ? path.dirname(full) : full;
      if (/[*?]/.test(dir)) continue;
      spots.push({ dir, what: gl });
    }
  }
  const inside = trashSafe(ev);
  const bad = spots.find((s) => !inside(s.dir));
  if (!bad) return '';
  const where = bad.dir.startsWith(home) ? '~' + bad.dir.slice(home.length) : bad.dir;
  return Ts(
    `Экран не пропустил: команда убирает файлы по маске «${bad.what}» в папке вне проекта (${where}). Там лежат и чужие файлы: «всё» в его ответе — это всё из твоего списка, а не вся папка (журнал: «убрал чужие файлы»). Убери только то, что ты опознал как файлы этой задачи, — списком по именам.`,
    `Ekran blocked it: the command removes files by the mask "${bad.what}" in a folder outside the project (${where}). Other people's files are there too: "all" in the user's answer means all from your list, not the whole folder (log: "removed other files"). Remove only what you identified as this task's files — as a list of names.`,
  );
}

/* ───────────── правила CLAUDE.md, которые держит хук (пузырь main-repair-5, решение 367) ─────────────
   CLAUDE.md сжат до страницы: то, что видно по самому действию, проверяет хук перед действием, а не память Claude. */

/** «Данные меняются только командами»: правка файлов данных (JSON) руками — Edit / Write или перенаправлением в Bash — не проходит.
 *  Картинки и сценки в media/ Claude пишет сам — их хук пропускает. */
function dataGate(ev) {
  if (process.env.SCREEN_DATA_GATE === '0') return '';
  const tool = String(ev?.tool_name ?? '');
  const cwd = String(ev?.cwd || process.cwd());
  const inData = (raw) => {
    const full = path.resolve(cwd, String(raw).replace(/^["']|["']$/g, '').replace(/^~(?=\/)/, os.homedir()));
    const rel = path.relative(DATA, full);
    return rel && !rel.startsWith('..') && !path.isAbsolute(rel) && rel.split(path.sep)[0] !== 'media' && /\.json$/i.test(rel) ? rel : '';
  };
  let rel = '';
  if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(tool)) rel = inData(ev?.tool_input?.file_path ?? ev?.tool_input?.notebook_path ?? '');
  else if (tool === 'Bash') {
    // запись перенаправлением, tee и sed -i — по пути файла после них
    const c = String(ev?.tool_input?.command ?? '');
    for (const m of c.matchAll(/(?:>>?|\btee(?:\s+-a)?|\bsed\s+-i(?:\s*''|\s*"")?(?:\s+-e)?\s+(?:'[^']*'|"[^"]*"|\S+))\s*("[^"]+"|'[^']+'|[^\s;&|)]+)/g)) {
      rel = inData(m[1]);
      if (rel) break;
    }
  }
  if (!rel) return '';
  return Ts(
    `Экран не пропустил: ${rel} — данные Экрана, руками их не правят. Нужная команда — в screen help; данные повреждены — screen doctor.`,
    `Ekran blocked it: ${rel} is Ekran data and is not edited by hand. The right command is in screen help; damaged data — screen doctor.`,
  );
}

/** Что делается только по прямому слову пользователя: хук спрашивает его окном разрешения (permissionDecision «ask»). */
const ASK_ACT = /(?:^|[;&|\n(]\s*|\b(?:then|do)\s+)(?:git\s+(?:-C\s+(?:"[^"]*"|'[^']*'|\S+)\s+)?(push|clean|reset)\b([^;&|\n]*)|(?:node\s+(?:"[^"]*screen\.mjs"|'[^']*screen\.mjs'|\S*screen\.mjs)|npm\s+run\s+s\s+--|ekran-[\w.-]+)\s+(attach|detach|update)\b)/g;
function askGate(ev) {
  if (String(ev?.tool_name ?? '') !== 'Bash' || process.env.SCREEN_ASK_GATE === '0') return '';
  const c = String(ev?.tool_input?.command ?? '');
  for (const m of c.matchAll(ASK_ACT)) {
    const what = m[1] === 'reset' ? (/--hard\b/.test(m[2]) ? 'git reset --hard' : '') : m[1] ? `git ${m[1]}` : `screen ${m[3]}`;
    if (what)
      return Ts(
        `${what} — только по прямому слову пользователя (правило Экрана). Разрешить?`,
        `${what} — only at the user's direct word (an Ekran rule). Allow it?`,
      );
  }
  return '';
}
export {
  loadRules,
  rulesText,
  TITLE_ASK,
  RULES_IN_CLAUDE_MD,
  rulesInClaudeMd,
  syncRulesBubble,
  IRON_WHERE,
  IRON_CODE_EXT,
  IRON_TESTS,
  IRON_CODE,
  ironRe,
  ironRules,
  ironCount,
  ironHtml,
  ironCode,
  ironSample,
  ironLine,
  ironProblems,
  IRON_SKIP,
  ironBlockTexts,
  ironGate,
  TRASH_ACT,
  trashSafe,
  trashPath,
  trashGate,
  dataGate,
  ASK_ACT,
  askGate,
};
