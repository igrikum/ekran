/**
 * Выпуск и подключение: хуки в чужих проектах, реестр экранов, полка версий, обёртки, GitHub, AGENTS.md, перепроверка себя.
 * Часть screen.mjs (разрезан 20.12.2026, шаг 6 главного ремонта): точка входа — screen/tools/screen.mjs.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { acquire } from '../safety.mjs';
import { DATA, F, FEEDBACK_HOME, REGISTRY, RELEASES, ROOT, URL_BASE } from './paths.mjs';
import { now, NULL_OUT, read, shq, T, Ts, write } from './core.mjs';
import { allBubbles, loadGraph } from './graph.mjs';
import { validate } from './report.mjs';

/** Метка хуков, которые ставит screen attach: по ней screen detach находит и убирает только свои. У каждого экрана своя. */
const MARK = '#ekran-screen';
/** Хук «после шага» для внешних генераций: инструменты MCP и терминал; что из них генерация, решает jobNote. */
const JOB_HOOK = '^(mcp__.*|Bash)$';
const tagOf = (name) => `${MARK}:${name}#`;
/** Хуки Экрана в подключённом проекте — один набор для attach и update: обновление приносит в проекты и новые хуки (ревизия 02.12.2026). */
function ourHooks(q, strict, tag) {
return {
    SessionStart: { matcher: 'startup|resume|clear|compact', hooks: [{ type: 'command', command: `${q} prime --hook SessionStart || true ${tag}`, timeout: 15 }] },
    UserPromptSubmit: { hooks: [{ type: 'command', command: `${q} pulse --hook UserPromptSubmit || true ${tag}`, timeout: 10 }] },
    // сторож в фоне (решение 305): без «|| true» — будит только код 2; сломанный Экран выходит с 1 и ничего не будит
    Stop: { hooks: [{ type: 'command', command: `${q} stop-check${strict ? '' : ' --soft'} || true ${tag}`, timeout: 15 }, { type: 'command', command: `${q} watch --rewake ${tag}`, asyncRewake: true, timeout: 604800 }] },
    // Помощники, строка «что делается сейчас», отдельные чаты, лимит и окно разрешения — как в рабочей папке Экрана.
    // Без них в проектах фоновый помощник был не виден: конец хода считал задачу брошенной и уводил её в очередь (журнал проекта, 10.12.2026).
    // Каждая запись несёт метку: detach и update находят и меняют только свои.
    PreToolUse: [{ hooks: [{ type: 'command', command: `${q} now --hook || true ${tag}`, timeout: 5 }] }, { matcher: 'Agent', hooks: [{ type: 'command', command: `${q} helper --hook || true ${tag}`, timeout: 5 }] }],
    // после вызова сервиса генерации (MCP или curl): Экран сам ставит «проверить через пару минут» (пузырь ext-jobs)
    PostToolUse: [{ matcher: 'Agent', hooks: [{ type: 'command', command: `${q} helper --hook || true ${tag}`, timeout: 5 }] }, { matcher: JOB_HOOK, hooks: [{ type: 'command', command: `${q} now --hook || true ${tag}`, timeout: 5 }] }],
    SubagentStop: { hooks: [{ type: 'command', command: `${q} helper --hook || true ${tag}`, timeout: 5 }] },
    Notification: { matcher: 'permission_prompt', hooks: [{ type: 'command', command: `${q} perm --hook || true ${tag}`, timeout: 5 }] },
    StopFailure: { matcher: 'rate_limit', hooks: [{ type: 'command', command: `${q} limit --hook || true ${tag}`, timeout: 10 }] },
    // ты нажал «стоп»: задача этого чата возвращается в очередь, кольцо не крутится зря (пузырь stop-clears-ring)
    Interrupt: { matcher: 'user', hooks: [{ type: 'command', command: `${q} interrupt --hook || true ${tag}`, timeout: 10 }] },
};
}
const stripOurs = (hooks, tag) => {
  const out = {};
  for (const [event, list] of Object.entries(hooks)) {
    const kept = (Array.isArray(list) ? list : []).filter((e) => !JSON.stringify(e).includes(tag));
    if (kept.length) out[event] = kept;
  }
  return out;
};
const regLoad = () => {
  try {
    const v = JSON.parse(fs.readFileSync(REGISTRY, 'utf8'));
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};
/** Куда можно перенести пузырь: подключённые проекты и основной Экран, кроме этого самого. */
const moveTargets = () => {
  const list = regLoad().map((r) => ({ name: r.name, title: r.title ?? r.name, data: r.data, port: r.port }));
  try {
    const home = fs.readFileSync(FEEDBACK_HOME, 'utf8').trim();
    if (home && !list.some((x) => path.resolve(x.data) === path.resolve(home))) list.push({ name: 'home', title: read(path.join(home, 'graph.json'), {})?.project?.name ?? 'Экран', data: home, port: null });
  } catch {
    /* основной Экран неизвестен */
  }
  return list.filter((x) => x.data && fs.existsSync(path.join(x.data, 'graph.json')) && path.resolve(x.data) !== path.resolve(DATA));
};
const regSave = (list) => {
  fs.mkdirSync(path.dirname(REGISTRY), { recursive: true });
  const tmp = `${REGISTRY}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(list, null, 2) + '\n');
  fs.renameSync(tmp, REGISTRY);
};
const listReleases = () => {
  if (!fs.existsSync(RELEASES)) return [];
  const out = [];
  for (const d of fs.readdirSync(RELEASES)) {
    if (!/^v\d+$/.test(d)) continue;
    try {
      const r = JSON.parse(fs.readFileSync(path.join(RELEASES, d, 'release.json'), 'utf8'));
      if (r.version === d && fs.existsSync(path.join(RELEASES, d, 'screen', 'tools', 'screen.mjs'))) out.push({ ...r, n: Number(d.slice(1)), dir: path.join(RELEASES, d) });
    } catch {
      /* недописанная или битая версия — не показываем */
    }
  }
  return out.sort((x, y) => x.n - y.n);
};
/** Заметки «Что нового» по версиям — их показывает окно на экране. SCREEN_WHATS_NEW — другой файл (для самопроверки). */
const WHATS_NEW = process.env.SCREEN_WHATS_NEW ? path.resolve(process.env.SCREEN_WHATS_NEW) : path.join(ROOT, 'docs', 'whats-new.json');
const whatsNew = () => {
  try {
    const v = JSON.parse(fs.readFileSync(WHATS_NEW, 'utf8'));
    return Array.isArray(v) ? v.filter((e) => e && Number.isInteger(e.version)) : [];
  } catch {
    return [];
  }
};
const pinOf = () => {
  try {
    return JSON.parse(fs.readFileSync(path.join(DATA, 'attached.pin.json'), 'utf8'));
  } catch {
    return null;
  }
};
/**
 * Две обёртки в папке данных экрана: команды и запуск самого экрана. Чужой проект ссылается только на них.
 * Запуск — сторож: он держит экран запущенным из той папки программы, что записана в attached.app.txt,
 * и сам перезапускает его, когда команда update меняет версию. Пользователю ничего нажимать не нужно.
 */
const writeWrappers = (app, port, title) => {
  const put = (file, text) => {
    // новая запись — новым файлом: уже запущенный сторож продолжает читать свой прежний текст
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, text);
    fs.chmodSync(tmp, 0o755);
    fs.renameSync(tmp, file);
  };
  const w = path.join(DATA, 'screen');
  put(w, `#!/bin/sh\n# Команды экрана «${title}». Создано: screen attach. Программа: ${app}\nSCREEN_DATA=${shq(DATA)} SCREEN_PORT=${shq(port)} exec node ${shq(path.join(app, 'screen', 'tools', 'screen.mjs'))} "$@"\n`);
  const appFile = path.join(DATA, 'attached.app.txt');
  put(appFile, `${app}\n`);
  const sv = path.join(DATA, 'serve');
  put(
    sv,
    `#!/bin/sh
# Запуск экрана «${title}». Создано: screen attach. Программа: ${app}
# Сторож: держит экран запущенным и сам перезапускает его, когда меняется версия программы (команда update).
APPFILE=${shq(appFile)}
FALLBACK=${shq(app)}
app() { A=$(head -1 "$APPFILE" 2>/dev/null); if [ -n "$A" ] && [ -f "$A/node_modules/vite/bin/vite.js" ]; then printf '%s' "$A"; else printf '%s' "$FALLBACK"; fi; }
PID=
trap 'if [ -n "$PID" ]; then kill "$PID" 2>/dev/null; fi; exit 0' INT TERM HUP
while :; do
  APP=$(app)
  (cd "$APP" && SCREEN_DATA=${shq(DATA)} SCREEN_PORT=${shq(port)} exec node node_modules/vite/bin/vite.js) &
  PID=$!
  SWAP=
  while kill -0 "$PID" 2>/dev/null; do
    sleep 2
    if [ "$(app)" != "$APP" ]; then SWAP=1; kill "$PID" 2>/dev/null; wait "$PID" 2>/dev/null; break; fi
  done
  if [ -z "$SWAP" ]; then wait "$PID"; exit $?; fi
done
`,
  );
  return { wrapper: w, serve: sv };
};
/** Строка для чата подключённого проекта: вышла версия новее той, что стоит. */
const updateHint = () => {
  try {
    const att = read(path.join(DATA, 'attached.json'), null);
    const pin = pinOf();
    const last = listReleases().at(-1);
    if (!att || !pin || !last || last.n <= Number(String(pin.version).slice(1))) return '';
    return Ts(`Экран: на полке новая версия программы — ${last.version}${last.note ? ` («${last.note}»)` : ''}; здесь стоит ${pin.version}. Сам не обновляй. Скажи об этом пользователю одной строкой; обновлять — только по его слову «обнови экран»: ${att.cmd} update (вернуть прошлую: ${att.cmd} update --back).`, `Ekran: a newer version of the program is on the shelf — ${last.version}${last.note ? ` ("${last.note}")` : ''}; this project runs ${pin.version}. Do not update by yourself. Tell the user in one line; update only at the user's word "update the screen": ${att.cmd} update (to go back: ${att.cmd} update --back).`);
  } catch {
    return '';
  }
};

/** Один раз после обновления: чат проекта перечитывает правила вида отчёта. Обновление перезапускает экран, но не чат —
    без этого чат так и пишет по-старому (пользователь, 24.11.2026: «у всех свои манеры странные… ты же обновлял их все?»). */
const freshVersionHint = () => {
  try {
    const pin = pinOf();
    if (!pin?.version) return '';
    const f = path.join(DATA, 'attached.chatver.json');
    const seen = read(f, {}).seen;
    if (seen === pin.version) return '';
    fs.writeFileSync(f, JSON.stringify({ seen: pin.version, at: now() }) + '\n');
    const v = `0.${String(pin.version).slice(1)}`;
    return Ts(`ЭКРАН ОБНОВИЛСЯ ДО ${v}. Отвечай с этого сообщения так же, как в рабочей папке Экрана: перечитай раздел «Один вид во всех проектах» в ${path.join(ROOT, 'docs', 'report-rules.md')} и правила пользователя (screen rule). Коротко: заголовок — название + tldr; на виду фраза, один рисунок кодом и пара фраз; простые слова; «ответ крупно» — только в ответе на вопрос; картинки и видео — сначала в отчёт (gallery / video / compare), в чате только ссылка на пузырь.`, `EKRAN WAS UPDATED TO ${v}. From this message on, answer the same way as in the Ekran working folder: reread the section "One look in all projects" in ${path.join(ROOT, 'docs', 'en', 'report-rules.md')} and the user's rules (screen rule). In short: the header is the title + tldr; in view — one phrase, one drawing in code and a couple of sentences; plain words; the "big answer" block only in an answer to a question; pictures and video go into the report first (gallery / video / compare), and the chat gets only a link to the bubble.`);
  } catch {
    return '';
  }
};

/** Включён ли «Тихий чат» в настройках экрана (по умолчанию — нет). Испорченные настройки — считаем выключенным. */
const quietChat = () => {
  try {
    // по умолчанию включён (решение 270): где есть Экран, чат — одна строка со ссылкой; выключить — в настройках
    return read(F.settings, {})?.quietChat !== false;
  } catch {
    return false;
  }
};
// Открытая страница Экрана: оттуда копии обновляются сами и узнают о новой версии (решение 288).
const GITHUB_PAGE = 'https://github.com/igrikum/ekran';
const GITHUB_ZIP = 'https://codeload.github.com/igrikum/ekran/zip/refs/heads/main';
function screenUp() {
  try {
    return spawnSync('curl', ['-s', '-o', NULL_OUT, '-m', '1', `${URL_BASE.replace('localhost', '127.0.0.1')}/api/data`], { timeout: 2500 }).status === 0;
  } catch {
    return true; // проверить нечем — не дёргаем чат понапрасну
  }
}
const screenHow = () => {
  const att = read(path.join(DATA, 'attached.json'), null);
  return Ts(`Запусти его сам, не дожидаясь просьбы: конфигурация «${att?.launchName ?? 'ekran'}» в .claude/launch.json (preview_start), порт ${process.env.SCREEN_PORT || 5199}. Нет такого инструмента или запуск из панели упал (код 126, «Operation not permitted»: панели не дали доступ к папке проекта) — не повторяй его, а запусти ${att?.cmd ?? 'node screen/tools/screen.mjs'} serve в фоне (Bash, run_in_background: true) и открой в панели адрес ${URL_BASE}`, `Start it yourself without waiting to be asked: configuration "${att?.launchName ?? 'ekran'}" in .claude/launch.json (preview_start), port ${process.env.SCREEN_PORT || 5199}. If there is no such tool, or starting from the panel failed (code 126, "Operation not permitted": the panel was not given access to the project folder) — do not retry it; run ${att?.cmd ?? 'node screen/tools/screen.mjs'} serve in the background (Bash, run_in_background: true) and open the address ${URL_BASE} in the panel`);
};

/** Экран только что подключили к проекту, а правила проекта и экрана ещё никто не сверил. */
const attachCheckDue = () => process.env.SCREEN_ATTACH_CHECK !== '0' && read(path.join(DATA, 'attached.json'), null)?.check === 'due';
const attachCheckHow = () => {
  const c = read(path.join(DATA, 'attached.json'), null)?.cmd ?? 'node screen/tools/screen.mjs';
  return (
    Ts(`ПЕРВОЕ ДЕЛО ПОСЛЕ ПОДКЛЮЧЕНИЯ — сверь правила. Прочитай правила проекта (его CLAUDE.md и то, на что он ссылается) и правила экрана (${c} guide). `, `THE FIRST JOB AFTER ATTACHING — compare the rules. Read the project's rules (its CLAUDE.md and what it refers to) and the screen's rules (${c} guide). `) +
    Ts(`Найди, где они спорят. Как отвечать (чат, пузырь, вопросы) решает Экран: такой спор реши в пользу Экрана, а строку проекта, которая спорит, назови в отчёте и спроси кнопкой, поправить ли её. Остальные споры реши в пользу проекта. Запиши, что выбрал. Заведи ОДИН пузырь «Экран подключён: что проверено» с коротким отчётом: `, `Find where they conflict. Ekran decides how to answer (chat, bubble, questions): settle such a conflict in favor of Ekran, name the project line that conflicts in the report and ask with a button whether to fix it. Settle other conflicts in favor of the project. Record what you chose. Create ONE bubble "Ekran attached: what was checked" with a short report: `) +
    Ts(`1) спорят ли правила и что выбрано; 2) все задачи и отчёты лежат в файлах, не в чате; 3) новый чат прочитает их сам. Нашёл ошибку самой программы — ${c} feedback. `, `1) whether the rules conflict and what was chosen; 2) all tasks and reports live in files, not in the chat; 3) a new chat will read them by itself. If you found an error of the program itself — ${c} feedback. `) +
    Ts(`Закончил — ${c} attach-check <id этого пузыря>.`, `When finished — ${c} attach-check <id of this bubble>.`)
  );
};

/** AGENTS.md — правила Экрана для других программ (Codex, Antigravity читают его сами): CLAUDE.md с одной строкой впереди. Вернёт размер в КБ. */
const AGENTS_HEAD = {
  ru: '<!-- Этот файл собирают команды screen codex и screen antigravity из CLAUDE.md. Правь CLAUDE.md, потом снова эту команду. -->\n> Ты — не Claude Code (Codex, Antigravity или другая программа), а правила ниже написаны для Claude Code: всё, что сказано про Claude, относится к тебе. Хуки Экрана у тебя лежат в `.codex/hooks.json` (Codex) или `.agents/hooks.json` (Antigravity) вместо `.claude/settings.json`; строку «что делается сейчас» Экран строит из самой команды.\n\n',
  en: '<!-- This file is built by screen codex and screen antigravity from CLAUDE.md. Edit CLAUDE.md, then run that command again. -->\n> You are not Claude Code (Codex, Antigravity or another program), and the rules below are written for Claude Code: everything said about Claude applies to you. Your Ekran hooks are in `.codex/hooks.json` (Codex) or `.agents/hooks.json` (Antigravity) instead of `.claude/settings.json`; the "what is happening now" line is built from the command itself.\n\n',
};
function writeAgentsMd() {
  const rules = fs.readFileSync(path.join(ROOT, 'CLAUDE.md'), 'utf8');
  const head = Ts(AGENTS_HEAD.ru, AGENTS_HEAD.en);
  fs.writeFileSync(path.join(ROOT, 'AGENTS.md'), head + rules);
  return Math.round(Buffer.byteLength(head + rules) / 1024);
}

/** Сколько работы ждёт на одно ядро; больше двух — компьютер перегружен, и пробы не успевают не по вине программы. */
const loadPerCore = () => (process.env.SCREEN_LOAD ? Number(process.env.SCREEN_LOAD) : os.loadavg()[0] / Math.max(1, os.cpus().length));
const BUSY = 2;

async function selfcheckRun() {
  const t0 = Date.now();
  // Компьютер перегружен — перепроверка подождёт: иначе она и сама тормозит работу, и заводит «Сломалось» на ровном месте
  // (журналы двух проектов, 23 и 27.12.2026: нагрузка 40–80 при 14 ядрах). Отметку не пишем — сторож попробует снова через пять минут.
  // Дольше суток не откладываем.
  if (loadPerCore() > BUSY) {
    let last = 0;
    try {
      last = +new Date(JSON.parse(fs.readFileSync(F.health, 'utf8')).at) || 0;
    } catch {
      last = 0;
    }
    if (last && Date.now() - last < 24 * 3600e3) return console.log(Ts('компьютер сейчас перегружен — перепроверка подождёт', 'the computer is overloaded right now — the self-check will wait'));
  }
  const tools = path.join(ROOT, 'screen', 'tools');
  const budget = Math.max(1, Number(process.env.SCREEN_SELFCHECK_BUDGET) || 12 * 60) * 1000;
  const sh = (cmd) =>
    new Promise((resolve) => {
      const child = spawn('sh', ['-c', cmd], { cwd: ROOT, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, SCREEN_OFF: '1' } });
      let out = '';
      let cut = false;
      let slept = false;
      let awake = 0;
      let last = Date.now();
      // долгий провал между отметками — компьютер спал: это время не считаем, а сам сон запоминаем
      const mark = () => {
        const n = Date.now();
        if (n - last > 5000) slept = true;
        awake += Math.min(n - last, 3000);
        last = n;
      };
      child.stdout.on('data', (d) => (out += d));
      child.stderr.on('data', (d) => (out += d));
      const tick = setInterval(() => {
        mark();
        if (awake < budget || cut) return;
        cut = true;
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch {
          child.kill('SIGKILL');
        }
      }, 1000);
      child.on('error', (e) => {
        clearInterval(tick);
        resolve({ ok: false, out: String(e.message) });
      });
      child.on('close', (code) => {
        clearInterval(tick);
        mark();
        resolve({ ok: code === 0 && !cut, out, cut, slept });
      });
    });
  const port = String(process.env.SCREEN_PORT || 5199);
  const up = (await sh(`curl -s -o ${NULL_OUT} -m 3 http://127.0.0.1:${port}/api/data`)).ok;
  const steps = process.env.SCREEN_SELFCHECK
    ? process.env.SCREEN_SELFCHECK.split(';;').map((cmd, i) => ({ name: `проверка ${i + 1}`, cmd }))
    : [
        { name: T('команды программы', 'program commands'), cmd: `node ${shq(path.join(tools, 'selftest.mjs'))}` },
        { name: T('данные экрана', 'screen data'), run: () => validate().problems },
        ...(up && fs.existsSync(path.join(tools, 'smoke.mjs')) ? [{ name: T('страницы экрана', 'screen pages'), cmd: `node ${shq(path.join(tools, 'smoke.mjs'))} ${port}` }] : []),
      ];
  const failed = [];
  const skipped = [];
  // Шаг не успел за отведённое время — чаще всего компьютер был занят (много чатов, браузер; замечание из подключённого проекта, 05.12.2026:
  // «ложная тревога… нагрузка около 7.5»). Первый раз — не поломка: запоминаем и ждём следующей перепроверки.
  // Тревога — только если тот же шаг не успел и в прошлый раз.
  let prevSlow = [];
  try {
    prevSlow = JSON.parse(fs.readFileSync(F.health, 'utf8')).slow ?? [];
  } catch {
    prevSlow = [];
  }
  const slow = [];
  for (const st of steps) {
    if (st.run) {
      let problems = [];
      try {
        problems = st.run();
      } catch (e) {
        problems = [String(e.message)];
      }
      if (problems.length) failed.push({ name: st.name, detail: problems.slice(0, 6).join('; ') });
      continue;
    }
    // Не прошло, а компьютер посреди шага спал — такой итог не считается: пробуем заново, до трёх раз.
    // Каждый раз мешал сон — шаг остаётся непроверенным до следующей перепроверки. Это не поломка.
    let r;
    for (let i = 0; i < 3; i++) {
      r = await sh(st.cmd);
      if (r.ok || !r.slept) break;
    }
    if (!r.ok && r.slept) {
      skipped.push(st.name);
      continue;
    }
    // Не прошло без сна — возможно, компьютер был занят (другие программы, другой экран). Ещё раз через полторы минуты;
    // тревога — только если и второй раз не прошло (ночные ложные тревоги, разбор проектов 01.12.2026)
    if (!r.ok && !r.cut && process.env.SCREEN_SELFCHECK_RETRY !== '0') {
      await new Promise((res) => setTimeout(res, 90e3));
      r = await sh(st.cmd);
    }
    // не успела на перегруженном компьютере — не поломка, сколько бы раз подряд; проба упала на перегруженном — поверим со второго раза
    const busy = !r.ok && loadPerCore() > BUSY;
    if (!r.ok && ((r.cut && busy) || ((r.cut || busy) && !prevSlow.includes(st.name)))) {
      slow.push(st.name);
      continue;
    }
    if (!r.ok) failed.push({ name: st.name, detail: (r.cut ? `не успела закончиться за ${Math.round(budget / 60e3)} мин работы — второй раз подряд` : r.out.split('\n').filter((l) => !/^\s*✓/.test(l) && /✗|НЕ ПРОШЛО|Error|ошибк/i.test(l)).slice(0, 6).join('; ') || r.out.slice(-400)).replace(/\s+/g, ' ').slice(0, 600) });
  }
  const at = now();
  const took = Math.round((Date.now() - t0) / 1000);
  // пишем коротко и под замком: проверка шла минуту-две без него, чтобы не мешать записи
  const release = acquire(DATA, 'перепроверка', 8000);
  let bubbleId = null;
  try {
    const g = loadGraph();
    // только свой пузырь «Сломалось» (fail-…): красные пузыри счёта послушности и «Не удержалось» не трогаем —
    // раньше неудача перепроверки забирала первый красный пузырь и затирала его отчёт (19.12.2026, journal-v67)
    const open = g.bubbles.find((b) => b.alarm && /^fail-/.test(b.id) && !b.archived && b.status !== 'done');
    if (failed.length) {
      const summary = T(`Не прошли: ${failed.map((f) => f.name).join(', ')}.`, `Failed: ${failed.map((f) => f.name).join(', ')}.`);
      let b = open;
      if (!b) {
        const p = (n) => String(n).padStart(2, '0');
        const d = new Date();
        let id = `fail-${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
        while (allBubbles(g).some((x) => x.id === id)) id += 'x';
        b = { id, title: T('Сломалось: проверки не проходят', 'Broken: self-checks are failing'), summary, category: g.categories.find((c) => c.id === 'build')?.id ?? g.categories[0].id, status: 'new', weight: 5, alarm: true, createdAt: at, updatedAt: at, history: [{ at, type: 'created', by: 'screen' }] };
        g.bubbles.push(b);
      } else {
        b.summary = summary;
        b.updatedAt = at;
        b.history.push({ at, type: 'note', by: 'screen', note: T(`Перепроверка снова не прошла: ${failed.map((f) => f.name).join(', ')}`, `The self-check failed again: ${failed.map((f) => f.name).join(', ')}`) });
      }
      bubbleId = b.id;
      g.queue = [b.id, ...(g.queue ?? []).filter((x) => x !== b.id)];
      g.updatedAt = at;
      write(F.graph, g);
      const blocks = [
        { id: 'b1', type: 'text', role: 'note', md: `${T('Программа перепроверила себя и нашла поломку. Чинить буду я — от тебя ничего не нужно.', 'Ekran checked itself and found a fault. I will fix it — nothing is needed from you.')}\n\n${failed.map((f) => `- **${f.name}**`).join('\n')}`, addedAt: at, changedAt: at },
        { id: 'b2', type: 'text', role: 'more', title: T('Что именно не прошло', 'What exactly failed'), md: failed.map((f) => `- ${f.name}: ${f.detail}`).join('\n'), addedAt: at, changedAt: at },
      ];
      write(path.join(F.reports, `${b.id}.json`), { bubbleId: b.id, form: 'fix', tldr: T(`Программа сама заметила поломку: ${failed.map((f) => f.name).join(', ')}. Я уже чиню.`, `Ekran noticed a fault by itself: ${failed.map((f) => f.name).join(', ')}. I am already fixing it.`), updatedAt: at, blocks, lastId: 2, log: [{ at, what: T('Перепроверка нашла поломку', 'The self-check found a fault'), changed: [] }] });
    } else if (open) {
      open.history.push({ at, type: 'note', by: 'screen', note: T('Перепроверка снова проходит', 'The self-check passes again') });
      open.updatedAt = g.updatedAt = at;
      write(F.graph, g);
    }
    fs.writeFileSync(F.health, JSON.stringify({ at, ok: !failed.length, took, steps: steps.map((x) => x.name), failed, ...(skipped.length ? { skipped } : {}), ...(slow.length ? { slow } : {}), ...(bubbleId ? { bubble: bubbleId } : {}) }));
  } finally {
    release();
  }
  console.log(failed.length ? `перепроверка НЕ прошла (${took} с): ${failed.map((f) => `${f.name} — ${f.detail}`).join(' | ')}\nзаведён пузырь ${bubbleId} — ${URL_BASE}/#/b/${bubbleId}` : `перепроверка прошла (${took} с): ${steps.map((x) => x.name).join(', ')}${up ? '' : ' — страницы экрана не проверялись: экран не запущен'}${skipped.length ? ` — не проверено, мешал сон компьютера: ${skipped.join(', ')}` : ''}${slow.length ? ` — не успела, компьютер занят: ${slow.join(', ')}; тревога — только если не пройдёт и в следующий раз` : ''}`);
}
export {
  MARK,
  JOB_HOOK,
  tagOf,
  ourHooks,
  stripOurs,
  regLoad,
  moveTargets,
  regSave,
  listReleases,
  WHATS_NEW,
  whatsNew,
  pinOf,
  writeWrappers,
  updateHint,
  freshVersionHint,
  quietChat,
  GITHUB_PAGE,
  GITHUB_ZIP,
  screenUp,
  screenHow,
  attachCheckDue,
  attachCheckHow,
  AGENTS_HEAD,
  writeAgentsMd,
  selfcheckRun,
};
