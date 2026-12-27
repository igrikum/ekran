/**
 * Команды Экрана: reached, slip, rule, skills, obey, feedback.
 * Часть screen.mjs (разрезан 20.12.2026, шаг 6 главного ремонта): точка входа — screen/tools/screen.mjs.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import { SKILL_MIN, SKILL_PREFIX, describeSkill, draftMistakes, draftSteps, timesRu, memberKey, mineSkills, mySkills, readyText, searchReady, skillArt, skillWords, skillsUsed, tasksByKeys, tasksLike, webWords } from '../skills.mjs';
import { acquire } from '../safety.mjs';
import { DATA, F, FEEDBACK, RULES, SELF, URL_BASE } from './paths.mjs';
import { fail, need, now, read, T, textArg, Ts, uid, warnShell, when, write } from './core.mjs';
import { allBubbles, loadGraph } from './graph.mjs';
import { pinOf } from './release.mjs';
import { hideSecrets } from './hooks.mjs';
import { IRON_WHERE, ironRe, loadRules, syncRulesBubble } from './rules.mjs';
import { DEV_HOME, helpDevOn, inboxNote, journalCount, journalMeta, journalText, kindOf, knownSkill, loadSlips, OBEY_DAYS, OBEY_FILE, OBEY_NOTES, obeyScan, obeySigns, packWishes, projectPin, reachHeld, reachLeft, reachProject, releaseAfter, safeJson, saveSlips, SCORE_GOAL, scoreAlarms, scoreBoard, scoreNum, scoreParts, scorePublish, scoreRow, skillLine, skillPlaces, SKILLS_DIR, SKILLS_FILE, SKILLS_USED, skillsAutoText, skillSlug, skillState, slipBubbleId, slipData, slipFixedText, slipKey, slipKinds, slipTimes, slipOffer, slipProject, slipStems, takeWishes, takeWishesCount, upsetWords, wishPlaces } from './obey.mjs';

export const obeyCommands = {

  /**
   * «Дошло до тебя» (пузырь honest-done, 19.12.2026): жалоба пришла из проекта — «готово» здесь значит «починено здесь».
   * Отметить, что починка у человека, можно только после выпуска с ней, когда проект стоит на этой версии, и только
   * словами о том, что видно там: reached <id> --in "<проект>" "что увидел в проекте".
   */
  reached({ pos, opt }) {
    const id = need(pos[0], Ts('id пузыря', 'bubble id'));
    const what = pos.slice(1).join(' ').replace(/\s+/g, ' ').trim();
    const g = loadGraph();
    const b = allBubbles(g).find((x) => x.id === id) ?? fail(Ts(`пузыря «${id}» нет`, `there is no bubble "${id}"`));
    if (!b.reach) fail(Ts(`${id}: жалоба не из проекта — «дошло» ставить не нужно: «готово» здесь и есть у тебя`, `${id}: not a complaint from a project — no "reached" needed: "done" here is already yours`));
    const name = typeof opt.in === 'string' ? opt.in : b.reach.projects.length === 1 ? b.reach.projects[0] : fail(Ts(`укажи проект: --in "${b.reach.projects.join('" | "')}"`, `name the project: --in "${b.reach.projects.join('" | "')}"`));
    const proj = b.reach.projects.find((p) => p.toLowerCase() === String(name).trim().toLowerCase()) ?? fail(Ts(`жалоба пришла из: ${b.reach.projects.join(', ')} — не из «${name}»`, `the complaint came from: ${b.reach.projects.join(', ')} — not from "${name}"`));
    if (what.length < 12) fail(Ts('напиши, что увидел в проекте: какое действие сделал и что получилось — «проверено» без этого не ставится', 'write what you saw in the project: what you did and what happened — no "checked" without it'));
    const rel = releaseAfter(b.reach.at) ?? fail(Ts(`починка ${String(b.reach.at).slice(0, 16).replace('T', ' ')} ещё не выпущена: у человека её нет. Сначала выпуск (по его слову), обновление проекта, проверка там`, `the fix of ${String(b.reach.at).slice(0, 16).replace('T', ' ')} is not released yet: the person does not have it. First a release (on their word), the project update, a check there`));
    const x = reachProject(proj);
    const pin = x ? projectPin(x) : null;
    if (x && (!pin || Number(String(pin).replace(/^v/, '')) < rel.n))
      fail(Ts(`«${proj}» стоит на ${pin ?? 'рабочей папке'}, а починка — с ${rel.version}. Сначала обнови проект (по его слову) и проверь там`, `"${proj}" runs ${pin ?? 'the working folder'}, and the fix is in ${rel.version}. Update the project first (on their word) and check there`));
    const at = now();
    b.reach.seen = [...(b.reach.seen ?? []).filter((s) => s.project !== proj), { project: proj, version: pin ?? rel.version, what: what.slice(0, 300), at }];
    if (!reachLeft(b).length) b.reach.state = 'yours';
    b.history.push({ at, type: 'note', by: 'claude', note: Ts(`дошло до тебя в «${proj}» (${pin ?? rel.version}): ${what.slice(0, 160)}`, `reached you in "${proj}" (${pin ?? rel.version}): ${what.slice(0, 160)}`) });
    b.updatedAt = g.updatedAt = at;
    write(F.graph, g);
    console.log(b.reach.state === 'yours' ? Ts(`${id}: дошло до тебя — проверено во всех проектах жалобы`, `${id}: reached you — checked in every project of the complaint`) : Ts(`${id}: в «${proj}» проверено; ещё не проверено: ${reachLeft(b).join(', ')}`, `${id}: checked in "${proj}"; not yet: ${reachLeft(b).join(', ')}`));
  },

  /**
   * Журнал ошибок (пузырь anger-watch, решение 355): на что пользователь ругался.
   *   slip "<вид ошибки>" --msg m-xxx --bubble <id> [--note "…"] [--new]   записать (тот же вид — тем же названием)
   *   slip none --msg m-xxx | --bubble <id> --why "…"                       это не жалоба
   *   slip fixed "<вид>" --rule <№> | --code "что проверяет" | --skip "почему"   ошибка стала проверкой (или не станет)
   *   slip [list] [--json]                                                   виды ошибок с числом раз
   */
  slip({ pos, opt }) {
    const sub = pos[0];
    const j = loadSlips();
    if (!sub || sub === 'list') {
      const k = slipKinds(j);
      if (opt.json) return console.log(JSON.stringify(k, null, 2));
      if (!k.length) return console.log(Ts('журнал ошибок пуст', 'the mistake log is empty'));
      return console.log(k.map((x) => `×${x.n}  ${x.kind}  (${when(x.last)}; ${x.projects.join(', ')})${x.fixed ? `  — ${slipFixedText(x.fixed)}` : ''}`).join('\n'));
    }
    const at = now();
    const why = typeof opt.why === 'string' ? opt.why.trim().replace(/\s+/g, ' ') : '';
    if (sub === 'none') {
      if (!why) fail(Ts('почему это не жалоба: --why "…"', 'why this is not a complaint: --why "…"'));
      if (typeof opt.msg === 'string') {
        const file = path.join(F.messages, `${opt.msg}.json`);
        const m = read(file, null) ?? fail(Ts(`сообщения «${opt.msg}» нет`, `there is no message "${opt.msg}"`));
        m.slip = { none: why, at };
        write(file, m);
      } else if (typeof opt.bubble === 'string') {
        if (!allBubbles(loadGraph()).some((b) => b.id === opt.bubble)) fail(Ts(`пузыря «${opt.bubble}» нет`, `there is no bubble "${opt.bubble}"`));
        j.slips.push({ id: uid('s'), at, none: why, bubble: opt.bubble, data: slipData(), project: slipProject() });
        saveSlips(j);
      } else fail(Ts('что снять: --msg m-xxx или --bubble <id>', 'what to clear: --msg m-xxx or --bubble <id>'));
      return console.log(Ts(`не жалоба — ${why}`, `not a complaint — ${why}`));
    }
    if (sub === 'fixed') {
      const key = slipKey(pos.slice(1).join(' '));
      const x = slipKinds(j).find((y) => y.key === key) ?? fail(Ts(`такого вида в журнале нет. Есть: ${slipKinds(j).map((y) => `«${y.kind}»`).join(', ') || '—'}`, `no such kind in the log. There are: ${slipKinds(j).map((y) => `"${y.kind}"`).join(', ') || '—'}`));
      const rule = opt.rule != null && opt.rule !== true ? Number(opt.rule) : null;
      if (rule != null && !(rule >= 1 && rule <= loadRules().length)) fail(Ts(`правила №${opt.rule} нет (всего ${loadRules().length})`, `there is no rule #${opt.rule} (${loadRules().length} in all)`));
      const code = typeof opt.code === 'string' ? opt.code.trim() : '';
      const skip = typeof opt.skip === 'string' ? opt.skip.trim() : '';
      if ([rule != null, !!code, !!skip].filter(Boolean).length !== 1) fail(Ts('чем стала ошибка — одно из: --rule <№> (железное правило), --code "что проверяет", --skip "почему проверкой не станет"', 'what the mistake became — one of: --rule <#> (iron rule), --code "what it checks", --skip "why it will not be a check"'));
      if (rule != null && !loadRules()[rule - 1]?.iron) console.error(Ts(`⚠ правило ${rule} не железное: сделай его железным — screen rule iron ${rule} --pattern "…"`, `⚠ rule ${rule} is not iron: make it iron — screen rule iron ${rule} --pattern "…"`));
      j.kinds[key] = { ...(j.kinds[key] ?? {}), fixed: { at, ...(rule != null ? { rule } : code ? { code } : { skip }) } };
      saveSlips(j);
      return console.log(Ts(`«${x.kind}»: ${slipFixedText(j.kinds[key].fixed)}. Ответ в пузыре ${slipBubbleId(key)} — закончи его (finish).`, `"${x.kind}": ${slipFixedText(j.kinds[key].fixed)}. The answer is in bubble ${slipBubbleId(key)} — finish it.`));
    }
    let kind = pos.join(' ').trim().replace(/\s+/g, ' ');
    if (kind.length < 3 || kind.length > 60) fail(Ts('вид ошибки — от 3 до 60 знаков, 2–5 слов: что именно сломано («окошко Экрана в отчёте»)', 'the kind of mistake — 3 to 60 characters, 2–5 words: what exactly is broken ("an Ekran window in the report")'));
    if (typeof opt.msg !== 'string' && typeof opt.bubble !== 'string') fail(Ts('к чему ошибка: --msg m-xxx (его сообщение) и/или --bubble <пузырь>', 'what the mistake is about: --msg m-xxx (the user\'s message) and/or --bubble <bubble>'));
    let m = null;
    if (typeof opt.msg === 'string') m = read(path.join(F.messages, `${opt.msg}.json`), null) ?? fail(Ts(`сообщения «${opt.msg}» нет`, `there is no message "${opt.msg}"`));
    if (typeof opt.bubble === 'string' && !allBubbles(loadGraph()).some((b) => b.id === opt.bubble)) fail(Ts(`пузыря «${opt.bubble}» нет`, `there is no bubble "${opt.bubble}"`));
    const kinds = slipKinds(j);
    const same = kinds.find((x) => x.key === slipKey(kind));
    if (same) kind = same.kind;
    else if (!opt.new) {
      // одна ошибка под разными названиями не даст повтора: похожее название — спросить, не она ли
      const mine = slipStems(kind);
      const like = kinds.find((x) => {
        const theirs = slipStems(x.kind);
        const common = [...mine].filter((w) => theirs.has(w)).length;
        return common > 0 && common >= Math.min(2, mine.size, theirs.size);
      });
      if (like) fail(Ts(`похоже на «${like.kind}» (×${like.n}). Это она — пиши тем же названием: screen slip "${like.kind}" …; другая ошибка — добавь --new`, `looks like "${like.kind}" (×${like.n}). If it is the same — use the same name: screen slip "${like.kind}" …; a different one — add --new`));
    }
    const quote = m ? hideSecrets(String(m.text ?? '').replace(/\s+/g, ' ').trim()).slice(0, 120) : '';
    const e = { id: uid('s'), at, kind, project: slipProject(), data: slipData(), ...(m ? { msg: m.id, quote, words: m.upset?.words ?? upsetWords(m.text) } : {}), ...(typeof opt.bubble === 'string' ? { bubble: opt.bubble } : {}), ...(typeof opt.note === 'string' && opt.note.trim() ? { note: opt.note.trim().slice(0, 200) } : {}) };
    const twice = !!m && j.slips.some((s) => s.kind && s.msg === m.id && s.data === e.data && slipKey(s.kind) === slipKey(kind));
    j.slips.push(e);
    saveSlips(j);
    if (m) {
      m.slip = { kind, at };
      write(path.join(F.messages, `${m.id}.json`), m);
    }
    const key = slipKey(kind);
    const list = slipTimes(j.slips).filter((s) => s.kind && slipKey(s.kind) === key);
    // то же сообщение второй раз — не повтор: ни пузыря, ни вести разработчику
    if (twice) return console.log(Ts(`${m.id} уже записано как «${kind}» — второй раз не считаю, всего ${list.length}.`, `${m.id} is already logged as "${kind}" — not counted twice, ${list.length} in all.`));
    const fixed = j.kinds[key]?.fixed;
    console.log(Ts(`записал: «${kind}» — ${list.length}-й раз.`, `logged: "${kind}" — time ${list.length}.`));
    if (fixed?.skip) return;
    if (fixed) {
      // проверка уже есть, а ошибка прошла — проверка дырявая
      const how = slipFixedText(fixed);
      console.log(Ts(`У этой ошибки уже есть проверка (${how}${fixed.code ? `: ${fixed.code}` : ''}), а она прошла. Найди, почему проверка её пропустила, и почини${fs.existsSync(path.join(DATA, 'attached.json')) ? ' — в проекте запиши: screen feedback "…" --kind error' : ''}.`, `This mistake already has a check (${how}${fixed.code ? `: ${fixed.code}` : ''}), yet it got through. Find why the check missed it and fix it${fs.existsSync(path.join(DATA, 'attached.json')) ? ' — in a project, write: screen feedback "…" --kind error' : ''}.`));
      return;
    }
    if (list.length < 2) return;
    const id = slipOffer(kind, key, list);
    if (id) console.log(Ts(`Повтор. Экран завёл пузырь ${id} с вопросом «Сделать проверкой?» — ${URL_BASE}/#/b/${id}. Скажи пользователю одной строкой; ответит — сделай, что выбрал, и screen slip fixed "${kind}" …`, `A repeat. Ekran created bubble ${id} with the question "Make it a check?" — ${URL_BASE}/#/b/${id}. Tell the user in one line; when the user answers, do what was chosen and screen slip fixed "${kind}" …`));
    // из проекта — весть туда, где делают программу: там чинится то, что проект пропустил
    if (id && fs.existsSync(path.join(DATA, 'attached.json')) && helpDevOn()) {
      try {
        const f = { id: uid('f'), at, from: String(loadGraph().project?.name ?? slipProject()), text: Ts(`Повтор ошибки «${kind}» (${list.length} раза, журнал ошибок): пользователь ругался на неё в проектах ${[...new Set(list.map((s) => s.project))].join(', ')}. Если её видно по файлам, сделай проверку в программе (screen slip fixed "${kind}" --code "…").`, `A repeated mistake "${kind}" (${list.length} times, the mistake log): the user complained about it in projects ${[...new Set(list.map((s) => s.project))].join(', ')}. If it is visible in files, make a check in the program (screen slip fixed "${kind}" --code "…").`), bubble: id, version: pinOf()?.version ?? 'рабочая папка' };
        fs.mkdirSync(path.dirname(FEEDBACK), { recursive: true });
        fs.appendFileSync(FEEDBACK, JSON.stringify(f) + '\n');
      } catch {
        /* весть не записалась — пузырь в проекте всё равно есть */
      }
    }
  },

  /**
   * Правила пользователя: его замечания, ставшие правилами. Список общий для всех проектов (лежит в домашней папке),
   * на экране виден в настройках. rule add "…" [--quote "его слова"] · rule drop <номер> · rule set <номер> "…" · rule iron <номер> --pattern "…" (железное) · rule (показать).
   */
  rule({ pos, opt }) {
    const [act, ...rest] = pos;
    // Список общий для всех проектов, а замок данных у каждого проекта свой: два проекта разом теряли записи друг друга
    // (из 16 правил уцелело 13–15, обзор 30.11). Поэтому у списка свой замок; правила читаются уже под ним.
    const changes = ['add', 'drop', 'set', 'iron'].includes(act);
    let freeRules = () => {};
    if (changes) {
      fs.mkdirSync(path.dirname(RULES), { recursive: true });
      try {
        freeRules = acquire(RULES, 'список правил', 4000);
      } catch (e) {
        fail(e.message);
      }
      process.on('exit', () => freeRules());
    }
    const rules = loadRules();
    const save = () => {
      fs.mkdirSync(path.dirname(RULES), { recursive: true });
      // прежний список не затирается: кладётся в «историю правил» (хранятся двадцать последних) — вернуть можно руками
      try {
        if (fs.existsSync(RULES)) {
          const hist = path.join(path.dirname(RULES), 'rules-history');
          fs.mkdirSync(hist, { recursive: true });
          fs.copyFileSync(RULES, path.join(hist, `rules-${new Date().toISOString().replace(/[:.]/g, '-')}.json`));
          const old = fs.readdirSync(hist).filter((f) => /^rules-.*\.json$/.test(f)).sort();
          for (const f of old.slice(0, Math.max(0, old.length - 20))) fs.rmSync(path.join(hist, f), { force: true });
        }
      } catch {
        /* история не записалась — сам список всё равно пишем */
      }
      // запись через временный файл: оборвись она посередине, прежний список останется целым
      const tmp = `${RULES}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(rules, null, 2));
      fs.renameSync(tmp, RULES);
      freeRules();
      syncRulesBubble();
    };
    const at = (n) => rules[Number(n) - 1] ?? fail(`правила №${n} нет (всего ${rules.length})`);
    if (act === 'add') {
      const text = need(rest.join(' ').trim() || undefined, 'текст правила');
      // 111 вместо 110 — не повод для отказа и лишнего шага (пузырь patch-hunt): отказ — только когда это уже не одна мысль
      if (text.length > 150) fail(`правило длинное: ${text.length} знаков, можно до 110 (с запасом до 150). Одна мысль, обычные слова`);
      if (text.length > 110) console.log(`⚠ правило ${text.length} знаков — длиннее обычных 110; записал, сократить можно потом: screen rule set <№> "…"`);
      if (rules.some((r) => r.text === text)) fail('такое правило уже есть');
      // в подключённом проекте правило только предлагается: общим для всех проектов оно станет после «да» владельца на экране
      const proposed = fs.existsSync(path.join(DATA, 'attached.json'));
      rules.push({ text, ...(typeof opt.quote === 'string' ? { quote: opt.quote.slice(0, 200) } : {}), at: now(), from: read(F.graph, null)?.project?.name ?? '', ...(proposed ? { pending: true } : {}) });
      save();
      const n = rules.length;
      // второй вопрос (решение 304): правило, которое видно по тексту, можно сделать железным — его будет соблюдать сам Экран
      const ironAsk = Ts(
        `\nВидно ли это правило по тексту или файлу (знак, слово, формат)? Тогда в том же пузыре спроси вторым вопросом: «Сделать железным? Экран сам не пропустит нарушение — в отчётах и в коде интерфейса» (варианты «Сделать железным» / «Оставить обычным»). Да → screen rule iron ${n} --pattern "<регулярное выражение>" --say "что сделать вместо". Правило про смысл и вкус («писать просто») железным не делается — не спрашивай.`,
        `\nCan this rule be seen in a text or a file (a sign, a word, a format)? Then ask a second question in the same bubble: "Make it iron? Ekran itself will not let a violation through — in reports and in interface code" (options "Make it iron" / "Keep it ordinary"). Yes → screen rule iron ${n} --pattern "<regular expression>" --say "what to do instead". A rule about meaning or taste ("write simply") cannot be iron — do not ask.`,
      );
      return console.log((proposed ? `правило №${n} предложено. Оно общее для всех проектов, поэтому вступит в силу, когда пользователь подтвердит его на экране: Настройки → Мои правила. Скажи ему об этом одной строкой` : `правило №${n} записано. Пользователь видит список в настройках экрана`) + ironAsk);
    }
    if (act === 'iron') {
      // железное правило: Экран сам проверяет текст отчётов и правки интерфейса (решение 304). --off — снова обычное.
      const r = at(rest[0]);
      if (opt.off) {
        delete r.iron;
        save();
        return console.log(`правило №${rest[0]} снова обычное: его соблюдает Claude, Экран не проверяет`);
      }
      const pattern = need(typeof opt.pattern === 'string' ? opt.pattern : undefined, '--pattern "<регулярное выражение>" — по нему Экран узнаёт нарушение');
      const re = ironRe(pattern) ?? fail(`--pattern не читается как регулярное выражение: ${pattern}`);
      if (re.test('')) fail('--pattern совпадает с пустой строкой — тогда Экран не пропустит ничего. Нужно выражение, которое находит само нарушение');
      const where = typeof opt.where === 'string' ? opt.where.split(',').map((x) => x.trim()).filter(Boolean) : IRON_WHERE;
      const odd = where.filter((x) => !IRON_WHERE.includes(x));
      if (odd.length || !where.length) fail(`--where: ${IRON_WHERE.join(', ')} (через запятую)`);
      const say = typeof opt.say === 'string' ? opt.say.trim().slice(0, 120) : '';
      r.iron = { pattern, where, ...(say ? { say } : {}), at: now() };
      save();
      return console.log(`правило №${rest[0]} железное: Экран не пропустит ${where.map((w) => ({ report: 'отчёт, название и комментарий', code: 'правку файла интерфейса' })[w]).join(' и ')} с нарушением. В настройках у правила замок`);
    }
    if (act === 'drop') {
      const r = at(rest[0]);
      rules.splice(rules.indexOf(r), 1);
      save();
      return console.log(`правило убрано: «${r.text}»`);
    }
    if (act === 'set') {
      const r = at(rest[0]);
      const text = need(rest.slice(1).join(' ').trim() || undefined, 'новый текст правила');
      if (text.length > 150) fail(`правило длинное: ${text.length} знаков, можно до 110 (с запасом до 150)`);
      r.text = text;
      save();
      return console.log(`правило №${rest[0]} изменено`);
    }
    if (act === 'sync') return syncRulesBubble(), console.log('экран перечитает правила');
    console.log(rules.length ? rules.map((r, i) => `${i + 1}. ${r.text}${r.pending ? `  [ждёт «да» пользователя${r.from ? `, предложено в «${r.from}»` : ''}: пока не действует]` : ''}${r.iron ? `  [железное: ${r.iron.pattern}]` : ''}${r.quote ? `\n     «${r.quote}»` : ''}`).join('\n') : 'правил пока нет: screen rule add "…" --quote "слова пользователя"');
  },

  /** Замечание о самой программе. Пишется в общий ящик и появляется во «Входящих» там, где программу делают. */
  /** Обход: слушаются ли проекты правил пользователя. Замечания — в Экран проекта, новые нарушения — во «Входящие» здесь. */
  /**
   * Кандидаты в скиллы (пузырь skill-mining): дела, которые повторились три раза и больше в этом экране и подключённых проектах.
   *   skills [--all] [--min N] [--json]         список кандидатов: сколько раз, где, где Claude ошибался
   *   skills add <№|ключ…> [--like "слова"] [--ids место/id,…] [--drop место/id,…] [--label …] [--title …] [--draft SKILL.md] [--topic …] [--from …]
   *                                             пузырь «Кандидат в скилл»: рисунок, с черновиком — вопрос «Берём / В идеи / Убрать»
   *   skills draft <пузырь> <SKILL.md>          дописать черновик в пузырь кандидата и задать вопрос
   *   skills skip <№|ключ> --why "…"            это не одно дело: больше не предлагать
   *   skills used                               свои скиллы: когда ими пользовались (хук now --hook видит инструмент Skill)
   *   skills auto                               то, что update --all кладёт во «Входящие»: новые кандидаты и скиллы без дела месяц
   * Проекты только читаются.
   */
  skills({ pos, opt }) {
    const sub = pos[0];
    const self = (args) => {
      try {
        return execFileSync(process.execPath, [SELF, ...args], { env: process.env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
      } catch (e) {
        fail(String(e.stderr || e.stdout || e.message).trim().replace(/^screen: /, ''));
      }
    };
    const min = Math.max(2, Number(opt.min) || SKILL_MIN);
    const places = skillPlaces();
    const st = skillState();
    const saveRec = (rec) => write(SKILLS_FILE(), { ...st, cands: [...st.cands.filter((r) => r !== rec.was && !(rec.bubble && r.bubble === rec.bubble)), (({ was: _w, ...x }) => x)(rec)] });
    const pick = (list, ref) => {
      const n = /^#?(\d+)$/.exec(String(ref ?? ''));
      const c = n ? list[Number(n[1]) - 1] : list.find((x) => x.keys.includes(ref));
      return c ?? fail(Ts(`кандидата «${ref}» нет. Список: screen skills`, `there is no candidate "${ref}". The list: screen skills`));
    };
    if (sub === 'used') {
      const used = skillsUsed(SKILLS_USED());
      const mine = mySkills(SKILLS_DIR(), used);
      console.log(Ts(`учёт с ${when(used.since)}; свои скиллы (${SKILLS_DIR()}):`, `tracked since ${when(used.since)}; own skills (${SKILLS_DIR()}):`));
      for (const x of mine) console.log(`  ${x.name}  ${x.last ? Ts(`последний раз ${when(x.last)}, раз: ${x.n}`, `last used ${when(x.last)}, times: ${x.n}`) : Ts('ни разу с начала учёта', 'never since tracking began')}${x.idle ? Ts('  ← месяц без дела', '  ← idle for a month') : ''}`);
      if (!mine.length) console.log(Ts('  своих скиллов нет', '  no own skills'));
      const other = Object.entries(used.skills ?? {}).filter(([k]) => !mine.some((m) => m.name === k || k.split(':').at(-1) === m.name));
      if (other.length) console.log(Ts(`другие скиллы (плагинов, встроенные): ${other.map(([k, v]) => `${k} ${v.n}`).join(', ')}`, `other skills (plugins, built-in): ${other.map(([k, v]) => `${k} ${v.n}`).join(', ')}`));
      return;
    }
    if (sub === 'auto') return console.log(skillsAutoText() ?? T('новых кандидатов в скиллы нет, скиллов без дела нет', 'no new skill candidates, no idle skills'));
    if (sub === 'skip') {
      const c = pick(mineSkills(places, { min }), pos[1]);
      const why = typeof opt.why === 'string' && opt.why.trim() ? opt.why.trim() : fail(Ts('--why "почему это не одно дело"', '--why "why this is not one job"'));
      const was = knownSkill(st, c);
      if (was?.bubble) fail(Ts(`у кандидата уже есть пузырь ${was.bubble}: убери его сам (screen archive ${was.bubble} --reason "…")`, `the candidate already has bubble ${was.bubble}: archive it (screen archive ${was.bubble} --reason "…")`));
      saveRec({ was, key: c.key, label: c.label, members: c.members.map(memberKey), at: now(), state: 'skip', why });
      return console.log(Ts(`«${c.label}» больше не предлагается: ${why}`, `"${c.label}" will not be offered again: ${why}`));
    }
    const draftOf = (file) => {
      if (typeof file !== 'string') return null;
      if (!fs.existsSync(file)) fail(Ts(`нет файла черновика: ${file}`, `no draft file: ${file}`));
      const md = fs.readFileSync(file, 'utf8').trim();
      const steps = draftSteps(md);
      if (!steps.length) fail(Ts('в черновике нет шагов: нужен нумерованный список (1. … 2. …) — он ляжет в рисунок', 'the draft has no steps: a numbered list (1. … 2. …) is needed — it goes into the picture'));
      return { md, steps, mistakes: draftMistakes(md), name: /^name:\s*(.+)$/m.exec(md)?.[1]?.trim() ?? null };
    };
    const ask = (name) => ({
      type: 'needs',
      items: [{ id: 'q-skill', question: T(`Делаем скилл${name ? ` «${name}»` : ''}?`, `Make the skill${name ? ` "${name}"` : ''}?`), hint: T('Берём — напишу скилл в ~/.claude/skills и проверю на двух-трёх старых задачах из списка. В идеи — отложу. Убрать — это не скилл, больше не предложу', 'Take it — I write the skill into ~/.claude/skills and test it on two or three old tasks from the list. To ideas — I set it aside. Drop — not a skill, I will not offer it again'), options: T('Берём|В идеи|Убрать', 'Take it|To ideas|Drop').split('|') }],
    });
    // готовое лучше своего — вопрос другой (пузырь skill-web-first)
    const askReady = (x) => ({
      type: 'needs',
      items: [{ id: 'q-ready', question: T(`Ставим готовое — ${x.name.split('/').at(-1)}?`, `Install the ready one — ${x.name.split('/').at(-1)}?`), hint: T('Ставим готовое — поставлю его только по твоему слову и добавлю сверху наши правила. Делаем своё — напишу свой скилл. В идеи — отложу', 'Install it — I install it only on your word and add our rules on top. Make our own — I write our skill. To ideas — I set it aside'), options: T('Ставим готовое|Делаем своё|В идеи', 'Install the ready one|Make our own|To ideas').split('|') }],
    });
    const READY_TITLE = T('Готовое в сети', 'Ready-made online');
    const webOf = (text) => (opt['no-web'] ? null : searchReady(webWords(typeof opt.web === 'string' ? opt.web : text)));
    const readyTldr = (n, x) => T(`повторилось ${timesRu(n)}; в сети есть готовое — ${x.name.split('/').at(-1)}${x.stars != null ? `, ★ ${x.stars}` : ''}: решай кнопкой.`, `repeated ${n} times; a ready one exists online — ${x.name.split('/').at(-1)}${x.stars != null ? `, ★ ${x.stars}` : ''}: decide with a button.`);
    const FENCE = '`'.repeat(3);
    const fence = (md) => `${FENCE}markdown\n${md.split(FENCE).join("'''")}\n${FENCE}`;
    const tmpReport = (r) => {
      const f = path.join(os.tmpdir(), `ekran-skill-${process.pid}-${Date.now().toString(36)}.json`);
      fs.writeFileSync(f, JSON.stringify(r));
      return f;
    };
    if (sub === 'web') {
      const id = need(pos[1], Ts('пузырь кандидата', 'the candidate bubble'));
      const rec = st.cands.find((r) => r.bubble === id) ?? fail(Ts(`«${id}» — не пузырь кандидата в скилл (их заводит screen skills add)`, `"${id}" is not a skill-candidate bubble (screen skills add creates them)`));
      const r = read(path.join(F.reports, `${id}.json`), null) ?? fail(Ts(`у «${id}» нет отчёта`, `"${id}" has no report`));
      const web = searchReady(webWords(typeof opt.web === 'string' ? opt.web : rec.web ?? rec.label));
      const part = r.blocks.find((x) => x.type === 'text' && x.title === READY_TITLE);
      const art = r.blocks.find((x) => x.type === 'art');
      const asked = r.blocks.some((x) => x.type === 'needs');
      const f = tmpReport({ ...(web.best && !asked ? { tldr: readyTldr(rec.members.length, web.best) } : {}), edit: part ? [{ id: part.id, md: readyText(web, T) }] : [], add: [...(web.best && !asked ? [{ after: art?.id, ...askReady(web.best) }] : []), ...(part ? [] : [{ type: 'text', title: READY_TITLE, md: readyText(web, T) }])] });
      try {
        self(['report', id, f, '--what', T('поиск готового в сети', 'the search for a ready one'), ...(part ? ['--rewrite', T('новый поиск заменил старый', 'a new search replaced the old one')] : [])]);
      } finally {
        fs.rmSync(f, { force: true });
      }
      if (web.best && !asked) self(['status', id, 'waiting', '--needs', T('Ставим готовое?', 'Install the ready one?')]);
      saveRec({ ...rec, was: rec, web: web.words.join(' '), ready: web.best?.url ?? null, webOk: web.ok });
      return console.log(web.ok ? Ts(`найдено ${web.items.length}${web.best ? `, лучшее — ${web.best.name}` : ', лучше своего нет'}: ${URL_BASE}/#/b/${id}`, `found ${web.items.length}${web.best ? `, the best — ${web.best.name}` : ', nothing better than our own'}: ${URL_BASE}/#/b/${id}`) : Ts(`поиск не удался: ${web.error}`, `the search failed: ${web.error}`));
    }
    if (sub === 'draft') {
      const id = need(pos[1], Ts('пузырь кандидата', 'the candidate bubble'));
      const d = draftOf(need(pos[2], Ts('файл черновика SKILL.md', 'the SKILL.md draft file')));
      const rec = st.cands.find((r) => r.bubble === id) ?? fail(Ts(`«${id}» — не пузырь кандидата в скилл (их заводит screen skills add)`, `"${id}" is not a skill-candidate bubble (screen skills add creates them)`));
      const c = describeSkill(tasksByKeys(places, rec.members), [rec.key]);
      if (!c.members.length) fail(Ts('задачи кандидата больше не находятся', 'the candidate tasks are no longer found'));
      if (rec.label) c.label = rec.label;
      const r = read(path.join(F.reports, `${id}.json`), null) ?? fail(Ts(`у «${id}» нет отчёта`, `"${id}" has no report`));
      const art = r.blocks.find((x) => x.type === 'art') ?? fail(Ts('в отчёте нет рисунка кандидата', 'the report has no candidate picture'));
      const hasAsk = r.blocks.some((x) => x.type === 'needs' && x.items?.some((q) => q.id === 'q-skill'));
      // черновик уже был — заменяем его, а не кладём второй
      const whole = r.blocks.find((x) => x.type === 'text' && x.title === T('Черновик скилла целиком', 'The whole skill draft'));
      const f = tmpReport({ tldr: T(`повторилось ${timesRu(c.members.length)}; черновик скилла готов, решай кнопкой.`, `repeated ${c.members.length} times; the skill draft is ready, decide with a button.`), edit: [{ id: art.id, html: skillArt(c, d.steps, T, d.mistakes) }, ...(whole ? [{ id: whole.id, md: fence(d.md) }] : [])], add: [...(hasAsk ? [] : [{ after: art.id, ...ask(d.name) }]), ...(whole ? [] : [{ type: 'text', role: 'more', title: T('Черновик скилла целиком', 'The whole skill draft'), md: fence(d.md) }])] });
      try {
        self(['report', id, f, '--what', T('черновик скилла и вопрос', 'the skill draft and the question'), '--rewrite', T('в рисунке вместо «черновик пишется» — шаги черновика', 'the picture now shows the draft steps instead of "being written"')]);
      } finally {
        fs.rmSync(f, { force: true });
      }
      self(['status', id, 'waiting', '--needs', T('Делаем скилл?', 'Make the skill?')]);
      saveRec({ ...rec, was: rec, draft: true });
      return console.log(Ts(`черновик в пузыре ${id}, ждёт ответа: ${URL_BASE}/#/b/${id}`, `the draft is in bubble ${id}, waiting for an answer: ${URL_BASE}/#/b/${id}`));
    }
    if (sub === 'add') {
      const all = mineSkills(places, { min: 2 });
      const picked = pos.slice(1).map((ref) => pick(all, ref));
      let members = picked.flatMap((c) => c.members);
      if (typeof opt.like === 'string') members.push(...tasksLike(places, opt.like, Number(opt.need) || skillWords(opt.like).length));
      if (typeof opt.ids === 'string') members.push(...tasksByKeys(places, opt.ids.split(',').map((x) => (x.includes('/') ? x.trim() : `here/${x.trim()}`))));
      const drop = new Set(String(typeof opt.drop === 'string' ? opt.drop : '').split(',').map((x) => x.trim()).filter(Boolean));
      const seen = new Set();
      members = members.filter((x) => !drop.has(memberKey(x)) && !drop.has(x.id) && !seen.has(memberKey(x)) && seen.add(memberKey(x)));
      if (members.length < min) fail(Ts(`задач ${members.length}, а кандидат — от ${min}: назови ключ из списка (screen skills) или слова --like "…"`, `${members.length} tasks, a candidate needs ${min}: name a key from the list (screen skills) or words --like "…"`));
      const c = describeSkill(members, picked.flatMap((x) => x.keys));
      if (!c.key) c.key = typeof opt.like === 'string' ? `like:${opt.like}` : `ids:${c.members.length}`;
      if (typeof opt.label === 'string' && opt.label.trim()) c.label = opt.label.trim();
      const d = draftOf(opt.draft);
      // до своего скилла — поиск готового: программа ищет сама, Claude не тратит шагов (пузырь skill-web-first)
      const web = webOf(d?.name ?? (typeof opt.name === 'string' ? opt.name : c.label));
      const best = web?.best ?? null;
      const g = loadGraph();
      const every = allBubbles(g);
      const head = T('Кандидат в скилл: ', 'Skill candidate: ');
      const title = typeof opt.title === 'string' ? opt.title : `${head}${c.label.length > 60 - head.length ? c.label.slice(0, 59 - head.length).trimEnd() + '…' : c.label}`;
      let id = `${SKILL_PREFIX}${skillSlug(typeof opt.name === 'string' ? opt.name : d?.name ?? c.label)}`;
      for (let i = 2; every.some((b) => b.id === id); i++) id = `${id.replace(/-\d+$/, '')}-${i}`;
      const home = every.find((b) => b.id === 'skill-mining');
      const topic = typeof opt.topic === 'string' ? opt.topic : home?.topic;
      const from = typeof opt.from === 'string' ? opt.from : home ? 'skill-mining' : null;
      const cat = typeof opt.category === 'string' ? opt.category : g.categories.some((x) => x.id === 'product') ? 'product' : g.categories[0]?.id;
      const summary = T(`Повторилось ${timesRu(c.members.length)}${c.places > 1 ? ` в ${c.places} проектах` : ''}: ${c.members.slice(-3).map((x) => `«${x.title}»`).join(', ')}. Сделать из этого свой скилл?`, `Repeated ${c.members.length} times${c.places > 1 ? ` in ${c.places} projects` : ''}: ${c.members.slice(-3).map((x) => `“${x.title}”`).join(', ')}. Turn it into an own skill?`);
      self(['add', id, '--title', title, '--summary', summary, '--category', cat, '--weight', '2', ...(topic ? ['--topic', topic] : []), ...(from ? ['--from', from] : [])]);
      const list = c.members.map((x) => `- «${x.title}» — ${x.placeTitle}, ${x.day}${x.back ? T(', вернулась после «готово»', ', came back after "done"') : ''}`).join('\n');
      const f = tmpReport({
        form: 'choice',
        tldr: best ? readyTldr(c.members.length, best) : d ? T(`повторилось ${timesRu(c.members.length)}; черновик скилла готов, решай кнопкой.`, `repeated ${c.members.length} times; the skill draft is ready, decide with a button.`) : T(`повторилось ${timesRu(c.members.length)}; черновик скилла ещё пишется.`, `repeated ${c.members.length} times; the skill draft is still being written.`),
        blocks: [
          { type: 'art', html: skillArt(c, d?.steps ?? [], T, d?.mistakes ?? []) },
          ...(best ? [askReady(best)] : d ? [ask(d.name)] : []),
          ...(web ? [{ type: 'text', title: READY_TITLE, md: readyText(web, T) }] : []),
          { type: 'text', role: 'more', title: T('Какие задачи повторялись', 'Which tasks repeated'), md: list },
          ...(d ? [{ type: 'text', role: 'more', title: T('Черновик скилла целиком', 'The whole skill draft'), md: fence(d.md) }] : []),
          { type: 'text', role: 'more', title: T('Что будет дальше', 'What happens next'), md: T('**Берём** — Claude пишет скилл в `~/.claude/skills/` (он работает во всех проектах) и проверяет его на двух-трёх задачах из списка.\n\n**В идеи** — кандидат ждёт на странице «Идеи».\n\n**Убрать** — уходит на Изнанку, больше не предлагается.\n\nСкилл, которым месяц не пользовались, Экран предложит убрать.', '**Take it** — Claude writes the skill into `~/.claude/skills/` (it works in every project) and tests it on two or three tasks from the list.\n\n**To ideas** — the candidate waits on the Ideas page.\n\n**Drop** — it goes to the Underside and is not offered again.\n\nA skill unused for a month — Ekran will offer to remove it.') },
        ],
      });
      try {
        self(['report', id, f]);
      } finally {
        fs.rmSync(f, { force: true });
      }
      if (best) self(['status', id, 'waiting', '--needs', T('Ставим готовое?', 'Install the ready one?')]);
      else if (d) self(['status', id, 'waiting', '--needs', T('Делаем скилл?', 'Make the skill?')]);
      else self(['note', id, T(`черновик скилла ещё не написан: screen skills draft ${id} <SKILL.md>`, `the skill draft is not written yet: screen skills draft ${id} <SKILL.md>`)]);
      const was = picked.map((x) => knownSkill(st, x)).find(Boolean) ?? knownSkill(st, c);
      saveRec({ was, key: c.key, label: c.label, members: c.members.map(memberKey), at: now(), state: 'bubble', bubble: id, draft: !!d, ...(web ? { web: web.words.join(' '), ready: best?.url ?? null, webOk: web.ok } : {}) });
      return console.log(Ts(`пузырь ${id} «${title}»: задач ${c.members.length}${best ? `, есть готовое лучше своего — ${best.name}: черновик не нужен` : d ? ', черновик и вопрос на месте' : `, черновика нет — screen skills draft ${id} <SKILL.md>`}${web && !web.ok ? `; поиск готового не удался: ${web.error}` : ''}\n  ${URL_BASE}/#/b/${id}`, `bubble ${id} "${title}": ${c.members.length} tasks${d ? ', the draft and the question are in place' : `, no draft — screen skills draft ${id} <SKILL.md>`}\n  ${URL_BASE}/#/b/${id}`));
    }
    if (sub) fail(Ts('skills [--all] | add | web | draft | skip | used | auto (подробно: screen help)', 'skills [--all] | add | web | draft | skip | used | auto (details: screen help)'));
    const list = mineSkills(places, { min });
    if (opt.json) return console.log(JSON.stringify(list.map((c) => ({ ...c, members: c.members.map((x) => ({ place: x.place, id: x.id, title: x.title, day: x.day, back: x.back })), known: knownSkill(st, c) })), null, 2));
    const shown = opt.all ? list : list.slice(0, 10);
    const tasksN = new Set(list.flatMap((c) => c.members.map(memberKey))).size;
    console.log(Ts(`Кандидаты в скиллы: ${list.length} (дело повторилось ${min} раза и больше; мест: ${places.length}, задач в кандидатах: ${tasksN})`, `Skill candidates: ${list.length} (a job repeated ${min} times or more; places: ${places.length}, tasks in candidates: ${tasksN})`));
    shown.forEach((c, i) => {
      const k = knownSkill(st, c);
      const mark = !k ? '' : k.state === 'bubble' ? Ts(`  [пузырь ${k.bubble}]`, `  [bubble ${k.bubble}]`) : k.state === 'skip' ? Ts(`  [не скилл: ${k.why}]`, `  [not a skill: ${k.why}]`) : Ts(`  [назван ${when(k.at)}]`, `  [listed ${when(k.at)}]`);
      console.log(skillLine(c, i, mark));
    });
    if (list.length > shown.length) console.log(Ts(`  … ещё ${list.length - shown.length} (--all)`, `  … ${list.length - shown.length} more (--all)`));
    const idle = mySkills(SKILLS_DIR(), skillsUsed(SKILLS_USED())).filter((x) => x.idle);
    if (idle.length) console.log(Ts(`Свои скиллы без дела месяц: ${idle.map((x) => x.name).join(', ')} (screen skills used)`, `Own skills idle for a month: ${idle.map((x) => x.name).join(', ')} (screen skills used)`));
    console.log(Ts('Дальше: одно ли это дело — смотри задачи. Одно — screen skills add <№|ключ> --draft <SKILL.md>; нет — screen skills skip <№|ключ> --why "…"', 'Next: check the tasks — is it one job? Yes — screen skills add <no.|key> --draft <SKILL.md>; no — screen skills skip <no.|key> --why "…"'));
  },

  obey({ pos, opt }) {
    // свой счёт по живым знакам — в любом Экране, и в подключённом проекте тоже
    if (pos[0] === 'score') {
      const x = scorePublish() ?? obeySigns(Math.max(1, Number(opt.days) || OBEY_DAYS));
      if (opt.json) return console.log(JSON.stringify(x, null, 2));
      return console.log(`${Ts('Послушность', 'Obedience')}: ${scoreNum(x.score)}${x.score != null ? Ts(`, цель ${SCORE_GOAL}`, `, the goal is ${SCORE_GOAL}`) : ''} — ${scoreParts(x)}`);
    }
    if (fs.existsSync(path.join(DATA, 'attached.json'))) fail(Ts('обход идёт из основного Экрана: здесь подключённый проект', 'the check runs from the main Ekran: this is an attached project'));
    const days = Math.max(1, Number(opt.days) || OBEY_DAYS);
    // неделя после починок жалоб из проектов: держится ли (пузырь honest-done)
    if (!opt.dry)
      for (const h of reachHeld()) console.log(h.ok ? Ts(`${h.id}: держится неделю`, `${h.id}: held for a week`) : Ts(`${h.id}: не удержалось — красный пузырь ${h.held}`, `${h.id}: did not hold — red bubble ${h.held}`));
    const { places, found } = obeyScan({ days });
    const state = safeJson(path.join(DATA, OBEY_FILE), {});
    const into = typeof opt.into === 'string' ? opt.into : state.into ?? null;
    const seen = new Set(state.seen ?? []);
    const fresh = found.filter((x) => !seen.has(x.key));
    // замечания каждому проекту — в его папку данных; нет нарушений — список пустеет сам
    if (!opt.dry)
      for (const p of places) {
        const items = found.filter((x) => x.place === p.name).map(({ bubble, title, what, rule, said, at }) => ({ bubble, title, what, rule, said, at }));
        const file = path.join(p.data, OBEY_NOTES);
        if (!items.length && !fs.existsSync(file)) continue;
        try {
          write(file, { at: now(), items });
        } catch {
          /* папка проекта не пишется — замечание останется в таблице здесь */
        }
      }
    // таблица: проект, правило, сколько, где
    const rows = [];
    for (const p of places) {
      const mine = found.filter((x) => x.place === p.name);
      if (!mine.length) {
        rows.push([p.title, '—', '0', T('всё чисто', 'all clean')]);
        continue;
      }
      const by = new Map();
      for (const x of mine) by.set(x.check, [...(by.get(x.check) ?? []), x]);
      for (const xs of by.values()) rows.push([p.title, xs[0].rule ? `${xs[0].rule}. ${xs[0].what}` : xs[0].what, String(xs.length), xs.slice(0, 3).map((x) => x.bubble).join(', ') + (xs.length > 3 ? ' …' : '')]);
    }
    const columns = [T('Проект', 'Project'), T('Что нарушено', 'What was broken'), T('Сколько', 'How many'), T('Где', 'Where')];
    const verdict = found.length ? T(`Нарушений: ${found.length} за ${days} дн., новых: ${fresh.length}.${opt.dry ? '' : ' Замечания ушли в Экраны проектов.'}`, `Violations: ${found.length} in ${days} days, new: ${fresh.length}.${opt.dry ? '' : " Remarks went to the projects' Ekrans."}`) : T(`В отчётах за ${days} дн. нарушений правил не видно.`, `No rule violations seen in reports in ${days} days.`);
    let block = into === state.into ? state.block ?? null : null;
    if (into && !opt.dry) {
      const file = path.join(F.reports, `${into}.json`);
      const r = read(file, null);
      const b = r?.blocks?.find((x) => x.id === block && x.type === 'table') ?? r?.blocks?.find((x) => x.type === 'table' && x.obey) ?? (typeof opt.into === 'string' ? r?.blocks?.find((x) => x.type === 'table') : null);
      if (b) {
        Object.assign(b, { columns, rows, verdict, obey: true });
        block = b.id;
        write(file, r);
      }
    }
    if (!opt.dry) {
      if (fresh.length && !opt['no-note'])
        inboxNote(T(`Обход «слушаются ли проекты»: новых нарушений ${fresh.length}.\n`, `Check "do the projects obey": ${fresh.length} new violations.\n`) + fresh.slice(0, 20).map((x) => `${x.project}: ${x.bubble} — ${x.what}${x.rule ? T(` (правило ${x.rule})`, ` (rule ${x.rule})`) : ''}`).join('\n') + T('\nЗамечания уже лежат в Экранах проектов. Здесь — найди, почему программа это пропустила, и почини.', '\nThe remarks are already in the projects\' Ekrans. Here — find why the program let it through and fix it.'), { from: 'obey' });
      write(path.join(DATA, OBEY_FILE), { at: now(), into, block, days, seen: found.map((x) => x.key), rows, verdict });
    }
    const board = scoreBoard();
    // оценка проекта ниже цели или повтор ошибки в проектах — красный пузырь здесь: основной Экран сам понимает, что чинить
    const alarms = opt.dry ? [] : scoreAlarms({ locked: true });
    if (opt.json) return console.log(JSON.stringify({ found, fresh: fresh.length, rows, verdict, scores: board.map((r) => ({ title: r.title, ...(r.score ?? { score: null, none: true }) })) }, null, 2));
    if (opt.quiet) return;
    // сначала честная оценка по его словам, потом — что видно по отчётам: «нарушений нет» больше не стоит первой строкой
    console.log(Ts(`Послушность по его словам за ${OBEY_DAYS} дн., цель ${SCORE_GOAL} из 10:`, `Obedience by the user's words in ${OBEY_DAYS} days, the goal is ${SCORE_GOAL} of 10:`));
    for (const r of board) console.log(scoreRow(r));
    if (alarms.length) console.log(Ts(`Экран завёл красные пузыри, что чинить: ${alarms.join(', ')}`, `Ekran created red bubbles for what to fix: ${alarms.join(', ')}`));
    console.log(verdict);
    for (const r of rows) if (r[2] !== '0') console.log(`  ${r[0]}: ${r[1]} — ${r[2]}${r[3] ? ` (${r[3]})` : ''}`);
  },

  feedback({ pos, opt }) {
    // Пожелания, оставленные кнопкой на экране, отправить разработчику сейчас, не дожидаясь обновления
    if (pos[0] === 'pack') {
      if (fs.existsSync(path.join(DATA, 'attached.json'))) fail('пожелания из проектов собирает рабочая папка Экрана: запусти там screen feedback pack (или screen update --all)');
      const w = takeWishes(wishPlaces());
      if (!w.items.length) return console.log('пожеланий и записей журнала не накопилось');
      try {
        if (DEV_HOME) console.log(`записи разработчику (${journalCount(w.items)}) легли во «Входящие»: ${inboxNote(journalText(w.items), { from: 'wishes', ...journalMeta(w.items) })}`);
        else console.log(`записи разработчику (${journalCount(w.items)}) собраны в файл: ${packWishes(w.items, opt.out)}\n  перешли его тому, кто дал тебе программу`);
        w.done();
      } catch (e) {
        w.back();
        fail(`пожелания не собраны, остались на месте: ${e.message}`);
      }
      return;
    }
    // Файл с пожеланиями от человека с архивом — во «Входящие» одной записью
    if (pos[0] === 'import') {
      const file = path.resolve(need(pos[1], 'файл с пожеланиями (Ekran-пожелания-….json)').replace(/^~(?=\/)/, os.homedir()));
      const pk = read(file, null);
      if (pk?.kind !== 'ekran-wishes' || !Array.isArray(pk.items)) fail(`это не файл пожеланий Экрана: ${file}`);
      const items = pk.items.filter((x) => x && typeof x.text === 'string' && x.text.trim()).map((x) => ({ from: String(x.from ?? '—'), at: x.at, kind: kindOf(x), text: hideSecrets(x.text.trim()), ...(typeof x.quote === 'string' && x.quote.trim() ? { quote: hideSecrets(x.quote.trim()) } : {}) }));
      if (!items.length) return console.log('в файле нет пожеланий');
      const seenFile = path.join(DATA, 'feedback.seen.json');
      const seen = new Set(read(seenFile, []));
      if (pk.id && seen.has(pk.id)) return console.log('этот файл уже забран во «Входящие»');
      const id = inboxNote(`От человека с архивом (версия ${String(pk.version ?? '—').replace(/\s+/g, ' ').slice(0, 24)}).\n${journalText(items, 'Пожелания разработчику, оставлены кнопкой на экране, не в чате:')}`, { from: 'wishes-file', ...journalMeta(items) });
      if (pk.id) write(seenFile, [...seen, pk.id]);
      return console.log(`записи (${journalCount(items)}) легли во «Входящие»: ${id}`);
    }
    if (pos[0] === 'list') {
      const kept = takeWishesCount();
      if (kept) console.log(`пожеланий и записей журнала ждут обновления: ${kept} (отправить сейчас — feedback pack)`);
      if (!helpDevOn()) console.log('здесь «Помогать разработчику» выключено: журнал не копится и не уходит');
      const rows = fs.existsSync(FEEDBACK) ? fs.readFileSync(FEEDBACK, 'utf8').split('\n').filter(Boolean) : [];
      if (!rows.length) return kept ? undefined : console.log('замечаний о программе нет');
      for (const l of rows.slice(-30)) {
        try {
          const e = JSON.parse(l);
          console.log(`${e.id}  ${when(e.at)}  ${e.from}: ${String(e.text).replace(/\s+/g, ' ').slice(0, 140)}`);
        } catch {
          /* испорченная строка — пропускаем */
        }
      }
      return;
    }
    const kind = opt.kind === undefined ? null : String(opt.kind);
    if (kind !== null && !['question', 'error', 'tune'].includes(kind)) fail('вид записи: --kind question (вопрос о программе) | error (справка или правила не сходятся с программой) | tune (что человек настроил под себя)');
    const text = hideSecrets(String(need(textArg(pos[0]), kind ? 'что записать — одной строкой, только о самой программе' : 'что не так с экраном')).trim());
    warnShell(text);
    // --msg m-…: человек сказал «без пузыря, сразу разработчику» (запись из проекта, 05.12.2026). Сообщение отмечается
    // «пузырь не нужен — ушло разработчику», и конец хода о нём больше не напоминает. Его слова идут цитатой, если своей нет.
    let msgFile = null;
    let msg = null;
    if (opt.msg !== undefined) {
      msgFile = path.join(F.messages, `${need(typeof opt.msg === 'string' ? opt.msg : undefined, 'id сообщения: --msg m-…')}.json`);
      msg = read(msgFile, null) ?? fail(`сообщения «${opt.msg}» нет`);
      if ((msg.fragments ?? []).length) fail(`${msg.id} уже привязано к пузырю — значит, это просьба для работы здесь; разработчику отдельно — без --msg`);
    }
    const tag = (where) => {
      if (!msg) return '';
      msg.noBubble = where;
      write(msgFile, msg);
      return Ts(`\n  сообщение ${msg.id}: пузырь не нужен — ${where}`, `\n  message ${msg.id}: no bubble needed — ${where}`);
    };
    // Человек выключил в настройках «Помогать разработчику» — ничего не пишется и не уходит, ни журнал, ни замечания.
    if (!helpDevOn()) return console.log(`не записано: в настройках экрана выключено «Помогать разработчику». Больше ничего делать не нужно.${tag('разработчику не ушло: «Помогать разработчику» выключено')}`);
    const said = typeof opt.quote === 'string' && opt.quote.trim() ? opt.quote.trim() : msg ? String(msg.text ?? '').trim().slice(0, 600) : '';
    const quote = said ? { quote: hideSecrets(said) } : {};
    const attached = fs.existsSync(path.join(DATA, 'attached.json'));
    // Журнал (вопрос, ошибка, настройка) и замечание в копии из архива: в проекте и в копии — копится рядом с пожеланиями
    // и уходит тем же путём (update --all, файлом из архива); в рабочей папке — сразу во «Входящие».
    if (kind && DEV_HOME && !attached) {
      const label = { question: 'Вопрос о программе', error: 'Найденная ошибка', tune: 'Настройка под себя' }[kind];
      // вопрос и настройка — запись для памяти, работы не требуют; ошибку надо разобрать в пузырь
      const id = inboxNote(`${label} (журнал разработчику): ${text}${quote.quote ? `\nСлова пользователя: «${quote.quote}»` : ''}`, { from: 'journal', journal: { [kind]: 1 }, ...(kind === 'error' ? {} : { noBubble: 'запись журнала разработчику, работы не требует' }) });
      return console.log(`записано во «Входящие» (${id})${kind === 'error' ? ': ошибку разбери в пузырь, как обычную просьбу' : ', работы не требует'}.${tag(T(`ушло разработчику (${id})`, `sent to the developer (${id})`))}`);
    }
    if (kind || !DEV_HOME) {
      const e = { id: uid('j'), at: now(), via: 'chat', kind: kind ?? 'note', text, ...quote };
      fs.appendFileSync(path.join(DATA, 'wishes.jsonl'), JSON.stringify(e) + '\n');
      return console.log(`записано в журнал разработчику (${e.id}), уйдёт при обновлении. Пузырь не нужен, человеку говорить не нужно.${tag(T(`ушло разработчику (${e.id})`, `sent to the developer (${e.id})`))}`);
    }
    const g = loadGraph();
    const e = { id: uid('f'), at: now(), from: String(g.project?.name ?? '—'), text, ...quote, ...(typeof opt.bubble === 'string' ? { bubble: opt.bubble } : {}), version: pinOf()?.version ?? 'рабочая папка' };
    fs.mkdirSync(path.dirname(FEEDBACK), { recursive: true });
    fs.appendFileSync(FEEDBACK, JSON.stringify(e) + '\n');
    console.log(`замечание о программе записано (${e.id}). Оно само придёт во «Входящие» там, где программу делают. Пузырь для него не нужен.${tag(T(`ушло разработчику (${e.id})`, `sent to the developer (${e.id})`))}`);
  },
};
