/**
 * Команды Экрана: prime, pulse, watch, selfcheck, wake, perm, interrupt, limit, idle, now, helper, stop-check.
 * Часть screen.mjs (разрезан 20.12.2026, шаг 6 главного ремонта): точка входа — screen/tools/screen.mjs.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { noteSkillUse } from '../skills.mjs';
import { acquire } from '../safety.mjs';
import { DATA, F, SELF } from './paths.mjs';
import { AGY, asCmd, emit, fail, now, read, stdin, sweepTmp, T, Ts, when, write } from './core.mjs';
import { answerHow, bypassedQuestions, bypassHow, commentLine, leftUnanswered, listFiles, loadComments, loadGraph, overview, queueList, userHeld, userLeft } from './graph.mjs';
import { framesIn, saidName } from '../frame-names.mjs';
import { attachCheckDue, attachCheckHow, screenHow, screenUp, selfcheckRun } from './release.mjs';
import { autosave, saveLost, clearPause, currentBubble, foreignWork, healLater, IDLE_MIN, isNotice, jobNote, laterClash, loadPauses, noteTouched, nowPhrase, pauseLines, primeText, pulseText, resetFromText, resetFromUsage, resetIdle, retiredChat, spendAlarm, staleWorking, whenRu, wokeHelper } from './hooks.mjs';
import { validate } from './report.mjs';
import { askGate, dataGate, ironGate, trashGate } from './rules.mjs';
import { obeyHome, scoreAlarms, scorePublish, SKILLS_USED, slipReason, slipsPending, usageNote } from './obey.mjs';
import { BEAT, chatCur, chatFromBrief, chatIds, compactNote, isClick, noteSideStart, QUEUE_WAKE_SEC, queueNudge, rewakeHook, saveSide, saveWatch, sideAlive, sideBeat, sideBusy, sideCovered, sideLeads, sideState, sideTurn, takeWoken, wakeItems, wakeOn, watchAlive, watchFile, watchHow, watchOk } from './chats.mjs';
import { newsApply, newsKick, newsLine, newsState } from './news.mjs';
import { remindTick, tidyIdeas, tidyText } from './plans.mjs';

export const hooksCommands = {

  prime({ opt }) {
    if (opt.hook && process.env.SCREEN_OFF === '1') return; // выключатель: автоматика проекта запускает Claude без Экрана
    // --json: те же списки, что в сводке, без ухода за идеями и проверок в фоне — их сверяет с экраном стресс-тест статусов (пузырь bubble-stress)
    if (opt.json) {
      const o = overview();
      const ids = (l) => l.map((b) => b.id);
      return console.log(JSON.stringify({ answered: ids(o.answered), waiting: ids(o.waiting), working: ids(o.working), ready: ids(o.ready), held: o.held.map((x) => ({ id: x.b.id, by: ids(x.by) })), queue: queueList(o.g).map((x) => ({ id: x.b.id, n: x.n, waits: x.waits })), parked: userHeld(o.g).map((x) => ({ id: x.b.id, stop: x.stop.id })), unread: o.unread.map((c) => c.id), nudge: queueNudge()[0]?.bubble ?? null }));
    }
    // недописанные файлы от оборванной записи раньше убирал только screen doctor, и в проекте они лежали днями (пузырь release-73)
    sweepTmp(10 * 60e3);
    // уход за идеями (решение 293): старые — на Изнанку, ответы карточки недели — в дело, раз в неделю — новая карточка
    let tidy = '';
    try {
      tidy = tidyText(tidyIdeas());
    } catch (e) {
      tidy = Ts(`уход за идеями не удался: ${String(e.message).slice(0, 160)}`, `ideas upkeep failed: ${String(e.message).slice(0, 160)}`);
    }
    // счёт послушности (obey-score): проект просел ниже цели или ошибка повторилась — красный пузырь заводится до сводки, она его уже покажет
    scoreAlarms();
    // предел расхода (ek-budget): доля Экрана в лимитах проекта за неделю выше меры — пузырь с разбором, не чаще раза в неделю
    let spend = '';
    try {
      spend = spendAlarm();
    } catch {
      /* журналы не прочитались — сводка всё равно нужна */
    }
    // что нового в Claude (решение 332): ответы на кнопки — в дело, раз в сутки — проверка в фоне; строка — только пока пузырь ждёт разбора
    let news = '';
    try {
      newsApply();
      newsKick();
      news = newsLine(loadGraph());
    } catch {
      /* проверка — подсказка: не вышло — сводка без неё */
    }
    // разговор сжимается снова и снова: Claude помнит ранние задачи пересказом и путает (проект с роликами: один разговор с 20.11,
    // по 5–8 сжатий в день — «опять тупишь», «ты же со звуком делал?»). Считаем сжатия и с третьего предлагаем новый чат.
    let squeezed = '';
    try {
      squeezed = compactNote(opt.hook ? JSON.parse(stdin() || '{}') : {});
    } catch {
      /* данные хука не прочлись — сводка всё равно нужна */
    }
    emit(primeText() + (squeezed ? `\n\n${squeezed}` : '') + (tidy ? `\n\n${tidy}` : '') + (spend ? `\n\n${spend}` : '') + (news ? `\n\n${news}` : ''), opt.hook);
  },
  pulse({ opt }) {
    // Хук «пользователь отправил сообщение» сам сохраняет его текст: «Входящие» полны, даже если Claude забыл.
    if (opt.hook && process.env.SCREEN_OFF === '1') return;
    let saved = '';
    let input = {};
    if (opt.hook === 'UserPromptSubmit') {
      try {
        input = JSON.parse(stdin() || '{}');
      } catch {
        /* без входа — просто сводка */
      }
      // Antigravity зовёт хук перед каждым обращением к модели, а не на каждое сообщение: то же сообщение — молчим
      if (AGY) {
        const seenF = path.join(DATA, 'attached.agy.json');
        const key = `${input.session_id ?? ''}\n${input.agy_user_step ?? ''}\n${input.prompt ?? ''}`;
        let last = '';
        try {
          last = JSON.parse(fs.readFileSync(seenF, 'utf8')).key;
        } catch {
          /* первое сообщение */
        }
        if (last === key || typeof input.prompt !== 'string') return;
        try {
          fs.writeFileSync(seenF, JSON.stringify({ key, at: now() }) + '\n');
        } catch {
          /* не записали — в худшем случае подсказка повторится */
        }
      }
      if (process.env.SCREEN_HOOK_DUMP) {
        try {
          fs.writeFileSync(process.env.SCREEN_HOOK_DUMP, JSON.stringify(input, null, 2));
        } catch {
          /* отладочная копия не обязательна */
        }
      }
      // бриф отдельного чата начинается командой «screen chat <пузырь>» — записываем чат на пузырь сами, не дожидаясь, пока он её выполнит
      const led = chatFromBrief(input);
      saved = led ? Ts(`Экран: этот чат ведёт пузырь ${led} — записал сам. Итог клади в этот пузырь; в конце — screen chat off.`, `Ekran: this chat runs bubble ${led} — registered it. Put the result in this bubble; at the end — screen chat off.`) : autosave(input);
      // Уведомление о фоновой задаче — не слово человека: подсказку не печатаем. Таких событий две трети,
      // и каждая подсказка ложилась в память разговора (замер лимитов 01.12.2026). Что сделал человек, скажет сам сторож.
      if (isNotice(input.prompt)) {
        if (!sideTurn(input)) saveWatch({ turn: new Date().toISOString() });
        else saveSide(input.session_id || process.env.CLAUDE_CODE_SESSION_ID, { turn: new Date().toISOString() });
        // бриф отдельного чата под шапкой приложения — тоже «уведомление», но строку «записал сам» чат должен увидеть
        if (led) emit(saved, opt.hook);
        return;
      }
    }
    // назвал кадр прямо в чате («на кадре 2-148…»): имя переводит программа, искать кадр глазами не нужно (пузырь frame-names)
    const named = opt.hook ? framesIn(input.prompt).slice(0, 4).map(saidName) : [];
    if (named.length) saved += Ts(`\nЭкран: назван кадр ${named.join(', ')} — это кадр из плеера (номер или время с кадрами). Файл, секунда и снимок: screen frame <пузырь с роликом> ${named[0]}`, `\nEkran: frame ${named.join(', ')} is a frame in the player (its number or its time with frames). File, second and picture: screen frame <bubble with the video> ${named[0]}`);
    // ход начался: пока он идёт, экран честно пишет «Claude уже берётся», даже если сторож между событиями не запущен
    if (opt.hook && !sideTurn(input)) saveWatch({ turn: new Date().toISOString() });
    else if (opt.hook) saveSide(input?.session_id || process.env.CLAUDE_CODE_SESSION_ID, { turn: new Date().toISOString() });
    emit((saved ? `${saved}\n` : '') + pulseText(!!opt.hook), opt.hook);
  },

  /** Темы пузырей. `screen category` — список; `screen category rename <старый id> <новый id> [--title …] [--title-en …]`. */
  /**
   * Сторож. Ждёт, пока пользователь что-то сделает на экране (ответит на вопрос, напишет комментарий, скажет новую просьбу,
   * вернёт задачу в работу), печатает, что именно, и выходит. Запущенный в фоне, он этим будит чат: приложение
   * зовёт Claude, когда фоновая команда закончилась. Так чат остаётся один — со всей памятью разговора.
   */
  watch({ opt }) {
    // --rewake: сторожа запустил хук конца хода (asyncRewake, решение 305). Разбудить чат — выйти с кодом 2 и текстом в stderr;
    // всё остальное — тихий выход с кодом 0: хук запустит сторожа снова в конце следующего хода.
    const rewake = !!opt.rewake;
    // отдельный чат держит своего сторожа: слушает только свой пузырь (противоречие 11 из схемы Экрана)
    let side = null;
    if (rewake && (process.env.SCREEN_OFF === '1' || !wakeOn())) return;
    let sid = process.env.CLAUDE_CODE_SESSION_ID || '';
    if (rewake) {
      if (!process.stdin.isTTY)
        try {
          sid = JSON.parse(stdin() || '{}')?.session_id || sid;
        } catch {
          /* без входа — считаем чат главным */
        }
      // отдельный чат ведёт свой пузырь: будить надо главный чат, а не его
      let chats = [];
      try {
        chats = JSON.parse(fs.readFileSync(F.chats, 'utf8'));
      } catch {
        chats = [];
      }
      side = sid && Array.isArray(chats) ? (chats.find((c) => c.session === sid && c.bubble) ?? null) : null;
      // бывший отдельный чат не сторожит: ни своего пузыря у него нет, ни главным он не стал
      if (!side && retiredChat(sid)) return;
      // сторож уже ждёт (запущенный прошлым ходом или командой Bash) — второй не нужен
      if (side ? sideAlive(sid) : watchAlive() && !String(watchFile().owner ?? '').startsWith('update-')) return;
    }
    // Сторож, которого отдельный чат запустил командой Bash, — тоже его собственный (logic-audit-5). Раньше такой сторож считал себя
    // главным: записывался хозяином, сторож главного чата тут же уходил («сторож сменён новым»), а клики во всех пузырях будили отдельный чат
    else if (sid) side = [read(F.chats, [])].flat().find((c) => c?.session === sid && c.bubble) ?? null;
    // молча сторож не уходит никогда: чат проекта видел пустой выход с кодом 0 и не понимал, что случилось (журнал одного из проектов, 26.11)
    if (process.env.SCREEN_OFF === '1') return console.log(Ts('сторож не запущен: SCREEN_OFF=1 — так запускают Claude без Экрана. Запусти сторожа из обычного чата, без SCREEN_OFF.', 'the watcher did not start: SCREEN_OFF=1 — this is how Claude is run without Ekran. Start the watcher from an ordinary chat, without SCREEN_OFF.'));
    if (!wakeOn()) return console.log(Ts('сторож выключен (screen wake on — включить)', 'the watcher is off (screen wake on — to turn it on)'));
    // Пачка (пузырь click-batch, 13.12.2026). Раньше сторож ждал 6 секунд тишины — а человек читает отчёт и жмёт следующую
    // кнопку через полминуты: каждый клик будил чат отдельным ходом, и чат только отвечал по одному (журнал одного из проектов, v62).
    // Теперь действия пользователя ждут минуту тишины после последнего (--quiet, сек) и уходят одним ходом списком.
    // Не дольше нужного: ответил на все открытые вопросы — больше жать нечего, будим через короткую паузу; поломка, сброс
    // лимита, генерация, очередь, напоминание себе — тоже по короткой паузе и забирают с собой всё накопленное;
    // человек жмёт без конца — будим не позже WAKE_MAX после первого клика.
    const quiet = Math.max(0, Number(opt.quiet ?? process.env.SCREEN_WAKE_QUIET_SEC ?? 60)) * 1000;
    const short = Math.min(quiet, Math.max(0, Number(process.env.SCREEN_WAKE_SHORT_SEC ?? 6)) * 1000);
    const cap = Math.max(0, Number(process.env.SCREEN_WAKE_MAX_SEC ?? 180)) * 1000;
    const until = opt.timeout ? Date.now() + Number(opt.timeout) * 1000 : Infinity;
    // Сторож у экрана один. Новый не убивает прежнего по номеру процесса (номер мог достаться чужой программе),
    // а записывает себя хозяином: прежний увидит это и уйдёт сам.
    const token = `${process.pid}-${Date.now().toString(36)}`;
    // relay: этот сторож умеет при обновлении передать место новой версии (см. relay ниже); старые сторожа уходили — их обновление не трогает
    const wf = () => (side ? sideState(sid) : watchFile());
    const save = (patch) => (side ? saveSide(sid, patch) : saveWatch(patch));
    const beatFile = side ? sideBeat(sid) : BEAT;
    save({ owner: token, pid: process.pid, startedAt: new Date().toISOString(), relay: 1, ...(side ? { bubble: side.bubble } : {}) });
    const beat = () => {
      try {
        fs.mkdirSync(path.dirname(beatFile), { recursive: true });
        fs.writeFileSync(beatFile, token);
      } catch {
        /* не записалась отметка — проверка в конце хода попросит запустить сторожа снова */
      }
    };
    const bye = (msg, wake = false) => {
      try {
        if (fs.readFileSync(beatFile, 'utf8') === token) fs.rmSync(beatFile, { force: true });
      } catch {
        /* отметки уже нет */
      }
      // почему ушёл — в отметку сторожа: следующему, кто разбирается, не гадать
      if (wf().owner === token) save({ left: { at: new Date().toISOString(), why: String(msg ?? '').split('\n')[0].slice(0, 200) } });
      // из хука: будит только код 2, текст Claude Code берёт из stderr; остальное — тихо, хук запустит сторожа снова
      if (rewake) {
        if (wake && msg) process.stderr.write(`${asCmd(msg)}\n`);
        process.exit(wake ? 2 : 0);
      }
      if (msg) console.log(asCmd(msg));
      process.exit(0);
    };
    // Программу обновили (screen update). Раньше сторож старой версии просто уходил, а нового запускал только сам чат —
    // в конце своего хода. Чат молчал, и ответ пользователя на экране никто не слышал (07.12.2026, журнал проекта).
    // Теперь сторож передаёт место сторожу новой версии и ждёт его: выход нового — его выход, «разбудить чат» — тоже.
    let child = null;
    const relay = () => {
      const launcher = path.join(DATA, 'screen');
      const [bin, args] = process.platform !== 'win32' && fs.existsSync(launcher) ? ['/bin/sh', [launcher, ...process.argv.slice(2)]] : [process.execPath, [SELF, ...process.argv.slice(2)]];
      try {
        child = spawn(bin, args, { stdio: ['ignore', 'inherit', 'inherit'], env: { ...process.env, ...(sid ? { CLAUDE_CODE_SESSION_ID: sid } : {}) } });
      } catch (e) {
        return bye(Ts(`ЭКРАН: программу обновили, а сторож новой версии не запустился (${e.message}). ${watchHow()}.`, `EKRAN: the program was updated, and the new watcher did not start (${e.message}). ${watchHow()}.`), true);
      }
      child.on('error', (e) => bye(Ts(`ЭКРАН: программу обновили, а сторож новой версии не запустился (${e.message}). ${watchHow()}.`, `EKRAN: the program was updated, and the new watcher did not start (${e.message}). ${watchHow()}.`), true));
      child.on('exit', (code) => process.exit(code ?? 0));
    };
    for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP'])
      process.on(sig, () => (child ? (child.kill(sig), process.exit(0)) : bye(Ts(`сторожа остановили снаружи (${sig}): закрыли чат или фоновую команду. ${watchHow()}`, `the watcher was stopped from outside (${sig}): the chat or the background command was closed. ${watchHow()}`))));
    let count = 0;
    let stableAt = 0;
    // когда сторож впервые увидел каждое действие (ключ → время): для пачки
    const seen = new Map();
    let badSince = 0;
    // когда чат в последний раз был занят (ход шёл): очередь будит, только если он молчит дольше QUEUE_WAKE_SEC
    let idleSince = Date.now();
    // Раз в несколько часов сторож просит программу перепроверить саму себя (screen selfcheck) — отдельным процессом,
    // чтобы не отвлекаться от экрана. Первый раз — не раньше чем через десять минут после запуска: в это время Claude обычно ещё работает.
    const every = Math.max(0.1, Number(process.env.SCREEN_SELFCHECK_HOURS ?? 3)) * 3600e3;
    const startedAt = Date.now();
    let checkedAt = 0;
    const maybeSelfcheck = () => {
      if (process.env.SCREEN_SELFCHECK_HOURS === '0' || Date.now() - startedAt < 10 * 60e3 || Date.now() - checkedAt < 5 * 60e3) return;
      checkedAt = Date.now();
      let last = 0;
      try {
        last = +new Date(JSON.parse(fs.readFileSync(F.health, 'utf8')).at) || 0;
      } catch {
        last = 0;
      }
      if (Date.now() - last < every) return;
      try {
        spawn(process.execPath, [SELF, 'selfcheck'], { detached: true, stdio: 'ignore', env: process.env }).unref();
        // заодно — обход «слушаются ли проекты»: только у основного Экрана, тихо (новые нарушения лягут во «Входящие»)
        if (!fs.existsSync(path.join(DATA, 'attached.json')) && obeyHome()) spawn(process.execPath, [SELF, 'obey', '--quiet'], { detached: true, stdio: 'ignore', env: process.env }).unref();
      } catch {
        /* не запустилась — попробуем в следующий раз */
      }
    };
    // Уход за идеями (решение 293): раз в час — старение и карточка недели; ответ на карточке недели программа
    // применяет сама, сразу — чат ради него не будится.
    let ideasAt = 0;
    let ideasPeek = 0;
    const maybeIdeas = () => {
      if (Date.now() - ideasPeek < 3000) return;
      ideasPeek = Date.now();
      try {
        const unread = loadComments().filter((c) => c.author === 'user' && !c.read);
        // ответ на кнопку «Что нового в Claude» (решение 332) программа тоже применяет сама
        const offers = newsState().offers ?? {};
        if (unread.some((c) => offers[c.answerTo] && !offers[c.answerTo].done)) spawnSync(process.execPath, [SELF, 'claude-news', 'apply'], { stdio: 'ignore', env: process.env, timeout: 20000 });
        const answered = unread.some((c) => String(c.answerTo ?? '').startsWith('q-iw-'));
        if (!answered && Date.now() - ideasAt < 3600e3) return;
        ideasAt = Date.now();
        spawnSync(process.execPath, [SELF, 'ideas', 'tidy'], { stdio: 'ignore', env: process.env, timeout: 20000 });
      } catch {
        /* не вышло — попробуем в следующий раз */
      }
    };
    // Напоминания и брошенные «в работе» — и без открытого экрана (пузырь screen-schema, противоречие 10): раньше их смотрел
    // только сервер экрана, и при закрытом экране срок молча проходил. Сторож держит их сам: сроки — раз в 30 секунд,
    // уборка — раз в 2 минуты. Сервер делает то же; кто первым взял замок, тот и сработал.
    let remindAt = 0;
    let sweepAt = Date.now();
    const maybeRemind = () => {
      if (Date.now() - remindAt < 30e3) return;
      remindAt = Date.now();
      try {
        remindTick();
      } catch {
        /* замок занят или данные пишутся — через полминуты снова */
      }
      if (Date.now() - sweepAt < 120e3) return;
      sweepAt = Date.now();
      try {
        if (/"status":\s*"working"|"who":\s*"claude"/.test(fs.readFileSync(F.graph, 'utf8'))) spawn(process.execPath, [SELF, 'idle', '--quiet'], { detached: true, stdio: 'ignore', env: process.env }).unref();
      } catch {
        /* уборка подождёт */
      }
    };
    // Ключ очереди помнит, с какого раза задача стоит в очереди (logic-audit-5). Чат взял её и вернул (или конец хода вернул сам) —
    // это новый раз, и сторож снова зовёт. Раньше ключ q:<id> помнился, пока задача в очереди, даже после такого возврата:
    // задача №1 стояла с цифрой, а сторож молчал (жалобы 02.12–13.12 «очередь стоит»).
    const queueKey = (g, id) => `q:${id}@${((g.bubbles.find((b) => b.id === id)?.history ?? []).findLast((h) => h.type === 'status' && h.to === 'new')?.at ?? '')}`;
    const tick = () => {
      if (child) return;
      // --timeout считает по часам, а не по времени без сна: после сна компьютера он выходит сразу. Сторожу он не нужен
      if (Date.now() > until) return bye(Ts(`сторож: за отведённое время (--timeout) на экране ничего не случилось. Сторожу --timeout не нужен — ${watchHow().replace(/^Запусти/, 'запусти')}, он ждёт сколько нужно.`, `watcher: nothing happened on the screen in the given time (--timeout). The watcher needs no --timeout — ${watchHow().replace(/^Start/, 'start')}, it waits as long as needed.`));
      const w = wf();
      // программу обновили (screen update): сторож старой версии уходит сам, а чат, проснувшись, запускает нового.
      // Сторож отдельного чата уходит тихо: пока его нет, пузырь снова доставляет главный чат
      if (String(watchFile().owner ?? '').startsWith('update-')) return side ? bye('') : relay();
      if (side) {
        // чат отпустил пузырь (screen chat off) или взял другой — сторож этого пузыря больше не нужен
        let list = [];
        try {
          list = JSON.parse(fs.readFileSync(F.chats, 'utf8'));
        } catch {
          list = [];
        }
        const meNow = Array.isArray(list) ? list.find((c) => c.session === sid && c.bubble === side.bubble) : null;
        if (!meNow) return bye('');
        // чат мог взять ещё пузырь (claimForSide) — слушать и его
        side = meNow;
      }
      if (w.owner && w.owner !== token) return bye(Ts('сторож сменён новым — делать ничего не нужно', 'the watcher was replaced by a new one — nothing needs to be done'));
      if (!wakeOn()) return bye(Ts('сторож выключен (screen wake on — включить)', 'the watcher is off (screen wake on — to turn it on)'));
      beat();
      if (!side) maybeIdeas();
      maybeRemind();
      let items;
      try {
        items = wakeItems();
        badSince = 0;
      } catch (e) {
        // данные пишутся в эту секунду — посмотрим в следующую; не читаются долго — скажем об этом, а не будем молчать вечно
        badSince ||= Date.now();
        if (Date.now() - badSince > 30000) return bye(Ts(`ЭКРАН: данные не читаются уже полминуты (${String(e.message).slice(0, 200)}). Проверь: screen doctor. Потом снова запусти сторожа.`, `EKRAN: the data has not been readable for half a minute (${String(e.message).slice(0, 200)}). Check: screen doctor. Then start the watcher again.`), true);
        return;
      }
      // Лимит Claude ещё не сбросился: будить чат бессмысленно — ход тут же оборвётся, и сторож уйдёт зря.
      // Ждём сброса; всё, что пользователь сделал за это время, чат увидит после него.
      if (Object.values(loadPauses()).some((p) => Date.parse(p?.until) > Date.now())) return;
      // отдельный чат слышит только свой пузырь; главный — всё, кроме пузырей, которые слушает живой сторож отдельного чата
      const covered = side ? null : sideCovered();
      // Длинный комментарий или «отдельный пузырь» в пузыре отдельного чата — там бывает несколько просьб, а отдельный чат
      // делает только свою часть. Такой комментарий видит и главный: заводит пузыри на остальное (журнал проекта с роликами,
      // 19.12.2026: просьба про цены и «отдельный пузырь» в комментарии к кадрам пропала — главный его не видел)
      const SIDE_ALSO = Ts(' ↳ Если тут есть просьба не про твою часть — заведи на неё пузырь (screen add … --from этого) или передай главному чату.', ' ↳ If something here is asked that is not your part — give it a bubble (screen add … --from this one) or pass it to the main chat.');
      const MAIN_ALSO = Ts(' ↳ Этот пузырь ведёт отдельный чат, свою часть он сделает. Ты разбери слова на другие просьбы: на каждую — свой пузырь (screen add … --from этого). На его часть не отвечай.', ' ↳ A separate chat runs this bubble and does its part. Split these words into the other requests: one bubble each (screen add … --from this one). Do not answer its part.');
      items = side
        ? items.filter((i) => chatIds(side).includes(i.bubble) && (i.kind === 'comment' || i.kind === 'status')).map((i) => (i.kind === 'comment' ? { ...i, text: i.text + SIDE_ALSO } : i))
        : items.filter((i) => !(i.bubble && covered.has(i.bubble) && (i.kind === 'comment' || i.kind === 'status')) || (i.kind === 'comment' && i.split)).map((i) => (i.kind === 'comment' && i.split && covered.has(i.bubble) ? { ...i, text: i.text + MAIN_ALSO } : i));
      // очередь (пузырь queue-runs, решение 346): чат молчит дольше QUEUE_WAKE_SEC — задача №1 тоже повод разбудить
      const busy = w.turn && Date.now() - +new Date(w.turn) < 20 * 60e3;
      if (busy) idleSince = Date.now();
      else if (Date.now() - idleSince >= QUEUE_WAKE_SEC() * 1000)
        try {
          const g = loadGraph();
          items = items.concat(queueNudge(side).map((i) => ({ ...i, key: queueKey(g, i.bubble) })));
        } catch {
          /* граф пишется — посмотрим в следующую секунду */
        }
      const fired = new Set(Array.isArray(w.fired) ? w.fired : []);
      const fresh = items.filter((i) => !fired.has(i.key));
      if (!fresh.length) {
        count = 0;
        if (!side) maybeSelfcheck();
        return;
      }
      // Чат и так работает (ход идёт): не будим его посреди работы — каждый такой выход стоил лишнего шага и перезапуска
      // сторожа (замер лимитов 01.12.2026). Свежее чат увидит в подсказке и в проверке конца хода; после хода сторож разбудит,
      // если что-то осталось. Отметка хода старше 20 минут — считаем, что ход оборвался.
      if (w.turn && Date.now() - +new Date(w.turn) < 20 * 60e3 && !fresh.some((i) => i.kind === 'alarm')) return;
      // человек может ответить на несколько вопросов подряд: ждём, пока он остановится (пузырь click-batch)
      const t0 = Date.now();
      for (const k of seen.keys()) if (!fresh.some((i) => i.key === k)) seen.delete(k);
      for (const i of fresh) if (!seen.has(i.key)) seen.set(i.key, t0);
      if (fresh.length !== count) (count = fresh.length), (stableAt = t0);
      if (t0 - stableAt < short) return;
      const clicks = fresh.filter(isClick);
      if (clicks.length === fresh.length) {
        // когда сделано: время из данных (действие в ходе чата — давно, ждать ещё минуту незачем), иначе — когда сторож увидел
        const when = (i) => Math.min(seen.get(i.key), Date.parse(i.at) || Infinity);
        const last = Math.max(...clicks.map(when));
        const first = Math.min(...clicks.map(when));
        if (t0 - last < (userLeft(side) ? quiet : short) && t0 - first < cap) return;
      }
      // помним только то, что ещё ждёт Claude: список не растёт и ничего не будит повторно
      // задача, на которую уже будили, помнится, пока стоит в очереди: иначе чат будили бы на неё после каждого хода
      let queued = new Set();
      try {
        const g = loadGraph();
        queued = new Set(queueList(g).map((x) => queueKey(g, x.b.id)));
      } catch {
        /* не прочлось — забудем, разбудим ещё раз */
      }
      save({ fired: [...new Set([...items.map((i) => i.key), ...[...fired].filter((k) => queued.has(k))])], woke: new Date().toISOString(), ...(rewake ? { firstStop: { sid } } : {}) });
      // пачка: несколько действий — одним ходом, по порядку, как он их делал
      const nClicks = fresh.filter(isClick).length;
      const many = nClicks > 1 ? Ts(` — ${nClicks} действий подряд, разбери все одним ходом`, ` — ${nClicks} actions in a row, handle them all in one turn`) : '';
      fresh.sort((a, b) => (Date.parse(a.at) || seen.get(a.key) || 0) - (Date.parse(b.at) || seen.get(b.key) || 0));
      bye(
        [
          fresh.every((i) => i.kind === 'queue') ? (side ? Ts('ЭКРАН РАЗБУДИЛ ЧАТ. Твоя задача стоит, а ты молчишь — продолжай сам, пользователя не спрашивай:', 'EKRAN WOKE THE CHAT. Your task is standing still while you are silent — carry on yourself, do not ask the user:') : Ts('ЭКРАН РАЗБУДИЛ ЧАТ. Очередь стоит, а все чаты молчат — бери задачу сам, пользователя не спрашивай:', 'EKRAN WOKE THE CHAT. The queue is standing still and all chats are silent — take the task yourself, do not ask the user:')) : side ? Ts(`ЭКРАН РАЗБУДИЛ ЧАТ. Пользователь сделал это в твоём пузыре ${[...new Set(fresh.map((i) => i.bubble).filter(Boolean))].join(', ') || side.bubble} на экране${many}:`, `EKRAN WOKE THE CHAT. The user did this in your bubble ${[...new Set(fresh.map((i) => i.bubble).filter(Boolean))].join(', ') || side.bubble} on the screen${many}:`) : fresh.every((i) => i.kind === 'job') ? Ts('ЭКРАН РАЗБУДИЛ ЧАТ. Пора проверить внешнюю генерацию — проверь сам, пользователя не спрашивай:', 'EKRAN WOKE THE CHAT. Time to check an external generation — check it yourself, do not ask the user:') : fresh.every((i) => i.kind === 'limit' || i.kind === 'job') ? Ts('ЭКРАН РАЗБУДИЛ ЧАТ. Лимит Claude сбросился — продолжай работу сам, пользователя не спрашивай:', 'EKRAN WOKE THE CHAT. The Claude limit has reset — carry on with the work yourself, do not ask the user:') : fresh.every((i) => i.kind === 'alarm') ? Ts('ЭКРАН РАЗБУДИЛ ЧАТ. Программа перепроверила себя и нашла поломку:', 'EKRAN WOKE THE CHAT. The program checked itself and found a fault:') : fresh.every((i) => i.remind) ? Ts('ЭКРАН РАЗБУДИЛ ЧАТ. Сработало твоё напоминание себе (пользователь ничего не делал) — продолжай сам, пользователя не спрашивай:', 'EKRAN WOKE THE CHAT. Your own reminder went off (the user did nothing) — carry on yourself, do not ask the user:') : Ts(`ЭКРАН РАЗБУДИЛ ЧАТ. Пользователь сделал это на экране и в чат не писал${many}:`, `EKRAN WOKE THE CHAT. The user did this on the screen and did not write in the chat${many}:`),
          ...fresh.map((i) => `  • ${i.text}${side ? '' : (i.relay ?? '')}`),
          '',
          // как отвечать, сказано в правилах (CLAUDE.md, guide); здесь — одна строка, а не три (ревизия 02.12.2026)
          Ts('Ответь и сделай на экране: ответ — в отчёте пузыря (screen comment … --reply <id> или дописка с "to": "<id>"), статус; в чате только ссылка на пузырь, без пересказа.', 'Answer and do it on the screen: the answer goes into the bubble report (screen comment … --reply <id> or an addition with "to": "<id>"), the status; in the chat only the link to the bubble, no retelling.'),
          rewake || process.env.EKRAN_MONITOR === '1'
            ? Ts('Сторож запустится снова сам.', 'The watcher will start again by itself.')
            : Ts(`Когда закончишь — снова ${watchHow().replace(/^Запусти/, 'запусти')}`, `When you finish — ${watchHow().replace(/^Start/, 'start')} again`),
        ].join('\n'),
        true,
      );
    };
    tick();
    setInterval(tick, 1000);
  },

  /**
   * Перепроверка: программа сама пробует всё, что уже работало, — свои команды, данные, страницы экрана.
   * Что-то не прошло — заводит красный пузырь (alarm), ставит его первым в очередь и будит чат. Снова прошло — пишет об этом в пузырь.
   * Запускает её сторож раз в несколько часов; вручную — screen selfcheck.
   */
  async selfcheck() {
    // Две перепроверки рядом мешают друг другу. Одна уже идёт — вторая не начинается.
    try {
      const c = JSON.parse(fs.readFileSync(F.checking, 'utf8'));
      if (c.pid !== process.pid && Date.now() - +new Date(c.at) < 24 * 3600e3) {
        process.kill(c.pid, 0);
        return console.log('перепроверка уже идёт — вторую не запускаю');
      }
    } catch {
      /* записи нет или тот процесс уже кончился — начинаем */
    }
    // Экранов на компьютере несколько (подключённые проекты): проверяют себя по одному, иначе мешают друг другу
    // и все вместе дают ложную тревогу. Другой экран сейчас проверяет себя — этот попробует позже (сторож спросит снова).
    const glock = process.env.HOME ? path.join(process.env.HOME, '.ekran', 'selfcheck.lock') : null;
    if (glock && process.env.SCREEN_SELFCHECK_SHARED !== '0') {
      try {
        const c = JSON.parse(fs.readFileSync(glock, 'utf8'));
        if (c.pid !== process.pid && c.data !== DATA && Date.now() - +new Date(c.at) < 30 * 60e3) {
          process.kill(c.pid, 0);
          return console.log('другой экран на этом компьютере сейчас проверяет себя — этот проверю позже');
        }
      } catch {
        /* замка нет или тот процесс кончился */
      }
      try {
        fs.mkdirSync(path.dirname(glock), { recursive: true });
        fs.writeFileSync(glock, JSON.stringify({ pid: process.pid, data: DATA, at: new Date().toISOString() }));
      } catch {
        /* не записалось — проверяемся без общего замка */
      }
    }
    fs.writeFileSync(F.checking, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
    try {
      await selfcheckRun();
    } finally {
      fs.rmSync(F.checking, { force: true });
      try {
        if (glock && JSON.parse(fs.readFileSync(glock, 'utf8')).pid === process.pid) fs.rmSync(glock, { force: true });
      } catch {
        /* уже снят */
      }
    }
  },

  /** Включить или выключить сторожа («Экран отвечает сам»). */
  wake({ pos }) {
    const to = pos[0];
    if (to !== 'on' && to !== 'off') return console.log(`Экран отвечает сам: ${wakeOn() ? 'включено' : 'выключено'}; сторож ${watchAlive() ? 'работает' : 'не запущен'}. Переключить: screen wake on | off`);
    const st = read(F.settings, {});
    if (to === 'on') delete st.wake;
    else st.wake = false;
    write(F.settings, st);
    // работающий сторож сам увидит выключатель и уйдёт; отметку «жив» снимаем сразу
    if (to === 'off') fs.rmSync(BEAT, { force: true });
    // сторожа держит хук конца хода (решение 305) или плагин — тогда запускать его руками не нужно
    console.log(to === 'on' ? `включено. ${rewakeHook() ? 'Сторожа запустит сам хук конца хода — запускать его не нужно.' : watchHow()}` : 'выключено: ответы на экране чат увидит при следующем сообщении пользователя');
  },

  /**
   * Чат Claude ждёт твоего разрешения (perm-notice). Хук Notification (permission_prompt) зовёт perm --hook:
   * Экран показывает плашку «ответь в окне Claude» и метку на задаче. Следующее действие чата или конец хода её снимают.
   *   perm --hook | perm clear | perm
   */
  perm({ pos, opt }) {
    if (pos[0] === 'clear') {
      fs.rmSync(F.perm, { force: true });
      return console.log('плашка «ждёт разрешения» снята');
    }
    if (!opt.hook) {
      const v = read(F.perm, null);
      return console.log(v ? `ждёт разрешения с ${v.at}: ${v.bubble ?? '—'}` : 'разрешения никто не ждёт');
    }
    try {
      if (process.env.SCREEN_OFF === '1' || !fs.existsSync(F.graph)) return;
      const ev = JSON.parse(stdin() || '{}');
      if (ev.notification_type && ev.notification_type !== 'permission_prompt') return;
      write(F.perm, { at: now(), bubble: currentBubble(loadGraph()), text: String(ev.message ?? '').slice(0, 200) });
    } catch {
      /* хук не должен мешать работе */
    }
  },

  /**
   * Лимит Claude кончился посреди работы (пузырь find-limit-forecast). Хук StopFailure (matcher rate_limit) зовёт limit --hook:
   * Экран узнаёт время сброса (из слов Claude Code или из точных процентов «Мой Claude»), пишет под пузырём
   * «упёрся в лимит — продолжу в 18:05», а сторож будит чат, когда лимит сбросится, и чат продолжает сам.
   *   limit --hook        читает событие из stdin
   *   limit               что ждёт сейчас
   *   limit clear         забыть все паузы
   */
  /**
   * Ты нажал «стоп» (Esc) — Claude Code зовёт хук Interrupt (пузырь stop-clears-ring, из harness-study). Конец хода (Stop)
   * в этом случае не зовётся: кольцо «в работе» крутилось бы зря, строка «что делается» висела бы, а сторож считал бы,
   * что чат ещё работает. Задача этого чата возвращается в очередь с пометкой, кто и когда остановил.
   * Задачи помощников и других чатов не трогаем: они могут работать дальше.
   */
  interrupt({ opt }) {
    if (!opt.hook) return console.log(Ts('interrupt --hook — для хука Interrupt: ты нажал «стоп», задача этого чата возвращается в очередь', 'interrupt --hook — for the Interrupt hook: you pressed stop, this chat’s task goes back to the queue'));
    try {
      if (process.env.SCREEN_OFF === '1' || !fs.existsSync(F.graph)) return;
      const ev = JSON.parse(stdin() || '{}');
      // остановил не человек (сам Claude Code, система) — не наше дело
      if (ev.source && ev.source !== 'user') return;
      const sid = String(ev.session_id ?? process.env.CLAUDE_CODE_SESSION_ID ?? '');
      let chats = [];
      try {
        chats = JSON.parse(fs.readFileSync(F.chats, 'utf8'));
      } catch {
        chats = [];
      }
      if (!Array.isArray(chats)) chats = [];
      const mine = sid ? chats.find((c) => c.session === sid) : null;
      const d = new Date();
      const why = T(`ты нажал «стоп» в ${d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })} — задача стоит, пока ты не вернёшь её в работу`, `you pressed stop at ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} — the task waits until you put it back to work`);
      const recent = (at, ms) => Date.now() - +new Date(at) < ms;
      // помощники Claude Code после «стоп» могут работать дальше — их задачи остаются «в работе»
      const helping = [read(F.helpers, [])].flat().filter((h) => h?.bubble && recent(h.at, 3600e3)).map((h) => h.bubble);
      const release = acquire(DATA, 'стоп', 3000);
      let back = [];
      try {
        const g = loadGraph();
        const foreign = foreignWork(sid);
        const ids = mine
          ? chatIds(mine).filter((id) => g.bubbles.some((b) => b.id === id && b.status === 'working' && !b.archived))
          : g.bubbles
              .filter((b) => b.status === 'working' && !b.archived && !b.autopilot?.on && !foreign(b))
              .map((b) => b.id)
              // главный чат: чужие задачи (их ведут отдельные чаты или только что запущенные) не его
              .filter((id) => !chats.some((c) => chatIds(c).includes(id) && c.session !== sid) && ![read(F.sidechats, [])].flat().some((c) => c?.bubble === id));
        back = resetIdle(g, ids.filter((id) => !helping.includes(id)), why, { stop: true });
      } finally {
        release();
      }
      // ход кончился: сторож снова может будить этот чат
      if (mine) saveSide(sid, { turn: null });
      else saveWatch({ turn: null });
      // строка «что делается сейчас» у этого чата гаснет
      const cur = read(F.now, null);
      if (cur && typeof cur === 'object') {
        if (mine && cur.helpers?.[`chat:${sid}`]) delete cur.helpers[`chat:${sid}`];
        if (!mine) delete cur.main;
        write(F.now, cur);
      }
      if (back.length && opt.verbose) console.log(back.join(' '));
    } catch {
      /* хук не должен мешать работе */
    }
  },
  limit({ pos, opt }) {
    if (pos[0] === 'clear') {
      fs.rmSync(F.pause, { force: true });
      return console.log('паузы по лимиту забыты');
    }
    if (!opt.hook) {
      const lines = pauseLines();
      return console.log(lines.length ? lines.join('\n') : 'никто не ждёт сброса лимита');
    }
    try {
      if (process.env.SCREEN_OFF === '1' || !fs.existsSync(F.graph)) return;
      const ev = JSON.parse(stdin() || '{}');
      if (ev.error && ev.error !== 'rate_limit') return;
      const t = Date.now();
      const said = [ev.last_assistant_message, typeof ev.error_details === 'string' ? ev.error_details : JSON.stringify(ev.error_details ?? '')].join(' ');
      let reset = resetFromText(said, t);
      if (!(reset > t)) reset = resetFromUsage(t);
      const sure = reset > t && reset - t < 8 * 86_400_000;
      // не поняли, когда сброс, — попробуем через час: если лимит ещё не кончился, хук сработает снова и подождёт ещё
      const until = sure ? reset + 2 * 60_000 : t + 3_600_000;
      const sid = String(ev.session_id ?? process.env.CLAUDE_CODE_SESSION_ID ?? 'main');
      let chats = [];
      try {
        chats = JSON.parse(fs.readFileSync(F.chats, 'utf8'));
      } catch {
        chats = [];
      }
      const mine = Array.isArray(chats) ? chats.find((c) => c.session === sid) : null;
      const bubble = mine ? chatCur(mine) : currentBubble(loadGraph());
      const at = now();
      write(F.pause, { ...loadPauses(), [sid]: { at, until: new Date(until).toISOString(), bubble, sure, side: !!mine } });
      // строка под пузырём: живёт до сброса, а не 15 минут, как обычная
      // в строке — само время сброса (18:05); сторож будит на пару минут позже, чтобы лимит точно успел сброситься
      const enT = (ms) => new Date(ms).toLocaleString('en-GB', { weekday: ms - t > 20 * 3_600_000 ? 'short' : undefined, hour: '2-digit', minute: '2-digit' });
      const text = sure ? Ts(`продолжу ${whenRu(reset, t)} — лимит`, `back at ${enT(reset)} — limit`) : Ts(`попробую ${whenRu(until, t)} — лимит`, `retry at ${enT(until)} — limit`);
      let cur = {};
      try {
        cur = JSON.parse(fs.readFileSync(F.now, 'utf8')) ?? {};
      } catch {
        cur = {};
      }
      const line = { text, at, bubble, until: new Date(until).toISOString() };
      if (mine) write(F.now, { ...cur, helpers: { ...(cur.helpers ?? {}), [`chat:${sid}`]: line } });
      else write(F.now, { ...cur, main: line });
      // ход кончился: сторож не должен считать, что чат ещё работает
      if (!mine) saveWatch({ turn: null });
    } catch {
      /* хук не должен мешать работе */
    }
  },

  /**
   * Брошенные «в работе» (пузырь stale-work): задачи, по которым никто ничего не делал полчаса, возвращаются в очередь.
   * Зовёт сам Экран, пока он открыт, — так он показывает правду, даже если ход оборвался без конца хода.
   *   idle            вернуть в очередь
   *   idle --dry      только показать
   */
  idle({ opt }) {
    const g = loadGraph();
    // заодно снять противоречие «Claude вернётся сам» + «нужно твоё действие» (пузырь later-hide)
    const healed = opt.dry ? [] : healLater(g, laterClash(g));
    if (healed.length && !opt.quiet) console.log(Ts(`отложенное до возврата Claude больше не просит действия: ${healed.join(', ')}`, `postponed until Claude returns, no longer asks for action: ${healed.join(', ')}`));
    const list = staleWorking(g, Number(opt.minutes) || IDLE_MIN);
    if (!list.length) return opt.quiet ? undefined : console.log(Ts('брошенных задач «в работе» нет', 'no abandoned tasks "in progress"'));
    if (opt.dry) return console.log(list.map((b) => `${b.id}  «${b.title}»  ${Ts('последнее движение', 'last move')} ${when(b.updatedAt)}`).join('\n'));
    const done = resetIdle(g, list.map((b) => b.id), T(`никто не работал над задачей ${IDLE_MIN} мин — вернул в очередь`, `nobody worked on the task for ${IDLE_MIN} min — back to the queue`));
    if (!opt.quiet) console.log(Ts(`вернул в очередь: ${done.join(', ')}`, `back to the queue: ${done.join(', ')}`));
  },

  now({ pos, opt }) {
    const load = () => {
      try {
        const v = JSON.parse(fs.readFileSync(F.now, 'utf8'));
        return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
      } catch {
        return {};
      }
    };
    if (pos[0] === 'clear') {
      fs.rmSync(F.now, { force: true });
      return console.log('строка «сейчас» убрана');
    }
    if (!opt.hook) {
      const cur = load();
      const rows = [cur.main && `главный чат  ${cur.main.bubble ?? '—'}  ${cur.main.text}`, ...Object.entries(cur.helpers ?? {}).map(([k, h]) => `${k.startsWith('chat:') ? 'отдельный чат' : 'помощник    '} ${h.bubble ?? '—'}  ${h.text}`)].filter(Boolean);
      return console.log(rows.length ? rows.join('\n') : 'сейчас ничего не идёт');
    }
    try {
      if (process.env.SCREEN_OFF === '1') return;
      const ev = JSON.parse(stdin() || '{}');
      // железное правило: правка с нарушением не проходит (решение 304)
      const iron = (ev.hook_event_name ?? 'PreToolUse') === 'PreToolUse' ? ironGate(ev) || trashGate(ev) || dataGate(ev) : '';
      if (iron) return void process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: iron } }));
      // git push, git clean, git reset --hard, screen attach / detach / update — только по его слову: спрашивает окно разрешения
      const ask = (ev.hook_event_name ?? 'PreToolUse') === 'PreToolUse' ? askGate(ev) : '';
      if (ask) return void process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: ask } }));
      // скилл позвали: учёт пользования, общий на все проекты — скилл без дела месяц Экран предложит убрать (skills used)
      if (ev.tool_name === 'Skill' && (ev.hook_event_name ?? 'PreToolUse') === 'PreToolUse') noteSkillUse(SKILLS_USED(), ev.tool_input?.skill);
      if (!fs.existsSync(F.graph)) return;
      // внешняя генерация (пузырь ext-jobs): после шага в Claude Code хук нужен только ей — строку «сейчас» пишет хук до шага
      jobNote(ev);
      if (ev.hook_event_name === 'PostToolUse' && !process.env.SCREEN_AGENT) return;
      // чат снова действует — значит, разрешение дали (или отказали): плашка «ждёт разрешения» больше не правда
      fs.rmSync(F.perm, { force: true });
      // чат сделал шаг — значит, лимит уже не мешает
      if (!ev.agent_id) clearPause(String(ev.session_id ?? ''));
      noteTouched(ev);
      wokeHelper(ev);
      noteSideStart(ev);
      const text = nowPhrase(ev);
      const cur = load();
      const at = now();
      const helpers = Object.fromEntries(Object.entries(cur.helpers ?? {}).filter(([, h]) => Date.now() - +new Date(h?.at) < 15 * 60 * 1000 || Date.parse(h?.until ?? '') > Date.now()));
      // действие отдельного чата (sub-chats): его строка — под его пузырём, как у помощника, а не в строке главного чата
      let chats = [];
      try {
        chats = JSON.parse(fs.readFileSync(F.chats, 'utf8'));
      } catch {
        chats = [];
      }
      const mine = !ev.agent_id && ev.session_id && Array.isArray(chats) ? chats.find((c) => c.session === ev.session_id) : null;
      // действие без своей строки (поиск инструментов, окна приложения): строку не меняем, но отмечаем, что чат жив —
      // иначе через 15 минут экран решит, что работа встала (пузырь stale-work)
      if (!text) {
        const key = mine ? `chat:${mine.session}` : ev.agent_id;
        if (key && helpers[key]) write(F.now, { ...cur, helpers: { ...helpers, [key]: { ...helpers[key], at } } });
        else if (!key && cur.main && !cur.main.until) write(F.now, { ...cur, helpers, main: { ...cur.main, at } });
        if (mine) {
          mine.at = at;
          write(F.chats, chats);
        }
        return;
      }
      if (mine) {
        helpers[`chat:${mine.session}`] = { text, at, bubble: chatCur(mine) };
        write(F.now, { ...cur, helpers });
        mine.at = at;
        write(F.chats, chats);
        return;
      }
      if (ev.agent_id) {
        // действие помощника: его пузырь знает список помощников (его ведёт хук helper)
        let bubble = helpers[ev.agent_id]?.bubble ?? null;
        try {
          const list = JSON.parse(fs.readFileSync(F.helpers, 'utf8'));
          bubble = (Array.isArray(list) && list.find((h) => h.id === ev.agent_id)?.bubble) || bubble;
        } catch {
          /* списка нет — строка останется без пузыря */
        }
        helpers[ev.agent_id] = { text, at, bubble };
        write(F.now, { ...cur, helpers });
      } else {
        // действие главного чата: задача — фокус дня, если он в работе; иначе последняя взятая в работу из не отданных помощникам
        const bubble = currentBubble(loadGraph());
        write(F.now, { ...cur, helpers, main: { text, at, bubble } });
      }
    } catch {
      /* хук не должен мешать работе */
    }
  },

  helper({ pos, opt }) {
    const LIFE = 60 * 60 * 1000; // помощник, о конце которого не сообщили, через час считается закончившим
    const load = () => {
      try {
        const v = JSON.parse(fs.readFileSync(F.helpers, 'utf8'));
        return Array.isArray(v) ? v.filter((h) => Date.now() - +new Date(h.at) < LIFE) : [];
      } catch {
        return [];
      }
    };
    if (pos[0] === 'list') {
      const all = load();
      if (!all.length) return console.log('помощники сейчас не работают');
      return all.forEach((h) => console.log(`${(h.bubble ?? '—').padEnd(18)} ${h.title} , с ${String(h.at).slice(11, 16)}`));
    }
    if (pos[0] === 'clear') {
      fs.rmSync(F.helpers, { force: true });
      return console.log('список помощников очищен');
    }
    if (!opt.hook) fail('helper --hook (событие в stdin), helper list, helper clear');
    try {
      if (process.env.SCREEN_OFF === '1' || !fs.existsSync(F.graph)) return;
      const ev = JSON.parse(stdin() || '{}');
      const name = ev.hook_event_name;
      const fromHelper = !!ev.agent_id && name !== 'SubagentStop';
      if (name !== 'SubagentStop' && (ev.tool_name !== 'Agent' || fromHelper)) return;
      const release = acquire(DATA, 'хук: помощники', 2000);
      try {
        let all = load();
        if (name === 'PreToolUse') {
          // задача помощника — та, над которой работает запустивший его чат. Отдельный чат знает свой пузырь (attached.chats.json);
          // главный — фокус дня, иначе последняя «в работе». Раньше брался только общий фокус, и при нескольких чатах сразу
          // помощник вставал значком на чужой пузырь (пузырь why-new: помощники чата why-new висели на queue-runs).
          const g = loadGraph();
          const working = g.bubbles.filter((b) => !b.archived && b.status === 'working').sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt));
          const own = ev.session_id ? [read(F.chats, [])].flat().find((c) => c?.session === ev.session_id && g.bubbles.some((b) => b.id === c.bubble && !b.archived)) : null;
          // главный чат назвал пузырь в задании помощника («пузырь X», id в описании) — помощник работает на него, а не на фокус
          // (находка S3 разбора проекта студии: помощник задачи X висел значком на пузыре в фокусе)
          const open = g.bubbles.filter((b) => !b.archived && b.status !== 'done' && b.status !== 'idea');
          const named = (t) => {
            const text = String(t ?? '');
            if (!text) return null;
            const m = /(?:пузыр\S*|bubble)\s+[«"'`]?([a-z0-9][a-z0-9-]*)/iu.exec(text);
            if (m && open.some((b) => b.id === m[1])) return m[1];
            const hit = open.filter((b) => new RegExp(`(^|[^\\p{L}\\p{N}_-])${b.id}($|[^\\p{L}\\p{N}_-])`, 'u').test(text));
            return hit.length === 1 ? hit[0].id : null;
          };
          const hint = own ? null : (named(ev.tool_input?.description) ?? named(ev.tool_input?.prompt));
          const bubble = own?.bubble || hint || (g.focus?.id && working.find((b) => b.id === g.focus.id)?.id) || working[0]?.id || null;
          const title = String(ev.tool_input?.description ?? 'Помощник').replace(/\s+/g, ' ').trim().slice(0, 80);
          all = all.filter((h) => h.id !== ev.tool_use_id);
          all.push({ id: ev.tool_use_id ?? `h-${Date.now()}`, title, kind: ev.tool_input?.subagent_type ?? null, bubble, at: now() });
        } else if (name === 'PostToolUse') {
          const r = ev.tool_response ?? {};
          const h = all.find((x) => x.id === ev.tool_use_id);
          // фоновый помощник: вызов вернулся сразу, работа идёт — запоминаем его настоящее имя; обычный — уже закончил
          if (r.isAsync && r.agentId && h) h.id = r.agentId;
          else all = all.filter((x) => x.id !== ev.tool_use_id);
        } else if (name === 'SubagentStop') {
          all = all.filter((x) => x.id !== ev.agent_id);
          try {
            const cur = JSON.parse(fs.readFileSync(F.now, 'utf8'));
            if (cur?.helpers?.[ev.agent_id]) {
              delete cur.helpers[ev.agent_id];
              write(F.now, cur);
            }
          } catch {
            /* строки «сейчас» нет */
          }
        }
        if (all.length) write(F.helpers, all);
        else fs.rmSync(F.helpers, { force: true });
      } finally {
        release();
      }
    } catch {
      /* хук не должен мешать работе */
    }
  },

  /** Хук Stop: не даёт закончить ход с повреждёнными данными или неотвеченными комментариями. */
  'stop-check'({ opt } = { opt: {} }) {
    if (process.env.SCREEN_OFF === '1') return;
    fs.rmSync(F.perm, { force: true });
    let input = {};
    try {
      input = JSON.parse(stdin() || '{}');
    } catch {
      /* без входа — просто проверяем */
    }
    if (!input || typeof input !== 'object') input = {};
    // ход дошёл до конца — лимит этому чату больше не мешает
    clearPause(String(input.session_id ?? process.env.CLAUDE_CODE_SESSION_ID ?? ''));
    // отдельный чат (sub-chats) отвечает только за свой пузырь: чужие вопросы, очередь и сторож — забота главного чата
    let chats = [];
    try {
      chats = JSON.parse(fs.readFileSync(F.chats, 'utf8'));
    } catch {
      chats = [];
    }
    const sid = input.session_id || process.env.CLAUDE_CODE_SESSION_ID || '';
    const mineChat = Array.isArray(chats) ? chats.find((c) => c.session === sid) : null;
    // вторая ли это попытка кончить ход: ход, который начал сторож, приложение помечает так же, но попытка в нём первая
    const again = !takeWoken(sid, !!mineChat) && input.stop_hook_active === true;
    // хук «сообщение отправлено» не успел (ноутбук только проснулся) — слова человека берём из журнала разговора (пузырь wake-lost)
    const lost = new Set(saveLost({ ...input, session_id: sid }));
    // бывший отдельный чат: чужая очередь и чужие вопросы — не его; проверяем только целость данных
    if (!mineChat && retiredChat(sid)) {
      const v0 = validate();
      if (v0.problems.length && !again) console.log(JSON.stringify({ decision: 'block', reason: Ts(`Данные экрана повреждены (${v0.problems.length}):\n  ${v0.problems.slice(0, 8).join('\n  ')}`, `The screen data is damaged (${v0.problems.length}):\n  ${v0.problems.slice(0, 8).join('\n  ')}`) }));
      return;
    }
    if (mineChat) {
      // ход отдельного чата кончился: его сторож может будить (пока ход шёл, он ждал)
      saveSide(sid, { turn: null });
      const v0 = validate();
      if (v0.problems.length && !again) {
        console.log(JSON.stringify({ decision: 'block', reason: Ts(`Данные экрана повреждены (${v0.problems.length}):\n  ${v0.problems.slice(0, 8).join('\n  ')}`, `The screen data is damaged (${v0.problems.length}):\n  ${v0.problems.slice(0, 8).join('\n  ')}`) }));
        return;
      }
      // жалоба пользователя в этом чате или «Доделать» его пузырю — сначала запись в журнал ошибок (пузырь anger-watch)
      const sp0 = v0.problems.length ? [] : slipsPending({ sid, only: new Set(chatIds(mineChat)) });
      if (sp0.length && !again) return console.log(JSON.stringify({ decision: 'block', reason: asCmd(slipReason(sp0)) }));
      // отдельный чат кончил ход, а его задача «в работе»: на экране бежит кольцо, хотя чат молчит (пузырь stale-work)
      // его помощники ещё трудятся (в фоне) — задача «в работе» по праву, как у главного чата (проект студии, 13.12: чат запустил
      // двух помощников искать дизайнеров, и конец хода тут же велел снять «в работе»)
      const fresh0 = (at, ms) => Date.now() - +new Date(at) < ms;
      const helped = new Set([
        ...[read(F.helpers, [])].flat().filter((h) => h?.bubble && fresh0(h.at, 3600e3)).map((h) => h.bubble),
        ...Object.entries(read(F.now, {})?.helpers ?? {}).filter(([k, h]) => k !== `chat:${sid}` && h?.bubble && fresh0(h.at, IDLE_MIN * 60e3)).map(([, h]) => h.bubble),
      ]);
      const own = v0.problems.length ? null : loadGraph().bubbles.find((b) => chatIds(mineChat).includes(b.id) && !b.archived && b.status === 'working' && !b.autopilot?.on && !helped.has(b.id));
      if (own && process.env.SCREEN_IDLE_WORK !== '0') {
        if (!again)
          return console.log(JSON.stringify({ decision: 'block', reason: asCmd(Ts(`Ход кончается, а твоя задача ${own.id} «${own.title}» осталась «в работе»: на экране бежит кольцо, хотя ты молчишь. Сделал — screen status ${own.id} done (с отчётом). Нужен ответ пользователя — waiting с вопросом. Ждёшь другой чат, генерацию или фоновую работу — screen status ${own.id} new --waits "что ждём": сторож не будет гонять тебя по кругу. Отложил — screen status ${own.id} new.`, `The turn is ending, but your task ${own.id} "${own.title}" is still "in progress": its ring runs on the screen while you are silent. Finished — screen status ${own.id} done (with a report). The user's answer is needed — waiting with a question. Waiting for another chat, a generation or background work — screen status ${own.id} new --waits "what for": the watcher will not wake you in circles. Put aside — screen status ${own.id} new.`)) }));
        const release = acquire(DATA, 'конец хода', 3000);
        try {
          resetIdle(loadGraph(), [own.id], T('отдельный чат кончил ход, а задача осталась «в работе» — вернул в очередь', 'the separate chat ended its turn with the task still "in progress" — back to the queue'));
        } finally {
          release();
        }
      }
      // ход отдельного чата кончился: на экране он больше не «работает» (плашка «ещё N чатов работают» врала полчаса, журнал проекта 07.12.2026)
      try {
        const list = JSON.parse(fs.readFileSync(F.chats, 'utf8'));
        const me = Array.isArray(list) ? list.find((c) => c.session === sid) : null;
        if (me) {
          me.idle = new Date().toISOString();
          write(F.chats, list);
        }
        const cur = JSON.parse(fs.readFileSync(F.now, 'utf8')) ?? {};
        const key = `chat:${sid}`;
        if (cur.helpers?.[key] && !cur.helpers[key].until) {
          const { [key]: _gone, ...rest } = cur.helpers;
          write(F.now, { ...cur, helpers: rest });
        }
      } catch {
        /* хук не должен мешать работе */
      }
      return;
    }
    // Второй раз подряд ход не блокируем — защита от зацикливания. Но и молча не пропускаем:
    // всё, что осталось несделанным, пользователь увидит строкой в чате.
    const second = again;
    const v = validate();
    const reasons = [];
    if (v.problems.length) reasons.push(Ts(`Данные экрана повреждены (${v.problems.length}):\n  ${v.problems.slice(0, 8).join('\n  ')}\nИсправь командами screen и проверь: node screen/tools/screen.mjs check`, `The screen data is damaged (${v.problems.length}):\n  ${v.problems.slice(0, 8).join('\n  ')}\nFix it with screen commands and check: node screen/tools/screen.mjs check`));
    const o = v.problems.length ? null : overview();
    // пузыри, которые слушает живой сторож отдельного чата, — его забота: главный чат за них не останавливаем (противоречие 11)
    const covered = sideCovered();
    // и пузыри, которые ведёт отдельный чат, пока слова свежие: главный только пересылает, отвечает тот (logic-audit-4)
    const led = sideLeads();
    const saidAt = (bid) => o?.comments?.filter((c) => c.bubbleId === bid && c.author === 'user').at(-1)?.at;
    if (o) o.answered = o.answered.filter((b) => !covered.has(b.id) && !led(b.id, saidAt(b.id)));
    v.unread = v.unread.filter((c) => !covered.has(c.bubbleId) && !led(c.bubbleId, c.at));
    if (o?.answered.length)
      reasons.push(Ts(`Пользователь ответил на все вопросы, а пузырь всё ещё «ждёт»: ${o.answered.map((b) => b.id).join(', ')}. Сделай, что следует из ответов, обнови отчёт и смени статус (screen status <id> working|done) либо задай новый вопрос.`, `The user answered all questions, but the bubble is still "waiting": ${o.answered.map((b) => b.id).join(', ')}. Do what follows from the answers, update the report and change the status (screen status <id> working|done), or ask a new question.`));
    const hang = o ? leftUnanswered(o.live, o.comments) : [];
    if (hang.length)
      reasons.push(
        Ts(`Пузырь больше не ждёт пользователя, а вопрос в нём открыт — окошко с вопросом всё ещё висит на экране: ${hang.map(({ b, q }) => `${b.id}, ${q.id} «${q.question}»`).join('; ')}. `, `The bubble no longer waits for the user, but its question is open — the question box is still on the screen: ${hang.map(({ b, q }) => `${b.id}, ${q.id} "${q.question}"`).join('; ')}. `) +
          Ts(`Он ответил в чате — запиши его слова: ${answerHow(hang[0].b.id, hang[0].q.id)}. Не отвечал, и вопрос ждёт — верни пузырю waiting. Вопрос пока не нужен (готовишь варианты) — screen question ${hang[0].b.id} ${hang[0].q.id} later --why «почему».`, `If the user answered in the chat — record the user's words: ${answerHow(hang[0].b.id, hang[0].q.id)}. If the question still waits for an answer, return the bubble to waiting.`),
      );
    // Пользователь написал, не ответив на вопрос, — что-то пошло не так: вопрос ушёл из-под поля ввода, Claude решает его судьбу
    const byp = o ? bypassedQuestions(o.live, o.comments) : [];
    if (byp.length)
      reasons.push(
        Ts(
          `Пользователь написал, не ответив на вопрос (${byp.length}): ${byp.slice(0, 6).map(({ b, q }) => `${b.id}/${q.id} «${String(q.question).slice(0, 50)}»`).join('; ')}. Вопрос убран из-под поля ввода. Его слова отвечают на вопрос — запиши ответ (${answerHow(byp[0].b.id, byp[0].q.id)}). Нет — перепроверь: ${bypassHow(byp[0].b.id, byp[0].q.id)}.`,
          `The user wrote without answering a question (${byp.length}): ${byp.slice(0, 6).map(({ b, q }) => `${b.id}/${q.id} "${String(q.question).slice(0, 50)}"`).join('; ')}. The question left the spot above the input. If their words answer it, record the answer (${answerHow(byp[0].b.id, byp[0].q.id)}). If not, re-check it: ${bypassHow(byp[0].b.id, byp[0].q.id)}.`,
        ),
      );
    if (v.disputed.length) reasons.push(Ts(`Пользователь сказал «нет» на твои догадки (${v.disputed.length}) — исправь привязку (screen unfragment + screen fragment, либо screen unlink / screen link) и скажи об этом:\n  ${v.disputed.join('\n  ')}`, `The user said "no" to your guesses (${v.disputed.length}) — fix the link (screen unfragment + screen fragment, or screen unlink / screen link) and say so:\n  ${v.disputed.join('\n  ')}`));
    if (!v.problems.length) {
      const loose = listFiles(F.messages)
        .map((f) => read(f, null))
        // сказанное в чате напоминаем сутки; просьбу, сказанную на экране, — пока не разобрана: кроме экрана, её никто не слышал
        .filter((m) => m?.auto && !m.noBubble && !(m.fragments ?? []).length && (m.via === 'screen' || Date.now() - +new Date(m.at) < 24 * 3600e3))
        // сказанное в другом чате полчаса — его забота: тот чат как раз его разбирает. Дольше лежит — значит, тот чат его бросил
        // (закрыт, упал), и напоминаем любому. У старых записей номера чата нет
        .filter((m) => !m.sid || !sid || m.sid === sid || m.via === 'screen' || Date.now() - +new Date(m.at) > 30 * 60e3);
      if (loose.length)
        reasons.push(Ts(`${loose.every((m) => m.remind) ? 'Твои напоминания себе (поставил Claude, не пользователь) сработали' : 'Сообщения пользователя сохранены'}, но не разобраны на пузыри (${loose.length}): ${loose.map((m) => `${m.id}${m.remind && !loose.every((x) => x.remind) ? ' (твоё напоминание)' : lost.has(m.id) ? ' (хук не успел его записать, взято из журнала разговора)' : ''} «${m.text.slice(0, 60).replace(/\s+/g, ' ')}…»`).join('; ')}. Привяжи: screen fragment <id> <пузырь> --quote "…" — или screen nobubble <id> "почему".`, `${loose.every((m) => m.remind) ? 'Your own reminders (set by Claude, not the user) went off' : "The user's messages are saved"} but not sorted into bubbles (${loose.length}): ${loose.map((m) => `${m.id}${m.remind && !loose.every((x) => x.remind) ? ' (your reminder)' : lost.has(m.id) ? ' (the hook ran out of time, taken from the conversation log)' : ''} "${m.text.slice(0, 60).replace(/\s+/g, ' ')}…"`).join('; ')}. Link them: screen fragment <id> <bubble> --quote "…" — or screen nobubble <id> "why".`));
    }
    // пользователь недоволен («опять», «Доделать») — ход не кончается, пока ошибка не названа и не записана (пузырь anger-watch)
    if (!v.problems.length) {
      const sp = slipsPending({ sid, skip: covered });
      if (sp.length) reasons.push(slipReason(sp));
    }
    // «В работе» значит «чат делает это сейчас». Ход кончается — задача должна стать готовой, ждать пользователя или вернуться в очередь:
    // иначе на пузыре бежит кольцо, хотя никто не работает. Задачи, над которыми ещё трудятся помощники, остаются в работе по праву.
    // В подключённом проекте (--soft) — тоже: обход 07.12.2026 нашёл там задачи «в работе» ночами напролёт (пузырь stale-work).
    if (o && process.env.SCREEN_IDLE_WORK !== '0') {
      const fresh = (at, ms) => Date.now() - +new Date(at) < ms;
      // помощник, о конце которого не сообщили, через час уже не помощник (как в списке помощников)
      const helping = [read(F.helpers, [])].flat().filter((h) => h?.bubble && fresh(h.at, 3600e3)).map((h) => h.bubble);
      // помощник (и фоновый тоже) недавно сделал шаг по задаче — она в работе по праву, даже если он запущен давно (журнал проекта, 07.12.2026)
      helping.push(...Object.values(read(F.now, {})?.helpers ?? {}).filter((h) => h?.bubble && fresh(h.at, IDLE_MIN * 60e3)).map((h) => h.bubble));
      // пузыри, которые ведут отдельные чаты, — «в работе» по праву, пока тот чат действует; давно молчит — уже нет
      // и пока его ход идёт, даже без шагов полчаса (долгая генерация): пузырь работающего чата главный не трогает (пузырь side-chat-many)
      if (Array.isArray(chats)) helping.push(...chats.filter((c) => sideBusy(c)).flatMap(chatIds));
      // главный чат только что запустил отдельный чат (chat link): тот ещё не успел сделать шаг — его задачу не трогаем
      helping.push(...[read(F.sidechats, [])].flat().filter((c) => c?.bubble && fresh(c.since, IDLE_MIN * 60e3)).map((c) => c.bubble));
      // задачу ведёт другой чат, и он недавно ею двигал, — не наш конец хода (находка S1)
      const foreign = foreignWork(sid);
      const idle0 = o.working.filter((b) => !helping.includes(b.id) && !b.autopilot?.on && !foreign(b));
      // Задачу, которой за этот ход никто не касался (ни статуса, ни заметки, ни отчёта), программа возвращает в очередь сама,
      // не останавливая ход: решать тут нечего, это просто забытое кольцо (≈52 остановки, пузырь patch-hunt).
      // Задачу, которую чат трогал за этот ход, — останавливаем: только он знает, готово ли (done), ждёт ли ответа или отложено.
      const turnAt = +new Date(watchFile().turn ?? 0);
      const touchedNow = (b) => !turnAt || (b.history ?? []).some((h) => +new Date(h.at) >= turnAt) || +new Date(read(path.join(F.reports, `${b.id}.json`), null)?.updatedAt ?? 0) >= turnAt;
      const stale = idle0.filter((b) => !touchedNow(b));
      if (stale.length) {
        const release = acquire(DATA, 'конец хода', 3000);
        try {
          resetIdle(loadGraph(), stale.map((b) => b.id), T('за ход задачу никто не трогал — вернул в очередь', 'nobody touched the task during the turn — back to the queue'));
        } finally {
          release();
        }
      }
      const idle = idle0.filter((b) => touchedNow(b));
      // второй раз подряд ход не держим — но и экран не врёт: брошенное само уходит в очередь
      if (idle.length && second) {
        const release = acquire(DATA, 'конец хода', 3000);
        try {
          resetIdle(loadGraph(), idle.map((b) => b.id), T('ход кончился, а задача осталась «в работе» — вернул в очередь', 'the turn ended with the task still "in progress" — back to the queue'));
        } finally {
          release();
        }
      }
      if (idle.length)
        reasons.push(
          Ts(`Ход кончается, а задача осталась «в работе»: ${idle.map((b) => `${b.id} «${b.title}»`).join('; ')}. На экране у неё бежит кольцо, хотя никто не работает. `, `The turn is ending, but a task is still "in progress": ${idle.map((b) => `${b.id} "${b.title}"`).join('; ')}. Its ring is running on the screen though nobody is working. `) +
            Ts(`Сделал — screen status <id> done. Нужен ответ пользователя — waiting с вопросом. Ждёшь другой чат, генерацию или фоновую работу — screen status <id> new --waits "что ждём". Отложил — верни в очередь: screen status <id> new.`, `Finished — screen status <id> done. The user's answer is needed — waiting with a question. Waiting for another chat, a generation or background work — screen status <id> new --waits "what for". Put aside — return it to the queue: screen status <id> new.`),
        );
    }
    // После подключения к проекту пользователь должен один раз увидеть: правила не спорят, ничего не потеряется.
    if (!v.problems.length && !opt.soft && attachCheckDue()) reasons.push(Ts(`Экран подключён к проекту, а правила ещё не сверены. ${attachCheckHow()}`, `Ekran is attached to a project, and the rules are not compared yet. ${attachCheckHow()}`));
    // Экран должен быть открыт без просьбы: пользователь смотрит на него, а не в чат.
    // и в подключённом проекте: экран не открыт — Claude проекта открывает его сам (кнопка панели там часто падает с кодом 126; разбор проектов 01.12.2026)
    // Мягкое — то, ради чего одного ход не останавливаем (ревизия 02.12.2026: лишний ход стоит дороже напоминания).
    // Его чат увидит в подсказке на следующее сообщение, а если ход и так остановлен — здесь же, вместе с остальным.
    const soft = [];
    if (!v.problems.length && wakeOn() && process.env.SCREEN_UP_CHECK !== '0' && !screenUp()) soft.push(Ts(`Экран не открыт: пользователь его не видит. ${screenHow()}.`, `The screen is not open: the user does not see it. ${screenHow()}.`));
    // Сторож должен ждать всегда: иначе пользователь нажмёт ответ на экране, а чат не узнает.
    if (!v.problems.length && wakeOn() && !watchOk() && !opt.soft)
      reasons.push(Ts(`Сторож экрана не запущен. ${watchHow()}. Он выйдет сам, когда пользователь что-то сделает на экране, и приложение тебя разбудит. (Выключить по слову пользователя: screen wake off.)`, `The screen watcher is not running. ${watchHow()}. It will exit by itself when the user does something on the screen, and the app will wake you. (To turn it off at the user's word: screen wake off.)`));
    // Очередь идёт сама: задача с цифрой на пузыре не должна стоять, пока Claude молчит.
    if (!v.problems.length && !opt.soft && process.env.SCREEN_QUEUE !== '0') {
      const next = queueList(o.g).find((x) => !x.waits.length && !x.ext);
      const goal = next?.b.goal ? o.g.bubbles.find((x) => x.id === next.b.goal) : null;
      if (next && goal)
        reasons.push(
          Ts(`Автопилот цели ${goal.id} «${goal.title}» включён: следующий шаг ${next.b.id} «${next.b.title}». Возьми его сейчас (screen status ${next.b.id} working), сделай, отчёт с проверкой, done — и сразу следующий. `, `Autopilot of goal ${goal.id} "${goal.title}" is on: the next step is ${next.b.id} "${next.b.title}". Take it now (screen status ${next.b.id} working), do it, write the report with a check, set done — and go straight to the next one. `) +
            Ts(`Пользователя зови только на развилке: шаг, который без его решения не сделать, — waiting с вопросом (блок needs). Остальное решай сам.`, `Call the user only at a fork: a step that cannot be done without the user's decision gets waiting with a question (a needs block). Decide the rest yourself.`),
        );
      else if (next)
        soft.push(
          Ts(`В очереди стоит задача, которую можно начать: ${next.b.id} «${next.b.title}». Пользователь видит на ней цифру и ждёт, что работа идёт. `, `The queue holds a task that can be started: ${next.b.id} "${next.b.title}". The user sees a number on it and expects the work to be going. `) +
            Ts(`Возьми её сейчас (screen status ${next.b.id} working) и сделай. Не начать без его решения — поставь ей waiting с вопросом (--needs и блок needs): тогда она ждёт его, а не стоит в очереди.`, `Take it now (screen status ${next.b.id} working) and do it. If it cannot be started without the user's decision — give it waiting with a question (--needs and a needs block): then it waits for the user and does not stand in the queue.`),
        );
    }
    if (v.unread.length) reasons.push(Ts(`Остались непрочитанные комментарии пользователя (${v.unread.length}) — ответь на каждый в отчёте пузыря (screen comment <пузырь> "…" --reply <id>), в чате — только ссылка:\n${v.unread.map(commentLine).join('\n')}`, `Unread comments from the user are left (${v.unread.length}) — answer each one in the bubble's report (screen comment <bubble> "…" --reply <id>), in the chat only the link:\n${v.unread.map(commentLine).join('\n')}`));
    if (o) {
      const asked = wakeItems().filter((i) => i.kind === 'status' && !covered.has(i.bubble));
      if (asked.length) reasons.push(Ts(`Пользователь на экране попросил взяться, а ответа нет: ${asked.map((i) => i.text).join('; ')}. Начни работу и запиши это (screen note или отчёт) либо ответь ему в пузыре.`, `The user asked on the screen to take a task, and there is no answer: ${asked.map((i) => i.text).join('; ')}. Start the work and record it (screen note or the report), or answer the user in the bubble.`));
    }
    if (reasons.length) reasons.push(...soft);
    // ход заканчивается — экран перестаёт писать «Claude уже берётся»
    if (!reasons.length || second) {
      saveWatch({ turn: null });
      // и строка «что я делаю сейчас» у главного чата гаснет; помощники могут работать дальше
      try {
        const cur = JSON.parse(fs.readFileSync(F.now, 'utf8'));
        if (cur?.main) {
          delete cur.main;
          if (Object.keys(cur.helpers ?? {}).length) write(F.now, cur);
          else fs.rmSync(F.now, { force: true });
        }
      } catch {
        /* строки нет */
      }
    }
    if (!reasons.length) return;
    // Это читает пользователь, а не Claude: от каждой причины — только первая фраза, без указаний, что делать.
    // Раньше весь текст резался по 500 знаков, и последние причины (например, «сторож не запущен») пропадали.
    if (second) {
      // конец хода со второй попытки, а несделанное осталось — знак непослушания, идёт в счёт (пузырь obey-score)
      usageNote('stop-again');
      scorePublish();
      const brief = reasons.map((r) => r.replace(/\s+/g, ' ').split(/(?<=[^.]\.)\s/)[0].replace(/\.$/, ''));
      return console.log(JSON.stringify({ systemMessage: asCmd(Ts(`Экран: Claude закончил ход, но осталось несделанное — ${brief.join('; ').slice(0, 900)}`, `Ekran: Claude ended the turn, but some things are left undone — ${brief.join('; ').slice(0, 900)}`)) }));
    }
    // --soft (подключённый проект): раньше только напоминание пользователю (systemMessage) — Claude его не видел, и одно и то же
    // «разбери сообщения» показывалось 162 раза (разбор проектов 01.12.2026). Теперь, как здесь, — один раз остановить ход
    // с причиной для Claude; второй раз подряд ход проходит (second выше), так что работа в проекте не встаёт.
    console.log(JSON.stringify({ decision: 'block', reason: asCmd(reasons.join('\n\n')) }));
  },
};
