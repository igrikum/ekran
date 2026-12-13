#!/usr/bin/env node
/**
 * Глаза для рисунков (пузырь art-mech, 13.12.2026): снимок отчёта пузыря в светлой и тёмной теме, как его увидит человек.
 * Рисунок пишется текстом, и автор его не видел: безвкусный или сломанный рисунок доходил до человека раньше, чем до автора.
 * Снимок — не проверка и ничего не запрещает: он просто показывает автору то, что тот нарисовал.
 *
 * Запуск: node screen/tools/shot.mjs <пузырь> [порт]  → печатает пути к двум снимкам; открой их и посмотри.
 * Режим снимка (shot=1) ничего не пишет в данные и выключает анимации: сценка видна в последнем кадре.
 * Нужен запущенный Экран и Google Chrome; нет Chrome — честно говорит, что снять не смог.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
// Chrome без окна иногда виснет; свой предел на снимок, как у проверки «на дым» (smoke.mjs)
const LIMIT = Math.max(5, Number(process.env.SCREEN_SHOT_SEC) || 40) * 1000;

/** Отвечает ли Экран на порту: секунда на ответ, curl есть в macOS и Linux */
function up(port) {
  const r = spawnSync('curl', ['-s', '-o', '/dev/null', '-m', '2', '-w', '%{http_code}', `http://127.0.0.1:${port}/`], { encoding: 'utf8', timeout: 4000 });
  return r.status === 0 && /^[23]/.test(String(r.stdout));
}

/** Снять отчёт пузыря: { ok, files: [{ theme, file }], why } */
export function shootReport(bubbleId, { port = process.env.SCREEN_PORT || '5199', dir = path.join(os.tmpdir(), 'ekran-shots') } = {}) {
  if (!fs.existsSync(CHROME)) return { ok: false, files: [], why: 'нет Google Chrome — снять рисунок не могу, открой отчёт сам' };
  // Экран не запущен — Chrome снял бы страницу ошибки, и «снимок» соврал бы
  if (!up(port)) return { ok: false, down: true, files: [], why: `Экран на порту ${port} не отвечает — снять нечего` };
  fs.mkdirSync(dir, { recursive: true });
  const files = [];
  for (const theme of ['light', 'dark']) {
    const file = path.join(dir, `${bubbleId}-${theme}.png`);
    fs.rmSync(file, { force: true });
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ekran-shot-'));
    try {
      const url = `http://127.0.0.1:${port}/?shot=1&nomedia=1&theme=${theme}#/b/${encodeURIComponent(bubbleId)}`;
      spawnSync(CHROME, ['--headless=new', '--use-mock-keychain', '--password-store=basic', '--hide-scrollbars', '--no-first-run', `--user-data-dir=${profile}`, '--window-size=1130,1300', '--virtual-time-budget=6000', `--screenshot=${file}`, url], { timeout: LIMIT, killSignal: 'SIGKILL', stdio: 'ignore' });
    } finally {
      fs.rmSync(profile, { recursive: true, force: true });
    }
    if (fs.existsSync(file) && fs.statSync(file).size > 0) files.push({ theme, file });
  }
  return files.length ? { ok: true, files, why: '' } : { ok: false, files, why: `Экран на порту ${port} не снялся — открой отчёт сам` };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [id, port] = process.argv.slice(2);
  if (!id) {
    console.log('node screen/tools/shot.mjs <пузырь> [порт]');
    process.exit(1);
  }
  const r = shootReport(id, port ? { port } : {});
  if (!r.ok) {
    console.log(r.why);
    process.exit(0);
  }
  console.log('Снимки отчёта — открой и посмотри, прежде чем отвечать:');
  for (const f of r.files) console.log(`  ${f.theme === 'light' ? 'светлая' : 'тёмная'}: ${f.file}`);
}
