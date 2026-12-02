#!/usr/bin/env node
/**
 * Строка состояния Claude Code в терминале (включается командой `screen statusline on`, выключается — `off`).
 * Claude Code сам передаёт сюда точные проценты лимитов (rate_limits: 5 часов и неделя) —
 * Экран запоминает их для окна «Мой Claude». Лимитов на это не тратится: строка состояния не обращается к Claude.
 *
 * Если у пользователя уже была своя строка состояния, она не пропадает: её команда записана в
 * ~/.ekran/statusline-prev.json, получает те же данные, и на экране остаётся её вывод.
 * Приложение Claude (вкладка Code) строку состояния не запускает — там цифры приносит Claude (`screen claude-usage -`).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { saveUsage } from './claude-usage.mjs';

let raw = '';
try {
  raw = fs.readFileSync(0, 'utf8');
} catch {
  /* нечего читать */
}
let j = null;
try {
  j = JSON.parse(raw);
} catch {
  /* не JSON — просто покажем свою строку */
}
if (j?.rate_limits) {
  try {
    saveUsage(j, { project: j.workspace?.project_dir || j.cwd });
  } catch {
    /* строка состояния не должна мешать работе */
  }
}

const home = process.env.HOME || os.homedir();
let prev = null;
try {
  prev = JSON.parse(fs.readFileSync(path.join(home, '.ekran', 'statusline-prev.json'), 'utf8'))?.command ?? null;
} catch {
  /* своей строки не было */
}
if (typeof prev === 'string' && prev.trim()) {
  const r = spawnSync(prev, { input: raw, shell: true, encoding: 'utf8', timeout: 4000 });
  process.stdout.write(r.stdout ?? '');
} else {
  const w = j?.rate_limits;
  const p = (x) => (typeof x?.used_percentage === 'number' ? `${Math.round(x.used_percentage)}%` : null);
  const bits = [j?.model?.display_name, w?.five_hour && `5 ч ${p(w.five_hour)}`, w?.seven_day && `неделя ${p(w.seven_day)}`].filter(Boolean);
  process.stdout.write(bits.join('   '));
}
