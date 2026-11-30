#!/usr/bin/env node
/**
 * Сборка страницы Экрана (обзор 30.11.2026: экран всегда работал в режиме для разработки и был заметно медленнее).
 *
 * Собранная страница лежит в dist/. Сервер экрана отдаёт её вместо исходников, когда она есть.
 * Рядом лежит отметка dist/.stamp — отпечаток исходников, из которых она собрана: по нему сервер видит,
 * что исходники изменились, и через несколько спокойных секунд пересобирает страницу сам.
 *
 *   node screen/tools/build.mjs            собрать, если исходники изменились
 *   node screen/tools/build.mjs --force    собрать в любом случае
 *
 * Сборка идёт во временную папку и подменяет dist/ одним переименованием: недособранную страницу никто не увидит.
 * Не собралось — прежняя страница остаётся на месте.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const walk = (dir, out = []) => {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === '.DS_Store') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.isFile()) out.push(p);
  }
  return out;
};

/** Отпечаток исходников страницы: содержимое src/ и index.html, у public/ — имена и размеры (там бывают большие файлы). */
export function sourceStamp(root) {
  const h = crypto.createHash('sha1');
  for (const f of [...walk(path.join(root, 'src')).sort(), path.join(root, 'index.html')]) {
    if (!fs.existsSync(f)) continue;
    h.update(path.relative(root, f));
    h.update('\0');
    h.update(fs.readFileSync(f));
    h.update('\0');
  }
  for (const f of walk(path.join(root, 'public')).sort()) h.update(`${path.relative(root, f)}:${fs.statSync(f).size}\0`);
  return h.digest('hex').slice(0, 16);
}

/** Отметка собранной страницы; пусто — собранной страницы нет. */
export function builtStamp(root) {
  try {
    if (!fs.existsSync(path.join(root, 'dist', 'index.html'))) return '';
    return fs.readFileSync(path.join(root, 'dist', '.stamp'), 'utf8').trim();
  } catch {
    return '';
  }
}

/** Собрать страницу. Возвращает { ok, stamp, skipped?, error? }. */
export function buildPage(root, { force = false } = {}) {
  const stamp = sourceStamp(root);
  if (!force && builtStamp(root) === stamp) return { ok: true, stamp, skipped: true };
  const vite = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');
  if (!fs.existsSync(vite)) return { ok: false, stamp, error: 'нет сборщика (node_modules/vite): сначала npm install' };
  const tmp = path.join(root, `dist.tmp-${process.pid}`);
  const old = path.join(root, `dist.old-${process.pid}`);
  const dist = path.join(root, 'dist');
  fs.rmSync(tmp, { recursive: true, force: true });
  // SCREEN_OFF: сборка читает настройки сервера экрана, но сама ничего в данных не трогает и хуков не зовёт
  const r = spawnSync(process.execPath, [vite, 'build', '--outDir', tmp, '--emptyOutDir', '--logLevel', 'error'], { cwd: root, env: { ...process.env, SCREEN_OFF: '1' }, encoding: 'utf8' });
  if (r.status !== 0 || !fs.existsSync(path.join(tmp, 'index.html'))) {
    fs.rmSync(tmp, { recursive: true, force: true });
    return { ok: false, stamp, error: (r.stderr || r.stdout || 'сборка не удалась').trim().slice(-1200) };
  }
  fs.writeFileSync(path.join(tmp, '.stamp'), stamp);
  fs.rmSync(old, { recursive: true, force: true });
  if (fs.existsSync(dist)) fs.renameSync(dist, old);
  fs.renameSync(tmp, dist);
  fs.rmSync(old, { recursive: true, force: true });
  return { ok: true, stamp };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const t = Date.now();
  const r = buildPage(root, { force: process.argv.includes('--force') });
  if (!r.ok) {
    console.error(`страница не собрана: ${r.error}`);
    process.exit(1);
  }
  console.log(r.skipped ? `страница уже собрана из этих исходников (${r.stamp})` : `страница собрана за ${((Date.now() - t) / 1000).toFixed(1)} с (${r.stamp})`);
}
