/** Схема данных Экрана Claude. Подробности и пример — docs/data-schema.md */

/** idea — записано, но делать ещё не решили (лежит на странице идей, не на графе). Остальные — стадии задачи. */
export type Status = 'idea' | 'new' | 'working' | 'waiting' | 'done' | 'blocked';
export const STATUSES: Status[] = ['idea', 'new', 'working', 'waiting', 'done', 'blocked'];

export interface Category {
  id: string;
  title: string;
  /** Английское название — для интерфейса на английском. */
  titleEn?: string;
  /** Оттенок в OKLCH (0–360). Светлота и насыщенность задаются темой. */
  hue: number;
  /** Подкатегории таксономии. */
  sub: string[];
  /** Чему соответствует в публичных классификациях (для справки). */
  maps?: string;
}

export type HistoryType = 'created' | 'status' | 'report' | 'note' | 'comment' | 'archived' | 'restored';

export interface HistoryEvent {
  at: string;
  type: HistoryType;
  from?: Status;
  to?: Status;
  note?: string;
  /** Кто сделал: пользователь, Claude или сама программа (перепроверка). */
  by?: 'user' | 'claude' | 'screen';
}

/** Тема проекта: о чём задачи. Даёт пузырю место и цвет на графе. */
export interface Topic {
  id: string;
  title: string;
  titleEn?: string;
  /** Оттенок в OKLCH (0–360). */
  hue: number;
  /** Одна строка: что сюда ложится. */
  about?: string;
  /** Место группы на графе: пользователь поставил её сам. */
  pos?: { x: number; y: number };
}

export interface Bubble {
  id: string;
  /** До ~6 слов. */
  title: string;
  /** Одна строка: что это за обращение. */
  summary: string;
  /** Вид работы (разработка, дизайн…). Пока в проекте нет тем, по нему пузыри делятся на группы. */
  category: string;
  /** Тема проекта — о чём задача. Ровно одна. */
  topic?: string;
  sub?: string;
  status: Status;
  /** Масштаб задачи 1–5 — от него зависит размер пузыря. */
  weight: 1 | 2 | 3 | 4 | 5;
  createdAt: string;
  updatedAt: string;
  /** Короткая цитата исходного запроса — показывается в шапке отчёта. */
  quote?: string;
  /** Что нужно от пользователя (если статус waiting / blocked). */
  needs?: string;
  /** «Ждёт тебя» без кнопок — осознанно: почему (screen status … waiting --no-buttons "почему"). */
  noButtons?: string;
  /** Чей ход держит задачу «в работе» (номер чата): конец хода другого чата её не сбрасывает, пока по ней есть движение (решение 351). */
  workSid?: string;
  /** «Новая» с заметкой Claude — ждёт внешнего (очередь генерации, лимит сервиса): чего, когда, какой чат (пузырь side-chat-many). Сторож такую не зовёт «бери». */
  waitsFor?: { why: string; at: string; sid?: string };
  /** Человек остановил задачу («стоп», пауза цели): сама не берётся, сторож не будит, пока её не вернут в работу (пузырь logic-audit). */
  stopped?: { at: string; why: string };
  pinned?: boolean;
  /** Куда человек перетащил виджет: левый верхний угол в долях экрана. Нет — виджет стоит в колонке слева. */
  pinAt?: { x: number; y: number };
  /** «Разбить на части» (hold-split): когда попросили. Пузырь кипит, пока Claude не разобьёт и пока части в работе. */
  splitAsk?: string;
  /** Напоминание (решение 230): когда, кому, повтор. Срабатывает сервер экрана, пока он запущен. */
  remind?: {
    at: string;
    who: 'me' | 'claude';
    every?: 'day' | 'weekdays' | 'week' | 'month';
    note?: string;
    setAt?: string;
    /** «Спрятать до…» (find-snooze): вернуть раньше срока, если по пузырю новое от Claude — отчёт, разговор, статус. */
    news?: boolean;
    /** С какой минуты считать новое у повторяющегося: после прошлого раннего возврата. Нет — с setAt. */
    newsFrom?: string;
  };
  /** Срок (решение 248): дата, к которой надо успеть. Задачу не прячет: на пузыре плашка «⚑ через 3 дн. / завтра / просрочено». */
  due?: string;
  /** Памятка (решение 330): какой скилл плагина из Superpowers ведёт задачу и на каком он шаге (screen memo). */
  memo?: { name: string; step?: number; of?: number; at?: string };
  /** Напоминание тебе сработало: пузырь золотой, пока не «Готово» или «Отложить». before — какой был статус. */
  reminded?: { at: string; note?: string; before?: Status; needsBefore?: string; /** Вернулся раньше срока (find-snooze) — что нового: отчёт, ответ в разговоре, статус. Слова — на языке экрана. */ early?: 'report' | 'reply' | 'status'; news?: boolean };
  /** Шаг цели (решение 239): id пузыря-цели. Шаги идут цепочкой depends; в очередь встают, пока автопилот цели включён. */
  goal?: string;
  /** Номер шага в цели (решение 257): порядок «что за чем». Нет — берётся из хвоста id («goal-3»). */
  step?: number;
  /** Пузырь-цель с автопилотом: on — шаги идут сами; limit — сколько шагов без вопроса; ran — сколько прошло с запуска. */
  autopilot?: { on: boolean; limit?: number; ran?: number; at?: string; finished?: string };
  /** Демо-данные, а не реальная задача. */
  demo?: boolean;
  /** Задача никому не мешает: не правит общие файлы и ничего не ждёт. Её можно делать рядом с другими — отдать помощнику. */
  parallel?: boolean;
  /** Программа сама нашла поломку (screen selfcheck) и завела этот пузырь. На графе он красный. */
  alarm?: boolean;
  /** Жалоба пришла из проекта (пузырь honest-done): «готово» здесь — «починено здесь» (state here), пока в каждом проекте
   *  жалобы не проверено после выпуска (screen reached) — тогда «дошло до тебя» (yours). held — неделю спустя: держится ли. */
  reach?: {
    state: 'here' | 'yours';
    projects: string[];
    at: string;
    seen?: { project: string; version: string; what: string; at: string }[];
    held?: { at: string; ok: boolean; msg?: string; bubble?: string };
  };
  /** Пузырь-урок из обучения: номер урока. Кладёт команда screen tutorial. */
  lesson?: number;
  /** widget — пузырь был закреплён, когда уходил с графа (или закреплён уже там): его виджет остаётся на экране */
  archived?: { at: string; reason?: string; by?: 'user' | 'claude'; widget?: boolean };
  /** Пузырь сжат командой `screen compact`: лежит в archive.json, история укорочена. */
  compacted?: boolean;
  /** Итог одной фразой — сохраняется при сжатии. */
  outcome?: string;
  history: HistoryEvent[];
}

/** depends — «ждёт»; continues — «продолжение»: от новой задачи к той, из которой она выросла. part и related — старые виды, в проекте с темами их нет. */
export type LinkKind = 'depends' | 'continues' | 'part' | 'related';

export interface Link {
  from: string;
  to: string;
  /** depends: from не закрыть без to · part: from — часть to · related: родственные. */
  kind: LinkKind;
  /** Связь Claude додумал сам. */
  guess?: boolean | string;
  disputed?: boolean;
}

export interface Graph {
  version: number;
  project: { name: string; description?: string };
  updatedAt: string;
  focus?: { id: string; at: string } | null;
  /** Порядок, в котором Claude возьмёт новые задачи, если он задан явно (screen queue). Остальные встают следом по весу. */
  queue?: string[];
  /** Свой порядок карточек в колонках канбана и разделах списка (перенос мышью, screen order). Очередь — в queue. */
  order?: Partial<Record<'working' | 'waiting' | 'done', string[]>>;
  categories: Category[];
  /** Темы проекта. Если заведены, пузыри делятся по ним, а не по виду работы. */
  topics?: Topic[];
  bubbles: Bubble[];
  links: Link[];
}

/** Фрагмент исходного сообщения, ставший пузырём. Либо точная цитата, либо якоря начала и конца. */
export interface Fragment {
  bubble: string;
  /** Привязку Claude додумал (в тексте не сказано прямо). Строка — почему. На экране — знак вопроса. */
  guess?: boolean | string;
  /** Пользователь сказал, что догадка неверная; Claude должен перепривязать. */
  disputed?: boolean;
  quote?: string;
  from?: string;
  to?: string;
}

export interface Message {
  id: string;
  at: string;
  source: 'voice' | 'text';
  /** Исходный текст дословно. */
  text: string;
  /** Сказано прямо на экране (через ⌘K), а не в чате. */
  via?: 'screen';
  /** Пожелание разработчику, оставленное кнопкой в верхней панели (не в чате). */
  wish?: 'button';
  attachments?: { kind: 'image' | 'file'; note: string; src?: string }[];
  fragments: Fragment[];
  /** Сообщению не нужен пузырь («спасибо», «ок»): причина словами. */
  noBubble?: string;
}

/* ───────────── Отчёт ───────────── */

/** С какого уровня подробности блок виден: brief — всегда, normal — «обычно» и «подробно», full — только «подробно». */
export type Detail = 'brief' | 'normal' | 'full';

/**
 * Ярлык части отчёта — «словарь отчёта». Порядок ярлыков на экране всегда один и тот же; что внутри — зависит от задачи.
 * look — «Смотри», change — «Было → стало», numbers — «Цифры», options — «Варианты», steps — «Как сделать»,
 * why — «Почему так», note — «Пояснение», answer — «Ответ», more — «Подробнее» (свёрнуто).
 */
export type Role = 'answer' | 'look' | 'change' | 'numbers' | 'options' | 'steps' | 'why' | 'note' | 'more';
export const ROLES: Role[] = ['answer', 'look', 'change', 'numbers', 'options', 'steps', 'why', 'note', 'more'];

interface BlockBase {
  id: string;
  /** Когда блок последний раз менялся (ставит команда report). По нему экран подсвечивает новое. */
  changedAt?: string;
  /** Когда блок появился в отчёте (ставит команда report). У блоков из первой версии совпадает с её временем. */
  addedAt?: string;
  /** Сноска: блок стоит под частью с этим именем и поясняет её. Саму часть при этом не трогают. */
  under?: string;
  /** Слова пользователя, на которые отвечает сноска. */
  ask?: string;
  /** На какие его слова отвечает эта часть: id комментария (c-…) или сообщения (m-…). Наведение на эти слова в «Разговоре»
   *  подсвечивает часть (пузырь one-answer-place). Ставит Claude полем to в дописке или команда comment --reply. */
  to?: string[];
  /** Как блок выглядел, когда пользователь читал его в прошлый раз (хранит команда report при --rewrite). */
  prev?: { at: string; block: Block };
  level?: Detail;
  title?: string;
  /** Ярлык из словаря отчёта. Не задан — экран подбирает по виду блока. */
  role?: Role;
}

export interface MediaRef {
  src: string;
  caption?: string;
  label?: string;
}

/** Ручка живого образца: ползунок (min, max, step) или выбор из вариантов (options). */
export interface Knob {
  name: string;
  label: string;
  value: number | string;
  min?: number;
  max?: number;
  step?: number;
  /** Что дописать к числу в CSS: px, ms, deg, %. Пусто — число как есть. */
  unit?: string;
  /** Выбор вместо ползунка: подпись и значение. */
  options?: { label: string; value: string | number }[];
}

export type Block =
  | (BlockBase & { type: 'text'; md: string })
  | (BlockBase & { type: 'answer'; text: string; note?: string })
  /** Сравнение — всегда доска (решение 21D): items, от двух до шести картинок или видео. before / after — старые отчёты: экран показывает их той же доской (Было / Стало). */
  /** focus — место, к которому доска открывается приближенной (доли кадра: x, y — левый верхний угол, w, h — размер; label — подпись). Кадры на доске — всегда целые. */
  /** by: 'sound' — картинка у роликов одна, отличается звук: один плеер, кнопки переключают дорожку на том же месте. */
  | (BlockBase & { type: 'compare'; by?: 'sound'; before?: MediaRef; after?: MediaRef; items?: MediaRef[]; caption?: string; focus?: { x: number; y: number; w: number; h: number; label?: string } })
  /** Панорама 360 изнутри: развёртки 2:1, до шести вариантов; look — куда смотреть в начале, доли картинки от левого верхнего угла. */
  | (BlockBase & { type: 'pano'; items: MediaRef[]; look?: { x: number; y: number }; caption?: string })
  | (BlockBase & { type: 'gallery'; items: MediaRef[]; layout?: 'grid' | 'strip' | 'hero' | 'float' })
  | (BlockBase & { type: 'video'; src: string; poster?: string; caption?: string })
  | (BlockBase & { type: 'audio'; src: string; caption?: string; transcript?: string })
  | (BlockBase & { type: 'timeline'; items: { at?: string; title: string; text?: string; state?: 'done' | 'now' | 'next' | 'issue' }[] })
  | (BlockBase & {
      type: 'diagram';
      nodes: { id: string; label: string; sub?: string; col: number; row: number; tone?: 'accent' | 'plain' | 'user' | 'file' }[];
      edges: { from: string; to: string; label?: string; dashed?: boolean }[];
    })
  | (BlockBase & { type: 'table'; columns: string[]; rows: string[][]; pick?: number; verdict?: string })
  | (BlockBase & { type: 'stats'; items: { value: string; label: string; note?: string; spark?: number[] }[] })
  | (BlockBase & { type: 'chart'; unit?: string; series: { label: string; value: number; note?: string; accent?: boolean }[]; caption?: string })
  | (BlockBase & { type: 'sources'; items: { title: string; url: string; site?: string; note?: string }[] })
  | (BlockBase & { type: 'files'; items: { path: string; change: 'added' | 'modified' | 'removed'; note?: string }[] })
  | (BlockBase & { type: 'diff'; file: string; lines: string[]; caption?: string })
  | (BlockBase & { type: 'wasnow'; was: string; now: string; why: string })
  /** `try` — у списка «Что проверено и как»: один шаг, которым пользователь проверит сам за минуту (куда нажать и что увидеть). */
  | (BlockBase & { type: 'checklist'; items: { text: string; done: boolean; note?: string }[]; try?: string })
  /** kept — Claude перепроверил обойдённый вопрос: всё ещё нужен (снова над полем, с причиной); dropped — неактуален, снят. */
  | (BlockBase & { type: 'needs'; items: { id: string; question: string; options?: string[]; hint?: string; kept?: { at: string; why: string }; later?: { at: string; why: string }; dropped?: { at: string; why: string } }[] })
  | (BlockBase & { type: 'art'; src?: string; html?: string; caption?: string })
  /** Живой образец с ручками: рисунок кодом и 1–8 ручек. Ручка меняет CSS-переменную `--name` рисунка; «Взять» отправляет числа Claude. */
  | (BlockBase & { type: 'tune'; src?: string; html?: string; caption?: string; knobs: Knob[] })
  /** Живая мини-программа: страничка со своим кодом в песочнице. Пользуешься прямо в отчёте; итог она шлёт Claude кнопкой «Взять». */
  | (BlockBase & { type: 'play'; src: string; caption?: string; height?: number })
  // кусок Экрана (решение 292): в ответе — сами пузыри из кода Экрана, одни, без остального экрана
  /** Кусок Экрана (решение 292): названные пузыри — или часть шапки: окно «Мой Claude» (part: 'my-claude'), панель «Claude сейчас» (part: 'brand'). */
  | (BlockBase & { type: 'piece'; bubbles?: string[]; part?: 'my-claude' | 'brand' | 'action-plate' | 'action-plate-chat' | 'audio-menu' | 'group-accept' | 'file-links'; caption?: string; height?: number })
  /** Живой кусок настоящего Экрана (решение 254): копия на копии данных, адрес только на этом компьютере. */
  | (BlockBase & { type: 'live'; src: string; caption?: string; height?: number })
  /** Мои проекты с Экраном (пузырь projects-widget): живой список подключённых проектов и их версий, Экран берёт его сам.
      names — показывать проект под другим именем: { "my-site": "Мой сайт" }. */
  | (BlockBase & { type: 'projects'; names?: Record<string, string>; caption?: string })
  | (BlockBase & { type: 'persona' });

export type BlockType = Block['type'];

/** Форма подачи — что выбрано по правилам из docs/report-rules.md. */
export type ReportForm = 'visual' | 'process' | 'choice' | 'research' | 'fix' | 'numbers' | 'answer' | 'summary';

export interface Report {
  bubbleId: string;
  form: ReportForm;
  /** Одна фраза: что получилось. */
  tldr: string;
  updatedAt: string;
  blocks: Block[];
  /** Что менялось в отчёте от захода к заходу: одна фраза Claude и номера изменившихся блоков. Пишет команда report --what. */
  log?: { at: string; what: string; changed?: string[]; added?: string[]; rewrite?: string }[];
  /** Части, которые Claude убрал после того, как пользователь их прочитал. Не пропадают: экран показывает, что было. */
  dropped?: { at: string; block: Block }[];
  /** Последнее выданное имя части (b<N>): имена не повторяются. */
  lastId?: number;
}

export interface Comment {
  id: string;
  bubbleId: string;
  blockId?: string;
  /** Ответ на вопрос из блока needs. */
  answerTo?: string;
  /** Те же слова отвечают ещё и на эти вопросы (Claude записал одну фразу ответом на несколько). */
  answersAlso?: string[];
  author: 'user' | 'claude';
  text: string;
  at: string;
  /** Прочитан ли Claude (для author: user). */
  read: boolean;
  replyTo?: string;
  /** chat — пользователь сказал это в чате, выделив карточку на экране; записал Claude. */
  via?: 'chat';
  /** Файлы, прикреплённые в разговоре пузыря: пути внутри папки медиа экрана, `<id пузыря>/<имя>`. */
  files?: string[];
  /** Слова из отчёта, про которые спросили: выделил и нажал «Спросить» (пузырь ask-selected). */
  quote?: string;
}

export interface ScreenState {
  lastVisit?: string | null;
  prevVisit?: string | null;
  acks?: Record<string, string>;
  /** Пузыри, которые пользователь сам отметил непрочитанными: синяя точка стоит, пока он их не откроет. */
  unread?: Record<string, string>;
  /** Когда пользователь последний раз открывал каждый пузырь. В отличие от acks, не сбрасывается новым визитом. */
  seen?: Record<string, string>;
  /** Последняя версия программы, чьё «Что нового» пользователь видел и закрыл. Нет — окно покажет все заметки. */
  seenVersion?: number;
  /** Одноразовые подсказки, которые уже показаны и закрыты: имя → когда. */
  hints?: Record<string, string>;
}

export interface Settings {
  detail: Detail;
  theme: 'light' | 'dark' | 'auto';
  density: 'airy' | 'normal' | 'dense';
  /** Размер пузыря: по важности (вес, который ставит Claude) или по числу связей — видно, вокруг чего всё крутится. */
  bubbleSize: 'weight' | 'links';
  /** Чем красится пузырь на графе: статусом задачи (в работе, ждёт, готово) или группой, как раньше. */
  bubbleColor: 'status' | 'group';
  /** Чем крутят граф: экран определяет сам, либо пользователь говорит прямо. */
  wheel: 'auto' | 'mouse' | 'pad';
  motion: 'auto' | 'full' | 'reduced';
  lang: 'ru' | 'en';
  /** Язык содержимого: на нём программа сама пишет на экран (уроки, вопросы плана и автопилота, пометки в истории) и говорит с Claude.
   *  Задаётся при первом запуске (screen start --lang). Не путать с lang — это только язык кнопок. */
  content: 'ru' | 'en';
  /** Что делает кнопка микрофона в поле сообщения: само (на Mac — системная диктовка, как клавиша микрофона; иначе лучшее из доступного),
   *  диктовка Mac, Whisper на этом компьютере или распознавание браузера. */
  voice: 'auto' | 'dictation' | 'whisper' | 'browser';
  /** Язык речи для распознавания — не язык интерфейса: «auto» берёт язык разговора (по его сообщениям). */
  voiceLang: 'auto' | 'ru' | 'en';
  /** «Помогать разработчику»: вопросы о программе, найденные ошибки, настройки под себя и пожелания кнопкой копятся и уходят
   *  разработчику при обновлении. Выключено — ничего из этого не копится и не уходит. Задачи человека не уходят никогда. */
  helpDev: boolean;
  /** Окно «Что нового» само после обновления. Выключено по умолчанию (пользователь, 24.11.2026: «пусть будет, но выключена»). */
  whatsNewAuto: boolean;
  /** Тихий чат: Claude пишет в чат одну строку со ссылкой на пузырь, всё остальное — на экране. Подсказка на каждое сообщение
   *  (screen pulse) напоминает об этом чату. Выключено по умолчанию (пользователь, 24.11.2026: «а мы можем как-то чат заткнуть основной?»). */
  quietChat: boolean;
  /** Уведомление системы, когда пузырь переходит в «ждёт тебя» (решение 229). Включено по умолчанию. */
  notifyWaiting: boolean;
  /** Показывать в отчёте «Что задача трогала» (решение 233). Выключено по умолчанию: для простого вида это лишнее. */
  showTouched: boolean;
  /** Раз в день узнавать на GitHub, вышла ли новая версия, и показывать тихую плашку (решение 288). Включено по умолчанию. */
  updateCheck: boolean;
  /** «Пока тебя не было» само при каждом открытии Экрана. Выключено по умолчанию (пользователь, 26.11.2026: «каждый раз вылезает, бесит»). */
  summaryAuto: boolean;
  /** Тихий звук, когда чат ждёт разрешения в окне Claude (пузырь perm-sound): только во вкладке на виду и не чаще раза в минуту. Включено по умолчанию. */
  permSound: boolean;
  /** Помидор: сколько работать и отдыхать (минуты) и где он сейчас. Живой счёт — на странице, сюда сохраняется время от времени. */
  /** sound — тихий сигнал в конце работы и перерыва (по умолчанию есть); done и day — сколько помидоров сделано сегодня. */
  pomo?: { work: number; rest: number; run: 'off' | 'run' | 'pause'; phase: 'work' | 'rest'; left: number; snoozed: boolean; sound?: boolean; done?: number; day?: string };
}

export const DEFAULT_SETTINGS: Settings = { detail: 'normal', theme: 'auto', density: 'normal', bubbleSize: 'weight', bubbleColor: 'status', wheel: 'auto', motion: 'auto', lang: 'ru', content: 'ru', voice: 'auto', voiceLang: 'auto', helpDev: true, whatsNewAuto: false, quietChat: true, notifyWaiting: true, showTouched: false, summaryAuto: false, updateCheck: true, permSound: true };

/** Одно действие Claude обычными словами и пузырь, к которому оно относится. */
export interface NowLine {
  text: string;
  at: string;
  bubble?: string | null;
}

export interface Snapshot {
  graph: Graph | null;
  messages: Message[];
  reports: Record<string, Report>;
  comments: Comment[];
  state: ScreenState;
  settings: Partial<Settings>;
  /** Помощники Claude, работающие прямо сейчас. */
  helpers?: Helper[];
  /** Чат ждёт разрешения в окне Claude (perm-notice): с какого момента и над какой задачей. */
  perm?: { at: string; bubble?: string | null; text?: string } | null;
  /** Вышла новая версия на GitHub (решение 288): номер стоящей и последней; null — плашки нет. */
  update?: { current: number; latest: number; page: string } | null;
  /** Что Claude делает прямо сейчас: строка главного чата и строки помощников. */
  now?: { main?: NowLine; helpers?: NowLine[] };
  /** Точные проценты лимитов Claude на весь аккаунт (окно «Мой Claude», панель «Claude сейчас»): приносит Claude из приложения (get_usage) или строка состояния. */
  plan?: ClaudePlan | null;
  /** Что задача трогала: пузырь → файлы, которые Claude писал или правил (решение 233). */
  touched?: Record<string, { path: string; kind: 'added' | 'modified'; at: string; n: number }[]>;
  problems: string[];
  serverTime: string;
  /** Правила пользователя: его замечания, которые Claude запомнил. Общие для всех проектов. */
  /** iron — железное правило (решение 304): его проверяет сам Экран; pattern — регулярное выражение нарушения. */
  rules?: { text: string; quote?: string; at?: string; from?: string; pending?: boolean; iron?: { pattern: string; where?: string[]; say?: string } }[];
  /** Работает ли сторож, который будит чат после действий на экране. */
  watch?: { alive: boolean };
  /** Версия программы у этого экрана (0 — неизвестна). Подключённый проект — версия с полки, рабочая папка — последняя из заметок «Что нового». */
  version?: number;
  /** С какой версии подключённый проект обновился на эту: «что нового» считается с неё, если пользователь окно ещё не закрывал. */
  versionFrom?: number;
  /** Откуда программа: с полки (подключённый проект), из архива (копия у друга) или рабочая папка разработчика. */
  versionKind?: 'shelf' | 'archive' | 'working';
}

/** Помощник (субагент), которого Claude запустил на время: читает, ищет, сверяет. */
export interface ClaudePlan {
  /** название плана (Pro, Max, Ultra…), если известно */
  name: string | null;
  /** когда цифры принесли */
  at: string;
  source: 'app' | 'cli';
  /** окна лимитов: five_hour, week, week:<модель>, spend */
  windows: { id: string; label: string; pct: number; resetsAt: string | null; ends?: LimitForecast | null }[];
}

/** Прогноз окна лимита: когда дойдёт до 100% при нынешнем темпе (at), или хватит до сброса (enough). */
export interface LimitForecast {
  at: string | null;
  enough: boolean;
  /** recent — по темпу последних часов, average — по среднему с начала окна */
  by: 'recent' | 'average';
}

export interface Helper {
  id: string;
  /** Короткое название дела — так Claude назвал его при запуске. */
  title: string;
  kind?: string | null;
  /** Над какой задачей работает. */
  bubble: string | null;
  at: string;
  /** Отдельный чат (своя сессия, своя память), а не помощник внутри этого чата. */
  chat?: boolean;
  /** Номер чата в приложении Claude (local_…) — по нему значок открывает сам чат. */
  app?: string;
}
