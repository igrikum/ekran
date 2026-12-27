/**
 * Сколько лимитов Claude берёт сам Экран. Считается по журналам разговоров Claude Code этого проекта
 * (~/.claude/projects/<папка проекта>/*.jsonl) — они лежат на этом компьютере, никуда не уходят.
 *
 * Методика (замер 01.12.2026, перенесена из разового разбора):
 *   — шаг, где Claude вызывал только команды Экрана, целиком считается за Экран; команда Экрана, склеенная в одном вызове
 *     с настоящей работой (git, правка кода, поиск), шаг Экрана не делает — но её вывод считается за Экран (12.12.2026);
 *     выпуск и обновление версий (publish, update…) — работа, а не расход;
 *   — в остальных шагах за Экран считается доля его текста в памяти разговора: сводка в начале,
 *     подсказка на каждое сообщение, напоминания конца хода, пробуждения сторожа, команды и их вывод,
 *     отчёты и рисунки. Текст переводится в токены грубо: 2,2 знака на токен.
 *   — «лимиты» — это цена шага: чтение из кэша в 10 раз дешевле нового ввода, запись в кэш на четверть дороже,
 *     ответ Claude в 5 раз дороже ввода. Так лимиты и расходуются.
 * Без внешних пакетов: только node.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CHARS_PER_TOKEN = 2.2;
const W = { inp: 1, cw: 1.25, cr: 0.1, out: 5 };
/** Части Экрана, на которые раскладывается его доля. Ключ — как в файле итога, имя — для людей. */
export const PARTS = {
  steps: ['шаги только ради команд Экрана', 'steps spent only on Ekran commands'],
  prime: ['сводка в начале разговора', 'the summary at the start of a chat'],
  pulse: ['подсказка на каждое сообщение', 'the hint on every message'],
  stop: ['напоминания в конце хода', 'end-of-turn reminders'],
  wake: ['пробуждения от сторожа', 'wake-ups from the watcher'],
  cmd: ['команды Экрана и их ответы', 'Ekran commands and their output'],
  report: ['отчёты и рисунки', 'reports and pictures'],
};
const CAT_PART = {
  prime: 'prime',
  pulse: 'pulse',
  hook_other: 'pulse',
  stopcheck: 'stop',
  wake: 'wake',
  ek_cmd_in: 'cmd',
  ek_watch_in: 'cmd',
  ek_cmd_res: 'cmd',
  ek_watch_res: 'cmd',
  ek_report_res: 'cmd',
  ek_art_res: 'cmd',
  ek_reportfile_res: 'cmd',
  ek_report_in: 'report',
  ek_reportfile_in: 'report',
  ek_art_in: 'report',
};
const TEXT_PARTS = ['prime', 'pulse', 'stop', 'wake', 'cmd', 'report'];

/** Команда Экрана: ekran-<проект>, обёртка .ekran/<проект>/screen, node …screen.mjs <команда>, npm run s.
    Просто чтение файла программы (grep, sed … screen.mjs) — не команда. */
const EKCMD = /(^|[\s;&|(`'"])ekran-[a-z0-9-]+(\s|$|['"])|\/\.ekran\/[^/'"]+\/screen['"]?\s|\bnode\s+(?:"[^"]*|'[^']*|\S*)screen\.mjs['"]?\s+[a-z]|npm run s(:[a-z]+)?\s|^\s*screen\s/;
/** Разработка самого Экрана (пробы на копии данных, сборка) — это работа, а не расход Экрана. */
const DEVCMD = /SCREEN_DATA=|SCREEN_OFF=1|SCREEN_DEV=|selftest|smoke|mktemp|build\.mjs/;
/** Выпуск и обновление версий — сама работа над Экраном (или просьба пользователя «обнови»), а не его расход на пузыри и отчёты.
    Раньше в рабочей папке Экрана каждый выпуск шёл в «шаги ради Экрана» (пузырь ek-budget, 12.12.2026). */
const DEVSUB = new Set(['publish', 'update', 'export', 'versions', 'attach', 'detach', 'upgrade', 'pause']);
/**
 * Вызов Bash только ради Экрана? Нет, если в нём склеена настоящая работа: правка кода, git, поиск по файлам, сборка.
 * CLAUDE.md велит склеивать команды Экрана с работой в один вызов — такой шаг всё равно случился бы, и раньше счётчик
 * ошибочно записывал его целиком на Экран (пузырь ek-budget, 12.12.2026: 10 из 15% «шагов только ради Экрана»).
 * Не работа: cd, echo, присваивания, то, что стоит после «|» (обрезка вывода), запись отчёта (cat > …json <<EOF),
 * вызовы своих обёрток над командой Экрана (s(){ node …screen.mjs "$@"; }) и чтение данных Экрана (screen/data, .ekran).
 */
export function onlyEkran(cmd) {
  const wrappers = new Set([...String(cmd).matchAll(/(\w+)\s*\(\)\s*\{[^}]*(?:screen\.mjs|ekran-|\/\.ekran\/)/g)].map((m) => m[1]));
  const ekData = (t) => /screen\/data|\.ekran\//.test(t);
  let s = String(cmd).replace(/<<-?\s*['"]?(\w+)['"]?([^\n]*)\n([\s\S]*?)\n\1(?=\s|$)/g, (_, _t, rest, body) => `<<${ekData(body) ? 'EKDATA' : 'HEREDOC'}${rest}`);
  s = s.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, (q) => (ekData(q) ? "'EKDATA'" : "''"));
  s = s.replace(/\b\w+\s*\(\)\s*\{/g, '{');
  let afterPipe = false;
  for (const part of s.split(/(\|\||&&|;|\n|\||\$\(|`|\(|\)|\{|\})/)) {
    if (part === '|') {
      afterPipe = true;
      continue;
    }
    if (['||', '&&', ';', '\n', '$(', '`', '(', ')', '{', '}'].includes(part)) {
      afterPipe = false;
      continue;
    }
    const t = part.trim().replace(/^(?:[A-Za-z_]\w*=\S*\s+)+/, '');
    if (!t || afterPipe) continue;
    afterPipe = false;
    if (/^(cd|echo|printf|export|true|false|sleep|wait|set|exit|return|then|fi|do|done|else|elif|if|for|while|local|test|\[)(\s|$)|^:|^[A-Za-z_]\w*=|^#/.test(t)) continue;
    if (EKCMD.test(t) || /^node\s+(?:''|\S*)screen\.mjs(\s|$)/.test(t) || wrappers.has(t.split(/\s/)[0]) || /EKDATA/.test(t)) continue;
    if (/^cat\s*>>?\s*\S+\.json\b/.test(t)) continue;
    return false;
  }
  return true;
}
const SUBCMD = /(?:ekran-[a-z0-9-]+|\/screen['"]?|screen\.mjs|npm run s(?::[a-z]+)? --)\s+([a-z][a-z-]*)/g;
const isEkText = (t) => /Экран|ЭКРАН|Ekran|EKRAN|сторож|watcher/.test(t);
const SKIP = ['"type":"api-request-blob"', '"type":"data-flow-records"', '"type":"api-request"', '"type":"file-history', '"type":"relocated"', '"type":"atis-latch"'];

/** Имя папки журналов Claude Code для папки проекта: всё, кроме латинских букв и цифр, становится «-». */
export const encodeProject = (p) => path.resolve(p).replace(/[^a-zA-Z0-9]/g, '-');

/** Папки журналов проекта: сама папка и её рабочие копии (.claude/worktrees/…). Длинные пути Claude Code обрезает до 200 знаков. */
export function logDirs(projectPath, home = os.homedir()) {
  const base = path.join(home, '.claude', 'projects');
  const enc = encodeProject(projectPath);
  let names = [];
  try {
    names = fs.readdirSync(base);
  } catch {
    return [];
  }
  return names
    .filter((n) => n === enc || n.startsWith(`${enc}--claude-worktrees-`) || (enc.length > 200 && n.startsWith(`${enc.slice(0, 200)}-`)))
    .map((n) => path.join(base, n));
}

/** Строки большого файла по одной, не читая его в память целиком. */
function* readLines(file) {
  const fd = fs.openSync(file, 'r');
  const buf = Buffer.allocUnsafe(4 << 20);
  let parts = [];
  try {
    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, null);
      if (!n) break;
      let start = 0;
      for (;;) {
        const i = buf.indexOf(10, start);
        if (i < 0 || i >= n) {
          if (start < n) parts.push(Buffer.from(buf.subarray(start, n)));
          break;
        }
        const piece = buf.subarray(start, i);
        if (parts.length) {
          parts.push(piece);
          yield Buffer.concat(parts).toString('utf8');
          parts = [];
        } else yield piece.toString('utf8');
        start = i + 1;
      }
    }
    if (parts.length) yield Buffer.concat(parts).toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}

const textOf = (content) => {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const out = [];
  for (const x of content) {
    if (!x || typeof x !== 'object') continue;
    if (x.type === 'text') out.push(x.text ?? '');
    else if (x.type === 'tool_result') out.push(textOf(x.content));
  }
  return out.join('\n');
};

/** Местный день (ГГГГ-ММ-ДД) — «сегодня» считается по часам этого компьютера. */
export const localDay = (d) => {
  const x = new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
};

/**
 * Один журнал разговора → шаги (вызовы модели) в окне дней. У шага: день, токены и сколько знаков Экрана было в памяти.
 * Память разговора обнуляется на сжатии (compact).
 * ids — общий список ответов модели на все журналы: продолженный чат копирует старый журнал в новый файл
 * с теми же message.id, и без него эти шаги считались дважды (замер в подключённом проекте 21.12.2026: 2657 из 8323).
 */
export function analyzeFile(file, fromDay, ids = null) {
  const calls = [];
  const seen = new Map();
  let cat = {};
  const add = (k, v) => (cat[k] = (cat[k] ?? 0) + v);
  const toolCls = new Map();
  /** Какая команда Экрана была в вызове — чтобы сказать, ради чего шли шаги только ради Экрана. */
  const subsOf = new Map();
  const watchTasks = new Set();
  let lastPrime = 0;
  let lastTs = '';
  const wakeKind = (txt) => {
    const m = /<tool-use-id>([^<]+)<\/tool-use-id>/.exec(txt);
    if (m && toolCls.get(m[1]) === 'ek_watch') return 'wake_watch';
    const m2 = /<task-id>([^<]+)<\/task-id>/.exec(txt);
    if (m2 && watchTasks.has(m2[1])) return 'wake_watch';
    // сторож будит чат через asyncRewake конца хода: уведомление без номера задачи, с подписью «Stop hook feedback»
    if (!m && !m2 && /<summary>Stop hook feedback<\/summary>/.test(txt.slice(0, 200))) return 'wake_watch';
    return 'wake_other';
  };
  for (const line of readLines(file)) {
    if (!line) continue;
    const head = line.slice(0, 300);
    if (SKIP.some((s) => head.includes(s))) continue;
    let d;
    try {
      d = JSON.parse(line);
    } catch {
      continue;
    }
    const ts = d.timestamp || lastTs;
    lastTs = ts;
    if (d.isSidechain) continue;
    const t = d.type;
    if (t === 'system') {
      if (d.subtype === 'compact_boundary') cat = {};
      continue;
    }
    if (t === 'attachment') {
      const a = d.attachment ?? {};
      if (a.type === 'hook_additional_context' || a.type === 'hook_success') {
        const hn = a.hookName ?? '';
        let txt;
        if (a.type === 'hook_success') {
          const so = a.stdout ?? '';
          if (!so.includes('additionalContext')) continue;
          try {
            txt = JSON.parse(so)?.hookSpecificOutput?.additionalContext ?? '';
          } catch {
            txt = so;
          }
        } else txt = Array.isArray(a.content) ? a.content.join('\n') : String(a.content ?? '');
        if (!txt || !isEkText(txt)) continue;
        const prime = hn.startsWith('SessionStart') || /сводка графа|graph summary/.test(txt.slice(0, 120));
        if (prime) {
          // одна и та же сводка бывает записана дважды (как вывод хука и как добавка к памяти) — считаем один раз
          const at = Date.parse(ts) || 0;
          if (Math.abs(at - lastPrime) < 5000) continue;
          lastPrime = at;
        }
        add(prime ? 'prime' : hn.startsWith('UserPrompt') ? 'pulse' : 'hook_other', txt.length);
      } else if (a.type === 'queued_command') {
        const p = a.prompt;
        const ptxt = typeof p === 'string' ? p : JSON.stringify(p ?? '');
        if ((ptxt.includes('task-notification') || ptxt.includes('agent-message')) && wakeKind(ptxt) === 'wake_watch') add('wake', ptxt.length);
      }
      continue;
    }
    if (t === 'user') {
      const m = d.message?.content;
      const isResult = Array.isArray(m) && m.some((x) => x && x.type === 'tool_result');
      if (!isResult) {
        const txt = textOf(m);
        // ответ хука конца хода пишется с isMeta — проверять до того, как служебное отброшено
        if (txt.startsWith('Stop hook feedback')) {
          add('stopcheck', txt.length);
          continue;
        }
        if (d.isMeta) continue;
        else if (txt.slice(0, 40).includes('<task-notification>') && wakeKind(txt) === 'wake_watch') add('wake', txt.length);
        continue;
      }
      for (const x of m) {
        if (!x || x.type !== 'tool_result') continue;
        const cls = toolCls.get(x.tool_use_id) ?? 'other';
        // склеенный с работой вызов: шаг — работа, но его вывод целиком считается за Экран (с запасом: туда же попадает и вывод работы)
        if (!cls.startsWith('ek_') && cls !== 'mixed') continue;
        const rt = textOf(x.content);
        if (cls === 'ek_watch') for (const mm of rt.matchAll(/with ID: (\w+)/g)) watchTasks.add(mm[1]);
        add(cls === 'mixed' ? 'ek_cmd_res' : `${cls}_res`, rt.length);
      }
      continue;
    }
    if (t !== 'assistant') continue;
    const msg = d.message ?? {};
    const content = Array.isArray(msg.content) ? msg.content : [];
    const here = [];
    const hereSubs = [];
    for (const c of content) {
      if (!c || c.type !== 'tool_use') continue;
      const inp = c.input ?? {};
      let cls = 'other';
      if (c.name === 'Bash') {
        const cmd = String(inp.command ?? '');
        if ([...watchTasks].some((w) => cmd.includes(`${w}.output`))) cls = 'ek_cmd';
        else if (cmd.includes('shot.sh')) cls = 'shot';
        else if (EKCMD.test(cmd)) {
          if (DEVCMD.test(cmd)) cls = 'dev';
          else {
            const subs = [...cmd.matchAll(SUBCMD)].map((x) => x[1]);
            if (subs.length && subs.every((x) => DEVSUB.has(x))) cls = 'dev';
            else if (!onlyEkran(cmd)) cls = 'mixed';
            else {
              cls = subs.includes('watch') ? 'ek_watch' : subs.includes('report') || subs.includes('finish') ? 'ek_report' : 'ek_cmd';
              subsOf.set(c.id, subs[0] ?? '?');
            }
          }
        }
      } else if (c.name === 'Write' || c.name === 'Edit') {
        const fp = String(inp.file_path ?? '');
        const body = `${inp.content ?? ''}${inp.new_string ?? ''}${inp.old_string ?? ''}`;
        if ((fp.includes('/.ekran/') || fp.includes('/screen/data/')) && fp.includes('/media/')) cls = 'ek_art';
        else if (fp.includes('/.ekran/') || ((fp.includes('/scratchpad/') || fp.includes('/tmp/')) && fp.endsWith('.json') && /"tldr"|"blocks"|"add"/.test(body))) cls = 'ek_reportfile';
        if (cls.startsWith('ek_')) subsOf.set(c.id, cls === 'ek_art' ? 'media' : 'report');
      } else if (c.name === 'Read') {
        const fp = String(inp.file_path ?? '');
        if ([...watchTasks].some((w) => fp.includes(`${w}.output`))) cls = 'ek_cmd';
      }
      toolCls.set(c.id, cls);
      here.push(cls);
      if (cls.startsWith('ek_')) hereSubs.push(subsOf.get(c.id) ?? (cls === 'ek_watch' ? 'watch' : '?'));
      if (cls.startsWith('ek_')) add(`${cls}_in`, JSON.stringify(inp).length);
    }
    const mid = msg.id;
    if (!mid) continue;
    const u = msg.usage ?? {};
    const prev = seen.get(mid);
    if (prev) {
      // один ответ модели пишется в журнал несколькими строками: число токенов ответа растёт, инструменты добавляются
      if (u.output_tokens) prev.out = u.output_tokens;
      prev.tcls.push(...here);
      prev.subs.push(...hereSubs);
      continue;
    }
    if (ids) {
      if (ids.has(mid)) {
        seen.set(mid, { tcls: [], subs: [] }); // уже посчитан в другом журнале
        continue;
      }
      ids.add(mid);
    }
    const day = ts ? localDay(ts) : '';
    const rec = { day, inp: u.input_tokens ?? 0, cw: u.cache_creation_input_tokens ?? 0, cr: u.cache_read_input_tokens ?? 0, out: u.output_tokens ?? 0, tcls: here, subs: hereSubs, ek: {} };
    for (const [k, v] of Object.entries(cat)) {
      const p = CAT_PART[k];
      if (p) rec.ek[p] = (rec.ek[p] ?? 0) + v;
    }
    seen.set(mid, rec);
    if (day >= fromDay) calls.push(rec);
  }
  return calls;
}

const empty = () => ({ steps: 0, tokens: 0, cost: 0, ek: 0, ekTokens: 0, parts: Object.fromEntries(Object.keys(PARTS).map((k) => [k, 0])), by: {} });

/** Сложить шаги: сколько всего и какая доля — Экран. */
export function measure(calls) {
  const s = empty();
  for (const c of calls) {
    const ctx = c.inp + c.cw + c.cr;
    const win = c.inp * W.inp + c.cw * W.cw + c.cr * W.cr;
    const cost = win + c.out * W.out;
    s.steps++;
    s.tokens += ctx + c.out;
    s.cost += cost;
    const tc = c.tcls.filter(Boolean);
    if (tc.length && tc.every((x) => x.startsWith('ek_'))) {
      s.ek += cost;
      s.ekTokens += ctx + c.out;
      s.parts.steps += cost;
      // ради какой команды был шаг: цена делится поровну между командами шага
      const subs = c.subs?.length ? c.subs : ['?'];
      for (const x of subs) {
        const e = (s.by[x] ??= { n: 0, cost: 0 });
        e.n += 1 / subs.length;
        e.cost += cost / subs.length;
      }
      continue;
    }
    if (!ctx) continue;
    let sum = 0;
    for (const p of TEXT_PARTS) {
      const v = c.ek[p] ?? 0;
      sum += v;
      s.parts[p] += Math.min(1, v / CHARS_PER_TOKEN / ctx) * win;
    }
    const share = Math.min(1, sum / CHARS_PER_TOKEN / ctx);
    s.ek += share * win;
    s.ekTokens += share * ctx;
  }
  return s;
}

const pct = (a, b) => (b ? Math.round((1000 * a) / b) / 10 : 0);

/** Итог для людей: всего токенов, доля Экрана в лимитах и что из Экрана съело больше всего. */
const summary = (s) => ({
  steps: s.steps,
  tokens: Math.round(s.tokens),
  pct: pct(s.ek, s.cost),
  tokensPct: pct(s.ekTokens, s.tokens),
  top: Object.entries(s.parts)
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([k, v]) => ({ part: k, pct: pct(v, s.cost) })),
  // шаги только ради Экрана — по командам: что чаще всего заставляло Claude перечитывать разговор
  stepsBy: Object.entries(s.by)
    .sort((a, b) => b[1].cost - a[1].cost)
    .slice(0, 6)
    .map(([k, v]) => ({ cmd: k, n: Math.round(v.n), pct: pct(v.cost, s.cost) })),
});

/**
 * Посчитать для папки проекта: сегодня, за 7 дней и по дням.
 *   opt.home — где искать ~/.claude (для проб), opt.now — «сейчас» (для проб).
 */
export function computeLimits(projectPath, opt = {}) {
  const now = opt.now ? new Date(opt.now) : new Date();
  const days = opt.days ?? 7;
  const from = new Date(now);
  from.setHours(0, 0, 0, 0);
  from.setDate(from.getDate() - (days - 1));
  const fromDay = localDay(from);
  const today = localDay(now);
  const dirs = logDirs(projectPath, opt.home);
  const calls = [];
  const ids = new Set();
  let files = 0;
  for (const dir of dirs) {
    let names = [];
    try {
      names = fs.readdirSync(dir).filter((n) => n.endsWith('.jsonl'));
    } catch {
      continue;
    }
    for (const n of names) {
      const f = path.join(dir, n);
      try {
        if (fs.statSync(f).mtimeMs < +from) continue; // разговор не шёл в эти дни
      } catch {
        continue;
      }
      files++;
      try {
        calls.push(...analyzeFile(f, fromDay, ids));
      } catch {
        /* журнал не прочитался — считаем без него */
      }
    }
  }
  const byDay = [...new Set(calls.map((c) => c.day))]
    .sort()
    .map((day) => {
      const s = measure(calls.filter((c) => c.day === day));
      return { day, steps: s.steps, tokens: Math.round(s.tokens), pct: pct(s.ek, s.cost) };
    });
  return {
    at: now.toISOString(),
    project: path.resolve(projectPath),
    logs: dirs.length,
    files,
    today: { day: today, ...summary(measure(calls.filter((c) => c.day === today))) },
    week: { from: fromDay, days, ...summary(measure(calls)) },
    byDay,
  };
}

/** Сколько токенов — по-человечески: 12 тыс., 3,4 млн. */
export const human = (n, en = false) =>
  n >= 1e9 ? `${(n / 1e9).toFixed(1).replace('.', en ? '.' : ',')} ${en ? 'B' : 'млрд'}` : n >= 1e6 ? `${(n / 1e6).toFixed(1).replace('.', en ? '.' : ',')} ${en ? 'M' : 'млн'}` : n >= 1e3 ? `${Math.round(n / 1e3)} ${en ? 'K' : 'тыс.'}` : String(Math.round(n));
