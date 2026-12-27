/**
 * Команды Экрана: media, comment-mine, comment, read, report, compact, check.
 * Часть screen.mjs (разрезан 20.12.2026, шаг 6 главного ремонта): точка входа — screen/tools/screen.mjs.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { F, URL_BASE } from './paths.mjs';
import { asCmd, commands, fail, need, now, read, stdin, T, textArg, Ts, uid, warnShell, write } from './core.mjs';
import { frameShot } from '../frames.mjs';
import { videosOf } from '../frame-names.mjs';
import { formOf, FORMS, layoutByTemplate, TEMPLATES } from './vocab.mjs';
import { allBubbles, answerIds, answersOf, commentLine, compareItems, frameOf, imgDims, lastMsgAt, listFiles, loadArchive, loadComments, loadGraph, MONEY, questions, resetMsgCache, takeAnswered } from './graph.mjs';
import { hideSecrets } from './hooks.mjs';
import { applyReportPatch, bareBlock, elsewhereHint, elsewhereNoLink, isContentBlock, MEDIA_LINK_FROM, mediaFrom, mediaUsers, missingMedia, reportProblems, showShots, validate } from './report.mjs';
import { ironBlockTexts, ironProblems } from './rules.mjs';
import { isWall, strongClaimBlock } from './obey.mjs';
import { ASK_EXTRA, strayAsk, taskWords } from './plans.mjs';

export const reportCommands = {

  /**
   * screen frame <пузырь> <имя кадра> — кадр, который назвал пользователь («148», «2-148» или время с кадрами «00:05:12»): файл, секунда и снимок в png (frame-names, 24.12.2026).
   * Имя кадра видно в плеере, когда ролик стоит.
   */
  frame({ pos }) {
    const id = need(pos[0], 'id пузыря');
    const m = /^(?:(\d{1,2})[-–—])?(?:(\d{1,6})|((?:\d{1,2}[:;]){1,3}\d{2,3}))$/.exec(need(pos[1], 'имя кадра: 148, 2-148 или 00:05:12'));
    if (!m) fail(Ts('имя кадра — номер или время с кадрами: 148, 00:05:12, а когда роликов несколько — 2-148 (ролик 2, кадр 148)', 'a frame name is a number or a time with frames: 148, 00:05:12, or 2-148 (video 2, frame 148) when there are several videos'));
    const rep = read(path.join(F.reports, `${id}.json`), null);
    if (!rep) fail(Ts(`у пузыря ${id} нет отчёта`, `bubble ${id} has no report`));
    if (!videosOf(rep.blocks).length) fail(Ts(`в отчёте ${id} нет роликов`, `report ${id} has no videos`));
    const at = frameOf(rep.blocks, { clip: m[1] ? Number(m[1]) : null, n: Number(m[2] ?? 0), ...(m[3] ? { tc: m[3].replaceAll(';', ':') } : {}) });
    if (!at.src) fail(at.why);
    const shot = frameShot(at.file, at.n, at.fps);
    console.log(Ts(`кадр ${at.name}: ${at.file}\n  время ${at.tc}, секунда ${at.sec.toFixed(3)}, кадр ${at.n} из ${at.frames || '?'}, ${Math.round(at.fps * 1000) / 1000} кадров в секунду\n  ${shot ? `снимок — открой и посмотри: ${shot}` : 'снимка нет: не нашлась программа ffmpeg'}`, `frame ${at.name}: ${at.file}\n  time ${at.tc}, second ${at.sec.toFixed(3)}, frame ${at.n} of ${at.frames || '?'}, ${Math.round(at.fps * 1000) / 1000} frames per second\n  ${shot ? `picture — open and look: ${shot}` : 'no picture: ffmpeg was not found'}`));
  },

  /**
   * Скопировать картинку, видео или звук в данные экрана и назвать имя для отчёта. Исходник не трогается.
   * Копия — клон (на Mac места не занимает, пока файлы одинаковы) и сама по себе: убрали исходник — копия цела, и наоборот.
   * Откуда файл, запоминается в media/.from.json: убрали копию руками (в Finder её легко принять за лишний повтор) —
   * проверка данных скажет, что исходник цел, а media --back вернёт её (пузырь media-vanish, 17.12.2026).
   */
  media({ pos, opt }) {
    if (opt.back) {
      const from = mediaFrom();
      const want = typeof opt.back === 'string' ? [opt.back] : pos.length ? pos : missingMedia();
      if (!want.length) return console.log(Ts('все файлы отчётов на месте — возвращать нечего', 'every report file is in place — nothing to bring back'));
      const done = [];
      const left = [];
      for (const name of want) {
        const to = path.resolve(F.media, name);
        if (!to.startsWith(path.resolve(F.media) + path.sep)) fail(Ts(`«${name}» — не файл из media`, `"${name}" is not a file in media`));
        if (fs.existsSync(to)) continue;
        const src = from[name]?.src;
        if (!src || !fs.existsSync(src)) {
          left.push(name);
          continue;
        }
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.copyFileSync(src, to, fs.constants.COPYFILE_FICLONE);
        done.push(name);
      }
      if (done.length) console.log(Ts(`вернул из исходников: ${done.join(', ')}`, `brought back from the originals: ${done.join(', ')}`));
      if (left.length) fail(Ts(`исходника нет — вернуть нечем: ${left.join(', ')}. Положи файл заново: ${asCmd('screen media')} <путь> --as <имя без расширения>`, `no original — nothing to bring back from: ${left.join(', ')}. Put the file again: ${asCmd('screen media')} <path> --as <name without extension>`));
      return;
    }
    const src = path.resolve(need(pos[0], 'путь к файлу'));
    if (!fs.existsSync(src) || !fs.statSync(src).isFile()) fail(`файла ${src} нет`);
    const ext = path.extname(src).toLowerCase();
    // .html — рисунок кодом, образец с ручками или живая страничка (art, tune, play): рисунок чистится от скриптов, страничка живёт в песочнице
    if (!['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.mp4', '.webm', '.m4a', '.mp3', '.wav', '.html'].includes(ext)) fail(`тип ${ext || '(без расширения)'} экран не показывает. Годятся: png, jpg, webp, gif, svg, mp4, webm, m4a, mp3, wav`);
    // Размер не ограничен: всё лежит на этом компьютере, Экран отдаёт файл кусками. Большой файл (ролик на 150–180 МБ) кладётся
    // жёсткой ссылкой на оригинал — ни копии, ни сжатия (журнал проекта с роликами, 19.12.2026: был отказ «больше 60 МБ»,
    // и чат клал в отчёт ужатую копию вместо оригинала, пузырь media-big)
    const big = fs.statSync(src).size > MEDIA_LINK_FROM;
    // --as с расширением («P1.jpg») — то же имя: расширение берётся из файла, второй раз его не дописываем
    // (журнал проекта с роликами, 18.12.2026: получалось P1.jpg.jpg)
    const asName = typeof opt.as === 'string' ? opt.as.replace(/\.(?:png|jpe?g|webp|gif|svg|mp4|webm|m4a|mp3|wav|html)$/i, '') : null;
    const base = (asName ?? path.basename(src, ext)).replace(/[^a-zа-яё0-9._-]+/gi, '-').replace(/^-+|-+$/g, '') || 'file';
    fs.mkdirSync(F.media, { recursive: true });
    const from0 = mediaFrom();
    let name = `${base}${ext}`;
    // Имя занято другим файлом. Заменяем копию, если это тот же исходник после правки или имя дано явно (--as):
    // иначе файл ложился рядом как «-2», а отчёты и виджеты показывали старую картинку (журнал проекта с роликами, 18.12.2026:
    // «п1 все еще без кекса в закрепе»). Без --as и из другого места — новое имя, как раньше: чужую картинку не затираем.
    const differs = (n) => {
      const f = path.join(F.media, n);
      if (!fs.existsSync(f)) return false;
      const a = fs.statSync(f);
      const b = fs.statSync(src);
      if (a.ino === b.ino && a.dev === b.dev) return false;
      return a.size !== b.size || !fs.readFileSync(f).equals(fs.readFileSync(src));
    };
    // …и с --as тоже: общее имя вроде sheet.png из другой папки стирало картинку чужого отчёта (журнал проекта с роликами, 21.12.2026,
    // пузырь release-73). Прежний файл положен из другого места и стоит в отчёте — спрашиваем, а не заменяем
    const old = from0[name]?.src;
    if (asName != null && !opt.replace && old && old !== src && differs(name)) {
      const used = mediaUsers(name);
      if (used.length) fail(Ts(`имя ${name} занято: этот файл из другого места (${old}) стоит в отчётах: ${used.slice(0, 4).join(', ')}. Это новая версия той же вещи — добавь --replace, и она сменится везде. Другая вещь — дай другое имя в --as`, `the name ${name} is taken: that file came from another place (${old}) and stands in the reports: ${used.slice(0, 4).join(', ')}. It is a new version of the same thing — add --replace and it changes everywhere. It is a different thing — give another name in --as`));
    }
    const replace = differs(name) && (asName != null || old === src);
    if (!replace) for (let i = 2; differs(name); i++) name = `${base}-${i}${ext}`;
    const to = path.join(F.media, name);
    // тот же файл уже лежит (в том числе жёсткой ссылкой на исходник) — не переписываем его самим собой
    const same = fs.existsSync(to) && fs.statSync(to).ino === fs.statSync(src).ino;
    if (replace) fs.rmSync(to, { force: true });
    let linked = same && big;
    if (!same && big) {
      try {
        fs.linkSync(src, to);
        linked = true;
      } catch {
        /* другой диск — жёсткой ссылки не бывает: обычная копия ниже, тоже без сжатия */
      }
    }
    if (!same && !linked) fs.copyFileSync(src, to, fs.constants.COPYFILE_FICLONE);
    if (big && !opt.quiet) console.log(Ts(`файл ${(fs.statSync(src).size / 1e6).toFixed(0)} МБ — ${linked ? 'положил жёсткой ссылкой на оригинал' : 'положил копией оригинала (другой диск)'}, без сжатия. Не сжимай и не делай копий вроде «_ekran.mp4»: Экран показывает оригинал любого размера.`, `the file is ${(fs.statSync(src).size / 1e6).toFixed(0)} MB — ${linked ? 'placed as a hard link to the original' : 'placed as a copy of the original (another disk)'}, not compressed. Do not compress it or make copies like "_ekran.mp4": Ekran shows the original at any size.`));
    if (replace) console.log(Ts(`заменил ${name}: все отчёты и виджеты с этим именем покажут новый файл`, `replaced ${name}: every report and widget with this name shows the new file`));
    // исходник из самой media (перекладка под другим именем) — не исходник
    if (!src.startsWith(F.media + path.sep)) {
      const from = mediaFrom();
      from[name] = { src, at: now() };
      fs.writeFileSync(F.mediaFrom, JSON.stringify(from, null, 1) + '\n');
    }
    if (!opt.quiet) console.log(`${name}\nв отчёте: "src": "${name}"`);
    return name;
  },

  /**
   * Исправить ошибку записи: комментарий, записанный от пользователя по ошибке (через --user --via-chat), на самом деле слова Claude.
   *   comment-mine <id комментария> "почему"   — только записанные из чата; автором станет Claude
   */
  'comment-mine'({ pos }) {
    const [cid, why] = pos;
    if (!cid || !why) fail('нужно: comment-mine <id комментария> "почему"');
    const list = read(F.comments, []);
    const c = list.find((x) => x.id === cid);
    if (!c) fail(`комментария ${cid} нет`);
    if (c.author !== 'user' || c.via !== 'chat') fail('исправлять можно только записанное из чата от имени пользователя');
    c.author = 'claude';
    delete c.via;
    c.fixed = { at: now(), why };
    write(F.comments, list);
    console.log(`${cid}: теперь это слова Claude (${why})`);
  },
  comment({ pos, opt }) {
    const bubbleId = need(pos[0], 'id пузыря');
    // ответ на вопрос уже лежит комментарием пользователя на экране — закрыть вопрос им, не переписывая его слов (журнал проекта, 07.12.2026)
    //   comment <пузырь> --from <id комментария> --answer <id вопроса>
    if (typeof opt.from === 'string') {
      if (typeof opt.answer !== 'string') fail(Ts('с --from нужен --answer <id вопроса>', '--from needs --answer <question id>'));
      const cs0 = loadComments();
      const src = cs0.find((x) => x.id === opt.from) ?? fail(Ts(`комментария «${opt.from}» нет`, `there is no comment "${opt.from}"`));
      if (src.bubbleId !== bubbleId) fail(Ts(`комментарий ${src.id} относится к пузырю ${src.bubbleId}, а не ${bubbleId}`, `comment ${src.id} belongs to bubble ${src.bubbleId}, not ${bubbleId}`));
      if (src.author !== 'user') fail(Ts(`${src.id} написал не пользователь — ответом на вопрос он быть не может`, `${src.id} was not written by the user, so it cannot answer a question`));
      // одна его фраза может ответить на несколько вопросов: --answer q-a,q-b или all. Повторный --from с другим вопросом
      // добавляет вопрос, а не затирает прежний (пузырь patch-hunt: семь ответов одной фразой оставляли открытыми шесть вопросов)
      const ids = answerIds(bubbleId, opt.answer, cs0);
      if (!ids.length) fail(Ts('открытых вопросов в пузыре нет — отвечать не на что', 'the bubble has no open questions — nothing to answer'));
      const all = [...new Set([...answersOf(src), ...ids])];
      src.answerTo = all[0];
      if (all.length > 1) src.answersAlso = all.slice(1); else delete src.answersAlso;
      src.read = true;
      write(F.comments, cs0);
      console.log(Ts(`${src.id} записан ответом на ${all.join(', ')}`, `${src.id} is recorded as the answer to ${all.join(', ')}`));
      return takeAnswered(bubbleId, cs0);
    }
    const text =hideSecrets(String(need(textArg(pos[1]), 'текст комментария')).trim());
    warnShell(text);
    const g = loadGraph();
    if (!allBubbles(g).some((b) => b.id === bubbleId)) fail(Ts(`пузыря «${bubbleId}» нет`, `there is no bubble "${bubbleId}"`));
    const cs = loadComments();
    const at = now();
    const user = !!opt.user;
    // Ответ Claude — только в отчёте (пузырь one-answer-place, слова пользователя: «чат несколько раз отвечает… в основном чате,
    // в маленьком чате и ещё в ответе пузыря»). В «Разговоре» остаются его слова; привычная команда кладёт ответ дописью в отчёт:
    // к той части, о которой он писал, с его словами (ask) и связью (to) — наведение на его сообщение подсветит этот ответ.
    if (!user) {
      const src = typeof opt.reply === 'string' ? cs.find((x) => x.id === opt.reply) ?? fail(Ts(`комментария «${opt.reply}» нет`, `there is no comment "${opt.reply}"`)) : null;
      if (src && src.bubbleId !== bubbleId) fail(Ts(`комментарий ${opt.reply} относится к пузырю ${src.bubbleId}, а не ${bubbleId}`, `comment ${opt.reply} belongs to bubble ${src.bubbleId}, not ${bubbleId}`));
      if (src && src.author !== 'user') fail(Ts(`${src.id} — не его слова: отвечать можно только на слова пользователя`, `${src.id} is not the user's words: only the user's words can be answered`));
      const prev = read(path.join(F.reports, `${bubbleId}.json`), null);
      const anchorId = typeof opt.block === 'string' ? opt.block : src?.blockId;
      const anchor = anchorId ? (prev?.blocks ?? []).find((x) => x.id === anchorId) : null;
      const place = !anchor ? {} : anchor.type === 'needs' || anchor.under ? { after: anchor.under ?? anchor.id } : { under: anchor.id };
      const said = src ? String(src.quote ? `${src.quote}: ${src.text}` : src.text).replace(/\s+/g, ' ').trim() : '';
      const ask = said.length > 200 ? `${said.slice(0, 197)}…` : said;
      const item = { type: 'text', md: text, ...(ask ? { ask } : {}), ...(src ? { to: [src.id] } : {}), ...(prev ? place : {}) };
      const body = prev ? { add: [item] } : { tldr: text.replace(/\s+/g, ' ').slice(0, 160), add: [item] };
      const tmp = path.join(os.tmpdir(), `screen-answer-${process.pid}.json`);
      fs.writeFileSync(tmp, JSON.stringify(body));
      try {
        commands.report({ pos: [bubbleId, tmp], opt: { ...(ask ? {} : { what: T(`Дописал: ${text.replace(/\s+/g, ' ').slice(0, 120)}`, `Added: ${text.replace(/\s+/g, ' ').slice(0, 120)}`) }) } });
      } finally {
        fs.rmSync(tmp, { force: true });
      }
      if (src && !src.read) {
        const cs2 = loadComments();
        const s2 = cs2.find((x) => x.id === src.id);
        if (s2 && !s2.read) ((s2.read = true), write(F.comments, cs2));
      }
      // «нажми в терминале, вкладка …» без ссылки: человек не нашёл, где это (пузырь mcp-events-wake, 18.12; logic-audit-4)
      if (elsewhereNoLink([text])) console.log(elsewhereHint());
      return console.log(Ts(`ответ записан в отчёт${src ? `, ${src.id} помечен прочитанным` : ''}; в «Разговор» Claude не пишет`, `the answer is written into the report${src ? `, ${src.id} is marked as read` : ''}; Claude does not write in the Conversation`));
    }
    const c = { id: uid(user ? 'c' : 'c-claude'), bubbleId, author: user ? 'user' : 'claude', text, at, read: true };
    if (!user) { const iron = ironProblems([text]); if (iron.length) fail(iron.join('\n')); }
    if (typeof opt.block === 'string') c.blockId = opt.block;
    if (user && opt['via-chat']) c.via = 'chat';
    if (user && typeof opt.answer === 'string') {
      const ids = answerIds(bubbleId, opt.answer, cs);
      if (!ids.length) fail(Ts('открытых вопросов в пузыре нет — отвечать не на что', 'the bubble has no open questions — nothing to answer'));
      c.answerTo = ids[0];
      if (ids.length > 1) c.answersAlso = ids.slice(1);
    }
    if (!user && typeof opt.reply === 'string') {
      const src = cs.find((x) => x.id === opt.reply) ?? fail(Ts(`комментария «${opt.reply}» нет`, `there is no comment "${opt.reply}"`));
      if (src.bubbleId !== bubbleId) fail(Ts(`комментарий ${opt.reply} относится к пузырю ${src.bubbleId}, а не ${bubbleId}`, `comment ${opt.reply} belongs to bubble ${src.bubbleId}, not ${bubbleId}`));
      src.read = true;
      c.replyTo = src.id;
      if (src.blockId && !c.blockId) c.blockId = src.blockId;
    }
    cs.push(c);
    write(F.comments, cs);
    // Ответ кнопкой на экране статус не меняет: Claude в этот момент не работает, «в работе» было бы неправдой.
    // Пузырь встаёт в работу, когда Claude берёт ответ — отвечает на него (--reply), как при ответе из чата (пузырь why-new).
    const tookAnswer = c.replyTo && answersOf(cs.find((x) => x.id === c.replyTo) ?? {}).length;
    if (c.answerTo || tookAnswer) takeAnswered(bubbleId, cs);
    console.log(Ts(`${c.id}: ${user ? 'слова пользователя записаны' : 'ответ записан'}${c.replyTo ? `, ${c.replyTo} помечен прочитанным` : ''}`, `${c.id}: ${user ? "the user's words are recorded" : 'the answer is recorded'}${c.replyTo ? `, ${c.replyTo} is marked as read` : ''}`));
  },

  read({ pos }) {
    if (!pos.length) fail('укажи id комментариев');
    const cs = loadComments();
    let n = 0;
    for (const id of pos) {
      const hit = cs.filter((c) => c.id === id || (c.bubbleId === id && c.author === 'user' && !c.read));
      if (!hit.length) fail(`ни комментария, ни пузыря с непрочитанным «${id}» нет`);
      hit.forEach((c) => ((c.read = true), n++));
    }
    write(F.comments, cs);
    console.log(`помечено прочитанными: ${n}`);
  },

  report({ pos, opt }) {
    const id = need(pos[0], 'id пузыря');
    const src = need(pos[1], 'файл отчёта .json или «-»');
    const g = loadGraph();
    if (!allBubbles(g).some((b) => b.id === id)) fail(Ts(`пузыря «${id}» нет`, `there is no bubble "${id}"`));
    let r;
    try {
      r = JSON.parse(src === '-' ? stdin() : fs.readFileSync(path.resolve(src), 'utf8'));
    } catch (e) {
      fail(Ts(`отчёт не читается как JSON: ${e.message}`, `the report cannot be read as JSON: ${e.message}`));
    }
    const file = path.join(F.reports, `${id}.json`);
    const prev = read(file, null);
    const problems = [];
    // Дополнение: в файле нет blocks — значит, это не весь отчёт, а только то, что добавить к прежнему.
    // Старые части при этом остаются как были: так вернувшийся пользователь видит знакомый отчёт и новое на своём месте.
    // что дописано — слова пользователя (ask) или название новой части: из них --what выводится сам (пузырь patch-hunt)
    const addedWhat = Array.isArray(r.blocks) ? '' : (() => {
      const ask = (r.add ?? []).map((a) => a?.ask).find((x) => typeof x === 'string' && x.trim());
      if (ask) return T(`Ответ на «${ask.trim().replace(/\s+/g, ' ').slice(0, 150)}»`, `An answer to "${ask.trim().replace(/\s+/g, ' ').slice(0, 150)}"`);
      const title = (r.add ?? []).map((a) => a?.title ?? a?.caption).find((x) => typeof x === 'string' && x.trim());
      return title ? T(`Дописал: ${title.trim().slice(0, 150)}`, `Added: ${title.trim().slice(0, 150)}`) : '';
    })();
    if (!Array.isArray(r.blocks)) {
      // отчёта ещё нет — дополнение и есть первый отчёт: его части по порядку (пузырь patch-hunt)
      if (!prev) {
        const blocks = (r.add ?? []).map(({ under, after, ask, ...b }) => b);
        if (!blocks.length) fail(Ts('отчёта ещё нет: первый раз нужен весь отчёт — form, tldr, blocks', 'there is no report yet: the first time the whole report is needed — form, tldr, blocks'));
        const ck = blocks.find((b) => b.type === 'checklist');
        if (typeof r.try === 'string' && ck) ck.try = r.try;
        r = { ...(r.form ? { form: r.form } : {}), tldr: r.tldr, blocks };
      } else r = applyReportPatch(prev, r, problems);
    }
    r.bubbleId = id;
    r.updatedAt = now();
    // Полный путь к файлу на диске страница не откроет: вместо картинки был чёрный прямоугольник, а запись проходила молча
    // (журнал проекта с роликами, 22.12.2026, пузырь abs-pictures). Файл есть — кладём его в media сами; нет — откажет проверка ниже.
    {
      const put = new Map();
      const local = (s) => {
        if (typeof s !== 'string') return s;
        if (/^\/?media\//.test(s) && fs.existsSync(path.join(F.media, s.replace(/^\/?media\//, '')))) return s.replace(/^\/?media\//, '');
        const f = s.startsWith('file://') ? decodeURI(s.slice(7)) : s.startsWith('~/') ? path.join(os.homedir(), s.slice(2)) : s;
        if (!f.startsWith('/') || !fs.existsSync(f) || !fs.statSync(f).isFile()) return s;
        if (f.startsWith(path.resolve(F.media) + path.sep)) return path.relative(path.resolve(F.media), f);
        if (!put.has(f)) put.set(f, commands.media({ pos: [f], opt: { quiet: true } }));
        return put.get(f);
      };
      for (const b of r.blocks ?? [])
        for (const x of [b, b?.before, b?.after, ...(Array.isArray(b?.items) ? b.items : [])])
          if (x && typeof x === 'object') for (const k of ['src', 'poster']) if (x[k] != null) x[k] = local(x[k]);
      if (put.size) console.log(Ts(`положил в отчёт файлы по полному пути: ${[...put.values()].join(', ')}`, `files given by a full path are put into the report: ${[...put.values()].join(', ')}`));
    }
    const prevBlocks = prev?.blocks ?? [];
    const prevById = new Map(prevBlocks.map((b) => [b.id, b]));
    // снятый или оставленный вопрос помнит это и после переписанного отчёта: иначе снятое вернулось бы под поле ввода
    {
      const marks = new Map(prevBlocks.filter((b) => b.type === 'needs').flatMap((b) => (b.items ?? []).filter((q) => q.kept || q.dropped).map((q) => [q.id, q])));
      for (const b of r.blocks ?? [])
        if (b.type === 'needs')
          for (const q of b.items ?? []) {
            const m = marks.get(q.id);
            if (m && !q.kept && !q.dropped) Object.assign(q, m.kept ? { kept: m.kept } : {}, m.dropped ? { dropped: m.dropped } : {});
          }
    }
    // У части отчёта постоянное имя. Часть без имени, которая слово в слово совпала с прежней, — та же часть;
    // с тем же видом и заголовком — её правка; иначе это новая часть с новым именем.
    const used = new Set((r.blocks ?? []).filter((b) => b.id && prevById.has(b.id)).map((b) => b.id));
    const claim = (b, test) => {
      const p = prevBlocks.find((x) => !used.has(x.id) && test(x));
      if (p) (b.id = p.id), used.add(p.id);
    };
    for (const b of r.blocks ?? []) if (!b.id) claim(b, (x) => bareBlock(x) === bareBlock(b));
    for (const b of r.blocks ?? []) if (!b.id && b.title) claim(b, (x) => x.type === b.type && x.title === b.title);
    for (const b of r.blocks ?? []) if (!b.id && !isContentBlock(b)) claim(b, (x) => x.type === b.type && (x.title ?? '') === (b.title ?? ''));
    // имя части не выдаётся дважды, даже если прежнюю часть убрали: на него могут ссылаться комментарии
    let max = Math.max(0, Number(prev?.lastId) || 0, ...[...prevBlocks, ...(r.blocks ?? []), ...(prev?.dropped ?? []).map((d) => d.block)].map((b) => Number(/^b(\d+)$/.exec(b?.id ?? '')?.[1] ?? 0)));
    for (const b of r.blocks ?? []) b.id ??= `b${++max}`;
    // «level: more» — то же, что ярлык more: чаты путают два поля, а отказ стоил лишнего шага (журналы проектов, 20–27.12.2026)
    for (const b of r.blocks ?? [])
      if (b.level === 'more') {
        b.role ??= 'more';
        delete b.level;
      }
    // Простой шторки «до / после» больше нет — всегда доска сравнения (решение 21D). Новое или поправленное сравнение
    // с before/after молча переводится в items; нетронутые старые части не трогаем — экран сам покажет их доской.
    for (const b of r.blocks ?? []) {
      if (b.type !== 'compare' || (Array.isArray(b.items) && b.items.length) || !(b.before?.src || b.after?.src)) continue;
      const p = prevById.get(b.id);
      if (p && bareBlock(p) === bareBlock(b)) continue;
      b.items = compareItems(b);
      delete b.before;
      delete b.after;
    }
    // focus в пикселях кадра (чат знает место по своей прежней вырезке) — переводим в доли по первому кадру доски
    for (const b of r.blocks ?? []) {
      const f = b.type === 'compare' ? b.focus : null;
      if (!f || typeof f !== 'object' || ![f.x, f.y, f.w, f.h].every((v) => typeof v === 'number' && v >= 0) || ![f.x, f.y, f.w, f.h].some((v) => v > 1)) continue;
      const src = (b.items ?? [])[0]?.src;
      const d = typeof src === 'string' && /\.(png|jpe?g|webp|gif)$/i.test(src) && !/^(https?:|data:)/.test(src) ? imgDims(src.startsWith('/') ? src : path.join(F.media, src)) : null;
      if (!d?.w || !d?.h) continue;
      const k = (v, n) => Math.round((v / n) * 10000) / 10000;
      b.focus = { ...f, x: k(f.x, d.w), y: k(f.y, d.h), w: k(f.w, d.w), h: k(f.h, d.h) };
    }
    // блок code — это текст с кодом: text сам рисует код между тройными кавычками (обход 11.12.2026: отказ «неизвестный блок code»)
    for (const b of r.blocks ?? [])
      if (b.type === 'code') {
        const body = String(b.code ?? b.md ?? b.text ?? '').replace(/\n$/, '');
        b.type = 'text';
        b.md = `${b.caption ? `${b.caption}\n\n` : ''}\`\`\`\n${body}\n\`\`\``;
        for (const k of ['code', 'text', 'lang', 'language', 'caption']) delete b[k];
      }
    // форма не указана — прежняя форма отчёта, иначе по виду: лишний отказ стоит целого шага
    const named = r.form != null;
    if (r.form == null) r.form = prev?.form ?? formOf(r.blocks) ?? ((r.blocks ?? []).some((b) => b.type === 'checklist') ? 'fix' : 'summary');
    // шаблон формы (решение 327): новый отчёт раскладывается по шаблону сам; дописки не трогаем — старое пользователь уже читал
    if (!prev && TEMPLATES[r.form]) {
      const need = TEMPLATES[r.form].need;
      if (need && !(r.blocks ?? []).some((b) => need.includes(b.type))) {
        const other = formOf(r.blocks);
        // форма взята не из слов Claude или это починка без было/стало (отчёт о работе с проверкой) — берём подходящую, без отказа
        if ((other && other !== r.form) || !named || r.form === 'fix') {
          opt._formSwitched = `${r.form} → ${other && other !== r.form ? other : 'summary'}`;
          r.form = other && other !== r.form ? other : 'summary';
        } else
          problems.push(
            Ts(
              `форма ${r.form}: отчёт этой формы начинается с части «${need.join(' / ')}», а её нет. ${{ fix: 'Нужно {"type": "wasnow", "was": "…", "now": "…", "why": "…"}', choice: 'Нужна таблица вариантов с отмеченным {"type": "table", "columns": […], "rows": […], "pick": 0}', research: 'Нужны источники {"type": "sources", "items": [{"title": "…", "url": "…"}]}' }[r.form] ?? ''}. Или другая форма (${FORMS.join(', ')})`,
              `form ${r.form}: a report of this form starts with "${need.join(' / ')}", and it is missing. Or pick another form (${FORMS.join(', ')})`,
            ),
          );
      }
      layoutByTemplate(r);
    }
    problems.push(...reportProblems(r, id));
    // железные правила: проверяется новое и поправленное — старые нетронутые части отчёта остаются как были (решение 304)
    {
      const since = prev?.updatedAt ? +new Date(prev.updatedAt) : 0;
      const redrawn = (b) => {
        try {
          return b.type === 'art' && typeof b.src === 'string' && fs.statSync(path.join(F.media, b.src)).mtimeMs > since;
        } catch {
          return false;
        }
      };
      const fresh = (r.blocks ?? []).filter((b) => !prevById.has(b.id) || bareBlock(prevById.get(b.id)) !== bareBlock(b) || redrawn(b));
      const texts = [...(r.tldr !== prev?.tldr ? [r.tldr] : []), ...(typeof opt.what === 'string' ? [opt.what] : []), ...fresh.flatMap(ironBlockTexts)];
      problems.push(...ironProblems(texts, 'report'));
    }
    // Окошко с Экраном внутри пузыря — больше никогда (правило 39; 12.12 и 13.12.2026 — пять раз «хватит засовывать мой же экран
    // мне в баблы»). Новое и поправленное окно `app:` — отказ; старые нетронутые остаются. Показать вещь из Экрана — `piece`
    // (сами пузыри или один элемент интерфейса через part).
    for (const b of r.blocks ?? [])
      if (b.type === 'play' && String(b.src ?? '').startsWith('app:') && (!prevById.has(b.id) || bareBlock(prevById.get(b.id)) !== bareBlock(b)))
        problems.push(Ts(`блок ${b.id}: окошко с Экраном (play src "app:…") в отчёт не кладём — пользователь не хочет видеть свой Экран внутри пузыря (правило 39). Покажи саму вещь одну, без окна вокруг: пузыри — {"type": "piece", "bubbles": […]}; новый элемент интерфейса — {"type": "piece", "part": "…"} (только он, как part my-claude и brand; новую часть заведи в App.tsx и blocks.tsx); проверить вживую он сможет по шагу try`, `block ${b.id}: no Ekran window (play src "app:…") in a report — the user does not want his own Ekran inside a bubble (rule 39). Show the thing itself: bubbles — {"type": "piece", "bubbles": […]}, new UI — a code picture (art/play with its own .html) in Ekran colors; he checks it live by the try step`));
    // То же окно блоком live (logic-audit-5): «живой кусок Экрана» (решение 254) — это весь граф Экрана в рамке, только на копии данных.
    // Адрес Экрана (порты 5188–5199 или знаки embed=, shot=, try=, only=, part=) в новом и поправленном блоке — отказ; адрес другой программы на этом компьютере — можно.
    const ekranUrl = (u) => {
      try {
        const x = new URL(String(u));
        return /^(localhost|127\.0\.0\.1)$/.test(x.hostname) && (/^51(8[89]|9\d)$/.test(x.port) || x.port === String(process.env.SCREEN_PORT || 5199) || /[?&](embed|shot|try|only|part)=/.test(x.search));
      } catch {
        return false;
      }
    };
    for (const b of r.blocks ?? [])
      if (b.type === 'live' && ekranUrl(b.src) && (!prevById.has(b.id) || bareBlock(prevById.get(b.id)) !== bareBlock(b)))
        problems.push(Ts(`блок ${b.id}: live с адресом Экрана — это тоже окно с Экраном внутри пузыря, его пользователь видеть не хочет (правило 39). Покажи саму вещь: пузыри — {"type": "piece", "bubbles": […]}; элемент интерфейса — {"type": "piece", "part": "…"}`, `block ${b.id}: live with an Ekran address is also an Ekran window inside a bubble, which the user does not want (rule 39). Show the thing itself: bubbles — {"type": "piece", "bubbles": […]}; a UI element — {"type": "piece", "part": "…"}`));
    // текст без текста: частая описка — поле text вместо md; на экране такая часть пустая.
    // Смысл тут однозначный, поэтому текст переносим сами, а не отказываем (журналы проектов, 05.12.2026: отказ стоил лишнего захода)
    const had = new Set(prevBlocks.map((x) => x.id));
    for (const b of r.blocks ?? [])
      if (b.type === 'text' && !String(b.md ?? '').trim() && typeof b.text === 'string' && b.text.trim()) {
        b.md = b.text;
        delete b.text;
      }
    for (const b of r.blocks ?? [])
      if (b.type === 'text' && !had.has(b.id) && !String(b.md ?? '').trim()) problems.push(Ts(`блок ${b.id}: текст пустой — он пишется в поле md${b.text ? ' (сейчас он лежит в поле text)' : ''}`, `block ${b.id}: the text is empty — it goes in the md field${b.text ? ' (now it is in the text field)' : ''}`));
    // варианты ответа — строки: кнопка показывает текст, а check падал на объектах {label, value} (журнал проекта, 08.12.2026)
    for (const b of r.blocks ?? [])
      if (b.type === 'needs') for (const q of b.items ?? []) if (Array.isArray(q.options)) q.options = q.options.map((o) => (typeof o === 'string' ? o : String(o?.label ?? o?.value ?? o?.text ?? '').trim())).filter(Boolean);
    // доска сравнения — полные кадры одной формы: кусок кадра (лицо крупно) рядом с целым кадром — не сравнение.
    // Человек сам приближает любое место (журнал проекта, 10.12.2026: «я же и сам могу приблизить, куда мне надо»).
    for (const b of r.blocks ?? []) {
      if (b.type !== 'compare' || !Array.isArray(b.items) || b.items.length < 2) continue;
      const p = prevById.get(b.id);
      if (p && JSON.stringify(p.items) === JSON.stringify(b.items)) continue;
      const dims = b.items.map((x) => (typeof x?.src === 'string' && !/^(https?:|data:)/.test(x.src) && /\.(png|jpe?g|webp|gif)$/i.test(x.src) ? imgDims(x.src.startsWith('/') ? x.src : path.join(F.media, x.src)) : null));
      const ok = dims.filter((d) => d && d.w && d.h);
      if (ok.length < 2) continue;
      const ar = ok.map((d) => d.w / d.h);
      if (Math.max(...ar) / Math.min(...ar) > 1.08)
        problems.push(Ts(`блок ${b.id}: на доске сравнения кадры разной формы (${ok.map((d) => `${d.w}×${d.h}`).join(', ')}) — похоже, рядом с целым кадром кусок. Сравнение — только полные кадры одной формы: человек сам приблизит любое место. Кусок покажи отдельной картинкой, если он нужен`, `block ${b.id}: the frames on the comparison board have different shapes (${ok.map((d) => `${d.w}×${d.h}`).join(', ')}) — it looks like a crop next to a whole frame. Compare only whole frames of one shape: the person zooms into any place. Show a crop as a separate picture if it is needed`));
    }
    // Панораме нужна развёртка 2:1 (вся сфера): обычная картинка изнутри выглядит растянутой (pano-inside, 24.12.2026)
    for (const b of r.blocks ?? []) {
      if (b.type !== 'pano' || !Array.isArray(b.items)) continue;
      const p = prevById.get(b.id);
      if (p && JSON.stringify(p.items) === JSON.stringify(b.items)) continue;
      for (const it of b.items) {
        const d = typeof it?.src === 'string' && !/^(https?:|data:)/.test(it.src) && /\.(png|jpe?g|webp)$/i.test(it.src) ? imgDims(it.src.startsWith('/') ? it.src : path.join(F.media, it.src)) : null;
        if (d?.w && d?.h && Math.abs(d.w / d.h - 2) > 0.04)
          problems.push(Ts(`блок ${b.id}: ${it.label ?? path.basename(it.src)} — ${d.w}×${d.h}, а панораме нужна развёртка 2:1 (ширина вдвое больше высоты). Обычную картинку покажи галереей`, `block ${b.id}: ${it.label ?? path.basename(it.src)} is ${d.w}×${d.h}, but a panorama needs a 2:1 equirectangular picture (twice as wide as high). Show an ordinary picture in a gallery`));
      }
    }
    // На доске сравнения — только целые кадры (пузырь compare-focus, 14.12.2026). Проект игры, не в первый раз: на доску
    // положили две вырезки («было: клок волос / стало: бритая»), а целые кадры 3840×2160 лежали тут же в отчёте — «мартышкин
    // труд и двойная работа». Две вырезки одной формы проверка выше пропускала. Вырезка — картинка, у которой в имени или
    // подписи сказано, что это кусок, или которая меньше и другой формы, чем кадр этого отчёта (или кадр в media, с имени
    // которого начинается её имя). Нужное место задаёт focus: доска откроется приближенной к нему. Старые доски не трогаем.
    if (typeof opt['not-crop'] !== 'string') {
      const CROP = /(crop|кроп|вырез|кус(ок|к[аиуео])|фрагмент|крупно(?![а-яё]))/i;
      const isImg = (src) => typeof src === 'string' && !/^(https?:|data:)/.test(src) && /\.(png|jpe?g|webp|gif)$/i.test(src);
      const fileOf = (src) => (src.startsWith('/') ? src : path.join(F.media, src));
      const stem = (src) => path.basename(src).replace(/\.[^.]+$/, '').toLowerCase();
      const pics = new Map();
      for (const x of r.blocks ?? []) {
        const list = x.type === 'gallery' || x.type === 'compare' || x.type === 'pano' ? (x.items ?? []).map((i) => i?.src) : x.type === 'video' ? [x.poster] : [];
        for (const src of list) if (isImg(src)) pics.set(src, x.id);
      }
      for (const b of r.blocks ?? []) {
        if (b.type !== 'compare' || !Array.isArray(b.items) || b.items.length < 2) continue;
        const p = prevById.get(b.id);
        if (p && JSON.stringify(p.items) === JSON.stringify(b.items)) continue;
        const mine = new Set(b.items.map((i) => i?.src));
        const found = [];
        for (const it of b.items) {
          if (!isImg(it?.src)) continue;
          const words = `${path.basename(it.src)} ${it.label ?? ''} ${it.caption ?? ''}`;
          if (CROP.test(words)) {
            found.push(Ts(`${it.label ?? path.basename(it.src)} — по имени или подписи это кусок`, `${it.label ?? path.basename(it.src)} — its name or label says it is a crop`));
            continue;
          }
          const d = imgDims(fileOf(it.src));
          if (!d?.w || !d?.h) continue;
          // кадр видео-формата (9:16, 16:9) от 720 точек — целый кадр, а не кусок картинки другой формы: фон 768×1376 рядом
          // с монтажом 2076×1984 программа звала вырезкой (журнал проекта с мультфильмом, 14.12.2026: пришлось --not-crop)
          if (Math.max(d.w, d.h) >= 720 && [16 / 9, 9 / 16].some((k) => Math.abs(d.w / d.h / k - 1) < 0.02)) continue;
          // кадры, из которых она могла быть вырезана: в других частях отчёта и в той же папке media с началом её имени
          const near = [...pics.keys()].filter((src) => !mine.has(src));
          try {
            const dir = path.dirname(fileOf(it.src));
            const st = stem(it.src);
            for (const f of fs.readdirSync(dir))
              if (/\.(png|jpe?g|webp)$/i.test(f) && ![...mine].some((m) => typeof m === 'string' && path.basename(m) === f) && stem(f).length >= 3 && st.startsWith(stem(f))) near.push(path.join(dir, f));
          } catch {
            /* папки нет — сравнивать не с чем */
          }
          for (const src of near) {
            const big = imgDims(src.startsWith('/') ? src : fileOf(src));
            if (!big?.w || !big?.h || big.w < d.w || big.h < d.h || (big.w === d.w && big.h === d.h)) continue;
            const ar = d.w / d.h / (big.w / big.h);
            if (ar > 1.08 || ar < 1 / 1.08) {
              found.push(Ts(`${it.label ?? path.basename(it.src)} (${d.w}×${d.h}) — кусок кадра ${path.basename(src)} (${big.w}×${big.h})`, `${it.label ?? path.basename(it.src)} (${d.w}×${d.h}) — a crop of the frame ${path.basename(src)} (${big.w}×${big.h})`));
              break;
            }
          }
        }
        if (found.length)
          problems.push(
            Ts(
              `блок ${b.id}: на доске сравнения вырезки: ${found.join('; ')}. Положи целые кадры и focus на нужное место — доска откроется приближенной к нему, а человек сам отдалится и посмотрит любое другое: {"type": "compare", "items": [{"src": "<целый кадр>", "label": "Было"}, {"src": "<целый кадр>", "label": "Стало"}], "focus": {"x": 0.42, "y": 0.55, "w": 0.2, "h": 0.25}} — доли кадра (можно в пикселях целого кадра: программа переведёт). Это правда целые кадры — --not-crop "почему"`,
              `block ${b.id}: crops on the comparison board: ${found.join('; ')}. Put the whole frames and a focus on the place — the board opens zoomed to it, and the person zooms out to see any other place: {"type": "compare", "items": [{"src": "<whole frame>", "label": "Before"}, {"src": "<whole frame>", "label": "After"}], "focus": {"x": 0.42, "y": 0.55, "w": 0.2, "h": 0.25}} — fractions of the frame (pixels of the whole frame work too: the program converts them). If these really are whole frames — --not-crop "why"`,
            ),
          );
      }
    }
    // было/стало одной картинки — только доской сравнения (правило пользователя 18): лента с подписями «было / стало»,
    // «оригинал / v1» — та же правка, показанная не тем блоком (журнал проекта, 10.12.2026)
    // \b в JS не видит кириллицу — конец слова пишем явно
    const END = '(?=$|[\\s,.:;()—–-])';
    const BEFORE = new RegExp(`^(было|до|до правки|оригинал|исходник|original|before|source)${END}`, 'i');
    const AFTER = new RegExp(`^(стало|после|после правки|исправлено|исправлен|v\\d+|after|fixed)${END}`, 'i');
    for (const b of r.blocks ?? []) {
      // старый блок, оставшийся как был, не трогаем: иначе старый отчёт нельзя было бы дописать
      if (b.type !== 'gallery' || !Array.isArray(b.items) || b.items.length < 2 || prevBlocks.some((x) => x.id === b.id && JSON.stringify(x.items) === JSON.stringify(b.items))) continue;
      const caps = b.items.map((x) => String(x?.caption ?? x?.label ?? '').trim());
      if (caps.some((c) => BEFORE.test(c)) && caps.some((c) => AFTER.test(c)))
        problems.push(Ts(`блок ${b.id}: «${caps.join(' / ')}» — это было/стало одной картинки, а оно показывается доской сравнения: {"type": "compare", "items": [{"src": …, "label": "Было"}, {"src": …, "label": "Стало"}]}. Разные варианты — лентой, правка одного кадра — доской.`, `block ${b.id}: "${caps.join(' / ')}" is a before/after of one picture, and that is shown with the compare board: {"type": "compare", "items": [{"src": …, "label": "Before"}, {"src": …, "label": "After"}]}. Different variants go in a gallery, an edit of one frame on the board.`));
    }
    // словарь отчёта: ярлык части — только из этого списка
    const ROLE = ['answer', 'look', 'change', 'numbers', 'options', 'steps', 'why', 'note', 'more'];
    for (const b of r.blocks ?? []) if (b.role != null && !ROLE.includes(b.role)) problems.push(Ts(`блок ${b.id}: ярлыка «${b.role}» нет в словаре (${ROLE.join(', ')})`, `block ${b.id}: the role "${b.role}" is not in the vocabulary (${ROLE.join(', ')})`));
    // сноска под вопросом не видна (вопрос живёт над полем ввода) — делаем её частью сразу после вопроса, а не отказываем:
    // старые такие сноски не давали дописать отчёт вовсе, а перенести их было нечем (журнал проекта, 07.12.2026)
    for (const b of r.blocks ?? []) {
      if (b.under == null || b.type === 'needs') continue;
      if ((r.blocks ?? []).find((x) => x.id === b.under)?.type === 'needs') delete b.under;
    }
    // сноска: стоит под частью, которую поясняет
    for (const b of r.blocks ?? []) {
      if (b.under == null) continue;
      const par = (r.blocks ?? []).find((x) => x.id === b.under);
      if (!par || par === b) problems.push(Ts(`блок ${b.id}: сноска ссылается на часть «${b.under}», а такой нет (части: ${(r.blocks ?? []).filter((x) => !x.under).map((x) => x.id).join(', ')})`, `block ${b.id}: the footnote refers to part "${b.under}", and there is no such part (parts: ${(r.blocks ?? []).filter((x) => !x.under).map((x) => x.id).join(', ')})`));
      else if (par.under) problems.push(Ts(`блок ${b.id}: сноска под сноской не ставится — поставь её под саму часть «${par.under}»`, `block ${b.id}: a footnote cannot go under a footnote — put it under the part "${par.under}" itself`));
      if (b.type === 'needs') problems.push(Ts(`блок ${b.id}: вопрос сноской не ставится`, `block ${b.id}: a question cannot be a footnote`));
      // под вопросом сноска не видна: карточка вопроса живёт над полем ввода, а не в ленте (журнал из проекта, 05.12.2026)
      else if (par?.type === 'needs') problems.push(Ts(`блок ${b.id}: под вопросом сноска не видна — вопрос показывается над полем ввода. Поставь её после него: "after": "${par.id}"`, `block ${b.id}: a footnote under a question is not shown — the question lives above the input field. Put it after it: "after": "${par.id}"`));
      if (b.ask != null && (typeof b.ask !== 'string' || b.ask.length > 200)) problems.push(Ts(`блок ${b.id}: ask — слова пользователя, до 200 знаков`, `block ${b.id}: ask is the user's words, up to 200 characters`));
    }
    // Ответ знает, на какие его слова отвечает (пузырь one-answer-place): поле to — id его комментария (c-…) или сообщения (m-…).
    // Ответов Claude в «Разговоре» больше нет: наведение на его слова там подсвечивает ответ здесь. Не указал — связь ставится сама:
    // по словам ask или, если неотвеченное сообщение одно, к нему. Связанное сообщение помечается прочитанным.
    const linkTo = [];
    {
      const userCs = loadComments().filter((c) => c.bubbleId === id && c.author === 'user');
      const msgOk = (mid) => {
        const m = /^m-\d+$/.test(mid) ? read(path.join(F.messages, `${mid}.json`), null) : null;
        return !!m?.fragments?.some((f) => f.bubble === id);
      };
      const norm = (s) => String(s ?? '').toLowerCase().replace(/[«»"“”„'.,!?…:;—–-]+/g, ' ').replace(/\s+/g, ' ').trim();
      const pending = userCs.filter((c) => !c.read);
      for (const b of r.blocks ?? []) {
        if (b.to == null) continue;
        if (typeof b.to === 'string') b.to = [b.to];
        if (!Array.isArray(b.to) || !b.to.every((x) => typeof x === 'string')) {
          problems.push(Ts(`блок ${b.id}: to — id его слов: "c-…" (комментарий) или "m-…" (сообщение), строкой или списком`, `block ${b.id}: to is the id of the user's words: "c-…" (a comment) or "m-…" (a message), a string or a list`));
          continue;
        }
        for (const x of b.to)
          if (!userCs.some((c) => c.id === x) && !msgOk(x))
            problems.push(Ts(`блок ${b.id}: to «${x}» — таких его слов в пузыре ${id} нет (его комментарии: ${userCs.slice(-5).map((c) => c.id).join(', ') || 'нет'})`, `block ${b.id}: to "${x}" — the bubble ${id} has no such words of the user (their comments: ${userCs.slice(-5).map((c) => c.id).join(', ') || 'none'})`));
      }
      if (prev) {
        const fresh = (r.blocks ?? []).filter((b) => !prevById.has(b.id) && !b.to && b.type !== 'needs' && b.type !== 'checklist' && !(b.type === 'timeline' && /^(План|Plan)$/.test(b.title ?? '')));
        for (const b of fresh) {
          const ask = norm(b.ask);
          const hit = ask ? [...userCs].reverse().find((c) => { const t = norm(c.text); return t && (t.includes(ask) || ask.includes(t)); }) : pending.length === 1 ? pending[0] : null;
          if (hit) b.to = [hit.id];
        }
      }
      for (const b of r.blocks ?? []) if (Array.isArray(b.to) && (!prevById.has(b.id) || JSON.stringify(prevById.get(b.id).to ?? []) !== JSON.stringify(b.to))) linkTo.push(...b.to);
    }
    // итог — одна-две короткие фразы: его читают первым и с первого взгляда
    const tl = String(r.tldr ?? '').length;
    if (tl > 220) problems.push(Ts(`итог (tldr) слишком длинный: ${tl} знаков, можно до 220, лучше до 160. Оставь главное, остальное — в части отчёта`, `the one-line answer (tldr) is too long: ${tl} characters, up to 220 allowed, better up to 160. Keep the main thing, put the rest in the report parts`));
    // Отчёт уже был — значит, это новый заход. Без фразы «что изменилось» пользователь, вернувшись, не поймёт, что стало иначе.
    // у первого отчёта «что сделал» — это сам итог: так у ответа Claude есть время, и следующие слова пользователя откроют новый заход
    // без --what, но с новым итогом: новый итог и есть «что изменилось» — не отказывать лишним шагом (обход 11.12.2026)
    const tlNew = String(r.tldr ?? '').replace(/\s+/g, ' ').trim();
    // без --what: новый итог, а если итог прежний — слова пользователя в дописке или название новой части
    const what = typeof opt.what === 'string' ? opt.what.replace(/\s+/g, ' ').trim() : !prev || (tlNew && tlNew !== String(prev.tldr ?? '').replace(/\s+/g, ' ').trim()) ? tlNew.slice(0, 200) : addedWhat;
    if (prev && !what) problems.push(Ts('отчёт уже был: скажи одной фразой, что изменилось в этом заходе — --what "Объяснил второй шаг; остальное не менял"', 'a report already exists: say in one phrase what changed in this pass — --what "Explained the second step; did not change the rest"'));
    if (what.length > 200) problems.push(Ts(`--what слишком длинное: ${what.length} знаков, можно до 200`, `--what is too long: ${what.length} characters, up to 200 allowed`));
    // Короткий отчёт — не пожелание, а правило: пользователь читает с экрана и просил «в четыре раза меньше».
    // На виду: ответ (tldr), одна картинка и немного текста. Остальное сворачивается (role: more).
    const wordsOf = (b) => [b.md, b.text, b.note, b.was, b.now, b.why, b.caption, ...(Array.isArray(b.items) ? b.items.map((i) => [i.caption, i.text, i.label, i.note].filter(Boolean).join(' ')) : [])].filter(Boolean).join(' ').length;
    const weigh = (blocks) => {
      const vis = (blocks ?? []).filter((b) => isContentBlock(b) && !b.under);
      return { parts: vis.length, chars: vis.reduce((n, b) => n + wordsOf(b), 0) };
    };
    // Длинный отчёт программа сворачивает сама, а не отказывает: каждый отказ — лишний шаг Claude, который перечитывает
    // весь разговор; в проектах отказ «отчёт длинный» был самым частым и съедал лимиты (обход 11.12.2026).
    // На виду — новое: новый рисунок и сколько влезет нового текста; старое, что не влезло, уходит в «Подробнее» (его текст
    // не меняется). Раньше было наоборот: старые части держали место, и каждая дописка пряталась сама — в пузыре на десять
    // заходов человек не видел ни одного нового кадра («он даже новые ответы не создаёт», проект с роликами, 19.12.2026).
    const folded = [];
    // Отчёт уже был длинным на виду (его приняли с --long): то, что на виду, выбрал автор — дописка его не сворачивает,
    // меряется и сворачивается только новое (журнал 20.12.2026: comment --reply свернул старые пункты пузыря показа).
    const wasLong = (() => {
      const w = weigh(prev?.blocks);
      return w.parts > 3 || w.chars > 700;
    })();
    if (typeof opt.long !== 'string') {
      const PIC = ['art', 'play', 'piece', 'gallery', 'video', 'compare', 'pano', 'image'];
      const vis = (r.blocks ?? []).filter((b) => isContentBlock(b) && !b.under && (!wasLong || !prevById.has(b.id)));
      const fresh = (b) => !prevById.has(b.id);
      let parts = 0;
      let chars = 0;
      const keep = new Set();
      const take = (b) => {
        keep.add(b);
        parts++;
        chars += wordsOf(b);
      };
      // нового на виду нет (ответ сноской, правка вопроса) — место никому не нужно: старое остаётся как было
      if (!vis.some(fresh)) for (const b of vis) take(b);
      const pic = vis.find((b) => fresh(b) && PIC.includes(b.type));
      if (pic) take(pic);
      for (const b of vis) if (fresh(b) && !keep.has(b) && parts < 3 && chars + wordsOf(b) <= 700) take(b);
      // старое на виду остаётся, пока влезает; рисунок старый — только если нового нет
      for (const b of vis) if (!fresh(b) && !keep.has(b) && parts < 3 && chars + wordsOf(b) <= 700 && !(pic && PIC.includes(b.type))) take(b);
      if (!keep.size && vis.length) take(vis[0]);
      if (parts <= 3 && chars <= 700)
        for (const b of vis)
          if (!keep.has(b)) {
            b.role = 'more';
            folded.push(b.id);
          }
    }
    if (folded.length) opt._folded = folded;
    const size = weigh(r.blocks);
    const was = weigh(prev?.blocks);
    const grew = !prev || size.parts > was.parts || size.chars > was.chars;
    const freshW = weigh((r.blocks ?? []).filter((b) => !prevById.has(b.id)));
    // отчёт уже был длинным (принят с --long) — мерится и называется только новое: старое на виду выбрал автор
    const sz = wasLong ? freshW : size;
    if (typeof opt.long !== 'string' && grew && (sz.parts > 3 || sz.chars > 700))
      problems.push(
        Ts(`отчёт длинный: ${wasLong ? 'нового ' : ''}на виду ${sz.parts} ${sz.parts === 1 ? 'часть' : 'частей'} и ${sz.chars} знаков (можно до 3 частей и 700 знаков).\n`, `the report is long: ${wasLong ? 'new ' : ''}${sz.parts} part${sz.parts === 1 ? '' : 's'} and ${sz.chars} characters in view (up to 3 parts and 700 characters allowed).\n`) +
          Ts(`    Пользователь читает с экрана и просил в четыре раза короче. На виду оставь ответ (tldr), один рисунок именно про эту задачу (блок art) и пару фраз.\n`, `    The user reads from the screen and asked for four times shorter. In view keep the answer (tldr), one drawing about exactly this task (an art block) and a couple of sentences.\n`) +
          Ts(`    Остальное сверни: "role": "more". Правда нужно длиннее — --long "почему".`, `    Collapse the rest: "role": "more". If it really must be longer — --long "why".`),
      );
    // длинная сноска — не отказ (пузырь patch-hunt): программа сама делает её свёрнутой частью «Подробнее» сразу за той же частью
    for (const b of r.blocks ?? [])
      if (b.under && typeof opt.long !== 'string' && !prevById.has(b.id) && wordsOf(b) > 500) {
        delete b.under;
        b.role = 'more';
        (opt._folded ??= []).push(b.id);
      }
    // Замечания, которые обход «слушаются ли проекты» ловил после того, как правило уже было (07.12.2026):
    // правило 40 — текст по строкам, а не сплошняком; правило 16 — главная фраза продолжает название, а не повторяет его.
    for (const b of r.blocks ?? [])
      if (b.type === 'text' && prevById.get(b.id)?.md !== b.md && isWall(b.md))
        problems.push(Ts(`блок ${b.id}: текст сплошняком — строка длиннее 600 знаков. Пункты — с новой строки, мысль — коротким абзацем`, `block ${b.id}: a wall of text — a line longer than 600 characters. Items on new lines, one thought per short paragraph`));
    // Итог не сильнее проверки (пузырь honest-done): в 14 отчётах внизу стояло «там не проверял», а наверху — «починил».
    if (typeof r.tldr === 'string' && r.tldr !== prev?.tldr) {
      const why = strongClaimBlock(r.tldr, r.blocks, allBubbles(g).find((x) => x.id === id));
      if (why) problems.push(Ts(`итог говорит больше, чем проверено: ${why}. Убери это слово из итога или проверь там, где человек жаловался`, `the summary claims more than was checked: ${why}. Drop the word or check where the person complained`));
    }
    {
      const t = String(allBubbles(g).find((x) => x.id === id)?.title ?? '').trim().toLowerCase();
      if (t.split(/\s+/).length >= 2 && r.tldr !== prev?.tldr && String(r.tldr ?? '').trim().toLowerCase().startsWith(t))
        problems.push(Ts(`итог (tldr) начинается с названия пузыря — он его продолжает, а не повторяет: на экране они стоят рядом («Название. Фраза»)`, `the summary (tldr) starts with the bubble's title — it continues the title, not repeats it: on screen they stand side by side ("Title. Sentence")`));
    }
    // Доска сравнения сама даёт приближать любое место. Рядом с ней Claude клал ещё сравнения из вырезок той же картинки
    // (лицо, руки) — пользователь: «помойка в виде информации внутри пузыря» (замечание из проекта, 07.12.2026).
    // Поэтому вторая доска в отчёте — только с причиной (другой кадр). Старые отчёты не трогаем — только новые доски.
    const cmps = (r.blocks ?? []).filter((b) => b.type === 'compare');
    const freshCmp = cmps.filter((b) => !prevById.has(b.id));
    if (cmps.length > 1 && freshCmp.length && typeof opt['many-compare'] !== 'string')
      problems.push(
        Ts(
          `блок ${freshCmp.map((b) => b.id).join(', ')}: в отчёте уже есть доска сравнения (${cmps.filter((b) => !freshCmp.includes(b)).map((b) => b.id).join(', ') || cmps[0].id}). Она сама приближает любое место — вырезки той же картинки (лицо, руки) отдельными сравнениями не клади, они только засоряют пузырь. Это правда другой кадр — --many-compare "почему"`,
          `block ${freshCmp.map((b) => b.id).join(', ')}: the report already has a comparison board (${cmps.filter((b) => !freshCmp.includes(b)).map((b) => b.id).join(', ') || cmps[0].id}). It zooms into any spot by itself — do not add crops of the same picture (face, hands) as separate comparisons, they only clutter the bubble. If it really is another shot — --many-compare "why"`,
        ),
      );
    // «ответ крупно» рисуется огромными буквами: абзац в нём занимает весь экран. Старые отчёты не трогаем — только новые части.
    for (const b of r.blocks ?? []) {
      if (b.type !== 'answer' || prevById.has(b.id)) continue;
      const n = String(b.text ?? '').trim().split(/\s+/).filter(Boolean).length;
      // «ответ крупно» — только в отчёте-ответе на вопрос: в других отчётах его ставили наверх вместо заголовка, и отчёты
      // в проектах выглядели по-разному (пользователь, 24.11.2026: «заголовок у тебя чёрный, а там огромный цветной»)
      const form = r.form ?? prev?.form;
      if (form && form !== 'answer') problems.push(Ts(`блок ${b.id}: «ответ крупно» — только в отчёте-ответе на вопрос (form: answer). Здесь form: ${form} — главное скажи фразой tldr, а крупный ответ убери`, `block ${b.id}: the "big answer" block is only for a report that answers a question (form: answer). Here form: ${form} — say the main thing in tldr and remove the big answer`));
      if (n > 8) problems.push(Ts(`блок ${b.id}: «ответ крупно» рисуется очень большими буквами — в text до пяти слов, а здесь ${n}. Оставь в text саму суть, остальное перенеси в note или в обычный блок text`, `block ${b.id}: the "big answer" block is drawn in very big letters — up to five words in text, and here there are ${n}. Keep the point itself in text, move the rest to note or to an ordinary text block`));
    }
    // «проверь сам за минуту» стоит у кнопки «Принять»: это один шаг, а не инструкция
    for (const b of r.blocks ?? []) {
      // вид галереи — один из четырёх; выдуманный раньше принимался молча, и картинки вставали одна под другой
      if (b.type === 'gallery' && b.layout != null && !['hero', 'grid', 'strip', 'float'].includes(b.layout)) problems.push(Ts(`блок ${b.id}: у галереи нет вида «${b.layout}». Есть четыре: hero — одна крупная, grid — сетка, strip — лента в ряд, float — плавают`, `block ${b.id}: a gallery has no layout "${b.layout}". There are four: hero — one big picture, grid — a grid, strip — a row, float — floating`));
      // форма части: неправильно оформленные цифры у закреплённого пузыря роняли весь экран (ночная проверка 27.11) — такое не принимается
      const str = (v) => typeof v === 'string' && v.trim() !== '';
      const LISTS = {
        stats: [Ts('цифр', 'numbers'), (i) => (str(i?.value) || typeof i?.value === 'number') && str(i?.label), Ts('{"value": "12", "label": "что это"}', '{"value": "12", "label": "what it is"}')],
        checklist: [Ts('пунктов', 'items'), (i) => str(i?.text), '{"text": "…", "done": true}'],
        timeline: [Ts('шагов', 'steps'), (i) => str(i?.title), '{"title": "…"}'],
        gallery: [Ts('картинок', 'pictures'), (i) => str(i?.src), Ts('{"src": "файл.jpg"}', '{"src": "file.jpg"}')],
        sources: [Ts('источников', 'sources'), (i) => str(i?.title) && str(i?.url), '{"title": "…", "url": "https://…"}'],
        files: [Ts('файлов', 'files'), (i) => str(i?.path), '{"path": "…", "change": "modified"}'],
      };
      if (LISTS[b.type]) {
        const [word, ok, sample] = LISTS[b.type];
        if (!Array.isArray(b.items) || !b.items.length) problems.push(Ts(`блок ${b.id}: у части «${b.type}» нет списка ${word} — нужен items: [${sample}, …]`, `block ${b.id}: the "${b.type}" part has no list of ${word} — items is needed: [${sample}, …]`));
        else if (!b.items.every(ok)) problems.push(Ts(`блок ${b.id}: в items части «${b.type}» есть неправильный пункт — каждый пишется так: ${sample}`, `block ${b.id}: items of the "${b.type}" part has a wrong entry — each one is written like this: ${sample}`));
      }
      if (b.type === 'stats') for (const i of Array.isArray(b.items) ? b.items : []) if (i?.spark != null && !(Array.isArray(i.spark) && i.spark.every((n) => typeof n === 'number'))) problems.push(Ts(`блок ${b.id}: spark — это список чисел`, `block ${b.id}: spark is a list of numbers`));
      if (b.type === 'table' && !(Array.isArray(b.columns) && b.columns.length && Array.isArray(b.rows) && b.rows.every((r) => Array.isArray(r)))) problems.push(Ts(`блок ${b.id}: у таблицы нужны columns: ["…"] и rows: [["…"], …]`, `block ${b.id}: a table needs columns: ["…"] and rows: [["…"], …]`));
      if (b.type === 'chart' && !(Array.isArray(b.series) && b.series.length && b.series.every((x) => str(x?.label) && typeof x?.value === 'number'))) problems.push(Ts(`блок ${b.id}: у графика нужен series: [{"label": "…", "value": 12}, …]`, `block ${b.id}: a chart needs series: [{"label": "…", "value": 12}, …]`));
      if (b.type === 'diagram' && !(Array.isArray(b.nodes) && Array.isArray(b.edges))) problems.push(Ts(`блок ${b.id}: у схемы нужны nodes и edges списками`, `block ${b.id}: a diagram needs nodes and edges as lists`));
      if (b.type === 'diff' && !(str(b.file) && Array.isArray(b.lines))) problems.push(Ts(`блок ${b.id}: у правки нужны file и lines списком строк`, `block ${b.id}: a diff needs file and lines as a list of strings`));
      if (b.type !== 'checklist' || b.try == null) continue;
      if (typeof b.try !== 'string' || !b.try.trim()) problems.push(Ts(`блок ${b.id}: try — это одна фраза: куда нажать и что увидеть`, `block ${b.id}: try is one phrase: where to press and what to see`));
      else if (b.try.trim().length > 160) problems.push(Ts(`блок ${b.id}: try длинный — ${b.try.trim().length} знаков, можно до 160. Это один шаг: куда нажать и что увидеть`, `block ${b.id}: try is long — ${b.try.trim().length} characters, up to 160 allowed. It is one step: where to press and what to see`));
    }
    const rewrite = typeof opt.rewrite === 'string' ? opt.rewrite.replace(/\s+/g, ' ').trim() : '';
    if (rewrite.length > 200) problems.push(Ts(`--rewrite слишком длинное: ${rewrite.length} знаков, можно до 200`, `--rewrite is too long: ${rewrite.length} characters, up to 200 allowed`));

    // Что стало с каждой частью. Старое, которое пользователь уже читал, молча не меняется: он запомнил отчёт таким.
    const st = read(F.state, {});
    const seenAt = Math.max(0, +new Date(st.seen?.[id] ?? 0) || 0, +new Date(st.acks?.[id] ?? 0) || 0);
    const wasSeen = (p) => seenAt > +new Date(p.changedAt ?? prev.updatedAt);
    const added = [];
    const changed = [];
    const touched = [];
    for (const b of r.blocks ?? []) {
      const p = prevById.get(b.id);
      const keep = (k, v) => (v === undefined ? delete b[k] : (b[k] = v));
      if (!p) {
        b.addedAt = b.changedAt = r.updatedAt;
        delete b.prev;
        if (prev) added.push(b.id);
      } else if (bareBlock(p) === bareBlock(b) || ((opt._folded ?? []).includes(b.id) && bareBlock({ ...p, role: b.role }) === bareBlock(b))) {
        // Свёрнутая самой программой часть — не переписанная: текст тот же, она только ушла в «Подробнее».
        // Раньше ответ на комментарий (comment --reply) отказывал: программа сворачивала старую прочитанную часть и сама же
        // называла это правкой прочитанного (пузырь reply-long, 19.12.2026). Отчёт, принятый с --long, сюда больше не доходит:
        // его старое на виду не сворачивается вовсе (wasLong выше, пузырь report-long-fold).
        keep('addedAt', p.addedAt), keep('changedAt', p.changedAt), keep('prev', p.prev);
      } else {
        keep('addedAt', p.addedAt);
        b.changedAt = r.updatedAt;
        changed.push(b.id);
        if (isContentBlock(p) && wasSeen(p)) {
          const { prev: _old, ...was } = p;
          b.prev = { at: p.changedAt ?? prev.updatedAt, block: was };
          touched.push(p);
        } else keep('prev', p.prev);
      }
    }
    const gone = prevBlocks.filter((p) => !(r.blocks ?? []).some((b) => b.id === p.id));
    const goneSeen = gone.filter((p) => isContentBlock(p) && wasSeen(p));
    const name = (b) => `${b.id}${b.title ? ` «${b.title}»` : ''}`;
    // Новая просьба после отчёта — новый ответ новой частью. Переписать старую часть (даже с --rewrite) и ничего не добавить —
    // значит подменить прошлый ответ: «старые ответы мы не трогаем» (журнал проекта, 09.12.2026)
    if (touched.length && rewrite && !added.length && prev?.updatedAt) {
      const since = +new Date(prev.updatedAt) || 0;
      const saidAfter =
        listFiles(F.messages).some((f) => {
          const m = read(f, null);
          return m && +new Date(m.at) > since && (m.fragments ?? []).some((x) => x.bubbleId === id);
        }) || [read(F.comments, [])].flat().some((c) => c?.bubbleId === id && c.author === 'user' && +new Date(c.at) > since);
      if (saidAfter)
        problems.push(
          Ts(`пользователь написал после прошлого отчёта — это новая просьба, и ответ на неё — новая часть: {"add": [{"after": "…", "ask": "его слова", …}]}. Старую часть ${touched.map(name).join(', ')} не переписывай: прошлый ответ останется, каким он его видел. Исправляешь свою ошибку в старой части — добавь и новую часть, где скажешь, что исправил.`, `the user wrote after the previous report — it is a new request, and the answer is a new part: {"add": [{"after": "…", "ask": "the user's words", …}]}. Do not rewrite the old part ${touched.map(name).join(', ')}: the previous answer stays as the user saw it. Fixing your own mistake in an old part — add a new part too, saying what you fixed.`),
        );
    }
    if ((touched.length || goneSeen.length) && !rewrite)
      problems.push(
        Ts(`пользователь уже читал этот отчёт, а старые части меняются${touched.length ? ` — переписаны: ${touched.map(name).join(', ')}` : ''}${goneSeen.length ? ` — убраны: ${goneSeen.map(name).join(', ')}` : ''}.\n`, `the user has already read this report, and old parts are changing${touched.length ? ` — rewritten: ${touched.map(name).join(', ')}` : ''}${goneSeen.length ? ` — removed: ${goneSeen.map(name).join(', ')}` : ''}.\n`) +
          Ts(`    Старое не трогай: он запомнил отчёт таким и потеряется. Допиши новое на место:\n`, `    Do not touch the old: the user remembers the report this way and will get lost. Add the new where it belongs:\n`) +
          Ts(`    файл без blocks — {"tldr": "…", "add": [{"under": "b2", "ask": "его слова", "type": "text", "md": "…"}, {"after": "b3", "type": "…"}]}\n`, `    a file without blocks — {"tldr": "…", "add": [{"under": "b2", "ask": "the user's words", "type": "text", "md": "…"}, {"after": "b3", "type": "…"}]}\n`) +
          Ts(`    («under» — сноска под частью, «after» — новая часть после неё; имена частей: ${asCmd('screen show')} ${id}).\n`, `    ("under" is a footnote under a part, "after" is a new part after it; the part names: ${asCmd('screen show')} ${id}).\n`) +
          Ts(`    Старое стало неверным — тогда --rewrite "почему переписал": экран покажет причину и сохранит «как было».`, `    If the old became wrong — then --rewrite "why it was rewritten": the screen will show the reason and keep "how it was".`),
      );
    // Новый вопрос «а ещё сделать X?» о деле, которого в задаче нет, рядом с вопросом о самой задаче, пока она не сделана, —
    // это вторая задача в том же пузыре (пузырь one-task-bubble). Не трогаем: предложение после сделанной работы (проверка
    // с галочками — «Выпустить версию?»), список предложений после поиска (вопросов о задаче нет), «Запомнить как правило: …?»
    // и кнопки, которые ставит сама программа (план, скилл, новости, идеи недели). По 441 старому вопросу Экрана задет 1.
    {
      const was = new Set(prevBlocks.filter((x) => x.type === 'needs').flatMap((x) => x.items ?? []).map((q) => q.id));
      const own = /^(q-plan-|q-skill|q-ready|q-iw-|q-cn-)/;
      const same = typeof opt['same-task'] === 'string' ? opt['same-task'].replace(/\s+/g, ' ').trim() : '';
      const bub = allBubbles(g).find((x) => x.id === id);
      const words = bub ? taskWords(bub, r) : [];
      const asks = (r.blocks ?? []).filter((b) => b.type === 'needs').flatMap((b) => b.items ?? []).filter((q) => q?.question && !q.dropped && !own.test(String(q.id)));
      const stray = new Map(asks.map((q) => [q, /^(запомнить как правило|remember as a rule)/i.test(String(q.question).trim()) ? null : strayAsk(q, words)]));
      const worked = (r.blocks ?? []).some((b) => b.type === 'checklist' && (b.items ?? []).some((i) => i?.done));
      const aboutTask = asks.some((q) => !stray.get(q));
      for (const q of worked || !aboutTask ? [] : asks) {
        if (was.has(q.id) || q.sameTask) continue;
        const fresh = stray.get(q);
        if (!fresh) continue;
        if (same) {
          q.sameTask = same;
          continue;
        }
        const qs = String(q.question).replace(/\s+/g, ' ').trim().slice(0, 120);
        problems.push(
          Ts(`вопрос «${qs}» предлагает ещё одно дело: ответ «${(q.options ?? []).find((o) => ASK_EXTRA.test(String(o))) ?? 'нет'}» задачу «${bub?.title ?? id}» не остановит, а о ${fresh.slice(0, 4).join(', ')} пользователь здесь не просил. Это вторая задача в одном пузыре: он ответит здесь, и разговор о ней пойдёт тут же.\n`, `the question "${qs}" offers one more job: the answer "${(q.options ?? []).find((o) => ASK_EXTRA.test(String(o))) ?? 'no'}" does not stop the task "${bub?.title ?? id}", and the user did not ask here about ${fresh.slice(0, 4).join(', ')}. That is a second task in one bubble: the user answers here, and the talk about it goes on here too.\n`) +
            Ts(`    Заведи её своим пузырём: ${asCmd('screen add')} <id> --from ${id} --title "…" --summary "…" --guess "предложил сам", вопрос — в его отчёте, кнопки «Берём / В идеи / Убрать».\n`, `    Give it its own bubble: ${asCmd('screen add')} <id> --from ${id} --title "…" --summary "…" --guess "my own suggestion", the question goes into its report, buttons "Take it / To ideas / Drop".\n`) +
            Ts(`    Без ответа на него эту задачу не сделать — повтори с --same-task "почему".`, `    This task cannot be done without the answer — repeat with --same-task "why".`),
        );
      }
    }
    if (problems.length) fail(Ts('отчёт не записан:\n  ', 'the report is not written:\n  ') + problems.join('\n  '));

    // Журнал заходов: что Claude сделал в ответ на последние слова пользователя и какие части добавились и изменились.
    // Несколько записей подряд без новых слов пользователя — один заход: последняя фраза заменяет прежнюю.
    // У каждого вопроса свой номер (30.11.2026: новый вопрос получил номер старого, уже отвеченного, — отчёт записался,
    // а окошка с кнопками на экране не было: программа сочла вопрос закрытым).
    {
      const qids = (blocks) => (blocks ?? []).filter((x) => x.type === 'needs').flatMap((x) => x.items ?? []).map((q) => q.id);
      const before = qids(prev?.blocks);
      const now = qids(r.blocks);
      const count = (a, x) => a.filter((y) => y === x).length;
      const answered = new Set(loadComments().filter((c) => c.bubbleId === id && c.author === 'user').flatMap(answersOf));
      const clash = [...new Set(now)].filter((x) => count(now, x) > Math.max(1, count(before, x)) || (!before.includes(x) && answered.has(x)));
      if (clash.length) fail(Ts(`отчёт ${id}: номер вопроса уже занят — ${clash.join(', ')}. В этом отчёте такой вопрос уже был (или на него уже ответили), и новый не появится на экране. Дай новому вопросу свой id.`, `report ${id}: the question id is already taken — ${clash.join(', ')}. This report already had such a question (or it was already answered), and the new one will not appear on the screen. Give the new question its own id.`));
    }
    const log = Array.isArray(prev?.log) ? prev.log.slice() : [];
    if (what) {
      const lastSaid = Math.max(
        0,
        ...listFiles(F.messages).map((f) => read(f, null)).filter((m) => m?.fragments?.some((f) => f.bubble === id)).map((m) => +new Date(m.at)),
        ...loadComments().filter((c) => c.bubbleId === id && c.author === 'user').map((c) => +new Date(c.at)),
      );
      const last = log[log.length - 1];
      const same = last && +new Date(last.at) > lastSaid ? last : null;
      const uni = (a, b) => [...new Set([...(a ?? []), ...b])].filter((x) => (r.blocks ?? []).some((bl) => bl.id === x));
      const entry = { at: r.updatedAt, what, changed: uni(same?.changed, changed).filter((x) => !uni(same?.added, added).includes(x)), added: uni(same?.added, added) };
      if (!entry.added.length) delete entry.added;
      if (rewrite || same?.rewrite) entry.rewrite = rewrite || same.rewrite;
      if (same) log[log.length - 1] = entry;
      else log.push(entry);
    }
    // Вопрос про деньги: кнопка Экрана не годится как согласие на трату — охрана Claude Code (авто-режим) видит только слова
    // в чате и откажет платному вызову. Говорим это прямо под вопросом, чтобы человек ответил словом (04.12.2026, журнал проекта).
    for (const b of r.blocks ?? []) if (b.type === 'needs') for (const q of b.items ?? []) {
      if (!q || q.payNote) continue;
      const said = [q.question, ...(q.options ?? [])].filter((v) => typeof v === 'string').join(' ');
      if (!MONEY.test(said)) continue;
      const note = Ts('Это про деньги: ответь словом в главном чате Claude. Кнопку охрана Claude не засчитает как согласие.', 'This is about money: answer in words in the main Claude chat. Claude\'s guard does not count a button as consent.');
      q.hint = q.hint ? `${q.hint} ${note}` : note;
      q.payNote = true;
    }
    // убранное не пропадает: экран покажет, что было и когда убрано
    const dropped = [...(prev?.dropped ?? []), ...goneSeen.map((p) => ({ at: r.updatedAt, block: (({ prev: _p, ...b }) => b)(p) }))].slice(-12);
    write(file, { bubbleId: id, form: r.form, tldr: r.tldr, updatedAt: r.updatedAt, blocks: r.blocks, lastId: max, ...(log.length ? { log } : {}), ...(dropped.length ? { dropped } : {}) });
    const b = g.bubbles.find((x) => x.id === id);
    if (b) {
      b.history.push({ at: r.updatedAt, type: 'report', by: 'claude' });
      b.updatedAt = g.updatedAt = r.updatedAt;
      write(F.graph, g);
    }
    // ответ на его слова записан в отчёт — они прочитаны; ответ на вопрос из «ждёт» ставит пузырь в работу, как раньше --reply
    if (linkTo.length) {
      const cs = loadComments();
      const hit = cs.filter((c) => c.bubbleId === id && c.author === 'user' && linkTo.includes(c.id));
      if (hit.some((c) => !c.read)) {
        hit.forEach((c) => (c.read = true));
        write(F.comments, cs);
      }
      console.log(Ts(`ответ связан с его словами: ${[...new Set(linkTo)].join(', ')} — наведение на них в «Разговоре» подсветит ответ`, `the answer is linked to the user's words: ${[...new Set(linkTo)].join(', ')} — hovering them in the Conversation highlights the answer`));
      if (hit.some((c) => answersOf(c).length)) takeAnswered(id, cs);
    }
    // В отчёт «новой» задачи лёг вопрос с кнопками: от пользователя нужен ответ — статус говорит это сам.
    // Раньше экран писал «следующая в очереди» над окошком с вопросом (пузырь bubble-stress). Готовая с вопросом остаётся готовой:
    // вопрос там — про дальнейшее, рядом «Принять».
    if (b && !b.archived && b.status === 'new' && questions(id, loadComments()).shown.some((q) => !q.later)) {
      resetMsgCache();
      commands.status({ pos: [id, 'waiting'], opt: { note: T('в отчёте вопрос — ждёт твоего ответа', 'the report asks a question — waiting for your answer') } });
    }
    const notes = [];
    if (tl > 160) notes.push(Ts(`итог длинный: ${tl} знаков. Лучше до 160 — его читают с первого взгляда`, `the one-line answer is long: ${tl} characters. Better up to 160 — it is read at first glance`));
    // Подсказки «что чем показывать» (30.11.2026, слова пользователя: проекту «вообще всё равно на эти программы»):
    // программа сама замечает, что материал подан текстом или вразбивку, и называет нужную часть отчёта. Запись не отклоняет.
    {
      const fresh = prev ? r.blocks.filter((b) => added.includes(b.id)) : r.blocks;
      const shown = new Set();
      for (const b of r.blocks) {
        for (const v of [b.src, b.poster, ...(Array.isArray(b.items) ? b.items.flatMap((i) => [i?.src, i?.poster]) : [])]) if (typeof v === 'string') shown.add(path.basename(v).toLowerCase());
      }
      const named = new Set();
      for (const b of fresh) {
        const text = [b.md, b.note, b.text, ...(Array.isArray(b.items) ? b.items.flatMap((i) => [i?.text, i?.note, i?.path]) : [])].filter((v) => typeof v === 'string').join(' ');
        for (const m of text.matchAll(/[^\s"'`«»()<>]+\.(png|jpe?g|webp|gif|mp4|mov|webm|m4a|mp3|wav)\b/gi)) {
          // голое имя без папки, которого нет ни в медиа, ни рядом, — просто слово в тексте («image.png»), а не файл (журнал из проекта, 07.12.2026)
          if (!m[0].includes('/') && !fs.existsSync(path.join(F.media, m[0])) && !fs.existsSync(path.resolve(m[0]))) continue;
          const base = path.basename(m[0]).toLowerCase();
          if (!shown.has(base)) named.add(path.basename(m[0]));
        }
      }
      if (named.size) {
        const list = [...named].slice(0, 4).join(', ');
        const sound = [...named].some((f) => /\.(m4a|mp3|wav)$/i.test(f));
        notes.push(Ts(`в тексте ${named.size === 1 ? 'назван файл' : 'названы файлы'} ${list}, а в отчёте ${named.size === 1 ? 'он не показан' : 'они не показаны'}. Человек путь не откроет: положи файл командой media и покажи частью ${sound ? 'audio (звук), gallery или video' : 'gallery (картинки) или video (ролик)'}`, `the text names the file${named.size === 1 ? '' : 's'} ${list}, but the report does not show ${named.size === 1 ? 'it' : 'them'}. A person will not open a path: put the file in with the media command and show it with ${sound ? 'an audio part (sound), gallery or video' : 'a gallery part (pictures) or video (a clip)'}`));
      }
      const solo = fresh.filter((b) => b.type === 'video' || (b.type === 'gallery' && Array.isArray(b.items) && b.items.length === 1 && b.layout !== 'hero'));
      if (solo.length >= 2) notes.push(Ts(`${solo.length} картинки или ролика стоят отдельными частями. Один кадр в разном качестве или «было и стало» — одной доской compare (у роликов отличается только звук — добавь ей "by": "sound": один плеер, кнопки переключают дорожку); разные варианты — одним gallery с layout "strip"`, `${solo.length} pictures or clips stand as separate parts. One frame in different quality or "before and after" — one compare board (clips that differ only in sound — add "by": "sound": one player, buttons switch the track); different variants — one gallery with layout "strip"`));
      // два ролика на доске, а подписи говорят о звуке — подсказать вид для звука (пузырь compare-by-sound)
      const HEAR = /звук|звуч|голос|озвуч|музык|дорожк|громк|\b(sound|voice|music|audio|track|loud)/i;
      for (const b of fresh)
        if (b.type === 'compare' && !b.by && (b.items ?? []).length > 1 && b.items.every((i) => /\.(mp4|webm|mov|m4v)$/i.test(String(i?.src ?? ''))) && HEAR.test([b.title, b.caption, ...b.items.map((i) => i.label)].join(' ')))
          notes.push(Ts(`блок ${b.id}: похоже, ролики отличаются звуком, а доска откроется шторкой и молча. Картинка одна — добавь "by": "sound": один плеер, звук включён, кнопки переключают дорожку на том же месте`, `block ${b.id}: the clips seem to differ in sound, but the board opens as a silent wipe. If the picture is the same, add "by": "sound": one player, sound on, buttons switch the track at the same place`));
      const ask = fresh.filter((b) => b.type === 'needs').flatMap((b) => (Array.isArray(b.items) ? b.items : [])).map((i) => String(i?.question ?? ''));
      if (!r.blocks.some((b) => b.type === 'tune') && ask.some((q) => /насколько|на сколько|какой (размер|отступ|радиус|цвет)|какая (скорость|громкость|толщина|яркость|прозрачность)|поярче|потемнее|побольше|поменьше|покрупнее/i.test(q))) notes.push(Ts('вопрос про «сколько» или «насколько» удобнее задать образцом с ручками: часть tune — человек подберёт сам и нажмёт «Взять»', 'a question about "how much" is easier to ask with a sample with knobs: a tune part — the person will pick the value and press "Take"'));
    }
    if (opt._formSwitched) notes.push(Ts(`форма по частям отчёта: ${opt._formSwitched}`, `form taken from the report's parts: ${opt._formSwitched}`));
    if (opt._folded?.length) notes.push(Ts(`на виду было длинно — свернул в «Подробнее»: ${opt._folded.join(', ')}. Нужно на виду — --long "почему"`, `too long in view — folded into "More": ${opt._folded.join(', ')}. Must stay in view — --long "why"`));
    console.log(Ts(`отчёт ${id} записан: ${r.blocks.length} блоков${prev ? `, добавлено ${added.length}, изменено ${changed.length}, убрано ${gone.length}` : ''} — ${URL_BASE}/#/b/${id}\n  посмотреть самому, не отмечая «прочитано пользователем»: ${URL_BASE}/?shot=1#/b/${id}${notes.length ? '\n⚠ ' + notes.join('\n⚠ ') : ''}`, `report ${id} written: ${r.blocks.length} block${r.blocks.length === 1 ? '' : 's'}${prev ? `, added ${added.length}, changed ${changed.length}, removed ${gone.length}` : ''} — ${URL_BASE}/#/b/${id}\n  to look at it yourself without marking it "read by the user": ${URL_BASE}/?shot=1#/b/${id}${notes.length ? '\n⚠ ' + notes.join('\n⚠ ') : ''}`));
    showShots(id, r, prev ? [...added, ...changed] : (r.blocks ?? []).map((b) => b.id));
  },

  compact({ opt }) {
    const days = Number(opt.days ?? 14);
    if (!(days >= 0)) fail('--days — число дней');
    const g = loadGraph();
    const arch = loadArchive();
    const limit = Date.now() - days * 864e5;
    // след оборванного сжатия: пузырь и в графе, и в архиве. Верим графу — он полнее.
    const inGraph = new Set(g.bubbles.map((b) => b.id));
    const dup = arch.bubbles.filter((b) => inGraph.has(b.id)).length;
    const byId = new Map(arch.bubbles.filter((b) => !inGraph.has(b.id)).map((b) => [b.id, b]));
    const healed = dup > 0 || byId.size !== arch.bubbles.length;
    arch.bubbles = [...byId.values()];
    // закреплённый пузырь — виджет на экране: он живёт, пока закреплён, даже принятый
    const old = g.bubbles.filter((b) => b.archived && !(b.pinned && b.archived.widget) && +new Date(b.archived.at) < limit);
    if (!old.length) {
      if (healed && !opt.dry) write(F.archive, arch);
      return console.log(`сжимать нечего: на Изнанке нет пузырей старше ${days} дн.${healed ? ' Убрал из архива повторы после оборванного сжатия.' : ''}`);
    }
    if (opt.dry) return console.log(`будет сжато ${old.length}: ${old.map((b) => b.id).join(', ')}`);
    const before = JSON.stringify(g).length;
    for (const b of old) {
      const r = read(path.join(F.reports, `${b.id}.json`), null);
      const h = b.history ?? [];
      // Остаются: начало, последний статус и уход на Изнанку — и всё, где есть слова: записи с заметкой и всё, что сделал сам
      // пользователь (его «Доделать» с причиной читают потом, чтобы понять, что было не так). Раньше оставались три записи,
      // и слова пользователя пропадали безвозвратно (обзор 30.11). Порядок записей сохраняется.
      const must = new Set([h[0], [...h].reverse().find((e) => e.type === 'status'), [...h].reverse().find((e) => e.type === 'archived')].filter(Boolean));
      const keep = h.filter((e) => must.has(e) || e.by === 'user' || (typeof e.note === 'string' && e.note.trim()));
      arch.bubbles.push({ ...b, history: keep, compacted: true, ...(r?.tldr ? { outcome: r.tldr } : {}) });
    }
    const gone = new Set(old.map((b) => b.id));
    g.bubbles = g.bubbles.filter((b) => !gone.has(b.id));
    g.updatedAt = now();
    write(F.archive, arch);
    write(F.graph, g);
    console.log(`сжато ${old.length}: ${old.map((b) => b.id).join(', ')}\ngraph.json: ${before} → ${JSON.stringify(g).length} знаков. Пузыри остались на Изнанке, отчёты на месте; вернуть — screen restore <id>.`);
  },

  check({ opt } = { opt: {} }) {
    const v = validate();
    // Раньше проверка каждый раз печатала строку на каждое сообщение за всю историю — сотни строк, и все попадали в память чата.
    // Теперь по умолчанию — только свежие сообщения, разобранные не целиком; весь список — check --all.
    if (opt.all) v.stats.messages.forEach((m) => console.log(`  ${m}`));
    else {
      const loose = v.stats.messages.slice(-5).filter((m) => Number(/~(\d+)%/.exec(m)?.[1] ?? 100) < 90);
      loose.forEach((m) => console.log(Ts(`  разобрано не целиком: ${m}`, `  not fully sorted: ${m}`)));
    }
    console.log(Ts(`  сообщений: ${v.stats.messages.length}, пузырей: ${v.stats.bubbles}, отчётов: ${v.stats.reports}, фрагментов: ${v.stats.fragments}, комментариев: ${v.stats.comments}`, `  messages: ${v.stats.messages.length}, bubbles: ${v.stats.bubbles}, reports: ${v.stats.reports}, fragments: ${v.stats.fragments}, comments: ${v.stats.comments}`));
    if (v.unread.length) {
      console.log(Ts(`\nНепрочитанные комментарии (${v.unread.length}):`, `\nUnread comments (${v.unread.length}):`));
      v.unread.forEach((c) => console.log(commentLine(c)));
    }
    if (v.warn.length) {
      console.log(Ts(`\nЗамечания (${v.warn.length}):`, `\nRemarks (${v.warn.length}):`));
      // проверка идёт после каждой записи, и все старые замечания каждый раз попадали в память разговора (ek-budget, 12.12.2026):
      // видны три свежих, остальное — check --all
      const shown = opt.all ? v.warn : v.warn.slice(-3);
      shown.forEach((w) => console.log(`  · ${w}`));
      if (shown.length < v.warn.length) console.log(Ts(`  … ещё ${v.warn.length - shown.length} — screen check --all`, `  … ${v.warn.length - shown.length} more — screen check --all`));
    }
    if (v.problems.length) {
      console.error(Ts(`\nОшибки (${v.problems.length}):`, `\nErrors (${v.problems.length}):`));
      v.problems.forEach((p) => console.error(`  ✗ ${p}`));
      process.exit(1);
    }
    console.log(Ts('\nДанные в порядке.', '\nThe data is in order.'));
  },
};
