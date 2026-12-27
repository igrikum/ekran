/**
 * Отчёт: файлы отчётов, проверка блоков, правка отчёта, замечания к отчёту, рисунки и снимки, «чего ждёт задача».
 * Часть screen.mjs (разрезан 20.12.2026, шаг 6 главного ремонта): точка входа — screen/tools/screen.mjs.
 */
import fs from 'node:fs';
import path from 'node:path';
import { shootReport } from '../shot.mjs';
import { DATA, F, ROOT } from './paths.mjs';
import { asCmd, read, T, Ts } from './core.mjs';
import { BLOCKS, FORMS, hasTopics, KINDS, STATUS } from './vocab.mjs';
import { blockers, listFiles, loadComments, loadGraph, questions } from './graph.mjs';

/* ───────────── проверка данных ───────────── */

/** Откуда взят каждый файл media (пишет screen media): имя → { src, at }. */
const mediaFrom = () => read(F.mediaFrom, {}) ?? {};
/** С какого размера файл в media кладётся жёсткой ссылкой на оригинал, а не копией (пузырь media-big). */
const MEDIA_LINK_FROM = Number(process.env.SCREEN_MEDIA_LINK_FROM) || 60e6;
/** В каких отчётах стоит файл media: имена пузырей. */
function mediaUsers(name) {
  if (!fs.existsSync(F.reports)) return [];
  const q = JSON.stringify(name);
  return fs
    .readdirSync(F.reports)
    .filter((f) => f.endsWith('.json') && fs.readFileSync(path.join(F.reports, f), 'utf8').includes(q))
    .map((f) => f.replace(/\.json$/, ''));
}
/** Файлы, на которые ссылаются отчёты, а в media их нет (только имена из media, без адресов и путей). */
function missingMedia() {
  const out = new Set();
  if (!fs.existsSync(F.reports)) return [];
  for (const f of fs.readdirSync(F.reports).filter((x) => x.endsWith('.json'))) {
    const r = read(path.join(F.reports, f), null);
    for (const p of reportProblems(r ?? {}, f.replace(/\.json$/, ''))) {
      const m = /нет файла media\/(.+)$|no file media\/(.+)$/.exec(p);
      const name = (m?.[1] ?? m?.[2] ?? '').replace(/ — .*$/, '');
      if (name) out.add(name);
    }
  }
  return [...out];
}

function validate() {
  const problems = [];
  const warn = [];
  const safe = (file, fallback) => {
    try {
      return read(file, fallback);
    } catch (e) {
      problems.push(e.message);
      return fallback;
    }
  };
  let g = safe(F.graph, null);
  let arch = safe(F.archive, { bubbles: [] });
  // правильный JSON неправильной формы — тоже поломка, а не повод упасть
  if (g && (!Array.isArray(g.bubbles) || !Array.isArray(g.links) || !Array.isArray(g.categories))) (problems.push(Ts('graph.json испорчен: нет списков bubbles, links или categories', 'graph.json is damaged: no bubbles, links or categories lists')), (g = null));
  if (!arch || !Array.isArray(arch.bubbles)) (problems.push(Ts('archive.json испорчен: нет списка пузырей', 'archive.json is damaged: no list of bubbles')), (arch = { bubbles: [] }));
  // настройки и «что видел пользователь» тоже должны читаться: без них падает сводка и экран не пишет
  for (const f of [F.state, F.settings]) {
    const v = safe(f, {});
    if (v === null || typeof v !== 'object' || Array.isArray(v)) problems.push(Ts(`${path.basename(f)} испорчен: это не набор полей`, `${path.basename(f)} is damaged: it is not a set of fields`));
  }
  const ids = new Set();
  const stats = { bubbles: 0, reports: 0, fragments: 0, comments: 0, messages: [] };
  if (!g) problems.push(Ts('нет screen/data/graph.json', 'screen/data/graph.json is missing'));
  else {
    const cats = new Set(g.categories.map((c) => c.id));
    const inGraph = new Set(g.bubbles.map((b) => b.id));
    const both = arch.bubbles.filter((b) => inGraph.has(b.id));
    // оборванное сжатие оставляет пузырь и в графе, и в архиве: данные целы, следующий screen compact это уберёт
    if (both.length) warn.push(Ts(`пузыри есть и в графе, и в архиве (${both.length}) — след оборванного сжатия; запусти ${asCmd('screen compact')}`, `bubbles are both in the graph and in the archive (${both.length}) — a trace of an interrupted compaction; run ${asCmd('screen compact')}`));
    let checkComments;
    for (const b of [...g.bubbles, ...arch.bubbles.filter((x) => !inGraph.has(x.id))]) {
      if (ids.has(b.id)) problems.push(Ts(`пузырь ${b.id}: id повторяется`, `bubble ${b.id}: the id is repeated`));
      ids.add(b.id);
      if (!b.createdAt) warn.push(Ts(`пузырь ${b.id}: нет даты создания`, `bubble ${b.id}: no creation date`));
      if (b.archived != null && (typeof b.archived !== 'object' || !b.archived.at)) problems.push(Ts(`пузырь ${b.id}: отметка «убран» испорчена`, `bubble ${b.id}: the "removed" mark is damaged`));
      if (!cats.has(b.category)) problems.push(Ts(`пузырь ${b.id}: нет категории «${b.category}»`, `bubble ${b.id}: no category "${b.category}"`));
      if (b.topic != null && !(g.topics ?? []).some((t) => t.id === b.topic)) problems.push(Ts(`пузырь ${b.id}: нет темы «${b.topic}»`, `bubble ${b.id}: no topic "${b.topic}"`));
      if (hasTopics(g) && !b.topic && !b.archived) warn.push(Ts(`пузырь ${b.id}: без темы — screen set ${b.id} --topic <тема>`, `bubble ${b.id}: no topic — screen set ${b.id} --topic <topic>`));
      if (!STATUS.includes(b.status)) problems.push(Ts(`пузырь ${b.id}: неизвестный статус «${b.status}»`, `bubble ${b.id}: unknown status "${b.status}"`));
      if (!(b.weight >= 1 && b.weight <= 5)) problems.push(Ts(`пузырь ${b.id}: вес должен быть 1–5`, `bubble ${b.id}: the weight must be 1–5`));
      if (!b.archived && (b.title ?? '').split(/\s+/).length > 7) warn.push(Ts(`пузырь ${b.id}: заголовок длиннее ~6 слов`, `bubble ${b.id}: the title is longer than ~6 words`));
      if (!b.history?.length) warn.push(Ts(`пузырь ${b.id}: пустая история`, `bubble ${b.id}: empty history`));
      if ((b.status === 'waiting' || b.status === 'blocked') && !b.needs && !b.archived) warn.push(Ts(`пузырь ${b.id}: ждёт пользователя, но не сказано чего (--needs)`, `bubble ${b.id}: waiting for the user, but it is not said for what (--needs)`));
      // «ждёт тебя» без единого вопроса с кнопками в отчёте: на экране голая строка вместо карточки (04.12.2026)
      if (b.status === 'waiting' && !b.archived && !questions(b.id, checkComments ??= loadComments()).qs.length && !b.noButtons) warn.push(Ts(`пузырь ${b.id}: ждёт пользователя, а вопроса с кнопками в отчёте нет — допиши блок needs или поставь blocked --needs "что мешает"`, `bubble ${b.id}: waiting for the user, but the report has no question with buttons — add a needs block or set blocked --needs "what blocks it"`));
    }
    for (const b of arch.bubbles) if (!b.archived) problems.push(Ts(`archive.json: пузырь ${b.id} без отметки archived`, `archive.json: bubble ${b.id} has no archived mark`));
    const seenLinks = new Set();
    for (const l of g.links) {
      const key = `${l.from}→${l.to}:${l.kind}`;
      if (seenLinks.has(key)) warn.push(Ts(`связь ${l.from} → ${l.to} (${l.kind}) записана дважды`, `link ${l.from} → ${l.to} (${l.kind}) is recorded twice`));
      seenLinks.add(key);
      if (!ids.has(l.from) || !ids.has(l.to)) problems.push(Ts(`связь ${l.from} → ${l.to}: нет такого пузыря`, `link ${l.from} → ${l.to}: no such bubble`));
      if (!KINDS.includes(l.kind)) problems.push(Ts(`связь ${l.from} → ${l.to}: неизвестный вид «${l.kind}»`, `link ${l.from} → ${l.to}: unknown kind "${l.kind}"`));
    }
    if (g.focus && !ids.has(g.focus.id)) problems.push(Ts(`фокус дня указывает на несуществующий пузырь ${g.focus.id}`, `the focus of the day points to a bubble that does not exist: ${g.focus.id}`));
    stats.bubbles = ids.size;
  }
  for (const f of listFiles(F.messages)) {
    const m = safe(f, null);
    if (!m) continue;
    if (typeof m.text !== 'string' || !m.id) {
      problems.push(Ts(`${path.basename(f)}: сообщение без текста или номера`, `${path.basename(f)}: a message without text or number`));
      continue;
    }
    if (m.id !== path.basename(f, '.json')) problems.push(Ts(`${path.basename(f)}: внутри записан другой номер — ${m.id}`, `${path.basename(f)}: a different number is recorded inside — ${m.id}`));
    let covered = 0;
    for (const fr of m.fragments ?? []) {
      stats.fragments++;
      if (!ids.has(fr.bubble)) problems.push(Ts(`${m.id}: фрагмент ссылается на несуществующий пузырь ${fr.bubble}`, `${m.id}: a fragment refers to a bubble that does not exist: ${fr.bubble}`));
      const span = locate(m.text, fr);
      if (!span) problems.push(Ts(`${m.id}: фрагмент пузыря ${fr.bubble} не найден в тексте («${(fr.quote ?? fr.from ?? '').slice(0, 40)}…»)`, `${m.id}: the fragment of bubble ${fr.bubble} is not found in the text ("${(fr.quote ?? fr.from ?? '').slice(0, 40)}…")`));
      else covered += span[1] - span[0];
    }
    stats.messages.push(`${m.id}: ${(m.fragments ?? []).length} ${Ts('фрагм.', 'fragm.')}, ~${Math.round((covered / (m.text.length || 1)) * 100)}%`);
    if (!(m.fragments ?? []).length) warn.push(Ts(`${m.id}: сообщение не разобрано на пузыри`, `${m.id}: the message is not sorted into bubbles`));
  }
  for (const f of listFiles(F.reports)) {
    const r = safe(f, null);
    if (!r) continue;
    stats.reports++;
    const id = path.basename(f, '.json');
    for (const p of reportProblems(r, id)) problems.push(p);
    if (!ids.has(id)) problems.push(Ts(`отчёт ${id}: нет такого пузыря`, `report ${id}: no such bubble`));
    const owner = g ? [...g.bubbles, ...arch.bubbles].find((b) => b.id === id) : null;
    for (const b of r.blocks ?? []) {
      // ссылки на несуществующие пузыри
      for (const m of JSON.stringify(b).matchAll(/#\/(?:back\/)?b\/([a-z0-9-]+)/g)) if (!ids.has(m[1])) problems.push(Ts(`отчёт ${id}: ссылка на несуществующий пузырь «${m[1]}»`, `report ${id}: a link to a bubble that does not exist: "${m[1]}"`));
      if (b.type !== 'needs' || owner?.archived) continue;
      for (const q of b.items ?? [])
        for (const o of q.options ?? []) {
          const m = /^\[[^\]]+\]\(#\/(?:back\/)?b\/([^)]+)\)$/.exec(String(o?.label ?? o ?? '').trim());
          const target = m && g ? [...g.bubbles, ...arch.bubbles].find((x) => x.id === m[1]) : null;
          if (target?.archived) warn.push(Ts(`отчёт ${id}: вопрос ${q.id} предлагает вариант «${target.title}», а этот пузырь уже на Изнанке — обнови вопрос`, `report ${id}: question ${q.id} offers the option "${target.title}", but that bubble is already on the Underside — update the question`));
        }
    }
  }
  let comments = safe(F.comments, []);
  if (!Array.isArray(comments)) (problems.push(Ts('comments.json испорчен: это не список', 'comments.json is damaged: it is not a list')), (comments = []));
  stats.comments = comments.length;
  const cids = new Set();
  for (const c of comments) {
    if (!ids.has(c.bubbleId)) problems.push(Ts(`комментарий ${c.id}: нет пузыря ${c.bubbleId}`, `comment ${c.id}: no bubble ${c.bubbleId}`));
    if (cids.has(c.id)) problems.push(Ts(`комментарий ${c.id}: номер повторяется`, `comment ${c.id}: the id is repeated`));
    cids.add(c.id);
    for (const f of Array.isArray(c.files) ? c.files : []) if (!fs.existsSync(path.join(F.media, String(f)))) warn.push(Ts(`комментарий ${c.id}: прикреплённого файла media/${f} нет`, `comment ${c.id}: the attached file media/${f} is missing`));
  }
  for (const c of comments) if (c.replyTo && !cids.has(c.replyTo)) warn.push(Ts(`комментарий ${c.id}: отвечает на несуществующий ${c.replyTo}`, `comment ${c.id}: replies to ${c.replyTo}, which does not exist`));
  // ждёт другую задачу, а показан как «ждёт тебя»: пользователь видит просьбу ответить без вопроса
  if (Array.isArray(g?.bubbles) && Array.isArray(g?.links))
    for (const b of g.bubbles)
      if ((b.status === 'waiting' || b.status === 'blocked') && !b.archived && blockers(g, b, g.bubbles).length > 0 && questions(b.id, comments).open.length === 0)
        warn.push(Ts(`пузырь ${b.id}: ждёт другую задачу, а стоит «ждёт пользователя» — верни в очередь: screen status ${b.id} new (связь depends уже есть)`, `bubble ${b.id}: it waits for another task but is marked "waiting for the user" — return it to the queue: screen status ${b.id} new (the depends link is already there)`));
  // «ждёт тебя», а в подписи ждём другой чат или генерацию: красная плашка без дела (пузырь journal-v67)
  if (Array.isArray(g?.bubbles))
    for (const b of g.bubbles)
      if ((b.status === 'waiting' || b.status === 'blocked') && !b.archived && othersWait(b.needs) && questions(b.id, comments).open.length === 0)
        warn.push(Ts(`пузырь ${b.id}: стоит «ждёт пользователя», а ${othersWaitHint(b.id, b.needs)}`, `bubble ${b.id}: marked "waiting for the user", but ${othersWaitHint(b.id, b.needs)}`));
  // недописанные файлы от оборванной записи: данным не мешают, но копятся
  const stale = [DATA, F.messages, F.reports].flatMap((d) => (fs.existsSync(d) ? fs.readdirSync(d).filter((f) => f.endsWith('.tmp')).map((f) => path.join(d, f)) : []));
  if (stale.length) warn.push(Ts(`остались недописанные файлы (${stale.length}) от оборванной записи — уберёт ${asCmd('screen doctor')}`, `unfinished files are left (${stale.length}) from an interrupted write — ${asCmd('screen doctor')} will remove them`));
  // догадки: сколько ждёт «да» или «нет» и что пользователь уже оспорил
  const guesses = [];
  const disputed = [];
  for (const f of listFiles(F.messages)) {
    let m = null;
    try {
      m = read(f, null); // о нечитаемом файле уже сказано выше — второй раз не повторяем
    } catch {
      m = null;
    }
    for (const fr of m?.fragments ?? []) {
      if (fr.disputed) disputed.push(Ts(`фрагмент ${m.id} → ${fr.bubble}: «${String(fr.quote ?? fr.from ?? '').slice(0, 50)}»`, `fragment ${m.id} → ${fr.bubble}: "${String(fr.quote ?? fr.from ?? '').slice(0, 50)}"`));
      else if (fr.guess) guesses.push(`${m.id} → ${fr.bubble}`);
    }
  }
  for (const l of g?.links ?? []) {
    if (l.disputed) disputed.push(Ts(`связь ${l.from} → ${l.to}`, `link ${l.from} → ${l.to}`));
    else if (l.guess) guesses.push(Ts(`связь ${l.from} → ${l.to}`, `link ${l.from} → ${l.to}`));
  }
  if (disputed.length) warn.push(Ts(`пользователь оспорил догадки (${disputed.length}) — перепривяжи: screen unfragment / screen fragment, screen unlink / screen link`, `the user disputed guesses (${disputed.length}) — relink them: screen unfragment / screen fragment, screen unlink / screen link`));
  return { problems, warn, stats, guesses, disputed, unread: comments.filter((c) => c.author === 'user' && !c.read) };
}

/** Найти цитату «по смыслу написания»: кавычки, тире, ё, регистр и пробелы не важны. Возвращает место в исходном тексте.
 *  Чат цитирует слова пользователя по памяти и путает «» с "", — с -, ё с е: раньше это был отказ «символ в символ»
 *  (≈10 раз, пузырь patch-hunt). Сохраняем всё равно его написание — вырезаем найденное место из исходного текста. */
function looseSpan(text, q) {
  const norm = (ch) => {
    const c = ch.toLowerCase();
    if ('«»„“”‟"\'‘’‚′″`'.includes(c)) return '"';
    if ('‐‑‒–—―−-'.includes(c)) return '-';
    if (c === 'ё') return 'е';
    if (/\s/.test(c) || c === '\u00a0') return ' ';
    return c;
  };
  const map = [];
  let t = '';
  for (let i = 0; i < text.length; i++) {
    const c = norm(text[i]);
    if (c === ' ' && (t.endsWith(' ') || !t.length)) continue;
    t += c;
    map.push(i);
  }
  const nq = [...String(q ?? '').trim()].map(norm).join('').replace(/ +/g, ' ');
  if (!nq) return null;
  const s = t.indexOf(nq);
  if (s < 0) return null;
  return [map[s], map[s + nq.length - 1] + 1];
}
function locate(text, fr) {
  if (fr.quote) {
    const s = text.indexOf(fr.quote);
    return s < 0 ? null : [s, s + fr.quote.length];
  }
  if (fr.from && fr.to) {
    const s = text.indexOf(fr.from);
    if (s < 0) return null;
    const e = text.indexOf(fr.to, s);
    return e < 0 ? null : [s, e + fr.to.length];
  }
  return null;
}

/** Служебные поля части отчёта: их ставит программа, в сравнение «изменилось ли» они не входят. */
const BLOCK_META = ['id', 'changedAt', 'addedAt', 'prev'];
const canon = (v) => (Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => [k, canon(v[k])])) : v);
function bareBlock(b) {
  const c = { ...b };
  for (const k of BLOCK_META) delete c[k];
  return JSON.stringify(canon(c));
}
/** Содержательная часть — то, что пользователь читает в середине отчёта. Вопросы, списки проверок, файлы и ход работы — это состояние: оно и должно меняться. */
const isContentBlock = (b) => !['needs', 'checklist', 'files', 'timeline', 'sources'].includes(b.type) && b.role !== 'more';

/**
 * Дополнение к отчёту: {tldr?, form?, add: [{after|under|first, …блок}], edit: [{id, …поля}], drop: [id]}.
 * Прежние части остаются на местах со своими именами; новые встают туда, куда сказано.
 */
function applyReportPatch(prev, p, problems) {
  const blocks = prev.blocks.map((b) => JSON.parse(JSON.stringify(b)));
  const at = (bid) => blocks.findIndex((b) => b.id === bid);
  const names = () => blocks.map((b) => b.id).filter(Boolean).join(', ');
  // куда встать «после части»: после неё самой и её сносок
  // у только что дописанной части имени ещё нет: без этой проверки undefined === undefined
  // проскакивал весь отчёт, и вторая часть с тем же after уходила в конец (журнал проекта, 05.12.2026)
  const afterOf = (i) => {
    let k = i + 1;
    if (blocks[i].id == null) return k;
    while (k < blocks.length && blocks[k].under === blocks[i].id) k++;
    return k;
  };
  const known = ['tldr', 'form', 'add', 'edit', 'drop', 'try'];
  // remove — то же, что drop: чаты пишут его сами собой, и отказ стоил лишнего шага (журналы проектов, 20–27.12.2026)
  if (Array.isArray(p.remove)) {
    p = { ...p, drop: [...(p.drop ?? []), ...p.remove] };
    delete p.remove;
  }
  // «try» сверху дополнения — шаг «попробуй сам» блока проверки: кладём его туда, а не отказываем (пузырь patch-hunt)
  if (typeof p.try === 'string') {
    const ck = [...blocks].reverse().find((b) => b.type === 'checklist') ?? (p.add ?? []).find((b) => b?.type === 'checklist');
    if (ck) ck.try = p.try;
    else problems.push(Ts('try — шаг блока проверки, а блока checklist в отчёте нет: допиши его с этим try', 'try belongs to the checklist block, and the report has no checklist: add one with this try'));
  }
  for (const k of Object.keys(p)) if (!known.includes(k)) problems.push(Ts(`в дополнении лишнее поле «${k}» (можно: ${known.join(', ')}; весь отчёт — с полем blocks)`, `the addition has an extra field "${k}" (allowed: ${known.join(', ')}; a whole report comes with the blocks field)`));
  for (const bid of p.drop ?? []) {
    if (at(bid) < 0) problems.push(Ts(`drop: части «${bid}» нет (части: ${names()})`, `drop: there is no part "${bid}" (parts: ${names()})`));
    else for (let k = blocks.length - 1; k >= 0; k--) if (blocks[k].id === bid || blocks[k].under === bid) blocks.splice(k, 1);
  }
  for (const e of p.edit ?? []) {
    const i = at(e?.id);
    if (i < 0) {
      problems.push(Ts(`edit: части «${e?.id}» нет (части: ${names()})`, `edit: there is no part "${e?.id}" (parts: ${names()})`));
      continue;
    }
    // «after» и «first» в правке — перенести часть: порядок частей с одним ярлыком — порядок в отчёте, и поменять его было нечем
    // (журнал проекта с роликами, 26.12.2026)
    const { after: moveAfter, first: moveFirst, ...fields } = e;
    const next = { ...blocks[i], ...fields };
    // рисунок берётся либо из html, либо из файла: новый источник заменяет старый, иначе старый html перекрывал новый файл (журнал проекта, 09.12.2026)
    if (next.type === 'art' && e.src != null && e.html === undefined) delete next.html;
    if (next.type === 'art' && e.html != null && e.src === undefined) delete next.src;
    for (const k of Object.keys(next)) if (next[k] === null) delete next[k];
    blocks[i] = next;
    if (moveFirst || moveAfter != null) {
      const top = moveFirst || moveAfter === 'top';
      if (!top && (at(moveAfter) < 0 || moveAfter === e.id)) {
        problems.push(Ts(`edit: некуда перенести ${e.id} — части «${moveAfter}» нет (части: ${names()})`, `edit: nowhere to move ${e.id} — there is no part "${moveAfter}" (parts: ${names()})`));
        continue;
      }
      // часть едет вместе со своими сносками
      const group = blocks.filter((b, k) => k === i || (b.under != null && b.under === e.id));
      for (const b of group) blocks.splice(blocks.indexOf(b), 1);
      blocks.splice(top ? 0 : afterOf(at(moveAfter)), 0, ...group);
    }
  }
  // Несколько частей с одним и тем же after (или first) встают в том порядке, в каком написаны:
  // следующая — после предыдущей новой, а не сразу за опорной (журнал проекта, 02.12.2026)
  const lastAfter = new Map();
  let firsts = 0;
  // Та же дописка второй раз не ложится: finish пишет отчёт, потом ставит статус; статус отказал — чат повторяет finish
  // с тем же файлом, и части задваивались (журнал проекта с роликами, 19.12.2026: три одинаковых дописки b50–b55)
  const dupKey = (x) => bareBlock({ ...x, role: undefined, under: undefined, to: undefined });
  const had = new Set(blocks.map(dupKey));
  let dups = 0;
  for (const a of p.add ?? []) {
    const { after: after0, first: first0, ...b } = a ?? {};
    // "after": "top" — то же, что "first": true
    const first = first0 || after0 === 'top';
    const after = after0 === 'top' ? undefined : after0;
    if (had.has(dupKey(b))) {
      dups++;
      continue;
    }
    const anchor = b.under ?? after;
    if (anchor != null) {
      const prevNew = b.under == null ? lastAfter.get(anchor) : undefined;
      const i = prevNew ? blocks.indexOf(prevNew) : at(anchor);
      if (i < 0) problems.push(Ts(`add: части «${anchor}» нет (части: ${names()})`, `add: there is no part "${anchor}" (parts: ${names()})`));
      else {
        blocks.splice(afterOf(i), 0, b);
        if (b.under == null) lastAfter.set(anchor, b);
      }
    } else if (first) blocks.splice(firsts++, 0, b);
    else blocks.push(b);
  }
  if (!p.add?.length && !p.edit?.length && !p.drop?.length && p.tldr == null) problems.push(Ts('дополнение пустое: нужен хотя бы tldr, add, edit или drop', 'the addition is empty: at least tldr, add, edit or drop is needed'));
  if (dups) console.log(Ts(`дописка: ${dups} из ${p.add.length} частей уже есть в отчёте слово в слово — второй раз не добавлены`, `addition: ${dups} of ${p.add.length} parts are already in the report word for word — not added twice`));
  return { form: p.form ?? prev.form, tldr: p.tldr ?? prev.tldr, blocks };
}
/**
 * Язык нового экрана, когда его не назвали (screen start без --lang). Копия для другой страны несёт рядом
 * screen/tools/defaults.json { "lang": "en" } — его кладёт export --lang en. Нет файла — русский, как было.
 */
/** Слова, которые программа сама кладёт на экран (вопросы, названия, пометки): по-русски или по-английски, смотря по языку экрана. */
/**
 * Мерка пользы (пузырь main-repair-1, 19.12.2026): отчёты пишутся дорого, а читались в среднем 8 секунд.
 * Считает по журналу действий экрана: сколько открытых отчётов человек читал дольше 30 секунд
 * и сколько готовых за эти дни пузырей он не открыл ни разу. Журнала нет — null.
 */
const WORTH_SEC = 30;
const reportWorth = (days = 7) => {
  const all = [];
  for (const f of [path.join(DATA, 'usage.1.jsonl'), path.join(DATA, 'usage.jsonl')]) {
    let text = '';
    try {
      text = fs.readFileSync(f, 'utf8');
    } catch {
      continue;
    }
    for (const line of text.split('\n')) {
      if (!line) continue;
      try {
        const r = JSON.parse(line);
        if (r && typeof r.e === 'string') all.push(r);
      } catch {
        /* оборванная строка — пропускаем */
      }
    }
  }
  if (!all.length) return null;
  const from = Date.now() - days * 24 * 60 * 60 * 1000;
  const closes = all.filter((r) => r.e === 'close' && Number.isFinite(r.s) && +new Date(r.at) >= from);
  const long = closes.filter((r) => r.s >= WORTH_SEC).length;
  const openedEver = new Set(all.filter((r) => r.e === 'open').map((r) => r.b));
  let done = [];
  try {
    done = loadGraph().bubbles.filter((b) => (b.history ?? []).some((h) => h.type === 'status' && h.to === 'done' && +new Date(h.at) >= from));
  } catch {
    /* графа нет — считаем только чтение */
  }
  return { days, closes: closes.length, long, pct: closes.length ? Math.round((long / closes.length) * 100) : 0, done: done.length, unopened: done.filter((b) => !openedEver.has(b.id)).length };
};
const worthLine = (w) =>
  Ts(
    `польза отчётов за ${w.days} дн.: дольше ${WORTH_SEC} с читал ${w.long} из ${w.closes} (${w.pct}%); готовых ${w.done}, из них не открыто ни разу ${w.unopened}`,
    `report worth, last ${w.days} days: read longer than ${WORTH_SEC} s: ${w.long} of ${w.closes} (${w.pct}%); done ${w.done}, never opened ${w.unopened}`,
  );

function reportProblems(r, id) {
  const out = [];
  if (r.bubbleId !== id) out.push(Ts(`отчёт ${id}: bubbleId «${r.bubbleId}» не совпадает с пузырём`, `report ${id}: bubbleId "${r.bubbleId}" does not match the bubble`));
  if (!r.tldr) out.push(Ts(`отчёт ${id}: нет tldr`, `report ${id}: no tldr`));
  if (!FORMS.includes(r.form)) out.push(r.form == null ? Ts(`отчёт ${id}: нет поля form — какой это отчёт (${FORMS.join(', ')})`, `report ${id}: no form field — what kind of report this is (${FORMS.join(', ')})`) : Ts(`отчёт ${id}: неизвестная форма «${r.form}» (${FORMS.join(', ')})`, `report ${id}: unknown form "${r.form}" (${FORMS.join(', ')})`));
  if (!Array.isArray(r.blocks) || !r.blocks.length) out.push(Ts(`отчёт ${id}: нет блоков`, `report ${id}: no blocks`));
  const seen = new Set();
  // путь с «/» на странице — адрес самого Экрана (/media/…, файлы из public), а не папка на диске
  const hasMedia = (src) => {
    if (/^(https?:|data:)/.test(src)) return true;
    if (!src.startsWith('/')) return fs.existsSync(path.join(F.media, src));
    const at = src.replace(/[?#].*$/, '');
    return at.startsWith('/media/') ? fs.existsSync(path.join(F.media, at.slice(7))) : ['public', 'dist'].some((d) => fs.existsSync(path.join(ROOT, d, at)));
  };
  for (const b of r.blocks ?? []) {
    if (!b.id) out.push(Ts(`отчёт ${id}: блок без id`, `report ${id}: a block without id`));
    if (seen.has(b.id)) out.push(Ts(`отчёт ${id}: id блока «${b.id}» повторяется`, `report ${id}: block id "${b.id}" is repeated`));
    seen.add(b.id);
    // часть без type: раньше «неизвестный блок «undefined»», и чат гадал, что не так (проект студии, 13.12: писал "kind" вместо "type")
    if (b.type == null) out.push(Ts(`отчёт ${id}: у части ${b.id ?? '(без id)'} нет поля "type"${b.kind ? ` — написано "kind": "${b.kind}", нужно "type"` : ''}`, `report ${id}: part ${b.id ?? '(no id)'} has no "type" field${b.kind ? ` — it says "kind": "${b.kind}", it must be "type"` : ''}`));
    else if (!BLOCKS.includes(b.type)) out.push(Ts(`отчёт ${id}: неизвестный блок «${b.type}»`, `report ${id}: unknown block "${b.type}"`));
    if (b.level && !['brief', 'normal', 'full'].includes(b.level)) out.push(Ts(`отчёт ${id}: блок ${b.id}: level «${b.level}»`, `report ${id}: block ${b.id}: level "${b.level}"`));
    const srcs = [];
    if (b.type === 'compare') {
      // всегда доска сравнения: items, от двух до шести (старые before / after экран показывает той же доской)
      if (Array.isArray(b.items) && b.items.length) {
        if (b.items.length < 2 || b.items.length > 6) out.push(Ts(`отчёт ${id}: блок ${b.id}: в сравнении от двух до шести картинок или видео, сейчас ${b.items.length}`, `report ${id}: block ${b.id}: a comparison takes two to six pictures or videos, now ${b.items.length}`));
        srcs.push(...b.items.map((i) => i?.src));
      } else srcs.push(b.before?.src, b.after?.src);
      // by: "sound" — у роликов одна картинка и разный звук: один плеер и переключатель дорожек (пузырь compare-by-sound, 22.12.2026)
      if (b.by != null && (b.by !== 'sound' || !(b.items ?? []).length || !b.items.every((i) => /\.(mp4|webm|mov|m4v)$/i.test(String(i?.src ?? '')))))
        out.push(Ts(`отчёт ${id}: блок ${b.id}: by бывает только "sound" и только когда все items — ролики (mp4, webm, mov); отдельные звуки — частями audio`, `report ${id}: block ${b.id}: by can only be "sound", and only when all items are videos (mp4, webm, mov); separate sounds go in audio parts`));
      // focus — место, к которому доска открывается приближенной: доли кадра (пузырь compare-focus, 14.12.2026)
      if (b.focus != null) {
        const f = b.focus;
        const num = (v) => typeof v === 'number' && Number.isFinite(v);
        if (typeof f !== 'object' || ![f.x, f.y, f.w, f.h].every(num) || f.w <= 0 || f.h <= 0 || f.x < 0 || f.y < 0 || f.x + f.w > 1.001 || f.y + f.h > 1.001)
          out.push(Ts(`отчёт ${id}: блок ${b.id}: focus — область внутри кадра в долях от 0 до 1: {"x": 0.42, "y": 0.55, "w": 0.2, "h": 0.25} (x, y — левый верхний угол, w, h — ширина и высота); сейчас ${JSON.stringify(f)}`, `report ${id}: block ${b.id}: focus is an area inside the frame in fractions from 0 to 1: {"x": 0.42, "y": 0.55, "w": 0.2, "h": 0.25} (x, y — top left corner, w, h — width and height); now ${JSON.stringify(f)}`));
      }
    }
    if (b.type === 'pano') {
      const pics = Array.isArray(b.items) ? b.items : [];
      if (!pics.length || pics.length > 6 || !pics.every((i) => /\.(png|jpe?g|webp)$/i.test(String(i?.src ?? '')))) out.push(Ts(`отчёт ${id}: блок ${b.id}: панораме нужны items — от одной до шести картинок-развёрток 2:1 (jpg, png, webp): {"type": "pano", "items": [{"src": "…", "label": "…"}]}`, `report ${id}: block ${b.id}: a panorama needs items — one to six 2:1 pictures (jpg, png, webp): {"type": "pano", "items": [{"src": "…", "label": "…"}]}`));
      if (b.look != null && !(typeof b.look === 'object' && [b.look.x, b.look.y].every((v) => typeof v === 'number' && v >= 0 && v <= 1))) out.push(Ts(`отчёт ${id}: блок ${b.id}: look — куда смотреть в начале, доли картинки от левого верхнего угла: {"x": 0.5, "y": 0.5}`, `report ${id}: block ${b.id}: look is where to look first, fractions of the picture from the top left corner: {"x": 0.5, "y": 0.5}`));
      srcs.push(...pics.map((i) => i?.src));
    }
    if (b.type === 'gallery') srcs.push(...(b.items ?? []).map((i) => i.src));
    if (b.type === 'video') srcs.push(b.src, ...(b.poster ? [b.poster] : []));
    if (b.type === 'audio') srcs.push(b.src);
    // рисунок кодом: либо файл в media, либо сам код в блоке
    if (b.type === 'art' || b.type === 'tune') {
      if (b.src) srcs.push(b.src);
      else if (!b.html) out.push(Ts(`отчёт ${id}: блок ${b.id}: рисунку нужен src (файл .html в media) или html`, `report ${id}: block ${b.id}: a drawing needs src (an .html file in media) or html`));
    }
    // «ответ крупно» показывает только поле text: без него на экране пустая рамка (так и случилось: текст положили в md)
    if (b.type === 'answer' && !(typeof b.text === 'string' && b.text.trim())) out.push(Ts(`отчёт ${id}: блок ${b.id}: у ответа нужен text — несколько слов крупно; длинное объяснение — блоком text с md`, `report ${id}: block ${b.id}: an answer needs text — a few words in big letters; a long explanation goes in a text block with md`));
    // кусок Экрана: только существующие пузыри
    if (b.type === 'piece' && !(b.part === 'my-claude' || b.part === 'brand' || b.part === 'action-plate' || b.part === 'action-plate-chat' || b.part === 'audio-menu' || b.part === 'group-accept' || b.part === 'file-links') && !(Array.isArray(b.bubbles) && b.bubbles.length && b.bubbles.every((x) => typeof x === 'string'))) out.push(Ts(`отчёт ${id}: блок ${b.id}: куску Экрана нужен список пузырей bubbles или part: my-claude | brand | action-plate | audio-menu | group-accept | file-links`, `report ${id}: block ${b.id}: a piece needs a bubbles list or part: my-claude | brand | action-plate | audio-menu | group-accept | file-links`));
    // мои проекты с Экраном: names — имя для показа по короткому имени экрана, только строки
    if (b.type === 'projects' && b.names != null && !(typeof b.names === 'object' && !Array.isArray(b.names) && Object.values(b.names).every((x) => typeof x === 'string'))) out.push(Ts(`отчёт ${id}: блок ${b.id}: у списка проектов names — это { "короткое имя экрана": "как показывать" }`, `report ${id}: block ${b.id}: a projects list takes names as { "screen short name": "display name" }`));
    // живая мини-программа: страничка со своим кодом, файл .html в media
    if (b.type === 'play') {
      // «app:…» — окошко настоящего Экрана (правило 39), файла нет
      if (typeof b.src === 'string' && b.src.startsWith('app:')) {
        /* ничего не проверяем: это адрес самого Экрана */
      } else if (typeof b.src !== 'string' || !/\.html?$/.test(b.src)) out.push(Ts(`отчёт ${id}: блок ${b.id}: мини-программе нужен src — файл .html в media`, `report ${id}: block ${b.id}: a mini-program needs src — an .html file in media`));
      else srcs.push(b.src);
    }
    // живой кусок Экрана: только адрес на этом компьютере (песочница на копии данных)
    if (b.type === 'live' && !(typeof b.src === 'string' && /^http:\/\/(localhost|127\.0\.0\.1):\d+\//.test(b.src))) out.push(Ts(`отчёт ${id}: блок ${b.id}: живому куску Экрана нужен src вида http://localhost:5188/…`, `report ${id}: block ${b.id}: a live piece of Ekran needs src like http://localhost:5188/…`));
    // живой образец: ручки меняют CSS-переменные рисунка, поэтому имя — как у переменной, значение — в своих границах
    if (b.type === 'tune') {
      const ks = Array.isArray(b.knobs) ? b.knobs : [];
      if (!ks.length || ks.length > 8) out.push(Ts(`отчёт ${id}: блок ${b.id}: у образца от 1 до 8 ручек (knobs), сейчас ${ks.length}`, `report ${id}: block ${b.id}: a sample takes 1 to 8 knobs, now ${ks.length}`));
      const names = new Set();
      for (const k of ks) {
        const at = Ts(`отчёт ${id}: блок ${b.id}: ручка «${k?.name ?? '?'}»`, `report ${id}: block ${b.id}: knob "${k?.name ?? '?'}"`);
        if (!k || typeof k.name !== 'string' || !/^[a-z][a-z0-9-]*$/.test(k.name)) { out.push(Ts(`${at}: name — латиницей, как CSS-переменная (blur, radius, hue)`, `${at}: name — in Latin letters, like a CSS variable (blur, radius, hue)`)); continue; }
        if (names.has(k.name)) out.push(Ts(`${at}: имя повторяется`, `${at}: the name is repeated`));
        names.add(k.name);
        if (typeof k.label !== 'string' || !k.label.trim()) out.push(Ts(`${at}: нужна подпись label — обычными словами`, `${at}: a label is needed — in ordinary words`));
        if (Array.isArray(k.options)) {
          if (k.options.length < 2 || !k.options.some((o) => o?.value === k.value)) out.push(Ts(`${at}: у выбора нужно от двух вариантов, и value — один из них`, `${at}: a choice needs at least two options, and value must be one of them`));
        } else if (![k.min, k.max, k.value].every((v) => typeof v === 'number' && Number.isFinite(v)) || !(k.min < k.max) || k.value < k.min || k.value > k.max) {
          out.push(Ts(`${at}: у ползунка нужны числа min < max и value между ними`, `${at}: a slider needs numbers min < max and value between them`));
        }
      }
    }
    for (const s of srcs) {
      if (s && hasMedia(s)) continue;
      if (s && (/^(\/|~\/|file:)/.test(s))) {
        out.push(Ts(`отчёт ${id}: блок ${b.id}: файл ${s} на странице не откроется — вместо него будет чёрный прямоугольник. ${fs.existsSync(s) ? 'Файл цел: допиши отчёт командой report — она положит его в media сама' : `Файла по этому пути нет: проверь путь или положи файл командой ${asCmd('screen media')} <путь>`}`, `report ${id}: block ${b.id}: the page cannot open ${s} — there will be a black rectangle instead. ${fs.existsSync(s) ? 'The file is there: add to the report with the report command and it will put the file into media itself' : `There is no file at this path: check it, or put the file in with ${asCmd('screen media')} <path>`}`));
        continue;
      }
      // файл клали командой media, и исходник цел — значит, копию убрали руками (Finder, rm); вернуть можно одной командой
      const orig = s ? mediaFrom()[s]?.src : null;
      const back = orig && fs.existsSync(orig) ? Ts(` — его убрали руками, исходник цел: ${asCmd('screen media')} --back ${s}`, ` — it was removed by hand, the original is intact: ${asCmd('screen media')} --back ${s}`) : '';
      out.push(Ts(`отчёт ${id}: нет файла media/${s}${back}`, `report ${id}: no file media/${s}${back}`));
    }
    if (b.type === 'needs' && !(b.items ?? []).length) out.push(Ts(`отчёт ${id}: в блоке ${b.id} нет вопросов — нужен список items: [{ id, question, options }]`, `report ${id}: block ${b.id} has no questions — an items list is needed: [{ id, question, options }]`));
    if (b.type === 'needs') for (const q of b.items ?? []) if (!q.id || !q.question) out.push(Ts(`отчёт ${id}: вопрос в блоке ${b.id} без id или текста`, `report ${id}: a question in block ${b.id} has no id or text`));
  }
  return out;
}

/**
 * Глаза автора (пузырь art-mech, 13.12.2026): записан новый или изменённый рисунок — снять отчёт в светлой и тёмной теме
 * и назвать пути к снимкам. Рисунок пишется текстом вслепую, и безвкусное доходило до человека раньше, чем до автора.
 * Ничего не запрещает и не судит: только показывает. Экран не запущен — молчит; SCREEN_SHOT=0 — выключено.
 */
/** Есть ли у пузыря своя сценка — то, что страница «Идеи» кладёт на карточку (src/views/Ideas.tsx, sceneOf) */
function hasScene(id) {
  const blocks = read(path.join(F.reports, `${id}.json`), null)?.blocks ?? [];
  // картинка, видео и «было/стало» тоже идут на карточку идеи (Ideas.tsx): задача, ставшая идеей, их не теряет
  // и чат не будят перерисовывать то, что уже есть (жалоба 13.12, logic-audit-4)
  return blocks.some((x) => x.type === 'art' || (x.type === 'play' && !String(x.src ?? '').startsWith('app:')) || ((x.type === 'gallery' || x.type === 'pano') && x.items?.length) || (x.type === 'video' && x.src) || (x.type === 'compare' && (x.before || x.after || x.items?.length)));
}
const SHOT_TYPES = new Set(['art', 'play', 'tune', 'piece', 'live']);
function showShots(id, r, ids) {
  if (process.env.SCREEN_SHOT === '0') return;
  if (!(r.blocks ?? []).some((b) => ids.includes(b.id) && SHOT_TYPES.has(b.type))) return;
  const shot = shootReport(id, { port: String(process.env.SCREEN_PORT || 5199) });
  if (shot.down) return;
  if (!shot.ok) return console.log(Ts(`  снимок рисунка: ${shot.why}`, `  picture snapshot: could not take it — open the report yourself`));
  console.log(Ts('  рисунок снят — открой оба снимка и посмотри глазами, прежде чем отвечать:', '  the picture is captured — open both snapshots and look before you answer:'));
  for (const f of shot.files) console.log(`    ${f.theme === 'light' ? Ts('светлая', 'light') : Ts('тёмная', 'dark')}: ${f.file}`);
}

/**
 * Сценка плана: со скриптами — живая страничка (play) из файла в данных, без скриптов — рисунок (art).
 * Рисунок art чистится от скриптов, и сценка из деталей набора (public/kit/ek.html) вставала пустой (пузырь art-mech, 13.12.2026).
 */
function planScene(id, html) {
  const caption = T('Как это будет выглядеть', 'How it will look');
  if (!/<script[\s>]/i.test(html)) return { type: 'art', html, caption };
  fs.mkdirSync(F.media, { recursive: true });
  const base = `${String(id).replace(/[^a-zа-яё0-9._-]+/gi, '-')}-plan`;
  let name = `${base}.html`;
  for (let i = 2; fs.existsSync(path.join(F.media, name)) && fs.readFileSync(path.join(F.media, name), 'utf8') !== html; i++) name = `${base}-${i}.html`;
  fs.writeFileSync(path.join(F.media, name), html);
  return { type: 'play', src: name, height: 360, caption };
}

/** Слова, которые пользователю нужно просто сказать, из подписи --needs («напиши в чате «да, запускай»» → «да, запускай»).
    Та же мерка, что sayOf в src/report/say.ts (красная плашка на экране); самопроверка сверяет обе (решение 350). */
/** Подпись --needs просит дело на стороне, а не ответ: войти, выбрать аккаунт, установить, оплатить, дать доступ (находка S4).
 *  «Пришли файл» сюда не входит: файл присылают в чат, как ответ (так и было задумано для --no-buttons). */
function actionNeeds(needs) {
  const t = String(needs ?? '').replace(/\s+/g, ' ');
  return /(^|[^\p{L}])(войт|войд|зайт|зайд|залогин|авториз|подключ|установ|оплат|выбрать\s+аккаунт|выбери\s+аккаунт|(дай|открой|выдай)\s+доступ|sign\s+in|log\s*in|install|pay\b|connect|grant\s+access)/iu.test(t);
}
/**
 * Подпись «что нужно» говорит, что ждём не пользователя, а другой чат, генерацию, помощника или лимит (журнал проекта с роликами,
 * 19.12.2026: «генерируется в главном чате, жду результат» — красная плашка «Нужно твоё действие», хотя от него ничего не нужно;
 * и «подходящего статуса „ждём другой чат“ нет»). Он есть: new --waits — задача уходит из очереди, сторож её не будит, плашки нет.
 */
const OTHER_WAIT = /(?:^|[^\p{L}])(?:главн\S*\s+чат\S*|друг\S*\s+чат\S*|отдельн\S*\s+чат\S*|сайд-?чат\S*|чат\S*\s+задачи|помощник\S*|генерац\S*|генериру\S*|рендер\S*|считается|докачива\S*|скачива\S*|загружа\S*|в\s+очеред\S*|лимит\S*|main\s+chat|other\s+chat|side\s+chat|helper\S*|generat\S*|render\S*|download\S*|rate\s+limit)(?:$|[^\p{L}])/iu;
const WAIT_CUE = /(?:^|[^\p{L}])(?:жд[уёеа]\S*|ожида\S*|пока|результат\S*|когда\s+(?:закончит|будет|придёт|готов\S*)|wait\S*|until|result\S*)(?:$|[^\p{L}])/iu;
const USER_CUE = /(?:^|[^\p{L}])(?:тво\S*|теб\S*|ты|вам|нажми|ответь|скажи|напиши|выбери|реши|посмотри|проверь|загрузи|пришли|дай|войди|оплати|одобри|подтверди|согласу\S*|разреши|сделай|запусти|открой|включи|установи|your|you|press|click|say|choose|approve|confirm)(?:$|[^\p{L}])|[«"“„]да[»"”“]/iu;
function othersWait(needs) {
  const t = String(needs ?? '').replace(/\s+/g, ' ');
  return OTHER_WAIT.test(t) && WAIT_CUE.test(t) && !USER_CUE.test(t);
}
const othersWaitHint = (id, needs) =>
  Ts(
    `«${needs}» — ждём не пользователя: красная плашка «нужно твоё действие» была бы неправдой. Ждёшь другой чат, генерацию, помощника или лимит — screen status ${id} new --waits "${String(needs).replace(/"/g, "'").slice(0, 120)}": задача уходит из очереди, сторож её не будит, плашки нет; дождался — status working. Нужен его ответ или дело — так и напиши в подписи: «Ответь…», «Нажми…».`,
    `"${needs}" — this waits for something other than the user: the red "your action is needed" plate would be untrue. Waiting for another chat, a generation, a helper or a limit — screen status ${id} new --waits "${String(needs).replace(/"/g, "'").slice(0, 120)}": the task leaves the queue, the watcher does not wake it, no plate; when it arrives — status working. If the user's answer or action is needed — say which in the label: "Answer…", "Press…".`,
  );
/** Подпись просит написать что-то в чате Claude (обычно разрешение): кнопкой на экране это не сделать (разбор проекта студии, 13.12). */
function chatWords(needs) {
  return !!needs && /(?:^|[^\p{L}])(?:в\s+(?:\S+\s+){0,2}чат[еуа]?|in\s+(?:the\s+)?(?:\S+\s+){0,2}chat)(?:$|[^\p{L}])/iu.test(String(needs).replace(/\s+/g, ' '));
}
/**
 * Его короткое «да» по этой задаче за последний час: { id, at, quote } или null.
 * Журнал «да не принято сразу» (проект с роликами, 19.12.2026): «да» на скачивание программы в 14:07, через две минуты — новая карточка
 * «да» на её докачку при первом запуске, и он: «я же сказал да!». Весь шаг надо спрашивать разом.
 */
const YES_RE = /^(?:да|yes|ага|давай|ок|okay|ok|го|запускай|качай|ставь|делай)(?![\p{L}\d])/iu;
function recentYes(b, mins = 60) {
  const since = Date.now() - mins * 60e3;
  let best = null;
  for (const f of listFiles(F.messages)) {
    const m = read(f, null);
    if (!m?.at || Date.parse(m.at) < since) continue;
    for (const fr of m.fragments ?? []) {
      if ((fr.bubble ?? fr.bubbleId) !== b.id) continue;
      const q = String(fr.quote ?? m.text ?? '').replace(/<!--[\s\S]*?-->/g, '').replace(/^\s*>.*$/gm, '').trim();
      if (!YES_RE.test(q) || q.length > 40) continue;
      if (!best || Date.parse(m.at) > Date.parse(best.at)) best = { id: m.id, at: m.at, quote: q };
    }
  }
  return best;
}
/**
 * Просьба сделать что-то «в терминале», «на вкладке», «в другом чате», а ссылки туда нет: человек не находит, где это
 * («нажми в терминале, вкладка events test» — терминал был в отдельном чате, пузырь mcp-events-wake, 18.12; logic-audit-4).
 */
const ELSEWHERE = /терминал|вкладк|в\s+(?:другом|том|соседнем|отдельном|его|своём|моём)\s+чате|в\s+чате\s+задачи|\bterminal\b|\btab\b|(?:other|another|separate|that)\s+chat/iu;
const PLACE_LINK = /\]\(\s*(?:#?local_|https?:\/\/|claude:)|(?:^|[^\p{L}\d_])local_[0-9a-z-]{6,}/iu;
function elsewhereNoLink(texts) {
  const all = texts.filter(Boolean).map(String).join('\n');
  return ELSEWHERE.test(all) && !PLACE_LINK.test(all);
}
const elsewhereHint = () =>
  Ts(
    '  подсказка: просишь сделать что-то в терминале, на вкладке или в другом чате, а ссылки туда нет — человек это место не найдёт. Положи в отчёт ссылку, по которой оно откроется: [название чата](#local_…) (номер — screen chat list или list_sessions), а лучше сделай сам, без его нажатий.',
    '  hint: you ask for something in a terminal, a tab or another chat, and there is no link to it — the person will not find the place. Put a link that opens it into the report: [chat title](#local_…) (the id — screen chat list or list_sessions), or better do it yourself, without their clicks.',
  );
function sayWords(needs) {
  if (!needs || chatWords(needs)) return null;
  const q = `[«"“„]([^«»"“”„]{1,60})[»"”“]`;
  const verb = new RegExp(`(?:^|[^\\p{L}])(?:напиши|скажи|ответь|набери|пришли|write|say|type|reply)(?:\\s+(?:мне|сюда|здесь|here))*\\s*[:—-]?\\s*${q}`, 'iu');
  const text = String(needs).replace(/\s+/g, ' ');
  return verb.exec(text)?.[1].trim() || null;
}
export {
  mediaFrom,
  mediaUsers,
  MEDIA_LINK_FROM,
  missingMedia,
  validate,
  looseSpan,
  locate,
  BLOCK_META,
  canon,
  bareBlock,
  isContentBlock,
  applyReportPatch,
  WORTH_SEC,
  reportWorth,
  worthLine,
  reportProblems,
  hasScene,
  SHOT_TYPES,
  showShots,
  planScene,
  actionNeeds,
  OTHER_WAIT,
  WAIT_CUE,
  USER_CUE,
  othersWait,
  othersWaitHint,
  chatWords,
  YES_RE,
  recentYes,
  ELSEWHERE,
  PLACE_LINK,
  elsewhereNoLink,
  elsewhereHint,
  sayWords,
};
