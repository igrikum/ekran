#!/usr/bin/env node
/**
 * Проверка экрана «на дым»: открывает каждый вид в Chrome без окна и смотрит, что страница нарисовалась и не упала.
 * Запуск: node screen/tools/smoke.mjs [порт]   (или npm run smoke). Нужен запущенный экран и Google Chrome.
 * Ничего не пишет в данные: страницы открываются в режиме снимка (shot=1).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const port = process.argv[2] || process.env.SCREEN_PORT || '5199';
const base = `http://127.0.0.1:${port}`;
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
if (!fs.existsSync(CHROME)) {
  console.log('нет Google Chrome — проверка пропущена');
  process.exit(0);
}
const data = await fetch(`${base}/api/data`).then((r) => r.json()).catch(() => null);
if (!data?.graph) {
  console.log(`экран на порту ${port} не отвечает или без данных`);
  process.exit(1);
}
// те, что граф рисует: без идей, закреплённых виджетов (они на полке) и отложенных «напомни мне» — иначе граф с одним
// закреплённым пузырём считался пустым и перепроверка поднимала ложную тревогу (журнал из проекта, 06.12.2026)
const sleeping = (b) => !!b.remind && !b.reminded && b.status !== 'working' && b.status !== 'done' && b.status !== 'idea' && +new Date(b.remind.at) > Date.now();
const live = data.graph.bubbles.filter((b) => !b.archived && b.status !== 'idea' && !b.pinned && !sleeping(b));
const back = data.graph.bubbles.filter((b) => b.archived);
const withReport = Object.keys(data.reports);
const count = (html, cls) => (html.match(new RegExp(`class="[^"]*\\b${cls}\\b`, 'g')) ?? []).length;

// Chrome без окна иногда виснет на странице насовсем; раньше проверка ждала его без конца,
// и самопроверка подключённого проекта кончалась «не успела за 12 мин» (журнал проекта, 05.12.2026).
// Причина была в роликах: Chrome без окна ждал их загрузки (nomedia=1 их не грузит). На всякий случай у страницы свой предел, а зависшую открываем ещё раз.
const PAGE_LIMIT = Math.max(5, Number(process.env.SCREEN_SMOKE_PAGE_SEC) || 60) * 1000;
const dumpOnce = (url) => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ekran-smoke-'));
  try {
    const r = spawnSync(CHROME, ['--headless=new', '--use-mock-keychain', '--password-store=basic', '--hide-scrollbars', '--no-first-run', `--user-data-dir=${profile}`, '--window-size=1130,890', '--virtual-time-budget=7000', '--dump-dom', base + url.replace('shot=1', 'shot=1&nomedia=1')], { encoding: 'utf8', maxBuffer: 64e6, timeout: PAGE_LIMIT, killSignal: 'SIGKILL' });
    return { html: r.stdout ?? '', hung: r.error?.code === 'ETIMEDOUT' };
  } finally {
    fs.rmSync(profile, { recursive: true, force: true });
  }
};
const dump = (url) => {
  const first = dumpOnce(url);
  if (!first.hung) return first;
  const again = dumpOnce(url);
  return again.hung ? { html: '', hung: true } : again;
};

const checks = [
  ['граф', '/?shot=1#/', (h) => count(h, 'bubble') >= Math.min(live.length, 1) || `пузырей на странице ${count(h, 'bubble')}, в данных ${live.length}`],
  ['граф, тёмная тема', '/?shot=1&theme=dark#/', (h) => /data-theme="dark"/.test(h) || 'тёмная тема не включилась'],
  ['граф по связям', '/?shot=1&size=links#/', (h) => count(h, 'bubble') >= Math.min(live.length, 1) || 'пузырей нет'],
  ['лента времени', '/?shot=1&time=1#/', (h) => (count(h, 'timerail') >= 1 && count(h, 'bubble') >= 1) || 'лента времени не открылась'],
  ['список', '/?shot=1#/list', (h) => /class="[^"]*\blist/.test(h) || 'список не нарисован'],
  ['Идеи', '/?shot=1#/ideas', (h) => /ideas-wall|ideas-head/.test(h) || 'Страница идей не нарисована'],
  ['Входящие', '/?shot=1#/inbox', (h) => count(h, 'msg') >= Math.min(data.messages.length, 1) || `сообщений на странице ${count(h, 'msg')}`],
  ['Изнанка', '/?shot=1#/back', (h) => !back.length || count(h, 'bubble') >= 1 || 'на Изнанке пусто'],
  ['утренняя сводка', '/?shot=1&summary=1#/', (h) => h.length > 5000 || 'страница пустая'],
  ...withReport.slice(-6).map((id) => [`отчёт ${id}`, `/?shot=1#/${data.graph.bubbles.find((b) => b.id === id)?.archived ? 'back/' : ''}b/${id}`, (h) => (count(h, 'sheet') >= 1 && (count(h, 'block') >= 1 || count(h, 'more-row') >= 1)) || 'отчёт не открылся']),
];

let bad = 0;
for (const [name, url, test] of checks) {
  const { html, hung } = dump(url);
  const errors = +(/<html[^>]*data-errors="(\d+)"/.exec(html)?.[1] ?? -1);
  const verdict = hung ? `Chrome дважды завис дольше ${PAGE_LIMIT / 1000} с` : html.length < 2000 ? 'страница не загрузилась' : test(html);
  const fail = verdict !== true ? verdict : errors > 0 ? `ошибок на странице: ${errors} — ${/data-last-error="([^"]*)"/.exec(html)?.[1] ?? ''}` : errors < 0 ? 'счётчик ошибок не найден' : null;
  if (fail) bad++;
  console.log(`${fail ? '✗' : '✓'} ${name}${fail ? ' — ' + fail : ''}`);
}
console.log(`\n${bad ? 'НЕ ПРОШЛО' : 'Всё прошло'}: ${checks.length - bad} из ${checks.length} (порт ${port}, пузырей ${data.graph.bubbles.length})`);
process.exit(bad ? 1 : 0);
