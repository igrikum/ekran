#!/usr/bin/env node
/**
 * Экран как плагин Claude Code (пузырь find-plugin, docs/plugin.md). Запускатель команды `ekran` (bin/ekran).
 *
 * Плагин ставится одной командой и приносит всё сам: хуки (hooks/hooks.json), сторожа (monitors/monitors.json),
 * команду `ekran` на PATH и навыки /ekran:start и /ekran:open. Программа лежит в копии плагина
 * (~/.claude/plugins/cache/…), данные — в самом проекте: <проект>/.ekran/screen. Копия плагина меняется при каждом
 * обновлении, поэтому ничего своего в ней не храним, кроме node_modules и собранной страницы.
 *
 *   ekran start [--name "…"] [--lang ru|en]   включить Экран в этом проекте (навык /ekran:start)
 *   ekran open                               запустить сервер экрана, если не запущен, и назвать адрес
 *   ekran status                             где данные, какой порт, жив ли сервер, какая версия
 *   ekran hook <событие>                     для hooks.json: SessionStart | UserPromptSubmit | Stop | PreToolUse | PostToolUse | SubagentStop | Notification | StopFailure | Interrupt
 *   ekran watch-loop                         для monitors.json: сторож по кругу, каждое пробуждение — строка Claude
 *   ekran serve                              сервер экрана в этом окне (для проверки руками)
 *   ekran <любая команда Экрана>              то же, что screen <команда>, на данных этого проекта
 *
 * Тихо там, где Экран не включён: в проекте без .ekran/screen хуки молчат и ничего не создают.
 * Не мешает старому способу: в папке самой программы и в проектах, подключённых командой attach, плагин молчит.
 */
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCREEN = path.join(ROOT, 'screen', 'tools', 'screen.mjs');
const VITE = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');

const projectDir = () => {
  if (process.env.CLAUDE_PROJECT_DIR) return path.resolve(process.env.CLAUDE_PROJECT_DIR);
  try {
    return execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || process.cwd();
  } catch {
    return process.cwd();
  }
};
const PROJ = projectDir();
const DATA = path.join(PROJ, '.ekran', 'screen');
const GRAPH = path.join(DATA, 'graph.json');
const SERVER = path.join(DATA, 'server.json');
const PLUGIN_DATA = process.env.CLAUDE_PLUGIN_DATA || path.join(os.homedir(), '.ekran', 'plugin');

const readJson = (f, d = null) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return d;
  }
};
const en = () => (readJson(path.join(DATA, 'settings.json'), {})?.lang ?? (/^ru/i.test(process.env.LANG ?? '') ? 'ru' : 'en')) === 'en';
const say = (ru, eng) => (en() ? eng : ru);

/** Плагину здесь делать нечего: это папка самой программы (у неё свои хуки) или проект, подключённый командой attach. */
const otherWay = () => {
  if (fs.existsSync(path.join(PROJ, 'screen', 'tools', 'screen.mjs'))) return 'home';
  try {
    if (fs.readFileSync(path.join(PROJ, '.claude', 'settings.local.json'), 'utf8').includes('#ekran-screen')) return 'attached';
  } catch {
    /* файла нет */
  }
  return null;
};
const isOn = () => !otherWay() && fs.existsSync(GRAPH);

/** Порт проекта: записан при включении; иначе — свой для каждой папки, 5170–5189 (5194–5199 заняты старым способом). */
const portOf = () => {
  const p = readJson(path.join(DATA, 'attached.json'), null)?.port;
  if (p) return String(p);
  const h = crypto.createHash('sha1').update(PROJ).digest();
  return String(5170 + (h[0] % 20));
};
const env = (extra = {}) => ({ ...process.env, SCREEN_DATA: DATA, SCREEN_PORT: portOf(), EKRAN_PLUGIN: '1', ...extra });

const portOpen = (port) =>
  new Promise((res) => {
    const s = net.connect({ port: Number(port), host: '127.0.0.1' });
    const done = (ok) => {
      s.destroy();
      res(ok);
    };
    s.setTimeout(400, () => done(false));
    s.once('connect', () => done(true));
    s.once('error', () => done(false));
  });
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/**
 * Сервер экрана — отдельный процесс, переживает разговор (как у подключённых проектов). Запущен из прошлой версии
 * плагина — останавливаем и запускаем из нынешней. Зависимостей ещё нет — ставим их тем же процессом (npm ci), не задерживая хук.
 */
async function ensureServer() {
  const port = portOf();
  if (process.env.EKRAN_NO_SERVER === '1') return { port, started: false }; // самопроверка: без сервера
  const was = readJson(SERVER, null);
  const up = await portOpen(port);
  if (up && was?.root === ROOT) return { port, started: false };
  if (was?.pid && was.root !== ROOT && alive(was.pid)) {
    try {
      process.kill(-was.pid, 'SIGTERM');
    } catch {
      try {
        process.kill(was.pid, 'SIGTERM');
      } catch {
        /* уже ушёл */
      }
    }
    for (let i = 0; i < 20 && (await portOpen(port)); i++) await new Promise((r) => setTimeout(r, 150));
  } else if (up) return { port, started: false, foreign: true }; // порт занят не нашим сервером — не трогаем
  fs.mkdirSync(DATA, { recursive: true });
  const log = fs.openSync(path.join(DATA, 'server.log'), 'a');
  const install = fs.existsSync(VITE) ? '' : 'npm ci --no-audit --no-fund --loglevel=error && ';
  const child = spawn('sh', ['-c', `${install}exec node node_modules/vite/bin/vite.js`], { cwd: ROOT, env: env(), detached: true, stdio: ['ignore', log, log] });
  child.unref();
  fs.writeFileSync(SERVER, JSON.stringify({ pid: child.pid, root: ROOT, port, at: new Date().toISOString() }, null, 2) + '\n');
  return { port, started: true, installing: !!install };
}

/**
 * Обновление само: раз в сутки, в фоне, тем же путём, что кнопка в /plugin. Новая версия встаёт со следующего разговора.
 * Только если плагин поставлен из магазина (копия в ~/.claude/plugins/cache), и не там, где обновления выключены.
 */
function maybeUpdate() {
  if (!ROOT.includes(`${path.sep}plugins${path.sep}cache${path.sep}`)) return;
  // DISABLE_AUTOUPDATER не в счёт: его ставит приложение Claude — про обновление самого Claude Code, а не плагинов
  if (['DISABLE_UPDATES', 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC', 'EKRAN_NO_UPDATE'].some((k) => process.env[k] && process.env[k] !== '0')) return;
  const stamp = path.join(PLUGIN_DATA, 'update.stamp');
  try {
    if (Date.now() - fs.statSync(stamp).mtimeMs < 24 * 3600 * 1000) return;
  } catch {
    /* ещё не обновлялись */
  }
  try {
    fs.mkdirSync(PLUGIN_DATA, { recursive: true });
    fs.writeFileSync(stamp, new Date().toISOString() + '\n');
    const log = fs.openSync(path.join(PLUGIN_DATA, 'update.log'), 'a');
    const child = spawn('sh', ['-c', 'claude plugin marketplace update ekran && claude plugin update ekran@ekran --scope user'], { detached: true, stdio: ['ignore', log, log] });
    child.unref();
  } catch {
    /* нет claude на PATH — обновит сам Claude Code, если в /plugin включено автообновление */
  }
}

const run = (args, opts = {}) => spawnSync(process.execPath, [SCREEN, ...args], { env: env(), stdio: 'inherit', ...opts }).status ?? 1;
const drainStdin = () => {
  try {
    fs.readFileSync(0);
  } catch {
    /* stdin нет */
  }
};
const url = () => `http://localhost:${portOf()}`;

const [cmd, ...rest] = process.argv.slice(2);

switch (cmd) {
  case 'hook': {
    const ev = rest[0];
    if (!isOn()) {
      drainStdin();
      process.exit(0);
    }
    if (ev === 'SessionStart') {
      const s = await ensureServer().catch(() => null);
      maybeUpdate();
      run(['prime', '--hook', 'SessionStart']);
      if (s?.installing) process.stderr.write(say('Экран: ставлю зависимости в первый раз — страница откроется через минуту.\n', 'Ekran: installing dependencies for the first time — the page will open in a minute.\n'));
      process.exit(0); // Экран никогда не мешает работе в проекте: что бы ни вернула команда, выходим спокойно
    }
    if (ev === 'UserPromptSubmit') {
      run(['pulse', '--hook', 'UserPromptSubmit']);
      process.exit(0);
    }
    if (ev === 'Stop') {
      run(['stop-check', '--soft']);
      process.exit(0);
    }
    // Тот же полный набор, что у рабочей папки и проектов, подключённых screen attach (решение 323; 12.12.2026, пузырь
    // screen-schema): строка «что делается сейчас», замок кода по железным правилам, значки помощников, окно разрешения,
    // пауза лимита. Вход хука читается один раз и отдаётся каждой команде.
    if (['PreToolUse', 'PostToolUse', 'SubagentStop', 'Notification', 'StopFailure', 'Interrupt'].includes(ev)) {
      let input = '';
      try {
        input = fs.readFileSync(0, 'utf8');
      } catch {
        /* stdin нет */
      }
      let tool = '';
      try {
        tool = JSON.parse(input).tool_name ?? '';
      } catch {
        /* не JSON — команды разберутся сами */
      }
      const pass = (args) => spawnSync(process.execPath, [SCREEN, ...args], { env: env(), input, stdio: ['pipe', 'inherit', 'inherit'] });
      if (ev === 'PreToolUse') {
        pass(['now', '--hook']);
        if (tool === 'Agent') pass(['helper', '--hook']);
      } else if (ev === 'PostToolUse') pass([tool === 'Agent' ? 'helper' : 'now', '--hook']);
      else if (ev === 'SubagentStop') pass(['helper', '--hook']);
      else if (ev === 'Notification') pass(['perm', '--hook']);
      // ты нажал «стоп» (пузырь stop-clears-ring)
      else if (ev === 'Interrupt') pass(['interrupt', '--hook']);
      else pass(['limit', '--hook']);
      process.exit(0);
    }
    drainStdin();
    process.exit(0);
  }
  case 'watch-loop': {
    // Сторож для monitors.json: каждое пробуждение печатает строку — она приходит Claude уведомлением. Экран не включён — уходим молча.
    if (!isOn()) process.exit(0);
    for (;;) {
      const t = Date.now();
      const r = spawnSync(process.execPath, [SCREEN, 'watch'], { env: env({ EKRAN_MONITOR: '1' }), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      const out = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
      if (out) console.log(out);
      if (!isOn()) process.exit(0);
      // сторож выключен (screen wake off) или ушёл сразу — не крутимся впустую
      if (Date.now() - t < 5000) await new Promise((res) => setTimeout(res, 60_000));
    }
  }
  case 'start': {
    const why = otherWay();
    if (why === 'home') {
      console.log(say('Это папка самой программы Экрана — у неё свой экран и свои хуки. Плагин здесь не нужен.', 'This is the folder of the Ekran program itself — it has its own screen and hooks. The plugin is not needed here.'));
      process.exit(0);
    }
    if (why === 'attached') {
      console.log(say('К этому проекту Экран уже подключён старым способом (screen attach). Плагин его не трогает.', 'Ekran is already attached to this project the old way (screen attach). The plugin leaves it alone.'));
      process.exit(0);
    }
    const st = run(['plugin-on', '--project', PROJ, ...rest]);
    if (st !== 0) process.exit(st);
    const s = await ensureServer();
    console.log(s.installing ? say('  сервер: первый запуск ставит зависимости (до минуты), потом страница откроется', '  server: the first run installs dependencies (up to a minute), then the page opens') : say(`  сервер: ${s.started ? 'запущен' : 'уже работает'}`, `  server: ${s.started ? 'started' : 'already running'}`));
    if (s.foreign) console.log(say(`  порт ${s.port} занят другой программой — освободи его и скажи «ekran open»`, `  port ${s.port} is taken by another program — free it and run "ekran open"`));
    process.exit(0);
  }
  case 'open': {
    if (!isOn()) {
      console.log(say('Экран в этом проекте не включён: /ekran:start', 'Ekran is not on in this project: /ekran:start'));
      process.exit(1);
    }
    const s = await ensureServer();
    console.log(`${url()}${s.installing ? say(' — ставлю зависимости, страница откроется через минуту', ' — installing dependencies, the page opens in a minute') : ''}`);
    process.exit(0);
  }
  case 'status': {
    const s = readJson(SERVER, null);
    const pj = readJson(path.join(ROOT, 'package.json'), {});
    console.log(
      [
        `${say('проект', 'project')}: ${PROJ}`,
        `${say('экран', 'screen')}: ${otherWay() ? say(`не плагином (${otherWay()})`, `not by the plugin (${otherWay()})`) : isOn() ? say('включён', 'on') : say('не включён — /ekran:start', 'off — /ekran:start')}`,
        `${say('данные', 'data')}: ${DATA}`,
        `${say('адрес', 'address')}: ${url()} (${(await portOpen(portOf())) ? say('отвечает', 'answering') : say('не отвечает', 'not answering')})`,
        `${say('программа', 'program')}: ${pj.version ?? '?'} — ${ROOT}`,
        s ? `${say('сервер', 'server')}: pid ${s.pid}, ${s.root === ROOT ? say('эта версия', 'this version') : say('прошлая версия', 'an older version')}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
    );
    process.exit(0);
  }
  case 'serve': {
    if (!fs.existsSync(VITE)) spawnSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: ROOT, stdio: 'inherit' });
    process.exit(spawnSync(process.execPath, [VITE], { cwd: ROOT, env: env(), stdio: 'inherit' }).status ?? 1);
  }
  default: {
    if (!cmd || cmd === 'help' || cmd === '--help') {
      console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(2, 19).map((l) => l.replace(/^ \* ?/, '')).join('\n'));
      if (!cmd || cmd === 'help') process.exit(0);
    }
    if (otherWay()) {
      console.error(say('здесь Экран работает не через плагин — пользуйся его обычной командой', 'here Ekran does not run through the plugin — use its usual command'));
      process.exit(1);
    }
    if (!fs.existsSync(GRAPH)) {
      console.error(say('Экран в этом проекте не включён: /ekran:start (или ekran start)', 'Ekran is not on in this project: /ekran:start (or ekran start)'));
      process.exit(1);
    }
    process.exit(run([cmd, ...rest]));
  }
}
