import type { Bubble, Comment, Fragment, Graph, Message, NowLine, Report, Status } from './types';

export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** Группа пузырей на графе: тема проекта, а пока тем нет — вид работы. */
export type Group = { id: string; title: string; titleEn?: string; hue: number; pos?: { x: number; y: number } };
/** В проекте заведены темы: пузыри делятся по ним (о чём задача), а не по виду работы. */
export const byTopic = (g: Graph) => (g.topics?.length ?? 0) > 0;
const NO_TOPIC: Group = { id: '', title: 'Без темы', titleEn: 'No topic', hue: 265 };
/* Темы называет сам разговор, поэтому их названия — на языке, на котором человек говорит с Claude, а не на языке интерфейса
   (правило пользователя: интерфейс у него английский, а говорит он по-русски — и пузыри по-русски). Английское название темы не показываем. */
const ownWords = (t: Group): Group => (t.titleEn ? { ...t, titleEn: undefined } : t);
export function groupsOf(g: Graph): Group[] {
  if (!byTopic(g)) return g.categories;
  const topics = g.topics!.map(ownWords);
  return g.bubbles.some((b) => !b.topic || !g.topics!.some((t) => t.id === b.topic)) ? [...topics, NO_TOPIC] : topics;
}
/** Грязные оранжево-оливковый и оливковый сдвигаются к оранжевому и салатовому — как в screen.mjs и на сервере (решение 185). */
export const cleanHue = (h: number) => (h > 59 && h < 80 ? 55 : h > 92 && h < 118 ? 120 : Math.round(h));
/** Какими темами станут группы при первом переносе руками (решение 209): виды работы, в которых есть пузыри, — с теми же id и цветом. Как на сервере. */
export function groupsAsTopics(g: Graph): Group[] {
  const used = new Set(g.bubbles.map((b) => b.category));
  return g.categories.filter((c) => used.has(c.id)).map((c) => ({ id: c.id, title: c.title, hue: cleanHue(c.hue) }));
}
/** Задачи группы на лицевом графе — что прячет «Спрятать группу до…» (решение 306): без идей, Изнанки и виджетов. */
export const groupMembers = (g: Graph, key: string) => g.bubbles.filter((b) => !b.archived && b.status !== 'idea' && !b.pinned && groupId(g, b) === key);
/**
 * Готовые задачи группы, которые можно принять разом (пузырь group-accept): готова, с отчётом, не шаг живой цели
 * (шаг примется вместе с целью), у цели все шаги готовы. «В работе», «ждёт» и без отчёта — не берутся.
 * Та же мера на сервере (acceptGroup) — там каждая проверяется ещё раз.
 */
export const readyIn = (g: Graph, reports: Record<string, unknown>, key: string) =>
  groupMembers(g, key).filter(
    (b) =>
      b.status === 'done' &&
      !!reports[b.id] &&
      !(b.goal && g.bubbles.some((x) => x.id === b.goal && !x.archived)) &&
      stepsOf(g.bubbles, b.id).every((x) => x.status === 'done'),
  );
export const groupId = (g: Graph, b: Bubble) => (byTopic(g) ? (b.topic && g.topics!.some((t) => t.id === b.topic) ? b.topic : '') : b.category);
/** Оттенки статусов (решение 284): синий — в работе и в очереди, оранжевый — ждёт человека, зелёный — готово, красный — заблокировано. Жёлтого нет. */
export const STATUS_HUE: Partial<Record<Status, number>> = { working: 258, waiting: 52, blocked: 22, done: 152 };
/**
 * Цвет задачи там, где она показана сама по себе: на графе, в списке, в сводке.
 * По статусу красится только живая задача; принятая (на Изнанке) остаётся в цвете своей группы.
 * turn — задачи, где человек уже ответил и ход за Claude: они синие, как «в работе».
 */
export function bubbleHue(g: Graph, b: Bubble | null | undefined, by: 'status' | 'group', turn?: Set<string>): number {
  const own = groupOf(g, b)?.hue ?? 265;
  if (!b || by !== 'status' || b.archived) return own;
  if (turn?.has(b.id)) return STATUS_HUE.working ?? own;
  return STATUS_HUE[b.status] ?? own;
}
export function groupOf(g: Graph, b?: Bubble | null): Group | undefined {
  if (!b) return undefined;
  const id = groupId(g, b);
  return groupsOf(g).find((x) => x.id === id);
}
/** Цепочка «с чего началось»: вверх по связям «продолжение» до первой задачи и те, что выросли из этой. */
export function chainOf(g: Graph, id: string): { up: Bubble[]; next: Bubble[] } {
  const up: Bubble[] = [];
  const seen = new Set([id]);
  let cur = id;
  for (let i = 0; i < 12; i++) {
    const l = g.links.find((x) => x.kind === 'continues' && x.from === cur && !seen.has(x.to));
    const o = l && g.bubbles.find((b) => b.id === l.to);
    if (!o) break;
    up.unshift(o);
    seen.add(o.id);
    cur = o.id;
  }
  const next = g.links
    .filter((x) => x.kind === 'continues' && x.to === id)
    .map((x) => g.bubbles.find((b) => b.id === x.from))
    .filter((b): b is Bubble => !!b)
    .sort((a, b) => +new Date(a.createdAt) - +new Date(b.createdAt));
  return { up, next };
}

/** Детерминированный хэш строки → [0, 1). Нужен, чтобы раскладка не прыгала между перезагрузками. */
export function hash01(s: string, salt = 0): number {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 13;
  h = Math.imul(h, 0x5bd1e995);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

export const RADIUS = [0, 46, 56, 68, 82, 98] as const;
export const radiusOf = (b: Pick<Bubble, 'weight'>) => RADIUS[b.weight] ?? 56;
/** Размер по числу связей: без связей — самый маленький, четыре и больше — самый большой. */
export const radiusByLinks = (degree: number) => RADIUS[Math.min(5, 1 + degree)];

export type Lang = 'ru' | 'en';

const MONTHS_RU = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const pad = (n: number) => String(n).padStart(2, '0');
export const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

export function fmtTime(iso: string | number) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fmtDay(iso: string | number, lang: Lang = 'ru') {
  const d = new Date(iso);
  return lang === 'ru' ? `${d.getDate()} ${MONTHS_RU[d.getMonth()]}` : `${MONTHS_EN[d.getMonth()]} ${d.getDate()}`;
}

/** «сегодня, 11:40» · «вчера, 19:05» · «12 ноября» */
export function fmtWhen(iso: string | number, lang: Lang = 'ru', now = new Date()) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—'; // даты нет или она испорчена: прочерк, а не «NaN»
  if (sameDay(d, now)) return `${lang === 'ru' ? 'сегодня' : 'today'}, ${fmtTime(iso)}`;
  const y = new Date(now);
  y.setDate(y.getDate() - 1);
  if (sameDay(d, y)) return `${lang === 'ru' ? 'вчера' : 'yesterday'}, ${fmtTime(iso)}`;
  return `${fmtDay(iso, lang)}, ${fmtTime(iso)}`;
}

export function plural(n: number, one: string, few: string, many: string) {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

/** Статус пузыря на момент времени t — для ползунка времени. */
/**
 * Был ли пузырь на этой стороне графа в момент t. Лицевая сторона: уже появился, ещё не ушёл на Изнанку и не был идеей.
 * Изнанка: уже был убран. Так лента времени показывает прошлое по-настоящему — вместе с тем, что потом приняли и убрали.
 */
export function shownAt(b: Bubble, t: number, side: 'front' | 'back'): boolean {
  if (+new Date(b.createdAt) > t) return false;
  const gone = b.archived ? +new Date(b.archived.at) <= t : false;
  if (side === 'back') return gone;
  return !gone && statusAt(b, t) !== 'idea';
}

export function statusAt(b: Bubble, t: number): Status {
  let s: Status = 'new';
  let seen = false;
  for (const e of b.history ?? []) {
    if (e.type !== 'status') continue;
    if (+new Date(e.at) <= t) {
      s = e.to ?? s;
      seen = true;
    } else if (!seen && e.from) {
      return e.from;
    } else break;
  }
  return seen ? s : (b.history ?? []).some((e) => e.type === 'status') ? s : b.status;
}

export type ChangeKind = 'waiting' | 'done' | 'new' | 'updated';
export interface Change {
  bubble: Bubble;
  kind: ChangeKind;
  /** Что именно произошло — человеческой фразой. */
  what: string;
  at: string;
  created: boolean;
  from?: Status;
}

/** Что изменилось с момента `since` — основа утренней сводки. Действия самого пользователя не считаются. */
export function changesSince(
  graph: Graph,
  comments: Comment[],
  since: string | null | undefined,
  lang: Lang = 'ru',
  acks: Record<string, string> = {},
  /** Пузыри, которые пользователь сам отметил непрочитанными. */
  unread: Record<string, string> = {},
): Change[] {
  if (!since && !Object.keys(unread).length) return [];
  const base = since ? +new Date(since) : Date.now();
  const out: Change[] = [];
  const L = (ru: string, en: string) => (lang === 'ru' ? ru : en);
  for (const b of graph.bubbles) {
    // отложенное до срока молчит везде: ни в сводке, ни во «Входящих» (пузырь later-hide)
    if (asleep(b)) continue;
    // открыл пузырь — значит, видел всё, что было в нём до этого момента
    const t0 = Math.max(base, acks[b.id] ? +new Date(acks[b.id]) : 0);
    const events = (b.history ?? []).filter((e) => +new Date(e.at) > t0 && e.by !== 'user');
    const replies = commentsOf(comments, b.id).filter((c) => c.author === 'claude' && +new Date(c.at) > t0);
    if (!events.length && !replies.length) {
      // нового нет, но пользователь сам попросил вернуться к этому пузырю
      if (unread[b.id] && !b.archived) out.push({ bubble: b, kind: 'updated', what: L('Отмечено непрочитанным', 'Marked unread'), at: unread[b.id], created: false });
      continue;
    }
    const created = events.some((e) => e.type === 'created');
    const statusEvents = events.filter((e) => e.type === 'status');
    const first = statusEvents[0];
    const at = [...events.map((e) => e.at), ...replies.map((c) => c.at)].sort().pop()!;
    let kind: ChangeKind;
    let what: string;
    if (b.archived && events.some((e) => e.type === 'archived')) {
      kind = 'done';
      what = L('Закрыто и убрано на Изнанку', 'Closed and moved to the Underside');
    } else if (b.status === 'waiting' || b.status === 'blocked') {
      kind = 'waiting';
      what = b.status === 'blocked' ? L('Нужно твоё действие', 'Needs your action') : L('Ждёт тебя', 'Waiting for you');
    } else if (b.status === 'done' && (statusEvents.length || created)) {
      kind = 'done';
      what = L('Готово', 'Done');
    } else if (created) {
      kind = 'new';
      what = b.status === 'working' ? L('Появилось и уже в работе', 'New and already in progress') : L('Появилось', 'New');
    } else {
      kind = 'updated';
      what = replies.length ? L('Claude ответил на комментарий', 'Claude replied to your comment') : L('Обновлено', 'Updated');
    }
    out.push({ bubble: b, kind, what, at, created, from: first?.from });
  }
  const order: Record<ChangeKind, number> = { waiting: 0, done: 1, new: 2, updated: 3 };
  return out.sort((a, b) => order[a.kind] - order[b.kind] || b.bubble.weight - a.bubble.weight || a.bubble.title.localeCompare(b.bubble.title));
}

export interface Span {
  start: number;
  end: number;
  bubble: string | null;
  /** Индекс фрагмента в message.fragments. */
  index: number;
}

/** Находит фрагменты в тексте сообщения. Возвращает сплошное покрытие текста отрезками и список ненайденных. */
export function resolveFragments(m: Message): { spans: Span[]; missing: Fragment[]; covered: number } {
  const found: Span[] = [];
  const missing: Fragment[] = [];
  m.fragments.forEach((f, index) => {
    let start = -1;
    let end = -1;
    if (f.quote) {
      start = m.text.indexOf(f.quote);
      if (start >= 0) end = start + f.quote.length;
    } else if (f.from && f.to) {
      start = m.text.indexOf(f.from);
      if (start >= 0) {
        const e = m.text.indexOf(f.to, start);
        if (e >= 0) end = e + f.to.length;
      }
    }
    if (start < 0 || end < 0) missing.push(f);
    else found.push({ start, end, bubble: f.bubble, index });
  });
  found.sort((a, b) => a.start - b.start);
  const spans: Span[] = [];
  let cursor = 0;
  let covered = 0;
  for (const f of found) {
    const s = Math.max(f.start, cursor);
    if (f.end <= s) continue;
    if (s > cursor) spans.push({ start: cursor, end: s, bubble: null, index: -1 });
    spans.push({ ...f, start: s });
    covered += f.end - s;
    cursor = f.end;
  }
  if (cursor < m.text.length) spans.push({ start: cursor, end: m.text.length, bubble: null, index: -1 });
  const meaningful = m.text.replace(/\s+/g, '').length || 1;
  const coveredMeaningful = spans.filter((s) => s.bubble).reduce((n, s) => n + m.text.slice(s.start, s.end).replace(/\s+/g, '').length, 0);
  return { spans, missing, covered: coveredMeaningful / meaningful };
}

/* Комментарии по пузырям (ревизия 02.12.2026): раньше каждый расчёт перебирал все комментарии на каждый пузырь —
   при 500 пузырях и 1500 комментариях это ~700 тыс. сравнений на кадр. Теперь они группируются один раз на массив:
   новый массив приходит, только когда комментарии изменились. */
const byBubble = new WeakMap<Comment[], Map<string, Comment[]>>();
const NONE: Comment[] = [];
export function commentsOf(comments: Comment[], id: string): Comment[] {
  let m = byBubble.get(comments);
  if (!m) {
    m = new Map();
    for (const c of comments) {
      const list = m.get(c.bubbleId);
      if (list) list.push(c);
      else m.set(c.bubbleId, [c]);
    }
    byBubble.set(comments, m);
  }
  return m.get(id) ?? NONE;
}
/** На какие вопросы отчёта пузыря пользователь уже ответил (номера вопросов). */
/** На какие вопросы отвечает комментарий: одна фраза может закрыть сразу несколько (answerTo + answersAlso). */
export const answersOf = (c: Comment): string[] => (c.answerTo ? [c.answerTo, ...(c.answersAlso ?? [])] : []);
export const answeredOf = (comments: Comment[], id: string) => new Set(commentsOf(comments, id).filter((c) => c.author === 'user').flatMap(answersOf));

/**
 * Когда пользователь последний раз написал про пузырь в главном чате: его слова привязаны к пузырю.
 * В счёт — только сообщения про этот пузырь: письмо про другое чужих вопросов не снимает (проект, 07.12.2026).
 * Напоминание, которое поставил Claude, — не слова пользователя (пузырь why-new). Один проход по сообщениям на весь список.
 */
const wordsBy = new WeakMap<Message[], Map<string, number>>();
export function chatWordsAt(messages: Message[], bubbleId: string): number {
  let m = wordsBy.get(messages);
  if (!m) {
    m = new Map();
    for (const x of messages) {
      if ((x as { foreign?: boolean }).foreign || x.wish || (x as { remind?: unknown }).remind) continue;
      const at = +new Date(x.at) || 0;
      for (const f of x.fragments ?? []) if (f?.bubble && at > (m.get(f.bubble) ?? 0)) m.set(f.bubble, at);
    }
    wordsBy.set(messages, m);
  }
  return m.get(bubbleId) ?? 0;
}

/**
 * Вопросы, которые пользователь обошёл (замечания из проекта, 07.12.2026, три за день: «если я не ответил на вопросы, что-то пошло
 * не так, и вопрос уже неуместный — зачем ты мне его показываешь»). После вопроса он написал — в чате или в этом пузыре своими
 * словами, — а на вопрос не ответил: вопрос уходит из-под поля ввода. Claude, ответив на сообщение, решает: снять (dropped)
 * или показать снова с причиной (kept — время вопроса сдвигается). У старых частей без времени вопрос не уходит.
 * Та же мерка — в screen.mjs (passedQs): экран и команды видят одни и те же вопросы.
 */
export function passedOf(report: Report | undefined, comments: Comment[], bubbleId: string, messages: Message[]): Set<string> {
  const out = new Set<string>();
  const last = chatWordsAt(messages, bubbleId);
  const mine = commentsOf(comments, bubbleId).filter((c) => c.author === 'user' && !c.answerTo).map((c) => +new Date(c.at));
  for (const bl of report?.blocks ?? []) {
    if (bl.type !== 'needs') continue;
    const blockAt = +new Date(bl.changedAt ?? bl.addedAt ?? 0) || 0;
    for (const q of bl.items) {
      // keep и later — Claude перепроверил вопрос: обойдённым он снова станет только от слов пользователя после этого (как passedQs)
      const at = Math.max(blockAt, +new Date(q.kept?.at ?? 0) || 0, +new Date(q.later?.at ?? 0) || 0);
      if (at && (last > at || mine.some((x) => x > at))) out.add(q.id);
    }
  }
  return out;
}

/** Сервер отказал по делу («сначала шаги цели», «статус уже сменился»): страница покажет это плашкой, а не промолчит. */
export class Refused extends Error {
  name = 'Refused';
}
/** Счётчик записей на сервер: растёт, когда действие ушло и когда на него пришёл ответ. По нему страница узнаёт,
    что данные, запрошенные до действия, уже устарели, и не применяет их (иначе только что нажатое на миг откатывалось). */
let writes = 0;
export const writeEpoch = () => writes;
export async function post(action: Record<string, unknown>) {
  writes++;
  let res: Response;
  try {
    res = await fetch('/api/action', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(action) });
  } finally {
    writes++;
  }
  const json = await res.json().catch(() => ({ ok: false, error: 'bad response' }));
  if (!json.ok) throw new Refused(json.error ?? 'action failed');
  return json.result;
}

/** Файл в разговор пузыря: ложится в папку медиа этого пузыря, в ответ — путь для комментария. */
export const UPLOAD_MAX = 50 * 1024 * 1024;
export async function upload(bubbleId: string, file: File, name = file.name) {
  if (file.size > UPLOAD_MAX) throw new Error(document.documentElement.lang === 'en' ? 'the file is over 50 MB' : 'файл больше 50 МБ');
  const res = await fetch(`/api/upload?bubble=${encodeURIComponent(bubbleId)}&name=${encodeURIComponent(name)}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file });
  const json = await res.json().catch(() => ({ ok: false, error: 'bad response' }));
  if (!json.ok) throw new Error(json.error ?? 'upload failed');
  return json.result as { path: string; name: string; size: number };
}
export const isImageName = (p: string) => /\.(png|jpe?g|webp|gif|svg|avif)$/i.test(p);

/** Версии файлов из media (их присылает сервер): тот же файл после замены получает новый адрес — браузер не держит старое видео. */
let mediaVer: Record<string, string> = {};
export const setMediaVer = (v: unknown) => {
  mediaVer = v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, string>) : {};
};
export const media = (src: string) => {
  if (/^(https?:|data:|\/)/.test(src)) return src;
  const v = !src.includes('?') && typeof mediaVer[src] === 'string' ? mediaVer[src] : '';
  return `/media/${src}${v ? `?v=${encodeURIComponent(v)}` : ''}`;
};

/** Пузыри, от которых зависит этот (связь depends) и которые ещё не готовы. Та же логика, что в `screen ready`. */
export function blockersOf(graph: Graph, b: Bubble): Bubble[] {
  return graph.links
    .filter((l) => l.kind === 'depends' && l.from === b.id)
    .map((l) => graph.bubbles.find((x) => x.id === l.to))
    .filter((t): t is Bubble => !!t && t.status !== 'done' && !t.archived);
}

/**
 * Где цепочка «ждёт задачу» упирается в пользователя: первая незаконченная задача по связям depends (и дальше по цепочке),
 * которая ждёт его ответа или действия. Пока она стоит, Claude эту задачу не возьмёт — значит, она не «в очереди».
 * turn — пузыри, где пользователь своё уже сделал (claudeTurn): там ход за Claude, цепочка не стоит.
 * Раньше карточка писала «Следующая на очереди. Возьмусь сразу после», а вся цепочка ждала ответа (пузырь why-new).
 */
export function userStopOf(graph: Graph, b: Bubble, turn?: Set<string>): Bubble | null {
  const seen = new Set([b.id]);
  let level = blockersOf(graph, b);
  while (level.length) {
    const next: Bubble[] = [];
    for (const x of level) {
      if (seen.has(x.id)) continue;
      seen.add(x.id);
      if ((x.status === 'waiting' || x.status === 'blocked') && !turn?.has(x.id)) return x;
      next.push(...blockersOf(graph, x));
    }
    level = next;
  }
  return null;
}

/** Строка под пузырём и в отчёте, когда цепочка стоит на пользователе: ответ нужен там, а не здесь. */
export function stopLine(stop: Bubble, ru: boolean, brief?: boolean): string {
  const act = stop.status === 'blocked';
  if (brief) return ru ? `${act ? 'нужно твоё действие' : 'ответь'} в «${stop.title}»` : `${act ? 'your action is needed' : 'answer'} in “${stop.title}”`;
  return ru ? `ждёт твоего ${act ? 'действия' : 'ответа'} в «${stop.title}»` : `waits for your ${act ? 'action' : 'answer'} in “${stop.title}”`;
}

/** Все вопросы к пользователю из блоков `needs` отчёта. */
type NeedItem = Extract<Report['blocks'][number], { type: 'needs' }>['items'][number];
export function questionsOf(report: Report | undefined) {
  const out: (NeedItem & { blockId: string })[] = [];
  for (const b of report?.blocks ?? []) if (b.type === 'needs') for (const q of b.items) out.push({ ...q, blockId: b.id });
  return out;
}

/**
 * Вопросы пузыря одной меркой для всего экрана и для команд (questions в screen.mjs):
 * open — без ответа и не сняты; shown — из них те, что ещё стоят над полем ввода: не обойдены (см. passedOf)
 * и не отложены Claude («ответ пока не нужен», later — такой вопрос виден тихо, без кнопок: пузырь logic-audit-3);
 * bypassed — обойдённые: он написал про пузырь, не ответив, и вопрос ждёт, пока Claude его перепроверит; later — отложенные.
 * Раньше отчёт, «ход за Claude», граф и поле ввода считали открытые вопросы каждый по-своему, и экран
 * в одном месте писал «ответь на вопрос справа», а справа вопроса не было (пузырь why-new).
 */
export function openQsOf(report: Report | undefined, comments: Comment[], bubbleId: string, messages: Message[] = []) {
  const answered = answeredOf(comments, bubbleId);
  const passed = passedOf(report, comments, bubbleId, messages);
  const open = questionsOf(report).filter((q) => !q.dropped && !answered.has(q.id));
  return { open, shown: open.filter((q) => !passed.has(q.id) && !q.later), bypassed: open.filter((q) => passed.has(q.id)), later: open.filter((q) => !passed.has(q.id) && !!q.later) };
}

/**
 * Вариант ответа «Поправить» («Поправить план», «Change it»): голым словом он Claude ничего не говорит — тот переспрашивал.
 * Такой вариант открывает короткое поле «что поменять» и уходит вместе с текстом (пузырь logic-audit-3).
 */
export const isFixOption = (label: string) => /^(поправ|измени|change|edit)/i.test(label.trim());
/** Ключ черновика: какой вопрос пузыря сейчас ждёт текста «что поменять» (id вопроса или пусто). */
export const fixOpenKey = (bubbleId: string) => `open:fix:${bubbleId}`;

/**
 * «Нужно от тебя» (bubble.needs) — это и есть вопрос, который Claude снял, отложил или который ты обошёл: тогда над полем ввода его не ставим.
 * Сравнивается только с текущим «нужно»: старый снятый вопрос про другое плашку не прячет (раньше прятал насовсем, пузырь logic-audit-3).
 */
export function needsGone(bubble: Bubble, report: Report | undefined, qs: { bypassed: { question: string }[]; later: { question: string }[] }): boolean {
  const norm = (s: string) => s.toLowerCase().replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const need = norm(bubble.needs ?? '');
  if (!need) return false;
  const gone = [...questionsOf(report).filter((q) => q.dropped), ...qs.bypassed, ...qs.later];
  return gone.some((q) => {
    const n = norm(q.question);
    return !!n && (need.includes(n) || n.includes(need));
  });
}

/** Когда пузырь последний раз встал «ждёт»: ответ из прошлого круга вопросов нового «ждёт» не закрывает. */
export const waitSince = (b: Bubble) => +new Date([...(b.history ?? [])].reverse().find((e) => e.type === 'status' && e.to === b.status)?.at ?? 0) || 0;

/**
 * Когда Claude последний раз сам решил, что дальше: сменил статус или заново сказал, что нужно от тебя
 * (status с тем же статусом и --needs пишет в историю «нужно: …»). Слова, сказанные до этого, ход за Claude не держат:
 * он уже ответил — новым вопросом или делом для тебя (пузырь mcp-events-wake: пузырь «нужно действие», а плашка
 * над полем писала «Ответ у Claude — Claude продолжит»).
 */
export function claudeMoveAt(b: Bubble): number {
  const h = b.history ?? [];
  for (let i = h.length - 1; i >= 0; i--) {
    const e = h[i];
    if (e.by === 'claude' && (e.type === 'status' || (e.type === 'note' && /^(нужно|needed): /.test(e.note ?? '')))) return +new Date(e.at) || 0;
  }
  return 0;
}

/**
 * Ход за Claude, хотя статус говорит другое: пользователь своё уже сделал. Одна мерка ответа для любого статуса
 * и любого способа ответить — кнопкой, своими словами в пузыре, словами в главном чате (пузырь logic-audit-3):
 * 1. написал в пузыре своими словами, а Claude ещё не прочитал;
 * 2. ответил на вопрос (кнопкой или «свой ответ»), Claude ещё не взял ответ, и других вопросов к нему не осталось;
 * 3. «ждёт»: ответил на все живые вопросы, хоть на один — после того, как пузырь встал «ждёт»;
 * 4. написал про пузырь в главном чате (или в пузыре), не ответив кнопкой: вопрос обойдён, Claude его ещё не перепроверил.
 * Если после его слов Claude сам поставил «ждёт» или «нужно действие» (claudeMoveAt) — ход снова за пользователем.
 * Кроме «в работе»: там ход и так за Claude. Выводится из данных, а не хранится. Та же мерка — turnOf в screen.mjs.
 */
export function turnOf(b: Bubble, report: Report | undefined, comments: Comment[], messages: Message[] = []): boolean {
  if (b.archived || b.status === 'working') return false;
  const mine = commentsOf(comments, b.id).filter((c) => c.author === 'user');
  const sec = (at: string | number) => Math.floor(+new Date(at) / 1000);
  const since = b.status === 'waiting' || b.status === 'blocked' ? sec(claudeMoveAt(b)) : 0;
  const after = (at: string | number) => sec(at) >= since;
  // 1. написал своими словами, а не кнопкой: ход перешёл к Claude, даже если вопросы ещё открыты
  // непрочитанные слова — всегда ход Claude, даже если он потом сменил статус: он их ещё не прочёл, ответа на них нет
  // (стресс-тест logic-audit-2: слова в пузыре, затем status blocked — экран писал «нужно твоё действие», а слова висели)
  if (mine.some((c) => !c.read && !c.answerTo)) return true;
  // сработавшее напоминание ждёт твоего «Готово» или «Отложить», а не ответа на вопрос — это не ход Claude
  if (b.status === 'waiting' && b.reminded) return false;
  const live = questionsOf(report).filter((q) => !q.dropped);
  if (!live.length) return false;
  const { open, shown, bypassed } = openQsOf(report, comments, b.id, messages);
  // остался вопрос, на который он ещё не ответил, — ход за ним
  if (shown.length) return false;
  // 2. ответ, который Claude ещё не взял (кнопкой в готовом пузыре, в «нужно действие» — как в «ждёт»)
  if (mine.some((c) => !c.read && answersOf(c).length > 0 && after(c.at))) return true;
  // 3. «ждёт»: ответил на все живые вопросы, хоть на один — после того, как пузырь встал «ждёт»;
  // старый ответ из прошлого круга не делает ход Claude (пузырь why-new)
  if (b.status === 'waiting' && open.every((q) => q.later)) {
    const w = sec(waitSince(b));
    if (mine.some((c) => answersOf(c).length > 0 && sec(c.at) >= w)) return true;
  }
  // 4. вопрос обойдён: его слова про пузырь (в главном чате тоже) пришли после вопроса, а Claude ещё не записал ответ и не перепроверил вопрос
  if (bypassed.length) {
    const word = Math.max(chatWordsAt(messages, b.id), ...mine.filter((c) => !c.answerTo).map((c) => +new Date(c.at) || 0));
    if (word && after(word)) return true;
  }
  return false;
}

/** Пузыри, где ход за Claude (turnOf). messages — сообщения главного чата: ответ словами там тоже ответ. */
export function claudeTurn(graph: Graph, reports: Record<string, Report>, comments: Comment[], messages: Message[] = []): Set<string> {
  const out = new Set<string>();
  for (const b of graph.bubbles) if (turnOf(b, reports[b.id], comments, messages)) out.add(b.id);
  return out;
}

export type GuideWhy = 'answer' | 'accept' | 'fresh';

/**
 * Куда вести пользователя дальше: сначала пузыри, где нужен его ответ, потом готовое без «Принять»,
 * потом то, где с прошлого захода появилось новое. Порядок внутри — по весу, затем по свежести.
 */
export function guideQueue(graph: Graph, reports: Record<string, Report>, comments: Comment[], since: string | null | undefined, acks: Record<string, string> = {}): { bubble: Bubble; why: GuideWhy }[] {
  const turn = claudeTurn(graph, reports, comments);
  const live = graph.bubbles.filter((b) => !b.archived && b.status !== 'idea' && !asleep(b));
  const order = (a: Bubble, b: Bubble) => b.weight - a.weight || +new Date(b.updatedAt) - +new Date(a.updatedAt);
  const out: { bubble: Bubble; why: GuideWhy }[] = [];
  const seen = new Set<string>();
  const add = (list: Bubble[], why: GuideWhy) => {
    for (const b of [...list].sort(order)) {
      if (seen.has(b.id)) continue;
      seen.add(b.id);
      out.push({ bubble: b, why });
    }
  };
  add(live.filter((b) => (b.status === 'waiting' || b.status === 'blocked') && !turn.has(b.id)), 'answer');
  add(live.filter((b) => b.status === 'done' && !turn.has(b.id)), 'accept');
  const fresh = new Set(changesSince(graph, comments, since, 'ru', acks).map((c) => c.bubble.id));
  add(live.filter((b) => fresh.has(b.id)), 'fresh');
  return out;
}

/** Следующий пузырь после текущего в этой очереди (по кругу). */
/**
 * Соседи открытого пузыря — для перехода «к следующему» смахиванием или стрелкой.
 * Порядок тот же, что в списке: сначала то, что ждёт пользователя, потом готовое, потом то, что в работе.
 * У пузыря с Изнанки соседи — Изнанка (по дате ухода), у идеи — другие идеи.
 */
export function neighborsOf(graph: Graph, reports: Record<string, Report>, comments: Comment[], currentId: string): string[] {
  const cur = graph.bubbles.find((b) => b.id === currentId);
  if (!cur) return [];
  const byWeight = (a: Bubble, b: Bubble) => b.weight - a.weight || +new Date(b.updatedAt) - +new Date(a.updatedAt);
  if (cur.archived) return graph.bubbles.filter((b) => b.archived).sort((a, b) => +new Date(b.archived!.at) - +new Date(a.archived!.at)).map((b) => b.id);
  if (cur.status === 'idea') return graph.bubbles.filter((b) => !b.archived && b.status === 'idea').sort(byWeight).map((b) => b.id);
  // отложенное до срока листается только среди отложенного — в точках под обычным отчётом его нет (пузырь later-hide)
  if (asleep(cur)) return graph.bubbles.filter((b) => asleep(b)).sort((a, b) => +new Date(a.remind!.at) - +new Date(b.remind!.at)).map((b) => b.id);
  const turn = claudeTurn(graph, reports, comments);
  const rank = (b: Bubble) => (turn.has(b.id) ? 1 : b.status === 'waiting' || b.status === 'blocked' ? 0 : b.status === 'done' ? 2 : b.status === 'working' ? 3 : 4);
  return graph.bubbles
    .filter((b) => !b.archived && b.status !== 'idea' && !asleep(b))
    .sort((a, b) => rank(a) - rank(b) || byWeight(a, b))
    .map((b) => b.id);
}

export function guideNext<T extends { bubble: Bubble }>(queue: T[], currentId: string | null): T | null {
  const rest = queue.filter((q) => q.bubble.id !== currentId);
  if (!rest.length) return null;
  const i = queue.findIndex((q) => q.bubble.id === currentId);
  return i < 0 ? rest[0] : (queue[(i + 1) % queue.length].bubble.id === currentId ? rest[0] : queue[(i + 1) % queue.length]);
}

/* ───────────── очередь Claude ───────────── */

export interface QueueSpot {
  /** Место в очереди: 1 — следующая. */
  n: number;
  of: number;
  /** Задачи, которых эта ждёт (связь depends с незаконченной). */
  waits: string[];
}

/**
 * В каком порядке Claude возьмёт новые задачи. То, что в работе, в очередь не входит: у него свой значок.
 * Порядок: заданный явно (screen queue) → готовые раньше ждущих → по весу → по возрасту. Ждущая всегда стоит после той, кого ждёт.
 * Задача, чья цепочка ждёт пользователя (userStopOf), в очередь не входит: сама она не сдвинется, номер и «следующая» были бы неправдой.
 * Тот же расчёт — queueList в screen.mjs.
 */
/** «Новая», которая ждёт внешнего (генерацию, лимит сервиса; screen status … new --waits): чего ждёт, пока не прошло 6 часов. Как extWait в screen.mjs. */
export const EXT_WAIT_MS = 6 * 3600e3;
export function extWaitOf(b: Bubble, now = Date.now()): { why: string } | null {
  const w = b.status === 'new' && !b.archived ? b.waitsFor : undefined;
  return w?.why && now - +new Date(w.at) < EXT_WAIT_MS ? { why: w.why } : null;
}
/** Почему новая задача не в очереди, хотя её никто не ждёт: остановил человек, цель на паузе, шаг незапущенной цели, ждёт внешнего. */
export function offQueueOf(graph: Graph, b: Bubble): { kind: 'stopped' | 'goal' | 'step' | 'ext'; why: string; goal?: Bubble } | null {
  if (b.status !== 'new' || b.archived) return null;
  if (b.stopped) return { kind: 'stopped', why: b.stopped.why };
  if (b.autopilot && !b.autopilot.on) return { kind: 'goal', why: '' };
  const goal = b.goal ? graph.bubbles.find((x) => x.id === b.goal) : undefined;
  if (goal && !goal.autopilot?.on) return { kind: 'step', why: '', goal };
  const ext = extWaitOf(b);
  if (ext) return { kind: 'ext', why: ext.why };
  return null;
}

export function queueOf(graph: Graph, turn?: Set<string>): Map<string, QueueSpot> {
  const out = new Map<string, QueueSpot>();
  const by = new Map(graph.bubbles.map((b) => [b.id, b]));
  const finished = (id: string) => {
    const t = by.get(id);
    return !t || t.status === 'done' || !!t.archived;
  };
  const waitsOf = (b: Bubble) => graph.links.filter((l) => l.kind === 'depends' && l.from === b.id && !finished(l.to)).map((l) => l.to);
  const explicit = graph.queue ?? [];
  const pos = (b: Bubble) => (explicit.includes(b.id) ? explicit.indexOf(b.id) : Infinity);
  // цель с шагами в очередь не встаёт — встают её шаги, пока автопилот включён (решение 239; как queueList в screen.mjs)
  const auto = (b: Bubble) => (b.goal && by.get(b.goal)?.autopilot?.on ? 0 : 1);
  const list = graph.bubbles
    // остановленное человеком («стоп», пауза цели) само не берётся — номера нет (пузырь logic-audit; как queueList в screen.mjs)
    // ждёт внешнего — тоже без номера: Claude её не возьмёт, пока не придёт то, чего ждём (пузырь logic-audit)
    .filter((b) => !b.archived && b.status === 'new' && !b.stopped && !b.autopilot && !asleep(b) && !(b.goal && !by.get(b.goal)?.autopilot?.on) && !extWaitOf(b) && !userStopOf(graph, b, turn))
    .sort((a, b) => (pos(a) === pos(b) ? 0 : pos(a) - pos(b)) || auto(a) - auto(b) || Math.min(dueRank(a), 3) - Math.min(dueRank(b), 3) || (waitsOf(a).length ? 1 : 0) - (waitsOf(b).length ? 1 : 0) || b.weight - a.weight || +new Date(a.createdAt) - +new Date(b.createdAt));
  // ждущая не может стоять раньше той, кого ждёт
  for (let pass = 0; pass < list.length; pass++) {
    let moved = false;
    for (let i = 0; i < list.length; i++) {
      const j = Math.max(...waitsOf(list[i]).map((id) => list.findIndex((x) => x.id === id)));
      if (j > i) {
        const [it] = list.splice(i, 1);
        list.splice(j, 0, it);
        moved = true;
        break;
      }
    }
    if (!moved) break;
  }
  list.forEach((b, i) => out.set(b.id, { n: i + 1, of: list.length, waits: waitsOf(b) }));
  return out;
}

/** Что значит статус — одной строкой над действиями: статус ставит Claude, человек выбирает действие (решение 260). */
const STATUS_HINT: Record<Status, { ru: string; en: string }> = {
  idea: { ru: 'Идея: Claude её не возьмёт, пока не скажешь «берём». Не трогали две недели — тускнеет, месяц — уходит на Изнанку.', en: 'An idea: Claude won’t take it until you say “take it”. Untouched for two weeks it fades, after a month it goes to the Underside.' },
  new: { ru: 'Ждёт Claude: возьмётся по очереди.', en: 'Waiting for Claude: it will be taken in turn.' },
  working: { ru: 'Claude делает её сейчас.', en: 'Claude is working on it now.' },
  waiting: { ru: 'Ждёт твоего ответа на вопрос в отчёте.', en: 'Waiting for your answer in the report.' },
  blocked: { ru: 'Без тебя не сдвинуть: ответ — в отчёте.', en: 'Stuck without you: see the report.' },
  done: { ru: 'Claude закончил и проверил. Посмотри и прими.', en: 'Claude finished and checked. Review and accept.' },
};
/** Подсказка под статусом. Новая задача, чья цепочка стоит на твоём ответе, — не «возьмётся по очереди» (пузырь bubble-stress). */
export function statusHintOf(graph: Graph | null | undefined, bubble: Bubble, turns: Set<string>, lang: 'ru' | 'en'): string {
  // «возьмётся по очереди» — только у того, что правда в очереди (пузырь logic-audit)
  const off = graph ? offQueueOf(graph, bubble) : bubble.stopped ? { kind: 'stopped' as const, why: '' } : null;
  if (off?.kind === 'stopped') return lang === 'en' ? 'You stopped it: Claude won’t take it until you put it back to work.' : 'Ты остановил: Claude её не возьмёт, пока не вернёшь в работу.';
  if (off?.kind === 'goal') return lang === 'en' ? 'The goal is paused: its steps wait until you start it.' : 'Цель на паузе: шаги ждут, пока ты её запустишь.';
  if (off?.kind === 'step') return lang === 'en' ? 'A step of a goal that is not running: it starts when the goal is started.' : 'Шаг цели, которая не запущена: пойдёт, когда запустишь цель.';
  if (off?.kind === 'ext' && !(graph && userStopOf(graph, bubble, turns))) return lang === 'en' ? `Waits for something outside: ${off.why}. Claude takes it when it is ready.` : `Ждёт внешнего: ${off.why}. Claude возьмёт, когда будет готово.`;
  if (graph && bubble.status === 'new' && !bubble.archived && userStopOf(graph, bubble, turns)) return lang === 'en' ? 'Not queued yet: it waits for your answer in another task. Answer there, and Claude takes it in turn.' : 'Пока не в очереди: ждёт твоего ответа в другой задаче. Ответишь там — Claude возьмётся по очереди.';
  // «ждёт» без вопроса и «нужно действие»: «ответ на вопрос в отчёте» звал искать вопрос, которого нет (находка S4 разбора проекта студии) — говорим, что нужно
  const need = (bubble.needs ?? '').trim();
  if ((bubble.status === 'waiting' || bubble.status === 'blocked') && turns.has(bubble.id)) return lang === 'en' ? 'You answered — Claude’s turn.' : 'Ты ответил — ход за Claude.';
  if (need && bubble.status === 'waiting' && (bubble.noButtons || bubble.reminded)) return lang === 'en' ? `Waiting for you: ${need}` : `Ждёт тебя: ${need}`;
  if (need && bubble.status === 'blocked') return lang === 'en' ? `Stuck without you: ${need}` : `Без тебя не сдвинуть: ${need}`;
  return STATUS_HINT[bubble.status][lang];
}

/** Карточка «Твой ход» в отчёте: чей ход и что именно нужно. Чистая функция — её же проверяет стресс-тест статусов (screen/tools/stress.mjs). */
export interface TurnCard {
  tone: 'you' | 'claude' | 'done' | 'idle';
  title: string;
  text: string;
}
export function turnCardOf(
  graph: Graph,
  reports: Record<string, Report>,
  comments: Comment[],
  bubble: Bubble,
  o: { turn: boolean; openQs: { id: string; question: string }[]; lang: 'ru' | 'en'; turns?: Set<string>; now?: number },
): TurnCard | null {
  const ru = o.lang !== 'en';
  const t = (a: string, b: string) => (ru ? a : b);
  const turns = o.turns ?? claudeTurn(graph, reports, comments);
  // Цепочка «ждёт задачу» упирается в пользователя — ход за ним там, а не «возьмусь сразу после» (пузырь why-new)
  const stop = bubble.status === 'new' || bubble.status === 'waiting' || bubble.status === 'blocked' ? userStopOf(graph, bubble, turns) : null;
  const clean = (s: string) => s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  const stopSays = () => {
    const s = stop!;
    // «Сначала A, а она ждёт B» — только если B и правда за A. Раньше бралась первая задача из тех, кого ждём, даже когда
    // B стоит среди них напрямую: «Сначала «Стресс-тест», а она ждёт «Красная плашка»», хотя стресс-тест плашку не ждёт (пузырь bubble-stress)
    const direct = blockersOf(graph, bubble);
    const reaches = (from: Bubble) => {
      const seen = new Set<string>();
      let level = [from];
      while (level.length) {
        const next: Bubble[] = [];
        for (const x of level) {
          if (x.id === s.id) return true;
          if (seen.has(x.id)) continue;
          seen.add(x.id);
          next.push(...blockersOf(graph, x));
        }
        level = next;
      }
      return false;
    };
    const first = direct.some((x) => x.id === s.id) ? undefined : direct.find(reaches);
    const ask = s.needs ?? openQsOf(reports[s.id], comments, s.id).open[0]?.question;
    const link = `[${t(`«${s.title}»`, `“${s.title}”`)}](#/b/${encodeURIComponent(s.id)})`;
    const via = first && first.id !== s.id ? t(`Сначала «${first.title}», а она ждёт «${s.title}». `, `First “${first.title}”, and it waits for “${s.title}”. `) : '';
    // ты сам отложил ту задачу до срока: она ждёт тебя, но не сейчас — так и говорим (пузырь bubble-stress)
    const later = asleep(s, o.now) && s.remind ? t(`Ты отложил её до ${remindWhen(s.remind.at, o.lang)}. `, `You postponed it until ${remindWhen(s.remind.at, o.lang)}. `) : '';
    return {
      tone: 'you' as const,
      title: s.status === 'blocked' ? t(`Нужно твоё действие в ${link}`, `Your action is needed in ${link}`) : t(`Ждёт твоего ответа в ${link}`, `Waits for your answer in ${link}`),
      text: `${via}${later}${ask ? t(`Там вопрос: ${clean(ask)} `, `The question there: ${clean(ask)} `) : ''}${t('Ответишь там — эта задача сама встанет в очередь.', 'Answer there, and this task joins the queue by itself.')}`,
    };
  };
  const name = (bid: string) => `«${graph.bubbles.find((x) => x.id === bid)?.title ?? bid}»`;
  if (bubble.archived) return { tone: 'idle', title: bubble.archived.by === 'user' ? t('Принято', 'Accepted') : t('Снято', 'Dropped'), text: bubble.archived.reason ?? t('Лежит на Изнанке. От тебя ничего не нужно.', 'It is on the Underside. Nothing is needed from you.') };
  // ответил — об этом уже говорит значок статуса наверху; отдельная карточка «Ты ответил — я берусь» была лишней (01.12.2026)
  if (o.turn) return null;
  if (asleep(bubble, o.now) && bubble.remind) {
    // отложено до срока: не «в очереди» и не «нужно действие» — просто молчит до своего дня (пузырь later-hide)
    const when = remindWhen(bubble.remind.at, o.lang);
    return { tone: 'idle', title: t(`Отложено до ${when}`, `Postponed until ${when}`), text: bubble.remind.who === 'claude' ? t('Claude вернётся к задаче сам. От тебя ничего не нужно. Нужно раньше — напиши справа.', 'Claude comes back to it by itself. Nothing is needed from you. Need it sooner — say so on the right.') : t('В свой срок задача вернётся на граф сама.', 'On the date the task comes back to the graph by itself.') };
  }
  if (bubble.status === 'waiting' || bubble.status === 'blocked') {
    // Просить ответ без вопроса нельзя: человек не понимает, чего от него хотят.
    // Нет ни вопроса, ни слов «что нужно» — говорим, чего пузырь ждёт на деле: другую задачу или объяснения Claude.
    const held = !o.openQs.length && !bubble.needs ? blockersOf(graph, bubble) : [];
    if (o.openQs.length || bubble.needs) return { tone: 'you', title: o.openQs.length ? o.openQs[0].question : bubble.needs!, text: o.openQs.length ? t('Ответь справа — там кнопки.', 'Answer on the right — the buttons are there.') : bubble.status === 'blocked' ? t('Сделал — нажми кнопку на красной плашке над полем ввода.', 'Done it? Press the button on the red plate above the input box.') : t('Напиши справа или скажи в чате.', 'Write on the right or say it in chat.') };
    if (held.length && stop) return stopSays();
    if (held.length) return { tone: 'idle', title: t(`Ждёт задачу ${held.map((x) => `«${x.title}»`).join(', ')}`, `Waits for ${held.map((x) => `“${x.title}”`).join(', ')}`), text: t('От тебя здесь ничего не нужно.', 'Nothing is needed from you here.') };
    return { tone: 'idle', title: t('Claude не написал, чего здесь ждёт', 'Claude did not say what this waits for'), text: t('Спроси его справа — ответит здесь же.', 'Ask on the right — the answer comes here.') };
  }
  if (bubble.status === 'done') {
    // Закончена ли задача — главный вопрос вернувшегося. Отвечаем на него прямо, словами Claude, если он их оставил.
    const why = [...(bubble.history ?? [])].reverse().find((e) => e.type === 'status' && e.to === 'done')?.note;
    return { tone: 'done', title: t('Задача закончена. Осталось только принять', 'The task is finished. Just accept it'), text: `${why ? `${why.replace(/[.\s]+$/, '')}. ` : ''}${t('Кнопка «Принять» — справа. Не то — напиши там же, что не так.', 'The Accept button is on the right. If it is off, say what is wrong there.')}` };
  }
  if (bubble.status === 'idea') return { tone: 'idle', title: t('Это идея — делать ещё не решили', "It's an idea — not decided yet"), text: t('Это идея. Взять в работу или снять — справа.', 'An idea. Take it or drop it — on the right.') };
  if (bubble.status === 'working') return { tone: 'claude', title: t('Задача ещё не закончена — я работаю', "Not finished yet — I'm working"), text: t('От тебя ничего не нужно. Когда закончу или понадобится решение, здесь это будет написано.', 'Nothing is needed from you. When I finish or need a decision, it will say so here.') };
  // «стоп» или пауза цели — человек велел не трогать: не «возьмусь», а «стоит, пока не вернёшь» (пузырь logic-audit)
  // цепочка ждёт тебя — это важнее «ждёт внешнего»: ответишь там, и задача пойдёт (стресс-тест logic-audit-2)
  const off0 = offQueueOf(graph, bubble);
  const off = off0?.kind === 'ext' && stop ? null : off0;
  if (off?.kind === 'stopped') return { tone: 'idle', title: t('Ты остановил эту задачу', 'You stopped this task'), text: t('Claude её не трогает. Вернуть в работу — справа.', 'Claude leaves it alone. Put it back to work — on the right.') };
  // цель на паузе и шаг незапущенной цели — не «возьмусь, когда закончу» (пузырь logic-audit)
  if (off?.kind === 'goal') return { tone: 'idle', title: t('Цель на паузе', 'The goal is paused'), text: t('Шаги ждут. Запустишь — пойдут сами по порядку.', 'The steps wait. Start it, and they run in order by themselves.') };
  if (off?.kind === 'step') return { tone: 'idle', title: t(`Ждёт запуска цели «${off.goal!.title}»`, `Waits for the goal “${off.goal!.title}” to start`), text: t('Запустишь цель — этот шаг пойдёт в свой черёд.', 'Start the goal, and this step runs in its turn.') };
  if (off?.kind === 'ext') return { tone: 'idle', title: t('Ждёт внешнего', 'Waits for something outside'), text: t(`${off.why}. От тебя ничего не нужно: Claude возьмёт, когда будет готово.`, `${off.why}. Nothing is needed from you: Claude takes it when it is ready.`) };
  // новая задача не в очереди: цепочка, которую она ждёт, стоит на твоём ответе
  if (stop) return stopSays();
  // новая задача стоит в очереди: говорим, какая она по счёту и чего ждёт
  const spot = queueOf(graph, turns).get(bubble.id);
  return {
    tone: 'idle',
    title: !spot ? t('Ещё не начато', 'Not started yet') : spot.n === 1 ? t('Следующая на очереди', 'Next in line') : t(`В очереди: ${spot.n}-я из ${spot.of}`, `Queued: #${spot.n} of ${spot.of}`),
    text: spot?.waits.length ? t(`Ждёт задачу ${spot.waits.map(name).join(', ')}. Возьмусь сразу после неё.`, `Waits for ${spot.waits.map(name).join(', ')}. I will take it right after.`) : (bubble.weight ?? 1) >= 2 ? t('Дойдёт очередь — запущу ей отдельный чат. Нужно раньше — напиши справа.', 'When its turn comes, I start a separate chat for it. Need it sooner — say so on the right.') : t('Возьмусь, когда закончу то, что в работе. Нужно раньше — напиши справа.', 'I will take it once the current work is done. Need it sooner — say so on the right.'),
  };
}

/** Одна строка «чей ход и что нужно»: её показывают отчёт (рядом со статусом) и граф (под пузырём вблизи). */
export interface TurnLine {
  who: 'you' | 'claude' | 'idle';
  text: string;
  /** Это не пояснение, а действие, которое идёт прямо сейчас над этой задачей. */
  live?: boolean;
}

export function turnLineOf(
  graph: Graph,
  bubble: Bubble,
  o: {
    turn: boolean;
    lang: 'ru' | 'en';
    now?: { main?: NowLine; helpers?: NowLine[] };
    queue?: Map<string, QueueSpot>;
    openQs?: number;
    /** Сколько помощников сейчас работает над задачей. */
    helpers?: number;
    /** Что вышло: главная фраза отчёта. Передана — готовый пузырь тоже получает строку (на графе). */
    result?: string;
    /** Коротко, для подписи под пузырём: слово статуса там стоит отдельно, повторять его не нужно. */
    brief?: boolean;
    /** Сторож жив: ответ на экране дойдёт до чата сам. false — дойдёт только с сообщением в чат, и так и надо сказать. */
    awake?: boolean;
    /** Пузыри, где ход за Claude (claudeTurn): цепочка через них не считается ждущей пользователя. */
    turns?: Set<string>;
    /** У задачи свой отдельный чат: молчит он — дело не в главном чате и не в его задаче. */
    chat?: boolean;
  },
): TurnLine | null {
  if (bubble.archived) return null;
  const ru = o.lang !== 'en';
  const titleOf = (id?: string | null) => graph.bubbles.find((b) => b.id === id)?.title;
  // сторож не ждёт — «Claude продолжит сам» было бы неправдой: ответ висел, пока человек не написал в чат (07.12.2026)
  if (o.turn && o.awake === false) return { who: 'you', text: o.brief ? (ru ? 'увижу, когда напишешь в чат' : "I'll see it when you write in the chat") : ru ? 'ты ответил — Claude увидит это, когда ты напишешь в чат' : "you answered — Claude will see it when you write in the chat" };
  if (o.turn) return { who: 'claude', text: o.brief ? (ru ? 'Claude продолжит сам' : 'Claude will carry on') : ru ? 'ты ответил — Claude продолжит сам' : 'you answered — Claude will carry on' };
  switch (bubble.status) {
    case 'waiting':
    case 'blocked':
      // в словах «что нужно» может стоять ссылка на пузырь с вопросом: в строке показываем её название
      if (bubble.needs) return { who: 'you', text: bubble.needs.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1') };
      // ни вопроса, ни слов «что нужно», а задача ждёт другую: от человека ничего не требуется — так и говорим
      if (!o.openQs) {
        const held = blockersOf(graph, bubble);
        // задача, которую ждём, сама ждёт пользователя: ход за ним, а не «от тебя ничего не нужно» (пузырь why-new)
        const stop = held.length ? userStopOf(graph, bubble, o.turns) : null;
        if (stop) return { who: 'you', text: stopLine(stop, ru, o.brief) };
        if (held.length) return { who: 'idle', text: `${ru ? (o.brief ? 'после' : 'ждёт задачу') : o.brief ? 'after' : 'waits for'} «${held[0].title}»` };
      }
      if (o.openQs == null) return { who: 'you', text: ru ? 'нужен твой ответ: открой пузырь' : 'your answer is needed: open the bubble' };
      return { who: 'you', text: o.openQs ? (ru ? 'ответь на вопрос справа' : 'answer the question on the right') : ru ? 'Claude не написал, что нужно: спроси его' : 'Claude did not say what is needed: ask' };
    case 'working': {
      const main = o.now?.main;
      const live = main?.bubble === bubble.id ? main.text : o.now?.helpers?.find((h) => h.bubble === bubble.id)?.text;
      if (live) return { who: 'claude', text: live, live: true };
      // у помощника ещё нет своей строки, но задача не стоит: не говорить про неё «занят другим»
      if (o.helpers) return { who: 'claude', text: ru ? (o.helpers > 1 ? `работают субагенты: ${o.helpers}` : 'работает субагент') : o.helpers > 1 ? `subagents at work: ${o.helpers}` : 'a subagent is working', live: true };
      // цель с запущенным автопилотом сама не делается — делаются её шаги: «чат молчит, напиши ему» было неправдой (пузырь logic-audit)
      if (bubble.autopilot?.on) {
        const steps = stepsOf(graph.bubbles, bubble.id);
        const done = steps.filter((x) => x.status === 'done').length;
        return { who: 'claude', text: o.brief ? (ru ? `шаги: ${done} из ${steps.length}` : `steps: ${done} of ${steps.length}`) : ru ? `идут шаги цели: готово ${done} из ${steps.length}` : `the goal's steps are running: ${done} of ${steps.length} done` };
      }
      // у задачи свой отдельный чат, и он молчит: «ждёт, пока Claude закончит другое» было бы неправдой —
      // главный чат её не делает, ждать его нечего (пузырь why-new)
      if (o.chat) return { who: 'idle', text: o.brief ? (ru ? 'чат задачи молчит — напиши в него' : 'the task chat is idle — write to it') : ru ? 'отдельный чат этой задачи сейчас молчит: напиши в него, и он продолжит' : "this task's own chat is idle now: write to it and it will carry on" };
      const other = main ? titleOf(main.bubble) : undefined;
      if (main && o.brief) return { who: 'claude', text: ru ? 'Claude сейчас на другой задаче' : 'Claude is on another task now' };
      if (main) return { who: 'claude', text: other ? (ru ? `ждёт, пока Claude закончит «${other}»` : `waits until Claude finishes “${other}”`) : main.text };
      if (o.brief) return { who: 'idle', text: ru ? 'чат молчит — напиши ему' : 'the chat is idle — write to it' };
      return { who: 'idle', text: ru ? 'чат сейчас молчит: напиши ему, и он продолжит' : 'the chat is idle now: write to it and it will carry on' };
    }
    case 'new': {
      const off0 = offQueueOf(graph, bubble);
      const off = off0?.kind === 'ext' && userStopOf(graph, bubble, o.turns) ? null : off0;
      if (off?.kind === 'stopped') return { who: 'idle', text: o.brief ? (ru ? 'остановил ты' : 'you stopped it') : ru ? 'ты остановил: Claude не трогает, пока не вернёшь в работу' : 'you stopped it: Claude leaves it until you put it back to work' };
      if (off?.kind === 'goal') return { who: 'idle', text: o.brief ? (ru ? 'цель на паузе' : 'goal paused') : ru ? 'цель на паузе: шаги ждут запуска' : 'the goal is paused: its steps wait for a start' };
      if (off?.kind === 'ext') return { who: 'idle', text: o.brief ? (ru ? `ждёт: ${off.why}` : `waits: ${off.why}`) : ru ? `ждёт внешнего: ${off.why}` : `waits for something outside: ${off.why}` };
      // цепочка упирается в пользователя: Claude сам не возьмёт, пока он не ответит там (пузырь why-new)
      const stop = userStopOf(graph, bubble, o.turns);
      if (stop) return { who: 'you', text: stopLine(stop, ru, o.brief) };
      const q = (o.queue ?? queueOf(graph, o.turns)).get(bubble.id);
      if (q?.waits.length) return { who: 'claude', text: (o.brief ? (ru ? 'после ' : 'after ') : ru ? 'ждёт другую задачу: ' : 'waits for: ') + q.waits.map((id) => `«${titleOf(id) ?? id}»`).join(', ') };
      // шаг цели, которую ещё не запустили или поставили на паузу (решение 257): сам Claude его не возьмёт
      const goal = bubble.goal ? graph.bubbles.find((x) => x.id === bubble.goal) : null;
      if (goal && !goal.autopilot?.on) return { who: 'claude', text: ru ? (o.brief ? 'ждёт запуска цели' : `ждёт, пока запустят цель «${goal.title}»`) : o.brief ? 'waits for the goal to start' : `waits until the goal “${goal.title}” starts` };
      // место в очереди под пузырём уже названо словом статуса
      if (o.brief) return null;
      return { who: 'claude', text: q ? (ru ? `в очереди ${q.n}-я из ${q.of}: Claude возьмёт сам` : `number ${q.n} of ${q.of} in the queue: Claude will take it`) : ru ? 'Claude возьмёт сам' : 'Claude will take it' };
    }
    // В отчёте «готово» строки не получает: про него говорят кнопка «Принять» и сам статус.
    // На графе под готовым пузырём стоит то, что вышло, — главная фраза отчёта.
    case 'done': {
      // жалоба из проекта: починено здесь, а до проекта ещё не дошло — так и говорим (пузырь honest-done)
      const left = bubble.reach?.state === 'here' ? bubble.reach.projects.filter((p) => !(bubble.reach?.seen ?? []).some((s) => s.project === p)) : [];
      if (left.length) return { who: 'idle', text: ru ? `починено здесь — у тебя в ${left.join(', ')} ещё нет` : `fixed here — not yet yours in ${left.join(', ')}` };
      return o.result ? { who: 'claude', text: o.result } : null;
    }
    default:
      return null;
  }
}

/**
 * Листание отчётов жестом вбок: один жест — ровно одна карточка.
 * Трекпад после резкого взмаха ещё секунду-две шлёт «хвост» движения. Раньше хвост листал дальше;
 * теперь после шага всё молчит, пока жест не кончится (пауза) или пока поверх хвоста не придёт новый толчок.
 */
export interface SwipeState {
  acc: number;
  last: number;
  fired: boolean;
  firedAt: number;
  prev: number;
}
export const newSwipe = (): SwipeState => ({ acc: 0, last: -1e9, fired: false, firedAt: 0, prev: 0 });
/** Скормить одно событие прокрутки вбок. Возвращает 1 или -1, когда пора листнуть, иначе 0. */
export function swipeFeed(st: SwipeState, dx: number, now: number): -1 | 0 | 1 {
  const ax = Math.abs(dx);
  const gap = now - st.last;
  st.last = now;
  if (gap > 180) {
    // пауза: прошлый жест закончился вместе со своим хвостом
    st.acc = 0;
    st.fired = false;
  } else if (st.fired && now - st.firedAt > 350 && ax > st.prev * 1.6 + 10) {
    // хвост затухает, а тут движение резко выросло — это новый взмах, не дожидаясь паузы
    st.acc = 0;
    st.fired = false;
  }
  st.prev = ax;
  if (st.fired || ax < 2) return 0;
  st.acc += dx;
  if (Math.abs(st.acc) <= 110) return 0;
  const dir = st.acc > 0 ? 1 : -1;
  st.acc = 0;
  st.fired = true;
  st.firedAt = now;
  return dir;
}

/* ───────────── щипок на тачпаде ───────────── */

/**
 * Щипок приходит как колесо с Ctrl: пальцы сводят — deltaY больше нуля. Пока жест идёт, на экране ничего не меняется:
 * мы только копим, насколько пальцы сведены. Жест закончился (пальцы отпущены — событий больше нет) — и если сведено достаточно,
 * закрываем то, что открыто. Так закрытие идёт своим обычным плавным ходом, а не дёргается под пальцами.
 * Конца жеста браузер не сообщает, поэтому конец — это короткая тишина после последнего события.
 */
const PINCH_CLOSE = 20;
const PINCH_QUIET = 130;
const pinch = { sum: 0, timer: 0 };
export function pinchOnEnd(dy: number, close: () => void) {
  pinch.sum += dy;
  clearTimeout(pinch.timer);
  pinch.timer = window.setTimeout(() => {
    const sum = pinch.sum;
    pinch.sum = 0;
    if (sum >= PINCH_CLOSE) close();
  }, PINCH_QUIET);
}

/** Номер версии для человека: «0.25». Ноль впереди честно говорит, что программа ещё растёт; внутри полка остаётся v25.
    «1.0» — когда программа станет готовым продуктом для людей (решение пользователя: «версия 25 — это что, мы быстрее Apple?»). */
export const showVersion = (n: number) => `0.${n}`;

/** Короткое время напоминания: «15:00» сегодня, «завтра 10:00», «чт 10:00», дальше недели — «3 дек. 10:00». */
/** Подпись сработавшего напоминания: вернулся раньше срока (find-snooze) — что нового; иначе заметка напоминания. */
export function firedText(r: { note?: string; early?: string } | undefined, lang: 'ru' | 'en'): string {
  const ru = lang === 'ru';
  const what: Record<string, [string, string]> = { report: ['Claude дописал отчёт', 'Claude updated the report'], reply: ['Claude ответил в разговоре', 'Claude replied in the thread'], status: ['Claude сменил статус', 'Claude changed the status'] };
  if (r?.early) return `${ru ? 'Вернулся раньше' : 'Back early'}: ${(what[r.early] ?? what.report)[ru ? 0 : 1]}${r.note ? ` — ${r.note}` : ''}`;
  return r?.note || (ru ? 'Напоминание' : 'Reminder');
}

export function remindWhen(at: string, lang: 'ru' | 'en'): string {
  const d = new Date(at);
  const n = new Date();
  const hm = d.toLocaleTimeString(lang === 'ru' ? 'ru-RU' : 'en-GB', { hour: '2-digit', minute: '2-digit' });
  const day = (x: Date) => Date.UTC(x.getFullYear(), x.getMonth(), x.getDate());
  const diff = Math.round((day(d) - day(n)) / 864e5);
  if (diff === 0) return hm;
  if (diff === 1) return `${lang === 'ru' ? 'завтра' : 'tomorrow'} ${hm}`;
  if (diff > 1 && diff < 7) return `${d.toLocaleDateString(lang === 'ru' ? 'ru-RU' : 'en-GB', { weekday: 'short' })} ${hm}`;
  return `${d.toLocaleDateString(lang === 'ru' ? 'ru-RU' : 'en-GB', { day: 'numeric', month: 'short' })} ${hm}`;
}

/**
 * Время напоминания из слов (решение 230): «через 2 часа», «через 30 минут», «завтра в 10», «в пятницу в 15:30»,
 * «сегодня 19:00», «через неделю», «пн 9:00», «+2h», «15:00». Без дня — ближайшее такое время; без времени у дня — 9:00.
 */
export function parseRemindWords(input: string, base = new Date()): Date | null {
  // «Через одну неделю.», «в пятницу вечером», «завтра в 10 утра», «in 2 hours», «friday 3pm»
  const NUM: Record<string, number> = { один: 1, одну: 1, одна: 1, одной: 1, a: 1, an: 1, one: 1, пару: 2, пара: 2, два: 2, две: 2, two: 2, три: 3, three: 3, четыре: 4, four: 4, пять: 5, five: 5, шесть: 6, six: 6, семь: 7, seven: 7, восемь: 8, eight: 8, девять: 9, nine: 9, десять: 10, ten: 10, пятнадцать: 15, fifteen: 15, двадцать: 20, twenty: 20, тридцать: 30, thirty: 30, сорок: 40, forty: 40 };
  let t = input.toLowerCase().replace(/ё/g, 'е').replace(/[.,!?;…«»"]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  t = t.replace(/полтора часа/g, '90 минут').replace(/пол ?часа|half an hour/g, '30 минут');
  t = t.split(' ').map((w) => (w in NUM ? String(NUM[w]) : w)).join(' ');
  const S = '(?:^|\\s)';
  const E = '(?=\\s|$)';
  const atTime = (d: Date, h: number | null, m: number) => (d.setHours(h ?? 9, h == null ? 0 : m, 0, 0), d);

  // через N минут / часов / дней / недель / месяцев [в 15]
  let m = new RegExp(`^(?:через|in|\\+)\\s*(\\d+)?\\s*(мин\\S*|m|min\\S*|час\\S*|ч|h|hours?|день|дня|дней|сутки|d|days?|недел\\S*|w|weeks?|месяц\\S*|months?)?(?:\\s+(?:в|at)\\s*(\\d{1,2})(?:[:.](\\d{2}))?)?$`).exec(t);
  if (m) {
    if (!m[1] && !m[2]) return null;
    const n = m[1] ? +m[1] : 1;
    const u = m[2] ?? 'час';
    const d = new Date(base);
    if (/^(мин|m)/.test(u)) return new Date(+base + n * 60e3);
    if (/^(час|ч|h)/.test(u)) return new Date(+base + n * 3600e3);
    if (/^(нед|w)/.test(u)) d.setDate(d.getDate() + 7 * n);
    else if (/^(мес|month)/.test(u)) d.setMonth(d.getMonth() + n);
    else d.setDate(d.getDate() + n);
    return atTime(d, m[3] != null ? +m[3] : null, m[4] ? +m[4] : 0);
  }

  // день, часть дня и время — в любом порядке; лишних слов не остаётся
  const take = (re: string) => {
    const r = new RegExp(re).exec(t);
    if (r) t = (t.slice(0, r.index) + ' ' + t.slice(r.index + r[0].length)).replace(/\s+/g, ' ').trim();
    return r;
  };
  const WD: Record<string, number> = { вс: 0, воскресенье: 0, sun: 0, sunday: 0, пн: 1, понедельник: 1, mon: 1, monday: 1, вт: 2, вторник: 2, tue: 2, tuesday: 2, ср: 3, среда: 3, среду: 3, wed: 3, wednesday: 3, чт: 4, четверг: 4, thu: 4, thursday: 4, пт: 5, пятница: 5, пятницу: 5, fri: 5, friday: 5, сб: 6, суббота: 6, субботу: 6, sat: 6, saturday: 6,
    // «спрячь до пятницы» (find-snooze)
    понедельника: 1, вторника: 2, среды: 3, четверга: 4, пятницы: 5, субботы: 6, воскресенья: 0 };
  let found = false;
  let shift = 0;
  let wd: number | null = null;
  let part: number | null = null;
  let hh: number | null = null;
  let mm = 0;
  if (take(`${S}(?:на следующей неделе|next week)${E}`)) (found = true), (wd = 1);
  let r = take(`${S}(?:(?:до|until)\\s+)?(сегодня|завтра|послезавтра|today|tomorrow|tonight)${E}`);
  if (r) {
    found = true;
    shift = r[1] === 'завтра' || r[1] === 'tomorrow' ? 1 : r[1] === 'послезавтра' ? 2 : 0;
    if (r[1] === 'tonight') part = 19;
  }
  r = take(`${S}(?:(?:в|во|on|до|until)\\s+)?(?:следующ\\S*\\s+|next\\s+)?(${Object.keys(WD).join('|')})${E}`);
  if (r) (found = true), (wd = WD[r[1]]);
  r = take(`${S}(утром|днем|вечером|ночью|morning|afternoon|evening)${E}`);
  if (r) (found = true), (part = /^(утр|morn)/.test(r[1]) ? 9 : /^(дн|after)/.test(r[1]) ? 13 : /^ноч/.test(r[1]) ? 23 : 19);
  r = take(`${S}(?:(?:в|во|at)\\s*)?(\\d{1,2})(?:[:.](\\d{2}))?\\s*(am|pm|утра|дня|вечера|ночи)?${E}`);
  if (r) {
    found = true;
    hh = +r[1];
    mm = r[2] ? +r[2] : 0;
    const suf = r[3] ?? '';
    if ((/^(pm|дня|вечера)$/.test(suf) || (!suf && part != null && part >= 13)) && hh < 12) hh += 12;
    if ((suf === 'am' || suf === 'ночи') && hh === 12) hh = 0;
  }
  if (!found || t.replace(/(?:^|\s)(?:в|во|at|on)(?=\s|$)/g, '').trim()) return null;
  if (hh != null && (hh > 23 || mm > 59)) return null;
  const d = new Date(base);
  d.setDate(d.getDate() + shift);
  atTime(d, hh ?? part, mm);
  if (wd != null) {
    let add = (wd - d.getDay() + 7) % 7;
    if (add === 0 && +d <= +base) add = 7;
    d.setDate(d.getDate() + add);
  } else if (!shift && +d <= +base && hh != null && part == null) d.setDate(d.getDate() + 1);
  return d;
}

/** Сказанное голосом «напомни завтра в 10 позвонить клиенту» → время и о чём. Время ищется в начале или в конце фразы. */
export function splitRemindSpeech(said: string, base = new Date()): { when: Date | null; note: string } {
  const clean = said.trim().replace(/[.,!?;]+$/g, '').replace(/^(напомни(?:ть)? мне|напомни(?:ть)?|remind me|спрячь|спрятать|hide|snooze)\s*/i, '').trim();
  const words = clean.split(/\s+/).filter(Boolean);
  const tidy = (w: string[]) => w.join(' ').replace(/^(—|-|что|чтобы|про|о|об)\s+/i, '').trim();
  for (let n = Math.min(words.length, 7); n >= 1; n--) {
    const head = parseRemindWords(words.slice(0, n).join(' ').replace(/[,—-]+$/, ''), base);
    if (head) return { when: head, note: tidy(words.slice(n)) };
    const tail = parseRemindWords(words.slice(-n).join(' ').replace(/^[,—-]+/, ''), base);
    if (tail) return { when: tail, note: tidy(words.slice(0, -n)) };
  }
  return { when: null, note: clean };
}

type StepLike = { id: string; goal?: string; step?: number; status: string; archived?: unknown };
/**
 * Шаги цели по порядку (решение 257). Считаются все, кроме отменённых и отложенных в идеи: готовый шаг, который
 * приняли отдельно, остаётся в счёте — «3 из 8» не превращается в «1 из 6», номера не сдвигаются.
 */
export function stepsOf<T extends StepLike>(bubbles: T[], goal: string): T[] {
  const no = (x: StepLike) => x.step ?? (parseInt(x.id.split('-').pop() ?? '0', 10) || 0);
  return bubbles.filter((x) => x.goal === goal && x.status !== 'idea' && !(x.archived && x.status !== 'done')).sort((a, b) => no(a) - no(b));
}

/** Прогресс цели (решение 239): сколько шагов готово из скольких и идёт ли автопилот. null — у пузыря нет шагов. */
export function goalProgress(g: { bubbles: (StepLike & { autopilot?: { on: boolean } })[] } | null | undefined, id: string) {
  if (!g) return null;
  const steps = stepsOf(g.bubbles, id);
  if (!steps.length) return null;
  const goal = g.bubbles.find((x) => x.id === id);
  return { done: steps.filter((x) => x.status === 'done').length, total: steps.length, on: !!goal?.autopilot?.on };
}

/** Когда пузырь стал готовым: время последнего перехода в «готово» по истории (или updatedAt). */
export function doneAt(b: { status: string; updatedAt: string; history?: { at: string; type: string; to?: string }[] }) {
  const h = (b.history ?? []).filter((e) => e.type === 'status' && e.to === 'done').at(-1);
  return +new Date(h?.at ?? b.updatedAt);
}
/** «5 мин», «2 ч», «вчера» — сколько прошло (для подписи «Готово последней»). */
export function agoShort(t: number, lang: Lang = 'ru', now = Date.now()) {
  const m = Math.max(0, Math.round((now - t) / 60e3));
  if (m < 1) return lang === 'ru' ? 'только что' : 'just now';
  if (m < 60) return lang === 'ru' ? `${m} мин назад` : `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return lang === 'ru' ? `${h} ч назад` : `${h} h ago`;
  return fmtWhen(t, lang);
}

/** Цвет идей на их странице — фиолетовый, как на рисунке пузыря ideas-rethink (жёлтого нет). */
export const IDEA_HUE = 295;
/** Сколько дней идея лежит нетронутой: 14 — тускнеет на странице идей, 30 — сама уходит на Изнанку «устарела» (screen.mjs). */
export const IDEA_FADE_DAYS = 14;
export const ideaStale = (b: { status: string; archived?: unknown; updatedAt: string }, now = Date.now()) =>
  b.status === 'idea' && !b.archived && now - +new Date(b.updatedAt) > IDEA_FADE_DAYS * 864e5;
/**
 * Отложена до срока (решение 243): напоминание «мне» ещё не сработало. Такой пузырь не стоит на графе и не встаёт
 * в очередь Claude — он ждёт в «Позже». Сработало (reminded) — снова на графе, золотой.
 */
export function asleep(b: { remind?: { at: string; who: string }; reminded?: unknown; status: string; archived?: unknown }, now = Date.now()) {
  // «Claude вернётся сам» — тоже «на потом»: такая задача не висит на графе и не просит внимания (пузырь later-quiet, 07.12.2026)
  // задачу взяли в работу раньше срока — она на виду: работа не прячется
  return !!b.remind && !b.reminded && !b.archived && b.status !== 'working' && b.status !== 'done' && b.status !== 'idea' && +new Date(b.remind.at) > now;
}

/** Срок задачи словами и тоном (решение 248): сколько дней осталось; за день — жёлтый, просрочено — красный. */
export function dueInfo(at: string, lang: Lang = 'ru', now = new Date()): { text: string; tone: 'ok' | 'soon' | 'late'; days: number } {
  const d = new Date(at);
  const day = (x: Date) => Date.UTC(x.getFullYear(), x.getMonth(), x.getDate());
  const n = Math.round((day(d) - day(now)) / 864e5);
  const ru = lang === 'ru';
  const text = n < 0 ? (ru ? `просрочено ${-n} дн.` : `${-n}d overdue`) : n === 0 ? (ru ? 'сегодня' : 'today') : n === 1 ? (ru ? 'завтра' : 'tomorrow') : n < 7 ? (ru ? `через ${n} дн.` : `in ${n}d`) : d.toLocaleDateString(ru ? 'ru-RU' : 'en-GB', { day: 'numeric', month: 'short' });
  return { text, tone: n < 0 ? 'late' : n <= 1 ? 'soon' : 'ok', days: n };
}
/** Чем ближе срок, тем раньше в очереди: просрочено и сегодня — вперёд (решение 248). */
export function dueRank(b: { due?: string; status?: string }): number {
  if (!b.due || b.status === 'done') return 99;
  return dueInfo(b.due).days;
}

/** Новое за флагом (правило 39): `?try=имя` в адресе (можно несколько через запятую) включает его только в этой вкладке. */
export const tryOn = (name: string) => (new URLSearchParams(typeof location === 'undefined' ? '' : location.search).get('try') ?? '').split(',').includes(name);

/**
 * `?nomedia=1` — видео и звук без файла: так страницы открывает проверка без окна (smoke).
 * Chrome без окна с виртуальным временем ждёт загрузки ролика без конца, и проверка висела (замечание из подключённого проекта, 05.12.2026).
 */
export const NOMEDIA = typeof location !== 'undefined' && new URLSearchParams(location.search).has('nomedia');
