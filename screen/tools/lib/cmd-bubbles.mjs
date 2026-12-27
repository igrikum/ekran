/**
 * Команды Экрана: drop-message, question, templates, nobubble, list, show, add, set, status, note, link, unlink, archive, move, move-in, restore, confirm, unfragment, query, path, hubs, topic, category, focus, message, begin, finish, fragment.
 * Часть screen.mjs (разрезан 20.12.2026, шаг 6 главного ремонта): точка входа — screen/tools/screen.mjs.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import { promiseInChecklist } from '../memos.mjs';
import { nextMessageNumber, snapshot } from '../safety.mjs';
import { DATA, F, SELF, URL_BASE } from './paths.mjs';
import { asCmd, commands, fail, need, now, plural, read, screenLang, stdin, T, Ts, when, write } from './core.mjs';
import { cleanHue, freeHue, hasTopics, KINDS, OLD_KINDS, STATUS, STATUS_EN, STATUS_RU, templateHints, TEMPLATES, topicList } from './vocab.mjs';
import { allBubbles, answerHow, answersOf, commentFiles, dependsPath, find, freshPlanTldr, HERE_EXCUSE, HERE_FILES, lastOwnMessageAt, listFiles, loadArchive, loadComments, loadGraph, questions, tickPlan } from './graph.mjs';
import { moveTargets } from './release.mjs';
import { loadJobs, noteDropped, qLabel, saveJobs, takeWork } from './hooks.mjs';
import { actionNeeds, chatWords, elsewhereHint, elsewhereNoLink, hasScene, locate, looseSpan, othersWait, othersWaitHint, recentYes, sayWords } from './report.mjs';
import { ironProblems, TITLE_ASK } from './rules.mjs';
import { complaintOf, DEV_HOME, PICTURE, strongClaimBlock } from './obey.mjs';
import { chatIds, claimForSide, EXT_WAIT_WORDS, noteWork, sideChatHow, watchFile } from './chats.mjs';
import { autopilotAfterStep, goalSteps, notifyWaiting } from './plans.mjs';

export const bubblesCommands = {

  /** Убрать сообщение, которое сохранилось по ошибке (не слова пользователя). Только неразобранное; копия данных перед этим делается. */
  'drop-message'({ pos }) {
    const file = path.join(F.messages, `${need(pos[0], 'id сообщения')}.json`);
    const m = read(file, null) ?? fail(`сообщения «${pos[0]}» нет`);
    const why = need(pos.slice(1).join(' ') || undefined, 'почему это не сообщение пользователя');
    if ((m.fragments ?? []).length) fail(`${m.id} уже разобрано на пузыри — его не убираю`);
    snapshot(DATA, { force: true, reason: `перед удалением ${m.id}: ${why}` });
    fs.rmSync(file);
    noteDropped(m); // конец хода не вернёт его из журнала разговора (saveLost)
    console.log(`${m.id} убрано из «Входящих»: ${why}. Копия данных сделана.`);
  },

  /** Сообщению не нужен пузырь (например, «спасибо»): снять требование разобрать его. */
  /**
   * Судьба вопроса, который пользователь обошёл (написал, не ответив): drop — неактуален, уходит совсем;
   * keep — всё ещё нужен: снова встаёт над полем ввода с причиной. Решает Claude, ответив на новое сообщение.
   *   question <пузырь> <id вопроса> keep|drop --why "…"
   */
  question({ pos, opt }) {
    const [id, qid, act] = pos;
    need(id, 'пузырь');
    need(qid, 'id вопроса');
    if (!['keep', 'drop', 'later'].includes(act)) fail(Ts('что сделать с вопросом: keep (всё ещё нужен — показать снова), drop (неактуален — снять) или later (открыт, но ответ пока не нужен: идёт работа над вариантами)', 'what to do with the question: keep (still needed — show again) or drop (no longer relevant — remove)'));
    const why = typeof opt.why === 'string' && opt.why.trim() ? opt.why.trim().replace(/\s+/g, ' ') : fail(Ts('скажи пользователю почему: --why "…" (одной фразой, до 160 знаков)', 'tell the user why: --why "…" (one phrase, up to 160 characters)'));
    if (why.length > 160) fail(Ts(`--why длинное: ${why.length} знаков, можно до 160`, `--why is too long: ${why.length} characters, up to 160 allowed`));
    const file = path.join(F.reports, `${id}.json`);
    const r = read(file, null) ?? fail(Ts(`у пузыря «${id}» нет отчёта`, `bubble "${id}" has no report`));
    const q = (r.blocks ?? []).filter((b) => b.type === 'needs').flatMap((b) => b.items ?? []).find((x) => x.id === qid) ?? fail(Ts(`в отчёте ${id} нет вопроса «${qid}»`, `report ${id} has no question "${qid}"`));
    if (loadComments().some((c) => c.bubbleId === id && c.author === 'user' && answersOf(c).includes(qid))) fail(Ts(`на вопрос ${qid} уже есть ответ — снимать или показывать снова нечего`, `question ${qid} already has an answer — nothing to remove or show again`));
    if (act === 'later') {
      // вопрос открыт, а ответ пока не нужен: чат готовит для него варианты получше (журнал из проекта, 07.12.2026) —
      // конец хода не требует вернуть «ждёт» и не выдумывает ответ в чате
      q.later = { at: now(), why };
    } else if (act === 'drop') {
      q.dropped = { at: now(), why };
      delete q.kept;
    } else {
      q.kept = { at: now(), why };
      delete q.dropped;
    }
    r.updatedAt = now();
    write(file, r);
    console.log(
      act === 'later'
        ? Ts(`${id}/${qid}: вопрос открыт, ответ пока не нужен — ${why}. Готов — поставь пузырю waiting`, `${id}/${qid}: the question stays open, no answer needed yet — ${why}. When ready, set the bubble to waiting`)
        : act === 'drop'
        ? Ts(`${id}/${qid}: вопрос снят — ${why}`, `${id}/${qid}: question removed — ${why}`)
        : Ts(`${id}/${qid}: вопрос снова над полем ввода, с причиной — ${why}`, `${id}/${qid}: the question is back above the input, with the reason — ${why}`),
    );
    // снят последний вопрос, а пузырь «ждёт»: ждать больше нечего, ход за Claude. Раньше пузырь так и висел «ждёт тебя»
    // с текстом снятого вопроса, хотя окошка с вопросом на экране уже не было (пузырь why-new)
    if (act === 'drop') {
      const g = loadGraph();
      const b = g.bubbles.find((x) => x.id === id && !x.archived);
      if (b && b.status === 'waiting' && !b.reminded && !questions(id, loadComments()).open.length) {
        const at = now();
        (b.history ??= []).push({ at, type: 'status', from: 'waiting', to: 'working', by: 'screen', note: T('вопрос снят — ждать нечего', 'the question is removed — nothing to wait for') });
        b.status = 'working';
        takeWork(b, 'working');
        delete b.needs;
        b.updatedAt = g.updatedAt = at;
        write(F.graph, g);
        console.log(Ts(`${id}: вопросов не осталось — пузырь «в работе». Доделай и закончи (finish) или спроси заново.`, `${id}: no questions left — the bubble is "in progress". Finish it or ask again.`));
      }
    }
  },

  // шаблоны отчёта по формам и что обход отчётов советует в них поменять (решение 327)
  templates({ opt }) {
    if (opt.json) return console.log(JSON.stringify({ templates: TEMPLATES, hints: templateHints(loadGraph(), Number(opt.days) || 60) }, null, 2));
    for (const [f, t] of Object.entries(TEMPLATES)) console.log(`${f.padEnd(9)} ${T('начало', 'starts')}: ${t.lead.join(' / ')}${t.need ? T(`; обязательно: ${t.need.join(' / ')}`, `; required: ${t.need.join(' / ')}`) : ''}${t.more.length ? T(`; в «Подробнее»: ${t.more.join(', ')}`, `; into "More": ${t.more.join(', ')}`) : ''}`);
    const h = templateHints(loadGraph(), Number(opt.days) || 60);
    console.log(h.length ? `\n${T('Советы обхода', 'Hints')}:\n${h.map((x) => `  ${x.text}`).join('\n')}` : `\n${T('Советов нет: отчёты лежат по шаблонам.', 'No hints: reports follow the templates.')}`);
  },

  nobubble({ pos }) {
    const file = path.join(F.messages, `${need(pos[0], 'id сообщения')}.json`);
    const m = read(file, null) ?? fail(`сообщения «${pos[0]}» нет`);
    // «Пузырь не нужен» — только для короткой реплики без просьбы: «спасибо», «ок», «понял».
    // Раньше команда принимала что угодно, и Claude дважды отметил так настоящие просьбы («мелочь») — пользователь не нашёл их на экране.
    const text = String(m.text ?? '').trim();
    const asks = /[?？]|сдела|давай|можешь|можно ли|обнов|закро|закры|откро|убер|убра|добав|исправ|почин|поменя|измени|провер|покаж|объясн|расскаж|напиш|найд|посмотр|запус|останов|верн|удал|созда|хочу|нужно|надо |пожалуйста|please|can you|could you|make |fix |add |update|close|open |show /i.test(text);
    if (text.length > 40 || asks)
      fail(`${m.id} — это просьба или вопрос (${text.length} зн.): у неё должен быть пузырь, даже маленький — screen add <id> … --weight 1, затем screen fragment ${m.id} <id> --quote "…". «Пузырь не нужен» — только для короткой реплики без просьбы («спасибо», «ок»). Случайный дубль или обрывок — screen drop-message. Просит «сразу разработчику» — screen feedback "…" --msg ${m.id}.`);
    m.noBubble = need(pos.slice(1).join(' ') || undefined, 'почему пузырь не нужен');
    write(file, m);
    console.log(`${m.id}: пузырь не нужен — ${m.noBubble}`);
  },

  list({ opt }) {
    const g = loadGraph();
    const arch = loadArchive();
    const rows = opt.all ? allBubbles(g, arch) : opt.back ? [...g.bubbles.filter((b) => b.archived), ...arch.bubbles] : g.bubbles.filter((b) => !b.archived);
    for (const b of rows) console.log(`${b.id.padEnd(18)} ${STATUS_RU[b.status].padEnd(18)} ${b.category.padEnd(9)} в${b.weight}  ${b.title}${b.archived ? '  [Изнанка]' : ''}`);
    console.log(`\nвсего: ${rows.length}`);
  },

  show({ pos }) {
    const id = need(pos[0], 'id пузыря');
    const g = loadGraph();
    const b = allBubbles(g).find((x) => x.id === id) ?? fail(`пузыря «${id}» нет`);
    console.log(`${b.id} — ${b.title}\n${b.summary}\nкатегория: ${b.category}${b.sub ? ' / ' + b.sub : ''}, вес ${b.weight}, статус: ${STATUS_RU[b.status]}${b.archived ? `, на Изнанке с ${when(b.archived.at)}${b.archived.reason ? ' («' + b.archived.reason + '»)' : ''}` : ''}`);
    if (b.quote) console.log(`просьба: «${b.quote}»`);
    if (b.needs) console.log(`нужно от пользователя: ${b.needs}`);
    const links = g.links.filter((l) => l.from === id || l.to === id);
    if (b.topic) console.log(`тема: ${g.topics?.find((t) => t.id === b.topic)?.title ?? b.topic}`);
    if (links.length) console.log('связи: ' + links.map((l) => (l.from === id ? `→ ${l.to} (${l.kind})` : `← ${l.from} (${l.kind})`)).join(', '));
    console.log('история:');
    for (const e of b.history ?? []) console.log(`  ${when(e.at)}  ${e.type}${e.to ? ` ${e.from ?? ''}→${e.to}` : ''}${e.by ? ` [${e.by}]` : ''}${e.note ? ` — ${e.note}` : ''}`);
    const r = read(path.join(F.reports, `${id}.json`), null);
    if (r) {
      console.log(`отчёт (${r.form}): ${r.tldr}`);
      // имена частей нужны, чтобы дописать новое на место: {"add": [{"under": "b2", …}]}
      const gist = (bl) => String(bl.title ?? bl.md ?? bl.text ?? bl.now ?? bl.items?.[0]?.text ?? bl.items?.[0]?.caption ?? bl.items?.[0]?.question ?? '').replace(/\s+/g, ' ').slice(0, 70);
      for (const bl of r.blocks) console.log(`  ${bl.under ? '  ↳ ' : ''}${bl.id.padEnd(4)} ${bl.type.padEnd(10)} ${(bl.role ?? '').padEnd(8)}${bl.under ? ` под ${bl.under}  ` : ''}${gist(bl)}`);
    } else console.log('отчёта нет');
    const cs = loadComments().filter((c) => c.bubbleId === id);
    if (cs.length) {
      console.log('комментарии:');
      for (const c of cs) console.log(`  ${c.id}  ${c.author}${c.via ? ' (' + c.via + ')' : ''}${c.blockId ? ' @' + c.blockId : ''}${c.author === 'user' && !c.read ? '  НЕ ПРОЧИТАН' : ''}: ${c.text}${commentFiles(c)}`);
    }
  },

  add({ pos, opt }) {
    if (opt.status === 'done') fail(Ts('пузырь нельзя завести сразу готовым: сначала add, отчёт с проверкой, потом screen status <id> done', 'a bubble cannot be created as done at once: first add, then a report with a check, then screen status <id> done'));
    const id = need(pos[0], 'id пузыря');
    if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) fail(Ts('id — латиницей в нижнем регистре, цифры и дефисы', 'the id is lowercase Latin letters, digits and hyphens'));
    const g = loadGraph();
    // пузырь уже есть — это продолжение старой задачи, а не ошибка (пузырь patch-hunt: 12 отказов «уже есть»): новый не заводим,
    // слова (--quote) кладём в историю, статус меняем, если просили. На Изнанке — сначала restore.
    {
      const old = allBubbles(g).find((b) => b.id === id);
      if (old?.archived) fail(Ts(`пузырь «${id}» уже есть, он на Изнанке: вернуть — screen restore ${id}; новая задача — другой id`, `bubble "${id}" already exists and is on the Underside: bring it back — screen restore ${id}; a new task — another id`));
      if (old) {
        console.log(Ts(`пузырь «${id}» уже есть — продолжаю его, новый не завожу`, `bubble "${id}" already exists — continuing it, not creating a new one`));
        if (opt.status && opt.status !== old.status) commands.status({ pos: [id, opt.status], opt: {} });
        return;
      }
    }
    const category = need(opt.category, '--category');
    if (!g.categories.some((c) => c.id === category)) fail(Ts(`нет категории «${category}». Есть: ${g.categories.map((c) => c.id).join(', ')}`, `no category "${category}". Available: ${g.categories.map((c) => c.id).join(', ')}`));
    const status = opt.status ?? 'new';
    if (!STATUS.includes(status)) fail(Ts(`статус: ${STATUS.join(', ')}`, `status: ${STATUS.join(', ')}`));
    const weight = Number(opt.weight ?? 2);
    if (!(weight >= 1 && weight <= 5)) fail(Ts('--weight от 1 до 5', '--weight is from 1 to 5'));
    const at = now();
    if (String(opt.title ?? '').length > 60) fail(Ts(`название длинное: ${String(opt.title).length} знаков, можно до 60. Два-пять обычных слов: что будет сделано`, `the title is long: ${String(opt.title).length} characters, up to 60 allowed. Two to five ordinary words: what will be done`));
    // название — что будет сделано, а не вопрос (CLAUDE.md сжат до страницы, пузырь main-repair-5); слова пользователя с экрана (--user) — как есть
    if (!opt.user && /[?？]\s*$/.test(String(opt.title ?? ''))) fail(TITLE_ASK());
    { const iron = ironProblems([opt.title, opt.summary, opt.sub].filter((x) => typeof x === 'string')); if (iron.length) fail(iron.join('\n')); }
    const b = { id, title: need(opt.title, '--title'), summary: need(opt.summary, '--summary'), category, ...(opt.sub ? { sub: opt.sub } : {}), status, weight, createdAt: at, updatedAt: at };
    // Тема — о чём задача. Она даёт пузырю место и цвет на графе; у пузыря ровно одна тема.
    if (hasTopics(g)) {
      const topic = typeof opt.topic === 'string' ? opt.topic : fail(Ts(`--topic: о чём задача. Темы: ${topicList(g)}. Три задачи подряд никуда не легли — заведи тему (screen topic add) и скажи пользователю`, `--topic: what the task is about. Topics: ${topicList(g)}. If three tasks in a row did not fit anywhere, create a topic (screen topic add) and tell the user`));
      if (!g.topics.some((t) => t.id === topic)) fail(Ts(`нет темы «${topic}». Темы: ${topicList(g)}`, `no topic "${topic}". Topics: ${topicList(g)}`));
      b.topic = topic;
    } else if (opt.topic) fail(Ts('в проекте ещё нет тем. Завести и разложить пузыри: screen topic init <файл>', 'the project has no topics yet. To create them and sort the bubbles: screen topic init <file>'));
    // --from: задача выросла из другой (доделка, поправка, вопрос по итогам) — связь «продолжение»
    if (typeof opt.from === 'string' && !allBubbles(g).some((x) => x.id === opt.from)) fail(Ts(`--from: пузыря «${opt.from}» нет`, `--from: there is no bubble "${opt.from}"`));
    if (opt.quote) b.quote = opt.quote;
    if (opt.needs) b.needs = opt.needs;
    if (opt.demo) b.demo = true;
    if (opt.parallel) b.parallel = true;
    // «Ждёт тебя» сразу при создании — вопроса с кнопками ещё нет (отчёта нет), на экране была бы голая строка (04.12.2026, журнал проекта)
    if (status === 'waiting' && typeof opt['no-buttons'] !== 'string') fail(Ts(`новый пузырь не может сразу ждать пользователя: вопроса с кнопками ещё нет.\n  Заведи пузырь, допиши в отчёт блок needs и поставь: screen finish ${id} <отчёт> --needs "…"`, `a new bubble cannot wait for the user right away: there is no question with buttons yet.\n  Create the bubble, add a needs block to the report and run: screen finish ${id} <report> --needs "…"`));
    if ((status === 'waiting' || status === 'blocked') && othersWait(b.needs)) fail(othersWaitHint(b.id, b.needs));
    if ((status === 'waiting' || status === 'blocked') && !b.needs) fail(Ts('для статуса waiting / blocked нужен --needs: что именно требуется от пользователя. Ждёт не пользователя, а другую задачу — это не waiting и не blocked: screen link <она> <кого ждёт> depends и статус new; другой чат или генерацию — new --waits "что ждём"', 'status waiting / blocked needs --needs: what exactly is required from the user. If the task waits for another task and not for the user, this is neither waiting nor blocked: screen link <it> <the one it waits for> depends and status new'));
    if (status === 'waiting' && b.needs && !sayWords(b.needs) && actionNeeds(b.needs))
      fail(Ts(`«${b.needs}» — это дело, а не ответ: заведи пузырь со статусом blocked --needs "${b.needs}" — экран покажет красную плашку с кнопкой «Сделал».`, `"${b.needs}" is an action, not an answer: create the bubble as blocked --needs "${b.needs}" — the screen shows the red plate with a "Done" button.`));
    b.history = [{ at, type: 'created', by: opt.user ? 'user' : 'claude' }];
    if (status !== 'new') b.history.push({ at, type: 'status', from: 'new', to: status, by: 'claude' });
    takeWork(b, status);
    g.bubbles.push(b);
    if (typeof opt.from === 'string') g.links.push({ from: id, to: opt.from, kind: 'continues' });
    g.updatedAt = at;
    write(F.graph, g);
    // отдельный чат завёл пузырь — он его и ведёт: ответы пользователя в нём будят этот чат, а не главный (разбор проекта студии, 13.12)
    claimForSide(id, status === 'working');
    if (status === 'working') noteWork(id);
    console.log(Ts(`добавлен пузырь ${id} — ${URL_BASE}/#/b/${id}${typeof opt.from === 'string' ? `, продолжение ${opt.from}` : ''}`, `bubble ${id} added — ${URL_BASE}/#/b/${id}${typeof opt.from === 'string' ? `, continues ${opt.from}` : ''}`));
    // Главный чат завёл крупную задачу и сделал её сам, ни разу не ставя «в работе»: проверка в begin и status её не видела
    // (проект с роликами, 18.12.2026: десяток пузырей весом 2 — add, работа, status waiting; пользователь: «НЕ ЗАБЫВАЙ САЙД ЧАТЫ ЗАПУСКАТЬ!»).
    // Говорим в ту же секунду, когда пузырь заведён.
    {
      const sid = process.env.CLAUDE_CODE_SESSION_ID || '';
      const side = [read(F.chats, [])].flat().some((c) => c?.session === sid);
      if (!side && sid && !opt.viaBegin && b.weight >= 2 && !b.goal && status !== 'idea' && !opt.user && process.env.CLAUDE_CODE_ENTRYPOINT === 'claude-desktop' && process.env.SCREEN_SIDE_RULE !== '0')
        console.log(Ts(`⚠ ${id} — задача весом ${b.weight}: делает её отдельный чат, не этот. Запусти его сейчас, до работы.`, `⚠ ${id} is a task of weight ${b.weight}: a separate chat does it, not this one. Start it now, before the work.`) + '\n' + sideChatHow(id));
    }
  },

  set({ pos, opt }) {
    const g = loadGraph();
    const b = find(g, need(pos[0], 'id пузыря'));
    { const iron = ironProblems(['title', 'summary', 'sub', 'needs'].map((k) => opt[k]).filter((x) => typeof x === 'string')); if (iron.length) fail(iron.join('\n')); }
    if (!opt.user && typeof opt.title === 'string' && /[?？]\s*$/.test(opt.title)) fail(TITLE_ASK());
    // Новый текст «что нужно» у пузыря, который ждёт ответа, — только при открытом вопросе с кнопками:
    // иначе статус не меняется, а на экране вместо карточки остаётся голая строка (04.12.2026, журнал проекта)
    if (typeof opt.needs === 'string' && b.status === 'waiting' && typeof opt['no-buttons'] !== 'string' && !questions(b.id, loadComments()).shown.length)
      fail(Ts(`у ${b.id} нет открытого вопроса с кнопками — одним текстом «ждёт тебя» не бывает.\n  Допиши в отчёт блок needs с вариантами и поставь статус заново: screen finish ${b.id} <отчёт> --needs "…"\n  Ждёшь не ответа, а дела — screen status ${b.id} blocked --needs "что мешает".`, `${b.id} has no open question with buttons — "waiting for you" is never just text.\n  Add a needs block with options to the report and set the status again: screen finish ${b.id} <report> --needs "…"\n  If you wait for an action, not an answer — screen status ${b.id} blocked --needs "what blocks it".`));
    const changed = [];
    for (const k of ['title', 'summary', 'sub', 'quote', 'needs']) {
      if (typeof opt[k] === 'string') {
        b[k] = opt[k];
        changed.push(k);
      }
    }
    if (opt.category) {
      if (!g.categories.some((c) => c.id === opt.category)) fail(`нет категории «${opt.category}»`);
      b.history.push({ at: now(), type: 'note', by: 'claude', note: `Категория: ${b.category} → ${opt.category}` });
      b.category = opt.category;
      changed.push('category');
    }
    // отменить «Разбить на части» (hold-split): пузырь перестаёт кипеть и больше не цель автопилота
    if (opt.unsplit) {
      delete b.splitAsk;
      delete b.autopilot;
      changed.push('unsplit');
    }
    if (typeof opt.topic === 'string') {
      if (!hasTopics(g)) fail('в проекте ещё нет тем. Завести и разложить пузыри: screen topic init <файл>');
      if (!g.topics.some((t) => t.id === opt.topic)) fail(`нет темы «${opt.topic}». Темы: ${topicList(g)}`);
      b.topic = opt.topic;
      changed.push('topic');
    }
    if (opt.weight) {
      const w = Number(opt.weight);
      if (!(w >= 1 && w <= 5)) fail('--weight от 1 до 5');
      b.weight = w;
      changed.push('weight');
    }
    if (opt.parallel) (b.parallel = true), changed.push('parallel');
    if (opt['no-parallel']) delete b.parallel, changed.push('no-parallel');
    if (opt.pin) (b.pinned = true), changed.push('pin');
    if (opt.unpin) delete b.pinned, changed.push('unpin');
    // виджет принятого пузыря живёт, пока пузырь закреплён
    if (b.archived && opt.pin) b.archived.widget = true;
    if (b.archived && opt.unpin) delete b.archived.widget;
    if (!changed.length) fail('нечего менять: укажи --title, --summary, --category, --topic, --sub, --weight, --quote, --needs, --parallel, --no-parallel, --pin или --unpin');
    b.updatedAt = g.updatedAt = now();
    write(F.graph, g);
    console.log(`${b.id}: изменено ${changed.join(', ')}`);
  },

  status({ pos, opt }) {
    const g = loadGraph();
    const b = find(g, need(pos[0], 'id пузыря'));
    const to = need(pos[1], Ts(`статус: ${STATUS.join(', ')}`, `status: ${STATUS.join(', ')}`));
    if (!STATUS.includes(to)) fail(Ts(`статус: ${STATUS.join(', ')}`, `status: ${STATUS.join(', ')}`));
    if (b.archived) fail(Ts(`${b.id} на Изнанке; сначала screen restore ${b.id}`, `${b.id} is on the Underside; first run screen restore ${b.id}`));
    const owner0 = b.workSid;
    const wait0 = b.waitsFor;
    // отдельный чат взял, ждёт ответа или дела по чужому пока пузырю — он его и ведёт (разбор проекта студии, 13.12)
    if (to === 'working' || to === 'waiting' || to === 'blocked') claimForSide(b.id, to === 'working');
    if (to === 'working') noteWork(b.id);
    // Перешёл из «ждёт» в «заблокировано» (или обратно) — прежний вопрос уже не про то: нужен свежий текст.
    // Иначе карточка показывает старый вопрос, и человек не понимает, чего ждём (04.12.2026, журнал проекта).
    if ((to === 'waiting' || to === 'blocked') && to !== b.status && typeof opt.needs !== 'string') delete b.needs;
    if (typeof opt.needs === 'string') b.needs = opt.needs;
    if (to === 'working' || to === 'done') freshPlanTldr(b.id, loadComments());
    // снова ждёт ответа — отметка «ответ пока не нужен» снимается
    if (to === 'waiting') {
      const rf = path.join(F.reports, `${b.id}.json`);
      const rr = read(rf, null);
      const lq = (rr?.blocks ?? []).filter((x) => x.type === 'needs').flatMap((x) => x.items ?? []).filter((q) => q.later);
      if (lq.length) {
        for (const q of lq) delete q.later;
        write(rf, rr);
      }
    }
    // ждём пользователя — значит, «Claude вернётся сам» уже неправда: своё напоминание Claude снимается (пузырь later-hide)
    if ((to === 'waiting' || to === 'blocked') && b.remind?.who === 'claude' && !b.reminded) {
      delete b.remind;
      console.log(Ts(`${b.id}: напоминание «Claude вернётся» снято — теперь задача ждёт пользователя`, `${b.id}: the "Claude returns" reminder is removed — the task now waits for the user`));
    }
    // «Нужно твоё действие», а в подписи «от тебя ничего» — красная метка без дела (пузырь later-quiet, снимок из проекта 07.12.2026)
    if ((to === 'waiting' || to === 'blocked') && /от\s+тебя\s+ничего|ничего\s+не\s+нужно|nothing\s+(is\s+)?needed\s+from\s+you|nothing\s+for\s+you/i.test(String(b.needs ?? '')))
      fail(Ts(`в подписи «${b.needs}» сказано, что от пользователя ничего не нужно, — значит, это не ${to}. Ждёшь внешнего (лимит, очередь, чужую задачу) — статус new с заметкой: screen status ${b.id} new --note "…"; вернуться к сроку — screen remind ${b.id} "<когда>" --claude`, `the label "${b.needs}" says nothing is needed from the user, so this is not ${to}. Waiting for something external (a limit, a queue, another task) — status new with a note: screen status ${b.id} new --note "…"; to come back on a date — screen remind ${b.id} "<when>" --claude`));
    // ждём не пользователя (другой чат, генерацию) — не waiting и не blocked, а new --waits (пузырь journal-v67)
    if ((to === 'waiting' || to === 'blocked') && othersWait(b.needs)) fail(othersWaitHint(b.id, b.needs));
    // второй запрос «да» по той же задаче за час (журнал «да не принято сразу», проект с роликами, 19.12.2026). Новое скачивание или трату
    // всё равно спрашивают — но весь остаток шага одним вопросом и с объяснением, почему не сразу: --again "что упустил".
    if ((to === 'waiting' || to === 'blocked') && chatWords(b.needs) && typeof opt.needs === 'string') {
      const yes = typeof opt.again === 'string' ? null : recentYes(b);
      const hm = (x) => new Date(x).toLocaleTimeString(screenLang() === 'en' ? 'en-GB' : 'ru-RU', { hour: '2-digit', minute: '2-digit' });
      if (yes)
        fail(Ts(
          `по ${b.id} он уже сказал «${yes.quote}» в ${hm(yes.at)} (${yes.id}), а это вторая карточка «да» подряд — она его злит («я же сказал да!», журнал: «да не принято сразу»).\n  Новое его «да» покрывает (тот же файл, та же цена) — не спрашивай, делай.\n  Правда новое скачивание или трата — спроси один раз весь остаток шага (всё, что ещё скачается или спишется) и в вопросе одной фразой скажи, почему не спросил сразу; повтори с --again "что упустил в первый раз".`,
          `on ${b.id} the user already said "${yes.quote}" at ${hm(yes.at)} (${yes.id}), and this is a second "yes" card in a row — it annoys the user ("I already said yes!", log: "yes not taken at once").\n  If the earlier "yes" covers it (same file, same price) — do not ask, do it.\n  If it is really a new download or spend — ask once for the whole rest of the step (everything that will still be downloaded or charged) and say in one phrase why you did not ask at once; repeat with --again "what you missed the first time".`,
        ));
      if (typeof opt.again === 'string') b.history.push({ at: now(), type: 'note', by: 'claude', note: Ts(`второй запрос «да»: ${opt.again}`, `second "yes" request: ${opt.again}`) });
      else console.log(Ts(`  подсказка: спроси весь шаг разом — всё, что он скачает или спишет, вместе с докачкой при первом запуске. Второй запрос «да» по этой задаче за час Экран не пропустит без --again "почему".`, `  hint: ask for the whole step at once — everything it downloads or charges, including what it fetches on the first run. Ekran will not pass a second "yes" request on this task within an hour without --again "why".`));
    }
    // ждём ответа на вопрос из отчёта — подпись «что нужно» и есть этот вопрос: программа берёт её сама (пузырь patch-hunt: 13 отказов «нужен --needs»)
    if (to === 'waiting' && !b.needs) {
      const q0 = questions(b.id, loadComments()).shown[0];
      if (q0) b.needs = qLabel(q0);
    }
    if ((to === 'waiting' || to === 'blocked') && !b.needs) fail(Ts('для waiting / blocked нужен --needs: что именно требуется от пользователя. Ждёт не пользователя, а другую задачу — это не waiting и не blocked: screen link <она> <кого ждёт> depends и статус new; другой чат или генерацию — new --waits "что ждём"', 'waiting / blocked needs --needs: what exactly is required from the user. If the task waits for another task and not for the user, this is neither waiting nor blocked: screen link <it> <the one it waits for> depends and status new'));
    // «Жду тебя» — только с вопросом, на который можно ответить кнопкой (30.11.2026, журнал проекта: вопрос был задан
    // одними словами, и на пузыре стояло «Ход за Claude», хотя Claude ждал человека). Вопрос ставит блок needs в отчёте.
    // Ждёшь не ответа, а дела (файл, оплату, действие вне экрана) — это blocked или --no-buttons "почему".
    if (to === 'waiting' && typeof opt['no-buttons'] !== 'string' && !questions(b.id, loadComments()).shown.length)
      fail(Ts(`у ${b.id} нет открытого вопроса с кнопками, а статус «ждёт пользователя» без него показывает на экране «Ход за Claude».\n  Сначала допиши в отчёт вопрос: {"type": "needs", "items": [{"id": "q-…", "question": "…", "options": ["…", "…"]}]} — и повтори команду.\n  Ждёшь не ответа, а действия (файл, доступ, оплата) — статус blocked. Кнопки точно не нужны — --no-buttons "почему".`, `${b.id} has no open question with buttons, and the status "waiting for the user" without one shows "Claude's move" on the screen.\n  First add a question to the report: {"type": "needs", "items": [{"id": "q-…", "question": "…", "options": ["…", "…"]}]} — and repeat the command.\n  If you wait for an action and not an answer (a file, access, a payment) — use status blocked. If buttons are really not needed — --no-buttons "why".`));
    // «Ждёт ответа» без кнопок, а нужно дело — войти, выбрать аккаунт, установить, оплатить (находка S4 разбора проекта студии:
    // «Войти в Cloudflare» стояло «ждёт тебя» без вопроса; экран звал отвечать, хотя отвечать было не на что). Дело — это blocked.
    if (to === 'waiting' && typeof opt['no-buttons'] === 'string' && !sayWords(b.needs) && actionNeeds(b.needs))
      fail(Ts(`«${b.needs}» — это дело, а не ответ: пользователю нечего выбрать кнопкой, нужно сделать. Поставь screen status ${b.id} blocked --needs "${b.needs}" — экран покажет красную плашку с кнопкой «Сделал». Нужен ответ словами — задай вопрос блоком needs и waiting без --no-buttons.`, `"${b.needs}" is an action, not an answer: there is nothing to pick with a button, something has to be done. Use screen status ${b.id} blocked --needs "${b.needs}" — the screen shows the red plate with a "Done" button. If a worded answer is needed — ask in a needs block and use waiting without --no-buttons.`));
    // «Новая», а в отчёте открыт вопрос с кнопками: экран писал бы «следующая в очереди» над окошком, которое ждёт ответа
    // (пузырь bubble-stress). Ответ прозвучал в чате — запиши его; вопрос не нужен — сними; ответ пока не нужен — later.
    // «В работе» можно: Claude ещё работает, конец хода вернёт «ждёт», если вопрос останется. «Готово» с вопросом можно:
    // работа сделана, а вопрос — про дальнейшее («Годится?», «Берём продолжение?»), и «Принять» стоит рядом.
    if (to === 'new' && b.status !== to) {
      const cs = loadComments();
      const qq = questions(b.id, cs).shown.filter((q) => !q.later);
      if (qq.length) {
        const qList = qq.length > 1 ? 'all' : qq[0].id;
        // его слова уже лежат на экране комментарием — закрыть вопросы им, а не переписывать (как подсказка ниже, журнал проекта 07.12.2026)
        const onScreen = cs.filter((c) => c.bubbleId === b.id && c.author === 'user' && c.via !== 'chat' && !c.answerTo).at(-1);
        const how = onScreen ? `screen comment ${b.id} --from ${onScreen.id} --answer ${qList}` : answerHow(b.id, qList);
        fail(Ts(`у ${b.id} открыт вопрос: ${qq.map((q) => `${q.id} «${q.question}»`).join('; ')}. С ним статус «${STATUS_RU[to]}» — неправда: экран показал бы «следующая в очереди» над вопросом, который ждёт ответа.
  ${onScreen ? `Его ответ на экране (${onScreen.id}) — закрой им` : 'Он ответил в чате — запиши'}: ${how}. Вопрос уже не нужен — screen question ${b.id} ${qq[0].id} drop --why "…". Ответ пока не нужен — screen question ${b.id} ${qq[0].id} later --why "…". Ждёшь ответа — screen status ${b.id} waiting.`, `${b.id} has an open question: ${qq.map((q) => `${q.id} "${q.question}"`).join('; ')}. With it the status "${STATUS_EN[to]}" is not true: the screen would show "next in line" above a question that waits for an answer.
  ${onScreen ? `The user's answer is on the screen (${onScreen.id}) — close it with that` : 'The user answered in the chat — record it'}: ${how}. The question is not needed — screen question ${b.id} ${qq[0].id} drop --why "…". No answer needed yet — screen question ${b.id} ${qq[0].id} later --why "…". Waiting for the answer — screen status ${b.id} waiting.`));
      }
    }
    // «Новая» с заметкой «начну, как только выберешь … в X» (проект studio.example, пузырь site-fresh): задача ждёт другую задачу,
    // а экран знает это только по связи depends. Без неё он писал «Следующая в очереди», и человек не понимал, что делать.
    // Названа задача — связываем сами: экран скажет «ждёт твоего ответа в X» или «возьмусь после X», смотря что там.
    // Ждёшь пользователя, а задачу не назвал — это не «новая»: waiting с вопросом или blocked.
    const linkTo = [];
    if (to === 'new' && typeof opt.note === 'string') {
      const every = allBubbles(g);
      const named = every.filter((x) => x.id !== b.id && x.id.length >= 2 && new RegExp(`(^|[^a-z0-9-])${x.id.replace(/[-]/g, '\\-')}($|[^a-z0-9-])`).test(opt.note));
      for (const x of named) {
        if (x.status === 'done' || x.archived) {
          console.log(Ts(`  ${x.id} уже ${x.archived ? 'на Изнанке' : 'готова'} — ждать её нечего, задача просто в очереди. Заметка про ожидание ${x.id} устарела.`, `  ${x.id} is already ${x.archived ? 'on the Underside' : 'done'} — nothing to wait for, the task is simply queued. The note about waiting for ${x.id} is outdated.`));
          continue;
        }
        if (dependsPath(g, x.id, b.id)) fail(Ts(`${x.id} сама ждёт ${b.id} (связь depends) — ${b.id} не может ждать ${x.id}: получился бы круг, и обе встали бы навсегда. Сними лишнюю связь: screen unlink …`, `${x.id} itself waits for ${b.id} (a depends link) — ${b.id} cannot wait for ${x.id}: it would be a loop and both would stop forever. Remove the extra link: screen unlink …`));
        linkTo.push(x.id);
      }
      // Задачу ставят ждать другую только из-за общих файлов: тот самый замок, из-за которого работа шла по очереди
      // (пузырь parallel-work, 13.12.2026). Связь «ждёт» — когда нужен результат той задачи, а не её файлы.
      if (linkTo.length && HERE_FILES.test(opt.note))
        fail(Ts(`в заметке «${opt.note}» задача ждёт ${linkTo.join(', ')} из-за общих файлов — это не причина ждать: чаты правят общие файлы параллельно, каждый перечитывает кусок перед правкой и коммитит только свои куски. Связь «ждёт» ставится, когда нужен результат той задачи: тогда назови в заметке его, а не файлы.`, `the note "${opt.note}" makes the task wait for ${linkTo.join(', ')} because of shared files — that is no reason to wait: chats edit shared files in parallel, each re-reads the piece before editing and commits only its own pieces. A "waits for" link is for when the result of that task is needed: then name the result in the note, not the files.`));
      const userWait = /жд[уёе]\S*\s+(тво|от\s+тебя)|(как\s+только|когда|пока\s+не)\s+(ты\s+)?(выбер|ответ|одобр|реш|пришл|скаж|дашь|нажм|посмотр)|после\s+(тво|того,?\s+как\s+ты)|waiting\s+for\s+your|(once|until|when)\s+you\s+(choose|answer|approve|decide|send|say|pick|reply)|жд[уёе]\S*\s+(\S+\s+)?(отзыв|одобрени|подтвержден|фидбек|соглас|выбор[ауе]?(?![а-яё])|решени[яе](?![а-яё]))|waiting\s+for\s+(feedback|approval|review|confirmation|a\s+decision|the\s+choice)/i;
      // «ждёт отзывов по версиям сайта» — тоже его (находка S6 разбора проекта студии): «новая» с такой заметкой показывала «в очереди»
      if (!linkTo.length && !named.some((x) => x.status === 'done' || x.archived) && userWait.test(opt.note))
        fail(Ts(`в заметке «${opt.note}» сказано, что задача ждёт пользователя, — тогда это не «новая»: экран написал бы «в очереди». Ждёшь его ответа здесь — вопрос в отчёте и screen status ${b.id} waiting; его дела — blocked --needs "…"; его ответа в другой задаче — назови её id в заметке («… в <id>»), Экран свяжет задачи сам.`, `the note "${opt.note}" says the task waits for the user — then it is not "new": the screen would say "queued". Waiting for an answer here — a question in the report and screen status ${b.id} waiting; for an action — blocked --needs "…"; for the answer in another task — name its id in the note ("… in <id>"), Ekran links the tasks itself.`));
    }
    // Задача ждала пользователя, а её взяли в работу: что от него было нужно, запоминаем. Не доделали за ход — она вернётся
    // в «ждёт тебя» с той же подписью, а не в очередь с цифрой (13.12.2026, rules-clash: разрешение передали из другого
    // чата, чат задачи его не принял, пузырь ушёл в «новая», и просьба к пользователю пропала с экрана).
    if (to === 'working' && (b.status === 'waiting' || b.status === 'blocked') && b.needs) {
      const since = [...(b.history ?? [])].reverse().find((h) => h.type === 'status' && h.to === b.status)?.at ?? b.updatedAt;
      b.held = { status: b.status, needs: b.needs, ...(since ? { since } : {}) };
      // его «да» или «сделал» в чате снимает плашку, только если слова привязаны к пузырю (журнал проекта с роликами, 18.12.2026:
      // плашка «нужно твоё действие» вернулась в конце хода, хотя он уже ответил)
      const t0 = +new Date(since ?? 0) || 0;
      // время пишется с точностью до секунды: слова в ту же секунду, что и «ждёт», — уже после него
      if (b.status === 'blocked' && !(lastOwnMessageAt(b.id) >= t0) && !loadComments().some((c) => c.bubbleId === b.id && c.author === 'user' && +new Date(c.at) >= t0))
        console.log(Ts(`  ${b.id} ждал его действия («${b.needs}»). Он сделал или ответил в чате — привяжи его слова: screen fragment <m-id> ${b.id} --quote "…" (или begin ${b.id} --msg <m-id>). Иначе конец хода вернёт плашку «нужно твоё действие».`, `  ${b.id} was waiting for the user's action ("${b.needs}"). If they did it or answered in the chat, link their words: screen fragment <m-id> ${b.id} --quote "…" (or begin ${b.id} --msg <m-id>). Otherwise the end of the turn brings the "your action is needed" plate back.`));
    } else if (to !== 'working') delete b.held;
    takeWork(b, to);
    // «новая» с заметкой — по справке так помечают ожидание внешнего (очередь генерации, лимит): запоминаем, кто и чего ждёт,
    // чтобы сторож не звал «бери» и не требовал отдельный чат (пузырь side-chat-many, журнал подключённого проекта 14.12: «ждём Venice»)
    // Только ожидание внешнего: --waits "чего ждём" или заметка про ожидание («ждём Venice», «лимит», «очередь генерации»).
    // Раньше любая заметка («отложил, займусь после…») делала задачу «ждёт внешнего» на 6 часов: номер в очереди стоял,
    // а будильник её не трогал (пузырь logic-audit)
    // «жду твоего ответа» — ожидание пользователя, а не внешнего (стресс-тест logic-audit-2)
    const extWhy = typeof opt.waits === 'string' && opt.waits.trim() ? opt.waits : typeof opt.note === 'string' && EXT_WAIT_WORDS.test(opt.note) && !/(^|[^\p{L}])(тво\S*|теб\S*|пользовател\S*|your|you|user)([^\p{L}]|$)/iu.test(opt.note) ? opt.note : null;
    if (to === 'new' && extWhy && !linkTo.length) b.waitsFor = { why: extWhy.trim().slice(0, 160), at: now(), ...(process.env.CLAUDE_CODE_SESSION_ID ? { sid: process.env.CLAUDE_CODE_SESSION_ID } : {}) };
    else delete b.waitsFor;
    // задачу, которую остановил человек, снова взяли (или ей дали другой статус) — отметка «остановил ты» больше не нужна
    if (to !== 'new') delete b.stopped;
    if (to !== 'waiting' && to !== 'blocked') delete b.needs;
    // «без кнопок» — осознанно и с причиной: проверка данных не будет на это ругаться
    if (to === 'waiting' && typeof opt['no-buttons'] === 'string') b.noButtons = opt['no-buttons'];
    else if (to !== 'waiting') delete b.noButtons;
    // цель с шагами готова, только когда готовы все шаги (решение 255)
    if (to === 'done' && b.status !== 'done') {
      const open = goalSteps(g, b.id).filter((x) => x.status !== 'done');
      if (open.length) fail(Ts(`${b.id} — цель: сначала шаги (${open.map((x) => x.id).join(', ')}). Цель закрывается последней`, `${b.id} is a goal: the steps come first (${open.map((x) => x.id).join(', ')}). The goal is closed last`));
    }
    const at = now();
    // тот же статус с новой подписью «что нужно» — подпись меняется и пишется в историю (журнал из проекта, 06.12.2026: раньше команда отвечала «уже» и подпись на графе оставалась старой)
    if (b.status === to && !opt.note && typeof opt.needs === 'string') opt = { ...opt, note: T(`нужно: ${opt.needs}`, `needed: ${opt.needs}`) };
    // то же с новым «чего ждём»: задача уже «новая», а ждёт теперь другого — записываем (раньше «уже «новая»» и старая подпись, 19.12.2026)
    if (b.status === to && !opt.note && typeof opt.waits === 'string' && opt.waits.trim()) opt = { ...opt, note: T(`ждём: ${opt.waits.trim()}`, `waiting for: ${opt.waits.trim()}`) };
    if (b.status === to && !opt.note) {
      // задачу «в работе» берёт другой чат — теперь она его: конец хода прежнего чата её не тронет
      if (to === 'working' && process.env.CLAUDE_CODE_SESSION_ID && owner0 !== process.env.CLAUDE_CODE_SESSION_ID) {
        takeWork(b, to);
        b.updatedAt = g.updatedAt = now();
        write(F.graph, g);
      }
      return console.log(Ts(`${b.id} уже «${STATUS_RU[to]}»`, `${b.id} is already "${STATUS_EN[to]}"`));
    }
    // «Готово» — это проверено, а не обещано: нужен отчёт с блоком «что проверено и как».
    // Исключения: простой ответ на вопрос (форма answer) и явное --unverified "почему" — причина попадёт в историю.
    let unverified = '';
    // урок закрывается без блока проверки: проверять в нём нечего
    if (to === 'done' && b.status !== 'done' && !b.lesson) {
      const r = read(path.join(F.reports, `${b.id}.json`), null);
      const proof = r?.blocks?.some((x) => x.type === 'checklist' && /провер|verif|check/i.test(x.title ?? '') && x.items?.some((i) => i.done));
      if (typeof opt.unverified === 'string') unverified = opt.unverified;
      else if (!r) fail(Ts(`у ${b.id} нет отчёта. Сначала: screen report ${b.id} <файл>. Если отчёт не нужен: --unverified "почему"`, `${b.id} has no report. First: screen report ${b.id} <file>. If no report is needed: --unverified "why"`));
      else if (r.form !== 'answer' && !proof)
        fail(Ts(`в отчёте ${b.id} нет блока проверки. Добавь checklist с заголовком «Что проверено и как» и хотя бы одним сделанным пунктом — или поставь статус с --unverified "почему"`, `the report of ${b.id} has no check block. Add a checklist titled "What was checked and how" with at least one done item — or set the status with --unverified "why"`));
      // памятка check-before-done (решение 330): «наверно», «должно работать» — это обещание, а не проверка
      const promise = !unverified && r ? promiseInChecklist(r.blocks) : null;
      if (promise)
        fail(Ts(`в «Что проверено» пункт отмечен сделанным, но в нём обещание, а не результат: «${promise.slice(0, 120)}». Запусти проверку сейчас и запиши, что она показала (памятка ekran:check-before-done). Не проверить — пункт done: false.`, `a "What was checked" item is marked done but holds a promise, not a result: "${promise.slice(0, 120)}". Run the check now and write what it showed (memo ekran:check-before-done). Cannot check — make the item done: false.`));
      // правило 4 — объяснять рисунком: готовая задача весом 2+ без единой картинки не закрывается (обход 07.12.2026 нашёл десятки таких)
      if (!unverified && r && r.form !== 'answer' && (b.weight ?? 1) >= 2 && typeof opt['no-picture'] !== 'string' && (r.blocks ?? []).length >= 2 && !(r.blocks ?? []).some((x) => PICTURE.has(x.type)))
        fail(Ts(`в отчёте ${b.id} нет рисунка: объясняй картинкой — блок art (свой рисунок кодом), play, piece или галерея. Правда не нужен — --no-picture "почему"`, `the report of ${b.id} has no picture: explain with one — an art block (your own drawing in code), play, piece or a gallery. If it really is not needed — --no-picture "why"`));
      if (typeof opt['no-picture'] === 'string') b.noPicture = String(opt['no-picture']).slice(0, 160);
      // Разбор promises-audit (пузырь honest-done): на «опять» Claude 8 раз латал одно место за минуту-две, и ошибка
      // возвращалась в другом виде. Повторная жалоба закрывается только с частью «почему прошлая починка не удержала»,
      // а правка самой программы — ещё и с пробой из этого случая в самопроверке.
      const cp = complaintOf(b);
      if (cp.again && r && r.form !== 'answer' && typeof opt['first-time'] !== 'string') {
        const why = (r.blocks ?? []).some((x) => /не удержал|почему (?:снова|опять)|прошл\S* починк|didn.t hold|why again|previous fix/i.test(`${x.title ?? ''} ${x.ask ?? ''}`));
        if (!why)
          fail(Ts(`${b.id}: это повторная жалоба («опять», «снова»). Перед «готово» допиши часть с заголовком «Почему прошлая починка не удержала»: что чинили раньше и почему ошибка вернулась. Прошлой починки не было — --first-time "почему"`, `${b.id}: this is a repeat complaint ("again", "still"). Before "done", add a part titled "Why the previous fix did not hold": what was fixed before and why the mistake came back. There was no previous fix — --first-time "why"`));
        const probe = (r.blocks ?? []).some((x) => x.type === 'checklist' && (x.items ?? []).some((i) => i?.done && /проб|самопровер|selftest|probe|stress|стресс/i.test(String(i.text ?? ''))));
        if (DEV_HOME && !probe)
          fail(Ts(`${b.id}: повторная жалоба на программу — нужна проба из этого случая в самопроверке. Допиши пункт проверки: какая проба повторяет его случай и что она прошла (а без починки падала)`, `${b.id}: a repeat complaint about the program — this case needs a probe in the self-test. Add a check item: which probe repeats the case and that it passes (and failed without the fix)`));
      }
      if (typeof opt['first-time'] === 'string') b.firstTime = String(opt['first-time']).slice(0, 160);
      if (typeof opt.note === 'string') {
        const why = strongClaimBlock(opt.note, r?.blocks, cp.projects.length ? { reach: { state: 'here', projects: cp.projects, seen: [] } } : null);
        if (why) fail(Ts(`--note говорит больше, чем проверено: ${why}`, `--note claims more than was checked: ${why}`));
      }
      // Жалоба пришла из проекта: «готово» здесь — это «починено здесь». «Дошло до тебя» — только screen reached
      // после выпуска и проверки в том проекте.
      if (cp.projects.length) b.reach = { state: 'here', projects: cp.projects, at, seen: [] };
      else delete b.reach;
    }
    b.history.push({ at, type: b.status === to ? 'note' : 'status', ...(b.status === to ? {} : { from: b.status, to }), by: 'claude', ...(typeof opt.note === 'string' || unverified ? { note: [typeof opt.note === 'string' ? opt.note : '', unverified ? `${T('без проверки', 'unverified')}: ${unverified}` : ''].filter(Boolean).join('; ') } : {}) });
    const wasStatus = b.status;
    b.status = to;
    // цель отложили в Копилку — её незакрытые шаги туда же, автопилот гаснет; взяли из Копилки — шаги возвращаются.
    // Так же делает кнопка на экране; раньше команда оставляла шаги в очереди (обзор 30.11)
    const kids = g.bubbles.filter((x) => x.goal === b.id && !x.archived);
    if (kids.length && to === 'idea' && wasStatus !== 'idea') {
      if (b.autopilot?.on) b.autopilot.on = false;
      for (const st of kids.filter((x) => x.status !== 'done' && x.status !== 'idea')) {
        (st.history ??= []).push({ at, type: 'status', from: st.status, to: 'idea', by: 'claude', note: T('отложена цель', 'goal parked') });
        st.status = 'idea';
        delete st.needs;
      }
    } else if (kids.length && wasStatus === 'idea' && to !== 'idea') {
      for (const st of kids.filter((x) => x.status === 'idea' && ['отложена цель', 'goal parked'].includes((x.history ?? []).at(-1)?.note))) {
        (st.history ??= []).push({ at, type: 'status', from: 'idea', to: 'new', by: 'claude', note: T('цель снова в работе', 'goal is active again') });
        st.status = 'new';
      }
    }
    for (const x of linkTo) {
      if (!g.links.some((l) => l.from === b.id && l.to === x && l.kind === 'depends')) g.links = [...g.links.filter((l) => !(l.from === b.id && l.to === x)), { from: b.id, to: x, kind: 'depends' }];
      console.log(Ts(`  связал: ${b.id} ждёт ${x} (depends) — экран скажет, что там нужно, а в очередь задача встанет, когда ${x} закончат`, `  linked: ${b.id} waits for ${x} (depends) — the screen says what is needed there, and the task joins the queue once ${x} is finished`));
    }
    b.updatedAt = g.updatedAt = at;
    write(F.graph, g);
    const r = fs.existsSync(path.join(F.reports, `${b.id}.json`));
    if (to === 'waiting' || to === 'blocked') notifyWaiting(b);
    const stepDone = b.goal && (to === 'done' || to === 'idea') ? b.goal : null;
    // «готово» отмечает шаги плана само — и у finish, и у status … done из отдельного чата (logic-audit-4)
    if (to === 'done') tickPlan(b.id, opt);
    // задача готова — проверять её генерации незачем: иначе сторож будил чат к закрытой задаче (пузырь job-watch-read)
    if (to === 'done') {
      const jobs = loadJobs();
      const left = Object.fromEntries(Object.entries(jobs).filter(([, j]) => j?.bubble !== b.id));
      if (Object.keys(left).length !== Object.keys(jobs).length) saveJobs(left);
    }
    console.log(Ts(`${b.id}: ${STATUS_RU[to]}${to === 'done' && !r ? '\n⚠ у готового пузыря нет отчёта — напиши: screen report ' + b.id + ' <файл>' : ''}`, `${b.id}: ${STATUS_EN[to]}${to === 'done' && !r ? '\n⚠ the done bubble has no report — write one: screen report ' + b.id + ' <file>' : ''}`));
    // «Нужно действие», а действие — сказать слово («напиши «да, запускай»»): это вопрос (решение 350, пузырь action-plate).
    // Не отказ: бывает и смешанное (««да» в чате и вход в Cloudflare»). Экран и так даст кнопку с этими словами.
    const sayW = to === 'blocked' ? sayWords(b.needs) : null;
    // «в чате» из отдельного чата: разрешение даёт человек в том чате, который будет делать, — пересказ главного чата не годится
    // ни защите Claude, ни самому отдельному чату (проект студии, 13.12: человека гоняли между экраном и двумя чатами)
    if ((to === 'blocked' || to === 'waiting') && chatWords(b.needs)) {
      const me = [read(F.chats, [])].flat().find((c) => c?.session && c.session === (process.env.CLAUDE_CODE_SESSION_ID || ''));
      if (me) console.log(Ts(`  подсказка: ты отдельный чат, а человек пишет в главный чат и на экран — сюда он не ходит. Приготовь запуск целиком (готовая команда, входы, цена) и пошли главному чату (SendMessage, номер главного — в начале твоего разговора): он спросит «да» у себя, запустит и пришлёт тебе результат. Подпись: «да» в главном чате: что и почём.`, `  hint: you are a separate chat, and the person writes to the main chat and the screen — not here. Prepare the run in full (a ready command, inputs, price) and send it to the main chat (SendMessage, the main chat's id is at the start of your conversation): it asks for "yes" there, runs it and sends you the result. Label: "yes" in the main chat: what and how much.`));
    }
    if (sayW) console.log(Ts(`  подсказка: от пользователя нужно только сказать «${sayW}» — это вопрос, а не дело. Лучше waiting с кнопками: блок needs {"question": "…", "options": ["${sayW}", "Не сейчас"]} и screen status ${b.id} waiting. На экране у красной плашки и так будет кнопка «${sayW}».`, `  hint: the user only needs to say "${sayW}" — that is a question, not an action. Better: waiting with buttons — a needs block {"question": "…", "options": ["${sayW}", "Not now"]} and screen status ${b.id} waiting. The red plate on the screen gets a "${sayW}" button anyway.`));
    // просишь сделать что-то в терминале, на вкладке или в другом чате — без ссылки человек это место не найдёт (logic-audit-4).
    // Подсказка, не отказ: смотрим подпись, открытые вопросы и то, что дописано последним
    if (to === 'waiting' || to === 'blocked') {
      const rr = read(path.join(F.reports, `${b.id}.json`), null);
      const last = rr?.log?.at(-1);
      const fresh = new Set([...(last?.added ?? []), ...(last?.changed ?? [])]);
      const qs = questions(b.id, loadComments()).open;
      const texts = [b.needs, ...qs.flatMap((q) => [q.question, q.hint]), ...(rr?.blocks ?? []).filter((x) => fresh.has(x.id)).map((x) => x.md ?? x.text ?? '')];
      if (elsewhereNoLink(texts)) console.log(elsewhereHint());
    }
    // пузырь больше не ждёт, а вопрос в нём открыт: значит, ответ прозвучал в чате и ещё не записан
    if (to !== 'waiting' && to !== 'blocked') {
      const cs = loadComments();
      // его слова уже лежат на экране комментарием — закрыть вопросы им, а не переписывать их в новый комментарий.
      // Такой комментарий уводит вопросы из-под поля ввода («обойдены»), но открытыми они остаются — их тоже называем.
      const onScreen = cs.filter((c) => c.bubbleId === b.id && c.author === 'user' && c.via !== 'chat' && !c.answerTo).at(-1);
      const qq = questions(b.id, cs);
      const hang = (onScreen ? qq.open : qq.shown).filter((q) => !q.later);
      const qList = hang.length > 1 ? 'all' : hang[0]?.id;
      const how = onScreen ? `screen comment ${b.id} --from ${onScreen.id} --answer ${qList}` : answerHow(b.id, qList);
      if (hang.length) console.log(Ts(`⚠ в пузыре остался открытый вопрос: ${hang.map((q) => `${q.id} «${q.question}»`).join('; ')}. ${onScreen ? `Его ответ на экране (${onScreen.id}) — закрой им` : 'Пользователь ответил в чате — запиши его слова'}: ${how}. Иначе окошко с вопросом останется на экране.`, `⚠ the bubble still has an open question: ${hang.map((q) => `${q.id} "${q.question}"`).join('; ')}. ${onScreen ? `The user's answer is on the screen (${onScreen.id}) — close it with that` : "The user answered in the chat — record the user's words"}: ${how}. Otherwise the question box will stay on the screen.`));
    }
    // Крупная задача — свой отдельный чат: главный чат раздаёт и проверяет (04.12.2026, журнал проекта: один чат
    // вёл пять крупных пузырей сам, правило не сработало). Говорим это в ту же секунду, когда главный чат берёт крупную.
    if (to === 'working' && b.weight >= 2 && !b.goal && process.env.CLAUDE_CODE_ENTRYPOINT === 'claude-desktop' && process.env.SCREEN_SIDE_RULE !== '0') {
      const sid = process.env.CLAUDE_CODE_SESSION_ID ?? '';
      const chats = [read(F.chats, [])].flat();
      // Задачу ведёт отдельный чат: этот чат и есть он, он уже записан на пузырь или только что запущен (attached.sidechats.json)
      const inSide = chats.some((c) => (sid && c?.session === sid) || chatIds(c).includes(b.id)) || [read(F.sidechats, [])].flat().some((c) => c?.bubble === b.id);
      // этот же чат отложил её до внешнего и теперь продолжает — он её и ведёт (пузырь side-chat-many)
      if (!inSide && !(sid && wait0?.sid === sid) && !b.history?.some((h) => h.type === 'note' && /^(делаю в главном чате|doing it in the main chat)/.test(h.note ?? ''))) {
        console.log(Ts(`⚠ ${b.id} — задача весом ${b.weight}: её ведёт отдельный чат, а этот только раздаёт и проверяет.`, `⚠ ${b.id} is a task of weight ${b.weight}: a separate chat runs it; this one only hands out and checks.`) + '\n' + sideChatHow(b.id));
      }
    }
    // идея без сценки: на карточке будет только пузырь (пузыри art-mech и idea-pics, 13.12.2026)
    if (to === 'idea' && !hasScene(b.id)) console.log(Ts(`  у идеи нет сценки — в этом же ходе положи первой частью отчёта живую сценку (play) из деталей набора: образец /kit/example.html`, `  the idea has no scene — in this same turn put a live scene (play) from the kit parts as the first part of the report: sample /kit/example.html`));
    // «готово» у жалобы из проекта — пока только «починено здесь» (пузырь honest-done)
    if (to === 'done' && b.reach?.state === 'here')
      console.log(Ts(`  ${b.id}: жалоба из проекта (${b.reach.projects.join(', ')}) — на экране «починено здесь, у тебя ещё нет». «Дошло до тебя» — после выпуска и проверки в том проекте: screen reached ${b.id} --in "${b.reach.projects[0]}" "что увидел там". Слов «точно», «стабильно», «во всех проектах» до этого не пиши.`, `  ${b.id}: a complaint from a project (${b.reach.projects.join(', ')}) — the screen says "fixed here, not yours yet". "Reached you" — after a release and a check in that project: screen reached ${b.id} --in "${b.reach.projects[0]}" "what you saw there". No "surely", "stable", "in all projects" until then.`));
    if (stepDone) autopilotAfterStep(stepDone);
  },

  note({ pos }) {
    const g = loadGraph();
    const b = find(g, need(pos[0], 'id пузыря'));
    const at = now();
    b.history.push({ at, type: 'note', by: 'claude', note: need(pos[1], 'текст заметки') });
    b.updatedAt = g.updatedAt = at;
    write(F.graph, g);
    console.log(`${b.id}: заметка записана`);
  },

  link({ pos, opt }) {
    const g = loadGraph();
    const [from, to, kind] = [need(pos[0], 'откуда'), need(pos[1], 'куда'), need(pos[2], Ts(`вид: ${KINDS.join(', ')}`, `kind: ${KINDS.join(', ')}`))];
    if (!KINDS.includes(kind)) fail(Ts(`вид связи: ${KINDS.join(', ')}`, `link kind: ${KINDS.join(', ')}`));
    const every = allBubbles(g);
    for (const id of [from, to]) if (!every.some((b) => b.id === id)) fail(Ts(`пузыря «${id}» нет`, `there is no bubble "${id}"`));
    if (from === to) fail(Ts('связь с самим собой', 'a link to itself'));
    if (hasTopics(g) && OLD_KINDS.includes(kind)) fail(Ts(`связей «${kind}» в проекте с темами нет: они ничего не делали. Задача выросла из другой — continues (от новой к старой). Одна ждёт другую — depends. О чём задача — это тема: screen set <id> --topic`, `a project with topics has no "${kind}" links: they did nothing. A task grew out of another — continues (from the new one to the old one). One waits for another — depends. What a task is about is its topic: screen set <id> --topic`));
    if (kind === 'continues') {
      // продолжение идёт от новой задачи к той, из которой она выросла: так цепочка «с чего началось» читается однозначно
      const at = (id) => +new Date(every.find((b) => b.id === id).createdAt || 0);
      if (at(from) < at(to)) fail(Ts(`продолжение идёт от новой задачи к старой: ${to} создан позже, чем ${from}. Поменяй местами: screen link ${to} ${from} continues`, `a continuation goes from the new task to the old one: ${to} was created later than ${from}. Swap them: screen link ${to} ${from} continues`));
    }
    // круг «A ждёт B, B ждёт A» вешает очередь: обе ждут друг друга, и Claude не берёт ни одну (пузырь bubble-stress)
    if (kind === 'depends' && dependsPath(g, to, from)) fail(Ts(`${to} уже ждёт ${from} (по цепочке depends) — ${from} не может ждать ${to}: получился бы круг, и задачи встали бы навсегда. Какая из них правда первая? Лишнюю связь сними: screen unlink …`, `${to} already waits for ${from} (along the depends chain) — ${from} cannot wait for ${to}: it would make a loop and the tasks would stop forever. Which one really comes first? Remove the extra link: screen unlink …`));
    let ex = g.links.find((l) => l.from === from && l.to === to);
    if (ex) ex.kind = kind;
    else g.links.push((ex = { from, to, kind }));
    // --guess: связь я додумал, пользователь её не называл. На экране она со знаком вопроса, пока он не скажет «да».
    // Повторная команда без --guess — подтверждение: знак вопроса снимается.
    delete ex.disputed;
    if (opt.guess) ex.guess = typeof opt.guess === 'string' ? opt.guess : true;
    else delete ex.guess;
    g.updatedAt = now();
    write(F.graph, g);
    console.log(Ts(`связь ${from} → ${to} (${kind})${ex.guess ? ' — додумана, со знаком вопроса' : ''}`, `link ${from} → ${to} (${kind})${ex.guess ? ' — a guess, with a question mark' : ''}`));
  },
  unlink({ pos }) {
    const g = loadGraph();
    const n = g.links.length;
    g.links = g.links.filter((l) => !(l.from === pos[0] && l.to === pos[1]));
    if (g.links.length === n) fail('такой связи нет');
    g.updatedAt = now();
    write(F.graph, g);
    console.log('связь убрана');
  },

  archive({ pos, opt }) {
    const g = loadGraph();
    const b = find(g, need(pos[0], 'id пузыря'));
    if (b.archived) return console.log(`${b.id} уже на Изнанке`);
    const at = now();
    const by = opt.user ? 'user' : 'claude';
    // цель (решение 257): готовую — только когда готовы шаги; незаконченную (отмена) — вместе со всеми шагами
    const kids = g.bubbles.filter((x) => x.goal === b.id && !x.archived);
    if (b.status === 'done' && kids.some((x) => x.status !== 'done' && x.status !== 'idea')) fail(`${b.id} — цель: сначала шаги (${kids.filter((x) => x.status !== 'done').map((x) => x.id).join(', ')})`);
    const why = b.status === 'done' ? T('принята цель', 'goal accepted') : T('убрана цель', 'goal removed');
    for (const st of kids) {
      st.archived = { at, by, reason: why };
      st.history.push({ at, type: 'archived', by, note: why });
    }
    if (b.autopilot?.on) b.autopilot.on = false;
    b.archived = { at, by, ...(typeof opt.reason === 'string' ? { reason: opt.reason } : {}), ...(b.pinned ? { widget: true } : {}) };
    b.history.push({ at, type: 'archived', by, ...(typeof opt.reason === 'string' ? { note: opt.reason } : {}) });
    // подпись «что нужно» остаётся: вернут с Изнанки — пузырь снова скажет, чего ждёт (пузырь bubble-stress: возвращённый «ждёт» был без слов)
    b.updatedAt = g.updatedAt = at;
    if (g.focus?.id === b.id) g.focus = null;
    write(F.graph, g);
    console.log(`${b.id}: убран на Изнанку${kids.length ? ` вместе с ${kids.length} ${plural(kids.length, 'шагом', 'шагами', 'шагами')}` : ''}${opt.reason ? '' : '\n⚠ причина не указана (--reason): пользователю будет непонятно, почему пузырь исчез'}`);
    if (b.goal) autopilotAfterStep(b.goal);
  },

  /**
   * Перенос пузыря в Экран другого проекта: пузырь, отчёт, его картинки и комментарии.
   * Здесь пузырь уходит на Изнанку с пометкой, куда переехал (замечание из подключённого проекта, 05.12.2026:
   * переносили руками — add, report, копия картинок, — и история оставалась на старом месте).
   * Запись в чужие данные делает сам Экран того проекта (move-in): тот же порядок записи и та же защита от двух команд разом.
   */
  move({ pos, opt }) {
    const id = need(pos[0], T('id пузыря', 'bubble id'));
    if (typeof opt.to !== 'string' || !opt.to.trim()) fail(Ts(`куда перенести: --to <проект>. Проекты: ${moveTargets().map((t) => `«${t.title}»`).join(', ') || 'нет подключённых'}`, `where to move it: --to <project>. Projects: ${moveTargets().map((t) => `"${t.title}"`).join(', ') || 'none attached'}`));
    const g = loadGraph();
    const b = find(g, id);
    if (b.archived) fail(Ts(`${id} на Изнанке; сначала ${asCmd('screen restore')} ${id}`, `${id} is on the Underside; first ${asCmd('screen restore')} ${id}`));
    const kids = g.bubbles.filter((x) => x.goal === id && !x.archived);
    if (kids.length) fail(Ts(`${id} — цель с шагами (${kids.map((x) => x.id).join(', ')}): переноси шаги по одному или убери их`, `${id} is a goal with steps (${kids.map((x) => x.id).join(', ')}): move the steps one by one or remove them`));
    const want = opt.to.trim().toLowerCase();
    const all = moveTargets();
    const t = all.find((x) => x.name.toLowerCase() === want || x.title.toLowerCase() === want) ?? (all.filter((x) => x.title.toLowerCase().includes(want)).length === 1 ? all.find((x) => x.title.toLowerCase().includes(want)) : null);
    if (!t) fail(Ts(`проекта «${opt.to}» нет. Есть: ${all.map((x) => `«${x.title}» (${x.name})`).join(', ')}`, `there is no project "${opt.to}". There are: ${all.map((x) => `"${x.title}" (${x.name})`).join(', ')}`));
    const report = read(path.join(F.reports, `${id}.json`), null);
    const comments = loadComments().filter((c) => c.bubbleId === id);
    // картинки и ролики: любая строка в пузыре, отчёте и комментариях, которая называет файл из media
    const files = new Set();
    const walk = (v) => {
      if (typeof v === 'string') {
        const rel = v.replace(/^\/?media\//, '').split(/[?#]/)[0];
        if (rel && !rel.includes('..') && !path.isAbsolute(rel) && rel.length < 400) {
          const abs = path.join(F.media, rel);
          try {
            if (fs.statSync(abs).isFile()) files.add(rel);
          } catch {
            /* не файл */
          }
        }
      } else if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') Object.values(v).forEach(walk);
    };
    walk(b);
    walk(report);
    walk(comments);
    const topic = (g.topics ?? []).find((x) => x.id === b.topic);
    const pkg = { from: { title: g.project?.name ?? '', id }, topicTitle: topic?.title ?? null, bubble: b, report, comments, media: [...files].map((rel) => ({ rel, abs: path.join(F.media, rel) })) };
    const tmp = path.join(os.tmpdir(), `ekran-move-${process.pid}-${Date.now()}.json`);
    fs.writeFileSync(tmp, JSON.stringify(pkg));
    const args = [SELF, 'move-in', tmp];
    for (const k of ['as', 'topic', 'category']) if (typeof opt[k] === 'string') args.push(`--${k}`, opt[k]);
    const r = spawnSync(process.execPath, args, { encoding: 'utf8', env: { ...process.env, SCREEN_DATA: t.data, SCREEN_OFF: '1', SCREEN_PORT: String(t.port ?? '') } });
    fs.rmSync(tmp, { force: true });
    const said = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
    if (r.status !== 0) fail(Ts(`не перенесён — в «${t.title}» ничего не записано, здесь всё как было:\n${said}`, `not moved — nothing was written in "${t.title}", everything here is as it was:\n${said}`));
    const newId = /→ ([a-z0-9-]+)/.exec(said)?.[1] ?? id;
    console.log(said);
    commands.archive({ pos: [id], opt: { reason: Ts(`перенесён в проект «${t.title}» (${newId})`, `moved to the project "${t.title}" (${newId})`) } });
  },

  /** Вторая половина move: работает уже в данных проекта, куда переносим (SCREEN_DATA). Руками не вызывается. */
  'move-in'({ pos, opt }) {
    const pkg = read(need(pos[0], T('файл переноса', 'move file')), null);
    if (!pkg?.bubble) fail(T('файл переноса пустой', 'the move file is empty'));
    const g = loadGraph();
    const newId = typeof opt.as === 'string' ? opt.as : pkg.bubble.id;
    if (!/^[a-z0-9][a-z0-9-]*$/.test(newId)) fail(Ts('id — латиницей в нижнем регистре, цифры и дефисы', 'id — lowercase Latin letters, digits and hyphens'));
    if (allBubbles(g).some((x) => x.id === newId)) fail(Ts(`пузырь «${newId}» там уже есть — дай новое имя: --as <id>`, `the bubble "${newId}" is already there — give a new name: --as <id>`));
    const problems = [];
    let category = pkg.bubble.category;
    if (!g.categories.some((c) => c.id === category)) {
      if (typeof opt.category === 'string' && g.categories.some((c) => c.id === opt.category)) category = opt.category;
      else problems.push(Ts(`категории «${category}» там нет — укажи --category: ${g.categories.map((c) => c.id).join(', ')}`, `there is no category "${category}" there — give --category: ${g.categories.map((c) => c.id).join(', ')}`));
    }
    let topic;
    const topics = g.topics ?? [];
    if (topics.length) {
      const byWord = (w) => topics.find((x) => x.id === w || (x.title && x.title.toLowerCase() === String(w).toLowerCase()));
      topic = (typeof opt.topic === 'string' ? byWord(opt.topic) : null) ?? (pkg.topicTitle ? byWord(pkg.topicTitle) : null);
      if (!topic) problems.push(Ts(`о чём задача там: --topic, темы: ${topics.map((x) => `${x.id}${x.title ? ` «${x.title}»` : ''}`).join(', ')}`, `what the task is about there: --topic, topics: ${topics.map((x) => `${x.id}${x.title ? ` "${x.title}"` : ''}`).join(', ')}`));
    }
    const copies = [];
    for (const m of pkg.media ?? []) {
      const dest = path.join(F.media, m.rel);
      if (!fs.existsSync(m.abs)) problems.push(Ts(`нет файла ${m.abs}`, `no file ${m.abs}`));
      else if (fs.existsSync(dest)) {
        if (!fs.readFileSync(dest).equals(fs.readFileSync(m.abs))) problems.push(Ts(`там уже есть другой файл media/${m.rel}`, `there is already a different file media/${m.rel} there`));
      } else copies.push([m.abs, dest]);
    }
    if (problems.length) fail(problems.join('\n'));
    for (const [from, to] of copies) {
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(from, to);
    }
    const at = now();
    const b = { ...pkg.bubble, id: newId, category, updatedAt: at };
    for (const k of ['goal', 'step', 'pinned', 'parallel', 'autopilot', 'alarm', 'demo', 'reminded', 'archived']) delete b[k];
    if (topic) b.topic = topic.id;
    else delete b.topic;
    if (b.status === 'working') b.status = 'new';
    b.history = [...(b.history ?? []), { at, type: 'note', by: 'claude', note: Ts(`перенесён из проекта «${pkg.from.title}» (${pkg.from.id})`, `moved from the project "${pkg.from.title}" (${pkg.from.id})`) }];
    if (pkg.report) write(path.join(F.reports, `${newId}.json`), { ...pkg.report, bubbleId: newId });
    if (pkg.comments?.length) {
      const all = loadComments();
      const have = new Set(all.map((c) => c.id));
      for (const c of pkg.comments) if (!have.has(c.id)) all.push({ ...c, bubbleId: newId });
      write(F.comments, all);
    }
    g.bubbles.push(b);
    g.updatedAt = at;
    write(F.graph, g);
    console.log(Ts(`перенесён в «${g.project?.name ?? ''}»: ${pkg.from.id} → ${newId} (отчёт: ${pkg.report ? 'да' : 'нет'}, файлов: ${pkg.media?.length ?? 0}, комментариев: ${pkg.comments?.length ?? 0})`, `moved to "${g.project?.name ?? ''}": ${pkg.from.id} → ${newId} (report: ${pkg.report ? 'yes' : 'no'}, files: ${pkg.media?.length ?? 0}, comments: ${pkg.comments?.length ?? 0})`));
  },

  restore({ pos }) {
    const id = need(pos[0], 'id пузыря');
    const g = loadGraph();
    const arch = loadArchive();
    let b = g.bubbles.find((x) => x.id === id);
    const at = now();
    let moved = false;
    if (!b) {
      const i = arch.bubbles.findIndex((x) => x.id === id);
      if (i < 0) fail(`пузыря «${id}» нет ни в графе, ни в archive.json`);
      [b] = arch.bubbles.splice(i, 1);
      delete b.compacted;
      g.bubbles.push(b);
      moved = true;
    }
    if (!b.archived) {
      if (moved) (write(F.graph, g), write(F.archive, arch));
      return console.log(`${id} и так на лицевой стороне`);
    }
    // Кнопка на экране и команда делают одно и то же (обзор 30.11: команда возвращала цель без шагов).
    // Шаги, ушедшие на Изнанку вместе с целью, возвращаются вместе с ней (решение 257).
    const gone = b.archived;
    let backSteps = 0;
    for (const st of g.bubbles.filter((x) => x.goal === b.id && x.archived?.at === gone.at && /цель$/.test(x.archived?.reason ?? ''))) {
      delete st.archived;
      (st.history ??= []).push({ at, type: 'restored', by: 'claude', note: T('вернули цель', 'goal restored') });
      backSteps++;
    }
    delete b.archived;
    b.history.push({ at, type: 'restored', by: 'claude' });
    // готовая возвращается готовой (пузырь logic-audit): «Вернуть» значит «покажи снова», а не «делай заново».
    // Раньше она сразу вставала «в работе», и Claude будили «просит взяться». Доделать — кнопкой «Доделать».
    // «ждёт тебя» без слов, чего ждём (убран раньше, когда подпись стиралась): берём её из открытого вопроса, а нет вопроса — ждать нечего, задача в очередь
    if ((b.status === 'waiting' || b.status === 'blocked') && !b.needs) {
      const q0 = questions(b.id, loadComments()).shown.find((q) => !q.later);
      if (q0 && b.status === 'waiting') b.needs = qLabel(q0);
      else {
        b.history.push({ at, type: 'status', from: b.status, to: 'new', by: 'screen', note: T('вернулся с Изнанки, а чего ждать от тебя — не записано: в очередь', 'back from the Underside with nothing recorded to wait for: back to the queue') });
        b.status = 'new';
        delete b.noButtons;
      }
    }
    b.updatedAt = g.updatedAt = at;
    // порядок важен: оборвись запись между файлами, пузырь окажется в обоих, а не ни в одном
    write(F.graph, g);
    if (moved) write(F.archive, arch);
    console.log(`${id}: возвращён с Изнанки, статус «${STATUS_RU[b.status]}»${backSteps ? ` — вместе с ${backSteps} ${plural(backSteps, 'шагом', 'шагами', 'шагами')}` : ''}`);
  },

  /* ───────────── «знаю» и «догадался» ───────────── */

  /** Снять знак вопроса: пользователь подтвердил (или я выяснил точно). */
  confirm({ pos }) {
    const what = need(pos[0], 'что подтверждаем: fragment <id сообщения> <пузырь> | link <откуда> <куда>');
    if (what === 'link') {
      const g = loadGraph();
      const l = g.links.find((x) => x.from === pos[1] && x.to === pos[2]) ?? fail(`связи ${pos[1]} → ${pos[2]} нет`);
      delete l.guess;
      delete l.disputed;
      g.updatedAt = now();
      write(F.graph, g);
      return console.log(`связь ${l.from} → ${l.to}: знак вопроса снят`);
    }
    if (what !== 'fragment') fail('confirm fragment <id сообщения> <пузырь> | confirm link <откуда> <куда>');
    const file = path.join(F.messages, `${need(pos[1], 'id сообщения')}.json`);
    const m = read(file, null) ?? fail(`сообщения «${pos[1]}» нет`);
    const hit = m.fragments.filter((f) => f.bubble === need(pos[2], 'id пузыря') && (f.guess || f.disputed));
    if (!hit.length) return console.log(`в ${m.id} нет догадок про ${pos[2]}`);
    for (const f of hit) {
      delete f.guess;
      delete f.disputed;
    }
    write(file, m);
    console.log(`${m.id}: знак вопроса снят с ${hit.length} фрагм. → ${pos[2]}`);
  },

  /** Убрать неверную привязку куска текста к пузырю. Текст сообщения не меняется. */
  unfragment({ pos, opt }) {
    const file = path.join(F.messages, `${need(pos[0], 'id сообщения')}.json`);
    const m = read(file, null) ?? fail(`сообщения «${pos[0]}» нет`);
    const bubble = need(pos[1], 'id пузыря');
    const starts = typeof opt.quote === 'string' ? opt.quote : null;
    const keep = m.fragments.filter((f) => !(f.bubble === bubble && (!starts || (f.quote ?? f.from ?? '').startsWith(starts))));
    const n = m.fragments.length - keep.length;
    if (!n) fail(`в ${m.id} нет фрагментов → ${bubble}${starts ? `, начинающихся с «${starts}»` : ''}`);
    m.fragments = keep;
    write(file, m);
    console.log(`${m.id}: убрано фрагментов → ${bubble}: ${n}`);
  },

  /* ───────────── вопрос к графу ───────────── */

  /** Найти пузыри по словам и отдать короткую справку: итог, статус, что ждёт, соседи. */
  query({ pos, opt }) {
    const q = need(pos.join(' ').trim() || undefined, 'слова вопроса: screen query "палитра героев"');
    const g = loadGraph();
    const every = allBubbles(g);
    const stem = (w) => (w.length > 5 ? w.slice(0, Math.max(4, w.length - 2)) : w);
    const words = [...new Set(q.toLowerCase().split(/[^a-zа-яё0-9]+/i).filter((w) => w.length > 2).map(stem))];
    if (!words.length) fail('в вопросе нет слов длиннее двух букв');
    const frags = new Map();
    for (const f of listFiles(F.messages)) for (const fr of read(f, { fragments: [] }).fragments ?? []) frags.set(fr.bubble, `${frags.get(fr.bubble) ?? ''} ${fr.quote ?? `${fr.from} ${fr.to}`}`);
    const scored = [];
    for (const b of every) {
      const r = read(path.join(F.reports, `${b.id}.json`), null);
      const fields = [
        [b.title, 6],
        [b.id, 5],
        [b.summary, 3],
        [r?.tldr ?? '', 3],
        [b.quote ?? '', 2],
        [b.needs ?? '', 2],
        [frags.get(b.id) ?? '', 1],
        [r ? JSON.stringify(r.blocks) : '', 1],
      ].map(([text, w]) => [String(text).toLowerCase(), w]);
      let score = 0;
      let matched = 0;
      for (const w of words) {
        let best = 0;
        for (const [text, weight] of fields) if (text.includes(w)) best = Math.max(best, weight);
        if (best) matched++;
        score += best;
      }
      if (matched) scored.push({ b, r, score: score * (matched / words.length) });
    }
    scored.sort((a, b) => b.score - a.score || +new Date(b.b.updatedAt) - +new Date(a.b.updatedAt));
    const top = scored.slice(0, Math.max(1, parseInt(opt.n, 10) || 5));
    if (!top.length) return console.log(`по словам «${q}» ничего не найдено. Попробуй другие слова или: screen list --all`);
    const title = (id) => every.find((x) => x.id === id)?.title ?? id;
    for (const { b, r } of top) {
      const near = g.links
        .filter((l) => l.from === b.id || l.to === b.id)
        .map((l) => `${l.from === b.id ? '→' : '←'} ${l.from === b.id ? l.to : l.from} «${title(l.from === b.id ? l.to : l.from)}» (${l.kind}${l.guess ? ', догадка' : ''})`);
      console.log(
        [
          `${b.id} — ${b.title}  [${STATUS_RU[b.status]}${b.archived ? ', на Изнанке' : ''}], ${when(b.updatedAt)}`,
          `  итог: ${r?.tldr ?? b.summary}`,
          b.needs ? `  ждёт пользователя: ${b.needs}` : null,
          near.length ? `  связи: ${near.slice(0, 6).join('; ')}` : null,
        ]
          .filter(Boolean)
          .join('\n'),
      );
    }
    if (scored.length > top.length) console.log(`\nещё совпадений: ${scored.length - top.length} (--n ${scored.length})`);
  },

  /** Кратчайшая цепочка связей между двумя пузырями. */
  path({ pos }) {
    const g = loadGraph();
    const every = allBubbles(g);
    const [a, z] = [need(pos[0], 'откуда'), need(pos[1], 'куда')];
    for (const id of [a, z]) if (!every.some((b) => b.id === id)) fail(`пузыря «${id}» нет`);
    const prev = new Map([[a, null]]);
    const queue = [a];
    while (queue.length && !prev.has(z)) {
      const cur = queue.shift();
      for (const l of g.links) {
        const nx = l.from === cur ? l.to : l.to === cur ? l.from : null;
        if (nx && !prev.has(nx)) {
          prev.set(nx, { id: cur, kind: l.kind });
          queue.push(nx);
        }
      }
    }
    if (!prev.has(z)) return console.log(`${a} и ${z} не связаны`);
    const chain = [];
    for (let id = z; id; id = prev.get(id)?.id) chain.unshift(id);
    console.log(chain.map((id) => `${id} «${every.find((b) => b.id === id).title}»`).join('\n  ↓ '));
  },

  /** Самые связанные пузыри — вокруг чего всё крутится. */
  hubs({ opt }) {
    const g = loadGraph();
    const deg = new Map();
    for (const l of g.links) for (const id of [l.from, l.to]) deg.set(id, (deg.get(id) ?? 0) + 1);
    const every = allBubbles(g);
    const rows = [...deg.entries()].sort((a, b) => b[1] - a[1]).slice(0, Math.max(1, parseInt(opt.n, 10) || 8));
    if (!rows.length) return console.log('связей пока нет');
    for (const [id, n] of rows) {
      const b = every.find((x) => x.id === id);
      console.log(`${String(n).padStart(3)} связей  ${id.padEnd(18)} ${b?.title ?? ''}${b?.archived ? '  [Изнанка]' : ''}`);
    }
  },

  /** Темы проекта: о чём задачи. Тема даёт пузырю место и цвет на графе. */
  topic({ pos, opt }) {
    const g = loadGraph();
    const arch = loadArchive();
    const every = [...g.bubbles, ...arch.bubbles.filter((x) => !g.bubbles.some((b) => b.id === x.id))];
    const save = () => {
      g.updatedAt = now();
      write(F.graph, g);
      if (arch.bubbles.length) write(F.archive, arch);
    };
    const sub = pos[0];
    if (!sub || sub === 'list') {
      if (!hasTopics(g)) return console.log('Тем в проекте ещё нет: пузыри делятся по виду работы.\nЗавести темы и разложить пузыри: screen topic init <файл>  (файл: {"topics": [{"id": "…", "title": "…", "about": "…", "ids": ["пузырь", …]}]})');
      for (const t of g.topics) console.log(`${t.id.padEnd(12)} ${t.title}  (${every.filter((b) => b.topic === t.id).length})${t.about ? ' — ' + t.about : ''}`);
      const loose = every.filter((b) => !b.topic);
      if (loose.length) console.log(`без темы (${loose.length}): ${loose.map((b) => b.id).join(', ')} — screen set <id> --topic <тема>`);
      return;
    }
    if (sub === 'init') {
      if (hasTopics(g) && !opt.again) fail('темы уже заведены. Добавить тему — screen topic add; переложить пузырь — screen set <id> --topic. Разложить всё заново: --again');
      const spec = read(need(pos[1], 'файл с темами'), null) ?? fail(`файл «${pos[1]}» не читается`);
      const list = Array.isArray(spec.topics) && spec.topics.length ? spec.topics : fail('в файле нужен список topics');
      const where = new Map();
      const topics = [];
      for (const t of list) {
        if (!t || !/^[a-z0-9][a-z0-9-]*$/.test(t.id ?? '')) fail(`id темы — латиницей в нижнем регистре: «${t?.id}»`);
        if (topics.some((x) => x.id === t.id)) fail(`тема «${t.id}» повторяется`);
        if (!t.title) fail(`у темы «${t.id}» нет названия (title)`);
        const topic = { id: t.id, title: String(t.title), ...(t.titleEn ? { titleEn: String(t.titleEn) } : {}), hue: Number.isFinite(+t.hue) && t.hue != null ? cleanHue(+t.hue) : freeHue({ topics }), ...(t.about ? { about: String(t.about) } : {}) };
        topics.push(topic);
        for (const id of t.ids ?? []) {
          if (!every.some((b) => b.id === id)) fail(`тема «${t.id}»: пузыря «${id}» нет`);
          if (where.has(id)) fail(`пузырь «${id}» стоит в двух темах: ${where.get(id)} и ${t.id}. У пузыря одна тема`);
          where.set(id, t.id);
        }
      }
      const rest = every.filter((b) => !where.has(b.id));
      if (rest.length && typeof opt.rest !== 'string') fail(`без темы остались (${rest.length}): ${rest.map((b) => b.id).join(', ')}. Добавь их в файл или укажи --rest <тема>`);
      if (typeof opt.rest === 'string' && !topics.some((t) => t.id === opt.rest)) fail(`--rest: темы «${opt.rest}» в файле нет`);
      g.topics = topics;
      for (const b of every) b.topic = where.get(b.id) ?? opt.rest;
      // старые связи «часть» и «связано» становятся «продолжением»: от новой задачи к старой
      const at = (id) => +new Date(every.find((b) => b.id === id)?.createdAt || 0);
      const seen = new Set(g.links.filter((l) => l.kind === 'continues').map((l) => [l.from, l.to].sort().join('|')));
      let turned = 0;
      let dropped = 0;
      g.links = g.links.filter((l) => {
        if (!OLD_KINDS.includes(l.kind)) return true;
        const key = [l.from, l.to].sort().join('|');
        if (seen.has(key)) return dropped++, false;
        seen.add(key);
        if (at(l.from) < at(l.to)) [l.from, l.to] = [l.to, l.from];
        l.kind = 'continues';
        turned++;
        return true;
      });
      save();
      return console.log(`темы заведены: ${topics.length}; пузырей разложено: ${every.length}; связей «часть» и «связано» стало «продолжением»: ${turned}${dropped ? `, повторов убрано: ${dropped}` : ''}`);
    }
    if (!hasTopics(g)) fail('тем ещё нет: screen topic init <файл>');
    const id = need(pos[1], 'id темы');
    if (sub === 'add') {
      if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) fail('id темы — латиницей в нижнем регистре, цифры и дефисы');
      if (g.topics.some((t) => t.id === id)) fail(`тема «${id}» уже есть`);
      const t = { id, title: need(opt.title, '--title'), ...(typeof opt['title-en'] === 'string' ? { titleEn: opt['title-en'] } : {}), hue: opt.hue != null ? cleanHue(Number(opt.hue)) : freeHue(g), ...(typeof opt.about === 'string' ? { about: opt.about } : {}) };
      if (!Number.isFinite(t.hue)) fail('--hue: число от 0 до 360');
      g.topics.push(t);
      save();
      return console.log(`тема ${t.id} «${t.title}» заведена, оттенок ${t.hue}. Скажи о новой теме пользователю`);
    }
    const t = g.topics.find((x) => x.id === id) ?? fail(`темы «${id}» нет. Темы: ${topicList(g)}`);
    if (sub === 'set') {
      if (typeof opt.title === 'string') t.title = opt.title;
      if (typeof opt['title-en'] === 'string') t.titleEn = opt['title-en'];
      if (typeof opt.about === 'string') t.about = opt.about;
      if (opt.hue != null) {
        const h = Number(opt.hue);
        if (!Number.isFinite(h) || h < 0 || h > 360) fail('--hue: число от 0 до 360');
        t.hue = cleanHue(h);
      }
      save();
      return console.log(`тема ${t.id} «${t.title}»: оттенок ${t.hue}`);
    }
    if (sub === 'drop') {
      const n = every.filter((b) => b.topic === id).length;
      if (n) fail(`в теме «${t.title}» ещё ${n} пузырей: сначала переложи их (screen set <id> --topic <тема>)`);
      g.topics = g.topics.filter((x) => x.id !== id);
      save();
      return console.log(`тема ${id} убрана`);
    }
    fail('screen topic [list] | init <файл> | add <id> --title … | set <id> [--title … --hue … --about …] | drop <id>');
  },

  category({ pos, opt }) {
    const g = loadGraph();
    if (pos[0] === 'hue') {
      // Цвет темы — оттенок 0–360. Жёлто-оливковая полоса (58–125) на экране выглядит грязно, поэтому её не даём.
      const c = g.categories.find((x) => x.id === need(pos[1], 'id темы')) ?? fail(`темы «${pos[1]}» нет`);
      let h = Number(need(pos[2], 'оттенок 0–360'));
      if (!Number.isFinite(h) || h < 0 || h > 360) fail('оттенок — число от 0 до 360');
      const asked = h;
      h = cleanHue(h);
      c.hue = Math.round(h);
      g.updatedAt = now();
      write(F.graph, g);
      return console.log(`тема ${c.id} «${c.title}»: оттенок ${c.hue}${asked !== h ? ` (просили ${asked}: оливковая полоса сдвинута)` : ''}`);
    }
    if (pos[0] !== 'rename') {
      for (const c of g.categories) console.log(`${c.id.padEnd(10)} ${c.title}  (${allBubbles(g).filter((b) => b.category === c.id).length})`);
      return;
    }
    const [from, to] = [need(pos[1], 'старый id'), need(pos[2], 'новый id')];
    const c = g.categories.find((x) => x.id === from) ?? fail(`категории «${from}» нет`);
    if (from !== to && g.categories.some((x) => x.id === to)) fail(`категория «${to}» уже есть`);
    const arch = loadArchive();
    let n = 0;
    for (const b of [...g.bubbles, ...arch.bubbles]) if (b.category === from) (b.category = to), n++;
    c.id = to;
    if (typeof opt.title === 'string') c.title = opt.title;
    if (typeof opt['title-en'] === 'string') c.titleEn = opt['title-en'];
    g.updatedAt = now();
    write(F.graph, g);
    if (arch.bubbles.length) write(F.archive, arch);
    console.log(`категория ${from} → ${to} «${c.title}»: пузырей перенесено ${n}`);
  },

  focus({ pos }) {
    const g = loadGraph();
    const id = need(pos[0], 'id пузыря или none');
    g.focus = id === 'none' ? null : { id: find(g, id).id, at: now() };
    g.updatedAt = now();
    write(F.graph, g);
    console.log(id === 'none' ? Ts('фокус снят', 'focus removed') : Ts(`фокус дня: ${id}`, `focus of the day: ${id}`));
  },

  message({ pos, opt }) {
    const src = need(pos[0], 'файл с текстом или «-» для ввода');
    const text = (src === '-' ? stdin() : fs.readFileSync(path.resolve(src), 'utf8')).replace(/\r\n/g, '\n').replace(/^\n+|\s+$/g, '');
    if (!text) fail('пустой текст сообщения');
    const all = listFiles(F.messages);
    const prev = all.length ? read(all[all.length - 1], null) : null;
    if (prev?.text === text && Date.now() - +new Date(prev.at) < 10 * 60 * 1000) {
      if (typeof opt.attach === 'string' && !prev.attachments) {
        prev.attachments = [{ kind: 'image', note: opt.attach }];
        write(all[all.length - 1], prev);
      }
      return console.log(prev.id); // хук уже сохранил это сообщение
    }
    const n = nextMessageNumber(DATA);
    const id = `m-${String(n).padStart(3, '0')}`;
    const m = { id, at: now(), source: opt.source === 'text' ? 'text' : 'voice', text };
    if (typeof opt.attach === 'string') m.attachments = [{ kind: 'image', note: opt.attach }];
    m.fragments = [];
    write(path.join(F.messages, `${id}.json`), m);
    console.log(id);
  },

  /** Начать задачу одной командой (замер лимитов 01.12.2026: каждый отдельный шаг перечитывает весь разговор):
      пузырь (если его ещё нет) + слова пользователя к нему + «в работе» + фокус. */
  begin({ pos, opt }) {
    const id = need(pos[0], Ts('id пузыря', 'bubble id'));
    if (!allBubbles(loadGraph()).some((b) => b.id === id)) commands.add({ pos: [id], opt: { ...opt, viaBegin: true } });
    if (typeof opt.msg === 'string') {
      const m = read(path.join(F.messages, `${opt.msg}.json`), null) ?? fail(Ts(`сообщения «${opt.msg}» нет`, `there is no message "${opt.msg}"`));
      commands.fragment({ pos: [opt.msg, id], opt: { quote: typeof opt.frag === 'string' ? opt.frag : m.text, ...(opt.guess ? { guess: opt.guess } : {}), ...(typeof opt.same === 'string' ? { same: opt.same } : {}) } });
    } else {
      // --msg забыт, а в этом ходу пришло ровно одно неразобранное сообщение — оно и есть просьба: привязать его целиком
      // (пузырь patch-hunt: конец хода ≈37 раз останавливал чат «сообщения не разобраны» после begin без --msg)
      const turnAt = +new Date(watchFile().turn ?? 0);
      const loose = turnAt
        ? listFiles(F.messages).map((f) => read(f, null)).filter((m) => m?.auto && !m.noBubble && !(m.fragments ?? []).length && +new Date(m.at) >= turnAt - 60e3)
        : [];
      if (loose.length === 1) {
        commands.fragment({ pos: [loose[0].id, id], opt: { quote: loose[0].text } });
        console.log(Ts(`  (слова ${loose[0].id} привязаны целиком: в нём несколько просьб — screen unfragment ${loose[0].id} ${id} и привяжи по частям)`, `  (the words of ${loose[0].id} are linked whole: if it holds several requests — screen unfragment ${loose[0].id} ${id} and link by parts)`));
      }
    }
    // Правило пользователя (11.12.2026, «миллион раз просил, чтобы Экран сам знал, когда создавать подчаты»): работу от веса 2
    // главный чат отдаёт отдельному чату, а не тянет всё сам. Было только текстом в правилах — и забывалось во всех проектах.
    // Отдельный чат (записан в attached.chats.json) берёт свою задачу как обычно; делать здесь — только с --here "почему".
    {
      const sid = process.env.CLAUDE_CODE_SESSION_ID || '';
      const side = [read(F.chats, [])].flat().some((c) => c?.session === sid);
      const b = allBubbles(loadGraph()).find((x) => x.id === id);
      const desk = process.env.CLAUDE_CODE_ENTRYPOINT === 'claude-desktop';
      // задачу уже вёл этот чат и отложил до внешнего (генерация идёт у него фоном) — он её и продолжает (пузырь side-chat-many)
      const mineAlready = !!b && (b.waitsFor?.sid === sid || Object.values(loadJobs()).some((j) => j?.bubble === id && j?.sid === sid));
      if (!opt.idle && desk && sid && !side && !mineAlready && (b?.weight ?? 1) >= 2 && typeof opt.here !== 'string' && process.env.SCREEN_SIDE_RULE !== '0') {
        fail(
          Ts(
            `пузырь ${id} заведён, слова привязаны, но в работу здесь не взят: задача весом ${b?.weight} — её ведёт отдельный чат (правило пользователя: главный чат не тянет всё сам).`,
            `bubble ${id} is created and the words are attached, but it is not taken into work here: a task of weight ${b?.weight} goes to a separate chat (the user's rule: the main chat does not carry everything itself).`,
          ) + '\n' + sideChatHow(id),
        );
      }
      // «дело на пару минут» и «да дано здесь» — главные отговорки, которыми главный чат проекта с роликами брал крупное себе (18–19.12.2026).
      // Пара минут при весе 2+ — неправда про вес; платное «да» теперь пишут в главном чате, а делает работу отдельный чат.
      if (typeof opt.here === 'string' && desk && !side && (b?.weight ?? 1) >= 2 && process.env.SCREEN_SIDE_RULE !== '0' && HERE_EXCUSE.test(opt.here))
        fail(Ts(`--here «${opt.here}» — не причина: задача весом ${b?.weight}. Правда мелочь — поправь вес (screen set ${id} --weight 1), это будет видно на экране. Платный запуск — тоже не причина: отдельный чат готовит запуск, «да» человек пишет здесь, запускаешь ты.`, `--here "${opt.here}" is not a reason: the task has weight ${b?.weight}. If it is really small, fix the weight (screen set ${id} --weight 1) so the screen shows it. A paid run is no reason either: the separate chat prepares it, the person types "yes" here, you run it.`) + '\n' + sideChatHow(id));
      // «правит те же файлы» — замок, из-за которого работа шла по очереди (пузырь parallel-work): общие файлы чаты правят параллельно
      if (typeof opt.here === 'string' && desk && !side && (b?.weight ?? 1) >= 2 && process.env.SCREEN_SIDE_RULE !== '0' && HERE_FILES.test(opt.here))
        fail(Ts(`--here «${opt.here}» — не причина: общие файлы чаты правят параллельно. Каждый перечитывает кусок перед правкой и коммитит только свои куски. Задаче весом ${b?.weight} нужен отдельный чат.`, `--here "${opt.here}" is not a reason: chats edit shared files in parallel. Each one re-reads the piece before editing and commits only its own pieces. A task of weight ${b?.weight} needs a separate chat.`) + '\n' + sideChatHow(id));
      if (typeof opt.here === 'string') commands.note?.({ pos: [id, Ts(`делаю в главном чате: ${opt.here}`, `doing it in the main chat: ${opt.here}`)], opt: {} });
    }
    if (!opt.idle) commands.status({ pos: [id, 'working'], opt: {} });
    // фокус дня — задача главного чата. Отдельный чат свой пузырь знает и так (attached.chats.json): его begin общий фокус
    // не перехватывает, иначе помощники и строка главного чата уезжают на чужой пузырь (пузырь why-new)
    const sideSid = process.env.CLAUDE_CODE_SESSION_ID || '';
    if (!(sideSid && [read(F.chats, [])].flat().some((c) => c?.session === sideSid && chatIds(c).includes(id)))) commands.focus({ pos: [id] });
    // Памятка (решение 330): нужную подбирает Экран, а не память Claude — у Superpowers это окрик «есть 1% — обязан»
    if (!opt.idle) commands.memo({ pos: [id], opt: { auto: true } });
  },

  /** Закончить задачу одной командой: отчёт + статус (готово, или ждёт с --needs) + проверка данных. */
  finish({ pos, opt }) {
    const id = need(pos[0], Ts('id пузыря', 'bubble id'));
    if (pos[1]) commands.report({ pos: [id, pos[1]], opt });
    const to = typeof opt.needs === 'string' ? 'waiting' : opt.blocked ? 'blocked' : 'done';
    // «готово» при неотмеченном плане отмечает его сам status (tickPlan): так же и у отдельного чата, который закрывает status … done
    const needs = typeof opt.needs === 'string' ? opt.needs : typeof opt.blocked === 'string' ? opt.blocked : undefined;
    commands.status({ pos: [id, to], opt: { ...(opt.note ? { note: opt.note } : {}), ...(needs ? { needs } : {}), ...(opt.unverified ? { unverified: opt.unverified } : {}), ...(opt['no-picture'] ? { 'no-picture': opt['no-picture'] } : {}), ...(typeof opt['plan-left'] === 'string' ? { 'plan-left': opt['plan-left'] } : {}), ...(opt['plan-done'] ? { 'plan-done': opt['plan-done'] } : {}), ...(typeof opt.again === 'string' ? { again: opt.again } : {}) } });
    commands.check({ opt: { brief: true } });
  },

  fragment({ pos, opt }) {
    const mid = need(pos[0], 'id сообщения');
    const bubble = need(pos[1], 'id пузыря');
    const file = path.join(F.messages, `${mid}.json`);
    const m = read(file, null) ?? fail(Ts(`сообщения «${mid}» нет`, `there is no message "${mid}"`));
    const g = loadGraph();
    if (!allBubbles(g).some((b) => b.id === bubble)) fail(Ts(`пузыря «${bubble}» нет — сначала screen add`, `there is no bubble "${bubble}" — first run screen add`));
    const fr = typeof opt.quote === 'string' ? { bubble, quote: opt.quote } : { bubble, from: need(opt.from, '--quote или --from и --to'), to: need(opt.to, '--to') };
    let span = locate(m.text, fr);
    // не совпало буква в букву — ищем без оглядки на кавычки, тире, ё и пробелы и берём его собственное написание
    if (!span && fr.quote) {
      const ls = looseSpan(m.text, fr.quote);
      if (ls) {
        fr.quote = m.text.slice(ls[0], ls[1]);
        span = locate(m.text, fr);
      }
    } else if (!span && fr.from && fr.to) {
      const a = looseSpan(m.text, fr.from);
      const b = a && looseSpan(m.text.slice(a[0]), fr.to);
      if (a && b) {
        fr.from = m.text.slice(a[0], a[1]);
        fr.to = m.text.slice(a[0] + b[0], a[0] + b[1]);
        span = locate(m.text, fr);
      }
    }
    if (!span) {
      const probe = (fr.quote ?? fr.from).slice(0, 12);
      const near = m.text.indexOf(probe);
      fail(Ts(`фрагмент не найден в тексте ${mid}: таких слов в сообщении нет (кавычки, тире, ё и пробелы программа прощает).${near >= 0 ? ` Похожее место: «${m.text.slice(near, near + 70)}…»` : ''}`, `the fragment is not found in the text of ${mid}: the message has no such words (quotes, dashes, ё and spaces are forgiven).${near >= 0 ? ` A similar place: "${m.text.slice(near, near + 70)}…"` : ''}`));
    }
    // Новая просьба в пузырь, который ведёт отдельный чат (журнал «задача в чужой пузырь», проект с роликами, 19.12.2026): он прислал в главный чат
    // «Set up this project to use fal's API…» — главный чат привязал это к пузырю звука фильма, которым занят отдельный чат, и он:
    // «это отдельная задача, другой пузырь». Продолжение там — короткий ответ («да»), ответ на вопрос или слова с выделенным
    // элементом этого пузыря; длинное новое сообщение без этого — своя задача. Правда продолжение — --same "почему".
    {
      const me = process.env.CLAUDE_CODE_SESSION_ID || '';
      const lead = [read(F.chats, [])].flat().find((c) => c?.session && chatIds(c).includes(bubble));
      const picked = (m.attachments ?? []).some((a) => /выделен|selected/i.test(String(a?.note ?? ''))) || /<!--\s*reply\b/.test(m.text) || !!m.reply;
      const quote = m.text.slice(span[0], span[1]);
      if (lead && lead.session !== me && (!m.sid || m.sid !== lead.session) && !picked && quote.replace(/\s+/g, ' ').trim().length >= 60 && typeof opt.same !== 'string') {
        const t = String(lead.title ?? '').replace(/^отдельный чат:\s*/, '');
        fail(Ts(
          `${mid} — новое сообщение (без выделенного элемента и не ответ на вопрос), а пузырь ${bubble} ведёт отдельный чат${t ? ` «${t}»` : ''}. Новая просьба — свой пузырь: screen add <id> --title … --from ${bubble}, потом screen fragment ${mid} <id> --quote "…" (журнал: «задача в чужой пузырь»). Правда продолжение его задачи — повтори с --same "почему".`,
          `${mid} is a new message (no selected element and not an answer to a question), and bubble ${bubble} is led by a separate chat${t ? ` "${t}"` : ''}. A new request gets its own bubble: screen add <id> --title … --from ${bubble}, then screen fragment ${mid} <id> --quote "…" (log: "task in another's bubble"). If it really continues that task — repeat with --same "why".`,
        ));
      }
      if (typeof opt.same === 'string') fr.same = opt.same;
    }
    const over = m.fragments.map((f) => locate(m.text, f)).some((s) => s && s[0] < span[1] && span[0] < s[1]);
    // --guess: к какому пузырю относится кусок, я додумал (например, короткое «да» без видимого вопроса)
    if (opt.guess) fr.guess = typeof opt.guess === 'string' ? opt.guess : true;
    m.fragments.push(fr);
    delete m.noBubble; // у сообщения появился пузырь — пометка «пузырь не нужен» больше не правда
    m.fragments.sort((a, b) => locate(m.text, a)[0] - locate(m.text, b)[0]);
    write(file, m);
    const covered = m.fragments.map((f) => locate(m.text, f)).reduce((n, s) => n + s[1] - s[0], 0);
    console.log(Ts(`${mid}: фрагмент → ${bubble} (${span[1] - span[0]} зн.). Разобрано ~${Math.min(100, Math.round((covered / m.text.length) * 100))}% текста${fr.guess ? ' — привязка додумана, со знаком вопроса' : ''}${over ? '\n⚠ фрагмент пересекается с другим' : ''}`, `${mid}: fragment → ${bubble} (${span[1] - span[0]} chars). Sorted ~${Math.min(100, Math.round((covered / m.text.length) * 100))}% of the text${fr.guess ? ' — the link is a guess, with a question mark' : ''}${over ? '\n⚠ the fragment overlaps another one' : ''}`));
  },
};
