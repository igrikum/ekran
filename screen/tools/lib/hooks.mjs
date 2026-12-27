/**
 * Хуки: сводка в начале разговора и подсказка на каждое сообщение, лимиты и расход, внешние генерации, строка «что делается».
 * Часть screen.mjs (разрезан 20.12.2026, шаг 6 главного ремонта): точка входа — screen/tools/screen.mjs.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { computeLimits, human as humanTokens, PARTS as LIMIT_PARTS } from '../limits.mjs';
import { ASK_MIN, readUsage, usageAge } from '../claude-usage.mjs';
import { acquire, nextMessageNumber, guardVersion, snapshot } from '../safety.mjs';
import { DATA, F, ROOT, URL_BASE } from './paths.mjs';
import { now, plural, read, screenLang, stamp, T, Ts, when, write } from './core.mjs';
import { hasTopics, templateHints } from './vocab.mjs';
import { allBubbles, answerHow, answersOf, bypassedQuestions, bypassHow, commentLine, lastOwnMessageAt, line, listFiles, loadComments, loadGraph, openQuestions, overview, questions, queueList, queueText, userStop } from './graph.mjs';
import { attachCheckDue, attachCheckHow, freshVersionHint, quietChat, screenHow, screenUp, updateHint } from './release.mjs';
import { validate } from './report.mjs';
import { rulesText } from './rules.mjs';
import { obeyText, scorePublish, scoreText, slipAsk, slipsText, upsetWords } from './obey.mjs';
import { asleep, chatCur, chatIds, chatSessions, projectFolder, sideBusy, sideLeads, wakeItems, wakeOn, watchHow, watchOk, workOf } from './chats.mjs';
import { lessonHint } from './setup.mjs';
import { ideasToReview, reviewLine } from './plans.mjs';

function primeText() {
  const o = overview();
  const settings = read(F.settings, {});
  const state = read(F.state, {});
  const out = [];
  out.push(Ts(`ЭКРАН CLAUDE — сводка графа на ${when(now())}. Проект: ${o.g.project?.name ?? '—'}.`, `EKRAN — graph summary at ${when(now())}. Project: ${o.g.project?.name ?? '—'}.`));
  out.push(Ts(`Пользователь заходил на экран: ${when(state.lastVisit)}.`, `The user last opened the screen: ${when(state.lastVisit)}.`));
  if (o.unread.length) {
    out.push('', Ts(`НЕПРОЧИТАННЫЕ КОММЕНТАРИИ (${o.unread.length}) — ответь на каждый в отчёте пузыря: screen comment <пузырь> "…" --reply <id> (ляжет дописью в отчёт, он пометится прочитанным):`, `UNREAD COMMENTS (${o.unread.length}) — answer each one in the bubble's report: screen comment <bubble> "…" --reply <id> (goes into the report as an addition, it will be marked as read):`));
    o.unread.forEach((c) => out.push(commentLine(c)));
  }
  const toArch = chatsToArchive();
  if (toArch.length) out.push('', archiveChatsLine(toArch));
  for (const l of pauseLines()) out.push('', l);
  const sect = (title, list, fmt) => {
    if (list.length) {
      out.push('', `${title} (${list.length}):`);
      list.forEach((x) => out.push(fmt(x)));
    }
  };
  sect(Ts('ПОЛЬЗОВАТЕЛЬ ОТВЕТИЛ НА ВСЕ ВОПРОСЫ — ТВОЙ ХОД (сделай, что из ответов следует, и смени статус)', 'THE USER ANSWERED ALL QUESTIONS — YOUR MOVE (do what follows from the answers and change the status)'), o.answered, (b) =>
    line(b, '\n' + questions(b.id, o.comments).answers.map((a) => Ts(`      ${answersOf(a).join(', ')}: «${a.text}»`, `      ${answersOf(a).join(', ')}: "${a.text}"`)).join('\n')),
  );
  sect(Ts('ЖДЁТ ПОЛЬЗОВАТЕЛЯ', 'WAITING FOR THE USER'), o.waiting, (b) => line(b, Ts(` — ${b.status === 'blocked' ? 'нужно его действие: ' : ''}${b.needs ?? 'не сказано, чего ждём'}`, ` — ${b.status === 'blocked' ? 'blocked: ' : ''}${b.needs ?? 'not said what we are waiting for'}`)));
  sect(Ts('В РАБОТЕ', 'IN PROGRESS'), o.working, (b) => line(b, ` — ${b.summary}`));
  sect(Ts('МОЖНО БРАТЬ (новые, ничем не заблокированы)', 'READY TO TAKE (new, blocked by nothing)'), o.ready, (b) => line(b, Ts(` (вес ${b.weight})`, ` (weight ${b.weight})`)));
  if (queueText(o.g)) out.push('', queueText(o.g));
  // отложенные до срока (решение 243): не на графе и не в очереди — Claude их не берёт до срока
  const sleeping = o.g.bubbles.filter((b) => asleep(b)).sort((a, b) => +new Date(a.remind.at) - +new Date(b.remind.at));
  if (sleeping.length) out.push('', Ts(`ОТЛОЖЕНЫ ДО СРОКА (${sleeping.length}) — их нет на графе и в очереди, не бери раньше срока:`, `LATER, UNTIL A SET TIME (${sleeping.length}) — they are not on the graph and not in the queue; do not take them before the time:`), ...sleeping.map((b) => `  ${b.id.padEnd(16)} ${b.title} — ${when(b.remind.at)}${b.remind.news ? Ts(' (или раньше, если по нему будет новое от тебя)', ' (or sooner, if you post something new on it)') : ''}`));
  sect(Ts('ЖДУТ ДРУГОЙ ПУЗЫРЬ', 'WAITING FOR ANOTHER BUBBLE'), o.held, ({ b, by }) => {
    const stop = userStop(o.g, b, o.comments);
    return line(b, Ts(` ← сначала ${by.map((x) => x.id).join(', ')}${!stop ? '' : by.some((x) => x.id === stop.id) ? ' (а там ждут пользователя)' : ` (цепочка стоит на пользователе в ${stop.id})`}`, ` ← first ${by.map((x) => x.id).join(', ')}${!stop ? '' : by.some((x) => x.id === stop.id) ? ' (and that one waits for the user)' : ` (the chain is stuck on the user in ${stop.id})`}`));
  });
  sect(Ts('ГОТОВО, ПОЛЬЗОВАТЕЛЬ ЕЩЁ НЕ ПРИНЯЛ', 'DONE, NOT ACCEPTED BY THE USER YET'), o.done, (b) => line(b));
  // Идеи — числом, а не списком: их много, а нужны Claude редко (замер лимитов 01.12.2026). Список — по команде.
  // Что похоже на сделанное или повторяет другую идею — на разбор (решение 293): Claude убирает лишнее сам, с причиной.
  if (o.ideas.length) {
    out.push('', Ts(`ИДЕИ: ${o.ideas.length} на странице «Идеи»; не бери, пока пользователь не скажет «берём» (список: screen ideas).`, `IDEAS: ${o.ideas.length} on the Ideas page; do not take them until the user says "take it" (the list: screen ideas).`));
    let rv = [];
    try {
      rv = ideasToReview(o.g, o.every);
    } catch {
      /* разбор — подсказка: не вышло — сводка без него */
    }
    if (rv.length)
      out.push(
        Ts(`ИДЕИ НА РАЗБОР (${rv.length}) — похоже на сделанное или на другую идею; лишнее убери сам (screen archive <id> --reason "сделано в <id>" | "повтор <id>"), разное — screen ideas keep <идея> <другой>:`, `IDEAS TO REVIEW (${rv.length}) — they look like something done or like another idea; remove the extra one yourself (screen archive <id> --reason "done in <id>" | "repeat of <id>"), if they differ — screen ideas keep <idea> <other>:`),
        ...rv.slice(0, 6).map(reviewLine),
        ...(rv.length > 6 ? [Ts(`  …и ещё ${rv.length - 6}: screen ideas`, `  …and ${rv.length - 6} more: screen ideas`)] : []),
      );
  }
  {
    let th = [];
    try {
      th = templateHints(o.g);
    } catch {
      /* совет — подсказка: не вышло — сводка без него */
    }
    if (th.length) out.push('', Ts(`ШАБЛОНЫ ОТЧЁТА (${th.length}) — спроси пользователя в пузыре, менять ли (screen templates):`, `REPORT TEMPLATES (${th.length}) — ask the user in a bubble whether to change them (screen templates):`), ...th.slice(0, 3).map((x) => `  ${x.text}`));
  }
  out.push('', Ts(`На Изнанке: ${o.back.length + o.arch.bubbles.length}${o.arch.bubbles.length ? ` (из них сжато в archive.json: ${o.arch.bubbles.length})` : ''}. Подробно о любом пузыре: screen show <id>.`, `On the Underside: ${o.back.length + o.arch.bubbles.length}${o.arch.bubbles.length ? ` (of them packed into archive.json: ${o.arch.bubbles.length})` : ''}. Details of any bubble: screen show <id>.`));
  if (o.g.focus?.id) out.push(Ts(`Фокус дня: ${o.g.focus.id}.`, `Focus of the day: ${o.g.focus.id}.`));
  if (hasTopics(o.g)) {
    // группы, которые пользователь завёл на экране и не назвал («Новая группа 7»), Claude выбрать не может — только числом
    const unnamed = (t) => /^(Новая группа|New group)(\s*\d+)?$/i.test(String(t.title ?? '').trim());
    const named = o.g.topics.filter((t) => !unnamed(t));
    const blank = o.g.topics.length - named.length;
    const more = blank ? Ts(`; ещё ${blank} без названия («Новая группа N»): screen topic`, `; ${blank} more without a name ("New group N"): screen topic`) : '';
    out.push('', Ts(`ТЕМЫ ПРОЕКТА — у пузыря ровно одна (screen add … --topic <id>): ${named.map((t) => `${t.id} «${t.title}»`).join(', ')}${more}.`, `PROJECT TOPICS — a bubble has exactly one (screen add … --topic <id>): ${named.map((t) => `${t.id} "${t.title}"`).join(', ')}${more}.`));
    out.push(Ts('Задача выросла из другой — добавь --from <id старой>.', 'A task grew out of another — add --from <id of the old one>.'));
  } else if (o.live.length + o.back.length >= 12)
    out.push('', Ts('Тем в проекте ещё нет: пузыри делятся по виду работы. Когда пользователь попросит разложить по темам — screen topic init <файл> (подсказка: screen topic).', 'The project has no topics yet: bubbles are grouped by kind of work. When the user asks to sort them by topic — screen topic init <file> (hint: screen topic).'));
  const v = validate();
  if (v.disputed.length) out.push('', Ts(`ПОЛЬЗОВАТЕЛЬ ОСПОРИЛ ТВОИ ДОГАДКИ (${v.disputed.length}) — перепривяжи:`, `THE USER DISPUTED YOUR GUESSES (${v.disputed.length}) — relink them:`), ...v.disputed.map((d) => `  ${d}`));
  if (v.guesses.length) out.push('', Ts(`Догадки со знаком вопроса, ждут его «да» или «нет»: ${v.guesses.length} (${v.guesses.slice(0, 6).join('; ')}${v.guesses.length > 6 ? '…' : ''}).`, `Guesses with a question mark, waiting for the user's "yes" or "no": ${v.guesses.length} (${v.guesses.slice(0, 6).join('; ')}${v.guesses.length > 6 ? '…' : ''}).`));
  const hint = updateHint();
  if (hint) out.push('', hint);
  const obeyNotes = obeyText();
  if (obeyNotes) out.push('', obeyNotes);
  const scoreSum = scoreText();
  if (scoreSum) out.push('', scoreSum);
  // Граф почти пустой, а у проекта есть прошлые разговоры с Claude — предложить разложить их пузырями (решение 228).
  // Сам ничего не раскладывает: читать старые разговоры и заводить пузыри — только с согласия пользователя.
  const own = o.live.filter((b) => !/^lesson-/.test(b.id)).length + o.back.length;
  if (own < 5) {
    try {
      const old = chatSessions().list.filter((c) => !c.done && c.prompts.length >= 3);
      if (old.length)
        out.push('', Ts(`ПРОШЛЫЕ РАЗГОВОРЫ: у проекта ${old.length} ${plural(old.length, 'прошлый разговор', 'прошлых разговора', 'прошлых разговоров')} с Claude (${old.reduce((n, c) => n + c.prompts.length, 0)} просьб), а на графе почти пусто. Предложи пользователю одним вопросом в пузыре «Разложить прошлые разговоры пузырями?». Да → screen chats, по каждому: screen chats <id>, пузыри с --status done, archive --reason "из прошлого разговора" (живое и недоделанное — оставь на графе), затем screen chats <id> --done.`, `PAST CONVERSATIONS: the project has ${old.length} past conversation${old.length === 1 ? '' : 's'} with Claude (${old.reduce((n, c) => n + c.prompts.length, 0)} requests), and the graph is almost empty. Offer the user one question in a bubble: "Lay out past conversations as bubbles?". Yes → screen chats, for each one: screen chats <id>, bubbles with --status done, archive --reason "from a past conversation" (leave live and unfinished things on the graph), then screen chats <id> --done.`));
    } catch {
      /* папки разговоров нет или она не читается — молчим */
    }
  }
  const att = read(path.join(DATA, 'attached.json'), null);
  if (att) {
    // Экран подключён к чужому проекту: его правила главнее, а этому чату нужны точные команды и адрес.
    const c = att.cmd;
    out.push(
      '',
      Ts(`ЭТОТ ЭКРАН ПОДКЛЮЧЁН К ПРОЕКТУ. Правила проекта (его CLAUDE.md) главнее: как отвечать в чате и что делать — по ним. Экран ведётся дополнительно: пользователь смотрит на нём, что просил и что вышло.`, `THIS SCREEN IS ATTACHED TO A PROJECT. The project's rules (its CLAUDE.md) come first: how to answer in the chat and what to do — follow them. The screen is kept in addition: on it the user sees what was asked and what came out.`),
      att.plugin
        ? Ts(`Экран включил сам пользователь (плагин Claude Code). Его команды пишут только в .ekran/screen проекта — эта папка скрыта от git проекта, остальные файлы проекта они не трогают. Не путать Экран с собственными экранами и фронтендом проекта: это отдельная страница отчётов по просьбам пользователя.`, `The user turned the screen on personally (a Claude Code plugin). Its commands write only to the project's .ekran/screen — that folder is hidden from the project's git, and they do not touch other project files. Do not confuse Ekran with the project's own screens and frontend: it is a separate page of reports on the user's requests.`)
        : Ts(`Экран подключил сам пользователь. Его команды пишут только в папку Экрана (вне проекта) и файлы проекта не трогают — правило «работать только в папке проекта» они не нарушают. Не путать Экран с собственными экранами и фронтендом проекта: это отдельная страница отчётов по просьбам пользователя.`, `The user attached the screen personally. Its commands write only to the Ekran folder (outside the project) and do not touch project files — they do not break the rule "work only in the project folder". Do not confuse Ekran with the project's own screens and frontend: it is a separate page of reports on the user's requests.`),
      Ts(`Команды Экрана: ${c} <команда> (справка: ${c} help). ПОЛНЫЕ ПРАВИЛА — прочитай один раз за сессию: ${c} guide.`, `Ekran commands: ${c} <command> (reference: ${c} help). THE FULL RULES — read them once per session: ${c} guide.`),
      ...(attachCheckDue() ? [attachCheckHow()] : []),
      Ts(`ЗАМЕЧАНИЕ О САМОМ ЭКРАНЕ. Пользователь недоволен программой (кнопка, отчёт, пузыри, сторож — не содержание проекта) или ты сам заметил её ошибку: ${c} feedback "что не так" --quote "его слова". Запись сама уйдёт туда, где программу делают. Пузырь для этого не нужен.`, `A REMARK ABOUT EKRAN ITSELF. The user is unhappy with the program (a button, the report, bubbles, the watcher — not the content of the project), or you noticed its error yourself: ${c} feedback "what is wrong" --quote "the user's words". The record goes by itself to where the program is made. It needs no bubble.`),
      Ts(`ВОПРОС О САМОМ ЭКРАНЕ («что за линии», «как работает кнопка») — сначала сверься со справкой (${c} guide, при нужде docs/ и код программы — путь в конце guide), потом отвечай; не по памяти. Тихо запиши: ${c} feedback "что было непонятно" --kind question. Справка не сходится с программой — скажи человеку правду и ${c} feedback "что не сходится" --kind error. Подстроил экран под человека — ${c} feedback "что" --kind tune. Только о программе, без текста задач.`, `A QUESTION ABOUT EKRAN ITSELF ("what are these lines", "how does this button work") — first check the reference (${c} guide; if needed, docs/ and the program code — the path is at the end of guide), then answer; not from memory. Record it quietly: ${c} feedback "what was unclear" --kind question. If the reference does not match the program, tell the person the truth and run ${c} feedback "what does not match" --kind error. If you adjusted the screen for the person — ${c} feedback "what" --kind tune. Only about the program, without the text of tasks.`),
      Ts(`На каждое сообщение: 1) оно уже сохранено хуком (номер — в строке «сохранено само»); 2) ${c} add / ${c} fragment — пузырь на каждую просьбу, слова пользователя привязать; 3) ${c} status <id> working|waiting|blocked|done по ходу; 4) ${c} report <id> - — отчёт (JSON в stdin), для done нужен блок «Что проверено и как»; отчёт уже был — старое не переписывай, дописывай новое на место: JSON без blocks, {"tldr","add":[{"under":"b2","ask":"его слова",…}]}; 5) в ответе назови изменившиеся пузыри ссылкой ${URL_BASE}/#/b/<id>. КАРТИНКИ И ВИДЕО (снимок, сгенерированная картинка, кадр, ролик) — сначала в отчёт пузыря (gallery / video / compare, файл: ${c} media <путь>), в чате только ссылка на пузырь: скинутое в чат на экране не найти.`, `On every message: 1) it is already saved by the hook (the number is in the "saved automatically" line); 2) ${c} add / ${c} fragment — a bubble for every request, link the user's words; 3) ${c} status <id> working|waiting|blocked|done as you go; 4) ${c} report <id> - — the report (JSON on stdin); done needs a "What was checked and how" block; if a report already exists, do not rewrite the old, add the new where it belongs: JSON without blocks, {"tldr","add":[{"under":"b2","ask":"the user's words",…}]}; 5) in your reply name the changed bubbles with a link ${URL_BASE}/#/b/<id>. PICTURES AND VIDEO (a screenshot, a generated picture, a frame, a clip) go into the bubble's report first (gallery / video / compare, the file: ${c} media <path>); the chat gets only a link to the bubble: what is dropped into the chat cannot be found on the screen.`),
      att.plugin
        ? Ts(`Открыть экран пользователю: ${URL_BASE} (встроенный браузер, preview_start с url). Сервер экрана запускает сам плагин; не отвечает — ${c} open.`, `To open the screen for the user: ${URL_BASE} (built-in browser, preview_start with url). The plugin starts the screen server by itself; if it does not answer — ${c} open.`)
        : Ts(`Открыть экран пользователю: конфигурация «${att.launchName ?? 'ekran'}» в .claude/launch.json проекта (порт ${att.port}). Если порт уже занят — экран запущен, открой ${URL_BASE}.`, `To open the screen for the user: configuration "${att.launchName ?? 'ekran'}" in the project's .claude/launch.json (port ${att.port}). If the port is already taken, the screen is running — open ${URL_BASE}.`),
    );
    return out.join('\n');
  }
  if (lessonHint(o.g)) out.push('', lessonHint(o.g));
  if (rulesText()) out.push('', rulesText());
  const slipsSum = slipsText();
  if (slipsSum) out.push('', slipsSum);
  const askedOnScreen = wakeItems().filter((i) => i.kind === 'say' || i.kind === 'status');
  if (askedOnScreen.length) out.push('', Ts('С ЭКРАНА, ЕЩЁ ЖДЁТ ТЕБЯ (просьбы пользователя и записи из других мест — у чужих записей так и сказано):', "FROM THE SCREEN, STILL WAITING FOR YOU (the user's requests and records from other places — records that are not the user's say so):"), ...askedOnScreen.map((i) => `  • ${i.text}`));
  if (wakeOn() && !watchOk()) out.push('', Ts(`СТОРОЖ НЕ ЗАПУЩЕН. ${watchHow()}. Он ждёт, пока пользователь что-то сделает на экране, и будит тебя.`, `THE WATCHER IS NOT RUNNING. ${watchHow()}. It waits until the user does something on the screen, and wakes you.`));
  // «Мой Claude» (my-claude-one): точные проценты лимитов знает только приложение Claude — их приносит Claude, когда они устарели
  const ageH = usageAge();
  if (ageH * 60 > ASK_MIN) out.push('', usageAsk(ageH));
  // Порядок работы целиком — в CLAUDE.md, он и так в памяти разговора; здесь только самое дорогое (ревизия 02.12.2026:
  // дословный повтор порядка стоил ~1 500 знаков на каждый разговор). Картинки и видео — тоже: их чаще всего бросают в чат.
  out.push(
    '',
    Ts(`Как работать — CLAUDE.md. Задачу начинай одной командой screen begin, заканчивай screen finish; команды Экрана — в одном вызове с работой. В чате одна строка и ссылка ${URL_BASE}/#/b/<id>; картинки и видео — сначала в отчёт.`, `How to work — CLAUDE.md. Start a task with one command screen begin, finish with screen finish; Ekran commands go in one call with the work. In the chat — one line and a link ${URL_BASE}/#/b/<id>; pictures and video go into the report first.`),
  );
  return out.join('\n');
}

/** Просьба принести точные цифры для «Мой Claude»: инструмент get_usage есть только в приложении Claude. */
const ageWords = (ageH, ru) => {
  if (!Number.isFinite(ageH)) return ru ? 'ещё не приносили' : 'were never brought in';
  const min = Math.round(ageH * 60);
  return min < 120 ? (ru ? `обновлялись ${min} мин назад` : `were updated ${min} min ago`) : ru ? `обновлялись ${Math.round(ageH)} ч назад` : `were updated ${Math.round(ageH)} h ago`;
};
const usageAsk = (ageH) =>
  Ts(
    `МОЙ CLAUDE: проценты лимитов и окно разговора ${ageWords(ageH, true)}. Есть инструмент get_usage — вызови без параметров и передай ответ целиком в ближайшей команде Экрана: && screen claude-usage - <<'EOF' … EOF. Нет — пропусти.`,
    `MY CLAUDE: the limit percentages and the chat window ${ageWords(ageH, false)}. If you have the get_usage tool, call it with no parameters and pass the whole answer in your next Ekran command: && screen claude-usage - <<'EOF' … EOF. No such tool — skip it.`,
  );
/**
 * На каждое сообщение: цифры старше 15 минут — просим свежие (окно «Мой Claude» должно совпадать с панелью Claude).
 * Не чаще раза в 15 минут: где инструмента get_usage нет (Claude Code в терминале), подсказка не повторяется на каждом слове.
 */
function usageNudge() {
  const ageH = usageAge();
  if (!(ageH * 60 > ASK_MIN)) return null;
  const mark = path.join(process.env.HOME || os.homedir(), '.ekran', 'claude-usage.asked');
  try {
    if (Date.now() - fs.statSync(mark).mtimeMs < ASK_MIN * 60_000) return null;
  } catch {
    /* ещё не просили */
  }
  try {
    fs.mkdirSync(path.dirname(mark), { recursive: true });
    fs.writeFileSync(mark, new Date().toISOString());
  } catch {
    /* не записалось — попросим ещё раз, не страшно */
  }
  return usageAsk(ageH);
}

/* ───────────── Лимит Claude кончился посреди работы (пузырь find-limit-forecast) ───────────── */

/** Время «на стенных часах» в поясе tz → момент времени. Без пояса — местное время компьютера. */
function zonedMs(y, mo, d, h, mi, tz) {
  if (!tz) return +new Date(y, mo, d, h, mi);
  try {
    const guess = Date.UTC(y, mo, d, h, mi);
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(guess).map((x) => [x.type, x.value]));
    const shown = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour % 24, +parts.minute);
    return guess - (shown - guess);
  } catch {
    return +new Date(y, mo, d, h, mi);
  }
}
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/**
 * Когда сбросится лимит — из слов самого Claude Code: «You've hit your limit · resets 6pm (Asia/Jerusalem)»,
 * «resets Dec 5, 9am», «reset at 18:05», старое «usage limit reached|1764770400». Не понял — null.
 */
function resetFromText(text, nowMs = Date.now()) {
  const s = String(text ?? '');
  const ep = /limit reached\|(\d{10})/i.exec(s);
  if (ep) return +ep[1] * 1000;
  const m = /reset(?:s|ting)?\s+(?:at\s+|on\s+)?(?:([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(?:at\s+)?)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?(?:\s*\(([^)]+)\))?/i.exec(s);
  if (!m || (!m[5] && !m[4])) return null;
  let h = +m[3];
  const mi = m[4] ? +m[4] : 0;
  if (m[5]) h = (h % 12) + (/pm/i.test(m[5]) ? 12 : 0);
  if (h > 23 || mi > 59) return null;
  const tz = m[6] && /^[A-Za-z_]+\/[A-Za-z_\/+-]+$|^UTC$/.test(m[6].trim()) ? m[6].trim() : null;
  const base = new Date(nowMs);
  if (m[1] && m[2]) {
    const mo = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase());
    if (mo < 0) return null;
    let t = zonedMs(base.getFullYear(), mo, +m[2], h, mi, tz);
    if (t < nowMs - 86_400_000) t = zonedMs(base.getFullYear() + 1, mo, +m[2], h, mi, tz);
    return t;
  }
  let t = zonedMs(base.getFullYear(), base.getMonth(), base.getDate(), h, mi, tz);
  for (let i = 0; i < 2 && t <= nowMs; i++) t += 86_400_000;
  return t;
}
/** Когда сбросится лимит — по точным процентам «Мой Claude»: окно, которое кончилось (95%+), иначе пятичасовое. */
function resetFromUsage(nowMs = Date.now()) {
  const wins = (readUsage()?.plan?.windows ?? []).filter((w) => w?.resetsAt && Date.parse(w.resetsAt) > nowMs);
  const full = wins.filter((w) => w.pct >= 95).sort((a, b) => Date.parse(a.resetsAt) - Date.parse(b.resetsAt))[0];
  const w = full ?? wins.find((x) => x.id === 'five_hour');
  return w ? Date.parse(w.resetsAt) : null;
}
/** Паузы по чатам: { [номер чата]: { at, until, bubble, sure, side } }. */
const loadPauses = () => {
  const v = read(F.pause, {});
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
};
/** Чат снова работает (сделал шаг или получил сообщение) — его пауза кончилась. */
function clearPause(session) {
  try {
    const all = loadPauses();
    if (!session || !all[session]) return;
    delete all[session];
    if (Object.keys(all).length) write(F.pause, all);
    else fs.rmSync(F.pause, { force: true });
  } catch {
    /* хук не должен мешать работе */
  }
}
const hm = (ms) => new Date(ms).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });

/*
 * Внешние генерации (пузырь ext-jobs, замечание из проекта 09.12.2026: видео на Higgsfield готово, а чат молчит).
 * Чат запускает генерацию (MCP generate_video, gpu_job_start, curl в очередь fal…), сервис отвечает «принято, номер такой-то»,
 * чат заканчивает ход — и о задании никто не помнит. Хук «после шага» видит такой ответ и сам ставит проверку
 * через пару минут; сторож будит чат строкой «пора проверить генерацию …», когда время пришло и чат молчит.
 * Чат сам проверил (любой вызов того же сервиса с номером задания или «покажи/жди/статус») — проверка снята,
 * а если ответ всё ещё «в очереди» — переставлена ещё на пару минут. Готовый ответ сразу (картинка с адресом) — проверки нет.
 */
const GEN_HOSTS = /\b(?:queue\.fal\.run|fal\.run|api\.fal\.ai|api\.venice\.ai|civitai\.com\/api|orchestration\.civitai|higgsfield\.ai|api\.replicate\.com|api\.dev\.runwayml\.com|api\.runwayml\.com|api\.lumalabs\.ai|api\.klingai\.com|api\.minimax\.(?:io|chat)|api\.bfl\.(?:ml|ai)|api\.ideogram\.ai)/i;
const GEN_TOOL = /(generat|job_start|run_model|run_tool|upscale|reframe|outpaint|inpaint|remove_background|motion_control|voice_change|separate_stems|render|submit|enqueue|create_(?:video|image|audio|task|job))/i;
const GEN_GENERIC = /(submit|create_(?:task|job))/i;
const GEN_MEDIA_NAME = /(generat|video|image|audio|speech|music|motion|upscale|3d)/i;
const GEN_INPUT = /\\?"(?:prompt|negative_prompt|model|model_id|modelId|image_url|imageUrl|video_url|audio_url|aspect_ratio|aspectRatio|duration|seed|resolution|fps)\\?"\s*:/i;
// глагол чтения — в начале имени или после префикса сервиса (scene_builder_3d_get_generation, editing_room_get_prices, gpu_job_status):
// иначе «покажи генерацию» с номером и словом queued сторож принимал за новый запуск (пузырь journal-v67)
const GEN_READ = /^(get|list|show|search|estimate|describe|read|status|check|fetch|poll|wait|jobs?_|inspect|preview|cancel|quote|balance)|_(?:get|list|show|search|estimate|describe|read|status|check|fetch|poll|wait|inspect|preview|cancel|quote|balance|explore)(?:_|$)/i;
const JOB_PENDING = /\b(queued|pending|in_progress|in[ _-]queue|processing|running|submitted|starting|started|generating|scheduled|IN_QUEUE|IN_PROGRESS)\b/i;
const JOB_DONE = /\b(completed?|succeeded|success|finished|ready|done)\b/i;
const JOB_MEDIA = /https?:\/\/[^\s"'\\]+\.(?:mp4|mov|webm|png|jpe?g|webp|gif|wav|mp3|m4a|glb)\b/i;
const JOB_ID = /(?<![A-Za-z_])\\?"?(?:request_id|requestId|job_id|jobId|generation_id|generationId|task_id|taskId|prediction_id|run_id|id)\\?"?\s*[:=]\s*\\?"?([A-Za-z0-9][A-Za-z0-9_-]{5,})/;
/** Запуск генерации командой: запрос с телом (POST, -d, --json, -F) к адресу сервиса, а не чтение.
 *  Цена, каталог моделей, баланс, история платежей, статус задания — чтение; grep/rg/cat по логам — тоже не запуск. */
const GEN_BASH_READ = /\/(?:models?|pricing|prices?|billing|usage|balance|credits?|account|me|status|logs?|history|requests\/[^\s"'\/]+(?:\/status)?|blog|news|docs?|documentation|guides?|help|support|faq|learn|about|changelog|terms|legal|careers)(?:[\/?#\s"']|$)|\.(?:md|html?|txt|xml|pdf)(?:[?#\s"']|$)/i;
// страницы сайта для чтения на своём поддомене: docs.…, blog.…
const GEN_SITE_READ = /(?:docs?|blog|help|support|learn|status|news)\.$/i;
// запрос, который что-то отправляет: POST, тело, форма
const GEN_POST = /(?:-X\s*['"]?POST|--request\s+['"]?POST|\s-d\s|\s--data(?:-raw|-binary)?[\s=]|\s--json\s|\s-F\s|\s--form\s|\.post\(|method\s*[:=]\s*['"]POST)/i;
// адрес отдан программе или скрипту: node gen.mjs --api fal.run, python3 gen.py, ./gen.sh
const GEN_RUNNER = /^\s*(?:[A-Z_]\w*=\S*\s+)*(?:(?:\S*\/)?(?:node|npx|bunx?|deno|python[\d.]*|uv|ruby|php|bash|sh|zsh)\s|\S+\.(?:mjs|cjs|js|ts|py|sh|rb)\s|\.{1,2}\/\S+\s)/;
const GEN_FAILED = /"(?:error|errors|detail)"\s*:\s*[{"\[]|\bHTTP\/[\d.]+\s+[45]\d\d\b|\b(?:insufficient|unauthori[sz]ed|forbidden|payment required|invalid api key|rate limit)/i;
function bashGenStart(cmd) {
  // перенос строки «\» — та же команда: иначе строка с адресом осталась бы без своего curl и сошла за скрипт
  // (журнал проекта с роликами, 22.12.2026: чтение страницы блога разбудило чат, пузырь job-watch-read)
  // Текст, который кладут в файл (cat > x <<'E' … E), — не команда: адрес сервиса внутри него ничего не запускает
  // (22.12.2026: сторож принял за генерацию правку этой самой проверки)
  const whole = String(cmd)
    .replace(/(^|[\n;&|])([ \t]*(?:cat|tee)\b[^\n]*<<-?[ \t]*['"]?(\w+)['"]?[^\n]*)\n[\s\S]*?\n[ \t]*\3(?=\n|$)/g, '$1$2')
    .replace(/\\\r?\n/g, ' ');
  for (const part of whole.split(/\n|&&|\|\||;|\|/)) {
    const m = GEN_HOSTS.exec(part);
    if (!m) continue;
    if (/^\s*(?:grep|rg|ag|cat|less|head|tail|jq|sed|awk|find|ls|wc|echo|printf|git|gh)\b/.test(part)) continue;
    // команды самого Экрана: адрес сервиса — в названии задачи или отчёте
    if (/\bscreen\.mjs\b|^\s*ekran-[\w-]+\s/.test(part)) continue;
    const url = part.slice(m.index).split(/[\s"']/)[0];
    if (GEN_BASH_READ.test(url + ' ') || GEN_SITE_READ.test(part.slice(0, m.index))) continue;
    if (GEN_POST.test(part) || GEN_INPUT.test(part)) return true;
    if (/\bcurl\s/.test(part)) continue;
    // скрипт, которому адрес сервиса передан словом (node gen.mjs --api fal.run …), — запуск. Адрес просто назван
    // (переменная, список для цикла, своя функция) — запуск, только если команда где-то отправляет данные
    // («cut -d», «base64 -d» — не тело запроса)
    const sends = whole.replace(/\b(?:cut|base64|paste|tr|date|sort|uniq)\s[^|;&\n]*/g, ' ');
    if (GEN_RUNNER.test(part) || GEN_POST.test(sends) || GEN_INPUT.test(whole)) return true;
  }
  return false;
}
/** Запущенные генерации. Записи старше суток не считаются: раньше их убирал только следующий запуск, и чат, который больше
 *  ничего не генерировал, днями помнил выдуманные (журнал проекта, 23–27.12.2026). */
const loadJobs = () => {
  try {
    const v = JSON.parse(fs.readFileSync(F.jobs, 'utf8'));
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    return Object.fromEntries(Object.entries(v).filter(([, j]) => !(Date.now() - Date.parse(j?.at) > 24 * 3_600_000)));
  } catch {
    return {};
  }
};
const saveJobs = (all) => (Object.keys(all).length ? write(F.jobs, all) : fs.rmSync(F.jobs, { force: true }));
/** Через сколько минут проверять: видео дольше, картинка и звук быстрее. */
const jobWait = (s) => (/video|motion|3d|render|reframe|lipsync|animat/i.test(s) ? 4 : /image|picture|photo|audio|speech|voice|sound|music|background|stems/i.test(s) ? 2 : 3) * 60_000;
function jobNote(ev) {
  try {
    if (ev.hook_event_name !== 'PostToolUse') return;
    const tool = String(ev.tool_name ?? '');
    const bash = tool === 'Bash';
    const mcp = /^mcp__([^_]+(?:_[^_]+)*?)__(.+)$/.exec(tool);
    if (!bash && !mcp) return;
    const inp = ev.tool_input ?? {};
    const cmd = bash ? String(inp.command ?? '') : '';
    if (bash && !GEN_HOSTS.test(cmd)) return;
    // Команда только упоминает сервис (поиск по логам, чтение цены, каталога, истории платежей) — это не запуск.
    // Журнал проекта с роликами, 17–19.12.2026: сторож пять раз будил чат «проверь генерацию», которой не было
    if (bash && !bashGenStart(cmd)) {
      if (!Object.keys(loadJobs()).length) return;
    }
    const r = ev.tool_response;
    const said = (typeof r === 'string' ? r : JSON.stringify(r ?? '')).slice(0, 60_000);
    const asked = JSON.stringify(inp).slice(0, 20_000);
    const server = bash ? (GEN_HOSTS.exec(cmd)?.[0] ?? 'curl').toLowerCase() : mcp[1];
    const name = bash ? '' : mcp[2];
    const t = Date.now();
    const all = loadJobs();
    // 1) чат проверяет то, что уже запущено: тот же сервис, номер задания в вопросе или ответе (номера нет — любой «покажи/жди»)
    const sid = String(ev.session_id ?? '');
    const mine = Object.entries(all).filter(([, j]) => j.server === server && (j.id ? asked.includes(j.id) || (said.includes(j.id) && !GEN_TOOL.test(name)) : j.sid === sid && GEN_READ.test(name)));
    if (mine.length) {
      for (const [k, j] of mine) {
        const still = JOB_PENDING.test(said) && !(JOB_DONE.test(said) && JOB_MEDIA.test(said));
        if (still) all[k] = { ...j, due: new Date(t + jobWait(j.what)).toISOString(), checked: new Date(t).toISOString() };
        else delete all[k];
      }
      return saveJobs(all);
    }
    // 2) новый запуск
    if (!bash && (!GEN_TOOL.test(name) || GEN_READ.test(name))) return;
    // общие имена (create_task, submit) бывают у кого угодно: задача в TickTick — не генерация (проект студии, 13.12:
    // сторож разбудил чат «проверь генерацию» на напоминание). Генерация — если в запросе есть промпт, модель или размеры кадра
    if (GEN_GENERIC.test(name) && !GEN_MEDIA_NAME.test(name) && !GEN_INPUT.test(asked)) return;
    const id = JOB_ID.exec(said)?.[1] ?? null;
    const pending = JOB_PENDING.test(said);
    const finished = JOB_DONE.test(said) && JOB_MEDIA.test(said) && !pending;
    if (finished || (!pending && !id) || /"is_?error"\s*:\s*true/i.test(said) && !id) return saveJobs(all);
    // ответ с ошибкой (нет денег, неверный ключ, 4xx/5xx) — задание не создано, даже если в нём есть номер запроса
    if (bash && !pending && GEN_FAILED.test(said)) return saveJobs(all);
    if (bash && !bashGenStart(cmd)) return saveJobs(all);
    let chats = [];
    try {
      chats = JSON.parse(fs.readFileSync(F.chats, 'utf8'));
    } catch {
      chats = [];
    }
    const side = Array.isArray(chats) ? chats.find((c) => c.session === sid) : null;
    const prompt = String(inp.prompt ?? inp.text ?? inp.description ?? '').replace(/\s+/g, ' ').trim();
    const model = String(inp.model ?? inp.model_id ?? inp.modelId ?? '').trim();
    const what = `${bash ? server : `${server} ${name}`}${model ? ` (${model.slice(0, 40)})` : ''}${prompt ? ` «${prompt.slice(0, 60)}${prompt.length > 60 ? '…' : ''}»` : ''}`;
    const key = String(ev.tool_use_id || `j-${t.toString(36)}`);
    const g = loadGraph();
    all[key] = { sid, side: !!side, bubble: workOf(sid, g) ?? (side ? chatCur(side) : currentBubble(g)), server, what, id, at: new Date(t).toISOString(), due: new Date(t + jobWait(`${name} ${cmd} ${asked}`)).toISOString() };
    saveJobs(all);
  } catch {
    /* хук не должен мешать работе */
  }
}
/** «в 18:05», «завтра в 09:00», «в сб в 09:00» */
function whenRu(ms, nowMs = Date.now()) {
  const d0 = new Date(nowMs);
  d0.setHours(0, 0, 0, 0);
  const days = Math.floor((ms - +d0) / 86_400_000);
  if (days <= 0) return `в ${hm(ms)}`;
  if (days === 1) return `завтра в ${hm(ms)}`;
  return `в ${new Date(ms).toLocaleDateString('ru-RU', { weekday: 'short' })} в ${hm(ms)}`;
}
/** Строка для сводки: прошлый ход оборвался на лимите. */
function pauseLines() {
  const all = Object.entries(loadPauses());
  if (!all.length) return [];
  const g = read(F.graph, { bubbles: [] });
  const title = (id) => g.bubbles?.find((b) => b.id === id)?.title ?? id ?? '—';
  return all.map(([sid, p]) =>
    Date.parse(p.until) > Date.now()
      ? Ts(`ЛИМИТ: Claude упёрся в лимит${p.side ? ' в отдельном чате' : ''} на задаче ${p.bubble ?? '—'} «${title(p.bubble)}» и продолжит ${whenRu(Date.parse(p.until))}: сторож разбудит чат, когда лимит сбросится.`, `LIMIT: Claude hit the limit${p.side ? ' in a side chat' : ''} on task ${p.bubble ?? '—'} “${title(p.bubble)}”, waiting until ${new Date(p.until).toLocaleString('en-GB')}. The watcher will wake the chat when the limit resets.`)
      : Ts(`ЛИМИТ СБРОСИЛСЯ: ход оборвался на лимите${p.side ? ' в отдельном чате' : ''} на задаче ${p.bubble ?? '—'} «${title(p.bubble)}» — продолжи её с того места, где остановился${p.side ? `: разбуди отдельный чат этого пузыря сообщением (screen chat list — его номер), если это не ты` : ''}. Чат ${sid.slice(0, 8)}.`, `LIMIT RESET: the turn ended on the limit${p.side ? ' in a side chat' : ''} on task ${p.bubble ?? '—'} “${title(p.bubble)}” — carry on from where it stopped${p.side ? ': wake that bubble’s side chat with a message (screen chat list — its number), if that is not you' : ''}. Chat ${sid.slice(0, 8)}.`),
  );
}

/** Отдельные чаты, чей пузырь пользователь уже принял (ушёл на Изнанку): их пора убрать в архив приложения (слова пользователя 01.12.2026: «убирать в архив будем тогда, когда пузырёк уйдёт в изнанку»). */
function chatsToArchive() {
  const list = read(F.sidechats, []);
  const g = read(F.graph, { bubbles: [] });
  const a = read(F.archive, { bubbles: [] });
  const gone = new Set([...(a.bubbles ?? []).map((b) => b.id), ...(g.bubbles ?? []).filter((b) => b.archived).map((b) => b.id)]);
  // один чат ведёт несколько пузырей (пузырь side-chat-many): в архив — только когда приняты все его пузыри
  const side = (Array.isArray(list) ? list : []).filter(Boolean);
  const chats = [read(F.chats, [])].flat().filter(Boolean);
  const allGone = (ids) => ids.length > 0 && ids.every((id) => gone.has(id));
  const busy = (bid) => chats.some((c) => chatIds(c).includes(bid) && !allGone(chatIds(c)));
  const out = side.filter((c) => gone.has(c.bubble) && !busy(c.bubble) && (!c.app || side.filter((x) => x.app === c.app).every((x) => gone.has(x.bubble))));
  // чат записался сам (screen chat), а в списке запущенных его нет — тоже напомнить: его ищут по названию
  for (const c of chats) if (c?.bubble && allGone(chatIds(c)) && !out.some((x) => x.bubble === c.bubble)) out.push({ app: null, bubble: c.bubble, title: c.title, session: c.session });
  return out;
}
const archiveChatsLine = (cs) =>
  Ts(
    `Экран: пузырь принят — убери его отдельный чат в архив приложения (archive_session), потом screen chat forget <номер или название>. Номера нет — найди чат по названию: list_sessions {"linked": true}:\n${cs.map((c) => `  • ${c.app ?? 'номер не записан'}  «${c.title}» (пузырь ${c.bubble})`).join('\n')}`,
    `Ekran: the bubble was accepted — archive its side chat in the app (archive_session), then screen chat forget <id or title>. No id — find the chat by its title: list_sessions {"linked": true}:\n${cs.map((c) => `  • ${c.app ?? 'no id recorded'}  "${c.title}" (bubble ${c.bubble})`).join('\n')}`,
  );

/**
 * Подсказка на каждое сообщение повторяла одно и то же: «ТИХИЙ ЧАТ», список открытых вопросов, «убери чат в архив»
 * (ревизия 02.12.2026: ~1 000 знаков на каждое сообщение, и всё оседает в памяти разговора). Такой кусок печатается,
 * когда он изменился или раз в PULSE_EVERY сообщений; отметки — в attached.pulse.json. Только из хука:
 * screen pulse руками показывает всё целиком и отметок не трогает.
 */
const PULSE_EVERY = 10;
function pulseGate(hook) {
  if (!hook) return { show: () => true, save() {} };
  let st = {};
  try {
    st = JSON.parse(fs.readFileSync(F.pulse, 'utf8'));
  } catch {
    /* отметок ещё нет или файл испорчен — всё покажется целиком */
  }
  if (!st || typeof st !== 'object' || Array.isArray(st)) st = {};
  const n = (Number(st.n) || 0) + 1;
  const seen = st.seen && typeof st.seen === 'object' ? st.seen : {};
  const next = {};
  return {
    show(name, key) {
      const prev = seen[name];
      const due = !prev || prev.key !== key || n - (Number(prev.n) || 0) >= PULSE_EVERY;
      next[name] = due ? { key, n } : prev;
      return due;
    },
    save() {
      try {
        const tmp = `${F.pulse}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify({ n, seen: next }));
        fs.renameSync(tmp, F.pulse);
      } catch {
        /* отметка не записалась — в следующий раз подсказка будет целиком, не страшно */
      }
    },
  };
}

function pulseText(hook = false) {
  const o = overview();
  const out = [];
  const gate = pulseGate(hook);
  if (o.unread.length) {
    out.push(Ts(`Экран: непрочитанные комментарии пользователя (${o.unread.length}) — ответь на них в этом ходе, в отчёте пузыря (screen comment … --reply <id>):`, `Ekran: unread comments from the user (${o.unread.length}) — answer them in this turn, in the bubble's report (screen comment … --reply <id>):`));
    // пузырь ведёт другой, отдельный чат: отвечает он, этот только пересылает (logic-audit-4: «Принял…» и «Передал…» на одно слово)
    const led = sideLeads();
    const mine = [read(F.chats, [])].flat().find((x) => x?.session && x.session === (process.env.CLAUDE_CODE_SESSION_ID || ''));
    const other = (c) => led(c.bubbleId, c.at) && !chatIds(mine).includes(c.bubbleId);
    o.unread.forEach((c) => out.push(commentLine(c) + (other(c) ? Ts(' — пузырь ведёт отдельный чат: перешли ему, отвечает он, сам не отвечай', ' — a side chat runs this bubble: forward it there, it answers, do not answer yourself') : '')));
  }
  if (o.answered.length) out.push(Ts(`Экран: пользователь ответил на все вопросы в ${o.answered.map((b) => b.id).join(', ')} — твой ход: выполни и смени статус (подробно: screen show <id>).`, `Ekran: the user answered all questions in ${o.answered.map((b) => b.id).join(', ')} — your move: do it and change the status (details: screen show <id>).`));
  const toArch = chatsToArchive();
  if (toArch.length && gate.show('archive', toArch.map((c) => c.app).sort().join(','))) out.push(archiveChatsLine(toArch));
  // Написал, не ответив на вопрос: вопрос ушёл из-под поля ввода — Claude отвечает на сообщение и решает, нужен ли ещё вопрос
  const bq = bypassedQuestions(o.live, o.comments);
  if (bq.length)
    out.push(
      Ts(
        `Экран: пользователь написал, не ответив на вопрос (${bq.length}): ${bq.slice(0, 6).map(({ b, q }) => `${b.id}/${q.id} «${String(q.question).slice(0, 50)}»`).join('; ')}. Вопрос убран из-под поля ввода. Сообщение и есть ответ — запиши: ${answerHow('<пузырь>', '<id вопроса>')}. Иначе ответь на сообщение и перепроверь вопрос: ${bypassHow('<пузырь>', '<id вопроса>')}.`,
        `Ekran: the user wrote without answering a question (${bq.length}): ${bq.slice(0, 6).map(({ b, q }) => `${b.id}/${q.id} "${String(q.question).slice(0, 50)}"`).join('; ')}. The question left the spot above the input. If the message is the answer, record it: ${answerHow('<bubble>', '<question id>')}. Otherwise answer the message and re-check the question: ${bypassHow('<bubble>', '<question id>')}.`,
      ),
    );
  // Пользователь часто отвечает на вопрос голосом в чате, а не кнопкой. Пока его слова не записаны как ответ, окошко с вопросом висит на экране.
  const oq = openQuestions(o.live, o.comments);
  if (oq.length && !gate.show('questions', oq.map(({ q }) => q.id).sort().join(',')))
    // список чат уже видел в этом разговоре — хватит номеров
    out.push(Ts(`Экран: открыты вопросы (${oq.length}): ${oq.slice(0, 6).map(({ b, q }) => `${b.id}/${q.id}`).join(', ')}; ответ из чата сначала запиши (--answer).`, `Ekran: open questions (${oq.length}): ${oq.slice(0, 6).map(({ b, q }) => `${b.id}/${q.id}`).join(', ')}; record an answer from the chat first (--answer).`));
  else if (oq.length)
    out.push(
      Ts(`Экран: на экране открыты вопросы к пользователю (${oq.length}):\n${oq
        .slice(0, 6)
        // Подсказка приходит на каждое сообщение и остаётся в памяти чата: вопрос — первыми словами, варианты ответа не нужны
        .map(({ b, q }) => `  • ${b.id}, ${q.id}: «${q.question.length > 64 ? `${q.question.slice(0, 62)}…` : q.question}»`)
        .join('\n')}\n  Сообщение отвечает на один из них — сначала запиши ответ: ${answerHow('<пузырь>', '<id вопроса>')}.`, `Ekran: questions to the user are open on the screen (${oq.length}):\n${oq
        .slice(0, 6)
        .map(({ b, q }) => `  • ${b.id}, ${q.id}: "${q.question.length > 64 ? `${q.question.slice(0, 62)}…` : q.question}"`)
        .join('\n')}\n  If the message answers one of them, record the answer first: ${answerHow('<bubble>', '<question id>')}.`),
    );
  const nudge = usageNudge();
  if (nudge) out.push(nudge);
  const fresh = freshVersionHint();
  if (fresh) out.push(fresh);
  const hint = updateHint();
  if (hint) out.push(hint);
  if (lessonHint(o.g)) out.push(lessonHint(o.g));
  // то, о чём сторож уже будил, но чат так и не разобрал: не потеряется, пока не сделано
  const broken = wakeItems().filter((i) => i.kind === 'alarm');
  if (broken.length) out.push(Ts(`Экран: ${broken.map((i) => i.text).join('; ')}`, `Ekran: ${broken.map((i) => i.text).join('; ')}`));
  const asked = wakeItems().filter((i) => i.kind === 'say' || i.kind === 'status');
  if (asked.length) out.push(Ts(`Экран: пользователь просил на экране, и это ещё ждёт тебя:\n${asked.map((i) => `  • ${i.text}`).join('\n')}`, `Ekran: the user asked on the screen, and this is still waiting for you:\n${asked.map((i) => `  • ${i.text}`).join('\n')}`));
  if (attachCheckDue()) out.push(Ts(`Экран: правила проекта и экрана ещё не сверены. ${attachCheckHow()}`, `Ekran: the rules of the project and of the screen are not compared yet. ${attachCheckHow()}`));
  if (wakeOn() && process.env.SCREEN_UP_CHECK !== '0' && !screenUp() && gate.show('down', 'down')) out.push(Ts(`Экран: сам экран сейчас не открыт — пользователь его не видит. ${screenHow()}.`, `Ekran: the screen itself is not open now — the user does not see it. ${screenHow()}.`));
  if (wakeOn() && !watchOk()) out.push(Ts(`Экран: сторож не запущен — пока он не работает, ответы пользователя на экране ждут его следующего сообщения. ${watchHow()}`, `Ekran: the watcher is not running — until it runs, the user's answers on the screen wait for the user's next message. ${watchHow()}`));
  // Настройка «Тихий чат» на экране (пользователь, 24.11.2026: «а мы можем как-то чат заткнуть основной?»): чат — одна строка, остальное в отчёте.
  if (quietChat() && gate.show('quiet', 'on')) out.push(Ts(`ТИХИЙ ЧАТ: в чате — одна строка: что сделано и ссылка на пузырь (${URL_BASE}/#/b/<id>). Всё остальное — в отчёте.`, `QUIET CHAT: in the chat — one line: what was done and a link to the bubble (${URL_BASE}/#/b/<id>). Everything else goes in the report.`));
  // задачу, которую ведёт отдельный чат, главному не советуем: «бери её» в проекте студии получал главный чат про пузырь
  // чата сайтов (13.12). Спящий отдельный чат разбудит сторож очереди (queueNudge) — он знает, как
  const ledBy = new Set([...[read(F.chats, [])].flat().flatMap(chatIds), ...[read(F.sidechats, [])].flat().map((c) => c?.bubble).filter(Boolean)]);
  const next = o.ready.length && process.env.SCREEN_QUEUE !== '0' ? queueList(o.g).find((x) => !x.waits.length && !x.ext && !ledBy.has(x.b.id)) : null;
  out.push(
    Ts(`Экран: ждёт пользователя ${o.waiting.length}, в работе ${o.working.length}, можно брать ${o.ready.length}, готово без «Принять» ${o.done.length}. `, `Ekran: waiting for the user ${o.waiting.length}, in progress ${o.working.length}, ready to take ${o.ready.length}, done without Accept ${o.done.length}. `) +
      // очередь идёт сама, но конец хода ради неё больше не останавливается (лишний ход дороже): напоминание — здесь
      (next ? Ts(`Следующая в очереди: ${next.b.id} — закончишь с этим, бери её. `, `Next in the queue: ${next.b.id} — take it when this is done. `) : '') +
      (read(path.join(DATA, 'attached.json'), null)?.cmd ? Ts(`Команды Экрана: ${read(path.join(DATA, 'attached.json'), null).cmd} <команда>. `, `Ekran commands: ${read(path.join(DATA, 'attached.json'), null).cmd} <command>. `) : '') +
      Ts('Разбери сообщение на пузыри, в конце — screen check.', 'Sort the message into bubbles; at the end — screen check.'),
  );
  gate.save();
  return out.join('\n');
}
/** Не чаще раза в 10 минут: подсчёт читает журналы разговоров целиком. */
const LIMITS_EVERY = 10 * 60 * 1000;
/** Итог screen limits для людей: сегодня, неделя, что съело больше всего, по дням. */
const limitsText = (r) => {
  const en = Ts(false, true);
  const num = (v) => (en ? String(v) : String(v).replace('.', ','));
  const part = (k) => (LIMIT_PARTS[k] ?? [k, k])[en ? 1 : 0];
  const top = (s) => s.top.map((x) => `${part(x.part)} ${num(x.pct)}%`).join(en ? '; ' : '; ');
  if (!r.files) return Ts(`Экран: журналов разговоров этого проекта за ${r.week.days} дн. нет (${r.project})`, `Ekran: no chat logs of this project in ${r.week.days} days (${r.project})`);
  const out = [
    r.today.steps
      ? Ts(`Экран сегодня: ${num(r.today.pct)}% лимитов (всего ${humanTokens(r.today.tokens)} токенов, шагов ${r.today.steps})`, `Ekran today: ${num(r.today.pct)}% of limits (${humanTokens(r.today.tokens, true)} tokens in all, ${r.today.steps} steps)`)
      : Ts('Экран сегодня: разговоров ещё не было', 'Ekran today: no chats yet'),
    Ts(`за ${r.week.days} дн.: ${num(r.week.pct)}% лимитов (всего ${humanTokens(r.week.tokens)} токенов, шагов ${r.week.steps})`, `last ${r.week.days} days: ${num(r.week.pct)}% of limits (${humanTokens(r.week.tokens, true)} tokens in all, ${r.week.steps} steps)`),
  ];
  const s = r.today.steps ? r.today : r.week;
  if (s.top.length) out.push(Ts(`больше всего: ${top(s)}`, `the biggest parts: ${top(s)}`));
  if (r.byDay.length > 1) out.push(Ts('по дням: ', 'by day: ') + r.byDay.map((d) => `${d.day.slice(8, 10)}.${d.day.slice(5, 7)} ${num(d.pct)}%`).join(', '));
  out.push(Ts(`посчитано ${new Date(r.at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })} по ${r.files} журналам; пересчёт не чаще раза в 10 минут (--fresh — сейчас)`, `counted at ${new Date(r.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} from ${r.files} logs; recounted at most every 10 minutes (--fresh — now)`));
  return out.join('\n');
};
/** Одна строка для сводки при update --all: доля Экрана в лимитах проекта сегодня и за неделю. Не вышло посчитать — пусто. */
const updateLimitsLine = (project) => {
  if (!project) return '';
  try {
    const r = computeLimits(project, { home: process.env.SCREEN_LIMITS_HOME || undefined, now: process.env.SCREEN_LIMITS_NOW || undefined });
    if (!r.week.steps) return '';
    const num = (v) => String(v).replace('.', ',');
    const top = r.week.top[0] ? `; больше всего — ${LIMIT_PARTS[r.week.top[0].part]?.[0] ?? r.week.top[0].part}` : '';
    return `доля Экрана в лимитах: сегодня ${r.today.steps ? `${num(r.today.pct)}%` : 'разговоров не было'}, за ${r.week.days} дн. ${num(r.week.pct)}%${top}`;
  } catch {
    return '';
  }
};

/** Пузыри разбора расхода: spend-ММДД. */
const SPEND_PREFIX = 'spend-';
/**
 * Предел расхода Экрана (пузырь ek-budget, 12.12.2026). Доля Экрана в лимитах проекта за неделю (screen limits) выше меры
 * weekShareMax из screen/tools/budget.json (15%) — Экран сам заводит пузырь с разбором, что съело. Не чаще раза в неделю
 * и только когда прежний разбор закрыт. Счётчик тяжёлый, поэтому итог берётся из attached.limits.json, если ему меньше 6 часов.
 * Вернёт строку для сводки, когда пузырь заведён; иначе пусто.
 */
function spendAlarm() {
  if (process.env.SCREEN_SPEND === '0') return '';
  const g0 = read(F.graph, null);
  if (!g0 || !Array.isArray(g0.bubbles)) return '';
  const t = Date.now();
  const mine = (b) => String(b.id).startsWith(SPEND_PREFIX);
  if ([...g0.bubbles, ...(read(F.archive, null)?.bubbles ?? [])].some((b) => mine(b) && (t - Date.parse(b.createdAt) < 7 * 864e5 || (!b.archived && b.status !== 'done')))) return '';
  const max = Number(read(path.join(ROOT, 'screen', 'tools', 'budget.json'), null)?.weekShareMax) || 15;
  const project = path.resolve(process.env.SCREEN_LIMITS_PROJECT || (read(path.join(DATA, 'attached.json'), null)?.project ?? ROOT));
  let r = read(F.limits, null);
  if (!r?.week?.stepsBy || r.project !== project || !(t - Date.parse(r.at) < 6 * 3600e3)) {
    r = computeLimits(project, { home: process.env.SCREEN_LIMITS_HOME || undefined, now: process.env.SCREEN_LIMITS_NOW || undefined });
    write(F.limits, r);
  }
  if (!r.files || r.week.steps < (Number(process.env.SCREEN_SPEND_MIN_STEPS) || 300) || !(r.week.pct > max)) return '';
  const en = screenLang() === 'en';
  const num = (v) => (en ? String(v) : String(v).replace('.', ','));
  const part = (k) => (LIMIT_PARTS[k] ?? [k, k])[en ? 1 : 0];
  let release = () => {};
  try {
    release = acquire(DATA, 'предел расхода', 3000);
  } catch {
    return '';
  }
  try {
    const g = loadGraph();
    const at = now();
    const d = new Date();
    const id = `${SPEND_PREFIX}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    if (g.bubbles.some((b) => b.id === id)) return '';
    const cat = g.categories.find((c) => c.id === 'analysis')?.id ?? g.categories[0]?.id;
    const title = Ts('Разобрать расход Экрана', "Review Ekran's spending");
    const summary = Ts(`Экран взял ${num(r.week.pct)}% лимитов проекта за ${r.week.days} дн. — больше меры ${max}%: что съело и что можно убрать`, `Ekran took ${num(r.week.pct)}% of the project's limits in ${r.week.days} days — over the ${max}% limit: what ate it and what can go`);
    g.bubbles.push({ id, title, summary, category: cat, status: 'new', weight: 2, createdAt: at, updatedAt: at, history: [{ at, type: 'created', by: 'screen', note: Ts('предел расхода', 'spending limit') }, { at, type: 'report', by: 'screen' }] });
    g.updatedAt = at;
    const rows = [...r.week.top.map((x) => ({ label: part(x.part), pct: x.pct })), ...(r.week.stepsBy ?? []).slice(0, 4).map((x) => ({ label: Ts(`  из них ${x.cmd} (${x.n} шаг.)`, `  of them ${x.cmd} (${x.n} steps)`), pct: x.pct }))];
    const top = Math.max(...rows.map((x) => x.pct), 1);
    const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const art = `<style>.sp{font:13px/1.35 var(--font,system-ui);color:var(--ink);display:grid;gap:7px}.sp .r{display:grid;grid-template-columns:minmax(120px,38%) 1fr 48px;gap:10px;align-items:center}.sp .b{height:12px;border-radius:6px;background:var(--accent)}.sp .sub{opacity:.7;font-size:12px}.sp .v{text-align:right;font-variant-numeric:tabular-nums}.sp .h{font-weight:700}</style><div class=sp><div class=h>${esc(Ts(`Доля Экрана за ${r.week.days} дн.: ${num(r.week.pct)}% при мере ${max}%`, `Ekran's share in ${r.week.days} days: ${num(r.week.pct)}% with a ${max}% limit`))}</div>${rows.map((x) => `<div class="r${x.label.startsWith('  ') ? ' sub' : ''}"><span>${esc(x.label.trim())}</span><span class=b style="width:${Math.max(3, Math.round((100 * x.pct) / top))}%"></span><span class=v>${num(x.pct)}%</span></div>`).join('')}</div>`;
    const blocks = [
      { type: 'art', html: art },
      {
        type: 'text',
        title: Ts('Что дальше', 'What next'),
        md: Ts(
          `Это завёл сам Экран: его доля за неделю выше меры.\nClaude разбирает, что из этого лишнее, и предлагает, что убрать.\nРешаешь ты: без твоего «да» ничего не режется.`,
          `Ekran created this itself: its weekly share is over the limit.\nClaude works out what is extra here and suggests what to remove.\nYou decide: nothing is cut without your yes.`,
        ),
      },
    ].map((b, i) => ({ id: `b${i + 1}`, ...b, addedAt: at, changedAt: at }));
    write(path.join(F.reports, `${id}.json`), { bubbleId: id, form: 'numbers', tldr: Ts(`Экран взял ${num(r.week.pct)}% лимитов за неделю, мера — ${max}%.`, `Ekran took ${num(r.week.pct)}% of the limits this week; the limit is ${max}%.`), updatedAt: at, blocks, lastId: blocks.length, log: [{ at, what: Ts('Завёл сам Экран: доля выше меры', 'Created by Ekran: the share is over the limit'), changed: blocks.map((b) => b.id) }] });
    write(F.graph, g);
    return Ts(
      `РАСХОД ЭКРАНА: ${num(r.week.pct)}% лимитов проекта за ${r.week.days} дн., мера — ${max}%. Экран завёл пузырь ${id} с разбором, что съело. В свою очередь разбери его: что лишнее, и предложи пользователю, что убрать (решает он).`,
      `EKRAN'S SPENDING: ${num(r.week.pct)}% of the project's limits in ${r.week.days} days, the limit is ${max}%. Ekran created bubble ${id} with what ate it. In turn, work out what is extra and suggest to the user what to remove (the user decides).`,
    );
  } finally {
    release();
  }
}

/** Задача, над которой сейчас работает главный чат: фокус дня, если он в работе; иначе последняя взятая в работу из не отданных помощникам. */
const currentBubble = (g) => {
  const working = g.bubbles.filter((b) => !b.archived && b.status === 'working').sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt));
  return working.find((b) => b.id === g.focus?.id)?.id ?? working.find((b) => !b.parallel)?.id ?? null;
};

/**
 * Действие Claude обычными словами — для строки «что я делаю сейчас». null — действие служебное, строку не трогаем.
 * У команд в терминале берём описание, которое Claude сам пишет к каждой команде: оно уже на языке пользователя.
 */
/**
 * «В работе» должно значить «чат делает это сейчас» (пузырь stale-work, 07.12.2026). Обход проектов нашёл задачи, которые
 * часами и ночами стояли «в работе», хотя никто ничего не делал: ход прервали (конец хода тогда не срабатывает),
 * в подключённых проектах конец хода вообще не смотрел на статус, отдельный чат давно молчал, а его пузырь считался занятым.
 * Последнее действие по каждой задаче — из строки «сейчас», списка помощников и отдельных чатов.
 */
const IDLE_MIN = Math.max(1, Number(process.env.SCREEN_IDLE_MIN) || 30);
function liveMarks() {
  const t = Date.now();
  const by = new Map();
  let main = 0;
  const bump = (id, at) => {
    const v = +new Date(at) || 0;
    if (id && v > (by.get(id) ?? 0)) by.set(id, v);
  };
  // «упёрся в лимит — продолжу в 18:05»: до сброса лимита задача не брошена, её продолжит сторож
  const atOf = (x) => (Date.parse(x?.until ?? '') > t ? new Date(t).toISOString() : x?.at);
  const cur = read(F.now, {}) ?? {};
  if (cur.main) {
    main = +new Date(atOf(cur.main)) || 0;
    bump(cur.main.bubble, atOf(cur.main));
  }
  for (const h of Object.values(cur.helpers ?? {})) bump(h?.bubble, atOf(h));
  for (const h of [read(F.helpers, [])].flat()) bump(h?.bubble, h?.at);
  // все пузыри отдельного чата, а не только первый; ход чата идёт — его задачи не брошены (пузырь side-chat-many)
  for (const c of [read(F.chats, [])].flat()) for (const id of chatIds(c)) bump(id, sideBusy(c) ? new Date(t).toISOString() : c?.at);
  // отдельный чат только что запущен (chat link) и ещё не сделал шага — его задача не брошена
  for (const c of [read(F.sidechats, [])].flat()) bump(c?.bubble, c?.since);
  return { by, main };
}
/** Задачи «в работе», по которым никто ничего не делал IDLE_MIN минут. Пока главный чат действует — не трогаем: он разберётся в конце хода. */
function staleWorking(g, minutes = IDLE_MIN) {
  const { by, main } = liveMarks();
  const t = Date.now();
  const lim = minutes * 60e3;
  if (t - main < lim) return [];
  return g.bubbles.filter((b) => !b.archived && b.status === 'working' && !b.autopilot?.on && t - Math.max(+new Date(b.updatedAt) || 0, by.get(b.id) ?? 0) >= lim);
}
/** Вернуть брошенные задачи в очередь: статус «новая» и строка в истории, почему. */
// «Claude вернётся сам» и «нужно твоё действие» одновременно — противоречие: раз Claude вернётся к сроку сам,
// от пользователя ничего не нужно (пузырь later-hide, снимок из проекта 07.12.2026). Такая задача — «новая» до срока.
function laterClash(g, t = Date.now()) {
  return g.bubbles.filter((b) => !b.archived && b.remind?.who === 'claude' && !b.reminded && +new Date(b.remind.at) > t && (b.status === 'waiting' || b.status === 'blocked'));
}
function healLater(g, list) {
  const at = now();
  for (const b of list) {
    (b.history ??= []).push({ at, type: 'status', from: b.status, to: 'new', by: 'screen', note: T('Claude вернётся к задаче сам — от тебя ничего не нужно', 'Claude comes back to the task by itself — nothing is needed from you') });
    b.status = 'new';
    delete b.needs;
    delete b.noButtons;
    b.updatedAt = at;
  }
  if (list.length) {
    g.updatedAt = at;
    write(F.graph, g);
  }
  return list.map((b) => b.id);
}
/**
 * Чей ход держит задачу «в работе» (пузырь bubble-stress, находка S1 разбора проекта студии): конец хода или «стоп» в одном чате
 * возвращал в очередь и задачу, которую ведёт другой чат — незаписанный (второе окно, запуск по расписанию). Запоминаем номер
 * чата, взявшего задачу; чужую задачу конец хода не трогает, пока по ней было движение за IDLE_MIN минут, — дальше её вернёт сторож.
 */
function takeWork(b, to) {
  const sid = process.env.CLAUDE_CODE_SESSION_ID || '';
  if (to === 'working' && sid) b.workSid = sid;
  else if (to !== 'working' || b.workSid !== sid) delete b.workSid;
}
function foreignWork(sid, marks = liveMarks()) {
  const t = Date.now();
  return (b) => !!b.workSid && b.workSid !== sid && t - Math.max(+new Date(b.updatedAt) || 0, marks.by.get(b.id) ?? 0) < IDLE_MIN * 60e3;
}
/** Подпись «что нужно» из вопроса отчёта — как её берёт status waiting. */
const qLabel = (q) => String(q.question).replace(/\s+/g, ' ').replace(/^\d+\.\s*/, '').slice(0, 90);
/** Бывший отдельный чат (отпустил пузырь командой chat off): он не главный. Иначе сторож будил его на чужую очередь
 *  и чужие сценки (пузырь side-watch-foreign: чат стресс-теста дважды разбудили не его делом). */
const retiredChat = (sid) => !!sid && [read(F.retired, [])].flat().some((x) => x?.session === sid);
function resetIdle(g, ids, why, opts = {}) {
  const at = now();
  const out = [];
  for (const b of g.bubbles) {
    if (!ids.includes(b.id) || b.status !== 'working') continue;
    // До «в работе» задача ждала пользователя и так и не дождалась: возвращаем «ждёт тебя» с той же подписью, не в очередь.
    // «Ждёт ответа» — только пока вопрос открыт: ответил — дальше ход за Claude, обычная очередь.
    const held = b.held;
    delete b.held;
    delete b.workSid;
    // «Ждёт его действия», а он после этого написал про пузырь (в чате, словами привязанными к нему, или комментарием) — дело
    // сделано или ответ дан: прежнюю плашку не поднимаем (журнал проекта с роликами, 18.12.2026: красная плашка вернулась
    // после его «да», дважды; снялась только через status new)
    const t0 = +new Date(held?.since ?? 0) || 0;
    const acted = held?.status === 'blocked' && t0 > 0 && (lastOwnMessageAt(b.id) >= t0 || loadComments().some((c) => c.bubbleId === b.id && c.author === 'user' && +new Date(c.at) >= t0));
    let back = held && ((held.status === 'blocked' && !acted) || (held.status === 'waiting' && questions(b.id, loadComments()).open.length)) ? held : null;
    // и без прежнего «ждёт»: за ход в отчёт лёг вопрос с кнопками, а статус «ждёт» поставить не успели — от пользователя нужен ответ,
    // очередь с цифрой была бы неправдой (пузырь bubble-stress: стресс-тест ловил «следующая» под открытым вопросом)
    if (!back) {
      const q0 = questions(b.id, loadComments()).shown.find((q) => !q.later);
      if (q0) back = { status: 'waiting', needs: qLabel(q0) };
    }
    if (back) {
      (b.history ??= []).push({ at, type: 'status', from: 'working', to: back.status, by: 'screen', note: T(`за ход не доделано, а задача по-прежнему ждёт тебя: ${back.needs}`, `not finished during the turn, and the task still waits for you: ${back.needs}`) });
      b.status = back.status;
      b.needs = back.needs;
      b.updatedAt = at;
      out.push(b.id);
      continue;
    }
    (b.history ??= []).push({ at, type: 'status', from: 'working', to: 'new', by: 'screen', note: why, ...(opts.stop ? { stop: true } : {}) });
    b.status = 'new';
    // «стоп» пользователя (пузырь logic-audit): задача не просто в очереди — её остановил человек. Сама не берётся
    // и сторож её не будит, пока человек не вернёт её в работу (или Claude не возьмёт по его слову)
    if (opts.stop) b.stopped = { at, why };
    b.updatedAt = at;
    out.push(b.id);
  }
  if (out.length) {
    g.updatedAt = at;
    write(F.graph, g);
  }
  return out;
}

const nowPhrase = (ev) => {
  const tool = String(ev.tool_name ?? '');
  const inp = ev.tool_input ?? {};
  const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim().replace(/[.…]+$/, '');
  let text = null;
  // Codex и Antigravity не пишут описаний к командам — строку строим из самой команды
  const shell = ['Bash', 'shell', 'local_shell', 'exec_command', 'run_command'].includes(tool);
  if (shell) text = clean(inp.description) || cmdPhrase(inp.command ?? inp.cmd ?? inp.CommandLine ?? inp.commandLine);
  else if (tool === 'Read' || /^(read_file|view_file)$/.test(tool)) text = 'Читает файл';
  else if (tool === 'Edit' || tool === 'Write' || tool === 'NotebookEdit' || /^(apply_patch|write_file|edit_file|write_to_file|replace_file_content|multi_replace_file_content)$/.test(tool)) text = 'Правит файл';
  else if (tool === 'Glob' || tool === 'Grep' || /^(grep_search|find_by_name|list_dir|codebase_search)$/.test(tool)) text = 'Ищет в файлах';
  else if (tool === 'search_web' || tool === 'web_search') text = clean(inp.query) ? `Ищет в интернете: ${clean(inp.query)}` : 'Ищет в интернете';
  else if (tool === 'read_url_content') text = 'Читает страницу в интернете';
  else if (/^browser_/.test(tool)) text = 'Смотрит в браузере';
  else if (tool === 'call_mcp_tool' || /^mcp_/.test(tool) && !tool.startsWith('mcp__')) text = 'Работает с подключённым сервисом';
  else if (tool === 'Agent') text = clean(inp.description) ? `Отдаёт помощнику: ${clean(inp.description)}` : 'Зовёт помощника';
  else if (tool === 'WebSearch') text = clean(inp.query) ? `Ищет в интернете: ${clean(inp.query)}` : 'Ищет в интернете';
  else if (tool === 'WebFetch') text = 'Читает страницу в интернете';
  else if (tool === 'Skill') text = 'Открывает инструкцию';
  else if (/^mcp__(Claude_Browser|claude-in-chrome|computer-use)__/.test(tool)) text = 'Смотрит в браузере';
  else if (/^mcp__(ccd_|visualize|terminal)/.test(tool) || ['ToolSearch', 'AskUserQuestion', 'SendUserFile', 'ScheduleWakeup', 'ListAgents', 'SendMessage', 'TaskStop'].includes(tool)) return null;
  else if (tool.startsWith('mcp__')) text = 'Работает с подключённым сервисом';
  else return null;
  return text.length > 90 ? `${text.slice(0, 89).trimEnd()}…` : text;
};

/**
 * Главный чат будит помощника, который уже закончил (SendMessage на его номер): тот снова работает,
 * а хук Agent этого не видит — без записи пузырь стоит «в работе» без значка, и сторож гонит чат (05.12.2026).
 * Снимет запись SubagentStop, как у обычного помощника.
 */
function wokeHelper(ev) {
  if (ev.agent_id || ev.tool_name !== 'SendMessage' || (ev.hook_event_name ?? 'PreToolUse') !== 'PreToolUse') return;
  const to = String(ev.tool_input?.to ?? '');
  if (!/^a[0-9a-f]{12,}$/.test(to)) return;
  const release = acquire(DATA, 'хук: помощники', 2000);
  try {
    let all = [];
    try {
      all = JSON.parse(fs.readFileSync(F.helpers, 'utf8'));
    } catch {
      all = [];
    }
    if (!Array.isArray(all)) all = [];
    const g = loadGraph();
    const working = g.bubbles.filter((b) => !b.archived && b.status === 'working').sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt));
    const bubble = (g.focus?.id && working.find((b) => b.id === g.focus.id)?.id) || working[0]?.id || null;
    const title = String(ev.tool_input?.summary ?? 'Помощник продолжает').replace(/\s+/g, ' ').trim().slice(0, 80);
    all = all.filter((h) => h.id !== to);
    all.push({ id: to, title, kind: 'resumed', bubble, at: now() });
    write(F.helpers, all);
  } catch {
    /* хук не должен мешать работе */
  } finally {
    release();
  }
}

/** Команда терминала обычными словами — для программ, которые не пишут к команде описания (Codex, Antigravity). */
function cmdPhrase(raw) {
  let c = (Array.isArray(raw) ? raw.join(' ') : String(raw ?? '')).replace(/\s+/g, ' ').trim();
  c = c.replace(/^(?:\/bin\/)?(?:ba|z)?sh -l?c /, '').replace(/^['"]|['"]$/g, '');
  c = c.replace(/^(?:cd [^&;]+(?:&&|;)\s*)+/, '').replace(/^(?:[A-Z_]+=\S+\s+)+/, '');
  if (!c) return 'Выполняет команду';
  if (/screen\.mjs|^screen |npm run s\b/.test(c)) return 'Ведёт экран';
  const w = c.split(' ')[0].split('/').pop();
  if (/^(npm|npx|pnpm|yarn)$/.test(w) && /\b(test|selftest|smoke|check|tsc|lint)\b/.test(c)) return 'Запускает проверку';
  if (/^(rg|grep|ag|find|fd|ls|tree)$/.test(w)) return 'Ищет в файлах';
  if (/^(cat|head|tail|less|sed|nl|wc|jq)$/.test(w)) return 'Читает файл';
  if (/^(mkdir|cp|mv|rm|touch|ln|chmod)$/.test(w)) return 'Работает с файлами';
  if (w === 'git') return 'Работает с историей правок';
  if (/^(curl|wget)$/.test(w)) return 'Обращается к интернету';
  if (/^(npm|npx|pnpm|yarn|node|python3?|deno|bun)$/.test(w)) return 'Запускает программу';
  return 'Выполняет команду';
}

/** Текст пользователя из того, что присылает хук: без служебных вставок приложения. */
function cleanPrompt(raw) {
  let about = null;
  let block = null;
  let picked = null;
  let inReport = false;
  let text = String(raw).replace(/<launch-selected-element>[\s\S]*?<\/launch-selected-element>/g, (el) => {
    // выделена часть отчёта (текст, рисунок, строка проверки): у неё нет имени пузыря, но видно, что она внутри отчёта
    if (/rendered-at="\/src\/report\/|owners="[^"]*\b(ReportSheet|Sheet)\b/.test(el)) inReport = true;
    about ??= /"bubbleId"\s*:\s*"([^"]+)"/.exec(el)?.[1] ?? /bubbleId=\{?"([^"]+)"/.exec(el)?.[1] ?? null;
    block ??= /"blockId"\s*:\s*"([^"]+)"/.exec(el)?.[1] ?? null;
    picked ??= /<react name="([^"]+)"/.exec(el)?.[1] ?? 'элемент';
    return '';
  });
  text = text
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '')
    .replace(/^\(Content above is from the element[^\n]*\n?/gm, '')
    .replace(/^\[Image:[^\]]*\]\s*$/gm, '')
    .replace(/\r\n/g, '\n')
    .replace(/^\s+|\s+$/g, '');
  return { text, about, block, picked, inReport };
}

/** Какой отчёт сейчас открыт у пользователя: последнее событие журнала действий — «открыл», и после него нет «закрыл». */
function openBubble() {
  try {
    const lines = fs.readFileSync(path.join(DATA, 'usage.jsonl'), 'utf8').trim().split('\n').slice(-80);
    for (let i = lines.length - 1; i >= 0; i--) {
      const e = JSON.parse(lines[i]);
      if (e.e === 'close') return null;
      if (e.e === 'open') return typeof e.b === 'string' ? e.b : null;
    }
  } catch {
    /* журнала нет — не знаем */
  }
  return null;
}

/** Ключи доступа и токены в словах пользователя не сохраняем: данные экрана лежат файлами и уходят в копии. */
function hideSecrets(text) {
  return String(text)
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9a-f]{24,}\b/gi, '[ключ убран]')
    .replace(/\b(?:sk|pk|rk)[-_](?:live|test|proj|ant|or)?[-_]?[A-Za-z0-9_-]{20,}/g, '[ключ убран]')
    .replace(/\b(?:ghp|gho|ghu|ghs|github_pat)_[A-Za-z0-9_]{20,}/g, '[ключ убран]')
    .replace(/\bAIza[0-9A-Za-z_-]{30,}/g, '[ключ убран]')
    .replace(/\bAKIA[0-9A-Z]{16}\b/g, '[ключ убран]')
    .replace(/\bxox[baprs]-[A-Za-z0-9-]{10,}/g, '[ключ убран]')
    .replace(/\b(?:Bearer|Key)\s+[A-Za-z0-9._:-]{24,}/g, (m) => m.split(/\s+/)[0] + ' [ключ убран]');
}

/**
 * Сохранить сообщение пользователя из хука. Никогда не бросает ошибку: хук не должен мешать работе.
 * Возвращает строку для Claude или ''.
 */
// Не всё, что приходит в хук «сообщение», сказал человек: уведомления о фоновых задачах, отчёты помощников, отказ конца хода.
const NOTICE_RE = /^\s*(Another Claude session sent a message|\[SYSTEM NOTIFICATION|<task-notification>|<agent-message|<side-sessions-event|<ci-monitor-event|<cross-session-message|Background \(from the session that started this one\)|Start this project's dev server from \.claude\/launch\.json|Stop hook feedback:|<scheduled-task[\s>]|Permission granted for this exact call only)/;
const isNotice = (prompt) => typeof prompt === 'string' && NOTICE_RE.test(prompt.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, ''));
function autosave(input) {
  try {
    if (process.env.SCREEN_AUTOSAVE === '0' || typeof input?.prompt !== 'string') return '';
    // Не всё, что приходит в хук, сказал человек: отчёты помощников, уведомления о фоновых задачах и события приложения
    // приходят тем же путём. Во «Входящих» им не место.
    // приложение может поставить перед событием свои напоминания <system-reminder> — смотрим на то, что после них
    const head = input.prompt.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '');
    if (isNotice(input.prompt)) return '';
    if (!fs.existsSync(F.graph)) return '';
    const cp = cleanPrompt(input.prompt);
    const { block, picked } = cp;
    const text = hideSecrets(cp.text);
    // выделена часть отчёта без имени пузыря — берём тот отчёт, что сейчас открыт на экране
    const byOpen = !cp.about && cp.inReport ? openBubble() : null;
    const about = cp.about ?? (byOpen && allBubbles(loadGraph()).some((b) => b.id === byOpen) ? byOpen : null);
    if (!text || text.startsWith('/')) return '';
    guardVersion(DATA);
    const release = acquire(DATA, 'хук: сообщение', 6000);
    try {
      const numOf = (f) => parseInt(/^m-(\d+)\.json$/.exec(path.basename(f))?.[1] ?? '0', 10);
      // «последнее сообщение» — с наибольшим номером: по алфавиту m-1000 стоит раньше m-999
      const files = listFiles(F.messages).sort((a, b) => numOf(a) - numOf(b));
      const last = files.length ? read(files[files.length - 1], null) : null;
      // Один и тот же вызов хука дважды — дубль; два одинаковых «да» подряд — два разных сообщения.
      // Сообщение, сказанное, пока Claude ещё работает, приходит с тем же prompt_id, что и ход, но с другим текстом — это новое сообщение.
      const pid = typeof input.prompt_id === 'string' ? input.prompt_id : null;
      if (last && (pid ? last.promptId === pid && last.text === text : last.text === text && Date.now() - +new Date(last.at) < 5000)) return Ts(`Экран: это сообщение уже сохранено как ${last.id}.`, `Ekran: this message is already saved as ${last.id}.`);
      snapshot(DATA, { reason: 'перед сообщением пользователя' });
      const n = nextMessageNumber(DATA);
      const id = `m-${String(n).padStart(3, '0')}`;
      // sid — в каком чате сказано: конец хода другого чата (расписание, отдельный чат) не держит чужое сообщение (проект студии, 13.12:
      // запуск сводки по расписанию остановили словами, которые в ту же минуту разбирал главный чат)
      const sid = String(input.session_id ?? process.env.CLAUDE_CODE_SESSION_ID ?? '');
      const m = { id, at: input.at ?? now(), source: 'voice', text, auto: true, ...(pid ? { promptId: pid } : {}), ...(sid ? { sid } : {}) };
      if (picked) m.attachments = [{ kind: 'image', note: Ts(`выделен элемент экрана: ${picked}${about ? `, пузырь ${about}` : ''}`, `selected screen element: ${picked}${about ? `, bubble ${about}` : ''}`) }];
      if (about) m.about = about;
      if (about && block) m.aboutBlock = block;
      m.fragments = [];
      // жалоба («опять», «я же просил»): чат назовёт, что сломал, и запишет ошибку в журнал (пузырь anger-watch)
      const upset = upsetWords(text);
      if (upset.length) m.upset = { words: upset };
      write(path.join(F.messages, `${id}.json`), m);
      // счёт послушности — в общую папку сразу: основной Экран видит его без обновления проекта (пузырь obey-score)
      scorePublish();
      // В пузыре открыт вопрос — слова пользователя, скорее всего, и есть ответ: иначе вопрос останется висеть, хотя на него ответили.
      let openQ = '';
      try {
        const qs = about ? questions(about, loadComments()).open : [];
        if (qs.length) openQ = Ts(` В этом пузыре открыт вопрос ${qs.map((q) => q.id).join(', ')} — если слова пользователя отвечают на него, добавь --answer <id вопроса>.`, ` This bubble has an open question ${qs.map((q) => q.id).join(', ')} — if the user's words answer it, add --answer <question id>.`);
      } catch {
        /* подсказка необязательна */
      }
      const ask = upset.length ? `\n${slipAsk(id, upset)}` : '';
      return Ts(`Экран: сообщение сохранено само как ${id} (${text.length} зн.)${about ? `; ${byOpen && !cp.about ? `выделена часть отчёта, у пользователя открыт пузырь ${about}` : `выделен пузырь ${about}`}${block ? `, блок ${block}` : ''} — это комментарий к нему: screen comment ${about} "…" --user --via-chat${block ? ` --block ${block}` : ''}${openQ ? `.${openQ.replace(/\.$/, '')}` : ''}` : ''}. Привяжи: screen fragment ${id} <пузырь> --quote "…" или screen begin <пузырь> --msg ${id} (не просьба — screen nobubble ${id} "почему").${ask}`, `Ekran: the message was saved automatically as ${id} (${text.length} chars)${about ? `; ${byOpen && !cp.about ? `a part of a report is selected, the user has bubble ${about} open` : `bubble ${about} is selected`}${block ? `, block ${block}` : ''} — this is a comment on it: screen comment ${about} "…" --user --via-chat${block ? ` --block ${block}` : ''}${openQ ? `.${openQ.replace(/\.$/, '')}` : ''}` : ''}. Link it: screen fragment ${id} <bubble> --quote "…" or screen begin <bubble> --msg ${id} (not a request — screen nobubble ${id} "why").${ask}`);
    } finally {
      release();
    }
  } catch (e) {
    return Ts(`Экран: не удалось сохранить сообщение само (${e.message}) — сохрани командой screen message.`, `Ekran: could not save the message automatically (${e.message}) — save it with the screen message command.`);
  }
}

/**
 * Сообщение, которое хук не успел записать (пузырь wake-lost). Ноутбук только проснулся, хук «сообщение отправлено» не уложился
 * в свои 10 секунд, приложение его оборвало — слова с телефона пропали молча. Журнал разговора их помнит: в конце хода
 * сверяем последние слова человека с «Входящими» и дописываем пропущенное с его настоящим временем.
 * Только явные слова человека (origin.kind = human), не старше двух часов; убранное командой drop-message не возвращаем.
 */
const DROPPED = path.join(DATA, 'attached.dropped.json');
const LOST_FOR = 2 * 3600e3;
const TAIL = 48 * 1024 * 1024;
const flat = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
function noteDropped(m) {
  try {
    write(DROPPED, [...[read(DROPPED, [])].flat(), { at: m.at, text: flat(m.text).slice(0, 400) }].slice(-20));
  } catch {
    /* не записали — в худшем случае сообщение вернётся ещё раз */
  }
}
function saidInTranscript(file) {
  const size = fs.statSync(file).size;
  const from = Math.max(0, size - TAIL);
  const buf = Buffer.alloc(size - from);
  const fd = fs.openSync(file, 'r');
  try {
    fs.readSync(fd, buf, 0, buf.length, from);
  } finally {
    fs.closeSync(fd);
  }
  const out = [];
  let end = buf.length;
  while (end > 0 && out.length < 3) {
    const start = buf.lastIndexOf(10, end - 1) + 1;
    const line = buf.subarray(start, end);
    end = start - 1;
    if (!line.length || !line.includes('"kind":"human"')) continue;
    let d;
    try {
      d = JSON.parse(line.toString('utf8'));
    } catch {
      continue; // первая строка куска может быть обрезана
    }
    if (d.isSidechain || d.isMeta) continue;
    // сказанное посреди хода лежит вложением, начало хода — обычной записью
    const q = d.attachment?.type === 'queued_command' && d.attachment.origin?.kind === 'human' ? d.attachment.prompt : null;
    const c = q ?? (d.type === 'user' && d.origin?.kind === 'human' ? d.message?.content : null);
    const text = Array.isArray(c) ? c.filter((x) => x?.type === 'text').map((x) => x.text).join('\n') : c;
    if (typeof text === 'string' && d.timestamp) out.push({ at: d.timestamp, text, pid: d.promptId ?? null });
  }
  return out.reverse();
}
function saveLost(input) {
  try {
    if (process.env.SCREEN_AUTOSAVE === '0' || typeof input?.transcript_path !== 'string' || !fs.existsSync(input.transcript_path)) return [];
    const said = saidInTranscript(input.transcript_path).filter((x) => Date.now() - Date.parse(x.at) < LOST_FOR);
    if (!said.length) return [];
    const numOf = (f) => parseInt(/^m-(\d+)\.json$/.exec(path.basename(f))?.[1] ?? '0', 10);
    const have = listFiles(F.messages).sort((a, b) => numOf(b) - numOf(a)).slice(0, 40).map((f) => read(f, null)).filter(Boolean);
    const dropped = [read(DROPPED, [])].flat();
    const near = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) < 2 * 60e3;
    const ids = [];
    for (const x of said) {
      // бриф отдельного чата — не просьба: его и хук не сохраняет
      if (isNotice(x.text) || /^\s*\S*.*\bscreen(?:\.mjs)?["']? chat \S/.test(x.text.split('\n')[0])) continue;
      const text = flat(hideSecrets(cleanPrompt(x.text).text));
      if (!text) continue;
      // записано хуком (то же время или тот же ход) либо внесено руками позже — тогда у сообщения нет номера хода
      if (have.some((m) => flat(m.text) === text && ((x.pid && m.promptId === x.pid) || near(m.at, x.at) || (!m.promptId && Date.parse(m.at) >= Date.parse(x.at))))) continue;
      if (dropped.some((d) => d.text === text.slice(0, 400) && near(d.at, x.at))) continue;
      const id = /(m-\d+)/.exec(autosave({ prompt: x.text, prompt_id: x.pid ?? undefined, session_id: input.session_id, at: stamp(x.at) }))?.[1];
      if (id) ids.push(id);
    }
    return ids;
  } catch {
    return []; // журнал не прочитался — конец хода это не держит
  }
}

/* Что задача трогала (решение 233): Claude пишет или правит файл (Write / Edit / MultiEdit / NotebookEdit) —
   запоминаем путь у задачи, над которой он сейчас работает. Файлы, изменённые командами терминала, сюда не попадают. */
function noteTouched(ev) {
  try {
    if (!['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(ev?.tool_name)) return;
    const raw = ev.tool_input?.file_path ?? ev.tool_input?.notebook_path;
    if (typeof raw !== 'string' || !raw) return;
    const abs = path.resolve(raw);
    const proj = projectFolder();
    if (abs.startsWith(DATA + path.sep) || /^\/(private\/)?(tmp|var\/folders)\//.test(abs) || abs.includes(`${path.sep}.claude${path.sep}`)) return;
    let bubble = null;
    if (ev.agent_id) {
      try {
        bubble = JSON.parse(fs.readFileSync(F.helpers, 'utf8')).find?.((h) => h.id === ev.agent_id)?.bubble ?? null;
      } catch {
        /* список помощников не читается */
      }
    }
    bubble ??= currentBubble(loadGraph());
    if (!bubble) return;
    const file = path.join(DATA, 'touched.json');
    const all = read(file, {});
    const list = Array.isArray(all[bubble]) ? all[bubble] : [];
    const rel = abs.startsWith(proj + path.sep) ? path.relative(proj, abs) : abs;
    const prev = list.find((x) => x.path === rel);
    const kind = prev?.kind === 'added' || (ev.tool_name === 'Write' && !fs.existsSync(abs)) ? 'added' : 'modified';
    const item = { path: rel, kind, at: now(), n: (prev?.n ?? 0) + 1 };
    all[bubble] = [item, ...list.filter((x) => x.path !== rel)].slice(0, 200);
    write(file, all);
  } catch {
    /* хук не должен мешать работе */
  }
}

/** Шаги цели, которые ничего не ждут, кроме того, что берёшь сам (steps-helpers): отдать помощникам одновременно, не больше трёх. */
function helpersHint(g, goalId, mine) {
  let busy = 0;
  try {
    busy = JSON.parse(fs.readFileSync(F.helpers, 'utf8')).length;
  } catch {
    busy = 0;
  }
  const room = Math.max(0, 3 - busy);
  const free = queueList(g)
    .filter((x) => x.b.goal === goalId && !x.waits.length && x.b.id !== mine && x.b.parallel)
    .slice(0, room);
  if (free.length)
    console.log(
      Ts(`Помощникам сейчас (не ждут других шагов, не больше трёх разом): ${free.map((x) => `${x.b.id} «${x.b.title}»`).join('; ')}. Перед каждым — screen focus <id>, дело назови простыми словами; помощник пишет отчёт в свой шаг, «готово» ставишь ты после проверки.`, `For helpers now (they wait for no other steps, no more than three at once): ${free.map((x) => `${x.b.id} "${x.b.title}"`).join('; ')}. Before each one — screen focus <id>, name the job in plain words; the helper writes the report into its own step, and you set "done" after checking.`),
    );
}
export {
  primeText,
  ageWords,
  usageAsk,
  usageNudge,
  zonedMs,
  MONTHS,
  resetFromText,
  resetFromUsage,
  loadPauses,
  clearPause,
  hm,
  GEN_HOSTS,
  GEN_TOOL,
  GEN_GENERIC,
  GEN_MEDIA_NAME,
  GEN_INPUT,
  GEN_READ,
  JOB_PENDING,
  JOB_DONE,
  JOB_MEDIA,
  JOB_ID,
  GEN_BASH_READ,
  GEN_FAILED,
  bashGenStart,
  loadJobs,
  saveJobs,
  jobWait,
  jobNote,
  whenRu,
  pauseLines,
  chatsToArchive,
  archiveChatsLine,
  PULSE_EVERY,
  pulseGate,
  pulseText,
  LIMITS_EVERY,
  limitsText,
  updateLimitsLine,
  SPEND_PREFIX,
  spendAlarm,
  currentBubble,
  IDLE_MIN,
  liveMarks,
  staleWorking,
  laterClash,
  healLater,
  takeWork,
  foreignWork,
  qLabel,
  retiredChat,
  resetIdle,
  nowPhrase,
  wokeHelper,
  cmdPhrase,
  cleanPrompt,
  openBubble,
  hideSecrets,
  NOTICE_RE,
  isNotice,
  autosave,
  noteDropped,
  saveLost,
  noteTouched,
  helpersHint,
};
