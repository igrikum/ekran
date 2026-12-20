/**
 * Что нового в Claude: проверка версий, разбор и предложения.
 * Часть screen.mjs (разрезан 20.12.2026, шаг 6 главного ремонта): точка входа — screen/tools/screen.mjs.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { CHANGELOG_PAGE, RSS_PAGE, cmpVer, diskVersions, fetchNews, sectionsBetween } from '../claude-news.mjs';
import { acquire, snapshot } from '../safety.mjs';
import { DATA, F, SELF } from './paths.mjs';
import { fail, now, read, T, Ts, write } from './core.mjs';
import { hasTopics } from './vocab.mjs';
import { allBubbles, answersOf, loadComments, loadGraph } from './graph.mjs';
import { DEV_HOME, obeyHome } from './obey.mjs';

/* ───────────── Что нового в Claude (пузырь claude-updates, решение 332) ─────────────
   Только материнский Экран (рабочая папка программы; не подключённый проект, не плагин, не копия): в начале разговора,
   не чаще раза в сутки, в фоне сверяет версии Claude на Mac с прошлыми. Новая — пузырь «Что нового в Claude» в очереди:
   версии и полный список изменений с официальных страниц. Пока Claude его не разобрал, новое дописывается в тот же пузырь.
   Разбор — одна команда claude-news digest: выжимка и предложения с кнопками «Берём / В идеи / Убрать»; ответы применяет
   сама программа (как карточку «Три идеи недели») и разговор ради них не будит. В разговор проверка не пишет ничего;
   одна строка в сводке — только пока пузырь ждёт разбора. */
const NEWS_PREFIX = 'claude-news-';
const NEWS_Q = 'q-cn-';
const NEWS_OPTIONS = () => T('Берём|В идеи|Убрать', 'Take it|To ideas|Drop').split('|');
const newsState = () => read(F.news, {}) ?? {};
const saveNews = (patch) => write(F.news, { ...newsState(), ...patch });
/** SCREEN_CLAUDE_NEWS=0 — выключить, =1 — включить где угодно (пробы). */
const newsHome = () => process.env.SCREEN_CLAUDE_NEWS === '1' || (process.env.SCREEN_CLAUDE_NEWS !== '0' && DEV_HOME && !fs.existsSync(path.join(DATA, 'attached.json')) && obeyHome());
/** Открытый, ещё не разобранный пузырь новостей (статус «новая»). */
const newsOpen = (g) => {
  const id = newsState().open?.id;
  const b = id && g.bubbles.find((x) => x.id === id);
  return b && !b.archived && b.status === 'new' ? b : null;
};
/** Начало разговора: пора — запустить проверку в фоне. Сводка её не ждёт и ничего от неё не получает. */
function newsKick() {
  if (!newsHome()) return;
  const st = newsState();
  const t = Date.now();
  if (st.checkedAt && t - Date.parse(st.checkedAt) < 864e5) return;
  if (st.tryAt && t - Date.parse(st.tryAt) < 30 * 60e3) return; // проверка уже идёт или только что не дошла до сети
  saveNews({ tryAt: now() });
  spawn(process.execPath, [SELF, 'claude-news', 'check'], { detached: true, stdio: 'ignore', env: process.env }).unref();
}
const newsEsc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;');
/** Рисунок: версии на Mac, было → стало. */
function newsArt(from, to, counts) {
  const row = (name, icon, a, b) =>
    b ? `<div class=cn-a><span class=cn-i>${icon}</span><b>${name}</b><span class=cn-v>${a && a !== b ? `<s>${newsEsc(a)}</s> → <em>${newsEsc(b)}</em>` : newsEsc(b)}</span></div>` : '';
  return `<style>.cn{font:13px/1.4 system-ui,-apple-system,sans-serif;color:var(--ink);display:grid;gap:8px;max-width:440px}.cn-a{display:grid;grid-template-columns:26px 120px 1fr;gap:8px;align-items:center;padding:8px 10px;border-radius:12px;background:var(--card);box-shadow:inset 0 0 0 .5px var(--hairline)}.cn-i{width:26px;height:26px;border-radius:7px;background:var(--accent);color:#fff;display:grid;place-items:center;font-weight:800;font-size:12px}.cn-v{font-variant-numeric:tabular-nums;color:var(--ink-3)}.cn-v s{opacity:.6}.cn-v em{font-style:normal;font-weight:700;color:var(--ok)}.cn-n{font-size:12px;color:var(--ink-3)}</style><div class=cn>${row('Claude', 'C', from.app, to.app)}${row('Claude Code', '&gt;_', from.code, to.code)}<div class=cn-n>${newsEsc(counts)}</div></div>`;
}
/** Части отчёта, которые пишет сама программа: рисунок версий, что дальше, полный список изменений, источники. */
function newsBlocks(o, at) {
  const code = o.secs;
  const n = code.reduce((k, s) => k + s.items.length, 0);
  const counts = T(`Изменений в Claude Code: ${n}. Записей в ленте Claude: ${o.rss.length}.`, `Changes in Claude Code: ${n}. Entries in the Claude feed: ${o.rss.length}.`);
  const CAP = 150;
  let left = CAP;
  const codeMd = code
    .map((s) => {
      const items = s.items.slice(0, Math.max(0, left));
      left -= items.length;
      return items.length ? `**${s.ver}**\n${items.map((x) => `- ${x}`).join('\n')}` : '';
    })
    .filter(Boolean)
    .join('\n\n');
  const blocks = [
    { type: 'art', html: newsArt(o.from, o.to, counts), caption: T('Версии Claude на этом Mac', 'Claude versions on this Mac') },
    { type: 'text', title: T('Что дальше', 'What next'), md: T('Это завёл сам Экран: на Mac новая версия Claude.\nClaude напишет простыми словами, что изменилось, и предложит, что взять в Экран.\nРешаешь ты — кнопками «Берём / В идеи / Убрать».', 'Ekran created this itself: there is a new Claude version on this Mac.\nClaude will say in plain words what changed and suggest what to take into Ekran.\nYou decide — with the buttons "Take it / To ideas / Drop".') },
    ...(codeMd ? [{ type: 'text', role: 'more', title: T('Claude Code: что изменилось', 'Claude Code: what changed'), md: codeMd + (n > CAP ? T(`\n\n…и ещё ${n - CAP} — полный список по ссылке ниже.`, `\n\n…and ${n - CAP} more — the full list is at the link below.`) : '') }] : []),
    ...(o.rss.length ? [{ type: 'text', role: 'more', title: T('Лента Claude', 'The Claude feed'), md: o.rss.map((x) => `- [${x.title}](${x.link})`).join('\n') }] : []),
    { type: 'sources', role: 'more', items: [{ title: T('Список изменений Claude Code', 'Claude Code changelog'), url: CHANGELOG_PAGE, site: 'github.com' }, { title: T('Что нового в Claude', "What's new in Claude"), url: RSS_PAGE, site: 'claude.com' }] },
  ];
  return blocks.map((b, i) => ({ id: `b${i + 1}`, ...b, addedAt: at, changedAt: at }));
}
const newsWhat = (from, to) =>
  [from.app !== to.app && to.app ? `Claude ${from.app ?? '—'} → ${to.app}` : '', from.code !== to.code && to.code ? `Claude Code ${from.code ?? '—'} → ${to.code}` : ''].filter(Boolean).join(', ');
/** Проверка: версии на диске, при новой — пузырь. Возвращает, что вышло (для команды и проб). */
async function newsCheck({ force = false } = {}) {
  const st = newsState();
  const disk = diskVersions();
  const base = st.disk;
  const at = now();
  if (!base) {
    // первый раз: только запомнить, что стоит сейчас, — рассказывать пока не о чем
    saveNews({ checkedAt: at, disk, rssAt: at });
    return { first: true, disk };
  }
  const newer = (k) => disk[k] && (!base[k] || cmpVer(disk[k], base[k]) > 0);
  const keep = { app: disk.app ?? base.app ?? null, code: disk.code ?? base.code ?? null };
  if (!newer('app') && !newer('code') && !force) {
    saveNews({ checkedAt: at, disk: { app: [keep.app, base.app].filter(Boolean).sort(cmpVer).at(-1) ?? null, code: [keep.code, base.code].filter(Boolean).sort(cmpVer).at(-1) ?? null } });
    return { same: true, disk };
  }
  const { secs, rss } = await fetchNews();
  let release = () => {};
  try {
    release = acquire(DATA, 'что нового в Claude', 5000);
  } catch {
    return { busy: true }; // данные пишет другая команда: проверка повторится в следующем разговоре
  }
  try {
    snapshot(DATA, { reason: 'перед «Что нового в Claude»' });
    const g = loadGraph();
    const open = newsOpen(g);
    const from = open ? newsState().open.from : base;
    const rssFrom = open ? newsState().open.rssFrom : (st.rssAt ?? at);
    const to = keep; // что стоит сейчас (чего не нашлось на диске — как было)
    const o = { from, to, secs: from.code !== to.code && to.code ? sectionsBetween(secs, from.code, to.code) : [], rss: rss.filter((x) => Date.parse(x.at) > Date.parse(rssFrom)).slice(0, 20) };
    const what = newsWhat(from, to);
    let b = open;
    if (!b) {
      const d = new Date();
      const p2 = (n) => String(n).padStart(2, '0');
      let id = `${NEWS_PREFIX}${p2(d.getMonth() + 1)}${p2(d.getDate())}`;
      for (let i = 2; allBubbles(g).some((x) => x.id === id); i++) id = `${NEWS_PREFIX}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${i}`;
      b = { id, title: T('Что нового в Claude', "What's new in Claude"), category: g.categories.some((c) => c.id === 'research') ? 'research' : g.categories[0]?.id, status: 'new', weight: 2, createdAt: at, history: [{ at, type: 'created', by: 'screen', note: T('новая версия Claude на Mac', 'a new Claude version on the Mac') }] };
      const origin = g.bubbles.find((x) => x.id === 'claude-updates');
      if (origin?.topic && hasTopics(g)) b.topic = origin.topic;
      g.bubbles.push(b);
      if (origin) g.links.push({ from: b.id, to: origin.id, kind: 'continues' });
    } else (b.history ??= []).push({ at, type: 'note', by: 'screen', note: T(`дописано: ${what}`, `added: ${what}`) });
    b.summary = T(`${what}: что изменилось и что взять в Экран — разберёт Claude`, `${what}: what changed and what to take into Ekran — Claude will sort it out`);
    b.updatedAt = at;
    g.updatedAt = at;
    const blocks = newsBlocks(o, at);
    write(path.join(F.reports, `${b.id}.json`), { bubbleId: b.id, form: 'research', tldr: T(`${what}: выжимку и что взять в Экран напишет Claude.`, `${what}: Claude will write the summary and what to take into Ekran.`), updatedAt: at, blocks, lastId: blocks.length, log: [{ at, what: T('Завёл сам Экран: новая версия Claude', 'Created by Ekran: a new Claude version'), changed: blocks.map((x) => x.id) }] });
    write(F.graph, g);
    saveNews({ checkedAt: at, disk: to, rssAt: at, open: { id: b.id, from, rssFrom } });
    return { bubble: b.id, what, items: o.secs.reduce((k, s) => k + s.items.length, 0), rss: o.rss.length, merged: !!open };
  } finally {
    release();
  }
}
/**
 * Разбор Claude: JSON { tldr, points: ["…"], art?: "<html>", offers: [{ id, title, summary, question?, category?, weight? }] }.
 * Пункты встают на место «Что дальше», свой рисунок — первым (рисунок версий уходит под «подробнее»), предложения —
 * вопросами «Берём / В идеи / Убрать». Пузырь ждёт пользователя; ответы применит программа (newsApply).
 */
function newsDigest(id, raw) {
  const g = loadGraph();
  const b = g.bubbles.find((x) => x.id === id && String(x.id).startsWith(NEWS_PREFIX) && !x.archived) ?? fail(Ts(`нет открытого пузыря «Что нового в Claude» ${id}`, `no open "What's new in Claude" bubble ${id}`));
  let d;
  try {
    d = JSON.parse(raw);
  } catch (e) {
    fail(Ts(`разбор — не JSON: ${e.message}`, `the digest is not JSON: ${e.message}`));
  }
  const tldr = String(d.tldr ?? '').trim();
  const points = (Array.isArray(d.points) ? d.points : []).map((x) => String(x).trim()).filter(Boolean);
  const offers = Array.isArray(d.offers) ? d.offers : [];
  if (!tldr || tldr.length > 160) fail(Ts('нужен tldr — фраза-итог до 160 знаков', 'tldr is needed — a summary line up to 160 characters'));
  if (!points.length || points.length > 3) fail(Ts('points — от одного до трёх пунктов простыми словами: что изменилось для пользователя', 'points — one to three items in plain words: what changed for the user'));
  if (offers.length > 3) fail(Ts('предложений — не больше трёх: лучшее, что стоит взять в Экран', 'no more than three offers: the best of what is worth taking into Ekran'));
  const every = allBubbles(g);
  const st = newsState();
  const known = { ...(st.offers ?? {}) };
  for (const x of offers) {
    if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(String(x.id ?? ''))) fail(Ts(`у предложения нужен id пузыря латиницей через дефис: ${JSON.stringify(x.id)}`, `an offer needs a bubble id in latin letters with hyphens: ${JSON.stringify(x.id)}`));
    if (every.some((y) => y.id === x.id) || offers.filter((y) => y.id === x.id).length > 1) fail(Ts(`пузырь ${x.id} уже есть — дай другой id`, `bubble ${x.id} already exists — give another id`));
    if (!String(x.title ?? '').trim() || !String(x.summary ?? '').trim()) fail(Ts(`у предложения ${x.id} нужны title (два-пять слов: что будет сделано) и summary`, `offer ${x.id} needs title (two to five words: what will be done) and summary`));
    if (x.category && !g.categories.some((c) => c.id === x.category)) fail(Ts(`нет вида работы ${x.category}`, `no kind of work ${x.category}`));
  }
  const file = path.join(F.reports, `${id}.json`);
  const r = read(file, null) ?? { bubbleId: id, blocks: [], lastId: 0, log: [] };
  const at = now();
  let last = r.lastId ?? r.blocks.length;
  const nid = () => `b${++last}`;
  // разбор можно повторить: прежние вопросы и прежний рисунок Claude заменяются, рисунок версий остаётся
  const isVersions = (x) => x.type === 'art' && /^(Версии Claude на этом Mac|Claude versions on this Mac)$/.test(x.caption ?? '');
  const newArt = typeof d.art === 'string' && d.art.trim();
  const blocks = r.blocks.filter((x) => !(x.type === 'needs' && (x.items ?? []).some((q) => String(q.id).startsWith(NEWS_Q))) && !(newArt && x.type === 'art' && !isVersions(x)));
  const nextI = blocks.findIndex((x) => x.type === 'text' && /^(Что дальше|What next|Главное|The main thing)$/.test(x.title ?? ''));
  const pointsBlock = { id: nextI >= 0 ? blocks[nextI].id : nid(), type: 'text', title: T('Главное', 'The main thing'), md: points.map((x) => `- ${x}`).join('\n'), addedAt: at, changedAt: at };
  if (nextI >= 0) blocks[nextI] = pointsBlock;
  else blocks.unshift(pointsBlock);
  if (newArt) {
    const versions = blocks.find(isVersions);
    if (versions) versions.role = 'more';
    blocks.unshift({ id: nid(), type: 'art', html: d.art, addedAt: at, changedAt: at });
  }
  if (offers.length) {
    const opts = NEWS_OPTIONS();
    blocks.splice(blocks.findIndex((x) => x === pointsBlock) + 1, 0, {
      id: nid(),
      type: 'needs',
      items: offers.map((x) => ({ id: `${NEWS_Q}${x.id}`, question: String(x.question ?? '').trim() || T(`«${x.title}» — берём?`, `“${x.title}” — take it?`), hint: String(x.summary).trim(), options: opts })),
      addedAt: at,
      changedAt: at,
    });
    for (const x of offers) known[`${NEWS_Q}${x.id}`] = { news: id, id: x.id, title: String(x.title).trim(), summary: String(x.summary).trim(), category: x.category ?? null, weight: Math.min(5, Math.max(1, Number(x.weight) || 2)) };
  }
  write(file, { ...r, tldr, form: offers.length ? 'choice' : 'summary', updatedAt: at, blocks, lastId: last, log: [...(r.log ?? []), { at, what: T('Выжимка Claude и что взять в Экран', "Claude's summary and what to take into Ekran"), changed: blocks.filter((x) => x.changedAt === at).map((x) => x.id) }] });
  const was = b.status;
  if (offers.length) {
    b.status = 'waiting';
    b.needs = T('Что из нового Claude берём в Экран?', 'What from the new Claude do we take into Ekran?');
  } else {
    b.status = 'done';
    delete b.needs;
  }
  (b.history ??= []).push({ at, type: 'status', from: was, to: b.status, by: 'claude', note: T('выжимка написана', 'summary written') });
  b.updatedAt = at;
  g.updatedAt = at;
  write(F.graph, g);
  saveNews({ offers: known, ...(st.open?.id === id ? { open: null } : {}) });
  return { offers: offers.length, status: b.status };
}
/** Ответы на кнопки разбора: Берём — задача в очередь, В идеи — на страницу «Идеи», Убрать — ничего. Все ответы есть — пузырь уходит на Изнанку. */
function newsApply() {
  const st = newsState();
  const offers = st.offers ?? {};
  if (!Object.keys(offers).length) return [];
  const pending = (read(F.comments, []) ?? []).some((c) => c.author === 'user' && offers[c.answerTo] && !offers[c.answerTo].done);
  if (!pending) return [];
  let release = () => {};
  try {
    release = acquire(DATA, 'ответы «Что нового в Claude»', 3000);
  } catch {
    return []; // данные пишет другая команда: применим в следующий раз
  }
  try {
    const g = loadGraph();
    const comments = loadComments();
    const at = now();
    const opts = NEWS_OPTIONS();
    const applied = [];
    for (const [qid, x] of Object.entries(offers)) {
      if (x.done) continue;
      const a = comments.filter((c) => c.author === 'user' && answersOf(c).includes(qid) && c.bubbleId === x.news).at(-1);
      if (!a) continue;
      const i = opts.indexOf(String(a.text).trim());
      const v = i >= 0 ? ['take', 'idea', 'drop'][i] : /^(бер|take)/i.test(a.text) ? 'take' : /^(в иде|to idea|idea)/i.test(a.text) ? 'idea' : /^(убра|drop)/i.test(a.text) ? 'drop' : null;
      if (!v) continue;
      a.read = true;
      x.done = v;
      const news = g.bubbles.find((y) => y.id === x.news);
      if (v !== 'drop' && !allBubbles(g).some((y) => y.id === x.id)) {
        const note = v === 'take' ? T('Берём — из «Что нового в Claude»', 'Take it — from "What\'s new in Claude"') : T('В идеи — из «Что нового в Claude»', 'To ideas — from "What\'s new in Claude"');
        g.bubbles.push({ id: x.id, title: x.title, summary: x.summary, category: x.category && g.categories.some((c) => c.id === x.category) ? x.category : (g.categories.find((c) => c.id === 'build')?.id ?? g.categories[0]?.id), ...(news?.topic ? { topic: news.topic } : {}), status: v === 'take' ? 'new' : 'idea', weight: x.weight ?? 2, createdAt: at, updatedAt: at, history: [{ at, type: 'created', by: 'user', note }] });
        g.links.push({ from: x.id, to: x.news, kind: 'continues' });
      }
      if (news) (news.history ??= []).push({ at, type: 'note', by: 'user', note: `${x.id}: ${a.text}` });
      applied.push({ id: x.id, v });
    }
    // по пузырю новостей ответили на всё — он своё сделал: на Изнанку, как карточка недели
    for (const news of g.bubbles.filter((y) => String(y.id).startsWith(NEWS_PREFIX) && !y.archived)) {
      const mine = Object.values(offers).filter((x) => x.news === news.id);
      if (!mine.length || mine.some((x) => !x.done)) continue;
      const reason = T('разбор «Что нового в Claude» закончен: ответы применены', 'the "What\'s new in Claude" review is finished: answers applied');
      if (news.status !== 'done') (news.history ??= []).push({ at, type: 'status', from: news.status, to: 'done', by: 'screen' }), (news.status = 'done');
      news.archived = { at, by: 'claude', reason };
      (news.history ??= []).push({ at, type: 'archived', by: 'screen', note: reason });
      delete news.needs;
      news.updatedAt = at;
      for (const [q, x] of Object.entries(offers)) if (x.news === news.id) delete offers[q];
    }
    if (!applied.length) return [];
    g.updatedAt = at;
    write(F.graph, g);
    write(F.comments, comments);
    saveNews({ offers });
    return applied;
  } finally {
    release();
  }
}
/** Строка сводки — только пока пузырь новостей ждёт разбора. */
function newsLine(g) {
  if (!newsHome()) return '';
  const b = newsOpen(g);
  return b ? Ts(`ЧТО НОВОГО В CLAUDE: пузырь ${b.id} (${b.summary}). Разбери, когда дойдёт очередь: screen claude-news help.`, `WHAT'S NEW IN CLAUDE: bubble ${b.id} (${b.summary}). Sort it out when its turn comes: screen claude-news help.`) : '';
}
const NEWS_HELP = () =>
  Ts(
    `Что нового в Claude — только в материнском Экране.
  claude-news check [--force]   проверить сейчас (сама идёт в фоне в начале разговора, раз в сутки)
  claude-news digest <пузырь> <файл.json>|-   разбор: {"tldr":"…","points":["…"],"art":"<рисунок>","offers":[{"id":"…","title":"…","summary":"…","question":"…"}]}
  claude-news apply             применить ответы на кнопки (сам делает сторож и начало разговора)
Разбор: прочитай свёрнутый список (screen show <пузырь>, отчёт), выбери главное для пользователя.
  points — до трёх пунктов простыми словами: что изменилось для него, без названий настроек.
  art — свой рисунок кодом в цветах экрана: сама новая вещь, не плашки.
  offers — до трёх предложений, что взять в Экран: id нового пузыря, title (два-пять слов), summary, question.
Кнопки «Берём / В идеи / Убрать» под каждым применяет программа; разговор ради них не будится.`,
    `What's new in Claude — only in the home Ekran.
  claude-news check [--force]   check now (runs by itself in the background at the start of a conversation, once a day)
  claude-news digest <bubble> <file.json>|-   the digest: {"tldr":"…","points":["…"],"art":"<drawing>","offers":[{"id":"…","title":"…","summary":"…","question":"…"}]}
  claude-news apply             apply the button answers (the watcher and the conversation start do it themselves)
Digest: read the folded list (screen show <bubble>, the report), pick what matters to the user.
  points — up to three items in plain words: what changed for the user, no setting names.
  art — your own drawing in code in the screen colours: the new thing itself, not boxes.
  offers — up to three suggestions of what to take into Ekran: the new bubble's id, title (two to five words), summary, question.
The program applies "Take it / To ideas / Drop" under each; the conversation is not woken for them.`,
  );
export {
  NEWS_PREFIX,
  NEWS_Q,
  NEWS_OPTIONS,
  newsState,
  saveNews,
  newsHome,
  newsOpen,
  newsKick,
  newsEsc,
  newsArt,
  newsBlocks,
  newsWhat,
  newsCheck,
  newsDigest,
  newsApply,
  newsLine,
  NEWS_HELP,
};
