/**
 * Общее: ошибки, чтение и запись файлов, время, язык подсказок (T/Ts), разбор аргументов, реестр команд и вывод для хуков.
 * Часть screen.mjs (разрезан 20.12.2026, шаг 6 главного ремонта): точка входа — screen/tools/screen.mjs.
 */
import fs from 'node:fs';
import path from 'node:path';
import { stampSchema } from '../safety.mjs';
import { DATA, F, ROOT } from './paths.mjs';

/** Строка в одинарных кавычках для оболочки: пробелы, кириллица, $, обратные кавычки и сами кавычки безопасны. */
const shq = (v) => `'${String(v).replace(/'/g, `'\\''`)}'`;
/** Писать в чужой файл: если это ссылка — в то, на что она указывает, а не вместо неё. */
const realTarget = (file) => (fs.existsSync(file) ? fs.realpathSync(file) : file);
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/* ───────────── файлы ───────────── */

class Fail extends Error {}
const fail = (msg) => {
  throw new Fail(msg);
};
const read = (file, fallback) => {
  if (!fs.existsSync(file)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    fail(`${path.relative(ROOT, file)} не читается: ${e.message}`);
  }
};

/** Язык подсказок для Claude, прочитанный недавно (см. Ts): { lang, at }. */
let langMemo = null;
/** Атомарная запись: временный файл и переименование — экран не увидит половину файла. */
const write = (file, data) => {
  if (file === F.settings) langMemo = null; // настройки меняются — язык подсказок перечитается (см. Ts)
  if (path.basename(file) === 'graph.json') stampSchema(data); // номер версии данных — см. SCHEMA
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n');
  fs.renameSync(tmp, file);
};
/** Убрать недописанные файлы от оборванной записи старше ms: программу закрыли посреди записи, и временный файл остался. Сколько убрано. */
function sweepTmp(ms) {
  let n = 0;
  for (const d of [DATA, F.messages, F.reports])
    for (const f of fs.existsSync(d) ? fs.readdirSync(d).filter((x) => x.endsWith('.tmp')) : []) {
      try {
        if (Date.now() - fs.statSync(path.join(d, f)).mtimeMs > ms) (fs.rmSync(path.join(d, f), { force: true }), n++);
      } catch {
        /* файл уже убран */
      }
    }
  return n;
}
/** SCREEN_NOW=<ISO> — записать событие задним числом (перенос чужого проекта с его настоящими датами). */
const now = () => stamp(process.env.SCREEN_NOW || Date.now());
const stamp = (at) => {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) fail(`SCREEN_NOW не дата: ${at}`);
  const p = (n) => String(n).padStart(2, '0');
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}${sign}${p(Math.floor(Math.abs(off) / 60))}:${p(Math.abs(off) % 60)}`;
};
const when = (iso) => {
  if (!iso) return '—';
  const d = new Date(iso);
  const t = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const hm = `${p(d.getHours())}:${p(d.getMinutes())}`;
  if (d.toDateString() === t.toDateString()) return Ts(`сегодня, ${hm}`, `today, ${hm}`);
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}, ${hm}`;
};

/**
 * Что пользователь сделал на экране и что ещё ждёт Claude. Список считается по нынешнему состоянию данных, а не «с такого-то времени»:
 * событие остаётся в нём, пока Claude его не разобрал, — потерять его нельзя, даже если чат в тот раз не проснулся.
 * Сказанное в чате сюда не входит — чат это и так слышит.
 */
/**
 * Сам экран (страница в браузере) сейчас запущен? Пользователь не должен просить «запусти экран»:
 * если страницы нет, чат поднимает её сам на первом же сообщении.
 */
// Куда выбросить ответ сервера: на Windows пути /dev/null нет, и curl падает с кодом 23 — экран казался закрытым (письмо друга, 01.12.2026).
const NULL_OUT = process.platform === 'win32' ? 'NUL' : '/dev/null';
/**
 * Язык содержимого экрана: настройка content в данных (ru или en). На нём программа создаёт уроки, темы и готовые вопросы
 * и говорит с Claude. Это не язык кнопок (lang): кнопки человек переключает сам, и у русского экрана они бывают английскими
 * (30.11.2026: так стоит у самого автора — перевод не должен менять язык его экрана). Нет настройки — русский.
 */
const screenLang = () => (read(F.settings, {})?.content === 'en' ? 'en' : 'ru');
const T = (ru, en) => (screenLang() === 'en' ? en : ru);
/**
 * То же для подсказок, которые программа печатает Claude (сводка, подсказка на сообщение, конец хода, ответы команд).
 * Отличия: не падает на испорченных настройках (тогда по-русски — проверки сами скажут о поломке) и не читает файл
 * настроек на каждую строку: язык помнится пару секунд, а запись настроек сбрасывает память.
 */
const Ts = (ru, en) => {
  if (!langMemo || Date.now() - langMemo.at > 2000) {
    let lang = 'ru';
    try {
      lang = screenLang();
    } catch {
      /* настройки не читаются — подсказки по-русски */
    }
    langMemo = { lang, at: Date.now() };
  }
  return langMemo.lang === 'en' ? en : ru;
};
const defaultLang = () => (read(path.join(ROOT, 'screen', 'tools', 'defaults.json'), {})?.lang === 'en' ? 'en' : 'ru');

/* ───────────── аргументы ───────────── */

function parse(argv) {
  const pos = [];
  const opt = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) opt[key] = true;
      else {
        opt[key] = next;
        i++;
      }
    } else pos.push(a);
  }
  return { pos, opt };
}
/** Чего не хватает команде — по-английски, для английского экрана (в самих командах названия остаются как были). */
const NEED_EN = {
  'id пузыря': 'bubble id',
  'id пузыря или none': 'bubble id or none',
  'id сообщения': 'message id',
  'откуда': 'from (bubble id)',
  'куда': 'to (bubble id)',
  'файл отчёта .json или «-»': 'report file .json or "-"',
  'текст комментария': 'comment text',
  '--quote или --from и --to': '--quote or --from and --to',
  'файл с текстом или «-» для ввода': 'a file with the text or "-" for stdin',
};
const need = (v, what) => (v === undefined || v === true || v === '' ? fail(Ts(`не хватает: ${what}`, `missing: ${NEED_EN[what] ?? what}`)) : v);
/** Antigravity (пузырь any-llm): его хуки шлют другие поля (camelCase) и ждут другого ответа. Переходка ставит SCREEN_AGENT=agy в команду хука. */
const AGY = process.env.SCREEN_AGENT === 'agy';
let stdinText = null;
const stdin = () => {
  if (stdinText !== null) return stdinText;
  stdinText = fs.readFileSync(0, 'utf8');
  if (AGY) {
    // вход Antigravity → привычные поля: тот же разбор работает для всех программ
    try {
      const e = JSON.parse(stdinText || '{}');
      // Antigravity IDE (проба 02.12.2026) не шлёт lastUserInput и continuationActive: просьбу берём из файла разговора
      let prompt = typeof e.lastUserInput === 'string' ? e.lastUserInput : undefined;
      let userStep = null;
      if (prompt === undefined && typeof e.transcriptPath === 'string') {
        try {
          const lines = fs.readFileSync(e.transcriptPath, 'utf8').split('\n');
          for (let i = lines.length - 1; i >= 0; i--) {
            if (!lines[i].includes('"USER_INPUT"')) continue;
            const s = JSON.parse(lines[i]);
            if (s.type !== 'USER_INPUT') continue;
            const m = String(s.content ?? '').match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/);
            prompt = m ? m[1] : String(s.content ?? '').trim();
            userStep = s.step_index ?? i;
            break;
          }
        } catch {
          /* файла нет — просьбу не знаем */
        }
      }
      // Конец хода: второй раз на ту же просьбу не держим (как у Claude), и не держим, если модель упала с ошибкой — иначе петля
      let again = e.continuationActive === true;
      if ('terminationReason' in e || 'fullyIdle' in e) {
        // executionNum > 0 — хук уже продлил этот ход (обычный Antigravity 02.12.2026 при этом не ставил continuationActive)
        if (e.terminationReason === 'ERROR' || e.error || e.executionNum > 0) again = true;
        const stopF = path.join(DATA, 'attached.agy-stop.json');
        const mark = `${e.conversationId ?? ''}\n${userStep ?? ''}\n${prompt ?? ''}`;
        try {
          if (JSON.parse(fs.readFileSync(stopF, 'utf8')).mark === mark) again = true;
        } catch {
          /* первая остановка */
        }
        try {
          fs.writeFileSync(stopF, JSON.stringify({ mark, at: new Date().toISOString() }) + '\n');
        } catch {
          /* не записали — в худшем случае задержим ещё раз */
        }
      }
      stdinText = JSON.stringify({
        ...e,
        session_id: e.conversationId,
        hook_event_name: e.hookEventName,
        ...(prompt !== undefined ? { prompt } : {}),
        ...(userStep !== null ? { agy_user_step: userStep } : {}),
        ...(e.toolCall ? { tool_name: e.toolCall.name, tool_input: e.toolCall.args ?? {}, tool_use_id: e.toolCall.id } : {}),
        stop_hook_active: again,
      });
    } catch {
      /* не JSON — отдаём как есть */
    }
  }
  return stdinText;
};
const textArg = (v) => (v === '-' ? stdin() : v);
/** Оболочка съедает «$5» в двойных кавычках — от суммы остаются «,80» или пустое место. Текст не правим, только предупреждаем. */
const shellEaten = (t) => typeof t === 'string' && /(^|[\s(«"'])[,.]\d|(^|\s)(за|по|от|до|всего|чисто|стоит|около)\s+(\s|[,.;:)]|$)/i.test(t);
const warnShell = (t) => {
  if (shellEaten(t)) console.error(Ts('⚠ похоже, оболочка съела «$» с цифрами (например «$5» в двойных кавычках). Проверь текст; передавай его в одинарных кавычках или через stdin: … - <<\'EOF\'', `⚠ it looks like the shell ate "$" with digits (for example "$5" in double quotes). Check the text; pass it in single quotes or through stdin: … - <<'EOF'`));
};
const uid = (p) => `${p}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const plural = (n, one, few, many) => { const m10 = n % 10, m100 = n % 100; return m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many; };

/** В подключённом проекте команды Экрана зовутся иначе (ekran-имя): в подсказках чату пишем то имя, которое у него сработает. */
function asCmd(text) {
  let c = null;
  try {
    c = JSON.parse(fs.readFileSync(path.join(DATA, 'attached.json'), 'utf8')).cmd;
  } catch {
    return text;
  }
  if (!c || c === 'screen') return text;
  const names = Object.keys(commands).map((n) => n.replace(/-/g, '\\-')).join('|');
  return text.replace(new RegExp(`(^|[^\\w/.'-])screen (?=(?:${names})(?![\\w-]))`, 'g'), (_, pre) => `${pre}${c} `);
}

function emit(text, hook) {
  if (typeof hook === 'string') console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: hook, additionalContext: asCmd(text) } }));
  else console.log(text);
}
/** Реестр команд: точка входа (screen.mjs) складывает сюда команды из lib/cmd-*.mjs. */
const commands = {};

export {
  sweepTmp,
  shq,
  realTarget,
  sameJson,
  Fail,
  fail,
  read,
  langMemo,
  write,
  now,
  stamp,
  when,
  NULL_OUT,
  screenLang,
  T,
  Ts,
  defaultLang,
  parse,
  NEED_EN,
  need,
  AGY,
  stdinText,
  stdin,
  textArg,
  shellEaten,
  warnShell,
  uid,
  plural,
  asCmd,
  emit,
  commands,
};
