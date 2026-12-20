/**
 * Первый запуск и справка: README для друга, уроки, текст help.
 * Часть screen.mjs (разрезан 20.12.2026, шаг 6 главного ремонта): точка входа — screen/tools/screen.mjs.
 */
import fs from 'node:fs';
import path from 'node:path';
import { F } from './paths.mjs';
import { now, screenLang, Ts, write } from './core.mjs';
import { BACK, listFiles, loadComments } from './graph.mjs';

/** Записка для человека, которому отдали архив. Лежит в корне папки. */
const FRIEND_README = `# Экран Claude

Второй экран для чата с Claude. Каждая твоя просьба становится пузырём на карте, а внутри лежит ответ. Ничего не теряется в ленте чата: видно, что сделано, что в работе и где Claude ждёт твоего решения.

## Как запустить

1. Распакуй архив. Папку \`ekran-claude\` положи, куда удобно.
2. Открой приложение Claude, вкладку Code, и выбери эту папку как проект. Claude спросит, доверяешь ли ты папке, — согласись: в ней лежат правила, по которым он ведёт экран.
3. Напиши в чате: **«Запусти экран»**.

Claude сам поставит всё нужное и откроет экран рядом с чатом. На экране будут три коротких урока. Начни с пузыря «Начни с меня» — на всё уйдёт пара минут.

## Что нужно

- Приложение Claude с вкладкой Code. Подойдёт и Claude Code в терминале: тогда экран откроется в браузере по адресу http://localhost:5199.
- Node.js версии 20 или новее. Если его нет, Claude подскажет, как поставить.

## Как обновиться

Пришёл новый архив — положи его в папку экрана и напиши в чате: **«Обновись»**. Claude сам заменит программу и перезапустит экран. Твои задачи и отчёты останутся.

## Если что-то не так

Напиши в чате «экран не открылся» — Claude проверит сам.

## Что где лежит

Твои задачи и отчёты хранятся в папке \`screen/data\` на твоём компьютере. Программа никуда их не отправляет.
`;

/** Основной экран ещё не создан: программу только что распаковали. */
const hasAnyData = () => fs.existsSync(F.comments) || fs.existsSync(F.archive) || listFiles(F.messages).length > 0 || listFiles(F.reports).length > 0;
const isFirstRun = () => !process.env.SCREEN_DATA && !fs.existsSync(F.graph) && !hasAnyData();
/** Пропал только главный файл, а остальное на месте. Это не «первый запуск»: создавать экран заново нельзя — сотрётся остальное. */
const graphLost = () => !fs.existsSync(F.graph) && hasAnyData();
const LOST = () => Ts(`Пропал главный файл экрана (graph.json), а комментарии, сообщения и отчёты на месте. Ничего не создавай заново — это сотрёт остальное. ${BACK()}`, `The main file of the screen (graph.json) is missing, while the comments, messages and reports are in place. Do not create anything anew — that would erase the rest. ${BACK()}`);

function firstRunText() {
  // Данных ещё нет, язык экрана неизвестен: сначала по-английски, ниже — прежний русский текст
  return [
    'EKRAN — FIRST RUN. The program was just unpacked; there is no screen data yet.',
    'Do it yourself, step by step, without questioning the user:',
    '1) no node_modules folder → npm install. Node.js 20 or newer is required; if node is not found, help install it from https://nodejs.org and go on;',
    '2) node screen/tools/screen.mjs start --lang en (if the person writes to you in Russian — --lang ru: the screen, the topics and the lessons will be in Russian) — it creates an empty screen and three lesson bubbles;',
    '3) open the screen: in the Claude app — the preview panel, configuration "ekran" from .claude/launch.json; in a terminal — npm run dev and the address http://localhost:5199;',
    '4) tell the user in two or three lines: the screen is open, it has three short lessons, start with the big bubble "Start with me". Do not retell the lessons — they explain themselves.',
    'The rules for working with the screen are in CLAUDE.md.',
    '',
    'ЭКРАН CLAUDE — ПЕРВЫЙ ЗАПУСК. Программу только что распаковали, данных экрана ещё нет.',
    'Сделай сам, по шагам, не расспрашивая пользователя:',
    '1) нет папки node_modules → npm install. Нужен Node.js 20 или новее; если node не найден — помоги поставить его с https://nodejs.org и продолжай;',
    '2) node screen/tools/screen.mjs start --lang ru (человек пишет тебе не по-русски — --lang en: экран, темы и уроки будут на английском) — создаст пустой экран и три пузыря-урока;',
    '3) открой экран: в приложении Claude — панель предпросмотра, конфигурация «ekran» из .claude/launch.json; в терминале — npm run dev и адрес http://localhost:5199;',
    '4) скажи пользователю в двух-трёх строках: экран открыт, на нём три коротких урока, начать с большого пузыря «Начни с меня». Сами уроки не пересказывай — они объясняют себя сами.',
    'Правила работы с экраном — в CLAUDE.md.',
  ].join('\n');
}

/**
 * Обучение — это три обычных пузыря. Пользователь учится тем, что делает: открывает, принимает, отвечает, говорит в чате.
 * Отдельного режима и подсказок поверх экрана нет: всё, что есть в уроке, есть и в настоящей задаче.
 */
const LESSONS = [
  {
    id: 'lesson-1',
    title: 'Начни с меня',
    summary: 'Первый урок из трёх: что такое пузырь. Полминуты.',
    weight: 5,
    status: 'done',
    note: 'Это урок. Нажми «Принять» и открой следующий — «Тут нужен твой ответ»',
    report: {
      form: 'answer',
      tldr: 'Это пузырь. Каждая твоя просьба в чате становится таким пузырём, а внутри лежит мой ответ.',
      blocks: [
        { type: 'answer', role: 'answer', text: 'Привет. Это пузырь', note: 'Попросил что-то в чате — на экране появился пузырь. Открыл его — увидел, что получилось.' },
        { type: 'text', role: 'steps', title: 'Что здесь где', md: '1. **Сверху** — что ты просил и что вышло.\n2. **Справа** — наш разговор по этой задаче и поле, чтобы написать мне.\n3. **Кнопка «Принять»** — справа внизу. Работа принята, пузырь уходит с экрана.' },
      ],
    },
  },
  {
    id: 'lesson-2',
    title: 'Тут нужен твой ответ',
    summary: 'Второй урок: как я спрашиваю и как мне отвечать.',
    weight: 3,
    status: 'waiting',
    needs: 'Выбрать любой вариант справа',
    report: {
      form: 'choice',
      tldr: 'Когда мне нужно твоё решение, пузырь ждёт тебя. Вопрос и кнопки с вариантами — справа.',
      blocks: [
        { type: 'text', role: 'note', title: 'Как это работает', md: 'Я не решаю за тебя. Есть развилка — спрашиваю и жду. Ты отвечаешь кнопкой или своими словами в поле справа.' },
        { type: 'needs', items: [{ id: 'q-lesson', question: 'Как тебе удобнее мне отвечать?', hint: 'Это учебный вопрос. Нажми любой вариант — ничего не сломается.', options: ['Кнопками', 'Своими словами', 'И так, и так'] }] },
        { type: 'text', role: 'note', title: 'Что будет дальше', md: 'Нажал — ход переходит ко мне. Я увижу ответ, когда ты напишешь что-нибудь в чате, например «привет». И отвечу прямо здесь, под этим текстом.' },
      ],
    },
  },
  {
    id: 'lesson-3',
    title: 'Твоя первая просьба',
    summary: 'Третий урок: экран заполняешь не ты, а я.',
    weight: 3,
    status: 'waiting',
    needs: 'Сказать в чате, что тебе нужно',
    report: {
      form: 'process',
      tldr: 'Экран заполняю я. Ты просто говоришь в чате, что нужно, — пузыри появляются сами.',
      blocks: [
        { type: 'text', role: 'steps', title: 'Попробуй', md: '1. Вернись в чат.\n2. Скажи или напиши любую просьбу. Например: «придумай название для моего проекта».\n3. Посмотри на экран: появится новый пузырь, а в нём — ответ.' },
        { type: 'text', role: 'note', title: 'Это всё', md: 'Учить больше нечему. Клавиша **?** покажет подсказки по кнопкам и жестам. Что-то неудобно — скажи мне, я подстрою экран под тебя. Надоели уроки — скажи мне «убери обучение».' },
      ],
    },
  },
];
/** Те же три урока по-английски: для экрана, который создан с языком en (screen start --lang en). Номера и устройство те же. */
const LESSONS_EN = [
  {
    id: 'lesson-1',
    title: 'Start with me',
    summary: 'Lesson one of three: what a bubble is. Half a minute.',
    weight: 5,
    status: 'done',
    note: 'This is a lesson. Press “Accept” and open the next one — “Your answer is needed”',
    report: {
      form: 'answer',
      tldr: 'This is a bubble. Every request you make in the chat becomes a bubble like this, with my answer inside.',
      blocks: [
        { type: 'answer', role: 'answer', text: 'Hi. This is a bubble', note: 'You ask for something in the chat — a bubble appears on the screen. You open it — you see what came out.' },
        { type: 'text', role: 'steps', title: 'What is where', md: '1. **At the top** — what you asked for and what came out.\n2. **On the right** — our conversation about this task and a field to write to me.\n3. **The “Accept” button** — bottom right. The work is accepted and the bubble leaves the screen.' },
      ],
    },
  },
  {
    id: 'lesson-2',
    title: 'Your answer is needed',
    summary: 'Lesson two: how I ask and how to answer me.',
    weight: 3,
    status: 'waiting',
    needs: 'Pick any option on the right',
    report: {
      form: 'choice',
      tldr: 'When I need your decision, the bubble waits for you. The question and the buttons are on the right.',
      blocks: [
        { type: 'text', role: 'note', title: 'How it works', md: 'I do not decide for you. When there is a fork, I ask and wait. You answer with a button or in your own words in the field on the right.' },
        { type: 'needs', items: [{ id: 'q-lesson', question: 'How would you rather answer me?', hint: 'This is a practice question. Press any option — nothing will break.', options: ['With buttons', 'In my own words', 'Both'] }] },
        { type: 'text', role: 'note', title: 'What happens next', md: 'Once you press, it is my move. I will see your answer when you write anything in the chat, for example “hi”. And I will reply right here, under this text.' },
      ],
    },
  },
  {
    id: 'lesson-3',
    title: 'Your first request',
    summary: 'Lesson three: you do not fill the screen — I do.',
    weight: 3,
    status: 'waiting',
    needs: 'Tell me in the chat what you need',
    report: {
      form: 'process',
      tldr: 'I fill the screen. You just say in the chat what you need — the bubbles appear by themselves.',
      blocks: [
        { type: 'text', role: 'steps', title: 'Try it', md: '1. Go back to the chat.\n2. Say or type any request. For example: “come up with a name for my project”.\n3. Look at the screen: a new bubble will appear, with the answer inside.' },
        { type: 'text', role: 'note', title: 'That is all', md: 'There is nothing more to learn. The **?** key shows hints for buttons and gestures. If something is inconvenient, tell me and I will adjust the screen for you. Tired of the lessons? Tell me “remove the tutorial”.' },
      ],
    },
  },
];
/**
 * Справка по частям (ek-budget, 12.12.2026): вся справка — 20 тысяч знаков, а Claude звал её, чтобы найти одну команду
 * (help | grep …), — 34 раза за неделю, и каждый раз она оставалась в памяти разговора.
 * help — названия команд по разделам; help <команда или слово> — только строки про неё; help all — всё.
 */
function helpText(full, arg) {
  if (arg === 'all') return full;
  const lines = full.split('\n');
  const nameOf = (l) => l.slice(2).split(/[\s|,[]/)[0];
  if (arg) {
    const word = String(arg).toLowerCase();
    const out = [];
    let take = false;
    for (const l of lines) {
      if (/^ {2}\S/.test(l)) take = nameOf(l) === arg || (word.length > 2 && l.toLowerCase().includes(word));
      else if (!/^ {3,}\S/.test(l)) take = false;
      if (take || (/^ {3,}\S/.test(l) && word.length > 2 && l.toLowerCase().includes(word))) out.push(l);
    }
    return out.length ? out.join('\n') : Ts(`в справке нет «${arg}». Названия команд: screen help; вся справка: screen help all`, `"${arg}" is not in the help. Command names: screen help; the whole help: screen help all`);
  }
  const out = [lines[0], ''];
  let sec = null;
  let names = [];
  const flush = () => sec && out.push(`${sec}: ${[...new Set(names)].join(' ')}`);
  for (const l of lines.slice(1)) {
    if (/^\S/.test(l)) {
      flush();
      sec = l.trim();
      names = [];
    } else if (/^ {2}\S/.test(l)) names.push(nameOf(l));
  }
  flush();
  out.push('', Ts('Подробно: screen help <команда> или слово (help отчёт); вся справка — screen help all', 'Details: screen help <command> or a word (help report); the whole help — screen help all'));
  return out.join('\n');
}

/** Положить уроки на экран. Пройденные и убранные раньше уроки начинаются заново. */
function putLessons(g, lang = screenLang()) {
  const LESSONS_ = lang === 'en' ? LESSONS_EN : LESSONS;
  const at = now();
  const cat = g.categories.find((c) => c.id === 'ops')?.id ?? g.categories[0].id;
  const ids = LESSONS.map((l) => l.id);
  g.bubbles = g.bubbles.filter((b) => !ids.includes(b.id));
  g.links = g.links.filter((l) => !ids.includes(l.from) && !ids.includes(l.to));
  if (fs.existsSync(F.comments)) write(F.comments, loadComments().filter((c) => !ids.includes(c.bubbleId)));
  LESSONS_.forEach((l, i) => {
    const b = { id: l.id, title: l.title, summary: l.summary, category: cat, status: l.status, weight: l.weight, lesson: i + 1, createdAt: at, updatedAt: at };
    if (l.needs) b.needs = l.needs;
    b.history = [{ at, type: 'created', by: 'claude' }, { at, type: 'status', from: 'new', to: l.status, by: 'claude', ...(l.note ? { note: l.note } : {}) }, { at, type: 'report', by: 'claude' }];
    g.bubbles.push(b);
    const blocks = l.report.blocks.map((bl, k) => ({ id: `b${k + 1}`, ...bl, addedAt: at, changedAt: at }));
    write(path.join(F.reports, `${l.id}.json`), { bubbleId: l.id, form: l.report.form, tldr: l.report.tldr, updatedAt: at, blocks, lastId: blocks.length, log: [{ at, what: l.report.tldr, changed: [] }] });
    if (i) g.links.push({ from: LESSONS[i - 1].id, to: l.id, kind: 'related' });
  });
  g.updatedAt = at;
}

/** Пока уроки на экране — напоминание, как на них отвечать. Чтобы обучение работало само, а не по памяти Claude. */
function lessonHint(g) {
  const live = (g?.bubbles ?? []).filter((b) => b.lesson && !b.archived);
  if (!live.length) return '';
  const has = (n) => live.some((b) => b.lesson === n);
  return [
    Ts(`ОБУЧЕНИЕ на экране: ${live.map((b) => `${b.id} «${b.title}»`).join(', ')}. Уроки объясняют себя сами — в чате их не пересказывай.`, `TUTORIAL on the screen: ${live.map((b) => `${b.id} "${b.title}"`).join(', ')}. The lessons explain themselves — do not retell them in the chat.`),
    ...(has(2) ? [Ts('  Пользователь выбрал вариант в lesson-2 → допиши сноску и закрой урок: screen report lesson-2 - --what "Ответил на твой выбор" с JSON {"add":[{"under":"b3","ask":"<его ответ>","to":"<id его ответа>","type":"text","md":"Вижу твой ответ. Так я и узнаю о твоих решениях: ты отвечаешь на экране, я читаю это при твоём следующем сообщении. Теперь нажми «Принять»."}]} (to помечает его ответ прочитанным); затем screen status lesson-2 done --note "Урок пройден".', `  The user picked an option in lesson-2 → add a footnote and close the lesson: screen report lesson-2 - --what "Answered your choice" with JSON {"add":[{"under":"b3","ask":"<the user's answer>","to":"<id of the user's answer>","type":"text","md":"I see your answer. This is how I learn about your decisions: you answer on the screen, and I read it at your next message. Now press “Accept”."}]} (to marks the answer as read); then screen status lesson-2 done --note "Lesson done".`)] : []),
    ...(has(3) ? [Ts('  Пришла первая настоящая просьба → заведи для неё пузырь как обычно, а урок убери: screen archive lesson-3 --reason "Урок пройден: первая просьба сказана".', '  The first real request came → create a bubble for it as usual, and remove the lesson: screen archive lesson-3 --reason "Lesson done: the first request was made".')] : []),
    Ts('  «Убери обучение» → screen tutorial --remove. «Покажи обучение ещё раз» → screen tutorial.', '  "Remove the tutorial" → screen tutorial --remove. "Show the tutorial again" → screen tutorial.'),
  ].join('\n');
}
export {
  FRIEND_README,
  hasAnyData,
  isFirstRun,
  graphLost,
  LOST,
  firstRunText,
  LESSONS,
  LESSONS_EN,
  helpText,
  putLessons,
  lessonHint,
};
