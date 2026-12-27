/**
 * Команды Экрана: goal, autopilot, plan, memo, due, remind, ideas, queue, order, ready.
 * Часть screen.mjs (разрезан 20.12.2026, шаг 6 главного ремонта): точка входа — screen/tools/screen.mjs.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { MEMOS, memoExists, memoFor, memoLine } from '../memos.mjs';
import { DATA, F } from './paths.mjs';
import { commands, fail, need, now, plural, read, screenLang, T, Ts, when, write } from './core.mjs';
import { STATUS_RU } from './vocab.mjs';
import { allBubbles, find, line, loadComments, loadGraph, overview, questions, queueList, queueText } from './graph.mjs';
import { helpersHint } from './hooks.mjs';
import { planScene } from './report.mjs';
import { TITLE_ASK } from './rules.mjs';
import { scoreRefresh } from './obey.mjs';
import { goalSteps, IDEA_FADE_DAYS, IDEA_OLD_DAYS, ideaAge, ideasState, ideasToReview, parseDue, parseWhen, planStep, remindAppHint, remindRun, remindTick, reviewLine, saveIdeasState, tidyIdeas, tidyText, WEEK_PREFIX, weekBlocks } from './plans.mjs';

export const plansCommands = {
  goal({ pos, opt }) {
    // Цель для автопилота (решение 239): большая задача → 2–10 пузырей-шагов цепочкой «что за чем» и вопрос «Запустить автопилот?».
    // Шаг можно написать «Название: подробности» — до двоеточия станет названием пузыря.
    const [id, ...steps] = pos ?? [];
    if (!id || steps.length < 2) fail(Ts('screen goal <id> "шаг 1" "шаг 2" … [--limit N] [--go "его слова"] — от 2 до 10 шагов; шаг можно писать «Название: подробности»', 'screen goal <id> "step 1" "step 2" … [--limit N] [--go "the user\'s words"] — from 2 to 10 steps; a step can be written as "Title: details"'));
    if (steps.length > 10) fail(Ts('шагов не больше десяти: больше — раздели цель на две', 'no more than ten steps: if there are more, split the goal in two'));
    let g = loadGraph();
    const b = find(g, id);
    if (b.goal) fail(Ts(`${id} сам шаг цели ${b.goal}: цель внутри цели не делаем`, `${id} is itself a step of goal ${b.goal}: a goal inside a goal is not made`));
    if (goalSteps(g, id).length) fail(Ts(`у ${id} уже есть шаги: ${goalSteps(g, id).map((x) => x.id).join(', ')}`, `${id} already has steps: ${goalSteps(g, id).map((x) => x.id).join(', ')}`));
    const limit = opt.limit != null ? Number(opt.limit) : undefined;
    if (limit != null && !(limit >= 1)) fail(Ts('--limit: сколько шагов пройти без вопроса, число от 1', '--limit: how many steps to do without asking, a number from 1'));
    // --go "его слова": он уже сказал «запускай» — автопилот стартует сразу, без вопроса «Запустить автопилот?»
    // (logic-audit-4: пользователь ответил «Чиним все», а цель спросила ещё раз, и вопрос пришлось снимать руками)
    const go = typeof opt.go === 'string' ? opt.go.replace(/\s+/g, ' ').trim() : null;
    if (opt.go != null && !go) fail(Ts('--go "его слова": какими словами пользователь уже велел запускать (они лягут в отчёт как причина)', '--go "the user\'s words": the words with which the user already said to start (they go into the report as the reason)'));
    const ids = steps.map((_, k) => `${id}-${k + 1}`);
    for (const sid of ids) if (allBubbles(g).some((x) => x.id === sid)) fail(Ts(`пузырь ${sid} уже есть`, `bubble ${sid} already exists`));
    const parts = steps.map((t) => {
      const str = String(t).trim();
      const m = /^([^:]{2,60}):\s*(.+)$/.exec(str);
      return m ? { title: m[1].trim(), summary: m[2].trim() } : { title: str.length <= 60 ? str : str.slice(0, 57).replace(/\s+\S*$/, '') + '…', summary: str };
    });
    // название шага — не вопрос: проверяем до того, как заведён первый шаг, чтобы цель не встала наполовину
    if (parts.some((x) => /[?？]\s*$/.test(x.title))) fail(TITLE_ASK());
    parts.forEach((x, k) => commands.add({ pos: [ids[k]], opt: { title: x.title, summary: x.summary.slice(0, 300), category: b.category, weight: 2, ...(b.topic ? { topic: b.topic } : {}) } }));
    g = loadGraph();
    const goal = find(g, id);
    // --free 2,3 (steps-helpers): эти шаги не ждут предыдущего — их можно отдать помощникам одновременно
    const free = new Set(String(opt.free ?? '').split(/[,\s]+/).map(Number).filter((n) => n > 0));
    // обычный шаг ждёт всех шагов после прошлого обычного (и его самого): «Сборка» ждёт оба ресёрча, идущих одновременно
    let wait = [];
    ids.forEach((sid, k) => {
      find(g, sid).goal = id;
      find(g, sid).step = k + 1;
      if (free.has(k + 1)) {
        find(g, sid).parallel = true;
        wait.push(sid);
        return;
      }
      for (const w of wait) g.links.push({ from: sid, to: w, kind: 'depends' });
      wait = [sid];
    });
    goal.autopilot = { on: false, ...(limit ? { limit } : {}) };
    goal.updatedAt = g.updatedAt = now();
    write(F.graph, g);
    const prev = read(path.join(F.reports, `${id}.json`), null);
    const qid = `q-ap-${Date.now().toString(36).slice(-5)}`;
    const tldr =
      typeof opt.tldr === 'string'
        ? opt.tldr
        : go
          ? T(`цель из ${steps.length} шагов запущена по твоему слову: иду по порядку, позову только на развилках.`, `a goal of ${steps.length} steps, started on your word: going in order, I will call you only at a fork.`)
          : T(`цель из ${steps.length} шагов. Запустишь — пройду их сам по порядку, позову только на развилках.`, `a goal of ${steps.length} steps. Start it and I will go through them in order and call you only at a fork.`);
    // список шагов в отчёте цели экран рисует сам, живым (решение 257): застывший блок «Шаги» врал «0 из N»
    // с --go вместо вопроса — его слова и что из них следует: видно, почему автопилот пошёл без спроса
    const blocks = go
      ? [{ type: 'text', ask: go.length > 200 ? `${go.slice(0, 197)}…` : go, md: T('Запустил автопилот сразу, без отдельного вопроса: ты уже сказал запускать. Шаги идут по порядку; остановить — «Пауза» на цели.', 'Started autopilot at once, without a separate question: you already said to go. The steps run in order; to stop — "Pause" on the goal.') }]
      : [{ type: 'needs', items: [{ id: qid, question: T('Запустить автопилот?', 'Start autopilot?'), options: T(['Запустить', 'Поправить план'], ['Start', 'Change the plan']) }] }];
    const body = prev ? { tldr, add: blocks.map((x) => ({ first: true, ...x })).reverse() } : { form: 'process', tldr, blocks };
    const tmp = path.join(os.tmpdir(), `screen-goal-${process.pid}.json`);
    fs.writeFileSync(tmp, JSON.stringify(body));
    try {
      commands.report({ pos: [id, tmp], opt: prev ? { what: T('Цель разложена на шаги', 'The goal is split into steps'), long: 'шаги цели' } : { long: 'шаги цели' } });
    } finally {
      fs.rmSync(tmp, { force: true });
    }
    if (go) return commands.autopilot({ pos: [id, 'on'], opt: { why: go } });
    commands.status({ pos: [id, 'waiting'], opt: { needs: T('Запустить автопилот?', 'Start autopilot?') } });
  },
  autopilot({ pos, opt }) {
    // screen autopilot <цель> on|off [--limit N]: запустить или поставить на паузу. На паузе шаги цели в очередь не встают.
    const [id, mode = 'on'] = pos ?? [];
    if (!id || !['on', 'off', 'pause'].includes(mode)) fail(Ts('screen autopilot <цель> on|off [--limit N]', 'screen autopilot <goal> on|off [--limit N]'));
    const g = loadGraph();
    const b = find(g, id);
    const steps = goalSteps(g, id);
    if (!steps.length) fail(Ts(`у ${id} нет шагов — сначала screen goal ${id} "шаг 1" "шаг 2" …`, `${id} has no steps — first run screen goal ${id} "step 1" "step 2" …`));
    b.autopilot = b.autopilot ?? { on: false };
    if (opt.limit != null) b.autopilot.limit = Number(opt.limit) || undefined;
    if (mode === 'on') {
      b.autopilot.on = true;
      b.autopilot.ran = 0;
      b.autopilot.at = now();
      delete b.autopilot.finished;
    } else b.autopilot.on = false;
    b.updatedAt = g.updatedAt = now();
    write(F.graph, g);
    // why — его слова, по которым запустили без вопроса (goal --go): в истории видно, почему автопилот пошёл сам
    const why = typeof opt.why === 'string' && opt.why.trim() ? opt.why.replace(/\s+/g, ' ').trim().slice(0, 80) : '';
    commands.status({ pos: [id, mode === 'on' ? 'working' : 'new'], opt: { note: mode === 'on' ? Ts(`Автопилот запущен${b.autopilot.limit ? `, без вопроса — ${b.autopilot.limit} ${plural(b.autopilot.limit, 'шаг', 'шага', 'шагов')}` : ''}${why ? `: пользователь сказал «${why}»` : ''}`, `Autopilot started${b.autopilot.limit ? `, without asking — ${b.autopilot.limit} step${b.autopilot.limit === 1 ? '' : 's'}` : ''}${why ? `: the user said "${why}"` : ''}`) : Ts('Автопилот на паузе', 'Autopilot paused') } });
    if (mode === 'on') {
      const next = queueList(loadGraph()).find((x) => x.b.goal === id && !x.waits.length);
      console.log(next ? Ts(`Следующий шаг — ${next.b.id} «${next.b.title}»: бери сразу (screen status ${next.b.id} working).`, `Next step — ${next.b.id} "${next.b.title}": take it at once (screen status ${next.b.id} working).`) : Ts('Свободных шагов нет: все ждут ответа пользователя или уже готовы.', "No free steps: all of them wait for the user's answer or are already done."));
      helpersHint(loadGraph(), id, next?.b.id);
    }
  },
  plan({ pos, opt }) {
    // План на одобрение (решение 232): большая задача сначала получает план из шагов и вопрос «Одобрить план?».
    // Работа начинается после «Одобрить»; «Поправить» — пользователь пишет, что поменять.
    const [id, ...steps] = pos ?? [];
    if (!id || steps.length < 2) fail(Ts('screen plan <id> "шаг 1" "шаг 2" … --risk "что может пойти не так" [--tldr "что выйдет в итоге"] — от 2 до 7 шагов', 'screen plan <id> "step 1" "step 2" … --risk "what could go wrong" [--tldr "what will come out"] — from 2 to 7 steps'));
    if (steps.length > 7) fail(Ts('шагов не больше семи: план должен читаться за десять секунд', 'no more than seven steps: a plan must be readable in ten seconds'));
    // Проверка плана до «Одобрить» (решение 298, находка из Jules: второй агент читает план и ищет ошибки).
    // Отдельный помощник начинал бы с нуля и стоил бы лимитов; план пишет Claude, у которого всё под рукой, — он
    // перечитывает его глазами проверяющего и в том же вызове пишет одну-две строки риска. Без них план не встаёт.
    const risk = (typeof opt.risk === 'string' ? opt.risk : '')
      .split(/\n|\s+\|\s+/)
      .map((x) => x.trim().replace(/^[—–-]\s*/, ''))
      .filter(Boolean);
    if (!risk.length)
      fail(Ts(
        'перед «Одобрить» план проверяется: перечитай его глазами проверяющего — сверь со словами пользователя и его правилами, найди слабое место (что сломается, что забыто, где нужен его ответ). Одна-две строки — в --risk "…" (две строки — через « | »).',
        'a plan is checked before "Approve": reread it as a reviewer — compare it with the user\'s words and rules, find the weak spot (what may break, what is forgotten, where the user must answer). One or two lines — in --risk "…" (two lines — separated by " | ").',
      ));
    if (risk.length > 2 || risk.some((x) => x.length > 200)) fail(Ts('риск — одна-две строки, до 200 знаков каждая: самое важное, а не список', 'the risk is one or two lines, up to 200 characters each: the most important thing, not a list'));
    const g = loadGraph();
    const b = allBubbles(g).find((x) => x.id === id);
    if (!b) fail(Ts(`пузыря «${id}» нет`, `there is no bubble "${id}"`));
    const prev = read(path.join(F.reports, `${id}.json`), null);
    // правило 32: к «Одобрить план?» — сценка, как это будет выглядеть (обход «слушаются ли проекты» ловил планы без неё, 07.12.2026)
    let scene = null;
    if (typeof opt.scene === 'string') {
      try {
        scene = fs.readFileSync(path.resolve(opt.scene), 'utf8');
      } catch (e) {
        fail(Ts(`сценка не читается: ${e.message}`, `the scene cannot be read: ${e.message}`));
      }
    } else if (!(prev?.blocks ?? []).some((x) => ['art', 'play', 'piece', 'live', 'tune'].includes(x.type)))
      fail(Ts('к плану нужна сценка, как это будет выглядеть: --scene <файл.html> (рисунок кодом в цветах экрана: <svg> или вёрстка). Уже есть в отчёте рисунок или живой кусок — сценка не нужна', 'a plan needs a scene of how it will look: --scene <file.html> (a drawing in code in the screen colours: <svg> or markup). If the report already has a drawing or a live piece, no scene is needed'));
    const qid = `q-plan-${Date.now().toString(36).slice(-4)}`;
    const tldr = typeof opt.tldr === 'string' ? opt.tldr : T(`план из ${steps.length} шагов — начну, когда одобришь.`, `a plan of ${steps.length} steps — I will start once you approve.`);
    const blocks = [
      ...(scene ? [planScene(id, scene)] : []),
      { type: 'timeline', title: T('План', 'Plan'), items: steps.map(planStep) },
      { type: 'needs', items: [{ id: qid, question: T('Одобрить план?', 'Approve the plan?'), hint: [T('Что может пойти не так:', 'What could go wrong:'), ...risk.map((x) => `— ${x}`)].join('\n'), options: T(['Одобрить', 'Поправить'], ['Approve', 'Change it']) }] },
    ];
    // новый план заменяет прежний: старая сценка, старая полоска плана и неотвеченный вопрос «Одобрить» уходят, а не копятся
    // (сценка задвоилась в отчёте, пузырь superpowers-use, 11.12.2026)
    const SCENE = ['Как это будет выглядеть', 'How it will look'];
    const stale = (prev?.blocks ?? [])
      .filter((x) => (scene && (x.type === 'art' || x.type === 'play') && SCENE.includes(x.caption)) || (x.type === 'timeline' && /^(План|Plan)$/.test(x.title ?? '')) || (x.type === 'needs' && x.items?.some((q) => /^q-plan-/.test(q.id ?? ''))))
      .map((x) => x.id);
    const body = prev ? { tldr, add: blocks.map((x) => ({ first: true, ...x })).reverse(), ...(stale.length ? { drop: stale } : {}) } : { form: 'process', tldr, blocks };
    const tmp = path.join(os.tmpdir(), `screen-plan-${process.pid}.json`);
    fs.writeFileSync(tmp, JSON.stringify(body));
    try {
      commands.report({ pos: [id, tmp], opt: prev ? { what: T('План на одобрение', 'A plan for approval'), ...(stale.length ? { rewrite: T('новый план заменил прежний', 'a new plan replaced the old one') } : {}) } : {} });
    } finally {
      fs.rmSync(tmp, { force: true });
    }
    commands.status({ pos: [id, 'waiting'], opt: { needs: T('Одобрить план?', 'Approve the plan?') } });
    if (memoExists('plan-steps'))
      console.log(Ts('памятка ekran:plan-steps: у шага — «что получит — что меняем; проверка: как»; после «Одобрить» шаги веди помощниками (ekran:helper-per-step) и отмечай по мере работы', 'memo ekran:plan-steps: a step is "what the person gets — what changes; check: how"; after «Approve» run the steps through helpers (ekran:helper-per-step) and tick them as you go'));
  },
  /**
   * Памятка на пузыре (решение 330): какая из четырёх памяток (skills/ плагина) ведёт задачу и на каком она шаге.
   *   memo <id>                    подобрать самому по названию и весу (так делает begin)
   *   memo <id> <имя> [--step N]   поставить памятку и шаг;   memo <id> --step N   только шаг;   memo <id> off   снять
   */
  memo({ pos, opt }) {
    const [id, name] = pos ?? [];
    if (!id) fail(Ts(`screen memo <id> [${Object.keys(MEMOS).join('|')}|off] [--step N]`, `screen memo <id> [${Object.keys(MEMOS).join('|')}|off] [--step N]`));
    const g = loadGraph();
    const b = find(g, id);
    const cmd = read(path.join(DATA, 'attached.json'), null)?.cmd ?? 'node screen/tools/screen.mjs';
    const at = now();
    if (name === 'off') {
      delete b.memo;
      b.updatedAt = g.updatedAt = at;
      write(F.graph, g);
      return console.log(Ts(`${id}: памятка снята`, `${id}: memo removed`));
    }
    if (name && !MEMOS[name]) fail(Ts(`памятки «${name}» нет; есть: ${Object.keys(MEMOS).join(', ')}`, `there is no memo "${name}"; there are: ${Object.keys(MEMOS).join(', ')}`));
    const pick = name ?? (opt.step != null ? b.memo?.name : null) ?? memoFor(b);
    if (!pick || !memoExists(pick)) {
      if (!opt.auto) console.log(Ts(`${id}: памятка не нужна — задача не про поломку и не большая`, `${id}: no memo needed — not a breakage and not a big task`));
      return;
    }
    const of = MEMOS[pick].steps;
    const step = opt.step != null ? Math.max(0, Math.min(of, Math.round(Number(opt.step)) || 0)) : b.memo?.name === pick ? (b.memo.step ?? 0) : 0;
    const fresh = b.memo?.name !== pick;
    b.memo = { name: pick, step, of, at };
    b.updatedAt = g.updatedAt = at;
    write(F.graph, g);
    if (fresh || !opt.auto) console.log(opt.step != null && !fresh ? Ts(`${id}: памятка «${MEMOS[pick].ru}», шаг ${step} из ${of}`, `${id}: memo "${MEMOS[pick].en}", step ${step} of ${of}`) : memoLine(pick, id, cmd, screenLang() !== 'en'));
  },
  due({ pos, opt }) {
    // Срок (решение 248): screen due <id> "пт" | "2026-12-05" | --off. Задачу не прячет, только показывает, сколько осталось.
    const [id, ...rest] = pos ?? [];
    if (!id) fail('screen due <id> "пт" | "завтра" | "2026-12-05", screen due <id> --off');
    const g = loadGraph();
    const b = find(g, id);
    if (opt.off) delete b.due;
    else {
      const when = parseDue(rest.join(' '));
      if (!when || Number.isNaN(+when)) fail(`не понял срок «${rest.join(' ')}»: например «пт», «завтра», «13.12», «2026-12-05», «пт 10:00»`);
      b.due = when.toISOString();
    }
    b.updatedAt = g.updatedAt = now();
    write(F.graph, g);
    console.log(opt.off ? `${id}: срок убран` : `${id}: срок ${when(b.due)}`);
  },
  remind({ pos, opt }) {
    // Напоминание на пузыре (решение 230). Тебе: в срок пузырь «ждёт тебя» и уведомление. Claude (--claude): в срок
    // во «Входящие» ложится «вернуться к задаче», сторож будит чат. --every day|week|month — повтор. --off — убрать.
    // screen remind tick — проверить сроки сейчас (её зовут сервер экрана и сторож; замок берёт сама, только когда есть что менять)
    if (pos?.[0] === 'tick' && pos.length === 1) {
      const fired = remindTick({ notify: !opt['no-notify'] });
      // заодно счёт послушности: старше часа — пересчитать (молчащий проект иначе показывает старые жалобы)
      scoreRefresh();
      if (opt.json) return console.log(JSON.stringify({ fired }));
      if (!opt.quiet) console.log(fired.length ? Ts(`сработало: ${fired.map((f) => `${f.id} (${f.who === 'claude' ? 'Claude' : 'тебе'})`).join(', ')}`, `fired: ${fired.map((f) => `${f.id} (${f.who === 'claude' ? 'Claude' : 'you'})`).join(', ')}`) : Ts('сроков сейчас нет', 'nothing is due now'));
      return;
    }
    // screen remind run <id> <задача> — так начинает чат задача приложения Claude в срок (пузырь remind-starts-chat): браться ли
    if (pos?.[0] === 'run') return remindRun(pos[1], pos[2]);
    const [id, ...rest] = pos ?? [];
    if (!id) fail('screen remind <id> "завтра 10:00" [--claude] [--every week] [--note "…"], screen remind <id> --off, screen remind <id> --app <задача>, screen remind tick');
    const g = read(F.graph, null);
    const b = g?.bubbles.find((x) => x.id === id);
    if (!b) fail(`пузыря ${id} нет`);
    // Claude поставил задачу в приложении Claude — запоминаем её имя: в срок сторож даст ей начать чат, а не будит открытый
    if (typeof opt.app === 'string') {
      if (b.remind?.who !== 'claude' || b.reminded) fail(Ts(`у ${id} нет напоминания для Claude — сначала screen remind ${id} "<когда>" --claude`, `${id} has no reminder for Claude — first screen remind ${id} "<when>" --claude`));
      b.remind.app = opt.app.replace(/[^\w-]/g, '').slice(0, 80);
      b.updatedAt = g.updatedAt = now();
      write(F.graph, g);
      return console.log(Ts(`${id}: задача «${b.remind.app}» в приложении Claude начнёт чат в срок, даже если все чаты закрыты`, `${id}: the task "${b.remind.app}" in the Claude app starts a chat on time, even with every chat closed`));
    }
    if (opt.off) {
      const app = b.remind?.app;
      delete b.remind;
      b.updatedAt = g.updatedAt = now();
      write(F.graph, g);
      console.log(`${id}: напоминание убрано`);
      if (app) console.log(Ts(`В приложении Claude осталась задача «${app}». В срок она ничего не сделает (remind run ответит «НЕ НАДО»), но лучше её выключить: update_scheduled_task, taskId ${app}, enabled false.`, `The Claude app still has the task "${app}". On time it does nothing (remind run answers "NOT NEEDED"), but better switch it off: update_scheduled_task, taskId ${app}, enabled false.`));
      return;
    }
    const when = parseWhen(rest.join(' '));
    if (!when || Number.isNaN(+when)) fail(`не понял время «${rest.join(' ')}»: например «+30m», «через 2 часа», «15:00», «завтра 10:00», «пн 10:00», «13.12 14:00», «2026-11-26 10:00»`);
    if (+when <= Date.now()) fail('это время уже прошло');
    const every = typeof opt.every === 'string' ? opt.every : undefined;
    if (every && !['day', 'weekdays', 'week', 'month'].includes(every)) fail('--every: day, weekdays, week или month');
    // --news — «Спрятать до…»: пузырь вернётся раньше, если по нему будет новое от Claude (отчёт, ответ, статус)
    // Claude вернётся сам — значит, от пользователя ничего не нужно: «ждёт тебя» / «нужно действие» снимаются (пузырь later-hide)
    const unwait = opt.claude && (b.status === 'waiting' || b.status === 'blocked');
    // Claude вернётся к задаче сам: «от тебя ничего не нужно» — значит, и открытые вопросы ответа пока не ждут (later).
    // Иначе экран писал «отложено, от тебя ничего не нужно» рядом с окошком, которое ждёт ответа (пузырь bubble-stress).
    // Вернётся и поставит «ждёт» — отметка later снимется сама (status waiting).
    if (opt.claude) {
      const rf = path.join(F.reports, `${id}.json`);
      const rr = read(rf, null);
      const open = new Set(questions(id, loadComments()).open.filter((q) => !q.later).map((q) => q.id));
      if (rr && open.size) {
        for (const x of rr.blocks ?? []) if (x.type === 'needs') for (const q of x.items ?? []) if (open.has(q.id)) q.later = { at: now(), why: T('Claude вернётся к задаче сам — ответ пока не нужен', 'Claude comes back to the task by itself — no answer needed yet') };
        write(rf, rr);
      }
    }
    if (unwait) {
      (b.history ??= []).push({ at: now(), type: 'status', from: b.status, to: 'new', by: 'claude', note: T('Claude вернётся к задаче сам — от тебя ничего не нужно', 'Claude comes back to the task by itself — nothing is needed from you') });
      b.status = 'new';
      delete b.needs;
      delete b.noButtons;
    }
    const hadApp = b.remind?.who === 'claude' && !b.reminded ? b.remind.app : undefined;
    b.remind = { at: when.toISOString(), who: opt.claude ? 'claude' : 'me', ...(every ? { every } : {}), ...(typeof opt.note === 'string' ? { note: opt.note.slice(0, 200) } : {}), ...(opt.news && !opt.claude ? { news: true } : {}), setAt: now() };
    b.updatedAt = g.updatedAt = now();
    write(F.graph, g);
    console.log(`${id}: напомню ${opt.claude ? 'себе (Claude)' : 'тебе'} ${when.toLocaleString('ru-RU', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}${every ? `, потом ${{ day: 'каждый день', weekdays: 'по будням', week: 'каждую неделю', month: 'каждый месяц' }[every]}` : ''}${b.remind.news ? ' или раньше, если по нему будет новое' : ''}. Срабатывает, пока запущен экран.${unwait ? ' Статус — «новая»: от пользователя ничего не нужно, «ждёт» снято.' : ''}`);
    if (opt.claude) remindAppHint(b, when, hadApp, opt);
  },

  /** Идеи (решение 293): `screen ideas` — список с возрастом и что на разбор; tidy — уход сейчас; week — карточка недели сейчас; keep <a> <b> — «не повтор». */
  ideas({ pos, opt }) {
    const sub = pos[0];
    if (sub === 'tidy' || sub === 'week') {
      const r = tidyIdeas({ week: sub === 'week' || !opt['no-week'], force: sub === 'week' });
      if (r.busy) fail(Ts('данные сейчас пишет другая команда — повтори через пару секунд', 'another command is writing the data right now — try again in a couple of seconds'));
      return console.log(tidyText(r) || (sub === 'week' ? Ts('карточка недели уже есть или идей нет', 'a weekly card already exists or there are no ideas') : Ts('делать нечего: старых идей и ответов нет', 'nothing to do: no stale ideas and no answers')));
    }
    if (sub === 'rebuild') {
      // пересобрать открытую карточку недели по нынешним правилам: картинки идей из их отчётов, а не пузыри
      const g = loadGraph();
      const card = g.bubbles.find((b) => String(b.id).startsWith(WEEK_PREFIX) && !b.archived);
      if (!card) fail(Ts('открытой карточки недели нет', 'there is no open weekly card'));
      const r = read(path.join(F.reports, `${card.id}.json`), null);
      const ids = (r?.blocks ?? []).flatMap((x) => (x.type === 'needs' ? (x.items ?? []) : [])).map((q) => String(q.id)).filter((q) => q.startsWith('q-iw-')).map((q) => q.slice(5));
      const picks = ids.map((id) => g.bubbles.find((b) => b.id === id)).filter((b) => b && !b.archived && b.status === 'idea');
      if (!picks.length) fail(Ts('в карточке не осталось идей', 'no ideas left in the card'));
      const at = now();
      const blocks = weekBlocks(picks, at);
      write(path.join(F.reports, `${card.id}.json`), { ...r, updatedAt: at, blocks, lastId: blocks.length, log: [...(r?.log ?? []), { at, what: Ts('Картинки идей вместо пузырей', 'The ideas’ own pictures instead of bubbles'), changed: blocks.map((x) => x.id) }] });
      return console.log(Ts(`карточка ${card.id} пересобрана: ${picks.length} идеи с их картинками`, `card ${card.id} rebuilt: ${picks.length} ideas with their pictures`));
    }
    if (sub === 'keep') {
      const [a, b] = [need(pos[1], 'id идеи'), need(pos[2], 'id пузыря, на который она похожа')];
      const g = loadGraph();
      for (const id of [a, b]) if (!allBubbles(g).some((x) => x.id === id)) fail(Ts(`пузыря «${id}» нет`, `there is no bubble "${id}"`));
      const keep = new Set(ideasState().keep ?? []);
      keep.add([a, b].sort().join('|'));
      saveIdeasState({ keep: [...keep] });
      return console.log(Ts(`${a} и ${b} — не повтор: в разборе больше не появятся`, `${a} and ${b} are not a repeat: they will not show up in the review again`));
    }
    if (sub) fail(Ts('screen ideas [tidy|week|rebuild|keep <идея> <похожий пузырь>]', 'screen ideas [tidy|week|rebuild|keep <idea> <similar bubble>]'));
    const g = loadGraph();
    const t = Date.now();
    const ideas = g.bubbles.filter((b) => !b.archived && b.status === 'idea').sort((a, b) => +new Date(a.updatedAt) - +new Date(b.updatedAt));
    if (!ideas.length) return console.log(Ts('идей нет', 'no ideas'));
    console.log(Ts(`ИДЕИ (${ideas.length}) — от старых к свежим; ${IDEA_FADE_DAYS}+ дней тускнеют, ${IDEA_OLD_DAYS} — уходят на Изнанку сами:`, `IDEAS (${ideas.length}) — oldest first; ${IDEA_FADE_DAYS}+ days fade, at ${IDEA_OLD_DAYS} they go to the Underside by themselves:`));
    for (const b of ideas) console.log(`  ${b.id.padEnd(20)} ${String(ideaAge(b, t)).padStart(3)} ${Ts('дн', 'd')}${ideaAge(b, t) >= IDEA_FADE_DAYS ? Ts(' (тускнеет)', ' (fading)') : ''}  ${b.title}`);
    const rv = ideasToReview(g);
    if (rv.length) console.log('', Ts('НА РАЗБОР:', 'TO REVIEW:'), '\n' + rv.map(reviewLine).join('\n'));
    const st = ideasState();
    console.log('', Ts(`Карточка недели: ${st.weekAt ? `была ${when(st.weekAt)}` : 'ещё не было'}.`, `Weekly card: ${st.weekAt ? `last ${when(st.weekAt)}` : 'not yet'}.`));
  },

  /** Очередь: показать её или задать порядок, в котором возьмёшь новые задачи. Этот порядок пользователь видит цифрами на пузырях. */
  queue({ pos, opt }) {
    const g = loadGraph();
    if (pos.length || opt.clear) {
      for (const id of pos) {
        const b = find(g, id);
        if (b.archived || b.status !== 'new') fail(`${id}: в очередь ставятся только новые задачи (сейчас «${STATUS_RU[b.status] ?? b.status}»)`);
      }
      g.queue = opt.clear ? [] : pos;
      if (!g.queue.length) delete g.queue;
      g.updatedAt = now();
      write(F.graph, g);
    }
    console.log(queueText(g) || 'очередь пуста: новых задач нет');
  },

  order({ pos, opt }) {
    const g = loadGraph();
    const col = need(pos[0], 'колонка: working, waiting или done');
    if (!['working', 'waiting', 'done'].includes(col)) fail('колонка: working, waiting или done (очередь — screen queue)');
    const ids = pos.slice(1);
    if (ids.length || opt.clear) {
      for (const id of ids) if (find(g, id).archived) fail(`${id}: на Изнанке`);
      g.order = { ...(g.order ?? {}), [col]: opt.clear ? [] : ids };
      if (!g.order[col].length) delete g.order[col];
      if (!Object.keys(g.order).length) delete g.order;
      g.updatedAt = now();
      write(F.graph, g);
    }
    const list = g.order?.[col] ?? [];
    console.log(list.length ? list.map((id, i) => `${i + 1}. ${id}`).join('\n') : 'своего порядка нет: колонка идёт по весу');
  },

  ready() {
    const o = overview();
    const pr = (title, list, fmt) => {
      console.log(`${title} (${list.length})`);
      list.forEach((x) => console.log(fmt(x)));
    };
    pr('Можно брать', o.ready, (b) => line(b, ` (вес ${b.weight}) — ${b.summary}`));
    pr('В работе', o.working, (b) => line(b));
    pr('Ждут другой пузырь', o.held, ({ b, by }) => line(b, ` ← ${by.map((x) => x.id).join(', ')}`));
    pr('Ждут пользователя', o.waiting, (b) => line(b, ` — ${b.needs ?? ''}`));
  },
};
