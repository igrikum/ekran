/**
 * Пути: корень программы, папка данных и её файлы, полка версий. Нижний модуль: ничего не берёт из соседних, поэтому его значения готовы раньше всех.
 * Часть screen.mjs (разрезан 20.12.2026, шаг 6 главного ремонта): точка входа — screen/tools/screen.mjs.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
/** Второй экран (другой проект) живёт в своей папке: SCREEN_DATA=screen/workspaces/<имя>. Без переменной — основной экран. */
const DATA = process.env.SCREEN_DATA ? path.resolve(ROOT, process.env.SCREEN_DATA) : path.join(ROOT, 'screen', 'data');
const F = {
  graph: path.join(DATA, 'graph.json'),
  archive: path.join(DATA, 'archive.json'),
  comments: path.join(DATA, 'comments.json'),
  settings: path.join(DATA, 'settings.json'),
  state: path.join(DATA, 'state.json'),
  messages: path.join(DATA, 'messages'),
  reports: path.join(DATA, 'reports'),
  media: path.join(DATA, 'media'),
  mediaFrom: path.join(DATA, 'media', '.from.json'),
  /** Кто из помощников Claude сейчас работает и над каким пузырём. Пишут хуки; в копии не входит. */
  helpers: path.join(DATA, 'attached.helpers.json'),
  /** Сторож: программа, которая ждёт действий пользователя на экране и будит чат. Здесь её номер процесса и что уже показано. */
  watch: path.join(DATA, 'attached.watch.json'),
  /** Когда программа в последний раз перепроверяла себя и чем это кончилось. */
  health: path.join(DATA, 'attached.health.json'),
  /** Перепроверка идёт прямо сейчас: номер её процесса. Вторая рядом не запускается. */
  checking: path.join(DATA, 'attached.checking.json'),
  /** Что Claude делает прямо сейчас: одна строка от главного чата и по строке от каждого помощника. Пишут хуки; в копии не входит. */
  now: path.join(DATA, 'attached.now.json'),
  /** Отдельные чаты (sub-chats): какой чат ведёт какой пузырь. На экране — как помощник: значок и своя строка. */
  chats: path.join(DATA, 'attached.chats.json'),
  // отдельные чаты, которые запустил главный чат (номер чата в приложении ↔ пузырь): уходят в архив, когда пузырь принят
  sidechats: path.join(DATA, 'attached.sidechats.json'),
  // отдельные чаты, которые отпустили свой пузырь (chat off): главным они не становятся — не будят очередь и не сторожат (13.12.2026)
  retired: path.join(DATA, 'attached.retired.json'),
  /** Чат ждёт разрешения (perm-notice): пишет хук Notification, снимает следующее действие или конец хода. */
  perm: path.join(DATA, 'attached.perm.json'),
  /** Сколько лимитов Claude берёт сам Экран: итог последнего подсчёта по журналам разговоров (screen limits). Только этот компьютер. */
  limits: path.join(DATA, 'attached.limits.json'),
  /** Ход оборвался на лимите Claude (пузырь find-limit-forecast): по чату — до какого времени ждём и над какой задачей. Пишет хук StopFailure. */
  pause: path.join(DATA, 'attached.pause.json'),
  /** Внешние генерации (Higgsfield, fal, Venice…), которые чат запустил и ещё не проверил (пузырь ext-jobs). */
  jobs: path.join(DATA, 'attached.jobs.json'),
  lastWork: path.join(DATA, 'attached.lastwork.json'),
  /** Уход за идеями (решение 293): когда старели и когда была карточка недели, какие идеи в ней были, какие пары «не повтор». */
  ideas: path.join(DATA, 'attached.ideas.json'),
  /** Подсказка на каждое сообщение: какие повторяющиеся куски и на каком сообщении она показала в последний раз (ревизия 02.12.2026). */
  pulse: path.join(DATA, 'attached.pulse.json'),
  /** Что нового в Claude (решение 332): версии Claude на этом Mac при прошлой проверке, когда проверяли, открытый пузырь и предложения. Только этот компьютер. */
  news: path.join(DATA, 'attached.claude-news.json'),
  /** Сколько раз Claude Code сжимал каждый разговор (хук SessionStart с source=compact): много сжатий — пора новый чат. */
  compacts: path.join(DATA, 'attached.compacts.json'),
};
/** Адрес экрана в подсказках: у второго экрана свой порт (SCREEN_PORT). */
const URL_BASE = `http://localhost:${process.env.SCREEN_PORT || 5199}`;
/* ───────────── полка версий ─────────────
   Подключённый проект работает не из рабочей папки Экрана, а из копии программы «с полки» (~/.ekran/releases/vN).
   Рабочую папку можно править сколько угодно: проект увидит новое только после команды update. */
const RELEASES = process.env.SCREEN_RELEASES ? path.resolve(process.env.SCREEN_RELEASES) : path.join(process.env.HOME ?? ROOT, '.ekran', 'releases');
/** Список подключённых экранов — чтобы обновить все проекты одной командой. Лежит рядом с полкой. */
const REGISTRY = path.join(path.dirname(RELEASES), 'screens.json');
/** Правила пользователя — его замечания, ставшие правилами. Один список на все проекты: его читает любой чат с Экраном. */
const RULES = path.join(path.dirname(RELEASES), 'rules.json');
// Общий ящик замечаний о самой программе: в него пишут чаты всех проектов, читает рабочая папка Экрана.
const FEEDBACK = path.join(path.dirname(RELEASES), 'feedback.jsonl');
/** Какая папка данных забирает общий ящик: первая забравшая записывает себя сюда. Иначе пробная копия программы (git-копия
    на столе, проба Codex 01.12.2026) тоже считала себя рабочей папкой и уносила к себе чужие замечания. */
const FEEDBACK_HOME = path.join(path.dirname(RELEASES), 'feedback-home.txt');
const RULES_BUBBLE = 'my-rules';
/** Не null, если эта программа сама запущена с полки. */
const HERE = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, 'release.json'), 'utf8'));
  } catch {
    return null;
  }
})();
/** Сам главный файл: им программа запускает себя заново (раньше — fileURLToPath(import.meta.url) в screen.mjs). */
const SELF = fileURLToPath(new URL('../screen.mjs', import.meta.url));

export {
  ROOT,
  DATA,
  F,
  URL_BASE,
  RELEASES,
  REGISTRY,
  RULES,
  FEEDBACK,
  FEEDBACK_HOME,
  RULES_BUBBLE,
  HERE,
  SELF,
};
