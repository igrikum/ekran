/**
 * Граф: чтение пузырей и комментариев, зависимости, планы, вопросы и ответы, очередь, сводка.
 * Часть screen.mjs (разрезан 20.12.2026, шаг 6 главного ремонта): точка входа — screen/tools/screen.mjs.
 */
import { frameRate } from '../frames.mjs';
import { framesIn, frameOfTimecode, frameTime, markedPairs, saidName, timecode, videosOf } from '../frame-names.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { F, ROOT } from './paths.mjs';
import { asCmd, fail, now, read, T, Ts, write } from './core.mjs';
import { loadJobs, takeWork } from './hooks.mjs';
import { asleep, chatIds, extWait } from './chats.mjs';
import { graphLost, LOST } from './setup.mjs';

const loadGraph = () => {
  const g = read(F.graph, null);
  if (!g) fail(graphLost() ? LOST() : Ts(`нет ${path.relative(ROOT, F.graph)}${process.env.SCREEN_DATA ? ' — новый экран создаёт: screen init --name "…" --categories <файл.json>' : ''}`, `${path.relative(ROOT, F.graph)} is missing${process.env.SCREEN_DATA ? ' — a new screen is created with: screen init --name "…" --categories <file.json>' : ''}`));
  if (!Array.isArray(g.bubbles) || !Array.isArray(g.links) || !Array.isArray(g.categories)) fail(Ts(`graph.json испорчен: в нём нет списков bubbles, links или categories. ${BACK()}`, `graph.json is damaged: it has no bubbles, links or categories lists. ${BACK()}`));
  return g;
};
const BACK = () => Ts(`Верни копию: ${asCmd('screen backups')} → ${asCmd('screen restore-backup <метка>')} (подробно: docs/recovery.md)`, `Restore a backup: ${asCmd('screen backups')} → ${asCmd('screen restore-backup <label>')} (details: docs/en/recovery.md)`);
const loadArchive = () => {
  const a = read(F.archive, { version: 1, bubbles: [] });
  if (!a || !Array.isArray(a.bubbles)) fail(Ts(`archive.json испорчен: в нём нет списка пузырей. ${BACK()}`, `archive.json is damaged: it has no list of bubbles. ${BACK()}`));
  return a;
};
const loadComments = () => {
  const c = read(F.comments, []);
  if (!Array.isArray(c)) fail(Ts(`comments.json испорчен: это не список. ${BACK()}`, `comments.json is damaged: it is not a list. ${BACK()}`));
  return c;
};
/** Пузырь, который после сбоя оказался и в графе, и в архиве, считается один раз — тот, что в графе. */
const allBubbles = (g, a = loadArchive()) => {
  const have = new Set(g.bubbles.map((b) => b.id));
  return [...g.bubbles, ...a.bubbles.filter((b) => !have.has(b.id))];
};
const find = (g, id) => g.bubbles.find((b) => b.id === id) ?? fail(Ts(`пузыря «${id}» нет в графе${loadArchive().bubbles.some((b) => b.id === id) ? ' — он сжат в archive.json; сначала: screen restore ' + id : ''}`, `there is no bubble "${id}" on the graph${loadArchive().bubbles.some((b) => b.id === id) ? ' — it is packed into archive.json; first run: screen restore ' + id : ''}`));
const listFiles = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort().map((f) => path.join(dir, f)) : []);

/* ───────────── что можно делать сейчас ───────────── */

/** Ждёт ли a задачу b по цепочке depends (сам a — тоже «ждёт себя»): так связь b → a замкнула бы круг. */
function dependsPath(g, a, b) {
  const seen = new Set();
  const walk = [a];
  while (walk.length) {
    const x = walk.pop();
    if (x === b) return true;
    if (seen.has(x)) continue;
    seen.add(x);
    for (const l of g.links) if (l.kind === 'depends' && l.from === x) walk.push(l.to);
  }
  return false;
}
/** Пузырь свободен, если все, от кого он зависит (связь depends), готовы или убраны. */
function blockers(g, b, every) {
  return g.links
    .filter((l) => l.kind === 'depends' && l.from === b.id)
    .map((l) => every.find((x) => x.id === l.to))
    .filter((t) => t && t.status !== 'done' && !t.archived);
}
/** Вопросы к пользователю из отчёта пузыря и те из них, на которые он уже ответил. */
/** Похоже на трату денег: цена, валюта, кредиты, оплата. Такой вопрос подтверждают словом в чате (см. report). */
const MONEY = /[$€₽£]|\d\s*(usd|eur|руб|р\.|кредит|credit)|\b(usd|eur)\b|кредит|credits?\b|оплат|заплат|платн|бесплатн|за\s*\d+[.,]\d+|за деньги|стоимост|потратить|списать|\bpaid\b|\bpay\b|\bcost\b|\bprice\b/i;
/** На какие вопросы отвечает комментарий: одна фраза пользователя может закрыть сразу несколько (answerTo + answersAlso). */
function answersOf(c) {
  return c?.answerTo ? [c.answerTo, ...(Array.isArray(c.answersAlso) ? c.answersAlso : [])] : [];
}
/** --answer "q-a,q-b" | all: список вопросов; all — все открытые вопросы пузыря. */
function answerIds(id, raw, comments) {
  const s = String(raw ?? '').trim();
  if (s === 'all' || s === 'все') return questions(id, comments).open.map((q) => q.id);
  return [...new Set(s.split(/[,\s]+/).filter(Boolean))];
}
/** Claude записал ответ, и вопросов не осталось: ход за ним — пузырь из «ждёт» сам переходит «в работу».
 *  Раньше статус оставался «ждёт», и конец хода останавливал чат «ответил на все, а пузырь ждёт» (≈106 раз, пузырь patch-hunt). */
function takeAnswered(id, comments) {
  freshPlanTldr(id, comments);
  try {
    const g = loadGraph();
    const b = g.bubbles.find((x) => x.id === id && !x.archived);
    if (!b || b.status !== 'waiting' || b.reminded || questions(id, comments).open.length) return;
    const at = now();
    (b.history ??= []).push({ at, type: 'status', from: 'waiting', to: 'working', by: 'screen', note: T('ответ записан — беру в работу', 'the answer is recorded — taking it') });
    b.status = 'working';
    takeWork(b, 'working');
    delete b.needs;
    b.updatedAt = g.updatedAt = at;
    write(F.graph, g);
    console.log(Ts(`${id}: вопросов не осталось — пузырь сам «в работе». Сделай, что следует из ответа, и закончи (finish).`, `${id}: no questions left — the bubble is "in progress" by itself. Do what follows from the answer and finish.`));
  } catch {
    /* статус — подсказка, не данные: не получилось — конец хода напомнит */
  }
}
/**
 * План одобрен — итог «начну, когда одобришь» больше не правда: меняется на «одобрен — иду по шагам».
 * Итог плана говорил о времени ожидания и оставался до следующего отчёта (пузырь patch-hunt, 12.12.2026).
 * Свой итог (--tldr) и ответ «Поправить» не трогаются.
 */
const PLAN_WAIT = /^(план из \d+ шагов — начну, когда одобришь\.|a plan of \d+ steps — I will start once you approve\.)$/;
function freshPlanTldr(id, comments) {
  try {
    const rf = path.join(F.reports, `${id}.json`);
    const r = read(rf, null);
    if (!r || !PLAN_WAIT.test(String(r.tldr ?? '').trim())) return;
    const q = (r.blocks ?? []).filter((x) => x.type === 'needs').flatMap((x) => x.items ?? []).find((x) => /^q-plan-/.test(x.id ?? ''));
    if (!q) return;
    const a = comments.find((c) => c.bubbleId === id && c.author === 'user' && answersOf(c).includes(q.id));
    if (!a || /поправ|change/i.test(String(a.text ?? ''))) return;
    const n = (r.blocks ?? []).find((x) => x.type === 'timeline' && /^(План|Plan)$/.test(x.title ?? ''))?.items?.length ?? 0;
    const at = now();
    r.tldr = n ? T(`план из ${n} шагов одобрен — иду по шагам.`, `the plan of ${n} steps is approved — working through the steps.`) : T('план одобрен — иду по шагам.', 'the plan is approved — working through the steps.');
    r.updatedAt = at;
    (r.log ??= []).push({ at, what: T('План одобрен', 'The plan is approved'), changed: [] });
    write(rf, r);
  } catch {
    /* итог — подсказка: не вышло — следующий отчёт его заменит */
  }
}
/**
 * «Готово» — значит, шаги плана сделаны: полоска плана отмечается сама (пузырь plan-ticks). Раньше это делал только finish,
 * а отдельный чат закрывал задачу командой status … done — полоска оставалась «0 из 5», и пользователь решал, что ничего
 * не сделано (журнал m-715, пузырь logic-audit-4). Сделано не всё — --plan-left "что осталось": тогда шаги не трогаются.
 */
function tickPlan(id, opt = {}) {
  if (typeof opt['plan-left'] === 'string') return;
  try {
    const rf = path.join(F.reports, `${id}.json`);
    const r = read(rf, null);
    const plan = r?.blocks?.find((b) => b.type === 'timeline' && /^(План|Plan)$/.test(b.title ?? '') && (b.items?.length ?? 0) >= 2);
    if (!plan || !plan.items.some((x) => x.state !== 'done')) return;
    for (const x of plan.items) x.state = 'done';
    plan.changedAt = now();
    write(rf, r);
    console.log(Ts(`план: отмечены все шаги, ${plan.items.length} из ${plan.items.length}`, `plan: all ${plan.items.length} steps checked off`));
    // «готово» и значит «шаги сделаны» (пузырь patch-hunt): отмечаем сами; сделал не всё — --plan-left "что осталось"
    if (!opt['plan-done']) console.log(Ts('  (сделал не всё — допиши --plan-left "что осталось и почему")', '  (did not do everything — add --plan-left "what is left and why")'));
  } catch {
    /* полоска — подсказка: не вышло — отметится следующим отчётом */
  }
}
function questions(id, comments) {
  const r = read(path.join(F.reports, `${id}.json`), null);
  const qs = (r?.blocks ?? []).filter((b) => b.type === 'needs').flatMap((b) => b.items ?? []);
  const answers = comments.filter((c) => c.bubbleId === id && c.author === 'user' && c.answerTo);
  const passed = passedQs(id, r, comments);
  // open — без ответа и не снят; shown — ещё стоит над полем ввода; bypassed — пользователь написал после вопроса, не ответив:
  // вопрос ушёл из-под поля и ждёт, пока Claude его перепроверит (question keep | drop)
  const open = qs.filter((q) => !answers.some((a) => answersOf(a).includes(q.id)) && !q.dropped);
  // later — Claude сказал «ответ пока не нужен»: над полем ввода такой вопрос не стоит и ответа не ждёт (как openQsOf на экране, пузырь logic-audit-3)
  return { qs, open, shown: open.filter((q) => !passed.has(q.id) && !q.later), bypassed: open.filter((q) => passed.has(q.id)), answers, passed };
}
/** Время последнего сообщения пользователя по каждому пузырю (не записи из проектов и не пожелания кнопкой) — один раз за запуск команды.
    Сообщение относится к пузырю, к которому привязаны его слова: «вопросы пропадают сразу во всех пузырях, а я пишу про один» (проект, 07.12.2026). */
let lastMsgAt = null;
/** Забыть прочитанное время сообщений: переменную модуля другой модуль сам переписать не может. */
const resetMsgCache = () => {
  lastMsgAt = null;
};
function lastOwnMessageAt(id) {
  if (lastMsgAt != null) return lastMsgAt.get(id) ?? 0;
  let names = [];
  try {
    names = fs.readdirSync(F.messages).filter((n) => n.endsWith('.json'));
  } catch {
    /* сообщений нет */
  }
  // свежие — с большими номерами: хватает последних полусотни
  names.sort((a, b) => (parseInt(b.slice(2), 10) || 0) - (parseInt(a.slice(2), 10) || 0));
  lastMsgAt = new Map();
  for (const n of names.slice(0, 50)) {
    const m = read(path.join(F.messages, n), null);
    // напоминание, которое поставил Claude, — не слова пользователя: вопросы оно не обходит (пузырь why-new)
    if (!m || m.foreign || m.wish || m.remind) continue;
    const at = +new Date(m.at) || 0;
    for (const f of m.fragments ?? []) if (f?.bubble && at > (lastMsgAt.get(f.bubble) ?? 0)) lastMsgAt.set(f.bubble, at);
  }
  return lastMsgAt.get(id) ?? 0;
}
/**
 * Вопросы, которые пользователь обошёл: после вопроса он написал про этот пузырь — в чате (слова привязаны к пузырю) или в самом пузыре, — а на вопрос не ответил.
 * Значит, что-то пошло не так: вопрос уходит из-под поля ввода, а Claude его перепроверяет — неактуален → снять (question drop),
 * всё ещё нужен → показать снова с причиной (question keep: время вопроса сдвигается на «сейчас»).
 * Та же мерка — на экране (src/lib.ts, passedOf). Замечания из проекта, 07.12.2026 (три за день).
 */
function passedQs(id, r, comments) {
  const out = new Set();
  const last = lastOwnMessageAt(id);
  const mine = comments.filter((c) => c.bubbleId === id && c.author === 'user' && !c.answerTo).map((c) => +new Date(c.at));
  for (const bl of r?.blocks ?? []) {
    if (bl.type !== 'needs') continue;
    const blockAt = +new Date(bl.changedAt ?? bl.addedAt ?? 0);
    for (const q of bl.items ?? []) {
      // keep и later — Claude перепроверил вопрос: обойдённым он снова станет только от слов пользователя после этого
      // (пузырь patch-hunt: later отвечал «ответ пока не нужен», а конец хода всё равно требовал keep или drop)
      const at = Math.max(blockAt, +new Date(q.kept?.at ?? 0) || 0, +new Date(q.later?.at ?? 0) || 0);
      if (at && (last > at || mine.some((x) => x > at))) out.add(q.id);
    }
  }
  return out;
}
/** Обойдённые вопросы живых пузырей: Claude должен их перепроверить. */
function bypassedQuestions(live, comments) {
  return live.flatMap((b) => questions(b.id, comments).bypassed.map((q) => ({ b, q })));
}
const bypassHow = (b, q) => Ts(`screen question ${b} ${q} drop --why "почему уже не нужен" | keep --why "почему всё ещё нужен"`, `screen question ${b} ${q} drop --why "why it is no longer needed" | keep --why "why it is still needed"`);
/** Открытые вопросы живых пузырей. Ответить на них пользователь может и голосом в чате — тогда записать ответ должен Claude. */
function openQuestions(live, comments) {
  return live.flatMap((b) => questions(b.id, comments).shown.map((q) => ({ b, q })));
}
/** Как записать ответ, сказанный в чате: одна строка для подсказок. */
const answerHow = (b, q) => Ts(`screen comment ${b} "его слова" --user --via-chat --answer ${q}`, `screen comment ${b} "the user's words" --user --via-chat --answer ${q}`);
/**
 * Вопросы, которые повисли: пузырь ждал ответа, Claude за последние сутки увёл его из «ждёт» — а ответа в данных нет.
 * Так бывает, когда пользователь ответил голосом в чате: работа пошла, а окошко с вопросом осталось на экране.
 */
function leftUnanswered(live, comments) {
  const out = [];
  for (const b of live) {
    // отложенный до срока пузырь не на экране — окошка с вопросом там нет (remind --claude снимает «ждёт» нарочно)
    if (b.status === 'waiting' || b.status === 'blocked' || asleep(b)) continue;
    const open = questions(b.id, comments).shown.filter((q) => !q.later);
    if (!open.length) continue;
    const r = read(path.join(F.reports, `${b.id}.json`), null);
    for (const q of open) {
      const asked = +new Date((r?.blocks ?? []).find((x) => x.type === 'needs' && (x.items ?? []).some((i) => i.id === q.id))?.addedAt ?? 0);
      const left = (b.history ?? []).some((h) => h.type === 'status' && h.from === 'waiting' && h.by === 'claude' && +new Date(h.at) >= asked && Date.now() - +new Date(h.at) < 24 * 3600e3);
      if (left) out.push({ b, q });
    }
  }
  return out;
}
/**
 * Пользователь ответил на все живые вопросы (снятые не в счёт), и хоть на один — после того, как пузырь встал «ждёт»:
 * статус говорит «ждёт», а ход за Claude. Ответ из прошлого круга новый «ждёт» не закрывает.
 * Та же мерка — claudeTurn в src/lib.ts (пузырь why-new: раньше экран и команды расходились на снятых вопросах и старых ответах).
 */
function answeredAll(b, comments) {
  if (b.archived || b.status !== 'waiting' || b.reminded) return false;
  const { qs, open, answers } = questions(b.id, comments);
  const since = +new Date([...(b.history ?? [])].reverse().find((e) => e.type === 'status' && e.to === b.status)?.at ?? 0) || 0;
  // отложенный вопрос (later) ответа не ждёт: ответил на остальные — ответил на всё
  return qs.some((q) => !q.dropped) && open.every((q) => q.later) && answers.some((a) => Math.floor(+new Date(a.at) / 1000) >= Math.floor(since / 1000));
}
/**
 * Когда Claude последний раз сам решил, что дальше: сменил статус или заново сказал, что нужно (status с тем же статусом и --needs).
 * Слова, сказанные до этого, ход за Claude не держат. Как claudeMoveAt в src/lib.ts (пузырь logic-audit-3).
 */
function claudeMoveAt(b) {
  const h = b.history ?? [];
  for (let i = h.length - 1; i >= 0; i--) {
    const e = h[i];
    if (e.by === 'claude' && (e.type === 'status' || (e.type === 'note' && /^(нужно|needed): /.test(e.note ?? '')))) return +new Date(e.at) || 0;
  }
  return 0;
}
/**
 * Ход за Claude, хотя статус говорит другое: пользователь своё уже сделал. Одна мерка ответа для любого статуса и способа ответить
 * (кнопкой, словами в пузыре, словами в главном чате) — та же, что turnOf в src/lib.ts (пузырь logic-audit-3):
 * 1. непрочитанные свои слова в пузыре; 2. ответ, который Claude ещё не взял, и других вопросов нет; 3. «ждёт», а ответ на все вопросы есть;
 * 4. вопрос обойдён его словами (в чате тоже), Claude его ещё не перепроверил. Claude после его слов сам поставил «ждёт» или «нужно действие» — ход снова за ним.
 */
function claudeTurnOf(b, comments) {
  if (b.archived || b.status === 'working') return false;
  const mine = comments.filter((c) => c.bubbleId === b.id && c.author === 'user');
  const sec = (at) => Math.floor(+new Date(at) / 1000);
  const since = b.status === 'waiting' || b.status === 'blocked' ? sec(claudeMoveAt(b)) : 0;
  const after = (at) => sec(at) >= since;
  // непрочитанные слова — всегда ход Claude, даже если он потом сменил статус: он их ещё не прочёл, ответа на них нет
  // (стресс-тест logic-audit-2: слова в пузыре, затем status blocked — экран писал «нужно твоё действие», а слова висели)
  if (mine.some((c) => !c.read && !c.answerTo)) return true;
  if (b.status === 'waiting' && b.reminded) return false;
  const { qs, shown, bypassed } = questions(b.id, comments);
  if (!qs.some((q) => !q.dropped) || shown.length) return false;
  if (mine.some((c) => !c.read && answersOf(c).length > 0 && after(c.at))) return true;
  if (answeredAll(b, comments)) return true;
  if (bypassed.length) {
    const word = Math.max(lastOwnMessageAt(b.id), ...mine.filter((c) => !c.answerTo).map((c) => +new Date(c.at) || 0));
    if (word && after(word)) return true;
  }
  return false;
}
function overview() {
  const g = loadGraph();
  const arch = loadArchive();
  const every = allBubbles(g, arch);
  // идеи лежат на своей странице: делать их ещё не решили, в работу и в «можно брать» они не попадают
  const live = g.bubbles.filter((b) => !b.archived && b.status !== 'idea');
  const comments = loadComments();
  const unread = comments.filter((c) => c.author === 'user' && !c.read);
  const byWeight = (a, b) => b.weight - a.weight || a.title.localeCompare(b.title);
  const open = live.filter((b) => b.status === 'new' || b.status === 'working');
  return {
    g,
    arch,
    every,
    live,
    comments,
    unread,
    // пользователь ответил на все вопросы, а пузырь всё ещё «ждёт» — значит, ход за Claude
    // сработавшее напоминание тебе (b.reminded) ждёт твоего «Готово» или «Отложить», а не ответа на вопрос — это не ход Claude
    answered: live.filter((b) => answeredAll(b, comments)).sort(byWeight),
    // отложенное до срока молчит до своего дня (решение 243): «ждёт пользователя» оно не числится, как и на экране
    // пользователь написал своими словами (непрочитанное) — ход тоже за Claude: на экране «Ты ответил», не «ждёт тебя» (claudeTurn, пузырь bubble-stress)
    waiting: live.filter((b) => (b.status === 'waiting' || b.status === 'blocked') && !asleep(b) && !claudeTurnOf(b, comments)).sort(byWeight),
    working: live.filter((b) => b.status === 'working').sort(byWeight),
    // цель с шагами не «берут» — берут её шаги, и только пока автопилот включён (решение 239)
    ready: open.filter((b) => b.status === 'new' && !b.stopped && !extWait(b, {}) && !b.autopilot && !asleep(b) && !(b.goal && !g.bubbles.find((x) => x.id === b.goal)?.autopilot?.on) && blockers(g, b, every).length === 0).sort(byWeight),
    // «ждут другой пузырь» — только новые: задача в работе уже взята, отложенная молчит до срока (пузырь why-new)
    held: open.filter((b) => b.status === 'new' && !asleep(b) && blockers(g, b, every).length > 0).map((b) => ({ b, by: blockers(g, b, every) })),
    done: live.filter((b) => b.status === 'done').sort(byWeight),
    back: g.bubbles.filter((b) => b.archived),
    ideas: g.bubbles.filter((b) => !b.archived && b.status === 'idea').sort(byWeight),
  };
}
const line = (b, extra = '') => `  ${b.id.padEnd(16)} ${b.title}${extra}`;

/**
 * Где цепочка depends упирается в пользователя: первая незаконченная задача по цепочке, которая ждёт его ответа или действия.
 * Пока она стоит, Claude задачу сам не возьмёт — в очередь она не входит (пузырь why-new). Тот же расчёт — userStopOf в src/lib.ts.
 */
function userStop(g, b, comments = loadComments()) {
  const seen = new Set([b.id]);
  let level = blockers(g, b, g.bubbles);
  while (level.length) {
    const next = [];
    for (const x of level) {
      if (seen.has(x.id)) continue;
      seen.add(x.id);
      // там пользователь своё уже сделал — ход за Claude, цепочка не стоит (как userStopOf(graph, b, turn) на экране)
      if ((x.status === 'waiting' || x.status === 'blocked') && !claudeTurnOf(x, comments)) return x;
      next.push(...blockers(g, x, g.bubbles));
    }
    level = next;
  }
  return null;
}
/**
 * Очередь: в каком порядке Claude возьмёт новые задачи. Тот же расчёт делает экран (src/lib.ts, queueOf) — на пузыре стоит это место.
 * Порядок: заданный явно (screen queue) → готовые раньше ждущих → по весу → по возрасту. Ждущая всегда после той, кого ждёт.
 * Задача, чья цепочка ждёт пользователя (userStop), в очередь не входит: номер и «следующая» были бы неправдой.
 */
function queueList(g) {
  const comments = loadComments();
  const by = new Map(g.bubbles.map((b) => [b.id, b]));
  const finished = (id) => !by.get(id) || by.get(id).status === 'done' || !!by.get(id).archived;
  const waitsOf = (b) => g.links.filter((l) => l.kind === 'depends' && l.from === b.id && !finished(l.to)).map((l) => l.to);
  const explicit = g.queue ?? [];
  const pos = (b) => (explicit.includes(b.id) ? explicit.indexOf(b.id) : Infinity);
  // Цель с шагами сама в очередь не встаёт — встают её шаги, и только пока автопилот включён (решение 239)
  const auto = (b) => (b.goal && by.get(b.goal)?.autopilot?.on ? 0 : 1);
  // срок (решение 248): просроченное, сегодняшнее и завтрашнее — раньше остального
  const dueR = (b) => { if (!b.due) return 3; const d = new Date(b.due), n = new Date(); const k = Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(n.getFullYear(), n.getMonth(), n.getDate())) / 864e5); return Math.min(3, k); };
  const list = g.bubbles
    // остановленное человеком («стоп», пауза) само не берётся — номера в очереди у него нет (пузырь logic-audit)
    // и ждущее внешнего по --waits — номер «следующая» был бы неправдой, как и на экране (extWaitOf в src/lib.ts, пузырь logic-audit).
    // Задание в attached.jobs.json номер не снимает: экран о нём не знает, будильник его и так пропускает
    .filter((b) => !b.archived && b.status === 'new' && !b.stopped && !b.autopilot && !asleep(b) && !(b.goal && !by.get(b.goal)?.autopilot?.on) && !extWait(b, {}) && !userStop(g, b, comments))
    .sort((a, b) => (pos(a) === pos(b) ? 0 : pos(a) - pos(b)) || auto(a) - auto(b) || dueR(a) - dueR(b) || (waitsOf(a).length ? 1 : 0) - (waitsOf(b).length ? 1 : 0) || b.weight - a.weight || +new Date(a.createdAt) - +new Date(b.createdAt));
  for (let pass = 0; pass < list.length; pass++) {
    let moved = false;
    for (let i = 0; i < list.length; i++) {
      const j = Math.max(...waitsOf(list[i]).map((id) => list.findIndex((x) => x.id === id)));
      if (j > i) {
        list.splice(j, 0, list.splice(i, 1)[0]);
        moved = true;
        break;
      }
    }
    if (!moved) break;
  }
  const jobs = loadJobs();
  return list.map((b, i) => ({ b, n: i + 1, waits: waitsOf(b), ext: extWait(b, jobs) }));
}
/** Новые задачи, которые стоят на пользователе: цепочка, которую они ждут, ждёт его ответа. */
function userHeld(g) {
  const comments = loadComments();
  // остановленную человеком цепочка не держит: она стоит, пока он её не вернёт (пузырь logic-audit)
  return g.bubbles.filter((b) => !b.archived && b.status === 'new' && !b.stopped && !asleep(b)).map((b) => ({ b, stop: userStop(g, b, comments) })).filter((x) => x.stop);
}
function queueText(g) {
  const q = queueList(g);
  const working = g.bubbles.filter((b) => !b.archived && b.status === 'working');
  const parked = userHeld(g);
  // не в очереди и никого не ждут: остановил пользователь, ждёт внешнего (пузырь logic-audit)
  const off = g.bubbles.filter((b) => !b.archived && b.status === 'new' && (b.stopped || extWait(b, {})));
  if (!q.length && working.length < 2 && !parked.length && !off.length) return '';
  const out = [Ts('ОЧЕРЕДЬ (номера видны пользователю на пузырях):', 'QUEUE (the user sees these numbers on the bubbles):')];
  if (working.length) out.push(Ts(`  сейчас: ${working.map((b) => `${b.id}${g.focus?.id === b.id ? ' (фокус)' : ''}`).join(', ')}`, `  now: ${working.map((b) => `${b.id}${g.focus?.id === b.id ? ' (focus)' : ''}`).join(', ')}`));
  for (const { b, n, waits, ext } of q) out.push(Ts(`  ${n}) ${b.id.padEnd(16)} ${b.title}${waits.length ? ` — ждёт ${waits.join(', ')}` : ''}${ext ? ` — ждёт внешнего: ${ext.why}` : ''}${b.parallel ? ' — никому не мешает, можно отдать помощнику сейчас' : ''}`, `  ${n}) ${b.id.padEnd(16)} ${b.title}${waits.length ? ` — waits for ${waits.join(', ')}` : ''}${ext ? ` — waits for something external: ${ext.why}` : ''}${b.parallel ? ' — blocks nobody, can go to a helper now' : ''}`));
  // не в очереди: сами не сдвинутся, пока пользователь не ответит в задаче, которую они ждут
  for (const b of off) out.push(b.stopped ? Ts(`  —  ${b.id.padEnd(16)} ${b.title} — не в очереди: остановил пользователь, не бери, пока он не вернёт`, `  —  ${b.id.padEnd(16)} ${b.title} — not queued: the user stopped it, do not take it until they put it back`) : Ts(`  —  ${b.id.padEnd(16)} ${b.title} — не в очереди: ждёт внешнего: ${extWait(b, {}).why}`, `  —  ${b.id.padEnd(16)} ${b.title} — not queued: waits for something external: ${extWait(b, {}).why}`));
  for (const { b, stop } of parked) out.push(Ts(`  —  ${b.id.padEnd(16)} ${b.title} — не в очереди: ждёт ${stop.id}, а там ждут пользователя`, `  —  ${b.id.padEnd(16)} ${b.title} — not queued: waits for ${stop.id}, which waits for the user`));
  out.push(Ts('  Порядок задать: screen queue <id> <id> …; задача никому не мешает: screen set <id> --parallel; одна ждёт другую: screen link <она> <кого ждёт> depends', '  Set the order: screen queue <id> <id> …; a task blocks nobody: screen set <id> --parallel; one waits for another: screen link <it> <the one it waits for> depends'));
  return out.join('\n');
}
/** Файлы, которые пользователь прикрепил в разговоре пузыря (решение 21A): полные пути, чтобы Claude мог их открыть. */
// выделил слова в отчёте и нажал «Спросить» (пузырь ask-selected): вопрос — про эти слова
// назвал кадр («кадр 2-148») — сразу говорим файл и секунду, чтобы Claude не искал его глазами (пузырь frame-names)
function commentFrames(c) {
  try {
    const named = framesIn(c.text);
    if (!named.length) return '';
    const blocks = read(path.join(F.reports, `${c.bubbleId}.json`), null)?.blocks;
    if (!videosOf(blocks).length) return '';
    return named.slice(0, 4).map((x) => {
      const at = frameOf(blocks, x, c);
      const name = saidName(x);
      return at.src ? Ts(` (кадр ${name} — ${at.src}, ${at.sec.toFixed(2)} с; снимок: screen frame ${c.bubbleId} ${at.name})`, ` (frame ${name} is ${at.src}, ${at.sec.toFixed(2)} s; picture: screen frame ${c.bubbleId} ${at.name})`) : ` (${at.why})`;
    }).join('');
  } catch {
    return ''; // подсказка не обязательна: слова пользователя важнее
  }
}
/** Какой это кадр: ролик, секунда и полное имя — или почему не нашёлся. near — его слова: часть отчёта и имя файла из «Пометки» подсказывают ролик. */
function frameOf(blocks, { clip, n, tc }, near = {}) {
  const all = videosOf(blocks);
  let i = clip ? clip - 1 : all.length === 1 ? 0 : -1;
  // на доске сравнения ролики пронумерованы сами по себе: «ролик 2» про доску — второй на доске, а не в отчёте
  if (clip && near.blockId) {
    const board = videosOf((blocks ?? []).filter((b) => b.id === near.blockId && b.type === 'compare'));
    if (board[clip - 1]) i = all.indexOf(board[clip - 1]);
  }
  if (i < 0) {
    const said = all.filter((s) => String(near.quote ?? '').includes(path.basename(s)));
    const here = videosOf((blocks ?? []).filter((b) => b.id && b.id === near.blockId));
    const one = said.length === 1 ? said[0] : here.length === 1 ? here[0] : null;
    i = one ? all.indexOf(one) : -1;
  }
  // один ролик, а сказано «кадр 2-148»: ролика 2 нет
  if (i < 0 || i >= all.length) return { why: Ts(`роликов в отчёте ${all.length}: ${all.map((s, k) => `${k + 1} — ${s}`).join(', ')}. Назови кадр с номером ролика: 1-${tc ?? n}`, `the report has ${all.length} videos: ${all.map((s, k) => `${k + 1} is ${s}`).join(', ')}. Name the frame with the video number: 1-${tc ?? n}`) };
  const src = all[i];
  const file = path.join(F.media, src);
  const r = frameRate(file);
  if (!r) return { why: Ts(`у ${src} не узнать частоту кадров: файла нет или он необычный`, `cannot tell the frame rate of ${src}: the file is missing or unusual`) };
  if (tc) {
    n = frameOfTimecode(tc, r.fps);
    if (!n) return { why: Ts(`в ${src} ${Math.round(r.fps * 100) / 100} кадров в секунду: времени ${tc} в нём нет`, `${src} runs at ${Math.round(r.fps * 100) / 100} frames per second: there is no ${tc} in it`) };
  }
  if (r.frames && n > r.frames) return { why: Ts(`в ${src} всего ${r.frames} кадров`, `${src} has only ${r.frames} frames`) };
  return { src, file, n, tc: timecode(n - 1, r.fps), fps: r.fps, frames: r.frames, sec: frameTime(n, r.fps), name: `${all.length > 1 ? `${i + 1}-` : ''}${n}` };
}
const commentQuote = (c) => (c.quote ? Ts(` (про слова «${String(c.quote).slice(0, 300)}»)`, ` (about the words "${String(c.quote).slice(0, 300)}")`) : '') + commentFrames(c);
// кадр, обведённый красным, приходит парой файлов: говорим, где какой и что обводки — указание места (пузырь frame-marker)
const commentFiles = (c) => {
  const { pairs, rest } = markedPairs(c.files);
  const at = (f) => path.join(F.media, f);
  return (
    pairs.map((p) => Ts(` + кадр с красными пометками: ${at(p.marked)}; тот же кадр чистый: ${at(p.clean)} (открой оба; номера в словах — номера обводок; правь чистый, обводки в результат не попадают)`, ` + frame with red marks: ${at(p.marked)}; the same frame clean: ${at(p.clean)} (open both; numbers in the words are the numbers of the marks; edit the clean one, the marks must not get into the result)`)).join('') +
    (rest.length ? Ts(` + файлы (открой их): ${rest.map(at).join('; ')}`, ` + files (open them): ${rest.map(at).join('; ')}`) : '')
  );
};
/** Старое сравнение «до / после» — те же две картинки на доске сравнения (решение 21D). */
/** Ширина и высота картинки по её первым байтам (PNG, JPEG, WebP, GIF), без внешних пакетов. Не вышло — null. */
function imgDims(file) {
  let b;
  try {
    const fd = fs.openSync(file, 'r');
    b = Buffer.alloc(Math.min(fs.fstatSync(fd).size, 256 * 1024));
    fs.readSync(fd, b, 0, b.length, 0);
    fs.closeSync(fd);
  } catch {
    return null;
  }
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  if (b.length > 10 && b.toString('ascii', 0, 3) === 'GIF') return { w: b.readUInt16LE(6), h: b.readUInt16LE(8) };
  if (b.length > 30 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') {
    const k = b.toString('ascii', 12, 16);
    if (k === 'VP8X') return { w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
    if (k === 'VP8L') {
      const v = b.readUInt32LE(21);
      return { w: 1 + (v & 0x3fff), h: 1 + ((v >> 14) & 0x3fff) };
    }
    if (k === 'VP8 ') return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) {
        i++;
        continue;
      }
      const m = b[i + 1];
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
      i += 2 + b.readUInt16BE(i + 2);
    }
  }
  return null;
}
const compareItems = (b) => [b.before, b.after].map((x, k) => (x?.src ? { ...x, label: x.label ?? (k ? Ts('Стало', 'After') : Ts('Было', 'Before')) } : null)).filter(Boolean);
/**
 * Слова пользователя для подсказки чату — целиком. Раньше сторож резал их до 160 знаков молча, и чат принимал начало
 * за всё сказанное (журнал проекта с роликами, 19.12.2026: «давай отдельный пузырь…» и «картинки только в 2K» стояли в конце
 * длинных комментариев — чаты их не увидели, пользователь просил трижды). Очень длинное режем с явной пометкой.
 */
/** Отговорки для --here, которые правилом не считаются: «пара минут», «быстро», «да дано здесь». */
const HERE_EXCUSE = /пар[ауы]\s+минут|минутн|минутк|быстр|«?да»?\s+(?:дано|дал|сказан)|разрешени|couple of minutes|quick/i;
/** «Правит те же файлы» — тоже не причина для --here (пузырь parallel-work, 13.12.2026: из-за замка «общие файлы правит один чат»
 *  пять чатов стояли в очереди; «а че всё по очередям? ты себе запретил работать параллельно?»). Чаты правят общие файлы
 *  параллельно: каждый перечитывает кусок перед правкой и коммитит только свои куски. */
const HERE_FILES = /(?:те\s+же|тех\s+же|общи[ехм])\s+файл|файл[^.]{0,40}(?:правит|трогает)\s+(?:друг|сосед)|файл\S*\s+(?:свобод|освобод|занят)|(?:освобод|отпуст)\S*\s+файл|same\s+files?|shared\s+files?/i;
/** «отдельный пузырь», «ещё один пузырь», «новый бабл» — просьба завести пузырь, а не ответить в этом. */
const ASKS_BUBBLE = /(?:отдельн|нов|ещ[её]|друг)\S*\s+(?:\S+\s+)?(?:пузыр|бабл)/i;
const wholeSaid = (t, n = 2400) => {
  const s = String(t ?? '').replace(/\s+/g, ' ').trim();
  return s.length <= n ? s : `${s.slice(0, n)}… ` + Ts(`[ОБРЕЗАНО: ещё ${s.length - n} знаков — дочитай целиком в comments.json или messages, прежде чем отвечать]`, `[CUT: ${s.length - n} more characters — read it whole in comments.json or messages before answering]`);
};
const commentLine = (c) => Ts(`  ${c.id}  [${c.bubbleId}${c.blockId ? ' / ' + c.blockId : ''}${c.answerTo ? ' / ответ на ' + answersOf(c).join(', ') : ''}]  «${wholeSaid(c.text)}»${commentQuote(c)}${commentFiles(c)}`, `  ${c.id}  [${c.bubbleId}${c.blockId ? ' / ' + c.blockId : ''}${c.answerTo ? ' / answer to ' + answersOf(c).join(', ') : ''}]  "${wholeSaid(c.text)}"${commentQuote(c)}${commentFiles(c)}`);
/** Сколько вопросов на экране ещё ждут ответа пользователя: ноль — ему больше нечего нажимать, пачку можно не ждать. */
function userLeft(side = null) {
  try {
    lastMsgAt = null; // сторож живёт долго: свежие сообщения читаем каждый раз
    const o = overview();
    return openQuestions(o.live.filter((b) => !asleep(b) && (!side || chatIds(side).includes(b.id))), o.comments).filter((x) => !x.q.later).length;
  } catch {
    return 1; // не прочлось — ждём, как будто вопросы есть
  }
}
export {
  loadGraph,
  BACK,
  loadArchive,
  loadComments,
  allBubbles,
  find,
  listFiles,
  dependsPath,
  blockers,
  MONEY,
  answersOf,
  answerIds,
  takeAnswered,
  PLAN_WAIT,
  freshPlanTldr,
  tickPlan,
  questions,
  lastMsgAt,
  lastOwnMessageAt,
  passedQs,
  bypassedQuestions,
  bypassHow,
  openQuestions,
  answerHow,
  leftUnanswered,
  answeredAll,
  claudeMoveAt,
  claudeTurnOf,
  overview,
  line,
  userStop,
  queueList,
  userHeld,
  queueText,
  commentQuote,
  frameOf,
  commentFiles,
  imgDims,
  compareItems,
  HERE_EXCUSE,
  HERE_FILES,
  ASKS_BUBBLE,
  wholeSaid,
  commentLine,
  userLeft,
  resetMsgCache,
};
