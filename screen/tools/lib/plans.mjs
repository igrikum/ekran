/**
 * Сроки, напоминания, цели и автопилот, уход за идеями.
 * Часть screen.mjs (разрезан 20.12.2026, шаг 6 главного ремонта): точка входа — screen/tools/screen.mjs.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import os from 'node:os';
import { appTaskFor } from '../remind-app.mjs';
import { acquire, nextMessageNumber, guardVersion, snapshot } from '../safety.mjs';
import { DATA, F, ROOT, SELF, URL_BASE } from './paths.mjs';
import { commands, fail, now, plural, read, screenLang, T, Ts, when, write } from './core.mjs';
import { hasTopics } from './vocab.mjs';
import { allBubbles, answersOf, listFiles, loadComments, loadGraph, queueList } from './graph.mjs';
import { helpersHint } from './hooks.mjs';

// Шаг плана не обрезается (пользователь, 01.12.2026: «почему ты не дописываешь предложение»): длинный шаг делится
// на заголовок — до первой точки, двоеточия или тире — и пояснение под ним.
const planStep = (raw) => {
  const t = String(raw).trim();
  if (t.length <= 120) return { title: t, state: 'next' };
  const m = /^(.{12,120}?)(?:\.\s+|:\s+|\s+—\s+)(.+)$/s.exec(t);
  return m ? { title: m[1], text: m[2].replace(/^./, (c) => c.toUpperCase()), state: 'next' } : { title: t, state: 'next' };
};

/* Когда напомнить (решение 230): «+30m», «+2h», «+1d», «15:00», «сегодня 15:00», «завтра 10:00», «пн 10:00», «2026-11-26 10:00». */
function parseWhen(str, base = new Date()) {
  // обычная запись даты: «13.12 14:43», «09.12.2026 10:00», «2026-12-13» (без времени — 10:00), «через 2 часа»
  // (пузырь patch-hunt: разборщик не знал её, и напоминание отказывало)
  const t = String(str ?? '').trim().toLowerCase().replace(/^через\s+(\d+)\s*(минут[уы]?|мин|час(?:а|ов)?|ч|дн(?:я|ей)|день|д)$/, (_, n, u) => `+${n}${/^мин/.test(u) ? 'm' : /^(час|ч)/.test(u) ? 'h' : 'd'}`);
  let dm = /^(\d{1,2})\.(\d{1,2})(?:\.(\d{2,4}))?(?:[ ,]+(?:в\s+)?(\d{1,2})[:.](\d{2}))?$/.exec(t);
  if (dm) {
    const y = dm[3] ? (dm[3].length === 2 ? 2000 + +dm[3] : +dm[3]) : base.getFullYear();
    const d = new Date(y, +dm[2] - 1, +dm[1], dm[4] ? +dm[4] : 10, dm[5] ? +dm[5] : 0, 0, 0);
    if (!dm[3] && +d <= +base) d.setFullYear(d.getFullYear() + 1);
    return d;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return new Date(`${t}T10:00:00`);
  let m = /^\+(\d+)\s*(m|min|мин|h|ч|d|д)$/.exec(t);
  if (m) {
    const n = +m[1], u = m[2];
    return new Date(+base + n * (/^(m|min|мин)$/.test(u) ? 60e3 : /^(h|ч)$/.test(u) ? 3600e3 : 864e5));
  }
  m = /^(\d{4}-\d{2}-\d{2})[ t](\d{1,2}):(\d{2})$/.exec(t);
  if (m) return new Date(`${m[1]}T${m[2].padStart(2, '0')}:${m[3]}:00`);
  const days = { 'вс': 0, 'пн': 1, 'вт': 2, 'ср': 3, 'чт': 4, 'пт': 5, 'сб': 6, sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
  m = /^(?:(сегодня|today|завтра|tomorrow|вс|пн|вт|ср|чт|пт|сб|sun|mon|tue|wed|thu|fri|sat)\s+)?(?:в\s+)?(\d{1,2}):(\d{2})$/.exec(t);
  if (!m) return null;
  const d = new Date(base);
  d.setHours(+m[2], +m[3], 0, 0);
  const w = m[1];
  if (w === 'завтра' || w === 'tomorrow') d.setDate(d.getDate() + 1);
  else if (w && w in days) {
    let add = (days[w] - d.getDay() + 7) % 7;
    if (add === 0 && +d <= +base) add = 7;
    d.setDate(d.getDate() + add);
  } else if (!w && +d <= +base) d.setDate(d.getDate() + 1);
  return d;
}

/* Срок «к какому дню» (решение 248): день без времени — «пт», «завтра», «сегодня», «2026-12-05» — значит до конца этого дня.
   Со временем — как у напоминания. Справка обещала «пт», а принималось только «пт 10:00» (ночная проверка 27.11). */
function parseDue(str, base = new Date()) {
  const t = String(str ?? '').trim().toLowerCase();
  const end = (d) => (d.setHours(23, 59, 0, 0), d);
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return new Date(`${t}T23:59:00`);
  const dm = /^(\d{1,2})\.(\d{1,2})(?:\.(\d{2,4}))?$/.exec(t);
  if (dm) return new Date(dm[3] ? (dm[3].length === 2 ? 2000 + +dm[3] : +dm[3]) : base.getFullYear(), +dm[2] - 1, +dm[1], 23, 59, 0, 0);
  const days = { 'вс': 0, 'пн': 1, 'вт': 2, 'ср': 3, 'чт': 4, 'пт': 5, 'сб': 6, sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
  const d = new Date(base);
  if (t === 'сегодня' || t === 'today') return end(d);
  if (t === 'завтра' || t === 'tomorrow') return end((d.setDate(d.getDate() + 1), d));
  if (t === 'послезавтра') return end((d.setDate(d.getDate() + 2), d));
  if (t in days) return end((d.setDate(d.getDate() + ((days[t] - d.getDay() + 7) % 7)), d));
  return parseWhen(str, base);
}

/* Уведомление «ждёт тебя» (решение 229): пузырь перешёл в «ждёт» — на компьютере всплывает уведомление системы,
   даже если Экран закрыт или в фоне. Выключается в настройках («Уведомлять, когда Claude ждёт тебя»).
   Не шлём из проверок (SCREEN_OFF) и с копий данных во временных папках. Пока только macOS. */
function notifyWaiting(b) {
  try {
    if (process.env.SCREEN_OFF === '1' || process.env.SCREEN_NO_NOTIFY === '1' || process.platform !== 'darwin') return;
    if (read(F.settings, {})?.notifyWaiting === false) return;
    if (/^\/(private\/)?(tmp|var\/folders)\//.test(DATA)) return;
    const name = read(F.graph, {})?.project?.name ?? 'Экран';
    const q = (t) => String(t).replace(/[\\"]/g, ' ').replace(/\s+/g, ' ').slice(0, 180);
    // шаг цели (решение 277): в уведомлении видно, какой цели этот шаг
    const goal = b.goal ? read(F.graph, {})?.bubbles?.find((x) => x.id === b.goal) : null;
    const script = `display notification "${q(b.needs ?? b.summary ?? '')}" with title "${q(name)}: ждёт тебя" subtitle "${q(goal ? `${goal.title}, шаг: ${b.title}` : b.title)}"`;
    spawn('osascript', ['-e', script], { detached: true, stdio: 'ignore' }).unref();
  } catch {
    /* уведомление не обязательно: не вышло — пузырь всё равно золотой на экране */
  }
}

/* ───── напоминания: одна проверка сроков на всю программу (пузырь screen-schema, противоречие 10) ─────
   Раньше сроки смотрел только сервер экрана: закрыт экран — напоминание молчит, хотя чат открыт и сторож ждёт.
   Теперь проверка живёт здесь, и зовут её оба: сервер (screen remind tick раз в 30 секунд) и сторож чата (сам, раз в 30 секунд).
   Кто первым взял замок — тот и сработал; второй увидит, что срок уже снят. */

/**
 * «Спрятать до…» (find-snooze, как snooze в Linear): пузырь спрятан до срока, но вернётся раньше, если по нему появилось
 * новое от Claude — отчёт, комментарий или смена статуса. Считается с момента, как спрятали (или прошлого раннего возврата).
 * Свои действия пользователя не в счёт: он их и так видел. Возвращает, что именно нового, или null.
 */
function snoozeNews(b, comments, t = Date.now()) {
  const r = b?.remind;
  if (!r?.news || r.who !== 'me' || b.reminded || b.archived || b.status === 'done' || b.status === 'idea' || !(Date.parse(r.at) > t)) return null;
  const since = Date.parse(r.newsFrom ?? r.setAt ?? '');
  if (!Number.isFinite(since)) return null;
  // команды пишут время с точностью до секунды, а отметку «спрятал» — до миллисекунды: сравниваем по секундам
  const from = Math.floor(since / 1000) * 1000;
  const after = (at) => Date.parse(at) >= from;
  const h = [...(b.history ?? [])].reverse().find((e) => e.by === 'claude' && (e.type === 'report' || e.type === 'status') && after(e.at));
  const c = comments.find((x) => x.bubbleId === b.id && x.author === 'claude' && after(x.at));
  if (h?.type === 'report') return { kind: 'report', ru: 'Claude дописал отчёт', en: 'Claude updated the report' };
  if (c) return { kind: 'reply', ru: 'Claude ответил в разговоре', en: 'Claude replied in the thread' };
  if (h?.type === 'status') return { kind: 'status', ru: 'Claude сменил статус', en: 'Claude changed the status' };
  return null;
}

/** Пришёл ли хоть один срок (или новое у спрятанного) — без замка, только чтение: проверка зовётся часто. */
function remindDue(t = Date.now()) {
  const g = read(F.graph, null);
  const bs = g?.bubbles ?? [];
  if (bs.some((b) => b.remind?.at && !b.archived && Date.parse(b.remind.at) <= t)) return true;
  const hid = bs.filter((b) => b.remind?.news);
  return hid.length > 0 && hid.some((b) => snoozeNews(b, loadComments(), t));
}

/**
 * Напоминание само начинает чат (пузырь remind-starts-chat). Программа не может сама поставить задачу в приложении Claude —
 * она печатает Claude всё готовое: имя, время, текст. Нет инструмента (терминал, не приложение) — ничего не теряется: напомнит сторож.
 */
function remindAppHint(b, when, hadApp, opt = {}) {
  const t = appTaskFor(b, when, { root: ROOT, data: DATA, folder: process.env.CLAUDE_PROJECT_DIR || process.cwd(), script: SELF, lang: screenLang() });
  const { cmd, go, ...task } = t;
  if (opt.json) return console.log(JSON.stringify({ appTask: task, update: !!hadApp }));
  const sched = task.cronExpression ? `cronExpression: ${task.cronExpression}` : `fireAt: ${task.fireAt}`;
  console.log(
    [
      hadApp
        ? Ts(`ЧТОБЫ СРАБОТАЛО И ПРИ ЗАКРЫТЫХ ЧАТАХ: задача «${hadApp}» в приложении Claude уже есть — передвинь её (update_scheduled_task, taskId ${hadApp}, ${sched}), потом screen remind ${b.id} --app ${hadApp}.`, `TO FIRE EVEN WITH EVERY CHAT CLOSED: the task "${hadApp}" already exists in the Claude app — move it (update_scheduled_task, taskId ${hadApp}, ${sched}), then screen remind ${b.id} --app ${hadApp}.`)
        : Ts(`ЧТОБЫ СРАБОТАЛО И ПРИ ЗАКРЫТЫХ ЧАТАХ: поставь задачу в приложении Claude (инструмент create_scheduled_task), потом screen remind ${b.id} --app <taskId из ответа>. Инструмента нет — пропусти: напомнит сторож открытого чата, как раньше.`, `TO FIRE EVEN WITH EVERY CHAT CLOSED: create a task in the Claude app (the create_scheduled_task tool), then screen remind ${b.id} --app <taskId from its answer>. No such tool — skip it: the watcher of an open chat reminds you, as before.`),
      `  taskId: ${hadApp || task.taskId}`,
      `  ${sched}`,
      `  title: ${task.title}`,
      `  description: ${task.description}`,
      `  prompt: ${JSON.stringify(task.prompt)}`,
    ].join('\n'),
  );
}

/**
 * screen remind run <id> <задача> — первая команда чата, который в срок начала задача приложения Claude.
 * Сначала проверяет сроки (как сторож), потом говорит: «ВОЗЬМИ» с командами или «НЕ НАДО» с причиной.
 */
function remindRun(id, task) {
  if (!id) fail('screen remind run <id> <задача>');
  remindTick({ notify: false });
  const g = read(F.graph, null);
  const b = g?.bubbles.find((x) => x.id === id);
  const no = (ru, en) => console.log(Ts(`НЕ НАДО: ${ru}`, `NOT NEEDED: ${en}`));
  if (!b) return no(`задачи ${id} на экране нет`, `there is no task ${id} on the screen`);
  if (b.archived) return no(`задача ${id} на Изнанке`, `task ${id} is archived`);
  if (b.status === 'done') return no(`задача ${id} уже готова`, `task ${id} is already done`);
  if (b.status === 'working') return no(`задачей ${id} уже занят другой чат`, `another chat is already working on task ${id}`);
  const msgs = listFiles(F.messages).map((f) => read(f, null)).filter((m) => m?.remind === id && !(m.fragments ?? []).length && !m.noBubble);
  const m = msgs.filter((x) => !task || !x.appTask || x.appTask === task).sort((a, c) => Date.parse(c.at) - Date.parse(a.at))[0];
  if (!m) {
    if (b.remind?.who === 'claude' && Date.parse(b.remind.at) > Date.now()) return no(`напоминание перенесено на ${when(b.remind.at)}`, `the reminder was moved to ${new Date(b.remind.at).toLocaleString('en-GB')}`);
    return no(`напоминание уже разобрал другой чат`, `another chat has already handled the reminder`);
  }
  const { cmd } = appTaskFor(b, new Date(), { root: ROOT, data: DATA, folder: process.env.CLAUDE_PROJECT_DIR || process.cwd(), script: SELF, lang: screenLang() });
  console.log(
    Ts(
      `ВОЗЬМИ: напоминание о задаче ${id} «${b.title}»${m.text.includes(' — ') ? ` (${m.text.split(' — ').slice(1).join(' — ').replace(/\.$/, '')})` : ''}.\nКоманды: ${cmd} chat ${id} && ${cmd} begin ${id} --msg ${m.id}\nДальше: ${cmd} show ${id} — и продолжай задачу по её отчёту. Закончил — ${cmd} finish ${id} <отчёт>.`,
      `TAKE IT: a reminder about task ${id} “${b.title}”.\nCommands: ${cmd} chat ${id} && ${cmd} begin ${id} --msg ${m.id}\nNext: ${cmd} show ${id} — and carry on with the task from its report. Done — ${cmd} finish ${id} <report>.`,
    ),
  );
}

/**
 * Срок пришёл. Тебе — пузырь «ждёт тебя» и уведомление. Claude — просьба во «Входящие», сторож будит чат.
 * Берёт замок сам; вызывать вне замка. Возвращает сработавшие.
 */
function remindTick({ notify = true } = {}) {
  const t = Date.now();
  if (!remindDue(t)) return [];
  guardVersion(DATA);
  const release = acquire(DATA, 'напоминание', 3000);
  const fired = [];
  try {
    const g = read(F.graph, null);
    if (!g) return [];
    const at = now();
    const cms = loadComments();
    for (const b of g.bubbles ?? []) {
      const r = b.remind;
      // «Спрятать до…»: срок не пришёл, но по пузырю новое от Claude — возвращается раньше (find-snooze)
      const news = snoozeNews(b, cms, t);
      if (news) {
        fired.push({ id: b.id, who: 'me', title: b.title, note: T(`Вернулся раньше: ${news.ru}`, `Back early: ${news.en}`), early: true });
        b.reminded = { at, note: r.note ?? '', before: b.status, needsBefore: b.status === 'waiting' || b.status === 'blocked' ? b.needs : undefined, early: news.kind, news: true };
        b.status = 'waiting';
        b.needs = T(`Напоминание: вернулся раньше — ${news.ru}`, `Reminder: back early — ${news.en}`);
        (b.history ??= []).push({ at, type: 'note', by: 'screen', note: T(`Вернулся раньше срока: ${news.ru}`, `Back before its time: ${news.en}`) });
        // повтор остаётся по расписанию; разовое напоминание сработало — его больше нет
        if (r.every) r.newsFrom = at;
        else delete b.remind;
        b.updatedAt = at;
        continue;
      }
      if (!r?.at || b.archived || Date.parse(r.at) > t) continue;
      // срок прошёл больше двух минут назад — экран и чат были закрыты или компьютер спал
      fired.push({ id: b.id, who: r.who, title: b.title, note: r.note, late: t - Date.parse(r.at) > 120_000 });
      if (r.who === 'claude') {
        fs.mkdirSync(F.messages, { recursive: true });
        const n = nextMessageNumber(DATA);
        const m = { id: `m-${String(n).padStart(3, '0')}`, at, source: 'text', via: 'screen', remind: b.id, text: T(`Напоминание для Claude: вернуться к задаче «${b.title}» (${b.id})${r.note ? ` — ${r.note}` : ''}.`, `A reminder for Claude: come back to the task “${b.title}” (${b.id})${r.note ? ` — ${r.note}` : ''}.`), auto: true, fragments: [], ...(r.app ? { appTask: r.app } : {}) };
        write(path.join(F.messages, `${m.id}.json`), m);
      } else {
        // сработало тебе: пузырь золотой, пока не скажешь «Готово» или не отложишь (действие remindDone на экране).
        // Повторное срабатывание (отложил — снова пришло): прежний статус берём из прошлой отметки; давняя отметка не в счёт
        const again = b.reminded && b.status === 'waiting' && String(b.needs ?? '').startsWith('Напоминание:') ? b.reminded : null;
        b.reminded = { at, note: r.note ?? '', before: again ? (again.before ?? 'new') : b.status, needsBefore: again ? again.needsBefore : b.status === 'waiting' || b.status === 'blocked' ? b.needs : undefined, ...(r.news ? { news: true } : {}) };
        b.status = 'waiting';
        b.needs = `Напоминание: ${r.note || b.title}`;
      }
      (b.history ??= []).push({ at, kind: 'remind', by: 'screen', note: r.who === 'claude' ? 'напоминание для Claude' : 'напоминание тебе' });
      if (r.every) {
        const next = new Date(r.at);
        while (+next <= t || (r.every === 'weekdays' && (next.getDay() === 0 || next.getDay() === 6))) {
          if (r.every === 'day' || r.every === 'weekdays') next.setDate(next.getDate() + 1);
          else if (r.every === 'week') next.setDate(next.getDate() + 7);
          else next.setMonth(next.getMonth() + 1);
        }
        r.at = next.toISOString();
      } else delete b.remind;
      b.updatedAt = at;
    }
    if (fired.length) {
      g.updatedAt = at;
      write(F.graph, g);
    }
  } finally {
    release();
  }
  if (notify && fired.length) remindNotify(fired);
  return fired;
}

/** Уведомление системы о сработавших «тебе» (те же выключатели, что у «ждёт тебя»). Пропущенных несколько — одно на всех (решение 243). */
function remindNotify(fired) {
  try {
    if (process.env.SCREEN_OFF === '1' || process.env.SCREEN_NO_NOTIFY === '1' || process.platform !== 'darwin') return;
    if (read(F.settings, {})?.notifyWaiting === false || /^\/(private\/)?(tmp|var\/folders)\//.test(DATA)) return;
    const q = (x) => String(x).replace(/[\\"]/g, ' ').replace(/\s+/g, ' ').slice(0, 160);
    const say = (title, sub, text) => spawn('osascript', ['-e', `display notification "${q(text)}" with title "${q(title)}" subtitle "${q(sub)}"`], { detached: true, stdio: 'ignore' }).unref();
    const mine = fired.filter((f) => f.who !== 'claude');
    const late = mine.filter((f) => f.late);
    if (late.length > 1) say('Экран: напоминания', `Пока Экран и чат были закрыты, сработало ${late.length}`, late.map((f) => f.title).join(', '));
    for (const f of mine) if (!(late.length > 1 && f.late)) say('Экран: напоминание', f.title, f.note || 'Пора вернуться к задаче');
  } catch {
    /* уведомление не обязательно: пузырь всё равно золотой на экране */
  }
}
/** Автопилот (решение 239): шаги цели — пузыри с полем goal; у цели — autopilot { on, limit, ran }. */
// Шаги цели (решение 257) — та же мера, что stepsOf в интерфейсе: все, кроме отменённых и отложенных в Копилку; принятый готовый
// шаг остаётся в счёте. По порядку: поле step, иначе хвост id.
const stepNo = (x) => x.step ?? (parseInt(String(x.id).split('-').pop(), 10) || 0);
const goalSteps = (g, id) => g.bubbles.filter((x) => x.goal === id && x.status !== 'idea' && !(x.archived && x.status !== 'done')).sort((a, b) => stepNo(a) - stepNo(b));
/** Вопрос автопилота в пузыре цели: блок needs с id q-ap-… — ответ «Запустить» / «Продолжить» экран исполняет сам. */
function askAutopilot(goalId, question, options) {
  const qid = `q-ap-${Date.now().toString(36).slice(-5)}`;
  const tmp = path.join(os.tmpdir(), `screen-ap-${process.pid}.json`);
  fs.writeFileSync(tmp, JSON.stringify({ add: [{ first: true, type: 'needs', items: [{ id: qid, question, options }] }] }));
  try {
    commands.report({ pos: [goalId, tmp], opt: { what: question, long: 'вопрос автопилота' } });
  } finally {
    fs.rmSync(tmp, { force: true });
  }
  commands.status({ pos: [goalId, 'waiting'], opt: { needs: question } });
}
/** Шаг цели готов: автопилот считает шаги, на лимите встаёт на паузу с вопросом, в конце просит закрыть цель. */
function autopilotAfterStep(goalId) {
  const g = loadGraph();
  const goal = g.bubbles.find((x) => x.id === goalId);
  if (!goal?.autopilot?.on) return;
  const steps = goalSteps(g, goalId);
  const left = steps.filter((x) => x.status !== 'done');
  goal.autopilot.ran = (goal.autopilot.ran ?? 0) + 1;
  const done = steps.length - left.length;
  if (!left.length) {
    goal.autopilot.on = false;
    goal.autopilot.finished = now();
    g.updatedAt = now();
    write(F.graph, g);
    return console.log(Ts(`Автопилот ${goalId}: все ${steps.length} ${plural(steps.length, "шаг", "шага", "шагов")} готовы. Закрой цель: отчёт с итогом и проверкой, потом screen status ${goalId} done.`, `Autopilot ${goalId}: all ${steps.length} step${steps.length === 1 ? ' is' : 's are'} done. Close the goal: a report with the result and the check, then screen status ${goalId} done.`));
  }
  if (goal.autopilot.limit && goal.autopilot.ran >= goal.autopilot.limit) {
    goal.autopilot.on = false;
    g.updatedAt = now();
    write(F.graph, g);
    console.log(Ts(`Автопилот ${goalId}: прошёл ${goal.autopilot.ran} ${plural(goal.autopilot.ran, 'шаг', 'шага', 'шагов')} — лимит, пауза. Спрашиваю пользователя.`, `Autopilot ${goalId}: did ${goal.autopilot.ran} step${goal.autopilot.ran === 1 ? '' : 's'} — the limit, paused. Asking the user.`));
    return askAutopilot(goalId, T(`Автопилот прошёл ${goal.autopilot.ran} ${plural(goal.autopilot.ran, 'шаг', 'шага', 'шагов')} (${done} из ${steps.length}). Продолжить?`, `Autopilot has done ${goal.autopilot.ran} step${goal.autopilot.ran === 1 ? '' : 's'} (${done} of ${steps.length}). Continue?`), T(['Продолжить', 'Пауза'], ['Continue', 'Pause']));
  }
  g.updatedAt = now();
  write(F.graph, g);
  const next = queueList(g).find((x) => x.b.goal === goalId && !x.waits.length);
  console.log(Ts(`Автопилот ${goalId}: ${done} из ${steps.length}.${next ? ` Следующий шаг — ${next.b.id} «${next.b.title}»: бери сразу, без вопроса.` : ' Остальные шаги ждут ответа пользователя.'}`, `Autopilot ${goalId}: ${done} of ${steps.length}.${next ? ` Next step — ${next.b.id} "${next.b.title}": take it at once, without asking.` : " The other steps wait for the user's answer."}`));
  helpersHint(g, goalId, next?.b.id);
}

/* ───────────── идеи: старение, разбор, три в неделю (решение 293) ───────────── */
// Кнопки «Копилка» наверху нет: идеи — своя страница «Идеи», лампочка в строке внизу (решение 295). Чтобы капля не стала помойкой:
// не трогали 14 дней — тускнеет (это рисует экран), 30 дней — сама уходит на Изнанку «устарела» (обратимо: screen restore);
// сводка начала разговора называет идеи на разбор (похоже на сделанное, повтор другой идеи); раз в неделю — карточка
// «Три идеи недели» с кнопками «Берём / Позже / Убрать», ответы применяет сама программа.
const IDEA_FADE_DAYS = 14;
const IDEA_OLD_DAYS = 30;
const IDEA_WEEK_DAYS = 7;
const WEEK_PREFIX = 'ideas-week-';
const dayMs = 864e5;
const ideaAge = (b, t = Date.now()) => Math.floor((t - +new Date(b.updatedAt)) / dayMs);
const ideasState = () => read(F.ideas, {}) ?? {};
const saveIdeasState = (patch) => write(F.ideas, { ...ideasState(), ...patch });
const STALE_RE = /^(устарела|stale)\b/;
const staleReason = () => T(`устарела: ${IDEA_OLD_DAYS} дней не трогали`, `stale: untouched for ${IDEA_OLD_DAYS} days`);
/** Слова пузыря для сравнения: корни слов длиннее трёх букв из названия и описания (итог отчёта не берём: в нём заготовки вроде «отложено в Копилку»). */
function ideaWords(b) {
  const stem = (w) => (w.length > 5 ? w.slice(0, Math.max(4, w.length - 2)) : w);
  const STOP = new Set(['чтобы', 'когда', 'котор', 'который', 'можно', 'нужно', 'сразу', 'только', 'экран', 'экране', 'экрана', 'claude', 'пузыр', 'задач', 'задачи', 'задача', 'with', 'that', 'this', 'from', 'what', 'when', 'screen', 'ekran', 'bubble', 'task']);
  return new Set(
    `${b.title} ${b.summary ?? ''}`
      .toLowerCase()
      .split(/[^a-zа-яё0-9]+/i)
      .filter((w) => w.length > 3)
      .map(stem)
      .filter((w) => !STOP.has(w)),
  );
}
const overlap = (a, b) => {
  let n = 0;
  for (const w of a) if (b.has(w)) n++;
  return { n, k: n / Math.max(1, Math.min(a.size, b.size)) };
};
/* Вопрос «а ещё сделать X?» в отчёте чужой задачи — это новая задача, а не вопрос этой (пузырь one-task-bubble).
   studio.example, 13.12.2026: просили «настроить домен и выложить сайт»; Claude сам дописал в отчёт вопрос «Настроить почту
   hello@… с пересылкой в Gmail? — Да / Пока не надо». Пользователь ответил там же, разговор о почте пошёл в пузыре запуска,
   и через двадцать минут: «ты две задачи в одну смешал. Неудобно». Признаки такого вопроса: ответ «не надо» задачу не
   останавливает (значит, X без неё обходится), а предмета вопроса нет ни в названии, ни в словах пользователя к пузырю. */
const ASK_YES = /^(да|давай|делаем|делай|нужн|хочу|настраива|подключа|добавля|бер[её]м|yes|sure|let'?s|do it|take it)/i;
const ASK_NO = /не надо|не нужн|^нет\b|пока нет|позже|не сейчас|потом|обойд[её]мся|в идеи|^убрать|^no\b|not now|later|skip|to ideas|^drop/i;
const ASK_EXTRA = /не надо|не нужн|пока нет|позже|не сейчас|потом|обойд[её]мся|в идеи|not now|later|skip|to ideas/i;
const ASK_EXTRA_Q = /нуж(ен|на|но|ны) ли|заодно|ещё и|еще и|\bтакже\b|\bтоже\b|(добавить|сделать|настроить|подключить|завести) ли|\balso\b|\btoo\b|as well/i;
const ASK_PLAIN = new Set(['нужна', 'нужно', 'нужен', 'нужны', 'надо', 'сделать', 'делаем', 'делать', 'настроить', 'добавить', 'подключить', 'завести', 'сейчас', 'тебе', 'тебя', 'твой', 'твою', 'твоём', 'тобой', 'меня', 'этот', 'этого', 'этом', 'если', 'чтобы', 'потом', 'пока', 'тоже', 'также', 'заодно', 'сразу', 'будет', 'хочешь', 'давай', 'make', 'need', 'want', 'also', 'this', 'that', 'with', 'your', 'have', 'should', 'well']);
const askWords = (s) => String(s ?? '').toLowerCase().split(/[^a-zа-яё0-9]+/i).filter((w) => w.length > 3);
/** Одно слово с разными окончаниями: «почту» и «почта», «настроим» и «настроить». */
const sameRoot = (a, b) => {
  const p = Math.max(4, Math.min(a.length, b.length) - 2);
  return a.length >= 4 && b.length >= 4 && a.slice(0, p) === b.slice(0, p);
};
/** Слова пользователя к пузырю и его название: из них видно, о чём задача. */
function taskWords(b, r) {
  const said = [b.title, b.summary, b.quote];
  for (const f of listFiles(F.messages)) {
    const m = read(f, null);
    for (const fr of m?.fragments ?? []) {
      if (fr.bubble !== b.id) continue;
      if (fr.quote) said.push(fr.quote);
      else if (typeof m.text === 'string') {
        const i = m.text.indexOf(fr.from ?? '');
        const j = m.text.indexOf(fr.to ?? '', Math.max(0, i));
        said.push(i >= 0 && j >= 0 ? m.text.slice(i, j + String(fr.to ?? '').length) : `${fr.from ?? ''} ${fr.to ?? ''}`);
      }
    }
  }
  for (const c of loadComments()) if (c.bubbleId === b.id && c.author === 'user') said.push(c.text);
  for (const x of r?.blocks ?? []) if (typeof x.ask === 'string') said.push(x.ask);
  return [...new Set(said.flatMap(askWords))];
}
/** Вопрос предлагает ещё одно дело, которого в задаче нет: вернёт новые слова вопроса, иначе null. */
function strayAsk(q, words) {
  const opts = (q?.options ?? []).map((o) => String(o).trim());
  if (opts.length < 2 || !opts.some((o) => ASK_YES.test(o)) || !opts.some((o) => ASK_NO.test(o))) return null;
  if (!opts.some((o) => ASK_EXTRA.test(o)) && !ASK_EXTRA_Q.test(q.question)) return null;
  const own = [...new Set(askWords(q.question).filter((w) => !ASK_PLAIN.has(w)))];
  const fresh = own.filter((w) => !words.some((x) => sameRoot(w, x)));
  return own.length >= 2 && fresh.length >= 2 && fresh.length * 2 >= own.length ? fresh : null;
}
/** Идеи, которые стоит пересмотреть: похожи на сделанную задачу или повторяют другую идею. Пары «не повтор» (screen ideas keep) молчат. */
function ideasToReview(g, every = allBubbles(g)) {
  const keep = new Set(ideasState().keep ?? []);
  const ideas = g.bubbles.filter((b) => !b.archived && b.status === 'idea');
  const done = every.filter((b) => b.status === 'done' && !String(b.id).startsWith(WEEK_PREFIX) && !b.lesson && !/^lesson-/.test(b.id));
  const words = new Map([...ideas, ...done].map((b) => [b.id, ideaWords(b)]));
  // общие слова-заготовки («из разбора конкурентов, отложено…») не в счёт: слово, что встречается у многих, ничего не различает
  const df = new Map();
  const dfIdeas = new Map();
  for (const [id, ws] of words) for (const w of ws) (df.set(w, (df.get(w) ?? 0) + 1), ideas.some((b) => b.id === id) && dfIdeas.set(w, (dfIdeas.get(w) ?? 0) + 1));
  const common = Math.max(4, Math.round(words.size * 0.04));
  for (const [id, ws] of words) words.set(id, new Set([...ws].filter((w) => df.get(w) <= common && (dfIdeas.get(w) ?? 0) < 4)));
  const out = [];
  const pair = (a, b) => [a, b].sort().join('|');
  for (const [i, a] of ideas.entries()) {
    for (const b of ideas.slice(i + 1)) {
      const o = overlap(words.get(a.id), words.get(b.id));
      if (o.n >= 3 && o.k >= 0.4 && !keep.has(pair(a.id, b.id))) out.push({ kind: 'dup', a, b, k: o.k });
    }
    let best = null;
    for (const d of done) {
      const o = overlap(words.get(a.id), words.get(d.id));
      if (o.n >= 3 && o.k >= 0.45 && !keep.has(pair(a.id, d.id)) && (!best || o.k > best.k)) best = { kind: 'done', a, b: d, k: o.k };
    }
    if (best) out.push(best);
  }
  return out.sort((x, y) => y.k - x.k);
}
const reviewLine = (x) =>
  x.kind === 'dup'
    ? Ts(`  ${x.a.id} «${x.a.title}» ≈ идея ${x.b.id} «${x.b.title}» — повтор?`, `  ${x.a.id} "${x.a.title}" ≈ idea ${x.b.id} "${x.b.title}" — a repeat?`)
    : Ts(`  ${x.a.id} «${x.a.title}» ≈ сделано: ${x.b.id} «${x.b.title}»${x.b.archived ? ' (на Изнанке)' : ''} — уже сделано?`, `  ${x.a.id} "${x.a.title}" ≈ done: ${x.b.id} "${x.b.title}"${x.b.archived ? ' (on the Underside)' : ''} — already done?`);
/** Три лучшие идеи недели: тяжелее, со связями и словами пользователя; кого показывали недавно — в конце. */
function weekPicks(g, n = 3) {
  const shown = ideasState().shown ?? {};
  const t = Date.now();
  const linked = (b) => g.links.filter((l) => l.from === b.id || l.to === b.id).length;
  const score = (b) => b.weight * 2 + Math.min(3, linked(b)) + (b.quote ? 1 : 0) - (shown[b.id] && t - +new Date(shown[b.id]) < 21 * dayMs ? 100 : 0);
  return g.bubbles
    .filter((b) => !b.archived && b.status === 'idea')
    .sort((a, b) => score(b) - score(a) || +new Date(a.updatedAt) - +new Date(b.updatedAt))
    .slice(0, n);
}
const weekQ = (id) => `q-iw-${id}`;
/**
 * Части карточки «Три идеи недели» (пользователь, 02.12.2026: «прикладывай сразу оттуда анимашки, графику, объяснение — зачем новое рисуешь?»):
 * у каждой идеи — её собственная картинка из её отчёта (рисунок или живая сценка), её объяснение и сразу под ними её вопрос.
 * Пузыри идей заново не рисуются.
 */
function weekBlocks(picks, at) {
  const out = [];
  let n = 0;
  const id = () => `b${++n}`;
  for (const b of picks) {
    const r = read(path.join(F.reports, `${b.id}.json`), null);
    const own = r?.blocks ?? [];
    const scene = own.find((x) => x.type === 'art' || (x.type === 'play' && !String(x.src ?? '').startsWith('app:')) || x.type === 'gallery' || x.type === 'video');
    const why = [r?.tldr, b.summary].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i);
    const say = own.find((x) => x.type === 'text' && x.role !== 'more' && x.md && !x.ask);
    // картинка идёт первой и подписана названием идеи — в отчёте картинки стоят вместе, подпись не даёт их перепутать;
    // объяснение целиком — ниже, под «подробнее»
    if (scene) {
      const { id: _old, addedAt: _a, changedAt: _c, role: _r, caption: _cap, ...rest } = scene;
      out.push({ ...rest, id: id(), caption: `${b.title} — ${String(b.summary ?? '').slice(0, 140)}`, addedAt: at, changedAt: at });
    }
    out.push({ id: id(), type: 'text', ...(scene ? { role: 'more' } : {}), md: `**${b.title}**\n\n${why.join('\n\n')}${say ? `\n\n${say.md}` : ''}`, addedAt: at, changedAt: at });
    out.push({ id: id(), type: 'needs', items: [{ id: weekQ(b.id), question: T(`«${b.title}» — берём?`, `“${b.title}” — take it?`), options: T('Берём|Позже|Убрать', 'Take it|Later|Drop').split('|') }], addedAt: at, changedAt: at });
  }
  out.push({ id: id(), type: 'text', role: 'more', md: T(`**Берём** — идея становится задачей и встаёт в очередь.\n\n**Позже** — остаётся на странице «Идеи».\n\n**Убрать** — уходит на Изнанку, вернуть можно оттуда.\n\nИдею, которую ${IDEA_OLD_DAYS} дней никто не трогал, программа убирает сама.`, `**Take it** — the idea becomes a task and joins the queue.\n\n**Later** — it stays on the Ideas page.\n\n**Drop** — it goes to the Underside; it can be brought back from there.\n\nAn idea nobody touched for ${IDEA_OLD_DAYS} days is removed by the program itself.`), addedAt: at, changedAt: at });
  return out;
}
/** Ответы на карточке недели: идея → «take» | «later» | «drop». Последний ответ на вопрос главнее. */
function weekAnswers(card, comments) {
  const r = read(path.join(F.reports, `${card.id}.json`), null);
  const out = new Map();
  for (const blk of r?.blocks ?? []) {
    if (blk.type !== 'needs') continue;
    for (const q of blk.items ?? []) {
      const idea = String(q.id ?? '').startsWith('q-iw-') ? q.id.slice(5) : null;
      if (!idea) continue;
      const a = comments.filter((c) => c.bubbleId === card.id && c.author === 'user' && answersOf(c).includes(q.id)).at(-1);
      if (!a) continue;
      const i = (q.options ?? []).indexOf(String(a.text).trim());
      const v = i >= 0 ? ['take', 'later', 'drop'][i] : /^(бер|take)/i.test(a.text) ? 'take' : /^(убра|drop)/i.test(a.text) ? 'drop' : /^(позж|later)/i.test(a.text) ? 'later' : null;
      if (v) out.set(idea, { v, c: a });
    }
  }
  return out;
}
/**
 * Уход за идеями — одна запись под замком. Старит (30 дней → Изнанка), применяет ответы на карточке недели,
 * заводит новую карточку раз в неделю. Возвращает, что сделано, — для сводки. Ничего не делает, если нечего.
 */
function tidyIdeas({ week = true, force = false } = {}) {
  const g0 = read(F.graph, null);
  if (!g0 || !Array.isArray(g0.bubbles)) return { aged: [], applied: [], card: null };
  const t = Date.now();
  const st = ideasState();
  const cards0 = g0.bubbles.filter((b) => String(b.id).startsWith(WEEK_PREFIX) && !b.archived);
  const comments0 = read(F.comments, []) ?? [];
  const oldOnes = g0.bubbles.filter((b) => !b.archived && b.status === 'idea' && ideaAge(b, t) >= IDEA_OLD_DAYS);
  const answers0 = cards0.some((c) => weekAnswers(c, comments0).size > 0);
  const ideasLeft = g0.bubbles.some((b) => !b.archived && b.status === 'idea');
  const weekDue = week && ideasLeft && !cards0.length && (force || !st.weekAt || t - +new Date(st.weekAt) >= IDEA_WEEK_DAYS * dayMs);
  if (!oldOnes.length && !answers0 && !weekDue) return { aged: [], applied: [], card: null };
  let release = () => {};
  try {
    release = acquire(DATA, 'уход за идеями', 3000);
  } catch {
    return { aged: [], applied: [], card: null, busy: true };
  }
  try {
    snapshot(DATA, { reason: 'перед уходом за идеями' });
    const g = loadGraph();
    const comments = loadComments();
    const at = now();
    const aged = [];
    for (const b of g.bubbles) {
      if (b.archived || b.status !== 'idea' || ideaAge(b, t) < IDEA_OLD_DAYS) continue;
      const reason = staleReason();
      b.archived = { at, by: 'claude', reason };
      (b.history ??= []).push({ at, type: 'archived', by: 'screen', note: reason });
      aged.push(b);
    }
    // ответы на карточке недели: «Берём» — задача в очередь, «Позже» — идея остаётся (и свежеет), «Убрать» — на Изнанку
    const applied = [];
    let commentsChanged = false;
    let closed = 0;
    const shown = { ...(st.shown ?? {}) };
    for (const card of g.bubbles.filter((b) => String(b.id).startsWith(WEEK_PREFIX) && !b.archived)) {
      const ans = weekAnswers(card, comments);
      const r = read(path.join(F.reports, `${card.id}.json`), null);
      const asked = (r?.blocks ?? []).flatMap((x) => (x.type === 'needs' ? (x.items ?? []) : [])).filter((q) => String(q.id).startsWith('q-iw-'));
      for (const [id, { v, c }] of ans) {
        const b = g.bubbles.find((x) => x.id === id);
        if (!c.read) (c.read = true), (commentsChanged = true);
        if (!b || b.archived || b.status !== 'idea') continue;
        if (v === 'take') {
          (b.history ??= []).push({ at, type: 'status', from: 'idea', to: 'new', by: 'user', note: T('Взята из идей недели', 'Taken from the ideas of the week') });
          b.status = 'new';
        } else if (v === 'drop') {
          const reason = T('убрана на разборе идей недели', 'dropped at the weekly ideas review');
          b.archived = { at, by: 'user', reason };
          (b.history ??= []).push({ at, type: 'archived', by: 'user', note: reason });
        } else (b.history ??= []).push({ at, type: 'note', by: 'user', note: T('Позже — на разборе идей недели', 'Later — at the weekly ideas review') });
        b.updatedAt = at;
        shown[id] = at;
        applied.push({ id, v, title: b.title });
      }
      // на все вопросы ответили (или идеи ушли сами) — карточка своё сделала и уходит на Изнанку
      const left = asked.filter((q) => {
        const b = g.bubbles.find((x) => x.id === q.id.slice(5));
        return !ans.has(q.id.slice(5)) && b && !b.archived && b.status === 'idea';
      });
      if (asked.length && !left.length) {
        const reason = T('разбор идей недели закончен', 'weekly ideas review finished');
        if (card.status !== 'done') (card.history ??= []).push({ at, type: 'status', from: card.status, to: 'done', by: 'screen' }), (card.status = 'done');
        card.archived = { at, by: 'claude', reason };
        (card.history ??= []).push({ at, type: 'archived', by: 'screen', note: reason });
        delete card.needs;
        card.updatedAt = at;
        closed++;
      }
    }
    // новая карточка недели
    let card = null;
    const open = g.bubbles.some((b) => String(b.id).startsWith(WEEK_PREFIX) && !b.archived);
    const picks = weekDue && !open ? weekPicks(g) : [];
    if (picks.length) {
      const d = new Date();
      const p2 = (n) => String(n).padStart(2, '0');
      let id = `${WEEK_PREFIX}${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}`;
      for (let i = 2; allBubbles(g).some((b) => b.id === id); i++) id = `${WEEK_PREFIX}${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${i}`;
      const needs = T('Три идеи недели: берём, позже или убрать?', 'Three ideas of the week: take, later or drop?');
      card = {
        id,
        title: T('Три идеи недели', 'Three ideas of the week'),
        summary: T('Раз в неделю — три идеи со страницы «Идеи»: решить по каждой одной кнопкой.', 'Once a week — three ideas from the Ideas page: decide on each with one button.'),
        category: picks[0].category,
        ...(picks[0].topic && hasTopics(g) && g.topics.some((x) => x.id === picks[0].topic) ? { topic: picks[0].topic } : {}),
        status: 'waiting',
        weight: 1,
        needs,
        createdAt: at,
        updatedAt: at,
        history: [{ at, type: 'created', by: 'screen' }, { at, type: 'status', from: 'new', to: 'waiting', by: 'screen' }],
      };
      g.bubbles.push(card);
      for (const b of picks) shown[b.id] = at;
      const blocks = weekBlocks(picks, at);
      write(path.join(F.reports, `${id}.json`), { bubbleId: id, form: 'choice', tldr: T('по одной кнопке на идею — остальные идеи не мешают.', 'one button per idea — the other ideas stay out of the way.'), updatedAt: at, blocks, lastId: blocks.length, log: [{ at, what: T('Три идеи недели', 'Three ideas of the week'), changed: [] }] });
    }
    if (!aged.length && !applied.length && !card && !closed) {
      if (commentsChanged) write(F.comments, comments);
      return { aged, applied, card };
    }
    g.updatedAt = at;
    write(F.graph, g);
    if (commentsChanged) write(F.comments, comments);
    saveIdeasState({ agedAt: at, shown, ...(card ? { weekAt: at } : {}) });
    return { aged, applied, card };
  } finally {
    release();
  }
}
const tidyText = (r) => {
  const out = [];
  if (r.aged?.length) out.push(Ts(`ИДЕИ УСТАРЕЛИ: ${r.aged.length} — ${IDEA_OLD_DAYS} дней их не трогали, ушли на Изнанку (вернуть: screen restore <id>): ${r.aged.map((b) => `${b.id} «${b.title}»`).join('; ')}.`, `IDEAS WENT STALE: ${r.aged.length} — untouched for ${IDEA_OLD_DAYS} days, moved to the Underside (to bring back: screen restore <id>): ${r.aged.map((b) => `${b.id} "${b.title}"`).join('; ')}.`));
  if (r.applied?.length) out.push(Ts(`ИДЕИ НЕДЕЛИ — ответы применены: ${r.applied.map((x) => `${x.id} → ${{ take: 'взята в очередь', later: 'позже', drop: 'убрана' }[x.v]}`).join('; ')}.`, `IDEAS OF THE WEEK — answers applied: ${r.applied.map((x) => `${x.id} → ${{ take: 'taken into the queue', later: 'later', drop: 'dropped' }[x.v]}`).join('; ')}.`));
  if (r.card) out.push(Ts(`ТРИ ИДЕИ НЕДЕЛИ: карточка ${r.card.id} ждёт пользователя (${URL_BASE}/#/b/${r.card.id}). Ответы программа применит сама.`, `THREE IDEAS OF THE WEEK: card ${r.card.id} waits for the user (${URL_BASE}/#/b/${r.card.id}). The program applies the answers itself.`), Ts('Заодно пересмотри идеи сам (screen ideas): сделанное другой задачей, повторы и передуманное — screen archive <id> --reason "…".', 'Also review the ideas yourself (screen ideas): done by another task, repeats and changed minds — screen archive <id> --reason "…".'));
  return out.join('\n');
};
export {
  planStep,
  parseWhen,
  parseDue,
  notifyWaiting,
  snoozeNews,
  remindDue,
  remindAppHint,
  remindRun,
  remindTick,
  remindNotify,
  stepNo,
  goalSteps,
  askAutopilot,
  autopilotAfterStep,
  IDEA_FADE_DAYS,
  IDEA_OLD_DAYS,
  IDEA_WEEK_DAYS,
  WEEK_PREFIX,
  dayMs,
  ideaAge,
  ideasState,
  saveIdeasState,
  STALE_RE,
  staleReason,
  ideaWords,
  overlap,
  ASK_YES,
  ASK_NO,
  ASK_EXTRA,
  ASK_EXTRA_Q,
  ASK_PLAIN,
  askWords,
  sameRoot,
  taskWords,
  strayAsk,
  ideasToReview,
  reviewLine,
  weekPicks,
  weekQ,
  weekBlocks,
  weekAnswers,
  tidyIdeas,
  tidyText,
};
