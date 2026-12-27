#!/usr/bin/env node
/**
 * screen — команды, которыми Claude ведёт Экран. Запуск: node screen/tools/screen.mjs <команда>  (или npm run s -- <команда>)
 *
 * Зачем: раньше данные правились руками в JSON, и всё держалось на дисциплине. Теперь:
 *  • prime / pulse  — сводка графа в начале сессии и перед каждым сообщением (их вызывают хуки Claude Code);
 *  • ready          — что можно делать прямо сейчас;
 *  • add, status, comment, report…  — любые изменения с проверкой на входе и атомарной записью;
 *  • compact        — старое с Изнанки уезжает в archive.json и не раздувает граф;
 *  • check, stop-check — проверка данных (вторую вызывает хук Stop).
 * Механика подсмотрена у beads (prime, ready, сжатие) и Backlog.md (менять данные только командами).
 *
 * Устройство (решение 368): этот файл — только точка входа; хуки и подключённые проекты зовут его по этому пути.
 * Команды — в lib/cmd-*.mjs, общее — в lib/*.mjs; что в каком модуле, сказано в его первых строках.
 * lib/paths.mjs ничего не берёт из соседних модулей: значения, нужные при запуске, лежат в нём.
 */
import fs from 'node:fs';
import { acquire, guardVersion, snapshot } from './safety.mjs';
import { DATA } from './lib/paths.mjs';
import { AGY, asCmd, commands, emit, fail, Fail, parse, Ts } from './lib/core.mjs';
import { firstRunText, graphLost, isFirstRun, LOST } from './lib/setup.mjs';
import { plansCommands } from './lib/cmd-plans.mjs';
import { bubblesCommands } from './lib/cmd-bubbles.mjs';
import { reportCommands } from './lib/cmd-report.mjs';
import { hooksCommands } from './lib/cmd-hooks.mjs';
import { chatsCommands } from './lib/cmd-chats.mjs';
import { obeyCommands } from './lib/cmd-obey.mjs';
import { releaseCommands } from './lib/cmd-release.mjs';
import { setupCommands } from './lib/cmd-setup.mjs';

Object.assign(commands, plansCommands, bubblesCommands, reportCommands, hooksCommands, chatsCommands, obeyCommands, releaseCommands, setupCommands);

let [cmd = 'help', ...rest] = process.argv.slice(2);
// «screen report --help» и «screen --help» — справка, а не отказ (журналы проектов, 20–27.12.2026: 24 отказа за неделю)
if (cmd === '--help' || cmd === '-h') [cmd, rest] = ['help', []];
else if (rest.length === 1 && (rest[0] === '--help' || rest[0] === '-h')) [cmd, rest] = ['help', [cmd]];
// Antigravity ждёт свой ответ: подсказка — injectSteps, «не заканчивай ход» — decision: continue. Пишем привычно и переводим на выходе.
if (AGY && ['prime', 'pulse', 'stop-check', 'now', 'helper'].includes(cmd)) {
  const outLines = [];
  console.log = (...a) => outLines.push(a.join(' '));
  process.on('exit', () => {
    const raw = outLines.join('\n').trim();
    let o = null;
    try {
      o = raw ? JSON.parse(raw) : null;
    } catch {
      o = raw ? { hookSpecificOutput: { additionalContext: raw } } : null;
    }
    let res = {};
    if (o?.hookSpecificOutput?.additionalContext) res = { injectSteps: [{ systemMessage: { systemMessage: o.hookSpecificOutput.additionalContext } }] };
    else if (o?.decision === 'block') res = { decision: 'continue', reason: o.reason };
    fs.writeSync(1, JSON.stringify(res) + '\n');
  });
}
try {
  const fn = commands[cmd];
  if (!fn) fail(Ts(`нет команды «${cmd}». Список: screen help`, `there is no command "${cmd}". The list: screen help`));
  const args = parse(rest);
  // Программу только что распаковали: данных нет. Автоматика чата не падает, а говорит Claude, что делать.
  if (isFirstRun() && !['start', 'help', 'export', 'versions', 'publish', 'codex', 'antigravity', 'claude-usage', 'statusline'].includes(cmd)) {
    if (cmd === 'prime' || cmd === 'pulse') {
      if (!(args.opt.hook && process.env.SCREEN_OFF === '1')) emit(firstRunText(), args.opt.hook);
    } else if (cmd !== 'stop-check' && cmd !== 'helper' && cmd !== 'now') fail('экрана ещё нет. Первый запуск: node screen/tools/screen.mjs start');
    process.exit(0);
  }
  // Пропал только главный файл: автоматика не молчит и не предлагает создать экран заново, а говорит вернуть копию.
  if (graphLost() && !['help', 'backups', 'restore-backup', 'doctor', 'versions', 'export', 'publish', 'init', 'start', 'claude-usage', 'statusline'].includes(cmd)) {
    if (cmd === 'prime' || cmd === 'pulse') {
      if (!(args.opt.hook && process.env.SCREEN_OFF === '1')) emit(Ts(`ЭКРАН: ${LOST()}`, `EKRAN: ${LOST()}`), args.opt.hook);
    } else if (cmd === 'stop-check') {
      if (process.env.SCREEN_OFF !== '1') console.log(JSON.stringify(args.opt.soft ? { systemMessage: asCmd(Ts(`Экран: ${LOST()}`, `Ekran: ${LOST()}`)) } : { decision: 'block', reason: asCmd(LOST()) }));
    } else if (cmd !== 'helper' && cmd !== 'now') fail(LOST());
    process.exit(0);
  }
  // Всё, что пишет в данные, идёт под защитой: страж версии, замок от одновременной записи, копия перед записью.
  const WRITES = new Set(['reached', 'slip', 'obey', 'idle', 'begin', 'finish', 'question', 'drop-message', 'media', 'nobubble', 'confirm', 'unfragment', 'add', 'set', 'status', 'note', 'link', 'unlink', 'archive', 'restore', 'focus', 'message', 'fragment', 'comment', 'read', 'report', 'compact', 'restore-backup', 'attach', 'detach', 'update', 'tutorial', 'goal', 'autopilot', 'plan', 'due', 'remind', 'comment-mine', 'attach-check', 'move', 'move-in', 'order']);
  // update --all сам ничего не пишет: он по очереди запускает update для каждого экрана, и замок берёт каждый из них
  const writes = (WRITES.has(cmd) && !(cmd === 'update' && args.opt.all) && !(cmd === 'remind' && args.pos[0] === 'tick' && args.pos.length === 1) && !(cmd === 'remind' && args.pos[0] === 'run')) || (cmd === 'category' && (args.pos[0] === 'rename' || args.pos[0] === 'hue')) || (cmd === 'queue' && (args.pos.length > 0 || !!args.opt.clear)) || (cmd === 'wake' && args.pos.length > 0) || (cmd === 'rule' && ['add', 'drop', 'set', 'sync', 'iron'].includes(args.pos[0])) ||
    // ночная проверка 27.11: эти команды писали без очереди и стирали соседние правки (из пяти напоминаний разом уцелели одно-два)
    (cmd === 'topic' && args.pos.length > 0) || (cmd === 'claude-news' && args.pos[0] === 'digest') || (cmd === 'ideas' && ['rebuild', 'keep'].includes(args.pos[0])) || (cmd === 'chat' && args.pos.length > 0 && args.pos[0] !== 'list') || (cmd === 'chats' && !!args.opt.done) || (cmd === 'feedback' && (args.pos.length > 0 || Object.keys(args.opt).length > 0));
  if (!writes) fn(args);
  else {
    let release = () => {};
    try {
      guardVersion(DATA);
      release = acquire(DATA, `команда ${cmd}`, Number(process.env.SCREEN_LOCK_WAIT) || 5000);
      if (cmd !== 'restore-backup') snapshot(DATA, { reason: `перед командой ${cmd}` });
    } catch (e) {
      fail(e.message);
    }
    try {
      fn(args);
    } finally {
      release();
    }
  }
} catch (e) {
  if (e instanceof Fail) {
    console.error(`screen: ${e.message}`);
    process.exit(1);
  }
  throw e;
}
