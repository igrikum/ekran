import { useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { DEFAULT_SETTINGS, type Settings, type Snapshot, type Status } from './types';
import { byTopic, neighborsOf, post, setMediaVer, writeEpoch } from './lib';
import { cleanSnapshot, oneOf } from './sanitize';

export type Side = 'front' | 'back';
export type View = 'graph' | 'list' | 'board' | 'ideas' | 'inbox';

export type BoardSort = 'own' | 'weight' | 'changed' | 'due' | 'title';
export type BoardGroup = 'none' | 'topic' | 'weight' | 'due';
function pref<T extends string>(k: string, d: T, ok: readonly T[]): T {
  try {
    const v = localStorage.getItem(`ekran:${k}`) as T | null;
    return v && ok.includes(v) ? v : d;
  } catch {
    return d;
  }
}

export interface UIState {
  loaded: boolean;
  error: string | null;
  data: Snapshot;
  settings: Settings;
  /** Момент прошлого визита, зафиксированный при загрузке, — от него считается «что нового». */
  since: string | null;
  /** Когда пользователь последний раз открывал каждый пузырь (ISO). От этого момента считается «новое». */
  acks: Record<string, string>;
  /** То же, но не сбрасывается новым визитом: от этого момента отчёт показывает «новое с прошлого раза». */
  seen: Record<string, string>;
  /** Пузыри, отмеченные пользователем как непрочитанные. */
  unread: Record<string, string>;

  view: View;
  side: Side;
  flip: 'idle' | 'out' | 'in' | 'circle';
  /** Тень у края круга перехода: откуда растёт круг. */
  shade: { x: number; y: number } | null;
  open: string | null;
  /** Пузырь, из которого только что вышли: отчёт сворачивается в него, граф ставит его в центр. */
  wasIn: string | null;
  /** Счётчик закрытий — чтобы повторный выход из того же пузыря снова дал короткую вспышку. */
  wasN: number;
  /** Откуда пришли: пузыри, из отчётов которых переходили по ссылкам. Нужен для кнопки «назад». */
  trail: string[];
  /** Пузырь, из отчёта которого перешли во «Входящие», — чтобы оттуда можно было вернуться. */
  returnTo: string | null;
  /** Откуда раскрывается отчёт (координаты пузыря на экране). */
  origin: { x: number; y: number } | null;
  /** Куда листнули отчёт: 1 — к следующему, -1 — к предыдущему, 0 — открыт обычным способом. От этого зависит, откуда он выезжает. */
  nav: -1 | 0 | 1;
  morning: 'off' | 'summary' | 'stories';
  spotlight: boolean;
  settingsOpen: boolean;
  help: boolean;
  /** Окно «Медиа»: картинки, видео и файлы из всех отчётов и разговоров проекта, по дням. */
  pics: boolean;
  /** Когда последний раз открывали окно Идей (решение 299): у лампочки — «+N» только тех, что появились после. */
  ideasSeen: number;
  /** Куда подвести открывшийся отчёт: часть и картинка в ней («Открыть в пузыре» в окне «Медиа»). n — повтор того же. */
  /** Куда подвести открытый отчёт: к картинке части block или (talk) к файлу в разговоре пузыря. */
  seek: { id: string; block: string; src: string; n: number; talk?: boolean } | null;
  /** пузырь, который сейчас уходит на Изнанку: граф ещё секунду рисует его, чтобы было видно, какой и куда (решение 290) */
  leaving: string | null;
  /** Сервер не отвечает уже второй раз подряд: тихая плашка «нет связи с Экраном», уходит сама, когда связь вернулась. */
  offline: boolean;
  /** Короткая плашка внизу: что только что сделано, с кнопкой «Отменить». n — чтобы таймер стартовал заново. */
  toast: { text: string; undo: boolean; n: number; action?: { label: string; run: () => void } } | null;
  filtersOpen: boolean;
  /** group — меню группы (решение 306): id — ключ группы, а не пузыря */
  menu: { id: string; x: number; y: number; group?: boolean; at?: boolean; accept?: boolean } | null;
  /** Окно напоминания у пузыря (решение 230). */
  /** group — «Спрятать до…» на всю группу (решение 306): id — ключ группы */
  remindAt: { id: string; x: number; y: number; note?: string; said?: string; group?: boolean } | null;
  /** Откуда открыли Входящие (решение 236): они — окно поверх этого вида, вкладки наверху не меняются. */
  inboxFrom: Exclude<View, 'inbox' | 'ideas'>;

  cats: string[];
  statuses: Status[];
  /** Меню «Вид» (решение 244): показывать на графе отложенные до срока — бледными, с часами. */
  showLater: boolean;
  /** Свёрнутые группы (решение 271): их пузыри спрятаны, на месте — одна плашка. Помнится в этом браузере. */
  folded: string[];
  /** Панель «Вид» открыта (решение 245): вырастает из правой группы шапки, как настройки. */
  viewOpen: boolean;
  /** «Мой Claude» (за флагом ?try=my-claude): из чего состоит начало разговора с Claude. */
  myOpen: boolean;
  /** Меню «Вид»: порядок списка — по разделам (как было), по сроку напоминания, по последнему изменению. */
  listSort: 'sections' | 'topics' | 'due' | 'changed';
  /** Канбан (kanban-ticktick): порядок карточек внутри колонок и подгруппы. Запоминаются, как вид в TickTick. */
  boardSort: BoardSort;
  boardGroup: BoardGroup;
  range: 'all' | 'today' | 'week';
  /** Ползунок времени: null — сейчас. */
  time: number | null;
  timeOpen: boolean;
  archiveGroup: 'cat' | 'date';
  inboxHover: string | null;
  /** Команда графу: подлететь к пузырю / кластеру / вписать всё. */
  fly: { kind: 'bubble' | 'fit' | 'zoom' | 'center'; id?: string; k?: number; n: number } | null;
  hover: string | null;
  shot: boolean;
  systemDark: boolean;
  systemReduced: boolean;
}

const params = new URLSearchParams(location.search);
/* Вид «посмотреть самому» (?shot=1) — для снимка и для чата: без движения и без отметок «прочитано».
   Человек в нём оставаться не должен:
   повёл мышью (чат мышью не водит, он щёлкает) — страница открывается заново, обычной. */
const plainUrl = () => {
  const u = new URL(location.href);
  u.searchParams.delete('shot');
  return u.pathname + u.search + u.hash;
};
// Перезагрузка вид не снимает (журнал из проекта, 07.12.2026): Claude перезагружает страницу сам, и просмотр засчитывался
// пользователю как прочитанный. Человека из этого вида выводит первое движение мыши — этого хватает.
const mqDark = window.matchMedia('(prefers-color-scheme: dark)');
const mqReduced = window.matchMedia('(prefers-reduced-motion: reduce)');

const emptySnapshot: Snapshot = { graph: null, messages: [], reports: {}, comments: [], state: {}, settings: {}, problems: [], serverTime: '' };

let state: UIState = {
  loaded: false,
  error: null,
  data: emptySnapshot,
  settings: DEFAULT_SETTINGS,
  since: null,
  acks: {},
  seen: {},
  unread: {},
  view: 'graph',
  side: 'front',
  flip: 'idle',
  shade: null,
  open: null,
  trail: [],
  returnTo: null,
  wasIn: null,
  wasN: 0,
  origin: null,
  nav: 0,
  morning: 'off',
  spotlight: false,
  settingsOpen: false,
  help: false,
  pics: false,
  ideasSeen: (() => {
    const v = Number(localStorage.getItem('ekran:ideasSeen'));
    if (v > 0) return v;
    // первый раз — считаем, что все нынешние идеи уже видел: иначе у лампочки сразу «+31»
    const t = Date.now();
    try {
      localStorage.setItem('ekran:ideasSeen', String(t));
    } catch {}
    return t;
  })(),
  seek: null,
  leaving: null,
  offline: false,
  toast: null,
  filtersOpen: false,
  menu: null,
  remindAt: null,
  inboxFrom: 'graph',
  cats: [],
  statuses: [],
  showLater: false,
  folded: (() => {
    // кусок Экрана в отчёте (?only=…, решение 292) показывает пузыри как есть: свёрнутых групп в нём нет
    if (typeof location !== 'undefined' && new URLSearchParams(location.search).has('only')) return [];
    try {
      const v = JSON.parse(localStorage.getItem('ekran:folded') ?? '[]');
      // '~ideas' — ключ бывшей капли «Идеи» (решение 293, отменено решением 295): из старых записей выбрасываем
      return Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x !== '~ideas') : [];
    } catch {
      return [];
    }
  })(),
  viewOpen: false,
  myOpen: false,
  listSort: pref('listSort', 'sections', ['sections', 'topics', 'due', 'changed'] as const),
  boardSort: pref('boardSort', 'own', ['own', 'weight', 'changed', 'due', 'title'] as const),
  boardGroup: pref('boardGroup', 'none', ['none', 'topic', 'weight', 'due'] as const),
  range: 'all',
  time: null,
  timeOpen: false,
  archiveGroup: 'cat',
  inboxHover: null,
  fly: null,
  hover: null,
  shot: params.has('shot'),
  systemDark: mqDark.matches,
  systemReduced: mqReduced.matches,
};

if (state.shot) {
  let moves = 0;
  let since = 0;
  const onMove = () => {
    const now = performance.now();
    if (now - since > 1200) {
      since = now;
      moves = 0;
    }
    if (++moves < 8) return;
    window.removeEventListener('mousemove', onMove);
    location.replace(plainUrl());
  };
  window.addEventListener('mousemove', onMove, { passive: true });
}

const listeners = new Set<() => void>();
/** Выбор вида, который переживает перезапуск (TickTick помнит вид каждого списка): порядок списка и канбана. */
const KEPT = ['listSort', 'boardSort', 'boardGroup'] as const;
export const get = () => state;
export function set(patch: Partial<UIState> | ((s: UIState) => Partial<UIState>)) {
  const p = typeof patch === 'function' ? patch(state) : patch;
  const next = { ...state, ...p };
  // След переходов ведётся здесь, в одном месте: как бы ни открылся другой отчёт (ссылка, связь, поиск,
  // кнопка «назад» в панели браузера), прежний пузырь запоминается, а возврат к нему снимает его со следа.
  if (next.open !== state.open && !('trail' in p)) {
    if (!next.open) next.trail = [];
    else if (state.open) next.trail = state.trail[state.trail.length - 1] === next.open ? state.trail.slice(0, -1) : [...state.trail, state.open];
  }
  // Входящие и Идеи — окна поверх вида (решение 297): под ними остаётся тот вид, откуда их открыли
  if ((next.view === 'inbox' || next.view === 'ideas') && state.view !== 'inbox' && state.view !== 'ideas' && !('inboxFrom' in p)) next.inboxFrom = state.view;
  if (next.view !== 'inbox' && next.returnTo) next.returnTo = null;
  const was = state;
  state = next;
  if (!state.shot) for (const k of KEPT) if (state[k] !== was[k]) {
    try {
      localStorage.setItem(`ekran:${k}`, String(state[k]));
    } catch {
      /* хранилища нет */
    }
  }
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useStore<T>(selector: (s: UIState) => T): T {
  return useSyncExternalStore(subscribe, () => selector(state));
}

/* ───────────── Производные ───────────── */

export const resolvedTheme = (s: UIState): 'light' | 'dark' => {
  const forced = params.get('theme');
  if (forced === 'dark' || forced === 'light') return forced;
  return s.settings.theme === 'auto' ? (s.systemDark ? 'dark' : 'light') : s.settings.theme;
};
export const reducedMotion = (s: UIState) => s.shot || s.settings.motion === 'reduced' || (s.settings.motion === 'auto' && s.systemReduced);

/** Короткий хук перевода: t('Граф', 'Graph'). */
export function useT() {
  const lang = useStore((s) => s.settings.lang);
  return (ru: string, en: string) => (lang === 'ru' ? ru : en);
}

/* ───────────── Загрузка данных ───────────── */

/* Программу обновили или перезапустили, а вкладка открыта давно: в ней старый код, и новое она может не показать
   (замечание из подключённого проекта: «а где пузырь? Я что-то не понял»). Сервер кладёт в данные отметку своего запуска;
   вкладка помнит первую и, увидев другую, перезагружается сама. Если человек что-то пишет — ждём, пока отправит: текст не теряем. */
let bootSeen: string | null = null;
let bootTold = false;
// когда человек последний раз что-то вводил (клавиши, диктовка): перезагрузка ждёт, пока он помолчит
let lastInput = 0;
if (typeof document !== 'undefined') for (const ev of ['input', 'keydown', 'compositionupdate']) document.addEventListener(ev, () => (lastInput = Date.now()), true);
function staleProgram(json: unknown): boolean {
  const boot = (json as { boot?: unknown } | null)?.boot;
  if (typeof boot !== 'string' || !boot) return false;
  if (bootSeen == null) {
    bootSeen = boot;
    return false;
  }
  if (boot === bootSeen || state.shot) return false;
  // недописанное в полях разговора, строки внизу, ответов и пожелания хранится черновиком (решение 242) и переживёт
  // перезагрузку — ждём только поле без черновика (например, название группы)
  const typing = Array.from(document.querySelectorAll<HTMLTextAreaElement | HTMLInputElement>('textarea, input[type="text"], input:not([type])')).some((el) => el.value.trim() && !el.closest('.composer, .askbar, .wish, .rsheet, .needs, .sendback'));
  // Микрофон пишет, поле в фокусе (диктовка Mac вставляет текст прямо в него) или ввод был меньше 20 секунд назад —
  // перезагрузка ждёт: иначе она обрывает диктовку посреди мысли (пользователь, 01.12.2026: «всё, что говорил, улетело»).
  const active = document.activeElement as HTMLElement | null;
  const busy = !!document.querySelector('.mic.is-rec, .mic.is-wait, .mic.is-busy') || !!active?.matches?.('textarea, input[type="text"], input:not([type]), [contenteditable="true"]') || Date.now() - lastInput < 20000;
  if (typing || busy) {
    if (!bootTold) {
      bootTold = true;
      const text = state.settings.lang === 'ru' ? 'Программа обновилась: страница перезагрузится сама, когда закончишь писать или говорить' : 'The Screen was updated: the page reloads by itself once you finish typing or speaking';
      set((s) => ({ toast: { text, undo: false, n: (s.toast?.n ?? 0) + 1 } }));
    }
    return false;
  }
  location.reload();
  return true;
}

/**
 * Свежие данные приходят текстом и собираются заново, поэтому каждая их часть — новый объект, даже когда в ней
 * ничего не изменилось. Из-за этого на каждый шаг Claude (у него меняется одна строка «что делается сейчас»)
 * экран пересчитывал всё: граф, отчёты, Изнанку — около 0,1 секунды (обзор 30.11).
 * Здесь новое сверяется со старым, и всё, что не изменилось, остаётся прежним объектом: части экрана,
 * подписанные на него, не пересчитываются. Списки с номерами (пузыри, комментарии) сверяются по номеру, а не по месту.
 */
const hasId = (v: unknown): v is { id: unknown } => typeof v === 'object' && v !== null && 'id' in v;
export function share<T>(prev: T, next: T): T {
  if (Object.is(prev, next)) return prev;
  if (typeof prev !== 'object' || typeof next !== 'object' || prev === null || next === null) return next;
  if (Array.isArray(prev) !== Array.isArray(next)) return next;
  if (Array.isArray(next)) {
    const was = prev as unknown as unknown[];
    const byId = next.length && was.length && hasId(next[0]) ? new Map(was.filter(hasId).map((x) => [x.id, x as unknown])) : null;
    let same = was.length === next.length;
    const out = next.map((v, i) => {
      const old = byId ? (hasId(v) ? byId.get(v.id) : undefined) : was[i];
      const kept = old === undefined ? v : share(old, v);
      if (kept !== was[i]) same = false;
      return kept;
    });
    return (same ? prev : out) as T;
  }
  const was = prev as Record<string, unknown>;
  const now = next as Record<string, unknown>;
  const keys = Object.keys(now);
  let same = keys.length === Object.keys(was).length;
  const out: Record<string, unknown> = {};
  for (const k of keys) {
    const kept = k in was ? share(was[k], now[k]) : now[k];
    if (!(k in was) || kept !== was[k]) same = false;
    out[k] = kept;
  }
  return (same ? prev : out) as T;
}

let first = true;
let lastBody = '';
/** quiet — страховочная сверка: если с прошлого раза на сервере ничего не изменилось, экран не трогаем. */
let loadSeq = 0;
let loadApplied = 0;
/* Тяжёлые части снимка (граф, сообщения, отчёты, комментарии) сервер присылает, только когда они изменились (ревизия 02.12.2026):
   страница называет отметки того, что у неё есть (?have=…), и на шаг Claude приходит пара килобайт служебного вместо ~8 МБ.
   Старый сервер ?have не знает и присылает всё — тогда отметок нет, и каждый ответ разбирается целиком, как раньше. */
const HEAVY = ['graph', 'messages', 'reports', 'comments'] as const;
type Heavy = (typeof HEAVY)[number];
let revs: Record<Heavy, string> | null = null;
/** Тяжёлые части, как пришли с сервера (до приведения к виду): из них собирается снимок, когда пришла только часть. */
const rawHeavy: Partial<Record<Heavy, unknown>> = {};
/** Те же части после приведения к виду: ими снимок восстанавливается, если экран поправил их у себя заранее (pinMove и т. п.). */
let cleanHeavy: Pick<Snapshot, Heavy> | null = null;
let lastFixed = 0;
/** Встроенное окошко в отчёте (?embed=1, блок piece и play): сервер не опрашиваем, данные берутся один раз при открытии. */
const embedded = params.get('embed') === '1';
/** Сколько раз подряд сервер не ответил: со второго — плашка «нет связи», сверка чаще. */
let fails = 0;
const fixedNote = (n: number) => (state.settings.lang === 'en' ? `Some records are damaged (${n}) and are shown partly. Ask Claude to run «screen doctor».` : `В данных есть испорченные записи (${n}): они показаны частично. Скажи Claude: «проверь экран».`);

export async function load(quiet = false): Promise<void> {
  // Два запроса данных могут вернуться не по порядку, а ответ, запрошенный до нажатия кнопки, приходит уже после него.
  // Применяется только самый свежий; запрошенный до действия — выбрасывается и берётся заново (обзор 30.11).
  const seq = ++loadSeq;
  const epoch = writeEpoch();
  try {
    const have = !first && revs && cleanHeavy ? HEAVY.map((k) => revs![k]).join('.') : '';
    const res = await fetch(have ? `/api/data?have=${have}` : '/api/data', { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    if (seq < loadApplied) return;
    if (epoch !== writeEpoch()) return load(quiet);
    loadApplied = seq;
    if (fails) {
      fails = 0;
      set({ offline: false });
    }
    // сверка до разбора: тот же ответ, что в прошлый раз (кроме часов сервера), — разбирать нечего
    const body = text.replace(/"serverTime":"[^"]*"/, '');
    if (quiet && !first && body === lastBody) return;
    lastBody = body;
    const json = JSON.parse(text) as Record<string, unknown>;
    if (staleProgram(json)) return;
    setMediaVer(json.mediaVer);
    const r = json.revs as Record<Heavy, string> | undefined;
    const valid = !!r && typeof r === 'object' && HEAVY.every((k) => typeof r[k] === 'string');
    // что из тяжёлого пришло: от старого сервера — всё; от нового — только изменившееся
    const got = valid ? HEAVY.filter((k) => k in json) : [...HEAVY];
    for (const k of got) rawHeavy[k] = json[k];
    revs = valid ? r! : null;
    const light: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(json)) if (k !== 'revs' && !(HEAVY as readonly string[]).includes(k)) light[k] = v;
    let data: Snapshot;
    if (got.length || !cleanHeavy) {
      // всё, что пришло из файлов, сначала приводится к ожидаемому виду: испорченное поле не должно ронять экран
      const c = cleanSnapshot({ ...light, ...rawHeavy });
      data = c.data;
      lastFixed = c.fixed;
    } else {
      // пришло только служебное (строка «что делается», помощники, сторож): тяжёлое остаётся прежним
      data = { ...cleanSnapshot(light).data, ...cleanHeavy };
    }
    if (lastFixed) data.problems = [...data.problems, fixedNote(lastFixed)];
    const raw = { ...DEFAULT_SETTINGS, ...data.settings } as Settings;
    const settings: Settings = {
      ...raw,
      detail: oneOf(raw.detail, ['brief', 'normal', 'full'], DEFAULT_SETTINGS.detail),
      theme: oneOf(raw.theme, ['light', 'dark', 'auto'], DEFAULT_SETTINGS.theme),
      density: oneOf(raw.density, ['airy', 'normal', 'dense'], DEFAULT_SETTINGS.density),
      bubbleSize: oneOf(raw.bubbleSize, ['weight', 'links'], DEFAULT_SETTINGS.bubbleSize),
      bubbleColor: oneOf(raw.bubbleColor, ['status', 'group'], DEFAULT_SETTINGS.bubbleColor),
      wheel: oneOf(raw.wheel, ['auto', 'mouse', 'pad'], DEFAULT_SETTINGS.wheel),
      motion: oneOf(raw.motion, ['auto', 'full', 'reduced'], DEFAULT_SETTINGS.motion),
      lang: oneOf(raw.lang, ['ru', 'en'], DEFAULT_SETTINGS.lang),
      content: oneOf(raw.content, ['ru', 'en'], DEFAULT_SETTINGS.content),
      voice: oneOf(raw.voice, ['auto', 'dictation', 'whisper', 'browser'], DEFAULT_SETTINGS.voice),
      voiceLang: oneOf(raw.voiceLang, ['auto', 'ru', 'en'], DEFAULT_SETTINGS.voiceLang),
      helpDev: raw.helpDev !== false,
      whatsNewAuto: raw.whatsNewAuto === true,
      quietChat: raw.quietChat !== false,
      summaryAuto: raw.summaryAuto === true,
      updateCheck: raw.updateCheck !== false,
      permSound: raw.permSound !== false,
    };
    const d = params.get('detail');
    if (d === 'brief' || d === 'normal' || d === 'full') settings.detail = d;
    const size = params.get('size');
    if (size === 'links' || size === 'weight') settings.bubbleSize = size;
    const color = params.get('color');
    if (color === 'status' || color === 'group') settings.bubbleColor = color;
    const lang = params.get('lang');
    if (lang === 'ru' || lang === 'en') settings.lang = lang;
    const next = first ? data : share(state.data, data);
    // запоминаем уже сверенные части: следующий лёгкий ответ подставит их как есть, без новой сверки
    cleanHeavy = { graph: next.graph, messages: next.messages, reports: next.reports, comments: next.comments };
    const patch: Partial<UIState> = { data: next, settings: share(state.settings, settings), loaded: true, error: data.graph ? null : 'graph.json не найден или повреждён' };
    if (first) {
      first = false;
      patch.since = params.get('since') ?? data.state.lastVisit ?? null;
      patch.acks = { ...(data.state.acks ?? {}) };
      patch.seen = { ...(data.state.seen ?? {}) };
      patch.unread = { ...(data.state.unread ?? {}) };
    }
    set(patch);
  } catch (e) {
    if (seq < loadApplied) return;
    // нет связи с сервером: первый раз — как раньше (экран загрузки покажет ошибку); потом — тихая плашка, данные остаются
    if (!get().loaded) return set({ loaded: true, error: (e as Error).message });
    if (++fails === 2) set({ offline: true });
  }
}

if (embedded) {
  /* встроенное окошко не опрашивает сервер и не держит с ним связь: снимок берётся один раз */
} else if (import.meta.hot) {
  import.meta.hot.on('screen:data', () => void load());
  // Страховка. Сервер сам сообщает странице о переменах, но после перезапуска программы эта связь может молча оборваться —
  // и вкладка навсегда остаётся со старыми данными и старым кодом. Поэтому раз в восемь секунд страница сверяется сама
  // (без связи — раз в две секунды, чтобы плашка ушла сразу, как сервер вернулся).
  let tick = 0;
  setInterval(() => {
    tick++;
    if (fails || tick % 4 === 0) void load(true);
  }, 2000);
} else {
  // собранная страница: о переменах сообщает сервер потоком событий; страховочная сверка — раз в пятнадцать секунд (без связи — раз в три)
  // в виде «посмотреть самому» (?shot=1) связь не держим: это снимок, а открытая связь не даёт безголовому браузеру его закончить
  if (!params.has('shot')) {
    try {
      const es = new EventSource('/api/events');
      es.onmessage = () => void load();
    } catch {
      /* нет потока — останется сверка */
    }
  }
  let tick = 0;
  setInterval(() => {
    tick++;
    if (fails || tick % 5 === 0) void load(true);
  }, 3000);
}

mqDark.addEventListener('change', (e) => set({ systemDark: e.matches }));
mqReduced.addEventListener('change', (e) => set({ systemReduced: e.matches }));

/* ───────────── Действия ───────────── */

/** Тем в экране ещё нет: перенос руками сначала превратит группы (виды работы) в темы. Если темы уже есть — сервер флаг пропустит. */
const adopting = () => (state.data.graph && !byTopic(state.data.graph) ? true : undefined);

/** Слияния групп за этот заход, по порядку: была ли несомая группа свёрнутой. Отмена слияния возвращает её такой же. */
const merges: { from: string; folded: boolean }[] = [];

export const actions = {
  async comment(bubbleId: string, text: string, extra: { blockId?: string; answerTo?: string; files?: string[]; via?: 'play'; quote?: string } = {}) {
    await post({ type: 'comment', bubbleId, text, ...extra });
    await load();
    actions.did(extra.answerTo ? 'Ответ отправлен' : 'Комментарий отправлен', extra.answerTo ? 'Answer sent' : 'Comment sent');
  },
  /** Правило, предложенное в подключённом проекте: принять как общее или отклонить. Решает только человек, кнопкой. */
  async rule(r: { text: string; at?: string }, ok: boolean) {
    await post({ type: ok ? 'ruleOk' : 'ruleNo', text: r.text, at: r.at ?? '' });
    await load();
    actions.did(ok ? 'Правило принято' : 'Правило отклонено', ok ? 'Rule accepted' : 'Rule declined');
  },
  /** Отменить последнее действие на экране (⌘Z): принял по ошибке, сменил статус, отправил комментарий. */
  async undo() {
    const ru = state.settings.lang === 'ru';
    const r = (await post({ type: 'undo' })) as { kind: string | null; title?: string; failed?: string };
    // слияние групп отменено: несомая группа возвращается, какой была, — свёрнутая снова каплей
    if (r.kind === 'topicMerge' && !r.failed) {
      const m = merges.pop();
      if (m) actions.setFolded(m.from, m.folded);
    }
    await load();
    const what: Record<string, [string, string]> = {
      archive: ['Вернул на экран', 'Brought back'],
      archiveDone: ['Вернул на экран принятые', 'Brought back the accepted'],
      acceptGroup: ['Вернул на экран принятые', 'Brought back the accepted'],
      restore: ['Убрал обратно на Изнанку', 'Moved back to the Underside'],
      status: ['Вернул прежний статус', 'Status restored'],
      comment: ['Комментарий убран', 'Comment removed'],
      say: ['Просьба убрана', 'Request removed'],
      wish: ['Пожелание убрано', 'Wish removed'],
      pin: ['Закрепление возвращено', 'Pin restored'],
      pinMove: ['Вернул виджет на прежнее место', 'The widget is back where it was'],
      topic: ['Вернул в прежнюю группу', 'Moved back to its group'],
      topicSet: ['Вернул группе прежнее название и цвет', 'Group name and colour restored'],
      topicOrder: ['Вернул прежний порядок групп', 'Group order restored'],
      topicPlace: ['Вернул группы на прежние места', 'Groups are back where they were'],
      topicNew: ['Вернул в прежнюю группу', 'Moved back to its group'],
      topicMerge: ['Группы снова раздельно', 'Groups are apart again'],
      topicAdopt: ['Группы снова по виду работы', 'Groups are by kind of work again'],
      queue: ['Вернул прежний порядок очереди', 'Queue order restored'],
      order: ['Вернул прежний порядок', 'Order restored'],
    };
    const text = !r.kind ? (ru ? 'Отменять нечего' : 'Nothing to undo') : r.failed ? r.failed : `${what[r.kind]?.[ru ? 0 : 1] ?? (ru ? 'Отменено' : 'Undone')}${r.title && r.kind !== 'archiveDone' ? (r.kind === 'acceptGroup' ? `: ${r.title}` : `: «${r.title}»`) : ''}`;
    set((s) => ({ toast: { text, undo: false, n: (s.toast?.n ?? 0) + 1 } }));
  },
  /** Показать плашку «сделано · Отменить» после действия, которое можно вернуть. */
  did(ru: string, en: string) {
    set((s) => ({ toast: { text: state.settings.lang === 'ru' ? ru : en, undo: true, n: (s.toast?.n ?? 0) + 1 } }));
  },
  /** Новая просьба из строки внизу: ложится во «Входящие», сторож будит чат. Экран никуда не уходит — что с просьбой, говорит сама строка. */
  async say(text: string, files?: string[]) {
    const m = (await post({ type: 'say', text, ...(files?.length ? { files } : {}) })) as { id: string };
    await load();
    return m;
  },
  /** «Отменить» у только что отправленной просьбы: убирает именно её, даже если после неё было другое действие. */
  async unsay(id: string) {
    const r = (await post({ type: 'undo', id, kind: 'say' })) as { kind: string | null; failed?: string };
    await load();
    const ru = state.settings.lang === 'ru';
    const text = r.failed ?? (r.kind ? (ru ? 'Просьба убрана' : 'Request removed') : ru ? 'Отменять уже нечего' : 'Nothing to undo');
    set((s) => ({ toast: { text, undo: false, n: (s.toast?.n ?? 0) + 1 } }));
  },
  /**
   * «Доделать» (решения 252, 260): не готово — причина уходит в разговор пузыря, задача снова новая и ждёт Claude.
   * Не «в работе»: кольцо «Claude думает» не бежит, пока он не взялся.
   */
  async sendBack(id: string, why: string, where = 'отчёта') {
    const w = why.trim();
    if (w) await post({ type: 'comment', bubbleId: id, text: w });
    // начало пометки программа узнаёт: «Доделать» или «Send back» (screen.mjs, подсказка о возврате без слов)
    const en = state.settings.content === 'en';
    const from = en ? ({ отчёта: 'the report', меню: 'the menu', подсказки: 'the hint' } as Record<string, string>)[where] ?? where : where;
    await post({ type: 'status', id, status: 'new', note: w ? `${en ? 'Send back' : 'Доделать'}: ${w.slice(0, 80)}` : en ? `Send back — from ${from}` : `Доделать — из ${where}` });
    await load();
    actions.did('Вернул Claude доделать', 'Sent back to Claude');
  },
  /** «Отменить задачу» (решение 260): незаконченное уходит на Изнанку с причиной — потом видно, что брошено, а не сделано. */
  async cancel(id: string, why: string) {
    const w = why.trim();
    await post({ type: 'archive', id, reason: state.settings.content === 'en' ? (w ? `Removed: ${w.slice(0, 120)}` : 'Removed by the user') : w ? `Убрано: ${w.slice(0, 120)}` : 'Убрано пользователем' });
    await load();
    actions.did('Убрано на Изнанку', 'Moved to the Underside');
  },
  async status(id: string, status: Status, note?: string) {
    const was = state.data.graph?.bubbles.find((b) => b.id === id)?.status;
    await post({ type: 'status', id, status, note });
    await load();
    // плашка отвечает на вопрос «куда он делся», а не сообщает, что «статус изменён»
    if (status === 'idea') return actions.did('Отложено в идеи', 'Put in the ideas');
    if (was === 'idea') return actions.did('Снова на графе', 'Back on the graph');
    if (status === 'working') return actions.did('Возвращено в работу', 'Back in progress');
    if (status === 'done') return actions.did('Отмечено готовым', 'Marked as done');
    actions.did('Статус изменён', 'Status changed');
  },
  /** Порядок очереди (list-views): первые — те, что Claude возьмёт раньше. Остальные новые встают следом сами. */
  async queue(ids: string[]) {
    await post({ type: 'queue', ids });
    await load();
    actions.did('Порядок очереди изменён', 'Queue order changed');
  },
  /** Свой порядок колонки «В работе», «Ждёт тебя» или «Готово» (kanban-ticktick): первые — сверху. */
  async order(col: 'working' | 'waiting' | 'done', ids: string[], quiet = false) {
    await post({ type: 'order', col, ids });
    await load();
    if (!quiet) actions.did('Порядок изменён', 'Order changed');
  },
  async archive(id: string) {
    // «Принять» видно на графе (пользователь, 01.12.2026: «он просто беспонтово пропал»): пузырь уходит на месте —
    // вспышка, кольцо, растворяется (решение 290)
    // уходит сразу, не дожидаясь сервера; граф отпускает его, когда и анимация кончилась, и данные пришли
    // плашка называет, какой пузырь ушёл (жалоба 01.12: «не видно, какой пузырь исчез»; logic-audit-4) — запоминаем до ухода
    const was = state.data.graph?.bubbles.find((b) => b.id === id);
    set({ leaving: id });
    const t0 = Date.now();
    try {
      await post({ type: 'archive', id });
      await load();
    } finally {
      // сервер не ответил — пузырь не должен остаться невидимым: «уход» снимается в любом случае
      window.setTimeout(() => get().leaving === id && set({ leaving: null }), Math.max(0, 480 - (Date.now() - t0)));
    }
    const name = was?.title ? (was.title.length > 40 ? `${was.title.slice(0, 39).trimEnd()}…` : was.title) : '';
    // «Убрать» у идеи — тоже archive; остальные кнопки здесь — «Принять»
    if (was?.status !== 'idea') actions.did(name ? `Принято: «${name}»` : 'Принято', name ? `Accepted: “${name}”` : 'Accepted');
    else actions.did(name ? `Убрано на Изнанку: «${name}»` : 'Убрано на Изнанку', name ? `Moved to the Underside: “${name}”` : 'Moved to the Underside');
    // плашка сразу показывает дорогу к нему: «Показать» переворачивает на Изнанку и подлетает к пузырю
    set((s) => ({
      toast: s.toast && {
        ...s.toast,
        action: {
          label: state.settings.lang === 'ru' ? 'Показать' : 'Show',
          run: () => {
            set({ toast: null });
            actions.flipTo('back');
            window.setTimeout(() => actions.fly('bubble', id), 1100);
          },
        },
      },
    }));
  },
  /**
   * «Принять готовые» у группы на графе (пузырь group-accept): каждая задача — тем же «Принять», что у пузыря, одним действием.
   * «Отменить» на плашке возвращает все разом.
   */
  async acceptGroup(ids: string[]) {
    const r = (await post({ type: 'acceptGroup', ids })) as { count: number };
    await load();
    actions.did(`Принято задач: ${r.count}`, `Tasks accepted: ${r.count}`);
  },
  /** «Принять» всё готовое: пузыри со статусом done уходят на Изнанку. */
  async archiveDone() {
    await post({ type: 'archiveDone' });
    await load();
    actions.did('Всё готовое принято', 'All done items accepted');
  },
  async restore(id: string) {
    await post({ type: 'restore', id });
    await load();
    actions.did('Возвращено с Изнанки', 'Brought back');
  },
  /** «Да, верно» или «нет, не туда» на догадку Claude: привязку куска сообщения или связь между пузырями. */
  async guess(payload: { kind: 'fragment'; message: string; bubble: string; ok: boolean } | { kind: 'link'; from: string; to: string; ok: boolean }) {
    await post({ type: 'guess', ...payload });
    await load();
  },
  /** Закрепить пузырь слева (виджет) или открепить. Каждый раз говорим, куда он делся: это главный вопрос человека в эту секунду. */
  /** Напоминание на пузыре: at — время (ISO) или null, чтобы убрать. */
  async remind(id: string, at: string | null, who: 'me' | 'claude' = 'me', extra: { every?: string; note?: string; news?: boolean } = {}) {
    await post({ type: 'remind', id, at, who, ...extra });
    await load();
    // «мне» — пузырь прячется до срока (find-snooze); Claude — только напоминание ему, пузырь остаётся
    return actions.did(!at ? 'Напоминание убрано' : who === 'me' ? 'Спрятано' : 'Напомню', !at ? 'Reminder removed' : who === 'me' ? 'Hidden' : 'Reminder set');
  },
  /** «Спрятать до…» или срок на всю группу (решение 306): каждому её пузырю, одной записью на экране. */
  async remindMany(ids: string[], kind: 'remind' | 'due', at: string | null, who: 'me' | 'claude' = 'me', extra: { every?: string; note?: string; news?: boolean } = {}) {
    // отказ посреди группы не оставляет экран со старыми данными: что успело — видно сразу
    try {
      for (const id of ids) await post(kind === 'due' ? { type: 'due', id, at } : { type: 'remind', id, at, who, ...extra });
    } finally {
      await load();
    }
    const n = ids.length;
    return actions.did(kind === 'due' ? `Срок поставлен: ${n}` : who === 'me' ? `Группа спрятана: ${n}` : `Напомню: ${n}`, kind === 'due' ? `Deadline set: ${n}` : who === 'me' ? `Group hidden: ${n}` : `Reminder set: ${n}`);
  },
  /** Срок, к которому успеть (решение 248): at — ISO или null, чтобы убрать. */
  async due(id: string, at: string | null) {
    await post({ type: 'due', id, at });
    await load();
    return actions.did(at ? 'Срок поставлен' : 'Срок убран', at ? 'Deadline set' : 'Deadline removed');
  },
  /** Сработавшее напоминание: «Готово» (snooze нет) или отложить на время snooze. */
  async remindDone(id: string, snooze?: string) {
    await post({ type: 'remindDone', id, ...(snooze ? { snooze } : {}) });
    await load();
    return actions.did(snooze ? 'Отложено' : 'Готово', snooze ? 'Snoozed' : 'Done');
  },
  /** Автопилот цели (решение 239): запустить или поставить на паузу. Claude узнаёт от сторожа и берёт шаги сам. */
  async autopilot(id: string, on: boolean) {
    await post({ type: 'autopilot', id, on });
    await load();
    return actions.did(on ? 'Автопилот запущен' : 'Автопилот на паузе', on ? 'Autopilot on' : 'Autopilot paused');
  },
  /** Входящие — окно поверх: открыть или закрыть, вернув тот вид, откуда открыли. */
  /** Свернуть или развернуть группу (решение 271): пузыри прячутся, остаётся плашка «название · N». */
  fold(key: string) {
    actions.setFolded(key, !state.folded.includes(key));
  },
  /** Свернуть (true) или развернуть (false) группу — без переключения туда-обратно. */
  setFolded(key: string, on: boolean) {
    if (state.folded.includes(key) === on) return;
    const folded = on ? [...state.folded, key] : state.folded.filter((x) => x !== key);
    set({ folded });
    try {
      localStorage.setItem('ekran:folded', JSON.stringify(folded));
    } catch {
      /* браузер не хранит — до перезагрузки */
    }
  },
  /** Входящие и Галерея — два окна из строки внизу (решение 262): открыто одно; нажал соседнюю кнопку — окно сменилось. */
  toggleInbox() {
    set({ view: state.view === 'inbox' ? state.inboxFrom : 'inbox', open: null, spotlight: false, pics: false });
  },
  toggleIdeas() {
    const opening = state.view !== 'ideas';
    set({ view: opening ? 'ideas' : state.inboxFrom, open: null, spotlight: false, pics: false });
    if (opening) actions.seeIdeas();
  },
  /** Где закреплённая задача (пузырь pinned-where): на граф, к виджету слева — он мигает. */
  showWidget(id: string) {
    set({ view: 'graph', open: null, pics: false, spotlight: false });
    window.setTimeout(() => {
      const el = document.querySelector<HTMLElement>(`.shelf[data-id="${CSS.escape(id)}"]`);
      if (!el) return;
      el.classList.remove('is-flash');
      void el.offsetWidth;
      el.classList.add('is-flash');
      window.setTimeout(() => el.classList.remove('is-flash'), 1700);
    }, 380);
  },
  /** Окно Идей открыто — новые идеи увидены, «+N» у лампочки гаснет. */
  seeIdeas() {
    const t = Date.now();
    try {
      localStorage.setItem('ekran:ideasSeen', String(t));
    } catch {}
    set({ ideasSeen: t });
  },
  openPics() {
    set({ pics: true, spotlight: false, menu: null, ...(state.view === 'inbox' || state.view === 'ideas' ? { view: state.inboxFrom } : {}) });
  },
  /** «Разбить на части» (hold-split): пузырь закипает, Claude получает просьбу и разбивает задачу на шаги-пузыри. */
  /** Остановить «Разбить на части»: пузырь перестаёт кипеть, Claude не разбивает (или получает «стоп», если уже взялся). */
  async unsplit(id: string) {
    await post({ type: 'unsplit', id });
    await load();
  },
  async split(id: string) {
    // сначала просьба, потом метка: ⌘Z отменяет последнее — метку, а она забирает с собой и просьбу
    await post({ type: 'comment', bubbleId: id, text: state.settings.content === 'en' ? 'Split this task into parts — separate step bubbles.' : 'Разбей эту задачу на части — отдельными пузырями-шагами.' });
    await post({ type: 'split', id });
    await load();
    actions.did('Попросил Claude разбить на части', 'Asked Claude to split it');
  },
  /** Виджет перетащили: at — левый верхний угол в долях экрана; null — вернуть в колонку слева. */
  async pinMove(id: string, at: { x: number; y: number } | null) {
    // место меняется сразу, не дожидаясь сервера: иначе виджет на миг прыгал бы обратно
    set((s) => {
      const g = s.data.graph;
      if (!g) return {};
      return { data: { ...s.data, graph: { ...g, bubbles: g.bubbles.map((b) => (b.id === id ? (at ? { ...b, pinAt: at } : (({ pinAt: _gone, ...rest }) => rest)(b)) : b)) } } };
    });
    await post({ type: 'pinMove', id, at });
    await load();
    actions.did(at ? 'Виджет переставлен' : 'Виджет вернулся в колонку слева', at ? 'Widget moved' : 'Widget is back in the left column');
  },
  async pin(id: string, pinned: boolean) {
    await post({ type: 'pin', id, pinned });
    await load();
    const b = state.data.graph?.bubbles.find((x) => x.id === id);
    if (pinned) return actions.did('Закреплено слева', 'Pinned to the side');
    if (b && !b.archived) {
      // граф показывает, куда пузырь вернулся: ставит его в центр и коротко подсвечивает
      window.setTimeout(() => {
        set((s) => ({ wasIn: id, wasN: (s.wasN ?? 0) + 1 }));
        actions.fly('center', id);
      }, 350);
      return actions.did('Откреплено, снова на графе', 'Unpinned, back on the graph');
    }
    actions.did('Откреплено, лежит на Изнанке', 'Unpinned, on the Underside');
  },
  async focus(id: string | null) {
    await post({ type: 'focus', id });
    await load();
  },
  /** Группы на графе — руками: перенести пузырь, дать название и цвет, переставить.
   *  В экране без тем первый такой перенос заодно превращает группы в темы (adopt, решение 209) — одной записью и одной отменой. */
  async topic(id: string, topic: string, pos?: Record<string, { x: number; y: number }>) {
    await post({ type: 'topic', id, topic, pos, adopt: adopting() });
    await load();
  },
  async topicSet(id: string, change: { title?: string; hue?: number }) {
    await post({ type: 'topicSet', id, ...change });
    await load();
  },
  async topicNew(id: string, at?: { x: number; y: number } | null, pos?: Record<string, { x: number; y: number }>) {
    await post({ type: 'topicNew', id, at: at ?? undefined, pos, adopt: adopting() });
    await load();
    actions.did('Вынесено в новую группу', 'Moved to a new group');
  },
  async topicMerge(from: string, to: string, pos?: Record<string, { x: number; y: number }>, wasFolded = false) {
    await post({ type: 'topicMerge', from, to, pos, adopt: adopting() });
    merges.push({ from, folded: wasFolded });
    await load();
    const title = state.data.graph?.topics?.find((x) => x.id === to)?.title ?? to;
    actions.did(`Группы соединены в «${title}»`, `Groups joined into “${title}”`);
  },
  async topicPlace(pos: Record<string, { x: number; y: number }>) {
    await post({ type: 'topicPlace', pos, adopt: adopting() });
    await load();
  },
  async topicOrder(ids: string[]) {
    await post({ type: 'topicOrder', ids });
    await load();
  },
  async visit() {
    if (state.shot) return;
    await post({ type: 'visit' });
  },
  async ack(id: string) {
    set((s) => {
      const unread = { ...s.unread };
      delete unread[id];
      return { acks: { ...s.acks, [id]: new Date().toISOString() }, seen: { ...s.seen, [id]: new Date().toISOString() }, unread };
    });
    if (!state.shot) await post({ type: 'ack', id });
  },
  /** Отметить пузырь непрочитанным: синяя точка возвращается и стоит, пока его не откроют. */
  async unread(id: string) {
    set((s) => ({ unread: { ...s.unread, [id]: new Date().toISOString() } }));
    track('unread', { b: id });
    if (!state.shot) await post({ type: 'unread', id });
  },
  /** Окно «Что нового» закрыто: версии до этой пользователь видел, при входе их больше не показываем. */
  async seenVersion(version: number) {
    if (state.shot) return;
    await post({ type: 'seenVersion', version });
  },
  /** Пожелание разработчику кнопкой в верхней панели. Куда оно ляжет, решает сервер: во «Входящие» или в копилку до обновления. */
  async wish(text: string) {
    return (await post({ type: 'wish', text })) as { where: 'inbox' | 'kept'; id: string };
  },
  /** Одноразовая подсказка закрыта: больше её не показываем. */
  async hint(id: string) {
    set((s) => ({ data: { ...s.data, state: { ...s.data.state, hints: { ...(s.data.state.hints ?? {}), [id]: new Date().toISOString() } } } }));
    if (!state.shot) await post({ type: 'hint', id });
  },
  async replay() {
    const s = await post({ type: 'replay' });
    set({ since: s.lastVisit ?? null, acks: {}, morning: 'summary', settingsOpen: false });
    await load();
  },
  async settings(patch: Partial<Settings>) {
    set((s) => ({ settings: { ...s.settings, ...patch } }));
    await post({ type: 'settings', patch });
  },
  openBubble(id: string, origin?: { x: number; y: number } | null) {
    set({ open: id, origin: origin ?? null, nav: 0, menu: null, spotlight: false });
  },
  /** Перейти к соседнему пузырю, не закрывая отчёт: смахивание, стрелки на клавиатуре, стрелки по краям. */
  /** К соседнему пузырю (dir) или сразу к названному из того же ряда (toId) — так работают точки под отчётом. */
  step(dir: 1 | -1, toId?: string) {
    const d = state.data;
    if (!d.graph || !state.open) return false;
    const order = neighborsOf(d.graph, d.reports, d.comments, state.open);
    const to = toId && order.includes(toId) ? toId : order[order.indexOf(state.open) + dir];
    if (!to || to === state.open) return false;
    // перелистывание — не переход по ссылке: кнопку «назад» оно не копит (назад — это смахнуть в другую сторону)
    set({ open: to, origin: null, nav: dir, menu: null, trail: state.trail });
    if (state.view === 'graph') actions.fly('center', to);
    return true;
  },
  /** Из отчёта — во «Входящие», к исходному сообщению. Запоминаем, куда возвращаться. */
  toMessage(id: string) {
    set({ open: null, view: 'inbox', side: 'front', inboxHover: id, returnTo: id });
  },
  /** Вернуться в отчёт, из которого перешли по ссылке или во «Входящие». */
  back() {
    if (state.view === 'inbox' && state.returnTo && !state.open) {
      const id = state.returnTo;
      set({ view: state.inboxFrom, open: id, origin: null, inboxHover: null });
      return;
    }
    const id = state.trail[state.trail.length - 1];
    if (!id) return;
    const b = state.data.graph?.bubbles.find((x) => x.id === id);
    set({ open: id, origin: null, ...(b ? { side: b.archived ? ('back' as const) : ('front' as const) } : {}) });
  },
  close() {
    const id = state.open;
    set((s) => ({ open: null, nav: 0, wasIn: id ?? s.wasIn, wasN: s.wasN + (id ? 1 : 0) }));
    // отчёт сворачивается в свой пузырь, и граф ставит этот пузырь в центр
    if (id && state.view === 'graph') actions.fly('center', id);
  },
  /** Переворот на Изнанку и обратно. */
  flipTo(side: Side) {
    if (state.side === side || state.flip !== 'idle') return;
    set({ open: null, menu: null, view: 'graph' });
    if (reducedMotion(state)) {
      set({ side });
      return;
    }
    // Ровный круг из кнопки, как смена темы на сайтах: браузер снимает экран «до», мы меняем сторону,
    // и новая сторона проявляется внутри круга, растущего из кнопки. Без обода и эффектов на краю — только ровный круг.
    const doc = document as Document & { startViewTransition?: (cb: () => Promise<void>) => { ready: Promise<void>; finished: Promise<void> } };
    if (!doc.startViewTransition) {
      set({ side });
      return;
    }
    const b = document.querySelector('.sideswitch')?.getBoundingClientRect();
    const x = b ? b.left + b.width / 2 : 48;
    const y = b ? b.top + b.height / 2 : window.innerHeight - 40;
    const r = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y)) + 24;
    set({ flip: 'circle' });
    const vt = doc.startViewTransition(
      () =>
        new Promise<void>((done) => {
          flushSync(() => set({ side, shade: { x, y } }));
          // граф рисуется на холсте; даём ему нарисовать первый кадр новой стороны
          window.setTimeout(done, 90);
        }),
    );
    const ms = 760;
    const ease = 'cubic-bezier(0.7, 0, 0.25, 1)';
    vt.ready
      .then(() => {
        const root = document.documentElement;
        root.animate({ clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] }, { duration: ms, easing: ease, pseudoElement: '::view-transition-new(root)' });
        // тень у края — внутри самого круга: её радиус растёт тем же расчётом и в том же потоке, что и круг, поэтому не отстаёт
        document.querySelector<HTMLElement>('.flip-shade')?.animate({ ['--sb' as string]: ['0px', `${r}px`], opacity: [1, 1, 1, 0] }, { duration: ms, easing: ease, fill: 'forwards' });
      })
      .catch(() => {});
    vt.finished.finally(() => flushSync(() => set({ flip: 'idle', shade: null })));
  },
  fly(kind: 'bubble' | 'fit' | 'zoom' | 'center', id?: string, k?: number) {
    set((s) => ({ fly: { kind, id, k, n: (s.fly?.n ?? 0) + 1 } }));
  },
};

/* ───────────── Адрес: #/ · #/b/<id> · #/inbox · #/back · #/back/b/<id> ───────────── */

function readHash() {
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  const patch: Partial<UIState> = { view: 'graph', side: 'front', open: null };
  let i = 0;
  if (parts[i] === 'back') {
    patch.side = 'back';
    i++;
  }
  if (parts[i] === 'inbox' || parts[i] === 'list' || parts[i] === 'board' || parts[i] === 'ideas') {
    patch.view = parts[i] as View;
    i++;
  }
  if (parts[i] === 'b' && parts[i + 1]) patch.open = decodeURIComponent(parts[i + 1]);
  return patch;
}

let writtenOpen: string | null = null;
let writtenView: View = 'graph';
function writeHash(s: UIState) {
  let h = '#/';
  if (s.side === 'back') h += 'back/';
  if (s.view !== 'graph') h += `${s.view}/`;
  if (s.open) h += `b/${encodeURIComponent(s.open)}`;
  if (h === (location.hash || '#/')) return;
  // Открытие отчёта — отдельная запись в истории: стрелка «назад» в панели браузера возвращает к прежнему.
  const push = (!!s.open && s.open !== writtenOpen) || (s.view === 'inbox' && writtenView !== 'inbox');
  writtenOpen = s.open;
  writtenView = s.view;
  history[push ? 'pushState' : 'replaceState'](null, '', location.pathname + location.search + h);
}

set(readHash());
if (params.get('group') === 'date') set({ archiveGroup: 'date' });
if (params.has('time')) set({ timeOpen: true });
window.addEventListener('hashchange', () => set(readHash()));
subscribe(() => writeHash(state));

export const urlParams = params;

// Хранилище одно на страницу: если его код изменился, честнее перезагрузить экран целиком.
if (import.meta.hot) import.meta.hot.accept(() => location.reload());

/* ───────────── Журнал действий ─────────────
   Что пользователь открыл и когда: пузырь, свёрнутая часть, вкладка, лента времени. Без текста. Копится здесь и раз в три секунды
   уходит программе, та дописывает файл usage.jsonl рядом с данными. В режиме снимка (shot=1) ничего не пишется. */
const usageQ: Record<string, unknown>[] = [];
export function track(e: string, extra: { b?: string | null; x?: string; s?: number } = {}) {
  if (state.shot) return;
  usageQ.push({ at: new Date().toISOString(), e, ...(extra.b ? { b: extra.b } : {}), ...(extra.x ? { x: extra.x } : {}), ...(extra.s != null ? { s: Math.round(extra.s) } : {}) });
}
function flushUsage() {
  if (!usageQ.length) return;
  const events = usageQ.splice(0, usageQ.length);
  void fetch('/api/usage', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ events }), keepalive: true }).catch(() => {});
}
const usageSeen = () => ({ open: state.open, view: state.view, side: state.side, timeOpen: state.timeOpen, filtersOpen: state.filtersOpen, settingsOpen: state.settingsOpen, spotlight: state.spotlight, morning: state.morning, pics: state.pics });
let usagePrev = usageSeen();
let usageOpenAt = Date.now();
listeners.add(() => {
  const was = usagePrev;
  const s = usageSeen();
  usagePrev = s;
  if (s.open !== was.open) {
    if (was.open) track('close', { b: was.open, s: (Date.now() - usageOpenAt) / 1000 });
    if (s.open) {
      track('open', { b: s.open });
      usageOpenAt = Date.now();
    }
  }
  if (s.view !== was.view) track('view', { x: s.view });
  if (s.side !== was.side) track('side', { x: s.side });
  if (s.timeOpen && !was.timeOpen) track('time');
  if (s.filtersOpen && !was.filtersOpen) track('filters');
  if (s.settingsOpen && !was.settingsOpen) track('settings');
  if (s.spotlight && !was.spotlight) track('search');
  if (s.morning !== was.morning && s.morning !== 'off') track('summary', { x: s.morning });
  // окно «Медиа» — как отдельный вид: пользуются ли им
  if (s.pics && !was.pics) track('view', { x: 'pics' });
});
if (typeof window !== 'undefined') {
  window.setInterval(flushUsage, 3000);
  window.addEventListener('pagehide', () => {
    if (state.open) track('close', { b: state.open, s: (Date.now() - usageOpenAt) / 1000 });
    track('leave');
    flushUsage();
  });
  // раскрыл свёрнутую часть отчёта: какую именно — по её имени, без текста
  document.addEventListener(
    'toggle',
    (ev) => {
      const el = ev.target;
      if (el instanceof HTMLDetailsElement && el.open && el.closest('.sheet')) track('fold', { b: state.open, x: el.dataset.block ?? el.className.split(' ')[0] ?? 'row' });
    },
    true,
  );
}
