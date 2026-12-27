/**
 * Команды Экрана: chats, claude-news, chat, limits, claude-usage, statusline, usage.
 * Часть screen.mjs (разрезан 20.12.2026, шаг 6 главного ремонта): точка входа — screen/tools/screen.mjs.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { computeLimits } from '../limits.mjs';
import { readUsage, saveUsage } from '../claude-usage.mjs';
import { DATA, F, ROOT, URL_BASE } from './paths.mjs';
import { commands, fail, now, plural, read, stdin, Ts, write } from './core.mjs';
import { loadGraph } from './graph.mjs';
import { LIMITS_EVERY, limitsText, retiredChat } from './hooks.mjs';
import { reportWorth, worthLine } from './report.mjs';
import { helpDevOn, JOURNAL, journalRecent, kindOf } from './obey.mjs';
import { chatIds, chatSessions, dropClaim, enrollChat, projectFolder } from './chats.mjs';
import { NEWS_HELP, newsApply, newsCheck, newsDigest, newsHome } from './news.mjs';

export const chatsCommands = {
  chats({ pos, opt }) {
    // Прошлые разговоры этого проекта с Claude — чтобы разложить их пузырями (первый запуск или по просьбе).
    // screen chats — список; screen chats <id> — слова человека в этом разговоре; screen chats <id> --done — отметить разобранным.
    const [id] = pos ?? [];
    const { dir, list } = chatSessions();
    if (!list.length) return console.log(`Прошлых разговоров этого проекта не нашёл (${dir}).`);
    if (!id) {
      const cut = (t) => t.replace(/\s+/g, ' ').slice(0, 110);
      console.log(`Прошлые разговоры проекта: ${list.length} (${dir})\n`);
      for (const c of list) console.log(`${c.done ? '✓' : '–'} ${c.id}  ${String(c.first).slice(0, 10)} → ${String(c.last).slice(0, 10)}  ${c.prompts.length} ${plural(c.prompts.length, 'просьба', 'просьбы', 'просьб')}\n    «${cut(c.prompts[0].text)}»`);
      console.log(`\nДальше: screen chats <id> — все слова человека; разложи на пузыри (add … --status done, потом archive --reason "из прошлого разговора"), затем screen chats <id> --done.`);
      return;
    }
    const c = list.find((x) => x.id === id || x.id.startsWith(id));
    if (!c) fail(`разговора ${id} нет: screen chats — список`);
    if (opt.done) {
      const f = path.join(DATA, 'chats-imported.json');
      const cur = read(f, { done: [] });
      if (!cur.done.includes(c.id)) cur.done.push(c.id);
      write(f, cur);
      return console.log(`${c.id}: отмечен разобранным`);
    }
    const max = opt.all ? Infinity : 60;
    console.log(`${c.id}, ${String(c.first).slice(0, 16)} → ${String(c.last).slice(0, 16)}, ${c.prompts.length} ${plural(c.prompts.length, 'просьба', 'просьбы', 'просьб')}${c.prompts.length > max ? ` (первые ${max}; все — --all)` : ''}\n`);
    c.prompts.slice(0, max).forEach((p, i) => console.log(`${i + 1}. [${String(p.at).slice(5, 16).replace('T', ' ')}] ${p.text.length > 600 ? `${p.text.slice(0, 600)}…` : p.text}\n`));
  },

  /** Что нового в Claude (решение 332): check — проверить сейчас, digest — разбор Claude, apply — применить ответы на кнопки. */
  'claude-news'({ pos, opt }) {
    const sub = pos[0] ?? 'help';
    if (sub === 'help') return console.log(NEWS_HELP());
    if (!newsHome()) return console.log(Ts('Что нового в Claude проверяет только материнский Экран (рабочая папка программы): здесь проверки нет.', "What's new in Claude is checked only by the home Ekran (the program's working folder): there is no check here."));
    if (sub === 'check')
      return newsCheck({ force: !!opt.force }).then(
        (r) =>
          console.log(
            r.first
              ? Ts(`запомнил версии: Claude ${r.disk.app ?? '—'}, Claude Code ${r.disk.code ?? '—'}. Расскажу, когда выйдет новая.`, `remembered the versions: Claude ${r.disk.app ?? '—'}, Claude Code ${r.disk.code ?? '—'}. I will tell when a new one comes out.`)
              : r.same
                ? Ts(`нового нет: Claude ${r.disk.app ?? '—'}, Claude Code ${r.disk.code ?? '—'}`, `nothing new: Claude ${r.disk.app ?? '—'}, Claude Code ${r.disk.code ?? '—'}`)
                : r.busy
                  ? Ts('данные пишет другая команда — проверю в следующий раз', 'another command is writing the data — I will check next time')
                  : Ts(`${r.merged ? 'дописал в' : 'завёл'} пузырь ${r.bubble}: ${r.what}; изменений Claude Code — ${r.items}, записей ленты — ${r.rss} — ${URL_BASE}/#/b/${r.bubble}`, `${r.merged ? 'added to' : 'created'} bubble ${r.bubble}: ${r.what}; Claude Code changes — ${r.items}, feed entries — ${r.rss} — ${URL_BASE}/#/b/${r.bubble}`),
          ),
        (e) => {
          console.error(Ts(`screen: проверка не удалась (${String(e.message).slice(0, 200)}) — повторится в следующем разговоре`, `screen: the check failed (${String(e.message).slice(0, 200)}) — it will repeat in the next conversation`));
          process.exitCode = 1;
        },
      );
    if (sub === 'digest') {
      if (!pos[1]) fail(Ts('какой пузырь: screen claude-news digest <пузырь> <файл.json>|-', 'which bubble: screen claude-news digest <bubble> <file.json>|-'));
      const raw = !pos[2] || pos[2] === '-' ? fs.readFileSync(0, 'utf8') : fs.readFileSync(path.resolve(pos[2]), 'utf8');
      const r = newsDigest(pos[1], raw);
      return console.log(Ts(`выжимка записана${r.offers ? `, предложений: ${r.offers} — пузырь ждёт его кнопок` : ' — предложений нет, пузырь готов'} — ${URL_BASE}/#/b/${pos[1]}`, `summary written${r.offers ? `, offers: ${r.offers} — the bubble waits for the user's buttons` : ' — no offers, the bubble is done'} — ${URL_BASE}/#/b/${pos[1]}`));
    }
    if (sub === 'apply') {
      const a = newsApply();
      return console.log(a.length ? a.map((x) => `${x.id} → ${{ take: Ts('в очередь', 'into the queue'), idea: Ts('в идеи', 'to ideas'), drop: Ts('убрано', 'dropped') }[x.v]}`).join('\n') : Ts('ответов нет', 'no answers'));
    }
    fail(Ts(`нет такого: claude-news ${sub}. Справка: screen claude-news help`, `no such thing: claude-news ${sub}. Help: screen claude-news help`));
  },

  /**
   * Помощники Claude (субагенты). Хуки приложения сообщают: помощник запущен (PreToolUse и PostToolUse на инструменте Agent),
   * помощник закончил (SubagentStop). Экран показывает их значком на пузыре. Никогда не мешает работе: ошибки глотаются.
   *   helper --hook      читает событие из stdin
   *   helper list        кто сейчас работает
   *   helper clear       забыть всех (если значок завис)
   */
  /**
   * Что Claude делает прямо сейчас — одна строка обычными словами. Приложение зовёт хук перед каждым действием (PreToolUse).
   * Экран показывает строку под пузырём в работе и вверху слева. Работе не мешает: ошибки глотаются, замок не берётся.
   *   now --hook    читает событие из stdin
   *   now           показать строку
   *   now clear     убрать её
   */
  /**
   * Отдельный чат ведёт пузырь (sub-chats). Чат сам говорит о себе первой командой — номер чата берётся из окружения:
   *   chat <пузырь> [--title "…"]   этот чат ведёт этот пузырь
   *   chat off [--force]             этот чат больше ничего не ведёт; чату, который ничего и не вёл, — отказ
   *   chat main                      этот чат — главный: вернуть ему сигналы после ошибочного chat или chat off
   *   chat list                      какие чаты что ведут
   * На экране такой чат стоит как помощник: значок на пузыре и его строка «что делается»; в строку главного чата не пишет.
   */
  chat({ pos, opt }) {
    const load = () => {
      try {
        const v = JSON.parse(fs.readFileSync(F.chats, 'utf8'));
        return Array.isArray(v) ? v : [];
      } catch {
        return [];
      }
    };
    const sid = process.env.CLAUDE_CODE_SESSION_ID || '';
    const list = load();
    if (!pos[0] || pos[0] === 'list') {
      const side = read(F.sidechats, []);
      if (Array.isArray(side) && side.length) console.log(side.map((c) => `${c.bubble}  ${c.title}  [${c.app}]`).join('\n'));
      if (!list.length) return console.log('отдельных чатов нет');
      return console.log(list.map((c) => `${c.bubble}  ${c.title}  (с ${c.since})${c.session === sid ? '  ← этот чат' : ''}`).join('\n'));
    }
    // главный чат запустил отдельный чат: запомнить номер чата в приложении и пузырь — чтобы убрать чат в архив, когда пузырь примут
    //   chat link <пузырь> <номер чата в приложении> [--title …] · chat forget <номер>
    if (pos[0] === 'link') {
      const [, bid, app] = pos;
      if (!bid || !app) fail('нужно: screen chat link <пузырь> <номер чата в приложении> [--title …]');
      const all = read(F.graph, { bubbles: [] }).bubbles ?? [];
      const b = all.find((x) => x.id === bid);
      if (!b) fail(`пузыря «${bid}» нет`);
      const side = read(F.sidechats, []);
      const title = typeof opt.title === 'string' && opt.title.trim() ? opt.title.trim() : b.title;
      // тот же чат на второй пузырь — добавить, а не заменить (пузырь side-chat-many): раньше запись чата стиралась,
      // и первый пузырь оставался ничьим (журнал подключённого проекта, 14.12: пузырь сцены и пузырь её ассетов)
      const prev = (Array.isArray(side) ? side : []).filter(Boolean);
      const others = prev.filter((c) => c.app === app && c.bubble !== bid).map((c) => c.bubble);
      write(F.sidechats, [...prev.filter((c) => !(c.bubble === bid && (c.app === app || c.app == null))), { app, bubble: bid, title, since: now() }]);
      // тот чат уже отметился на своём первом пузыре — новый пузырь и его: ответы в нём будят тот чат, а не главный.
      // У прочих чатов, которые когда-то взяли этот пузырь, он больше не числится
      const host = list.find((c) => c?.session && chatIds(c).some((id) => others.includes(id)));
      const next = dropClaim(list, bid, host?.session ?? null);
      const h2 = host ? next.find((c) => c.session === host.session) : null;
      if (h2 && !chatIds(h2).includes(bid)) h2.more = [...(h2.more ?? []), bid].slice(-20);
      if (h2 || list.some((c) => (c.more ?? []).includes(bid))) write(F.chats, next);
      if (others.length) console.log(Ts(`чат ${app} ведёт и прежние пузыри: ${others.join(', ')}`, `chat ${app} also keeps its earlier bubbles: ${others.join(', ')}`));
      // первой строкой — что получилось (журнал подключённого проекта: был один совет про бриф, и непонятно, записан ли чат);
      // совет — только если сам чат ещё не отметился на этом пузыре (screen chat <пузырь> из брифа)
      const cmd = read(path.join(DATA, 'attached.json'), null)?.cmd ?? 'node screen/tools/screen.mjs';
      const self = list.some((c) => chatIds(c).includes(bid)) || !!host;
      console.log(Ts(`чат ${app} записан на пузырь ${bid} («${b.title}»): когда пузырь примут, Экран напомнит убрать чат в архив`, `chat ${app} is recorded on bubble ${bid} (“${b.title}”): when the bubble is accepted, Ekran will remind you to archive the chat`));
      if (!self) console.log(Ts(`  тот чат ещё не отметился сам: первая строка его брифа — ${cmd} chat ${bid}, иначе он считается главным`, `  that chat has not checked in yet: the first line of its brief is ${cmd} chat ${bid}, otherwise it counts as the main chat`));
      return;
    }
    if (pos[0] === 'forget') {
      if (!pos[1]) fail('нужно: screen chat forget <номер чата в приложении>');
      const side = read(F.sidechats, []);
      const key = pos.slice(1).join(' ');
      write(F.sidechats, (Array.isArray(side) ? side : []).filter((c) => c.app !== key && c.title !== key));
      // чат, который записался сам (screen chat), — по номеру сессии
      write(F.chats, list.filter((c) => c.session !== key));
      return console.log(`чат ${pos[1]} больше не числится за пузырём`);
    }
    if (!sid) fail('не вижу номера чата (CLAUDE_CODE_SESSION_ID) — команду надо запускать из самого отдельного чата');
    if (pos[0] === 'main') {
      // обратный ход к ошибочному chat <пузырь> и chat off (chat-off-main): раньше вернуть сигналы главному чату было нечем
      const was = list.some((c) => c.session === sid) || retiredChat(sid);
      if (was) {
        write(F.chats, list.filter((c) => c.session !== sid));
        write(F.retired, [read(F.retired, [])].flat().filter((x) => x?.session && x.session !== sid));
      }
      return console.log(was ? Ts('этот чат снова главный: клики, слова с экрана и очередь будят его', 'this chat is the main one again: clicks, words from the screen and the queue wake it') : Ts('этот чат и так главный: сигналы к нему идут', 'this chat already is the main one: it gets the signals'));
    }
    if (pos[0] === 'off') {
      // Чат ничего не ведёт — отпускать нечего, а «off» молча лишил бы сигналов главный чат (chat-off-main, замечание из подключённого проекта)
      if (!list.some((c) => c.session === sid) && !opt.force) {
        if (retiredChat(sid)) return console.log(Ts('этот чат уже отключён от сигналов Экрана. Он главный — верни: screen chat main', 'this chat is already cut off from Ekran signals. If it is the main one, bring it back: screen chat main'));
        fail(Ts('этот чат не ведёт отдельной задачи — отпускать нечего, ничего не поменял. Похоже, это главный чат: после «chat off» клики, слова с экрана и очередь перестали бы его будить. Это правда отдельный чат, и задачу у него забрали, — screen chat off --force', 'this chat runs no separate task, so there is nothing to let go, and nothing was changed. It looks like the main chat: after “chat off” clicks, words from the screen and the queue would stop waking it. If it really is a side chat whose task was taken over — screen chat off --force'));
      }
      write(F.chats, list.filter((c) => c.session !== sid));
      write(F.retired, [...[read(F.retired, [])].flat().filter((x) => x?.session && x.session !== sid), { session: sid, at: now() }].slice(-200));
      return console.log(Ts('этот чат больше ничего не ведёт: главным он не станет — очередь и чужие пузыри его не будят. Это главный чат, и отключил по ошибке, — screen chat main', 'this chat runs nothing now: it will not become the main one, so the queue and other bubbles do not wake it. If it is the main chat and this was a mistake — screen chat main'));
    }
    const g = loadGraph();
    const b = g.bubbles.find((x) => x.id === pos[0]);
    if (!b) fail(`пузыря «${pos[0]}» нет`);
    const title = typeof opt.title === 'string' && opt.title.trim() ? opt.title.trim() : `отдельный чат: ${b.title}`;
    const { list: next, keep } = enrollChat(list, sid, b, title, g);
    write(F.chats, next);
    if (retiredChat(sid)) write(F.retired, [read(F.retired, [])].flat().filter((x) => x?.session !== sid));
    console.log(`этот чат ведёт «${b.title}»: на экране — значок и своя строка «что делается»`);
    if (keep.length) console.log(Ts(`  и по-прежнему ведёт: ${keep.join(', ')} — ответы в них будят этот чат. Отпустить все — screen chat off`, `  and still runs: ${keep.join(', ')} — answers there wake this chat. To let all go — screen chat off`));
    // отдельный чат начинает с chat, а не с begin: памятку (решение 330) он получает здесь
    commands.memo({ pos: [b.id], opt: { auto: true } });
  },

  /**
   * Сколько лимитов Claude берёт сам Экран (пузырь limits-meter). Считает по журналам разговоров Claude Code этого проекта
   * (~/.claude/projects/<папка>/*.jsonl, на этом компьютере): сегодня, за 7 дней и по дням. Методика — screen/tools/limits.mjs.
   * Итог помнится в attached.limits.json: чаще раза в 10 минут не пересчитывается. Его же показывают настройки экрана.
   *   limits [--fresh] [--json] [--quiet] [--project <папка>]
   */
  limits({ opt }) {
    const project = path.resolve(typeof opt.project === 'string' ? opt.project : (read(path.join(DATA, 'attached.json'), null)?.project ?? ROOT));
    let r = opt.fresh ? null : read(F.limits, null);
    if (!r || r.project !== project || !(Date.now() - Date.parse(r.at) < LIMITS_EVERY)) {
      r = computeLimits(project, { home: process.env.SCREEN_LIMITS_HOME || undefined, now: process.env.SCREEN_LIMITS_NOW || undefined });
      if (fs.existsSync(DATA)) write(F.limits, r);
    }
    if (opt.quiet) return;
    if (opt.json) return console.log(JSON.stringify(r, null, 2));
    console.log(limitsText(r));
    // мерка пользы рядом с ценой: сколько из написанного человек правда читает (main-repair-1)
    const w = reportWorth(7);
    if (w) console.log(worthLine(w));
  },

  /**
   * Точные цифры для окна «Мой Claude» (пузырь my-claude-one): проценты лимитов и состав окна разговора.
   * Экран сам их взять не может — их приносит Claude: в приложении Claude это ответ инструмента get_usage (только чтение).
   *   claude-usage -          ответ get_usage (JSON) из stdin → ~/.ekran/claude-usage.json
   *   claude-usage            что записано сейчас
   */
  'claude-usage'({ pos }) {
    if (pos[0] === '-') {
      let r;
      try {
        r = saveUsage(stdin(), { project: projectFolder() });
      } catch (e) {
        fail(Ts(`не разобрал: ${e.message}. Нужен ответ инструмента get_usage целиком (JSON).`, `could not read it: ${e.message}. Pass the whole get_usage answer (JSON).`));
      }
      if (!r.saved) return console.log(Ts(`нечего записать${r.got.planStatus ? `: лимиты сейчас «${r.got.planStatus}»` : ''}`, `nothing to save${r.got.planStatus ? `: limits are "${r.got.planStatus}"` : ''}`));
      const w = r.got.plan?.windows ?? [];
      return console.log(Ts(`записал: ${w.map((x) => `${x.label} ${x.pct}%`).join(', ') || 'лимитов нет'}${r.got.context ? ', состав окна разговора' : ''}`, `saved: ${w.map((x) => `${x.label} ${x.pct}%`).join(', ') || 'no limits'}${r.got.context ? ', the chat window parts' : ''}`));
    }
    const u = readUsage();
    if (!u?.plan) return console.log(Ts('точных цифр ещё нет', 'no exact figures yet'));
    console.log(`${u.planAt}  ${u.plan.windows.map((x) => `${x.label} ${x.pct}%`).join(', ')}`);
  },

  /**
   * Строка состояния Claude Code в терминале приносит точные проценты лимитов сама (rate_limits) — без затрат лимитов.
   * Меняет ~/.claude/settings.json (только поле statusLine); прежняя строка состояния сохраняется и продолжает показываться.
   * Приложение Claude строку состояния не запускает — там цифры приносит Claude (claude-usage -).
   *   statusline on | off | (без слова — включена ли)
   */
  statusline({ pos }) {
    const home = process.env.HOME || os.homedir();
    const file = path.join(home, '.claude', 'settings.json');
    const prevFile = path.join(home, '.ekran', 'statusline-prev.json');
    const ours = `node ${JSON.stringify(path.join(ROOT, 'screen', 'tools', 'statusline.mjs'))}`;
    const cfg = read(file, {});
    const isOurs = (c) => typeof c === 'string' && c.includes('statusline.mjs');
    if (!pos[0]) return console.log(isOurs(cfg.statusLine?.command) ? Ts('включена: проценты лимитов приходят из терминала', 'on: limit percentages come from the terminal') : Ts('выключена', 'off'));
    if (pos[0] !== 'on' && pos[0] !== 'off') fail('нужно: screen statusline on | off');
    fs.mkdirSync(path.join(home, '.ekran'), { recursive: true });
    if (fs.existsSync(file)) fs.copyFileSync(file, path.join(home, '.ekran', 'claude-settings.before-statusline.json'));
    if (pos[0] === 'on') {
      if (isOurs(cfg.statusLine?.command)) return console.log(Ts('уже включена', 'already on'));
      if (cfg.statusLine?.command) fs.writeFileSync(prevFile, JSON.stringify(cfg.statusLine, null, 2));
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify({ ...cfg, statusLine: { ...(cfg.statusLine ?? {}), type: 'command', command: ours } }, null, 2) + '\n');
      return console.log(Ts('включил: в терминале Claude Code сам передаёт Экрану проценты лимитов', 'on: in the terminal Claude Code passes limit percentages to Ekran'));
    }
    if (!isOurs(cfg.statusLine?.command)) return console.log(Ts('и так выключена', 'already off'));
    const prev = read(prevFile, null);
    const next = { ...cfg };
    if (prev?.command) next.statusLine = prev;
    else delete next.statusLine;
    fs.writeFileSync(file, JSON.stringify(next, null, 2) + '\n');
    fs.rmSync(prevFile, { force: true });
    return console.log(Ts(prev?.command ? 'выключил: вернул твою прежнюю строку состояния' : 'выключил', prev?.command ? 'off: your previous status line is back' : 'off'));
  },

  /**
   * Как пользовались экраном: сводка журнала действий (usage.jsonl). В журнале нет текста — только что открыто и когда.
   *   usage [--days 7]    сводка за последние дни
   *   usage clear         стереть журнал
   */
  usage({ pos, opt }) {
    const files = [path.join(DATA, 'usage.1.jsonl'), path.join(DATA, 'usage.jsonl')];
    if (pos[0] === 'clear') {
      for (const f of files) fs.rmSync(f, { force: true });
      return console.log('журнал действий стёрт');
    }
    const days = Math.max(1, Number(opt.days) || 7);
    const from = Date.now() - days * 24 * 60 * 60 * 1000;
    const rows = [];
    for (const f of files) {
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
          if (r && typeof r.e === 'string' && +new Date(r.at) >= from) rows.push(r);
        } catch {
          /* оборванная строка — пропускаем */
        }
      }
    }
    if (!rows.length) return console.log(`журнал действий пуст за ${days} дн. Он пишется, пока открыт экран (не в режиме снимка).`);
    const n = (e, x) => rows.filter((r) => r.e === e && (x === undefined || r.x === x)).length;
    const closes = rows.filter((r) => r.e === 'close' && Number.isFinite(r.s));
    const byBubble = new Map();
    for (const r of closes) byBubble.set(r.b, (byBubble.get(r.b) ?? 0) + r.s);
    const sorted = closes.map((r) => r.s).sort((a, b) => a - b);
    const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
    const g = loadGraph();
    const title = (id) => g.bubbles.find((b) => b.id === id)?.title ?? id;
    const top = [...byBubble.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
    const opened = new Set(rows.filter((r) => r.e === 'open').map((r) => r.b));
    const quick = closes.filter((r) => r.s < 5).length;
    // журнал разработчику: сколько записей каждого вида за эти дни (только числа, без текста)
    const jr = journalRecent(DATA, from).filter((e) => kindOf(e) !== 'wish');
    const journal = helpDevOn()
      ? `журнал разработчику: ${['question', 'error', 'tune'].map((k) => `${JOURNAL[k].many} ${jr.filter((e) => kindOf(e) === k).length}`).join(', ')}`
      : 'помогать разработчику: выключено';
    console.log(
      [
        `ЖУРНАЛ ДЕЙСТВИЙ за ${days} дн., записей ${rows.length}, с ${new Date(rows[0].at).toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}`,
        `заходов на экран: ${n('visit')}`,
        `открыто отчётов: ${n('open')} (разных пузырей ${opened.size}); обычно смотрит ${median} с; закрыто быстрее 5 с: ${quick}`,
        worthLine(reportWorth(days)),
        `раскрыто свёрнутых частей: ${n('fold')}`,
        `ответов на вопросы: кнопкой ${n('answer', 'button')}, своим текстом ${n('answer', 'text')}; комментариев: ${n('comment')}`,
        `принято: ${n('accept')}; статус менял сам: ${n('status')}${n('wish') ? `; пожеланий разработчику кнопкой: ${n('wish')}` : ''}; ${journal}`,
        `вкладки: список ${n('view', 'list')}, идеи ${n('view', 'ideas')}, Входящие ${n('view', 'inbox')}; Изнанка ${n('side', 'back')}; лента времени ${n('time')}; фильтры ${n('filters')}; поиск ${n('search')}; настройки ${n('settings')}`,
        top.length ? `дольше всего смотрел:\n${top.map(([id, s]) => `  ${Math.round(s / 6) / 10} мин  ${title(id)}`).join('\n')}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
    );
  },
};
