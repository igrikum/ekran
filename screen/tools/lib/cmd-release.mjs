/**
 * Команды Экрана: export, attach, plugin-on, publish, serve, versions, pause, upgrade, update, detach, attach-check, codex, antigravity.
 * Часть screen.mjs (разрезан 20.12.2026, шаг 6 главного ремонта): точка входа — screen/tools/screen.mjs.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import os from 'node:os';
import { buildPage } from '../build.mjs';
import { packZip, unpackZip } from '../zip.mjs';
import { SCHEMA, dataVersion, snapshot } from '../safety.mjs';
import { DATA, F, HERE, RELEASES, ROOT, SELF, URL_BASE } from './paths.mjs';
import { defaultLang, fail, need, now, read, realTarget, sameJson, screenLang, shq, Ts, write } from './core.mjs';
import { DEFAULT_CATEGORIES } from './vocab.mjs';
import { allBubbles, loadGraph } from './graph.mjs';
import { AGENTS_HEAD, GITHUB_PAGE, GITHUB_ZIP, listReleases, MARK, ourHooks, pinOf, regLoad, regSave, stripOurs, tagOf, whatsNew, writeAgentsMd, writeWrappers } from './release.mjs';
import { updateLimitsLine } from './hooks.mjs';
import { DEV_HOME, inboxNote, journalCount, journalMeta, journalText, loadSlips, packWishes, skillsAutoText, SLIP_DAYS, slipFixedText, slipKinds, takeWishes, wishPlaces } from './obey.mjs';
import { saveWatch, wakeOn, watchAlive, watchFile } from './chats.mjs';
import { FRIEND_README, hasAnyData, LOST, putLessons } from './setup.mjs';

export const releaseCommands = {

  /**
   * Собрать программу в архив, чтобы отдать другому человеку. В архив идёт только программа из истории правок:
   * без данных экрана, без истории, без личных заметок. Перед упаковкой копия проверяется на личные слова.
   */
  export({ opt }) {
    if (process.env.SCREEN_DATA) fail('export собирает саму программу — запускай без SCREEN_DATA');
    if (opt.lang != null && !['ru', 'en'].includes(opt.lang)) fail('язык копии: --lang ru или --lang en');
    const xen = opt.lang === 'en';
    const git = (...a) => execFileSync('git', ['-C', ROOT, ...a], { encoding: 'utf8' }).trim();
    let files;
    try {
      files = git('ls-files').split('\n').filter(Boolean);
    } catch {
      fail('нужна история правок (git): в архив идут только файлы из неё');
    }
    if (git('status', '--porcelain') && !opt.dirty) fail('есть незаписанные правки — сначала git add -A && git commit (или --dirty, чтобы взять файлы как есть)');
    const conf = read(path.join(ROOT, 'screen', 'tools', 'export.json'), { exclude: [], private: [] });
    const skip = (f) => f === 'screen/tools/export.json' || conf.exclude.some((x) => (x.endsWith('/') ? f.startsWith(x) : f === x));
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ekran-export-'));
    const name = 'ekran-claude';
    const dir = path.join(tmp, name);
    const isText = (f) => /\.(md|mjs|mts|ts|tsx|css|json|html|sh|txt)$|^\.gitignore$/.test(f);
    // личное в общих файлах обёрнуто метками <!-- личное --> … <!-- /личное --> — в архив не идёт
    const strip = (t) => t.replace(/[ \t]*<!-- личное -->[\s\S]*?<!-- \/личное -->\n?/g, '');
    const kept = [];
    for (const f of files) {
      if (skip(f) || !fs.existsSync(path.join(ROOT, f))) continue;
      const to = path.join(dir, f);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      if (f === 'package.json') {
        const pj = JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));
        // команды с путями этого компьютера другому человеку не нужны
        for (const k of Object.keys(pj.scripts ?? {})) if (/\/Users\/|\/home\/|[A-Z]:\\/.test(pj.scripts[k])) delete pj.scripts[k];
        fs.writeFileSync(to, JSON.stringify(pj, null, 2) + '\n');
      } else if (/\.md$/.test(f)) fs.writeFileSync(to, strip(fs.readFileSync(path.join(ROOT, f), 'utf8')));
      else fs.copyFileSync(path.join(ROOT, f), to);
      if (f.endsWith('.sh') || f.startsWith('bin/')) fs.chmodSync(to, 0o755); // bin/ekran — команда плагина Claude Code
      kept.push(f);
    }
    // Номер версии — последней на полке: в названии архива, в заголовке README и в списке изменений для друзей.
    const shelf = listReleases();
    const verN = shelf.at(-1)?.n ?? null;
    const verLabel = verN ? `0.${verN}` : null;
    if (verN) {
      fs.writeFileSync(path.join(dir, 'VERSION'), `${verN}\n`);
      kept.push('VERSION');
    }
    if (xen) {
      // Копия для другой страны (export --lang en): правила для Claude английские, русские лежат рядом; новый экран по умолчанию английский.
      const enRules = path.join(dir, 'docs', 'en', 'CLAUDE.md');
      if (!fs.existsSync(enRules)) fail('нет docs/en/CLAUDE.md — английских правил для Claude ещё нет');
      fs.mkdirSync(path.join(dir, 'docs', 'ru'), { recursive: true });
      fs.renameSync(path.join(dir, 'CLAUDE.md'), path.join(dir, 'docs', 'ru', 'CLAUDE.md'));
      fs.copyFileSync(enRules, path.join(dir, 'CLAUDE.md'));
      // правила для Codex и Antigravity — тоже английские и из тех же правил, что CLAUDE.md (ревизия 02.12.2026)
      if (fs.existsSync(path.join(dir, 'AGENTS.md'))) fs.writeFileSync(path.join(dir, 'AGENTS.md'), AGENTS_HEAD.en + fs.readFileSync(enRules, 'utf8'));
      fs.writeFileSync(path.join(dir, 'screen', 'tools', 'defaults.json'), JSON.stringify({ lang: 'en' }, null, 2) + '\n');
      kept.push('docs/ru/CLAUDE.md', 'screen/tools/defaults.json');
      fs.writeFileSync(path.join(dir, 'README.md'), `# Ekran${verLabel ? ` ${verLabel}` : ''}\n\nA screen for Claude Code. Open this folder in Claude Code and write: "Set up Ekran for this project".\n`);
    } else fs.writeFileSync(path.join(dir, 'README.md'), verLabel ? FRIEND_README.replace(/^# Экран Claude/, `# Экран Claude ${verLabel}`) : FRIEND_README);
    if (!xen)
    // Большой список изменений для друзей — только здесь, в архиве (пользователь, 24.11.2026). Из заметок выпусков и пунктов «Что нового».
    {
      const notes = new Map(whatsNew().map((e) => [e.version, e]));
      const day = (iso) => (iso ? new Date(iso).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' }) : '');
      const lines = [`# Что нового в Экране Claude${verLabel ? ` — версия ${verLabel}` : ''}`, '', 'Всё, что менялось, от новой версии к старой.', ''];
      for (const r of [...shelf].reverse()) {
        lines.push(`## ${`0.${r.n}`}${r.at ? ` — ${day(r.at)}` : ''}`, '');
        const e = notes.get(r.n);
        if (e?.items?.length) for (const it of e.items) lines.push(`- **${it.title}.** ${it.text}`);
        else if (r.note) for (const part of String(r.note).split(/;\s*/)) if (part.trim()) lines.push(`- ${part.trim().replace(/^./, (c) => c.toUpperCase())}`);
        lines.push('');
      }
      fs.writeFileSync(path.join(dir, 'ЧТО НОВОГО.md'), strip(lines.join('\n')));
      kept.push('ЧТО НОВОГО.md');
    }
    // страж: в копии не должно остаться ничего личного
    const words = [os.homedir(), os.userInfo().username, ...conf.private].filter((w) => w && w.length > 2);
    for (const k of ['user.name', 'user.email']) {
      try {
        const v = git('config', k);
        if (v.length > 2) words.push(v);
      } catch {
        /* не задано — нечего искать */
      }
    }
    const leaks = [];
    for (const f of kept) {
      if (!isText(f)) continue;
      // адрес открытой страницы Экрана публичный и нужен программе (обновление с GitHub) — его не считаем личным
      const t = (conf.public ?? []).reduce((acc, p) => acc.split(String(p).toLowerCase()).join(''), fs.readFileSync(path.join(dir, f), 'utf8').toLowerCase());
      for (const w of words) if (t.includes(w.toLowerCase())) leaks.push(`${f}: «${w}»`);
      // ключи доступа (решение 272): ни ключ OpenRouter, ни любой другой не уходят из рук владельца
      // (в самопроверках — нарочно выдуманные ключи: проверяем, что Экран их прячет; настоящий ключ ищем ниже и там)
      if (!/(^|\/)(selftest|smoke)[^/]*$/.test(f) && /sk-(or|ant|proj)-[A-Za-z0-9_-]{16,}/.test(t)) leaks.push(`${f}: похоже на ключ доступа`);
      // сам ключ этого компьютера — дословно, где бы он ни оказался
      const myKey = (() => {
        try {
          return fs.readFileSync(path.join(os.homedir(), '.ekran', 'openrouter-key.txt'), 'utf8').trim().toLowerCase();
        } catch {
          return '';
        }
      })();
      if (myKey.length > 20 && t.includes(myKey)) leaks.push(`${f}: ключ OpenRouter этого компьютера`);
    }
    if (leaks.length) {
      fs.rmSync(tmp, { recursive: true, force: true });
      fail(`в копии осталось личное — архив не собран:\n  ${leaks.slice(0, 20).join('\n  ')}\nУбери из файла, оберни метками <!-- личное --> … <!-- /личное --> (в .md) или добавь файл в screen/tools/export.json → exclude.`);
    }
    const out = path.resolve(typeof opt.out === 'string' ? opt.out.replace(/^~(?=\/)/, os.homedir()) : path.join(os.homedir(), 'Desktop', `Ekran-Claude${verLabel ? `-${verLabel}` : ''}${xen ? '-en' : ''}.zip`));
    fs.rmSync(out, { force: true });
    try {
      packZip(out, name, tmp);
    } catch (e) {
      fs.rmSync(tmp, { recursive: true, force: true });
      fail(`не удалось упаковать архив: ${e.message}`);
    }
    fs.rmSync(tmp, { recursive: true, force: true });
    console.log(`архив собран: ${out}${verLabel ? ` (версия ${verLabel})` : ''}\nфайлов ${kept.length + 1}, ${(fs.statSync(out).size / 1024).toFixed(0)} КБ. Данных экрана, истории правок и личных заметок внутри нет (проверено по ${words.length} словам).`);
  },

  /* ───────────── подключить к проекту и снять ───────────── */

  attach({ pos, opt }) {
    if (!process.env.SCREEN_DATA) fail('attach — для экрана другого проекта: задай SCREEN_DATA=screen/workspaces/<имя> (сначала screen init)');
    const g = loadGraph();
    const proj = path.resolve(need(pos[0], 'папка проекта'));
    if (!fs.existsSync(proj) || !fs.statSync(proj).isDirectory()) fail(`папки ${proj} нет`);
    if (proj === ROOT) fail('это папка самого Экрана — у него свои хуки в .claude/settings.json');
    const prior = read(path.join(DATA, 'attached.json'), null);
    if (prior && prior.project !== proj) fail(`этот экран уже подключён к ${prior.project}. Сначала: screen detach`);
    const name = path.basename(DATA);
    const tag = tagOf(name);
    const port = String(process.env.SCREEN_PORT || '5198');
    if (!/^\d{2,5}$/.test(port)) fail(`порт должен быть числом, а не «${port}»`);
    const title = String(g.project?.name ?? '').replace(/[\r\n\u2028\u2029]+/g, ' ');
    const file = path.join(proj, '.claude', 'settings.local.json');
    const lfile = path.join(proj, '.claude', 'launch.json');
    const existed = prior ? prior.existed : fs.existsSync(file);
    const launchExisted = prior ? prior.launchExisted : fs.existsSync(lfile);
    const dirExisted = prior ? prior.dirExisted : fs.existsSync(path.dirname(file));

    // ничего не меняем, пока не убедились, что оба чужих файла читаются
    let st = {};
    if (fs.existsSync(file)) {
      try {
        st = JSON.parse(fs.readFileSync(file, 'utf8'));
      } catch (e) {
        fail(`${file} не читается как JSON (${e.message}). Ничего не изменено — сначала почини файл`);
      }
      if (typeof st !== 'object' || st === null || Array.isArray(st)) fail(`${file}: ожидался объект настроек. Ничего не изменено`);
    }
    let launch = { version: '0.0.1', configurations: [] };
    let launchOk = true;
    if (fs.existsSync(lfile)) {
      try {
        launch = JSON.parse(fs.readFileSync(lfile, 'utf8'));
        if (!Array.isArray(launch.configurations)) launch.configurations = [];
      } catch {
        launchOk = false; // чужой файл не читается — не трогаем его, экран можно открыть по адресу
      }
    }
    // короткая команда: чат проекта пишет «ekran-имя list», и на неё можно дать разрешение одной строкой
    const wrapper = path.join(DATA, 'screen');
    const short = `ekran-${name.replace(/[^a-z0-9-]/gi, '-')}`;
    const bin = path.join(process.env.HOME ?? '', '.local', 'bin');
    const launcher = path.join(bin, short);
    const canShort = !!process.env.HOME && fs.existsSync(bin) && (process.env.PATH ?? '').split(':').includes(bin);
    if (canShort && fs.existsSync(launcher)) {
      const cur = fs.readFileSync(launcher, 'utf8');
      if (!cur.includes(MARK)) fail(`${launcher} уже есть и это не команда Экрана. Ничего не изменено — назови папку экрана иначе`);
      if (!cur.includes(shq(wrapper))) fail(`команда ${short} уже занята другим экраном. Ничего не изменено — назови папку экрана иначе`);
    }

    // исходники чужих файлов — чтобы снятие вернуло их байт в байт
    if (!prior) {
      for (const [src, copy] of [[file, 'attached.settings.orig.json'], [lfile, 'attached.launch.orig.json']]) {
        if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DATA, copy));
        else fs.rmSync(path.join(DATA, copy), { force: true });
      }
    }
    // Программа — с полки версий, если там что-то есть: тогда правки в рабочей папке Экрана проект не задевают.
    const oldPin = pinOf();
    const pinned = opt.live ? null : (oldPin && fs.existsSync(path.join(oldPin.dir, 'screen', 'tools', 'screen.mjs')) ? oldPin : listReleases().at(-1)) ?? null;
    const app = pinned ? pinned.dir : HERE ? HERE.from : ROOT;
    const { serve } = writeWrappers(app, port, title);
    if (pinned) write(path.join(DATA, 'attached.pin.json'), { version: pinned.version, dir: pinned.dir, at: oldPin?.version === pinned.version ? oldPin.at : now(), prev: oldPin?.version === pinned.version ? (oldPin.prev ?? null) : (oldPin?.version ?? null) });
    else fs.rmSync(path.join(DATA, 'attached.pin.json'), { force: true });
    let cmd = shq(wrapper);
    if (canShort) {
      fs.writeFileSync(launcher, `#!/bin/sh\n# ${MARK} — команда экрана «${title}». Убирается: screen detach.\nexec ${shq(wrapper)} "$@"\n`);
      fs.chmodSync(launcher, 0o755);
      cmd = short;
    }
    const strict = !!opt.strict;
    const q = shq(wrapper);
    // «|| true» и мягкий stop-check: если Экран сломан или удалён, работа в проекте идёт как шла
    const ours = ourHooks(q, strict, tag);
    st.hooks = stripOurs(st.hooks ?? {}, tag);
    for (const [event, entry] of Object.entries(ours)) (st.hooks[event] ??= []).push(...[entry].flat());
    // разрешение на команду Экрана — иначе приложение спрашивало бы пользователя на каждом вызове
    const wanted = cmd === short ? [`Bash(${short})`, `Bash(${short} *)`] : [];
    const had = new Set(st.permissions?.allow ?? []);
    const allow = prior ? (prior.allow ?? []) : wanted.filter((x) => !had.has(x)); // снимать будем только то, что добавили сами
    if (wanted.length) {
      st.permissions ??= {};
      st.permissions.allow = [...new Set([...(st.permissions.allow ?? []), ...wanted])];
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    write(realTarget(file), st);
    // запуск экрана из самого проекта
    const launchName = `ekran-${name}`;
    if (launchOk) {
      launch.configurations = launch.configurations.filter((c) => c?.name !== launchName);
      launch.configurations.push({ name: launchName, runtimeExecutable: 'sh', runtimeArgs: [serve], port: Number(port) });
      write(realTarget(lfile), launch);
    }
    // после подключения чат проекта один раз сверяет правила проекта и экрана и показывает итог пузырём (check: 'due' → { done, bubble })
    write(path.join(DATA, 'attached.json'), { project: proj, file, existed, dirExisted, at: now(), check: prior?.check ?? 'due', soft: !strict, port, cmd, tag, launcher: canShort ? launcher : null, allow, launchFile: launchOk ? lfile : null, launchName, launchExisted });
    regSave([...regLoad().filter((x) => x.data !== DATA), { name, title, data: DATA, project: proj, port }]);
    console.log(
      `экран подключён к ${proj}\n  добавлено 4 хука в .claude/settings.local.json (четвёртый держит сторожа сам) (${existed ? 'остальное в файле не тронуто' : 'файла раньше не было'})\n  режим: ${strict ? 'строгий — чат не закончит ход, пока не разберёт сообщение и не ответит на комментарии' : 'мягкий — Экран только напоминает и никогда не мешает закончить ход'}\n  команды из проекта: ${cmd} <команда>${wanted.length ? ' (разрешение на неё добавлено)' : ''}\n  экран из проекта: ${launchOk ? `конфигурация «${launchName}» в .claude/launch.json` : 'launch.json проекта не читается — он не тронут, экран открывать по адресу'} — ${URL_BASE}\n  программа: ${pinned ? `версия ${pinned.version} с полки — правки в рабочей папке Экрана сюда не попадают до команды update` : 'рабочая папка Экрана, напрямую (на полке нет версий: screen publish, затем update)'}\n  снять: screen detach — уйдёт только своё, данные экрана останутся`,
    );
  },

  /**
   * Включить Экран в проекте из плагина Claude Code (find-plugin). Зовёт его запускатель bin/ekran (screen/tools/plugin.mjs),
   * он же задаёт SCREEN_DATA=<проект>/.ekran/screen и SCREEN_PORT. Как attach, только хуки и сторожа держит сам плагин:
   * в проекте меняется одно — разрешение на команду ekran в .claude/settings.local.json (снимать будем только своё).
   */
  'plugin-on'({ opt }) {
    if (process.env.EKRAN_PLUGIN !== '1' || !process.env.SCREEN_DATA) fail(Ts('plugin-on зовёт только плагин: ekran start', 'plugin-on is called only by the plugin: ekran start'));
    const proj = path.resolve(need(typeof opt.project === 'string' ? opt.project : undefined, '--project <папка проекта>'));
    if (!fs.existsSync(proj) || !fs.statSync(proj).isDirectory()) fail(`папки ${proj} нет`);
    const port = String(process.env.SCREEN_PORT || '');
    if (!/^\d{2,5}$/.test(port)) fail('нужен SCREEN_PORT');
    const prior = read(path.join(DATA, 'attached.json'), null);
    if (prior && !prior.plugin) fail(Ts('этот экран подключён командой attach — плагин его не трогает', 'this screen was attached with the attach command — the plugin leaves it alone'));
    let made = false;
    if (!fs.existsSync(F.graph)) {
      if (hasAnyData()) fail(LOST());
      if (opt.lang != null && !['ru', 'en'].includes(opt.lang)) fail('язык экрана: --lang ru или --lang en');
      const lang = opt.lang ?? defaultLang();
      const en = lang === 'en';
      const at = now();
      const name = typeof opt.name === 'string' && opt.name.trim() ? opt.name.trim() : path.basename(proj);
      for (const d of [F.messages, F.reports, F.media]) fs.mkdirSync(d, { recursive: true });
      const g = { version: 1, project: { name, description: en ? 'Everything I ask Claude in this project' : 'Всё, о чём я прошу Claude в этом проекте' }, updatedAt: at, focus: null, categories: DEFAULT_CATEGORIES.map(({ subEn, ...c }) => (en ? { ...c, title: c.titleEn, sub: subEn } : { ...c })), bubbles: [], links: [] };
      write(F.comments, []);
      const seenVersion = Math.max(0, ...whatsNew().map((e) => e.version));
      write(F.state, seenVersion ? { seenVersion } : {});
      write(F.settings, { detail: 'full', theme: 'light', density: 'airy', motion: 'auto', lang, content: lang });
      if (!opt.empty) putLessons(g, lang);
      write(F.graph, g);
      made = true;
    }
    // данные Экрана — не часть проекта: своя .gitignore внутри .ekran, общий .gitignore проекта не трогаем
    const gi = path.join(path.dirname(DATA), '.gitignore');
    if (!fs.existsSync(gi)) fs.writeFileSync(gi, '# Ekran: local screen data, not part of the project\n*\n');
    // разрешение на команду ekran — иначе приложение спрашивало бы на каждом вызове
    const file = path.join(proj, '.claude', 'settings.local.json');
    const existed = prior ? prior.existed : fs.existsSync(file);
    const dirExisted = prior ? prior.dirExisted : fs.existsSync(path.dirname(file));
    let st = {};
    if (fs.existsSync(file)) {
      try {
        st = JSON.parse(fs.readFileSync(file, 'utf8'));
      } catch (e) {
        fail(`${file} не читается как JSON (${e.message}). Ничего не изменено — сначала почини файл`);
      }
      if (typeof st !== 'object' || st === null || Array.isArray(st)) fail(`${file}: ожидался объект настроек. Ничего не изменено`);
    }
    const wanted = ['Bash(ekran)', 'Bash(ekran *)'];
    const had = new Set(st.permissions?.allow ?? []);
    const allow = [...new Set([...(prior?.allow ?? []), ...wanted.filter((x) => !had.has(x))])];
    if (wanted.some((x) => !had.has(x))) {
      st.permissions ??= {};
      st.permissions.allow = [...new Set([...(st.permissions.allow ?? []), ...wanted])];
      fs.mkdirSync(path.dirname(file), { recursive: true });
      write(realTarget(file), st);
    }
    write(path.join(DATA, 'attached.json'), { plugin: true, project: proj, file, existed, dirExisted, at: prior?.at ?? now(), check: prior?.check ?? 'due', soft: true, port, cmd: 'ekran', tag: null, launcher: null, allow, launchFile: null, launchName: null, launchExisted: false });
    console.log(
      made
        ? Ts(`Экран включён в ${proj}\n  данные: ${DATA}\n  адрес: ${URL_BASE}\n  команды: ekran <команда> (разрешение добавлено в .claude/settings.local.json)`, `Ekran is on in ${proj}\n  data: ${DATA}\n  address: ${URL_BASE}\n  commands: ekran <command> (permission added to .claude/settings.local.json)`)
        : Ts(`Экран в ${proj} уже был включён — данные на месте\n  адрес: ${URL_BASE}`, `Ekran in ${proj} was already on — the data is in place\n  address: ${URL_BASE}`),
    );
  },

  /** Положить нынешнюю программу на полку. Только из рабочей папки, только после записи правок и прошедшей самопроверки. */
  publish({ opt }) {
    if (HERE) fail(`эта программа сама взята с полки (${HERE.version}). Класть на полку можно только из рабочей папки Экрана: ${HERE.from}`);
    // Заметка «Что нового» для версии больше не обязательна: окно новинок выключено по умолчанию (24.11.2026).
    // Список изменений для друзей собирается в архив из заметок выпусков (--note) и, если есть, из docs/whats-new.json.
    const git = (...a) => execFileSync('git', ['-C', ROOT, ...a], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    let dirty;
    try {
      dirty = git('status', '--porcelain').trim();
    } catch {
      fail('у программы нет истории правок (git) — на полку класть нечего');
    }
    if (dirty && !opt.dirty) fail(`в программе есть незаписанные правки — сначала доделай и запиши их (git commit):\n${dirty.split('\n').slice(0, 8).join('\n')}`);
    if (!opt['skip-test']) {
      const env = { ...process.env };
      for (const k of ['SCREEN_DATA', 'SCREEN_PORT', 'SCREEN_OFF', 'SCREEN_NOW', 'SCREEN_RELEASES']) delete env[k];
      try {
        execFileSync('node', [path.join(ROOT, 'screen', 'tools', 'selftest.mjs')], { env, stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 });
      } catch (e) {
        const tail = String(e.stdout ?? '').split('\n').filter((l) => /^✗|Не прошл/.test(l)).slice(0, 8).join('\n');
        fail(`самопроверка не прошла — версия на полку не положена\n${tail}`);
      }
    }
    const all = listReleases();
    const n = (all.at(-1)?.n ?? 0) + 1;
    const version = `v${n}`;
    const dir = path.join(RELEASES, version);
    const tmp = `${dir}.tmp-${process.pid}`;
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.mkdirSync(tmp, { recursive: true });
    let count = 0;
    // собственные умения этого проекта (скиллы) в выпуски не идут — они только здесь
    const own = read(path.join(ROOT, 'screen', 'tools', 'export.json'), { exclude: [] }).exclude.filter((x) => x.startsWith('.claude/'));
    // Файлы — из записанной истории (HEAD), а не из рабочей папки: самопроверка идёт минутами, и за это время соседний чат
    // успевал начать правку — его недоделанное уезжало в версию (v60 у проектов не прошла самопроверку, 12.12.2026).
    // С --dirty (нарочно незаписанное) — как раньше, из рабочей папки.
    const head = opt.dirty ? '' : git('rev-parse', 'HEAD').trim();
    const list = opt.dirty ? git('ls-files', '-co', '--exclude-standard', '-z') : git('ls-tree', '-r', '-z', '--name-only', head);
    for (const f of list.split('\0')) {
      if (!f) continue;
      if (own.some((x) => (x.endsWith('/') ? f.startsWith(x) : f === x))) continue;
      const to = path.join(tmp, f);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      if (opt.dirty) {
        if (!fs.existsSync(path.join(ROOT, f))) continue;
        fs.copyFileSync(path.join(ROOT, f), to);
      } else {
        fs.writeFileSync(to, execFileSync('git', ['-C', ROOT, 'show', `${head}:${f}`], { maxBuffer: 256 * 1024 * 1024 }));
        const mode = fs.statSync(path.join(ROOT, f), { throwIfNoEntry: false })?.mode;
        if (mode) fs.chmodSync(to, mode & 0o777);
      }
      count++;
    }
    // собранная страница едет вместе с версией: проект сразу работает в обычном режиме, а не в режиме для разработки.
    // Не собралась — версия всё равно годится: экран покажет страницу из исходников и соберёт её сам.
    let page = 'нет';
    try {
      const built = buildPage(ROOT);
      if (built.ok && fs.existsSync(path.join(ROOT, 'dist', 'index.html'))) {
        fs.cpSync(path.join(ROOT, 'dist'), path.join(tmp, 'dist'), { recursive: true });
        page = built.stamp;
      } else if (!built.ok) console.log(`  страница не собрана (${String(built.error).split('\n')[0].slice(0, 160)}) — версия уйдёт без неё`);
    } catch (e) {
      console.log(`  страница не собрана (${e.message}) — версия уйдёт без неё`);
    }
    // зависимости: мгновенная копия (на этом диске она не занимает места), иначе ссылка на папку рабочей копии
    const nm = path.join(ROOT, 'node_modules');
    let deps = 'нет';
    if (fs.existsSync(nm)) {
      deps = 'ссылка';
      if (!opt['link-deps']) {
        try {
          execFileSync('cp', ['-c', '-R', nm, path.join(tmp, 'node_modules')], { stdio: 'pipe' });
          deps = 'копия';
          // кэши страниц на других портах — не часть версии: проект соберёт свой при первом запуске
          for (const f of fs.readdirSync(path.join(tmp, 'node_modules'))) if (/^\.vite-\d+$/.test(f)) fs.rmSync(path.join(tmp, 'node_modules', f), { recursive: true, force: true });
        } catch {
          fs.rmSync(path.join(tmp, 'node_modules'), { recursive: true, force: true });
        }
      }
      if (deps === 'ссылка') fs.symlinkSync(nm, path.join(tmp, 'node_modules'));
    }
    let commit = '';
    try {
      commit = git('rev-parse', '--short', 'HEAD').trim();
    } catch {
      /* история пуста */
    }
    const note = typeof opt.note === 'string' ? opt.note.replace(/[\r\n]+/g, ' ').trim() : '';
    write(path.join(tmp, 'release.json'), { version, at: now(), commit, note, from: ROOT, schema: SCHEMA, files: count, deps, ...(dirty ? { dirty: true } : {}) });
    fs.renameSync(tmp, dir);
    console.log(`версия ${version} на полке: ${count} файлов, зависимости — ${deps}, собранная страница — ${page === 'нет' ? 'нет' : 'есть'}${commit ? `, запись ${commit}` : ''}${note ? `\n  что нового: ${note}` : ''}\n  подключённые экраны её ещё не взяли. Взять: <команда экрана> update, список: screen versions`);
  },

  /** Запустить сам экран подключённого проекта из терминала: то же, что кнопка в панели приложения. */
  serve() {
    const sv = path.join(DATA, 'serve');
    if (!fs.existsSync(sv)) fail('запускать нечего: этот экран не подключён к проекту. Основной экран запускается кнопкой «ekran» или командой npm run dev');
    console.log(`экран: ${URL_BASE}, остановить — Ctrl+C`);
    try {
      execFileSync('sh', [sv], { stdio: 'inherit' });
    } catch {
      /* остановили руками */
    }
  },

  versions() {
    const all = listReleases();
    const pin = pinOf();
    if (!all.length) return console.log(`на полке пусто (${RELEASES}). Положить нынешнюю программу: screen publish --note "что нового"`);
    for (const r of all) console.log(`${r.version.padEnd(5)} ${String(r.at).slice(0, 16).replace('T', ' ')}  ${r.note || '—'}${pin?.version === r.version ? '   ← стоит на этом экране' : ''}`);
    if (read(path.join(DATA, 'attached.json'), null) && !pin) console.log('этот экран работает прямо из рабочей папки Экрана (без версии). Поставить версию: update');
    if (HERE) console.log(`эта команда сама запущена из версии ${HERE.version}`);
    const reg = regLoad().filter((x) => fs.existsSync(path.join(x.data, 'attached.json')));
    if (reg.length) {
      console.log('подключённые проекты:');
      for (const x of reg) {
        let v = 'рабочая папка';
        try {
          v = JSON.parse(fs.readFileSync(path.join(x.data, 'attached.pin.json'), 'utf8')).version;
        } catch {
          /* без закладки на версию */
        }
        // на паузе (пузырь project-pause) — не отстаёт, его нарочно не обновляют
        const tail = x.paused ? Ts(`  (на паузе с ${String(x.paused).slice(0, 10)}: не обновляется)`, `  (paused since ${String(x.paused).slice(0, 10)}: not updated)`) : all.at(-1) && v !== all.at(-1).version ? `  (есть новее: ${all.at(-1).version})` : '';
        console.log(`  ${(x.title || x.name).padEnd(18)} ${v}${tail}`);
      }
    }
  },

  /**
   * Проект на паузе (пузырь project-pause, 13.12.2026: «я с этим проектом больше не работаю… его больше не трогай»).
   * Экран в проекте не снимается: хуки, данные и версия остаются. Отметка `paused` в общем списке экранов —
   * update --all этот проект пропускает одной строкой, versions и виджет «Мои проекты» показывают его серым.
   *   pause                 кто на паузе
   *   pause <проект>        поставить паузу (короткое имя экрана или название проекта)
   *   pause <проект> --off  снять паузу
   */
  pause({ pos, opt }) {
    const reg = regLoad();
    if (!pos.length) {
      const on = reg.filter((x) => x.paused);
      if (!on.length) return console.log(Ts('на паузе нет ни одного проекта', 'no project is paused'));
      for (const x of on) console.log(Ts(`${x.title || x.name}: на паузе с ${String(x.paused).slice(0, 10)}`, `${x.title || x.name}: paused since ${String(x.paused).slice(0, 10)}`));
      return;
    }
    const want = pos.join(' ').trim().toLowerCase();
    const hit = reg.filter((x) => [x.name, x.title].some((v) => typeof v === 'string' && v.trim().toLowerCase() === want));
    if (hit.length !== 1) fail(Ts(`проект «${pos.join(' ')}» ${hit.length ? 'назван неоднозначно' : 'не найден'}. Подключённые: ${reg.map((x) => `${x.title || x.name} (${x.name})`).join(', ') || 'нет'}`, `project "${pos.join(' ')}" ${hit.length ? 'is ambiguous' : 'not found'}. Attached: ${reg.map((x) => `${x.title || x.name} (${x.name})`).join(', ') || 'none'}`));
    const x = hit[0];
    const label = x.title || x.name;
    // удалённый проект (пузырь projects-widget, 17.12.2026: папку удалили руками, а в списке он остался) — убрать запись.
    // Только если папки и правда нет: живой проект снимают командой detach из его папки, там ещё хуки и данные.
    if (opt.forget) {
      const gone = !fs.existsSync(x.data) && !(typeof x.project === 'string' && fs.existsSync(x.project));
      if (!gone) fail(Ts(`${label}: папка проекта на месте — убирать из списка нечего. Снять экран с живого проекта — detach из его папки, по слову пользователя`, `${label}: the project folder is still there — nothing to forget. To take the screen off a live project — detach from its folder, at the user's word`));
      regSave(reg.filter((y) => y !== x));
      return console.log(Ts(`${label}: папки больше нет — убран из общего списка экранов`, `${label}: its folder is gone — removed from the list of screens`));
    }
    if (opt.off) {
      if (!x.paused) return console.log(Ts(`${label}: и так не на паузе`, `${label}: not paused anyway`));
      delete x.paused;
      regSave(reg);
      return console.log(Ts(`${label}: пауза снята — update --all снова его обновляет`, `${label}: unpaused — update --all updates it again`));
    }
    if (x.paused) return console.log(Ts(`${label}: уже на паузе с ${String(x.paused).slice(0, 10)}`, `${label}: already paused since ${String(x.paused).slice(0, 10)}`));
    x.paused = now();
    regSave(reg);
    let v = null;
    try {
      v = JSON.parse(fs.readFileSync(path.join(x.data, 'attached.pin.json'), 'utf8')).version;
    } catch {
      /* без закладки на версию */
    }
    console.log(Ts(`${label}: на паузе${v ? `, экран остаётся на ${v}` : ''}. update --all его пропускает; снять — screen pause ${x.name} --off`, `${label}: paused${v ? `, the screen stays on ${v}` : ''}. update --all skips it; to undo — screen pause ${x.name} --off`));
  },

  /** Обновиться из нового архива (копия у друга): «положил архив — сказал „обновись“». Файлы программы заменяются,
      данные экрана (screen/data), установленные пакеты и личные настройки Claude остаются. В рабочей папке разработчика — нельзя. */
  upgrade({ pos, opt }) {
    if (fs.existsSync(path.join(ROOT, 'screen', 'tools', 'export.json'))) fail('это рабочая папка Экрана — здесь обновляются правками, а не архивом');
    // Обзор 30.11: раньше брался самый свежий Ekran-Claude…zip из «Загрузок» и со стола, без вопросов и без сверки версии —
    // подложенный файл с похожим именем заменил бы программу и её автоматику. Теперь: сам ставится только архив, который человек
    // положил в папку экрана или назвал; найденное в других местах только показывается. Версия старше или та же — отказ.
    const looks = (f) => /^Ekran-Claude.*\.zip$/i.test(f);
    const fresh = (list) => list.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
    const inDir = (d) => (fs.existsSync(d) ? fs.readdirSync(d).filter(looks).map((f) => path.join(d, f)) : []);
    const day = (f) => new Date(fs.statSync(f).mtimeMs).toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
    let zip = pos[0] ? path.resolve(pos[0].replace(/^~(?=\/)/, os.homedir())) : null;
    // «Обновись» с открытой страницы (решение 288): свежая версия берётся с GitHub, архив пересылать не нужно.
    let fromGithub = false;
    if (!zip && opt.github) {
      const src = process.env.SCREEN_UPDATE_ZIP || GITHUB_ZIP;
      zip = path.join(os.tmpdir(), `ekran-github-${Date.now()}.zip`);
      try {
        if (/^https?:/.test(src)) {
          const r = spawnSync('curl', ['-sSfL', '-m', '120', '-o', zip, src], { timeout: 130000 });
          if (r.status !== 0) throw new Error(String(r.stderr || `код ${r.status}`).trim());
        } else fs.copyFileSync(path.resolve(src), zip);
      } catch (e) {
        fs.rmSync(zip, { force: true });
        fail(`не удалось скачать новую версию с GitHub (${GITHUB_PAGE}): ${e.message}. Нет интернета или страница недоступна — попробуй позже или поставь из архива: screen upgrade "<путь к архиву>"`);
      }
      fromGithub = true;
    }
    if (!zip) {
      zip = fresh(inDir(ROOT))[0] ?? null;
      if (!zip) {
        const near = fresh([path.dirname(ROOT), path.join(os.homedir(), 'Downloads'), path.join(os.homedir(), 'Desktop')].flatMap(inDir));
        if (near.length)
          fail(
            `в папке экрана архива нет. Похожие файлы нашлись в других местах — сам я их не ставлю: покажи человеку список и спроси, какой его.\n${near
              .slice(0, 5)
              .map((f) => `  ${f}  (от ${day(f)})`)
              .join('\n')}\nПоставить названный: screen upgrade "<путь к архиву>"`,
          );
        fail('не нашёл архив Ekran-Claude…zip. Свежая версия есть на GitHub: screen upgrade --github. Или положи архив в папку экрана, или назови путь: screen upgrade "<путь к архиву>"');
      }
    }
    if (!fs.existsSync(zip)) fail(`архива нет: ${zip}`);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ekran-upgrade-'));
    try {
      try {
        unpackZip(zip, tmp);
      } catch {
        fail(`архив ${path.basename(zip)} не открывается: он повреждён или скачался не целиком. Программа и данные не тронуты. Скачай архив заново`);
      }
      const src = [path.join(tmp, 'ekran-claude'), ...fs.readdirSync(tmp).map((d) => path.join(tmp, d))].find((d) => fs.existsSync(path.join(d, 'screen', 'tools', 'screen.mjs'))) ?? path.join(tmp, 'ekran-claude');
      if (!fs.existsSync(path.join(src, 'screen', 'tools', 'screen.mjs'))) fail(`в архиве ${path.basename(zip)} нет программы Экрана`);
      const numOf = (dir) => {
        try {
          const n = parseInt(fs.readFileSync(path.join(dir, 'VERSION'), 'utf8'), 10);
          return Number.isFinite(n) ? n : null;
        } catch {
          return null;
        }
      };
      const was = numOf(ROOT);
      const next = numOf(src);
      const show = (n) => (n == null ? 'без номера' : `0.${n}`);
      if (was != null && next != null && next < was && !opt.force) fail(`${fromGithub ? 'версия на GitHub' : `архив ${path.basename(zip)}`} старее программы: в нём версия ${show(next)}, а стоит ${show(was)}. Не ставлю. Нужно именно вернуться назад — скажи это человеку и повтори с --force`);
      if (was != null && next != null && next === was && !opt.force) fail(`${fromGithub ? 'на GitHub' : `в архиве ${path.basename(zip)}`} та же версия ${show(was)}, что уже стоит. Ставить нечего. Переставить заново: --force`);
      // данные обновление не трогает, но копию перед ним делаем: вернуть можно будет всё
      try {
        if (fs.existsSync(F.graph)) snapshot(DATA, { force: true, reason: `перед обновлением программы до ${show(next)}` });
      } catch {
        /* копия не снялась — обновление программы данные не меняет, идём дальше */
      }
      const keep = (rel) => rel.startsWith('screen/data') || rel.startsWith('node_modules') || rel === '.claude/settings.local.json' || (rel === 'screen/tools/defaults.json' && fs.existsSync(path.join(ROOT, rel)));
      const myLang = screenLang();
      const oldPkg = fs.existsSync(path.join(ROOT, 'package.json')) ? fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8') : '';
      // правки человека в правилах и настройках не пропадают: прежние файлы ложатся рядом, в папку «до обновления»
      const mine = new Set(['CLAUDE.md', '.claude/settings.json', '.claude/launch.json', 'README.md']);
      const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
      const aside = path.join(ROOT, 'до-обновления', `${show(was)}-${stamp}`);
      const saved = [];
      let n = 0;
      const walk = (d) => {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          const full = path.join(d, e.name);
          const rel = path.relative(src, full).split(path.sep).join('/');
          if (keep(rel) || e.isSymbolicLink()) continue; // ссылки из архива не идём: они могут вести за его пределы
          if (e.isDirectory()) walk(full);
          else {
            const to = path.join(ROOT, rel);
            if (mine.has(rel) && fs.existsSync(to) && !fs.readFileSync(to).equals(fs.readFileSync(full))) {
              fs.mkdirSync(path.dirname(path.join(aside, rel)), { recursive: true });
              fs.copyFileSync(to, path.join(aside, rel));
              saved.push(rel);
            }
            fs.mkdirSync(path.dirname(to), { recursive: true });
            fs.copyFileSync(full, to);
            if (rel.endsWith('.sh')) fs.chmodSync(to, 0o755);
            n++;
          }
        }
      };
      walk(src);
      // Страница на GitHub собрана по-английски: правила для Claude там английские, русские лежат в docs/ru.
      // У русского экрана правила остаются русскими.
      const ruRules = path.join(src, 'docs', 'ru', 'CLAUDE.md');
      if (myLang === 'ru' && fs.existsSync(ruRules) && !/[а-яё]{4}/i.test(fs.readFileSync(path.join(src, 'CLAUDE.md'), 'utf8').slice(0, 400))) fs.copyFileSync(ruRules, path.join(ROOT, 'CLAUDE.md'));
      // и новые экраны в этой копии тоже заводятся по-русски
      if (myLang === 'ru' && /"en"/.test(fs.existsSync(path.join(ROOT, 'screen', 'tools', 'defaults.json')) ? fs.readFileSync(path.join(ROOT, 'screen', 'tools', 'defaults.json'), 'utf8') : '')) fs.writeFileSync(path.join(ROOT, 'screen', 'tools', 'defaults.json'), JSON.stringify({ lang: 'ru' }, null, 2) + '\n');
      const pkgChanged = oldPkg !== fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8');
      if (pkgChanged || !fs.existsSync(path.join(ROOT, 'node_modules'))) execFileSync('npm', ['install', '--no-audit', '--no-fund'], { cwd: ROOT, stdio: 'ignore' });
      console.log(
        `обновлено с ${show(was)} до ${show(next)} ${fromGithub ? `с GitHub (${GITHUB_PAGE})` : `из архива ${path.basename(zip)} (от ${day(zip)})`}: заменено файлов ${n}${pkgChanged ? ', пакеты доставлены' : ''}. Твои задачи и отчёты на месте, копия данных сделана.` +
          (saved.length ? `\nПрежние ${saved.join(', ')} отличались от новых — они сохранены в ${path.relative(ROOT, aside)}: если человек что-то дописывал туда сам, перенеси его правки в новые файлы.` : '') +
          `\nДальше: перезапусти экран (останови и запусти снова) и обнови страницу.`,
      );
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
      if (fromGithub) fs.rmSync(zip, { force: true });
    }
  },

  /** Переключить подключённый экран на версию с полки: последнюю, названную, прошлую (--back) или рабочую папку (--live). */
  update({ pos, opt }) {
    if (opt.all) {
      // «Обнови все проекты»: программа одна, у каждого проекта только своя закладка на версию — переставляем все разом.
      const list = regLoad().filter((x) => fs.existsSync(path.join(x.data, 'attached.json')));
      if (!list.length) fail('подключённых экранов нет: обновлять нечего');
      for (const x of list) {
        // на паузе (пузырь project-pause): проект не трогаем, только говорим об этом одной строкой
        if (x.paused) {
          let v = null;
          try {
            v = JSON.parse(fs.readFileSync(path.join(x.data, 'attached.pin.json'), 'utf8')).version;
          } catch {
            /* без закладки на версию */
          }
          console.log(Ts(`• ${x.title || x.name}: на паузе${v ? ` (${v})` : ''}, не обновляю — снять: screen pause ${x.name} --off`, `• ${x.title || x.name}: paused${v ? ` (${v})` : ''}, not updating — to undo: screen pause ${x.name} --off`));
          continue;
        }
        let out;
        try {
          out = execFileSync(process.execPath, [SELF, 'update', ...(opt.back ? ['--back'] : pos[0] ? [pos[0]] : [])], { env: { ...process.env, SCREEN_DATA: x.data, SCREEN_PORT: String(x.port ?? '') }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
        } catch (e) {
          out = String(e.stderr || e.stdout || e.message);
        }
        console.log(`• ${x.title || x.name}: ${out.trim().split('\n')[0].replace(/^экран «[^»]*»: /, '')}`);
      }
      // Обратный путь: заодно забираем журналы действий проектов — что пользователь там открывал и нажимал (без текста).
      // Они ложатся во «Входящие» рабочей папки одной записью: Claude разберёт её как обычную просьбу.
      if (!opt.back && !fs.existsSync(path.join(DATA, 'attached.json')) && fs.existsSync(F.graph) && process.env.SCREEN_FEEDBACK !== '0') {
        const parts = [];
        // журналы и доля лимитов проекта на паузе не нужны: им не пользуются (пузырь project-pause)
        for (const x of list.filter((y) => !y.paused)) {
          const lines = [];
          try {
            const u = execFileSync(process.execPath, [SELF, 'usage'], { env: { ...process.env, SCREEN_DATA: x.data, SCREEN_OFF: '1' }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
            if (u && !/журнал действий пуст/.test(u)) lines.push(...u.split('\n').slice(0, 7));
          } catch {
            /* журнал проекта не прочитался — обновление от этого не зависит */
          }
          // Сколько лимитов Экран берёт в этом проекте — по журналам разговоров Claude Code (пользователь разрешил читать их 01.12.2026).
          // Только числа: слова разговоров не читаются и никуда не идут.
          const share = updateLimitsLine(x.project);
          if (share) {
            lines.push(share);
            console.log(`  ${x.title || x.name}: ${share}`);
          }
          if (lines.length) parts.push(`${x.title || x.name}:\n${lines.join('\n')}`);
        }
        // Пожелания разработчику, оставленные кнопкой в проектах (и в этой копии, если она из архива), — в ту же запись.
        const w = takeWishes(wishPlaces(list));
        try {
          if (w.items.length && !DEV_HOME) {
            console.log(`записи разработчику (${journalCount(w.items)}) собраны в файл: ${packWishes(w.items, opt.out)}\n  перешли его тому, кто дал тебе программу`);
            w.done();
          }
          // рядом с журналами — кандидаты в скиллы: дела, повторившиеся во всех проектах три раза и больше (пузырь skill-mining)
          let skillText = null;
          try {
            skillText = skillsAutoText();
          } catch (e) {
            console.log(`поиск кандидатов в скиллы не прошёл: ${String(e.message).split('\n')[0]}`);
          }
          if (skillText) console.log(Ts(`кандидаты в скиллы и скиллы без дела — во «Входящих» (screen skills)`, `skill candidates and idle skills are in the Inbox (screen skills)`));
          // на что пользователь ругался во всех проектах (журнал ошибок, пузырь anger-watch): повторы без проверки — первыми
          const slipK = slipKinds(loadSlips(), SLIP_DAYS);
          const slipText = slipK.length ? Ts(`На что пользователь ругался за ${SLIP_DAYS} дней (журнал ошибок, screen slip). Повтор без проверки — сделай проверкой в программе или спроси, как в пузыре «Сделать проверкой?»:\n${slipK.slice(0, 10).map((x) => `×${x.n} ${x.kind} (${x.projects.join(', ')})${x.fixed ? ` — ${slipFixedText(x.fixed)}` : x.n >= 2 ? Ts(' — проверки нет', ' — no check') : ''}`).join('\n')}`, `What the user complained about in ${SLIP_DAYS} days (the mistake log, screen slip). A repeat without a check — make it a check in the program or ask, as in the "Make it a check?" bubble:\n${slipK.slice(0, 10).map((x) => `×${x.n} ${x.kind} (${x.projects.join(', ')})${x.fixed ? ` — ${slipFixedText(x.fixed)}` : x.n >= 2 ? ' — no check' : ''}`).join('\n')}`) : null;
          if (slipText) console.log(Ts(`журнал ошибок: ${slipK.length} видов, повторов без проверки — ${slipK.filter((x) => x.n >= 2 && !x.fixed).length} (во «Входящих»)`, `mistake log: ${slipK.length} kinds, repeats without a check — ${slipK.filter((x) => x.n >= 2 && !x.fixed).length} (in the Inbox)`));
          const sections = [...(w.items.length && DEV_HOME ? [journalText(w.items)] : []), ...(skillText ? [skillText] : []), ...(slipText ? [slipText] : []), ...(parts.length ? [`Журналы действий проектов при обновлении и доля Экрана в лимитах каждого проекта. Посмотри, чем пользователь пользуется, а чем нет, сколько лимитов берёт Экран, и предложи правки.\n\n${parts.join('\n\n')}`] : [])];
          if (sections.length) {
            const id = inboxNote(sections.join('\n\n'), { from: 'update', ...(w.items.length && DEV_HOME ? journalMeta(w.items) : {}) });
            if (DEV_HOME) w.done();
            console.log(`${w.items.length && DEV_HOME ? `записи разработчику (${journalCount(w.items)})${parts.length ? ' и журналы действий проектов' : ''}` : 'журналы действий проектов'} легли во «Входящие»: ${id}`);
          }
        } catch (e) {
          w.back();
          console.log(`пожелания разработчику не отправлены, остались на месте: ${e.message}`);
        }
      }
      // после обновления — обход «слушаются ли проекты»: новые нарушения правил пользователя видно сразу
      if (!opt.back && !fs.existsSync(path.join(DATA, 'attached.json')) && fs.existsSync(F.graph)) {
        // своим процессом: обход пишет данные и берёт замок сам, а update --all идёт без замка
        try {
          process.stdout.write(execFileSync(process.execPath, [SELF, 'obey'], { env: process.env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
        } catch (e) {
          console.log(`обход «слушаются ли проекты» не прошёл: ${String(e.stderr || e.message).trim().split('\n')[0]}`);
        }
      }
      const held = list.filter((x) => x.paused).length;
      return console.log(`проектов: ${list.length}${held ? `, из них на паузе: ${held}` : ''}. Открытые экраны и сторожа перезапустятся сами: в чаты проектов идти не нужно.`);
    }
    const att = read(path.join(DATA, 'attached.json'), null) ?? fail('обновлять нечего: этот экран не подключён к проекту и работает прямо из рабочей папки Экрана');
    const all = listReleases();
    const pin = pinOf();
    const g = loadGraph();
    const title = String(g.project?.name ?? '').replace(/[\r\n\u2028\u2029]+/g, ' ');
    // Сторож проекта ещё работает по-старому. Забираем у него место: он уйдёт сам, приложение разбудит чат проекта,
    // и тот запустит сторожа заново — уже новой версии. Пользователю идти в тот чат не нужно.
    const handOver = () => {
      if (!wakeOn()) return ' Сторож там выключен.';
      if (!watchAlive()) return ' Сторож там не запущен: чат проекта запустит его сам при первом же сообщении.';
      // сторож старой версии при этой отметке ушёл бы и до следующего хода чата никого бы не будил — пусть работает по-старому
      if (!watchFile().relay) return ' Сторож там работает по-старому и продолжит ждать; новая версия сменит его, когда он в следующий раз разбудит чат.';
      saveWatch({ owner: `update-${Date.now().toString(36)}` });
      return ' Сторож старой версии сам передаст место сторожу новой — идти в тот чат не нужно.';
    };
    const restart = `Команды и хуки уже работают по-новому. Открытый экран перезапустится сам за несколько секунд — обнови страницу. Если он был запущен до 19.11.2026, один раз перезапусти его руками: останови и запусти «${att.launchName ?? 'ekran'}».`;
    if (opt.live) {
      const dev = HERE ? HERE.from : ROOT;
      if (!fs.existsSync(path.join(dev, 'screen', 'tools', 'screen.mjs'))) fail(`рабочей папки Экрана нет на месте: ${dev}`);
      writeWrappers(dev, att.port, title);
      fs.rmSync(path.join(DATA, 'attached.pin.json'), { force: true });
      return console.log(`экран «${title}» теперь работает прямо из рабочей папки Экрана (${dev}): каждая правка там сразу видна здесь. ${restart}${handOver()}`);
    }
    let target;
    if (opt.back) {
      if (!pin?.prev) fail('прошлой версии нет: этот экран ещё не обновлялся');
      target = all.find((r) => r.version === pin.prev) ?? fail(`прошлой версии ${pin.prev} на полке уже нет. Есть: ${all.map((r) => r.version).join(', ') || 'ничего'}`);
    } else if (pos[0]) target = all.find((r) => r.version === pos[0]) ?? fail(`версии ${pos[0]} на полке нет. Есть: ${all.map((r) => r.version).join(', ') || 'ничего'}`);
    else target = all.at(-1) ?? fail('на полке нет ни одной версии. В рабочей папке Экрана: screen publish');
    // хуки проекта — по нынешнему набору: без этого новые хуки (например, сторож от хука конца хода) до проектов не доходили
    const syncHooks = () => {
      if (att.plugin || !att.tag || !att.file || !fs.existsSync(att.file)) return false;
      try {
        const st = read(att.file, {}) ?? {};
        const before = JSON.stringify(st.hooks ?? {});
        st.hooks = stripOurs(st.hooks ?? {}, att.tag);
        for (const [event, entry] of Object.entries(ourHooks(shq(path.join(DATA, 'screen')), att.soft === false, att.tag))) (st.hooks[event] ??= []).push(...[entry].flat());
        if (JSON.stringify(st.hooks) === before) return false;
        write(realTarget(att.file), st);
        return true;
      } catch {
        /* испорченный файл настроек проекта не мешает обновлению: хуки останутся прежними */
        return false;
      }
    };
    // Версия та же, а хуков в проекте может не хватать: сверяем сам набор, а не номер версии (пузырь main-repair-2;
    // разбор promises-audit, случай 23: «стоит во всех проектах», а в проектах было 3 хука из 10). Раньше здесь был выход до сверки.
    if (pin?.version === target.version) return console.log(`здесь уже стоит ${target.version}${all.at(-1).version === target.version ? ' — новее на полке нет' : ''}${syncHooks() ? '. Хуки проекта были не все — поставлены заново' : ''}`);
    const dv = dataVersion(DATA);
    if (typeof target.schema === 'number' && dv != null && target.schema < dv) fail(`версия ${target.version} старее данных этого экрана (она понимает формат ${target.schema}, данные записаны в формате ${dv}). Ничего не изменено`);
    writeWrappers(target.dir, att.port, title);
    write(path.join(DATA, 'attached.pin.json'), { version: target.version, dir: target.dir, at: now(), prev: pin?.version ?? null });
    syncHooks();
    const from = pin ? Number(String(pin.version).slice(1)) : 0;
    const news = all.filter((r) => r.n > from && r.n <= target.n && r.note).map((r) => `  ${r.version}: ${r.note}`);
    console.log(`экран «${title}»: программа ${pin ? pin.version : 'из рабочей папки'} → ${target.version}. Данные не тронуты, копия сделана.${news.length ? `\nЧто нового:\n${news.join('\n')}` : ''}\n${restart}${handOver()}\nВернуть как было: ${att.cmd} update ${pin ? '--back' : '--live'}`);
  },

  detach({ pos }) {
    if (!process.env.SCREEN_DATA) fail('detach — для экрана другого проекта: задай SCREEN_DATA');
    const att = read(path.join(DATA, 'attached.json'), null);
    if (att?.plugin) fail(Ts('этот экран включён плагином Claude Code — снимается удалением плагина: claude plugin uninstall ekran@ekran. Данные в .ekran/screen проекта останутся.', 'this screen is turned on by the Claude Code plugin — remove it by uninstalling the plugin: claude plugin uninstall ekran@ekran. The data in the project\'s .ekran/screen stays.'));
    const proj = path.resolve(pos[0] ?? att?.project ?? fail('не хватает: папка проекта'));
    if (att && att.project !== proj) fail(`этот экран подключён к ${att.project}, а не к ${proj}. Ничего не изменено`);
    const name = path.basename(DATA);
    const tag = att?.tag ?? tagOf(name);
    const file = path.join(proj, '.claude', 'settings.local.json');
    const lfile = att?.launchFile ?? path.join(proj, '.claude', 'launch.json');
    const launchName = att?.launchName ?? `ekran-${name}`;
    /** Вернуть чужой файл: если после снятия он по смыслу равен исходному — исходными байтами. */
    const putBack = (target, value, origCopy, existedBefore) => {
      const orig = fs.existsSync(origCopy) ? fs.readFileSync(origCopy, 'utf8') : null;
      let origValue;
      try {
        origValue = orig == null ? undefined : JSON.parse(orig);
      } catch {
        origValue = undefined;
      }
      if (existedBefore === false && !Object.keys(value).filter((k) => !(k === 'version' && Object.keys(value).length <= 2)).some((k) => (Array.isArray(value[k]) ? value[k].length : true))) return fs.rmSync(target, { force: true });
      if (orig != null && origValue !== undefined && sameJson(origValue, value)) return fs.writeFileSync(realTarget(target), orig);
      write(realTarget(target), value);
    };
    let removed = 0;
    if (fs.existsSync(file)) {
      let st;
      try {
        st = JSON.parse(fs.readFileSync(file, 'utf8'));
      } catch (e) {
        fail(`${file} не читается как JSON (${e.message}). Ничего не изменено`);
      }
      removed = JSON.stringify(st).split(tag).length - 1;
      st.hooks = stripOurs(st.hooks ?? {}, tag);
      if (!Object.keys(st.hooks).length) delete st.hooks;
      if (att?.allow?.length && st.permissions?.allow) {
        st.permissions.allow = st.permissions.allow.filter((x) => !att.allow.includes(x));
        if (!st.permissions.allow.length) delete st.permissions.allow;
        if (!Object.keys(st.permissions).length) delete st.permissions;
      }
      putBack(file, st, path.join(DATA, 'attached.settings.orig.json'), att ? att.existed : undefined);
    }
    if (fs.existsSync(lfile)) {
      try {
        const launch = JSON.parse(fs.readFileSync(lfile, 'utf8'));
        launch.configurations = (launch.configurations ?? []).filter((c) => c?.name !== launchName);
        putBack(lfile, launch, path.join(DATA, 'attached.launch.orig.json'), att ? att.launchExisted : undefined);
      } catch {
        /* чужой файл не читается — не трогаем */
      }
    }
    if (att?.launcher && fs.existsSync(att.launcher) && fs.readFileSync(att.launcher, 'utf8').includes(MARK)) fs.rmSync(att.launcher);
    const dir = path.join(proj, '.claude');
    if (att?.dirExisted === false && fs.existsSync(dir) && !fs.readdirSync(dir).length) fs.rmdirSync(dir);
    for (const f of ['attached.json', 'attached.settings.orig.json', 'attached.launch.orig.json', 'attached.pin.json', 'attached.app.txt', 'serve']) fs.rmSync(path.join(DATA, f), { force: true });
    regSave(regLoad().filter((x) => x.data !== DATA));
    console.log(`экран снят с ${proj}: убрано хуков ${removed}. Данные экрана на месте: ${path.relative(ROOT, DATA) || DATA}`);
  },

  /** Сверка правил после подключения сделана: пузырь с итогом показан пользователю. */
  'attach-check'({ pos }) {
    const att = read(path.join(DATA, 'attached.json'), null) ?? fail('этот экран не подключён к проекту: сверять нечего');
    if (pos[0] === 'again') {
      write(path.join(DATA, 'attached.json'), { ...att, check: 'due' });
      return console.log('сверка правил назначена заново: чат проекта сделает её первым делом');
    }
    const id = need(pos[0], 'id пузыря с итогом сверки');
    const g = loadGraph();
    if (!allBubbles(g).some((b) => b.id === id)) fail(`пузыря «${id}» нет. Сначала заведи пузырь с итогом сверки и напиши в нём отчёт`);
    if (!fs.existsSync(path.join(F.reports, `${id}.json`))) fail(`у пузыря ${id} нет отчёта: итог сверки пользователь должен увидеть`);
    write(path.join(DATA, 'attached.json'), { ...att, check: { done: now(), bubble: id } });
    console.log(`сверка правил отмечена: итог — в пузыре ${id}`);
  },

  /** Переходка для Codex (пузырь any-llm, 01.12.2026): те же правила и те же напоминания, что у Claude Code.
      Пишет AGENTS.md (Codex читает его сам) — это правила Экрана из CLAUDE.md — и .codex/hooks.json с хуками
      SessionStart / UserPromptSubmit / Stop / PreToolUse / SubagentStart. Codex выполняет хуки, только когда человек их разрешит (/hooks). */
  codex() {
    const kb = writeAgentsMd();
    const q = 'node "$(git rev-parse --show-toplevel 2>/dev/null || pwd)/screen/tools/screen.mjs"';
    // additionalContextLimit: сводка Экрана длиннее 2500 токенов, которые Codex пропускает по умолчанию, — иначе он увидит обрезок
    const h = (command, timeout, extra = {}, more = {}) => [{ ...extra, hooks: [{ type: 'command', command, timeout, ...more }] }];
    const hooks = {
      hooks: {
        SessionStart: h(`${q} prime --hook SessionStart`, 15, { matcher: 'startup|resume|clear|compact' }, { additionalContextLimit: 16000 }),
        UserPromptSubmit: h(`${q} pulse --hook UserPromptSubmit`, 10, {}, { additionalContextLimit: 8000 }),
        Stop: h(`${q} stop-check`, 15),
        PreToolUse: h(`${q} now --hook`, 5),
        SubagentStart: h(`${q} helper --hook`, 5),
      },
    };
    fs.mkdirSync(path.join(ROOT, '.codex'), { recursive: true });
    fs.writeFileSync(path.join(ROOT, '.codex', 'hooks.json'), JSON.stringify(hooks, null, 2) + '\n');
    // правила по-русски весят больше 32 КБ, которые Codex читает по умолчанию: поднимаем предел для этого проекта
    const cfg = path.join(ROOT, '.codex', 'config.toml');
    const had = fs.existsSync(cfg) ? fs.readFileSync(cfg, 'utf8') : '';
    if (!/project_doc_max_bytes/.test(had)) fs.writeFileSync(cfg, had + (had && !had.endsWith('\n') ? '\n' : '') + 'project_doc_max_bytes = 98304\n');
    console.log(Ts(
      `Переходка для Codex готова: AGENTS.md (правила, ${kb} КБ; предел чтения поднят в .codex/config.toml) и .codex/hooks.json. Дальше человек открывает эту папку в Codex и один раз разрешает хуки: в приложении — «Review hooks» над строкой ввода или Settings → Hooks → Trust all; в терминале — /hooks.`,
      `The Codex adapter is ready: AGENTS.md (rules, ${kb} KB; the reading limit is raised in .codex/config.toml) and .codex/hooks.json. Next, the person opens this folder in Codex and trusts the hooks once: in the app — "Review hooks" above the input or Settings → Hooks → Trust all; in the terminal — /hooks.`,
    ));
  },

  /** Переходка для Antigravity (Google; пузырь any-llm): AGENTS.md — те же правила, .agents/rules/ekran.md — напоминание дочитать их
      (Antigravity читает из файла правил только 24 КБ), .agents/hooks.json — хуки. Своего события «новое сообщение» у Antigravity нет:
      сообщение ловит PreInvocation (перед каждым обращением к модели), повтор того же сообщения Экран пропускает. */
  antigravity() {
    const kb = writeAgentsMd();
    const q = 'SCREEN_AGENT=agy node "$(git rev-parse --show-toplevel 2>/dev/null || pwd)/screen/tools/screen.mjs"';
    const cmd = (command, timeout) => [{ type: 'command', command, timeout }];
    const hooks = {
      ekran: {
        SessionStart: cmd(`${q} prime --hook SessionStart`, 15),
        PreInvocation: cmd(`${q} pulse --hook UserPromptSubmit`, 10),
        // строку «что делается» пишем после шага: PreToolUse у Antigravity обязан решать «можно ли», а Экрану решать нечего
        PostToolUse: [{ matcher: '*', hooks: cmd(`${q} now --hook`, 5) }],
        Stop: cmd(`${q} stop-check`, 15),
      },
    };
    fs.mkdirSync(path.join(ROOT, '.agents', 'rules'), { recursive: true });
    fs.writeFileSync(path.join(ROOT, '.agents', 'hooks.json'), JSON.stringify(hooks, null, 2) + '\n');
    fs.writeFileSync(
      path.join(ROOT, '.agents', 'rules', 'ekran.md'),
      Ts(
        '---\ntrigger: always_on\ndescription: Экран — второй экран чата: пузыри, отчёты, вопросы\n---\n\nУ этого проекта есть Экран. Его правила — в AGENTS.md в корне проекта; соблюдай их целиком. Если AGENTS.md пришёл обрезанным, дочитай его файлом. Всё, что там сказано про Claude, относится к тебе. Хуки Экрана у тебя лежат в `.agents/hooks.json`.\n',
        '---\ntrigger: always_on\ndescription: Ekran — the second screen of the chat: bubbles, reports, questions\n---\n\nThis project has Ekran. Its rules are in AGENTS.md at the project root; follow all of them. If AGENTS.md arrived truncated, read the file. Everything said there about Claude applies to you. Your Ekran hooks are in `.agents/hooks.json`.\n',
      ),
    );
    console.log(Ts(
      `Переходка для Antigravity готова: AGENTS.md (правила, ${kb} КБ), .agents/rules/ekran.md и .agents/hooks.json. Дальше человек открывает эту папку в Antigravity; хуки он видит командой /hooks.`,
      `The Antigravity adapter is ready: AGENTS.md (rules, ${kb} KB), .agents/rules/ekran.md and .agents/hooks.json. Next, the person opens this folder in Antigravity; the hooks are shown with /hooks.`,
    ));
  },
};
