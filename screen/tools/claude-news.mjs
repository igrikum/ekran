/**
 * Что нового в Claude (пузырь claude-updates, 12.12.2026). Только чтение: версии Claude на этом Mac и списки изменений
 * с официальных страниц. Пузыри заводит screen.mjs (claude-news), здесь — ничего не пишется.
 *
 * Версии на диске:
 *   приложение Claude — /Applications/Claude.app (Info.plist, CFBundleShortVersionString);
 *   Claude Code — самая новая из тех, что приложение держит у себя (~/Library/Application Support/Claude/claude-code/<версия>)
 *   и та, что стоит в терминале (claude --version).
 * Изменения:
 *   Claude Code — CHANGELOG.md в репозитории anthropics/claude-code на GitHub (разделы «## x.y.z»);
 *   остальной Claude (приложение, Cowork, сайт) — лента claude.com/changelog/rss.xml (заголовок, ссылка, дата).
 * Для проб без сети: SCREEN_CN_APP, SCREEN_CN_CODE — версии; SCREEN_CN_CHANGELOG, SCREEN_CN_RSS — пути к файлам вместо страниц.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export const CHANGELOG_URL = 'https://raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md';
export const CHANGELOG_PAGE = 'https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md';
export const RSS_URL = 'https://claude.com/changelog/rss.xml';
export const RSS_PAGE = 'https://claude.com/changelog';

/** Сравнить версии вида 2.1.345 или 1.9903.1 по числам. */
export function cmpVer(a, b) {
  const x = String(a ?? '').split('.').map((n) => parseInt(n, 10) || 0);
  const y = String(b ?? '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
}
const isVer = (v) => /^\d+(\.\d+)+$/.test(String(v ?? ''));

/** Версии Claude на этом компьютере: { app, code } (чего нет — null). */
export function diskVersions(home = os.homedir()) {
  let app = process.env.SCREEN_CN_APP ?? null;
  if (app == null && process.platform === 'darwin') {
    try {
      app = execFileSync('plutil', ['-extract', 'CFBundleShortVersionString', 'raw', '/Applications/Claude.app/Contents/Info.plist'], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    } catch {
      app = null;
    }
  }
  let code = process.env.SCREEN_CN_CODE ?? null;
  if (code == null) {
    const found = [];
    try {
      for (const d of fs.readdirSync(path.join(home, 'Library', 'Application Support', 'Claude', 'claude-code'))) if (isVer(d)) found.push(d);
    } catch {
      /* приложения нет или Claude Code в нём нет */
    }
    for (const bin of [path.join(home, '.local', 'bin', 'claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude']) {
      if (!fs.existsSync(bin)) continue;
      try {
        const v = execFileSync(bin, ['--version'], { encoding: 'utf8', timeout: 8000, stdio: ['ignore', 'pipe', 'ignore'] }).match(/\d+(\.\d+)+/)?.[0];
        if (v) found.push(v);
      } catch {
        /* не ответил — обойдёмся версией из приложения */
      }
      break;
    }
    code = found.sort(cmpVer).at(-1) ?? null;
  }
  return { app: isVer(app) ? app : null, code: isVer(code) ? code : null };
}

/** Разделы CHANGELOG.md Claude Code: [{ ver, items: [строки] }] от новых к старым. */
export function parseChangelog(md) {
  const out = [];
  let cur = null;
  for (const line of String(md ?? '').split('\n')) {
    const h = line.match(/^##\s+v?(\d+(?:\.\d+)+)\s*$/);
    if (h) {
      cur = { ver: h[1], items: [] };
      out.push(cur);
      continue;
    }
    const it = line.match(/^\s*[-*]\s+(.+)$/);
    if (cur && it) cur.items.push(it[1].trim());
  }
  return out;
}
/** Разделы новее from и не новее to (from нет — только раздел to). */
export const sectionsBetween = (secs, from, to) => secs.filter((s) => (from ? cmpVer(s.ver, from) > 0 : cmpVer(s.ver, to) === 0) && (!to || cmpVer(s.ver, to) <= 0));

const unxml = (s) =>
  String(s ?? '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .trim();
/** Записи ленты claude.com/changelog: [{ title, link, at }] (at — ISO). */
export function parseRss(xml) {
  const out = [];
  for (const m of String(xml ?? '').matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const tag = (n) => unxml(m[1].match(new RegExp(`<${n}>([\\s\\S]*?)</${n}>`))?.[1]);
    const d = new Date(tag('pubDate'));
    const link = tag('link');
    if (!tag('title') || Number.isNaN(d.getTime()) || !/^https:\/\/(www\.)?claude\.com\//.test(link)) continue;
    out.push({ title: tag('title'), link, at: d.toISOString() });
  }
  return out;
}

async function getText(url, envPath) {
  if (envPath) return fs.readFileSync(envPath, 'utf8');
  const r = await fetch(url, { signal: AbortSignal.timeout(20000), headers: { 'user-agent': 'ekran-claude-news' } });
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.text();
}
/** Скачать оба списка. Не вышло — бросает ошибку: проверка тогда переносится на следующий разговор. */
export async function fetchNews() {
  const [md, xml] = await Promise.all([getText(CHANGELOG_URL, process.env.SCREEN_CN_CHANGELOG), getText(RSS_URL, process.env.SCREEN_CN_RSS)]);
  const secs = parseChangelog(md);
  if (!secs.length) throw new Error('список изменений Claude Code пуст или не разобрался');
  return { secs, rss: parseRss(xml) };
}
