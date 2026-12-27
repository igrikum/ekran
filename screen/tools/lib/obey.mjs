/**
 * Послушание и журнал: промахи, ящик замечаний и пожелания, журнал ошибок, проверки послушания, скиллы, счёт.
 * Часть screen.mjs (разрезан 20.12.2026, шаг 6 главного ремонта): точка входа — screen/tools/screen.mjs.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { SKILL_IDLE_DAYS, SKILL_MIN, timesRu, memberKey, mineSkills, mySkills, shareOf, skillsUsed } from '../skills.mjs';
import { acquire, nextMessageNumber } from '../safety.mjs';
import { DATA, F, FEEDBACK, FEEDBACK_HOME, HERE, RELEASES, ROOT } from './paths.mjs';
import { now, read, screenLang, T, Ts, uid, when, write } from './core.mjs';
import { allBubbles, listFiles, loadComments, loadGraph } from './graph.mjs';
import { listReleases, moveTargets, pinOf, regLoad } from './release.mjs';
import { hideSecrets, isNotice } from './hooks.mjs';
import { loadRules } from './rules.mjs';

/* ───────────── журнал ошибок: на что пользователь ругался (пузырь anger-watch, решение 355) ─────────────
   Хук сообщения ищет слова о повторе («опять», «я же просил», «который раз»…) — без модели, лимитов не тратит.
   Один мат сигналом не считается: он есть в 288 из 775 сообщений, в том числе в довольных. Жалоба и «Доделать» с экрана
   ждут записи: чат называет, что сломал, и пишет вид ошибки (screen slip). Журнал один на все проекты — рядом с правилами.
   Тот же вид второй раз — Экран сам заводит пузырь «Сделать проверкой?»: железное правило или проверка в коде. */
const SLIPS = path.join(path.dirname(RELEASES), 'slips.json');
// раньше этой даты «Доделать» записи не ждёт: иначе после выпуска все свежие возвраты разом потребовали бы журнала
const SLIP_SINCE = '2026-12-18T00:00:00Z';
const SLIP_DAYS = 30;
const SLIP_PREFIX = 'slip-';
// «ну сколько уже может это продолжаться», «уже который месяц», «такая же хрень», «вечно чиню» — жалобы без слова «опять»:
// ручная сверка за две недели нашла 15 жалоб там, где программа видела 11 (пузырь obey-score, 26.12.2026)
const UPSET_RE = /(?<![а-яёa-z])(опять|снова|скольк[оа]?\s+(?:[а-яё]+\s+)?уже\s+(?:можно|может\s+(?:вс[её]|это|продолж)[а-яё]*)|уже\s+который\s+(?:день|месяц|год)|каждый\s+раз\s+(?:обеща[а-яё]*|одно\s+и\s+то\s+же)|так(?:ая|ую|ой)\s+же\s+(?:х[у]йн|хрен|фигн|ошибк)[а-яё]*|вечно\s+(?:чин|лома)[а-яё]*|я\s+(?:же\s+|тебе\s+|уже\s+)+(?:просил|говорил|сказал|писал|объяснял)|сколько\s+(?:можно|раз)|(?:в\s+)?который\s+раз|в\s+очередной\s+раз|again|i\s+told\s+you|how\s+many\s+times)(?![а-яёa-z])/gi;
/** Слова о повторе в тексте пользователя: ['опять', 'сколько раз'] или []. */
const upsetWords = (text) => [...new Set([...String(text ?? '').matchAll(UPSET_RE)].map((x) => x[1].toLowerCase().replace(/\s+/g, ' ')))];
const slipKey = (s) => String(s ?? '').trim().toLowerCase().replace(/ё/g, 'е').replace(/[«»"'“”.,!?:;()]/g, '').replace(/\s+/g, ' ');
const slipStems = (s) => new Set(slipKey(s).split(' ').filter((w) => w.length >= 4).map((w) => w.slice(0, 5)));
function loadSlips() {
  const v = read(SLIPS, null);
  return { slips: Array.isArray(v?.slips) ? v.slips : [], kinds: v?.kinds && typeof v.kinds === 'object' && !Array.isArray(v.kinds) ? v.kinds : {} };
}
function saveSlips(j) {
  fs.mkdirSync(path.dirname(SLIPS), { recursive: true });
  const tmp = `${SLIPS}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(j, null, 2) + '\n');
  fs.renameSync(tmp, SLIPS);
}
/** Папка данных этого Экрана — так записи журнала знают, чей пузырь (id пузырей в проектах повторяются). */
const slipData = () => {
  try {
    return fs.realpathSync(DATA);
  } catch {
    return path.resolve(DATA);
  }
};
const slipProject = () => {
  const a = read(path.join(DATA, 'attached.json'), null);
  return a?.project ? path.basename(a.project) : String(read(F.graph, null)?.project?.name ?? T('Экран', 'Ekran'));
};
/** Записи журнала без двойных: одно сообщение, записанное дважды в тот же вид, — один раз (пузырь slip-5d12b8). Сам журнал не трогаем. */
function slipTimes(slips) {
  const seen = new Set();
  return slips.filter((s) => {
    if (!s?.kind || !s.msg) return true;
    const k = JSON.stringify([s.data ?? '', s.msg, slipKey(s.kind)]);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
/** Виды ошибок с числом раз: [{ kind, key, n, last, projects, fixed }], частые — первыми. days — только за последние дни. */
function slipKinds(j = loadSlips(), days = 0) {
  const from = days ? Date.now() - days * 864e5 : 0;
  const m = new Map();
  for (const s of slipTimes(j.slips)) {
    if (!s?.kind || Date.parse(s.at) < from) continue;
    const k = slipKey(s.kind);
    const x = m.get(k) ?? { kind: s.kind, key: k, n: 0, last: s.at, projects: [] };
    x.n++;
    if (Date.parse(s.at) > Date.parse(x.last)) x.last = s.at;
    if (s.project && !x.projects.includes(s.project)) x.projects.push(s.project);
    m.set(k, x);
  }
  return [...m.values()].map((x) => ({ ...x, fixed: j.kinds[x.key]?.fixed ?? null })).sort((a, b) => b.n - a.n || Date.parse(b.last) - Date.parse(a.last));
}
const slipFixedText = (f) => (f?.rule ? Ts(`правило ${f.rule}`, `rule ${f.rule}`) : f?.code ? Ts('проверка в коде', 'a check in code') : f?.skip ? Ts('проверкой не стала', 'not made a check') : '');
/** Строка «бывали: «A» ×2, «B» ×1» — чтобы чат писал тот же вид тем же названием. */
const slipKnown = (j = loadSlips()) => {
  const k = slipKinds(j).slice(0, 8);
  return k.length ? Ts(` Уже бывали: ${k.map((x) => `«${x.kind}» ×${x.n}`).join(', ')} — тот же вид пиши тем же названием.`, ` Already seen: ${k.map((x) => `"${x.kind}" ×${x.n}`).join(', ')} — write the same kind with the same name.`) : '';
};
/** Подсказка хука, когда в сообщении жалоба. */
const slipAsk = (id, words) =>
  Ts(
    `Экран: пользователь недоволен («${words.join('», «')}»). Сначала одной фразой скажи ему, что сломал, потом запиши ошибку: screen slip "<вид ошибки, 2–5 слов>" --msg ${id} --bubble <пузырь>.${slipKnown()} Это не жалоба («сделай снова») — screen slip none --msg ${id} --why "почему".`,
    `Ekran: the user is unhappy ("${words.join('", "')}"). First tell the user in one sentence what you broke, then log the mistake: screen slip "<kind of mistake, 2–5 words>" --msg ${id} --bubble <bubble>.${slipKnown()} Not a complaint ("do it again") — screen slip none --msg ${id} --why "why".`,
  );
/**
 * Жалобы, ждущие записи в журнал: сообщения со словами о повторе и «Доделать» с экрана, за сутки.
 * sid — чей ход кончается: свежее сообщение другого чата — его забота (полчаса, как у неразобранных). only — только эти пузыри (отдельный чат),
 * skip — эти пузыри ведёт другой чат.
 */
function slipsPending({ sid = '', only = null, skip = null } = {}) {
  const t = Date.now();
  const out = [];
  for (const f of listFiles(F.messages)) {
    const m = read(f, null);
    if (!m?.upset || m.slip || m.foreign || t - Date.parse(m.at) > 864e5) continue;
    if (only ? !(m.sid && sid && m.sid === sid) : m.sid && sid && m.sid !== sid && t - Date.parse(m.at) < 30 * 60e3) continue;
    out.push({ kind: 'msg', id: m.id, words: m.upset.words ?? [], text: String(m.text ?? '') });
  }
  const g = read(F.graph, null);
  if (!Array.isArray(g?.bubbles)) return out;
  const j = loadSlips();
  const me = slipData();
  for (const b of g.bubbles) {
    if (b.archived || (only && !only.has(b.id)) || skip?.has(b.id)) continue;
    const e = (b.history ?? []).findLast((x) => x.type === 'status' && x.by === 'user' && /^(Доделать|Send back)/.test(x.note ?? ''));
    if (!e || Date.parse(e.at) < Date.parse(SLIP_SINCE) || t - Date.parse(e.at) > 864e5) continue;
    if (j.slips.some((s) => s.bubble === b.id && s.data === me && Date.parse(s.at) >= Math.floor(Date.parse(e.at) / 1000) * 1000)) continue;
    out.push({ kind: 'back', id: b.id, title: b.title });
  }
  return out;
}
const slipReason = (sp) =>
  Ts(
    `Пользователь недоволен, а ошибка не записана (${sp.length}): ${sp.slice(0, 4).map((x) => (x.kind === 'msg' ? `${x.id} «${x.words.join(', ')}»: «${x.text.slice(0, 60).replace(/\s+/g, ' ')}…»` : `пузырь ${x.id} «${x.title}» вернул «Доделать»`)).join('; ')}. Скажи ему одной фразой, что сломал, и запиши: screen slip "<вид ошибки>" ${sp[0].kind === 'msg' ? `--msg ${sp[0].id} --bubble <пузырь>` : `--bubble ${sp[0].id}`}.${slipKnown()} Не жалоба — screen slip none ${sp[0].kind === 'msg' ? `--msg ${sp[0].id}` : `--bubble ${sp[0].id}`} --why "почему".`,
    `The user is unhappy, and the mistake is not logged (${sp.length}): ${sp.slice(0, 4).map((x) => (x.kind === 'msg' ? `${x.id} "${x.words.join(', ')}": "${x.text.slice(0, 60).replace(/\s+/g, ' ')}…"` : `bubble ${x.id} "${x.title}" was sent back`)).join('; ')}. Tell the user in one sentence what you broke, and log it: screen slip "<kind of mistake>" ${sp[0].kind === 'msg' ? `--msg ${sp[0].id} --bubble <bubble>` : `--bubble ${sp[0].id}`}.${slipKnown()} Not a complaint — screen slip none ${sp[0].kind === 'msg' ? `--msg ${sp[0].id}` : `--bubble ${sp[0].id}`} --why "why".`,
  );
/** Сводка начала разговора: на что пользователь ругался за месяц, во всех проектах. */
function slipsText() {
  const k = slipKinds(loadSlips(), SLIP_DAYS);
  if (!k.length) return '';
  const g = read(F.graph, null);
  const offer = (x) => (Array.isArray(g?.bubbles) ? g.bubbles.find((b) => b.id === slipBubbleId(x.key) && !b.archived && b.status !== 'done') : null);
  return [
    Ts(`НА ЧТО ПОЛЬЗОВАТЕЛЬ РУГАЛСЯ за ${SLIP_DAYS} дней, во всех проектах (screen slip) — не повторяй:`, `WHAT THE USER COMPLAINED ABOUT in ${SLIP_DAYS} days, in all projects (screen slip) — do not repeat it:`),
    ...k.slice(0, 8).map((x) => {
      const o = offer(x);
      const tail = x.fixed ? slipFixedText(x.fixed) : o ? Ts(`ждёт ответа: сделать проверкой (пузырь ${o.id})`, `waiting: make it a check (bubble ${o.id})`) : x.n >= 2 ? Ts('повтор — предложи сделать проверкой', 'a repeat — offer to make it a check') : '';
      return `  ×${x.n}  ${x.kind}${tail ? `  — ${tail}` : ''}`;
    }),
  ].join('\n');
}
const slipBubbleId = (key) => `${SLIP_PREFIX}${crypto.createHash('sha1').update(key).digest('hex').slice(0, 6)}`;
/** Тот же вид второй раз: пузырь с вопросом «Сделать проверкой?». Вернёт id пузыря (новый или уже открытый) или ''. */
function slipOffer(kind, key, list) {
  const g = loadGraph();
  const id = slipBubbleId(key);
  const old = allBubbles(g).find((b) => b.id === id);
  if (old) return old.archived || old.status === 'done' ? '' : id;
  const at = now();
  const cat = g.categories.find((c) => c.id === 'product')?.id ?? g.categories[0]?.id;
  const topic = (g.topics ?? []).find((t) => t.id === 'safety')?.id;
  const q = Ts('Сделать проверкой?', 'Make it a check?');
  const title = Ts(`Проверка: ${kind}`, `Check: ${kind}`).slice(0, 60);
  g.bubbles.push({ id, title, summary: Ts(`Ошибка «${kind}» повторилась ${list.length} раза — сделать её проверкой, чтобы программа сама не пропускала`, `The mistake "${kind}" happened ${list.length} times — make it a check so the program blocks it itself`).slice(0, 300), category: cat, status: 'waiting', needs: q, weight: 1, ...(topic ? { topic } : {}), createdAt: at, updatedAt: at, history: [{ at, type: 'created', by: 'screen', note: Ts('повтор ошибки', 'a repeated mistake') }, { at, type: 'report', by: 'screen' }] });
  g.updatedAt = at;
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const day = (s) => new Date(s).toLocaleDateString(screenLang() === 'en' ? 'en-GB' : 'ru-RU', { day: 'numeric', month: 'short' });
  const rows = list.slice(-6).map((s) => `<div class="r"><span class="d">${esc(day(s.at))}</span><span>${esc(s.quote || s.note || s.bubble || '')}</span><span class="p">${esc(s.project ?? '')}</span></div>`).join('');
  const art = `<style>.sl{display:grid;gap:8px;color:var(--ink);font:13px/1.35 var(--font,system-ui)}.sl .k{display:flex;align-items:center;gap:10px}.sl .k b{font-size:15px}.sl .k i{font-style:normal;font-weight:700;color:#fff;background:var(--accent);border-radius:8px;padding:1px 8px}.sl .r{display:grid;grid-template-columns:64px 1fr auto;gap:10px;padding:7px 10px;border-radius:10px;background:var(--fill)}.sl .d,.sl .p{color:var(--ink-3);font-size:12px}</style><div class="sl"><div class="k"><b>${esc(kind)}</b><i>×${list.length}</i></div>${rows}</div>`;
  const blocks = [
    { type: 'art', html: art, caption: Ts('Когда это было и где', 'When and where it happened') },
    { type: 'text', md: Ts('Ты ругался на это не первый раз.\n«Железное правило» — Экран сам не пропустит такой текст.\n«Проверка в коде» — для того, что видно не по одному слову.\n«Не надо» — это дело вкуса, проверкой не станет.', 'You have complained about this before.\n"Iron rule" — Ekran will block such text itself.\n"Check in code" — for what is not visible from one word.\n"No need" — a matter of taste, it will not become a check.') },
    { type: 'text', role: 'more', title: Ts('Что сделает Claude', 'What Claude will do'), md: Ts(`Сделает проверку и отметит в журнале: \`screen slip fixed "${kind}" --rule <№>\` или \`--code "что проверяет"\`; «Не надо» — \`--skip "почему"\`. Из проекта проверку в коде делают в основном Экране.`, `Makes the check and marks it in the log: \`screen slip fixed "${kind}" --rule <#>\` or \`--code "what it checks"\`; "No need" — \`--skip "why"\`. From a project, a check in code is made in the main Ekran.`) },
    { type: 'needs', items: [{ id: 'q-slip-check', question: q, options: Ts(['Железное правило', 'Проверка в коде', 'Не надо'], ['Iron rule', 'Check in code', 'No need']) }] },
  ].map((b, i) => ({ id: `b${i + 1}`, ...b, addedAt: at, changedAt: at }));
  write(path.join(F.reports, `${id}.json`), { bubbleId: id, form: 'choice', tldr: Ts(`«${kind}» — уже ${list.length} раза. Сделать проверкой, чтобы программа не пропускала?`, `"${kind}" — ${list.length} times already. Make it a check so the program blocks it?`), updatedAt: at, blocks, lastId: blocks.length, log: [{ at, what: Ts('Экран завёл сам: ошибка повторилась', 'Ekran created this itself: the mistake repeated'), changed: blocks.map((b) => b.id) }] });
  const from = list.at(-1)?.bubble;
  if (from && from !== id && g.bubbles.some((b) => b.id === from)) g.links.push({ from: id, to: from, kind: 'continues' });
  write(F.graph, g);
  return id;
}
/* ───────────── «починено здесь» и «дошло до тебя» (пузырь honest-done, 19.12.2026) ───────────── */
// Разбор promises-audit: 32 раза Claude написал «починил», а потом сломалось снова. Чаще всего (12 раз) проверял
// не там, где жаловался человек: на копии данных или в этом проекте, а жалоба пришла из другого, куда починка
// ещё не дошла. Теперь пузырь из жалобы помнит, откуда она; «готово» у него значит «починено здесь», а «дошло
// до тебя» ставит только проверка в том проекте (screen reached) после выпуска.
const AGAIN_WORDS = /(?<![а-яёa-z])(опять|снова|всё равно|все равно|до сих пор|так и не|я же (?:просил|говорил)|сколько можно|который раз|again|still (?:broken|not)|keeps? (?:breaking|happening))(?![а-яёa-z])/i;
const fragBubble = (x) => x?.bubble ?? x?.bubbleId;
/** Сильные слова итога: их пишут, когда проверено там, где человек жалуется, — а не на копии (пузырь honest-done). */
const STRONG_CLAIM = /(?<![а-яёa-z])(точно|стабильно|больше не|никогда не|навсегда|теперь работает|всё работает|все работает|во всех проектах|у тебя работает|surely|definitely|stable|no longer|never again|now works|works everywhere|in all projects)(?![а-яёa-z])/i;
/** Почему сильное слово сейчас нельзя: в проверке есть невыполненный пункт или починка ещё не дошла до проекта жалобы. */
function strongClaimBlock(text, blocks, b) {
  const m = STRONG_CLAIM.exec(String(text ?? ''));
  if (!m) return null;
  // не любой невыполненный пункт, а «там не проверял»: не нажимал, не смотрел, не дошло до проектов, ждёт выпуска
  const NOT_THERE = /не (?:проверял|проверено|смотрел|нажимал|пробовал|видел|выпущ|дошл)|глазами|в (?:самом |самой )?(?:проект|панел)|со следующ\S* выпуск|с выпуск|до выпуска|в проекты|not (?:checked|tested|tried|released)|next release|in the projects?/i;
  const open = (blocks ?? []).filter((x) => x.type === 'checklist').flatMap((x) => x.items ?? []).find((i) => i && i.done === false && NOT_THERE.test(String(i.text ?? '')));
  if (open) return Ts(`«${m[1]}» — а в проверке не сделано: «${String(open.text).slice(0, 90)}»`, `"${m[1]}" — while the check has an undone item: "${String(open.text).slice(0, 90)}"`);
  if (b?.reach?.state === 'here') return Ts(`«${m[1]}» — а починка ещё не проверена в проекте жалобы (${reachLeft(b).join(', ')})`, `"${m[1]}" — while the fix is not checked yet in the complaint's project (${reachLeft(b).join(', ')})`);
  return null;
}
/** Откуда жалоба у пузыря: проекты (замечание из проекта или строка журнала) и было ли «опять» в его словах. */
function complaintOf(b) {
  const projects = new Set();
  let again = false;
  const look = (t) => {
    if (AGAIN_WORDS.test(String(t))) again = true;
  };
  for (const f of listFiles(F.messages)) {
    const m = read(f, null);
    const mine = (m?.fragments ?? []).filter((x) => fragBubble(x) === b.id);
    if (!mine.length || typeof m.text !== 'string') continue;
    const head = /^(?:Замечание о программе из проекта|A remark about the program from the project) «([^»]{1,80})»/.exec(m.text);
    if (head) projects.add(head[1]);
    // журнал разработчику: «• Проект, 10.12, 13:55: …» — проект той строки, где лежат слова этого пузыря
    const lines = m.text.split('\n').filter((l) => /^• [^,\n]{1,60}, /.test(l));
    for (const x of mine) {
      const q = String(x.quote ?? '').replace(/\s+/g, ' ').trim();
      const line = q ? lines.find((l) => l.replace(/\s+/g, ' ').includes(q.slice(0, 40))) : null;
      if (line) projects.add(/^• ([^,\n]{1,60}), /.exec(line)[1]);
      look(q || (head || lines.length ? '' : m.text));
    }
    if (head) look(m.text);
  }
  for (const c of loadComments()) if (c.bubbleId === b.id && c.author === 'user') look(c.text);
  if (b.quote) look(b.quote);
  const own = read(F.graph, null)?.project;
  projects.delete(typeof own === 'string' ? own : own?.title ?? own?.name ?? '');
  return { projects: [...projects], again };
}
/** Проект по названию из жалобы: запись в общем списке экранов (название или имя), без учёта регистра. */
const reachProject = (name) => {
  const k = String(name ?? '').trim().toLowerCase();
  return regLoad().find((x) => [x.title, x.name].some((v) => String(v ?? '').trim().toLowerCase() === k)) ?? null;
};
/** Какая версия стоит в проекте: закладка attached.pin.json; нет — null. */
const projectPin = (x) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(x.data, 'attached.pin.json'), 'utf8')).version ?? null;
  } catch {
    return null;
  }
};
/** Первый выпуск, сделанный после починки: с него починка есть у человека. */
const releaseAfter = (at) => listReleases().find((r) => Date.parse(r.at) >= Date.parse(at)) ?? null;
/** Строка о том, что починка ещё не у человека: проекты, где не проверено. */
const reachLeft = (b) => (b.reach?.projects ?? []).filter((p) => !(b.reach.seen ?? []).some((s) => s.project === p));
/** Неделя после починки жалобы из проекта (шаг 5 пузыря honest-done): держится ли. Смотрит замечания и журналы
 *  из проектов, пришедшие сюда после починки: та же жалоба снова — красный пузырь здесь, Claude, а не человеку. */
const HELD_DAYS = Number(process.env.SCREEN_HELD_DAYS) || 7;
function reachHeld() {
  const g = loadGraph();
  const t = Date.now();
  const due = g.bubbles.filter((b) => !b.archived && b.reach && !b.reach.held && t - Date.parse(b.reach.at) >= HELD_DAYS * 864e5);
  if (!due.length) return [];
  const msgs = listFiles(F.messages).map((f) => read(f, null)).filter((m) => typeof m?.text === 'string');
  const out = [];
  for (const b of due) {
    const mine = slipStems(`${b.title} ${b.summary ?? ''}`);
    const kids = new Set(g.links.filter((l) => l.to === b.id && l.kind === 'continues').map((l) => l.from));
    const back = msgs.find((m) => {
      if (Date.parse(m.at) <= Date.parse(b.reach.at)) return false;
      if ((m.fragments ?? []).some((x) => kids.has(fragBubble(x)))) return true;
      if (!b.reach.projects.some((p) => m.text.includes(p))) return false;
      const theirs = slipStems(m.text);
      return [...mine].filter((w) => theirs.has(w)).length >= 3;
    });
    const at = now();
    if (!back) {
      b.reach.held = { at, ok: true };
      b.history.push({ at, type: 'note', by: 'screen', note: Ts(`держится ${HELD_DAYS} дней: жалоба из проектов не повторилась`, `held for ${HELD_DAYS} days: the complaint did not come back`) });
      out.push({ id: b.id, ok: true });
      continue;
    }
    const id = `held-${b.id}`.slice(0, 40);
    b.reach.held = { at, ok: false, msg: back.id, bubble: id };
    if (!g.bubbles.some((x) => x.id === id))
      g.bubbles.push({ id, title: Ts(`Не удержалось: ${b.title}`, `Did not hold: ${b.title}`).slice(0, 60), summary: Ts(`Через ${HELD_DAYS} дней после починки из проекта снова пришло то же (${back.id}). Найти, почему прошлая починка не удержала`, `${HELD_DAYS} days after the fix, the same came back from a project (${back.id}). Find why the previous fix did not hold`), category: g.categories.find((c) => c.id === 'build')?.id ?? g.categories[0]?.id, ...((g.topics ?? []).some((x) => x.id === 'safety') ? { topic: 'safety' } : {}), status: 'new', weight: 2, alarm: true, createdAt: at, updatedAt: at, quote: back.text.replace(/\s+/g, ' ').slice(0, 200), history: [{ at, type: 'created', by: 'screen' }] });
    g.links.push({ from: id, to: b.id, kind: 'continues' });
    b.history.push({ at, type: 'note', by: 'screen', note: Ts(`не удержалось: снова пришло ${back.id} — пузырь ${id}`, `did not hold: ${back.id} came back — bubble ${id}`) });
    out.push({ id: b.id, ok: false, held: id });
  }
  g.updatedAt = now();
  write(F.graph, g);
  return out;
}

/** Положить во «Входящие» запись, которую сказали не в этом чате: замечание из другого проекта, сводку журналов. Дальше её ведёт обычный порядок — пузырь и привязка. */
function inboxNote(text, extra = {}) {
  fs.mkdirSync(F.messages, { recursive: true });
  const n = nextMessageNumber(DATA);
  const id = `m-${String(n).padStart(3, '0')}`;
  // foreign: это не слова пользователя, а запись из другого места (проект, файл друга, журнал). Раньше такие записи показывались
  // Claude как «новая просьба, сказанная прямо на экране» — чужой текст получал вес слов владельца (обзор 30.11).
  write(path.join(F.messages, `${id}.json`), { id, at: now(), source: 'text', via: 'screen', foreign: true, text, auto: true, fragments: [], ...extra });
  return id;
}

/**
 * Обратный путь: замечания о программе, записанные в любом проекте (screen feedback), попадают во «Входящие» там, где программу делают.
 * Общий файл только дополняется; что уже забрано, помнит сам экран — так два проекта не затрут записи друг друга.
 */
function pullFeedback() {
  try {
    if (process.env.SCREEN_FEEDBACK === '0' || !fs.existsSync(FEEDBACK) || !fs.existsSync(F.graph) || fs.existsSync(path.join(DATA, 'attached.json'))) return 0;
    // ящик забирает одна папка данных: записанная хозяйкой, пока она жива; нет хозяйки — ею становится эта
    const me = fs.realpathSync(DATA);
    let home = '';
    try {
      home = fs.readFileSync(FEEDBACK_HOME, 'utf8').trim();
    } catch {
      /* хозяйки ещё нет */
    }
    if (home && home !== me && fs.existsSync(path.join(home, 'graph.json'))) return 0;
    if (home !== me) fs.writeFileSync(FEEDBACK_HOME, me + '\n');
    const seenFile = path.join(DATA, 'feedback.seen.json');
    const seen = new Set(read(seenFile, []));
    const fresh = fs
      .readFileSync(FEEDBACK, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        try {
          return JSON.parse(l);
        } catch {
          return null;
        }
      })
      .filter((e) => e?.id && e.text && !seen.has(e.id));
    if (!fresh.length) return 0;
    for (const e of fresh) {
      // поля приходят из общего файла, куда пишет чат любого проекта: переносы строк убираем (ими подделывали продолжение), длину режем
      const one = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
      inboxNote(`Замечание о программе из проекта «${one(e.from, 80) || '—'}»${e.version ? ` (${one(e.version, 24)})` : ''}: ${String(e.text).slice(0, 4000)}${e.quote ? `\nСлова, записанные там как слова пользователя: «${one(e.quote, 600)}»` : ''}`, { from: e.from, feedback: e.id });
      seen.add(e.id);
    }
    write(seenFile, [...seen]);
    return fresh.length;
  } catch {
    return 0;
  }
}

/* ───────────── пожелания разработчику ─────────────
   Кнопка в верхней панели экрана. Где программу делают (рабочая папка Экрана) — сам экран кладёт пожелание во «Входящие».
   В подключённом проекте и в копии из архива пожелания копятся рядом с данными (wishes.jsonl) и уходят разработчику
   одной записью при обновлении (update --all): у разработчика — во «Входящие», у человека с архивом — файлом на рабочий стол. */
/** Это рабочая папка, где программу делают? Признак — список исключений для архива: в архив для другого человека он не идёт. SCREEN_ARCHIVE=1 — вести себя как копия. */
const DEV_HOME = process.env.SCREEN_ARCHIVE !== '1' && fs.existsSync(path.join(HERE?.from ?? ROOT, 'screen', 'tools', 'export.json'));
const WISH_TITLE = 'Пожелания разработчику — оставлены кнопкой на экране, не в чате:';
const wishName = (dir) => {
  try {
    return String(JSON.parse(fs.readFileSync(path.join(dir, 'graph.json'), 'utf8')).project?.name ?? '—');
  } catch {
    return '—';
  }
};
/* Журнал разработчику — в том же файле, что пожелания кнопкой (wishes.jsonl), с видом записи (kind):
   question — вопрос о программе (что было непонятно), error — найденное расхождение справки или правил с программой,
   tune — что человек настроил под себя, note — замечание из копии из архива. Без kind — пожелание кнопкой.
   Только о самой программе: текст задач человека сюда не пишется. Выключено «Помогать разработчику» — ничего не копится и не уходит. */
const JOURNAL = {
  error: { many: 'найденных ошибок', title: 'Найденные ошибки — справка или правила не сходятся с программой' },
  question: { many: 'вопросов о программе', title: 'Вопросы о программе — что было непонятно' },
  tune: { many: 'настроек под себя', title: 'Настройки под себя — что человек подстроил' },
  wish: { many: 'пожеланий кнопкой', title: 'Пожелания — оставлены кнопкой на экране, не в чате' },
  note: { many: 'замечаний', title: 'Замечания о программе' },
};
const kindOf = (e) => (JOURNAL[e?.kind] ? e.kind : 'wish');
/** Включено ли «Помогать разработчику» у экрана с этой папкой данных (по умолчанию — да). */
const helpDevOn = (dir = DATA) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'))?.helpDev !== false;
  } catch {
    return true;
  }
};
/** «пожеланий кнопкой 2, вопросов о программе 1» — сколько записей каждого вида. */
const journalCount = (items) =>
  Object.keys(JOURNAL)
    .map((k) => [k, items.filter((i) => kindOf(i) === k).length])
    .filter(([, n]) => n)
    .map(([k, n]) => `${JOURNAL[k].many} ${n}`)
    .join('; ');
/** Как человек настроил экран: только то, что отличается от обычного. Пустая строка — всё как было. */
const TUNE_NAMES = {
  theme: ['тема', { light: 'светлая', dark: 'тёмная' }],
  lang: ['язык', { en: 'English' }],
  motion: ['анимации', { full: 'все', reduced: 'спокойно' }],
  bubbleSize: ['размер пузырей', { links: 'по связям' }],
  bubbleColor: ['цвет пузырей', { group: 'по группам' }],
  wheel: ['мышь или трекпад', { mouse: 'мышь', pad: 'трекпад' }],
  density: ['расстояние между пузырями', { airy: 'просторно', dense: 'плотно' }],
  detail: ['подробность', { brief: 'кратко', full: 'подробно' }],
  voice: ['микрофон', { dictation: 'диктовка Mac', whisper: 'Whisper', browser: 'браузер' }],
  voiceLang: ['язык речи', { ru: 'русский', en: 'английский' }],
};
const tuneSnapshot = (dir) => {
  let st = {};
  try {
    st = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8')) ?? {};
  } catch {
    /* настроек нет — всё обычное */
  }
  return Object.entries(TUNE_NAMES)
    .filter(([k, [, vals]]) => vals[st[k]])
    .map(([k, [name, vals]]) => `${name} — ${vals[st[k]]}`)
    .join(', ');
};
/** Последний отправленный снимок настроек этой папки (его кладёт takeWishes в wishes.sent.jsonl). */
const lastTune = (dir) => {
  let last = null;
  try {
    for (const l of fs.readFileSync(path.join(dir, 'wishes.sent.jsonl'), 'utf8').split('\n')) {
      if (!l.includes('"via":"settings"')) continue;
      try {
        last = JSON.parse(l).snap ?? last;
      } catch {
        /* испорченная строка */
      }
    }
  } catch {
    /* ещё ничего не уходило */
  }
  return last;
};

/**
 * Забрать накопленные пожелания и записи журнала. Файл сразу переименовывается: запись, пришедшая в эту секунду, ляжет уже в новый.
 * Экраны с выключенным «Помогать разработчику» пропускаются: их записи не уходят.
 * Заодно — снимок настроек экрана проекта, если он изменился с прошлой отправки (вид tune).
 * done() — отправлено: записи переезжают в wishes.sent.jsonl; back() — не вышло: возвращаются на место.
 */
function takeWishes(places) {
  const got = [];
  for (const { dir, from } of places) {
    if (!helpDevOn(dir)) continue;
    const g = { dir, tmp: null, rows: [], extra: [] };
    const f = path.join(dir, 'wishes.jsonl');
    const tmp = path.join(dir, `wishes.sending-${process.pid}.jsonl`);
    try {
      fs.renameSync(f, tmp);
      g.tmp = tmp;
    } catch {
      /* копить было нечего */
    }
    if (g.tmp) {
      const rows = fs
        .readFileSync(tmp, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => {
          try {
            return JSON.parse(l);
          } catch {
            return null;
          }
        })
        .filter((e) => e && typeof e.text === 'string' && e.text.trim());
      g.rows = rows.map((r) => ({ id: r.id, at: r.at, via: r.via ?? 'button', kind: kindOf(r), from, text: hideSecrets(r.text.trim()), ...(typeof r.quote === 'string' && r.quote.trim() ? { quote: hideSecrets(r.quote.trim()) } : {}) }));
    }
    // настройки рабочей папки разработчику не нужны: это он сам
    if (!(DEV_HOME && dir === DATA && !fs.existsSync(path.join(dir, 'attached.json')))) {
      const snap = tuneSnapshot(dir);
      const was = lastTune(dir);
      if (snap !== (was ?? '')) {
        const e = { id: uid('t'), at: now(), via: 'settings', kind: 'tune', text: snap ? `настройки экрана: ${snap}` : 'настройки экрана вернул как были', snap };
        g.extra.push(e);
        g.rows.push({ ...e, from });
      }
    }
    if (g.tmp || g.extra.length) got.push(g);
  }
  const move = (to, withExtra) => {
    for (const g of got) {
      const add = (g.tmp ? fs.readFileSync(g.tmp, 'utf8') : '') + (withExtra ? g.extra.map((e) => JSON.stringify(e) + '\n').join('') : '');
      if (add) fs.appendFileSync(path.join(g.dir, to), add);
      if (g.tmp) fs.rmSync(g.tmp, { force: true });
    }
  };
  return { items: got.flatMap((g) => g.rows), done: () => move('wishes.sent.jsonl', true), back: () => move('wishes.jsonl', false) };
}
/** Сколько пожеланий кнопкой ждёт обновления здесь и в подключённых проектах (только счёт, ничего не трогает). */
const takeWishesCount = () =>
  wishPlaces().reduce((n, p) => {
    try {
      return n + fs.readFileSync(path.join(p.dir, 'wishes.jsonl'), 'utf8').split('\n').filter(Boolean).length;
    } catch {
      return n;
    }
  }, 0);
const wishLines = (items) => items.map((w) => `• ${w.from}, ${when(w.at)}: ${w.text}${w.quote ? ` (слова человека: «${w.quote}»)` : ''}`).join('\n');
/** Текст одной записи во «Входящие»: только пожелания — как раньше; есть журнал — числа по видам и разделы. */
function journalText(items, head = WISH_TITLE) {
  const kinds = Object.keys(JOURNAL).filter((k) => items.some((i) => kindOf(i) === k));
  if (kinds.length === 1 && kinds[0] === 'wish') return `${head}\n${wishLines(items)}`;
  return [`Журнал разработчику (${journalCount(items)}). Записан тихо, только о самой программе — без текста задач:`, ...kinds.map((k) => `${JOURNAL[k].title}:\n${wishLines(items.filter((i) => kindOf(i) === k))}`)].join('\n\n');
}
/** Пометки записи во «Входящих»: сколько пожеланий кнопкой и сколько записей журнала каждого вида. */
const journalMeta = (items) => {
  const j = {};
  for (const i of items) if (kindOf(i) !== 'wish') j[kindOf(i)] = (j[kindOf(i)] ?? 0) + 1;
  const w = items.filter((i) => kindOf(i) === 'wish').length;
  return { ...(w ? { wishes: w } : {}), ...(Object.keys(j).length ? { journal: j } : {}) };
};
/** Сколько записей каждого вида в журнале этой папки за последние дни (ждут отправки и ушли). */
function journalRecent(dir, from = 0) {
  const rows = [];
  for (const f of ['wishes.jsonl', 'wishes.sent.jsonl']) {
    try {
      for (const l of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) {
        if (!l) continue;
        try {
          const e = JSON.parse(l);
          if (e && +new Date(e.at) >= from) rows.push(e);
        } catch {
          /* оборванная строка */
        }
      }
    } catch {
      /* файла нет */
    }
  }
  return rows;
}
/** Копия из архива: пожелания — одним файлом на рабочий стол, человек перешлёт его тому, кто дал программу. */
function packWishes(items, out) {
  let file = path.resolve(typeof out === 'string' ? out.replace(/^~(?=\/)/, os.homedir()) : path.join(os.homedir(), 'Desktop', `Ekran-пожелания-${now().slice(0, 10)}.json`));
  for (let k = 2; typeof out !== 'string' && fs.existsSync(file); k++) file = file.replace(/(-\d+)?\.json$/, `-${k}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ kind: 'ekran-wishes', id: uid('wp'), at: now(), version: pinOf()?.version ?? HERE?.version ?? 'архив', items }, null, 2) + '\n');
  return file;
}
/** Где искать пожелания: эта папка данных и все подключённые проекты. */
const wishPlaces = (list = regLoad().filter((x) => fs.existsSync(path.join(x.data, 'attached.json')))) => [{ dir: DATA, from: wishName(DATA) }, ...list.map((x) => ({ dir: x.data, from: x.title || x.name || wishName(x.data) }))];

/* ───────────── команды ───────────── */

/**
 * Сама перепроверка. Время шага считается, только пока компьютер не спит:
 * уснул посреди проверки — это не поломка, после пробуждения она идёт дальше.
 */
/* ───────────── слушаются ли проекты ─────────────
   Каждое замечание пользователя, которое можно проверить по файлам, — здесь проверкой. Обход смотрит отчёты всех проектов
   (подключённых и этого), находит нарушения после того, как правило появилось, и кладёт замечание в Экран того проекта:
   его Claude увидит его в начале разговора. Здесь — запись во «Входящие» о новых нарушениях: их чинит программа. */
const OBEY_FILE = 'obey.json';
const OBEY_NOTES = 'obey.notes.json';
const OBEY_DAYS = 14;
const safeJson = (file, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
};
/** Все строки отчёта одним списком: текст, подписи, вопросы, ячейки. */
const reportStrings = (r) => {
  const out = [];
  const walk = (v, key) => {
    if (typeof v === 'string') {
      if (!['src', 'poster', 'html', 'id', 'type', 'role', 'at', 'path', 'url', 'layout', 'part', 'file'].includes(key)) out.push(v);
    } else if (Array.isArray(v)) v.forEach((x) => walk(x, key));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, k);
  };
  walk({ tldr: r.tldr, blocks: r.blocks }, '');
  return out;
};
const PICTURE = new Set(['art', 'play', 'piece', 'live', 'projects', 'gallery', 'video', 'compare', 'pano', 'tune', 'image', 'chart', 'stats', 'diagram', 'table', 'persona', 'audio']);
/** Проверки: номер правила (или своё имя), с какого дня действует, как найти нарушение в отчёте пузыря. */
/** Когда появилась часть отчёта: последняя правка, где она названа, иначе — первая запись отчёта. */
const blockAt = (r, id) => {
  const log = r.log ?? [];
  const hit = log.filter((l) => (l.changed ?? []).includes(id) || (l.added ?? []).includes(id)).map((l) => +new Date(l.at) || 0);
  return hit.length ? Math.max(...hit) : +new Date(log[0]?.at ?? r.updatedAt ?? 0) || 0;
};
const bornAt = (r) => +new Date(r.log?.[0]?.at ?? r.updatedAt ?? 0) || 0;
/** Проверки: номер правила (или своё имя), с какого времени ловим (правило или его починка в программе), как найти нарушение.
    test(r, b, since) — только части, появившиеся после since: старое, написанное до правила, не считается. */
// таблица самого обхода называет нарушения словами — её не проверяем
/** Строки текста без блоков кода: промпт в ``` — одна длинная строка по делу, её не режут (пузырь rules-clash: 9 промптов в одном проекте считались «сплошняком»). */
const proseLines = (md) => String(md ?? '').replace(/```[\s\S]*?(?:```|$)/g, '').split('\n');
const isWall = (md) => proseLines(md).some((l) => l.length > 600);
const fresh = (r, since, type) => (r.blocks ?? []).filter((x) => !x.obey && (!type || x.type === type) && blockAt(r, x.id) >= since);
const OBEY_CHECKS = [
  { id: 'dot', rule: 36, match: 'точку посреди строки', since: '2026-12-02T11:20:32+02:00', gate: '2026-12-02T12:43:00+02:00', test: (r, b, since) => (fresh(r, since).some((x) => reportStrings({ blocks: [x] }).some((s) => /\S[ \t]*·[ \t]*\S/.test(s))) || (+new Date(r.updatedAt) >= since && /\S[ \t]*·[ \t]*\S/.test(String(r.tldr ?? ''))) ? T('точка-разделитель посреди строки', 'a dot separator mid-line') : null) },
  { id: 'picture', rule: 4, match: 'Объяснять рисунком', since: '2026-12-01', gate: '2026-12-07T13:35:00+02:00', test: (r, b, since) => (b.status === 'done' && !b.noPicture && (b.weight ?? 1) >= 2 && r.form !== 'answer' && bornAt(r) >= since && (r.blocks ?? []).length >= 2 && !(r.blocks ?? []).some((x) => PICTURE.has(x.type)) ? T('готовый отчёт без рисунка', 'a finished report without a picture') : null) },
  { id: 'muted', rule: 14, match: 'без звука', since: '2026-11-20', test: (r, b, since) => (fresh(r, since, 'video').some((x) => x.autoplay || x.muted === false) ? T('видео со звуком или само играет', 'a video with sound or autoplay') : null) },
  { id: 'title', rule: 16, match: 'Название пузыря', since: '2026-11-21', test: (r, b, since) => {
      const t = String(b.title ?? '').trim().toLowerCase();
      return +new Date(r.updatedAt) >= since && t.split(/\s+/).length >= 2 && String(r.tldr ?? '').trim().toLowerCase().startsWith(t) ? T('главная фраза повторяет название', 'the main sentence repeats the title') : null;
    } },
  { id: 'wall', rule: 40, match: 'Текст в отчёте — по строкам', since: '2026-12-01', gate: '2026-12-07T13:35:00+02:00', test: (r, b, since) => (fresh(r, since, 'text').some((x) => isWall(x.md)) ? T('текст сплошняком (строка длиннее 600 знаков)', 'a wall of text (a line longer than 600 characters)') : null) },
  { id: 'plan-scene', rule: 32, match: 'Одобрить план', since: '2026-11-26', test: (r, b, since) => (fresh(r, since, 'needs').some((x) => (x.items ?? []).some((q) => /^(одобрить план|approve the plan)/i.test(String(q.question ?? '')))) && !(r.blocks ?? []).some((x) => ['art', 'play', 'piece', 'live', 'tune'].includes(x.type)) ? T('план без сценки, как это будет выглядеть', 'a plan without a scene of how it will look') : null) },
  { id: 'markup', rule: 41, match: 'сырой разметки', since: '2026-12-04', test: (r, b, since) => (fresh(r, since, 'text').some((x) => /(^|\n)\s*\|[^\n]*\|\s*\n\s*\|\s*:?-{3,}|(^|\n)#{1,4} /.test(String(x.md ?? ''))) ? T('сырая разметка в тексте (таблица или заголовок знаками)', 'raw markup in text (a table or heading in symbols)') : null) },
  { id: 'stale', name: () => T('В работе — значит делаю сейчас', 'In progress means doing it now'), since: '2026-11-19', test: (r, b) => {
      if (b.status !== 'working') return null;
      const last = Math.max(+new Date(b.updatedAt ?? 0) || 0, +new Date(r.updatedAt ?? 0) || 0);
      return last && Date.now() - last > 2 * 86400e3 ? T('висит «в работе» больше двух суток', 'stuck "in progress" for over two days') : null;
    } },
];
/* ───────────── кандидаты в скиллы (пузырь skill-mining, 07.12.2026) ─────────────
   Дело, которое повторилось три раза и больше в этом экране и подключённых проектах, — кандидат в свой скилл Claude.
   Программа находит и рисует, Claude смотрит каждого: одно ли это дело, пишет черновик; пользователь решает кнопками. */
const SKILLS_FILE = () => path.join(DATA, 'skills.json');
/** Учёт пользования скиллами — один на все проекты, рядом с полкой версий (его пишет хук now --hook). */
const SKILLS_USED = () => path.join(path.dirname(RELEASES), 'skills-used.json');
const SKILLS_DIR = () => path.join(process.env.HOME || os.homedir(), '.claude', 'skills');
const skillPlaces = () => [{ name: 'here', title: T('Этот Экран', 'This Ekran'), data: DATA }, ...moveTargets()];
const skillState = () => {
  const v = safeJson(SKILLS_FILE(), null);
  return { cands: Array.isArray(v?.cands) ? v.cands : [], offered: v?.offered && typeof v.offered === 'object' ? v.offered : {} };
};
/** Запись о кандидате, если он уже встречался: те же задачи хотя бы наполовину. */
const knownSkill = (st, c) => st.cands.find((r) => shareOf(r.members ?? [], c.members.map(memberKey)) >= 0.5) ?? null;
const TRANSLIT = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' };
const skillSlug = (s) =>
  String(s)
    .toLowerCase()
    .replace(/[а-яё]/g, (c) => TRANSLIT[c] ?? '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .split('-')
    .slice(0, 4)
    .join('-') || 'skill';
/** Строка кандидата для списка и для «Входящих». */
const skillLine = (c, i, mark = '') => {
  const by = new Map();
  for (const x of c.members) by.set(x.placeTitle, (by.get(x.placeTitle) ?? 0) + 1);
  return Ts(
    `  ${i + 1}. «${c.label}» — ${timesRu(c.members.length)} (${[...by].map(([p, n]) => `${p} ${n}`).join(', ')})${c.mistakes.length ? `, ошибок без скилла: ${c.mistakes.length}` : ''}${mark}\n     ключ: ${c.key}; задачи: ${c.members.slice(-4).map((x) => x.title).join(' / ')}`,
    `  ${i + 1}. "${c.label}" — ${c.members.length} times (${[...by].map(([p, n]) => `${p} ${n}`).join(', ')})${c.mistakes.length ? `, mistakes without a skill: ${c.mistakes.length}` : ''}${mark}\n     key: ${c.key}; tasks: ${c.members.slice(-4).map((x) => x.title).join(' / ')}`,
  );
};
/** Свой скилл, которым месяц не пользовались и о котором ещё не спрашивали в этот месяц. */
const idleSkills = (st = skillState()) => {
  const t = Date.now();
  return mySkills(SKILLS_DIR(), skillsUsed(SKILLS_USED()), t).filter((s) => s.idle && !(st.offered[s.name] && t - +new Date(st.offered[s.name]) < SKILL_IDLE_DAYS * 864e5));
};
/**
 * Раздел для «Входящих» при update --all: новые кандидаты (не больше пяти) и скиллы без дела месяц.
 * Названные запоминаются: в следующий раз их не повторяем. Пусто — null.
 */
function skillsAutoText() {
  const st = skillState();
  const fresh = mineSkills(skillPlaces()).filter((c) => !knownSkill(st, c)).slice(0, 5);
  const idle = idleSkills(st);
  if (!fresh.length && !idle.length) return null;
  const at = now();
  write(SKILLS_FILE(), { cands: [...st.cands, ...fresh.map((c) => ({ key: c.key, label: c.label, members: c.members.map(memberKey), at, state: 'listed' }))], offered: { ...st.offered, ...Object.fromEntries(idle.map((s) => [s.name, at])) } });
  const out = [];
  if (fresh.length)
    out.push(
      T(
        `Кандидаты в скиллы — дела, которые повторились ${SKILL_MIN} раза и больше. Посмотри задачи каждого: одно ли это дело. Одно — сначала screen skills add <ключ> --web "2-3 английских слова": Экран сам ищет готовое (GitHub, маркетплейсы плагинов) и кладёт в пузырь; готовое лучше — пузырь спросит «Ставим готовое / Делаем своё / В идеи», черновик не пиши. Готового нет — screen skills draft <пузырь> <SKILL.md> (вопрос «Берём / В идеи / Убрать»). Не одно — screen skills skip <ключ> --why "…".\n`,
        `Skill candidates — jobs repeated ${SKILL_MIN} times or more. Look at each one's tasks: is it really one job? Yes — first screen skills add <key> --web "2-3 English words": Ekran itself searches for a ready one (GitHub, plugin marketplaces) and puts it in the bubble; a better ready one — the bubble asks "Install it / Make our own / To ideas", write no draft. None — screen skills draft <bubble> <SKILL.md> (asks "Take it / To ideas / Drop"); no — screen skills skip <key> --why "…".\n`,
      ) + fresh.map((c, i) => skillLine(c, i)).join('\n'),
    );
  if (idle.length) out.push(T(`Свои скиллы, которыми месяц не пользовались: ${idle.map((s) => s.name).join(', ')}. Предложи убрать — пузырь с вопросом «Убрать / Оставить»; «Убрать» — переложи папку скилла в ~/.claude/skills-off/, не удаляй.`, `Own skills unused for a month: ${idle.map((s) => s.name).join(', ')}. Offer to remove them — a bubble asking "Remove / Keep"; on "Remove" move the skill folder to ~/.claude/skills-off/, do not delete it.`));
  return out.join('\n\n');
}

/** Обход сам идёт только у основного Экрана (того, что забирает замечания проектов), не в копии и не в пробной папке. */
const obeyHome = () => {
  try {
    return fs.realpathSync(fs.readFileSync(FEEDBACK_HOME, 'utf8').trim()) === fs.realpathSync(DATA);
  } catch {
    return false;
  }
};
/** Обойти проекты: где, какой пузырь, какое правило нарушено. */
function obeyScan({ days = OBEY_DAYS } = {}) {
  const rules = loadRules();
  const places = [{ name: 'here', title: T('Этот Экран', 'This Ekran'), data: DATA }, ...moveTargets()];
  const from = Date.now() - days * 86400e3;
  const found = [];
  for (const p of places) {
    const g = safeJson(path.join(p.data, 'graph.json'), null);
    if (!g) continue;
    const byId = new Map((g.bubbles ?? []).map((b) => [b.id, b]));
    const dir = path.join(p.data, 'reports');
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json'))) {
      const r = safeJson(path.join(dir, f), null);
      const b = r && byId.get(r.bubbleId ?? f.replace(/\.json$/, ''));
      // идеи, отменённое (на Изнанке с причиной), учебные примеры и пузыри, заведённые самой программой (тревога перепроверки), — не работа Claude
      // принятое пользователем (на Изнанке) не трогаем: он его прочитал и закрыл, дописывать — тратить лимиты (пузырь patch-hunt)
      if (!b || b.status === 'idea' || b.archived || b.demo || b.history?.[0]?.by === 'screen') continue;
      const at = +new Date(r.updatedAt ?? 0) || 0;
      for (const c of OBEY_CHECKS) {
        // gate — когда выпуск программы начал сам не пропускать это нарушение: в подключённых проектах (у них есть attached.json) раньше этого не считаем —
        // там Claude работал на старой версии, и дописывать старые отчёты задним числом — тратить лимиты (пузырь rules-clash)
        const since = Math.max(from, +new Date(c.since) || 0, c.gate && fs.existsSync(path.join(p.data, 'attached.json')) ? +new Date(c.gate) || 0 : 0);
        if (c.id !== 'stale' && at < since) continue;
        // правило ищется по словам, а не по номеру: номера сдвигаются, когда правило убирают
        const no = c.match ? rules.findIndex((x) => String(x.text ?? '').includes(c.match)) + 1 : 0;
        const rule = no ? rules[no - 1] : null;
        if (c.match && (!rule || rule.pending)) continue;
        let what = null;
        try {
          what = c.test(r, b, since);
        } catch {
          what = null;
        }
        if (what) found.push({ key: `${p.name}:${b.id}:${c.id}`, place: p.name, project: p.title, data: p.data, bubble: b.id, title: b.title, check: c.id, rule: no || null, said: rule ? rule.text : c.name?.(), quote: rule ? rule.quote ?? '' : '', what, at: r.updatedAt ?? null });
      }
    }
  }
  return { places, found };
}
/** Замечания этому проекту, найденные обходом: их печатает сводка в начале разговора. */
function obeyText() {
  const notes0 = safeJson(path.join(DATA, OBEY_NOTES), null);
  // замечание, записанное до того, как пузырь приняли, — уже не дело: принятое не напоминаем
  let gone = new Set();
  try {
    gone = new Set((read(F.graph, null)?.bubbles ?? []).filter((b) => b.archived).map((b) => b.id));
  } catch {
    gone = new Set();
  }
  const notes = notes0 ? { ...notes0, items: (notes0.items ?? []).filter((x) => !gone.has(x.bubble)) } : null;
  if (!notes?.items?.length) return '';
  return [
    Ts(`ЗАМЕЧАНИЯ ЭКРАНА (${notes.items.length}): обход нашёл, где ты нарушил правила пользователя. Почини эти отчёты дописью (screen report <id> … --what) и больше так не делай:`, `EKRAN'S REMARKS (${notes.items.length}): the check found where you broke the user's rules. Fix these reports with an addition (screen report <id> … --what) and don't do it again:`),
    // одинаковое замечание — одной строкой со списком пузырей: правило больше не повторяется восемь раз подряд (ek-budget, 12.12.2026)
    ...[...notes.items.reduce((m, x) => m.set(`${x.what}\n${x.rule ?? ''}\n${x.said ?? ''}`, [...(m.get(`${x.what}\n${x.rule ?? ''}\n${x.said ?? ''}`) ?? []), x]), new Map()).values()].slice(0, 8).map((xs) => {
      const x = xs[0];
      const ids = xs.slice(0, 10).map((y) => y.bubble).join(', ') + (xs.length > 10 ? Ts(` и ещё ${xs.length - 10}`, ` and ${xs.length - 10} more`) : '');
      return `  ${ids}: ${x.what}${x.rule ? Ts(` (правило ${x.rule}: ${x.said})`, ` (rule ${x.rule}: ${x.said})`) : ` (${x.said})`}`;
    }),
  ].join('\n');
}

/* ───────────── счёт послушности (пузырь obey-score, 19.12.2026) ─────────────
   Обход выше ловит только то, что видно по файлам отчётов: он неделями писал «нарушений нет», пока пользователь ругался.
   Счёт берёт живые знаки: его слова о повторе («опять», «я же просил») в чате и в комментариях на экране; готовое, которое
   вернулось в работу; записи журнала ошибок без таких слов; концы хода, пройденные со второй попытки.
   Три знака на сотню его сообщений снимают балл. Каждый проект считает себя сам и кладёт числа в общую папку рядом
   с журналом ошибок: основной Экран читает только числа, чужих сообщений не открывает. */
const SCORE_DIR = path.join(path.dirname(RELEASES), 'obey');
const SCORE_MIN = 20; // меньше его сообщений — оценки нет: один «опять» из пяти не приговор
const SCORE_GOAL = 9;
const SCORE_PER = 3; // столько знаков на сотню сообщений снимают один балл
/** Отметка в журнале действий от самой программы (без текста, как и остальные строки журнала). */
const usageNote = (e) => {
  try {
    fs.appendFileSync(path.join(DATA, 'usage.jsonl'), JSON.stringify({ at: new Date().toISOString(), e }) + '\n');
  } catch {
    /* журнал не должен мешать работе */
  }
};
/*
 * Возврат готового — знак непослушания не всегда (пузырь journal-v67). В проекте с роликами 50 из 55 возвратов сделал сам чат:
 * пользователь писал в готовый пузырь «давай ещё 4 варианта» или «запускай», и чат честно снимал «готово». Это продолжение,
 * а не «плохо, переделай». Знак — когда перед возвратом его слова про этот пузырь со словами повтора («опять»), просьбой
 * переделать или недовольством («нет,», «ошибка», «не то», «криво», «где мои…»); когда он сам вернул («Доделать», перенос);
 * и когда возврат случился сразу после его «Принять». Словарь проверен на данных пяти проектов: ругань-междометие
 * (ругательства-междометия) и слова сюжета не в счёт — у него это не недовольство, а манера речи. Грубые слова записаны
 * с буквой в скобках: в архив для друзей программа их не пропускает.
 */
const REDO_RE = /(?<![а-яёa-z])(передела\S*|переделы\S*|перегон\S*|redo|send\s+back)(?![а-яёa-z])/i;
const DISSENT_RE =
  /(?:^|[.!?…]\s*)(?:ну\s+)?(?:нет|неа|no)(?![а-яёa-z])|(?<![а-яёa-z])(ошиб\S*|крив\S*|галл?юц\S*|не\s+(?:то|так|те|тот|такой|такая|такое|туда|очень|работает|работают|получа\S*|получил\S*|понимаю|понял)(?![а-яёa-z])|как\s+так|надо\s+было|я\s+(?:же\s+)?имел\s+в\s+виду|где\s+(?:мои|мой|моя|моё|мое|ассет\S*|результат\S*)|слишком|странн\S*|подозрительн\S*|плохо|хуже|ужасн\S*|отстой\S*|лени\S*|ленишь\S*|пи[з]дец\S*|на[х]уя|нахер|за[е]б\S*|[её]бан\S*|[е]буч\S*|тварь|пи[д]ор\S*|херн\S*|х[у]йн\S*|говн\S*|д[е]рьм\S*|wrong|broken|not\s+what)(?![а-яёa-z])/i;
/** Грубая похвала («за…ись») — не недовольство, хотя корень тот же (красный пузырь счёта одного проекта, 23.12.2026). */
const PRAISE_RE = /(?<![а-яёa-z])за[е]бись(?![а-яёa-z])/gi;
/** Его слова недовольны: повтор, «переделай» или недовольство. */
const displeased = (text) => {
  const s = String(text ?? '');
  return upsetWords(s).length > 0 || REDO_RE.test(s) || DISSENT_RE.test(s.replace(PRAISE_RE, ' '));
};
/** Сразу после «Принять» — столько минут. */
const ACCEPT_BACK_MIN = 30;
/** Возврат готового (h[i]) — знак непослушания или продолжение? words — его слова про этот пузырь: [{ at (мс), text }]. */
function returnIsSign(h, i, words) {
  const e = h[i];
  if (e.by === 'user') return true;
  const t = +new Date(e.at) || 0;
  const acc = h.slice(0, i).findLast((x) => x.type === 'archived' && x.by === 'user');
  const doneAt = +new Date(h.slice(0, i).findLast((x) => x.type === 'status' && x.to === 'done')?.at ?? 0) || 0;
  // его слова от «готово» до возврата (и пара минут после: Claude снимает «готово» раньше, чем Экран запишет его слова)
  const near = words.filter((w) => w.at >= doneAt - 1000 && w.at <= t + 120e3);
  if (near.some((w) => displeased(w.text))) return true;
  // сразу после «Принять» — знак, если он ничего не сказал; похвалил и попросил следующий шаг — продолжение
  return !!acc && t - (+new Date(acc.at) || 0) < ACCEPT_BACK_MIN * 60e3 && !near.length;
}
/** Не его слова: приложение само пишет в чат после перезапуска, и старые уведомления, попавшие во «Входящие». */
const APP_RE = /^\s*The app was quit while you were working/;
const notHis = (text) => APP_RE.test(String(text ?? '')) || isNotice(String(text ?? ''));
/** Живые знаки непослушания в этом Экране за days дней и оценка из десяти (null — слов пока мало). */
function obeySigns(days = OBEY_DAYS) {
  const from = Date.now() - days * 864e5;
  const inWin = (at) => (+new Date(at) || 0) >= from;
  let said = 0;
  let repeats = 0;
  // его слова про каждый пузырь: по ним возврат готового отличается от продолжения
  const about = new Map();
  const tell = (id, at, text) => {
    if (!id) return;
    if (!about.has(id)) about.set(id, []);
    about.get(id).push({ at: +new Date(at) || 0, text: String(text ?? '') });
  };
  for (const f of listFiles(F.messages)) {
    const m = read(f, null);
    // записи из других проектов и свои напоминания — не его слова этому чату
    if (!m || m.foreign || m.remind || !String(m.text ?? '').trim() || notHis(m.text)) continue;
    // привязанный кусок — его слова про пузырь; всё сообщение про один пузырь — читаем целиком, кусков несколько — у каждого свой
    const frs = (Array.isArray(m.fragments) ? m.fragments : []).filter((fr) => fr?.bubble);
    const one = new Set(frs.map((fr) => fr.bubble)).size === 1;
    for (const fr of frs) tell(fr.bubble, m.at, one ? m.text : fr.quote || m.text);
    if (!inWin(m.at)) continue;
    said++;
    if (!m.slip?.none && upsetWords(m.text).length) repeats++;
  }
  const comments = read(F.comments, []);
  for (const c of Array.isArray(comments) ? comments : []) {
    if (c?.author === 'user') tell(c.bubbleId, c.at, c.text);
    // сказанное в чате и записанное комментарием (via) уже посчитано сообщением
    if (c?.author !== 'user' || c.via || !inWin(c.at)) continue;
    // ответ кнопкой — не новое сообщение: в сотню не идёт, чтобы кнопки не делали оценку мягче
    if (!c.answerTo) said++;
    if (upsetWords(c.text).length) repeats++;
  }
  let returns = 0;
  let goesOn = 0;
  const g = read(F.graph, null);
  const arch = read(F.archive, null);
  const have = new Set((g?.bubbles ?? []).map((b) => b.id));
  for (const b of [...(Array.isArray(g?.bubbles) ? g.bubbles : []), ...(Array.isArray(arch?.bubbles) ? arch.bubbles.filter((x) => !have.has(x.id)) : [])]) {
    if (b.demo) continue;
    const h = b.history ?? [];
    h.forEach((e, i) => {
      if (!(e.type === 'status' && e.from === 'done' && ['working', 'new', 'waiting', 'blocked'].includes(e.to) && e.by !== 'screen' && inWin(e.at))) return;
      if (returnIsSign(h, i, about.get(b.id) ?? [])) returns++;
      else goesOn++;
    });
  }
  const me = slipData();
  // запись журнала со словами о повторе уже посчитана повтором
  const logged = slipTimes(loadSlips().slips).filter((s) => s?.kind && s.data === me && inWin(s.at) && !(s.words ?? []).length).length;
  let stops = 0;
  for (const f of [path.join(DATA, 'usage.1.jsonl'), path.join(DATA, 'usage.jsonl')]) {
    let text = '';
    try {
      text = fs.readFileSync(f, 'utf8');
    } catch {
      continue;
    }
    for (const line of text.split('\n')) {
      // прежние отметки «stop2» не считаем: в них попадал и первый конец хода после побудки сторожа (пузырь woken-stop)
      if (!line.includes('"e":"stop-again"')) continue;
      try {
        if (inWin(JSON.parse(line).at)) stops++;
      } catch {
        /* битая строка журнала */
      }
    }
  }
  const signs = repeats + returns + logged + stops;
  const score = said >= SCORE_MIN ? Math.max(0, Math.round((10 - (signs * 100) / said / SCORE_PER) * 10) / 10) : null;
  return { days, said, repeats, returns, goesOn, logged, stops, signs, score };
}
const scoreNum = (s) => (s == null ? Ts('оценки пока нет', 'no score yet') : `${String(s).replace('.', screenLang() === 'en' ? '.' : ',')} ${Ts('из 10', 'of 10')}`);
const scoreParts = (x) =>
  Ts(
    `повторов «опять» ${x.repeats}, возвратов готового ${x.returns}${x.goesOn ? ` (и ${x.goesOn} продолжений по его слову — не в счёт)` : ''}, записей журнала ошибок ${x.logged}, концов хода со второй попытки ${x.stops}; его сообщений ${x.said} за ${x.days} дн.${x.score == null ? ` (для оценки нужно ${SCORE_MIN})` : ''}`,
    `"again" repeats ${x.repeats}, done sent back ${x.returns}${x.goesOn ? ` (plus ${x.goesOn} continuations at the user's word — not counted)` : ''}, mistake-log entries ${x.logged}, turns ended on the second try ${x.stops}; the user's messages ${x.said} in ${x.days} days${x.score == null ? ` (a score needs ${SCORE_MIN})` : ''}`,
  );
const scoreFile = (data) => path.join(SCORE_DIR, `${crypto.createHash('sha1').update(data).digest('hex').slice(0, 12)}.json`);
/** Посчитать себя и положить числа в общую папку: основной Экран увидит их сразу, без обновления проекта. Вернёт счёт или null. */
function scorePublish() {
  try {
    const x = { ...obeySigns(), at: now(), project: slipProject(), data: slipData() };
    const file = scoreFile(x.data);
    fs.mkdirSync(SCORE_DIR, { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(x) + '\n');
    fs.renameSync(tmp, file);
    return x;
  } catch {
    return null;
  }
}
/** Счёт старше часа — пересчитать и положить заново. Зовёт проверка сроков (remind tick, раз в 30 секунд у запущенного экрана):
 *  иначе счёт обновлялся только с новым сообщением, и молчащий проект неделями показывал старые жалобы (красный пузырь счёта одного проекта, 21.12.2026). */
const SCORE_FRESH_MS = 3600e3;
function scoreRefresh() {
  try {
    const x = safeJson(scoreFile(slipData()), null);
    if (x?.at && Date.now() - +new Date(x.at) < SCORE_FRESH_MS) return null;
  } catch {
    /* файла нет — посчитать */
  }
  return scorePublish();
}
/** Счёт, посчитанный давно (проект молчит и его экран не открыт): дата рядом с числом, чтобы старое не читалось как сегодняшнее. */
const SCORE_STALE_MS = 24 * 3600e3;
const scoreAge = (x) => {
  const at = +new Date(x?.at);
  if (!at || Date.now() - at < SCORE_STALE_MS) return '';
  const d = new Date(at).toLocaleString(screenLang() === 'en' ? 'en-GB' : 'ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  return Ts(` (счёт на ${d}: в проекте с тех пор тихо и его экран не открыт — пересчитается сам, когда откроют)`, ` (score as of ${d}: the project has been quiet since and its screen is closed — it recounts by itself once opened)`);
};
/** Счёт всех проектов, как его видит основной Экран: свой — посчитан сейчас, чужие — из общей папки (null — проект ещё не прислал). */
function scoreBoard() {
  const real = (d) => {
    try {
      return fs.realpathSync(d);
    } catch {
      return path.resolve(d);
    }
  };
  const own = scorePublish() ?? obeySigns();
  return [{ title: T('Этот Экран', 'This Ekran'), here: true, score: own }, ...moveTargets().map((p) => ({ title: p.title, name: p.name, score: safeJson(scoreFile(real(p.data)), null) }))];
}
const scoreRow = (r) => `  ${r.title}: ${r.score ? `${scoreNum(r.score.score)} — ${scoreParts(r.score)}${r.here ? '' : scoreAge(r.score)}` : Ts('счёта ещё нет: придёт сам, когда проект получит эту версию и в нём напишут сообщение', 'no score yet: it arrives by itself once the project gets this version and a message is written there')}`;
/** Строка сводки начала разговора: своя оценка, если она ниже цели. Основной Экран добавляет проекты ниже цели. */
function scoreText() {
  const own = obeySigns();
  const out = [];
  if (own.score != null && own.score < SCORE_GOAL)
    out.push(Ts(`ПОСЛУШНОСТЬ: ${scoreNum(own.score)}, цель ${SCORE_GOAL} — ${scoreParts(own).replace(/\.$/, '')}. Каждое его «опять» и каждое «готово», которое вернулось, снимают балл: проверяй до «готово».`, `OBEDIENCE: ${scoreNum(own.score)}, the goal is ${SCORE_GOAL} — ${scoreParts(own).replace(/\.$/, '')}. Every "again" and every "done" that came back costs a point: check before "done".`));
  if (!fs.existsSync(path.join(DATA, 'attached.json')) && obeyHome()) {
    const low = scoreBoard().filter((r) => !r.here && r.score?.score != null && r.score.score < SCORE_GOAL);
    if (low.length) out.push(Ts(`Послушность в проектах ниже ${SCORE_GOAL}: ${low.map((r) => `${r.title} ${scoreNum(r.score.score)}${scoreAge(r.score) ? ` (на ${new Date(r.score.at).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })})` : ''}`).join('; ')} — подробно: screen obey.`, `Obedience in projects below ${SCORE_GOAL}: ${low.map((r) => `${r.title} ${scoreNum(r.score.score)}`).join('; ')} — details: screen obey.`));
  }
  return out.join('\n');
}

/* Основной Экран сам понимает, что чинить (obey-score, шаг 3). Оценка проекта ниже цели — один красный пузырь на проект;
   вид ошибки, который повторился в проектах, а проверкой не стал, — один красный пузырь на вид. Открытый пузырь второй раз
   не заводится; закрытый — не раньше чем через неделю. Слова пользователя берутся из журнала ошибок, а не из данных проекта. */
const SCORE_AGAIN_DAYS = 7;
function scoreAlarms({ locked = false } = {}) {
  if (fs.existsSync(path.join(DATA, 'attached.json')) || !obeyHome()) return [];
  let release = () => {};
  if (!locked) {
    try {
      release = acquire(DATA, 'оценка послушности', 3000);
    } catch {
      return [];
    }
  }
  try {
    const g = read(F.graph, null);
    if (!Array.isArray(g?.bubbles)) return [];
    const arch = read(F.archive, null);
    const all = [...g.bubbles, ...(Array.isArray(arch?.bubbles) ? arch.bubbles : [])];
    const at = now();
    const t = Date.now();
    const j = loadSlips();
    const me = slipData();
    const made = [];
    const reports = [];
    const cat = g.categories.find((c) => c.id === 'build')?.id ?? g.categories[0]?.id;
    const topic = (g.topics ?? []).some((x) => x.id === 'safety') ? { topic: 'safety' } : {};
    const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const day = (s) => new Date(s).toLocaleDateString(screenLang() === 'en' ? 'en-GB' : 'ru-RU', { day: 'numeric', month: 'short' });
    const css = '<style>.sl{display:grid;gap:8px;color:var(--ink);font:13px/1.35 var(--font,system-ui)}.sl .k{display:flex;align-items:center;gap:10px}.sl .k b{font-size:15px}.sl .k i{font-style:normal;font-weight:700;color:#fff;background:var(--bad,#d33);border-radius:8px;padding:1px 8px}.sl .r{display:grid;grid-template-columns:64px 1fr auto;gap:10px;padding:7px 10px;border-radius:10px;background:var(--fill)}.sl .d,.sl .p{color:var(--ink-3);font-size:12px}</style>';
    const rowsOf = (list, last) => list.slice(-6).map((s) => `<div class="r"><span class="d">${esc(day(s.at))}</span><span>${esc(s.quote || s.note || s.bubble || '')}</span><span class="p">${esc(last(s))}</span></div>`).join('');
    const add = (id, title, summary, quote, tldr, art, caption, md) => {
      g.bubbles.push({ id, title: title.slice(0, 60), summary: summary.slice(0, 300), category: cat, ...topic, status: 'new', weight: 2, alarm: true, createdAt: at, updatedAt: at, ...(quote ? { quote: quote.slice(0, 200) } : {}), history: [{ at, type: 'created', by: 'screen', note: Ts('счёт послушности', 'the obedience score') }, { at, type: 'report', by: 'screen' }] });
      const blocks = [{ type: 'art', html: art, caption }, { type: 'text', md }].map((b, i) => ({ id: `b${i + 1}`, ...b, addedAt: at, changedAt: at }));
      reports.push([id, { bubbleId: id, form: 'summary', tldr, updatedAt: at, blocks, lastId: blocks.length, log: [{ at, what: Ts('Экран завёл сам: счёт послушности', 'Ekran created this itself: the obedience score'), changed: blocks.map((b) => b.id) }] }]);
      made.push(id);
    };
    // 1. проект с оценкой ниже цели: свежий счёт из общей папки
    for (const p of moveTargets()) {
      let d = path.resolve(p.data);
      try {
        d = fs.realpathSync(p.data);
      } catch {
        /* папки нет — счёта тоже */
      }
      const x = safeJson(scoreFile(d), null);
      if (x?.score == null || x.score >= SCORE_GOAL || t - +new Date(x.at) > OBEY_DAYS * 864e5) continue;
      const base = `obey-low-${skillSlug(p.name)}`.slice(0, 34);
      const prev = all.filter((b) => b.id === base || b.id.startsWith(`${base}-`));
      if (prev.some((b) => (!b.archived && b.status !== 'done') || t - +new Date(b.createdAt) < SCORE_AGAIN_DAYS * 864e5)) continue;
      const id = prev.length ? `${base}-${prev.length + 1}` : base;
      const mine = slipTimes(j.slips).filter((s) => s.kind && s.data === d && t - Date.parse(s.at) < OBEY_DAYS * 864e5);
      const kinds = [...new Set(mine.map((s) => s.kind))];
      const art = `${css}<div class="sl"><div class="k"><b>${esc(p.title)}</b><i>${esc(scoreNum(x.score))}</i></div>${rowsOf(mine, (s) => s.kind) || `<div class="r"><span class="d"></span><span>${esc(scoreParts(x))}</span><span class="p"></span></div>`}</div>`;
      add(
        id,
        Ts(`Послушность: ${p.title} — ${scoreNum(x.score)}`, `Obedience: ${p.title} — ${scoreNum(x.score)}`),
        Ts(`В проекте «${p.title}» оценка ниже ${SCORE_GOAL}: ${scoreParts(x).replace(/\.$/, '')}. Найти в программе, что это пропускает, и сделать проверкой`, `Project "${p.title}" scores below ${SCORE_GOAL}: ${scoreParts(x).replace(/\.$/, '')}. Find what in the program lets it through and make it a check`),
        mine.at(-1)?.quote ?? '',
        Ts(`${scoreNum(x.score)} при цели ${SCORE_GOAL}: ${kinds.length ? `он ругался на «${kinds.slice(0, 3).join('», «')}»` : 'видов ошибок в журнале пока нет, считаны его «опять» и возвраты'}.`, `${scoreNum(x.score)} against a goal of ${SCORE_GOAL}: ${kinds.length ? `the user complained about "${kinds.slice(0, 3).join('", "')}"` : 'no mistake kinds in the log yet, counted from "again" and returns'}.`),
        art,
        Ts('Его слова из журнала ошибок этого проекта', "The user's words from this project's mistake log"),
        Ts(`Счёт: ${scoreParts(x)}\nЧто делать: по каждому виду ошибки найти, почему программа её пропустила, и закрыть проверкой в коде. Сделал — \`screen slip fixed "<вид>" --code "что проверяет"\`.\nВ данные проекта без слова пользователя не заходить: его слова уже здесь, в журнале ошибок.`, `Score: ${scoreParts(x)}\nWhat to do: for each kind find why the program let it through and close it with a check in code. Done — \`screen slip fixed "<kind>" --code "what it checks"\`.\nDo not open the project's data without the user's word: the words are already here, in the mistake log.`),
      );
    }
    // 2. вид ошибки повторился, хотя бы раз — в проекте, а проверкой не стал
    for (const k of slipKinds(j, SLIP_DAYS)) {
      if (k.n < 2 || k.fixed) continue;
      const list = slipTimes(j.slips).filter((s) => s.kind && slipKey(s.kind) === k.key);
      if (!list.some((s) => s.data !== me)) continue;
      const id = slipBubbleId(k.key);
      if (all.some((b) => b.id === id)) continue;
      const art = `${css}<div class="sl"><div class="k"><b>${esc(k.kind)}</b><i>×${list.length}</i></div>${rowsOf(list, (s) => s.project ?? '')}</div>`;
      add(
        id,
        Ts(`Проверка: ${k.kind}`, `Check: ${k.kind}`),
        Ts(`Ошибка «${k.kind}» повторилась ${list.length} раза в проектах (${k.projects.join(', ')}), а проверки в программе нет — сделать`, `The mistake "${k.kind}" happened ${list.length} times in projects (${k.projects.join(', ')}) and the program has no check for it — make one`),
        list.at(-1)?.quote ?? '',
        Ts(`«${k.kind}» — уже ${list.length} раза в проектах, проверки в программе нет.`, `"${k.kind}" — ${list.length} times in projects already, the program has no check.`),
        art,
        Ts('Когда это было и где', 'When and where it happened'),
        Ts(`Найти, почему программа это пропускает, и закрыть проверкой в коде с пробой в самопроверке.\nСделал — \`screen slip fixed "${k.kind}" --code "что проверяет"\`; это дело вкуса и проверкой не станет — \`--skip "почему"\`.`, `Find why the program lets it through and close it with a check in code and a self-test probe.\nDone — \`screen slip fixed "${k.kind}" --code "what it checks"\`; a matter of taste that cannot be a check — \`--skip "why"\`.`),
      );
    }
    if (made.length) {
      g.queue = [...made, ...(g.queue ?? []).filter((x) => !made.includes(x))];
      g.updatedAt = at;
      write(F.graph, g);
      for (const [id, r] of reports) write(path.join(F.reports, `${id}.json`), r);
    }
    return made;
  } catch {
    return [];
  } finally {
    release();
  }
}
export {
  SLIPS,
  SLIP_SINCE,
  SLIP_DAYS,
  SLIP_PREFIX,
  UPSET_RE,
  upsetWords,
  slipKey,
  slipStems,
  loadSlips,
  saveSlips,
  slipData,
  slipProject,
  slipKinds,
  slipTimes,
  slipFixedText,
  slipKnown,
  slipAsk,
  slipsPending,
  slipReason,
  slipsText,
  slipBubbleId,
  slipOffer,
  AGAIN_WORDS,
  fragBubble,
  STRONG_CLAIM,
  strongClaimBlock,
  complaintOf,
  reachProject,
  projectPin,
  releaseAfter,
  reachLeft,
  HELD_DAYS,
  reachHeld,
  inboxNote,
  pullFeedback,
  DEV_HOME,
  WISH_TITLE,
  wishName,
  JOURNAL,
  kindOf,
  helpDevOn,
  journalCount,
  TUNE_NAMES,
  tuneSnapshot,
  lastTune,
  takeWishes,
  takeWishesCount,
  wishLines,
  journalText,
  journalMeta,
  journalRecent,
  packWishes,
  wishPlaces,
  OBEY_FILE,
  OBEY_NOTES,
  OBEY_DAYS,
  safeJson,
  reportStrings,
  PICTURE,
  blockAt,
  bornAt,
  proseLines,
  isWall,
  fresh,
  OBEY_CHECKS,
  SKILLS_FILE,
  SKILLS_USED,
  SKILLS_DIR,
  skillPlaces,
  skillState,
  knownSkill,
  TRANSLIT,
  skillSlug,
  skillLine,
  idleSkills,
  skillsAutoText,
  obeyHome,
  obeyScan,
  obeyText,
  SCORE_DIR,
  SCORE_MIN,
  SCORE_GOAL,
  SCORE_PER,
  usageNote,
  REDO_RE,
  DISSENT_RE,
  displeased,
  ACCEPT_BACK_MIN,
  returnIsSign,
  obeySigns,
  scoreNum,
  scoreParts,
  scoreFile,
  scorePublish,
  scoreRefresh,
  scoreBoard,
  scoreRow,
  scoreText,
  SCORE_AGAIN_DAYS,
  scoreAlarms,
};
