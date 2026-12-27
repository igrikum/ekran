/**
 * Устройство отчёта (вариант Б, решение 74).
 * Отчёт начинается с последних слов пользователя и ответа на них; середина собирается из частей с ярлыками
 * из постоянного словаря, порядок ярлыков не меняется; «не проверено» всегда на виду; подробности свёрнуты.
 * Разговор справа разбит по заходам: слова пользователя → что сделал Claude.
 */
import type { Block, Bubble, Comment, HistoryEvent, Message, Report, Role } from '../types';

export const ROLE_LABEL: Record<Role, [string, string]> = {
  answer: ['Ответ', 'Answer'],
  look: ['Смотри', 'Look'],
  change: ['Было → стало', 'Was → now'],
  numbers: ['Цифры', 'Numbers'],
  options: ['Варианты', 'Options'],
  steps: ['Как сделать', 'How to'],
  why: ['Почему так', 'Why'],
  note: ['Пояснение', 'Note'],
  more: ['Подробнее', 'More'],
};
/** Порядок ярлыков в середине отчёта. Не меняется никогда. */
const ORDER: Role[] = ['answer', 'look', 'change', 'numbers', 'options', 'steps', 'why', 'note'];

const isChecks = (b: Block) => b.type === 'checklist' && /провер|verif|check/i.test(b.title ?? '');

/** Ярлык блока: заданный явно или подобранный по виду блока (так встают в новый вид и старые отчёты). */
export function roleOf(b: Block): Role {
  if (b.role) return b.role;
  switch (b.type) {
    case 'answer':
      return 'answer';
    case 'gallery':
    case 'pano':
    case 'art':
    case 'tune':
    case 'play':
    case 'piece':
    case 'projects':
    case 'compare':
    case 'video':
    case 'audio':
    case 'diagram':
      return 'look';
    case 'wasnow':
    case 'diff':
      return 'change';
    case 'stats':
    case 'chart':
      return 'numbers';
    case 'table':
      return b.pick != null || b.verdict ? 'options' : 'numbers';
    case 'text':
      return 'note';
    default:
      return 'more'; // checklist, timeline, files, sources
  }
}

export interface CheckItem {
  text: string;
  note?: string;
  blockId: string;
}
export interface Zones {
  /** Середина: части с ярлыками, в порядке словаря. */
  middle: { role: Role; blocks: Block[] }[];
  unverified: CheckItem[];
  verified: CheckItem[];
  /** «Проверь сам за минуту»: один шаг из списка проверок. Стоит у кнопки «Принять». */
  tryIt?: string;
  /** Свёрнутые подробности: каждая строка — один блок. */
  more: Block[];
  needs: Extract<Block, { type: 'needs' }>[];
  /** Сноски: блоки, которые стоят под своей частью. Ключ — имя части. */
  kids: Map<string, Block[]>;
  /** Ответы на вопросы пользователя («расскажи подробнее»): стоят наверху отчёта, свежий первым. `about` — часть, о которой он спросил. */
  answers: { block: Block; about?: Block }[];
}

export function zonesOf(report: Report | undefined): Zones {
  const z: Zones = { middle: [], unverified: [], verified: [], more: [], needs: [], kids: new Map(), answers: [] };
  if (!report) return z;
  // Сноска живёт под своей частью и в общий порядок не входит. Потеряла часть — встаёт как обычный блок.
  // Сноска-ответ на вопрос пользователя поднимается наверх отчёта: под свёрнутой частью её было не найти.
  const lifted = new Set<string>();
  for (const b of report.blocks) {
    const parent = b.under ? report.blocks.find((p) => p.id === b.under && !p.under) : undefined;
    if (!parent) continue;
    // ответ на его вопрос про часть — обычной частью на своём месте, без зелёной рамки (пузырь green-frame, его выбор)
    if (b.ask) continue;
    z.kids.set(parent.id, [...(z.kids.get(parent.id) ?? []), b]);
  }
  z.answers.sort((a, b) => +new Date(b.block.addedAt ?? b.block.changedAt ?? 0) - +new Date(a.block.addedAt ?? a.block.changedAt ?? 0));
  // план (timeline «План», от двух шагов) живёт полоской наверху (решение 289) — ни в теле, ни в ленте второй раз не показываем
  const blocks = report.blocks.filter((b) => !lifted.has(b.id) && !(b.under && z.kids.has(b.under)) && !(b.type === 'timeline' && /^(План|Plan)$/.test(b.title ?? '') && b.items.length >= 2));
  const explicit = blocks.some((b) => b.role);
  const content = blocks.filter((b) => b.type !== 'needs' && !isChecks(b));
  // Старые отчёты (без ярлыков): в середину идёт то, что автор отметил главным (level: brief), остальное — в подробности.
  // Если главным не отмечено ничего — первые три содержательных блока.
  const briefs = content.filter((b) => b.level === 'brief' && roleOf(b) !== 'more');
  const lead = briefs.length ? briefs : content.filter((b) => roleOf(b) !== 'more').slice(0, 3);
  const mid = new Map<Role, Block[]>();
  for (const b of blocks) {
    if (b.type === 'needs') {
      z.needs.push(b);
      continue;
    }
    if (isChecks(b) && b.type === 'checklist') {
      for (const it of b.items) (it.done ? z.verified : z.unverified).push({ text: it.text, note: it.note, blockId: b.id });
      if (typeof b.try === 'string' && b.try.trim()) z.tryIt = b.try.trim();
      continue;
    }
    const role = roleOf(b);
    if (role === 'more' || (!explicit && !lead.includes(b))) z.more.push(b);
    else mid.set(role, [...(mid.get(role) ?? []), b]);
  }
  for (const role of ORDER) if (mid.has(role)) z.middle.push({ role, blocks: mid.get(role)! });
  return z;
}

/** Как назвать свёрнутую строку подробностей. */
export function moreTitle(b: Block, lang: 'ru' | 'en'): string {
  if (b.title) return b.title;
  // у рисунка без названия — его подпись, а не слово из программы («art» в свёртке, пузырь superpowers-use)
  if ('caption' in b && typeof b.caption === 'string' && b.caption.trim()) return b.caption;
  // у вопроса названия нет — его называет сам вопрос, а не слово из программы
  if (b.type === 'needs') return b.items[0]?.question ?? (lang === 'ru' ? 'Вопрос' : 'Question');
  // у пояснения без названия — его первая жирная фраза или первые слова, а не общее «Пояснение» / «Note»
  // (пользователь, 01.12.2026: «This answers Note — а куда note? Это ответ для чего?»)
  if (b.type === 'text' && b.md) {
    const bold = /^\s*\*\*(.+?)\*\*/.exec(b.md)?.[1]?.replace(/[:.\s]+$/, '');
    if (bold) return bold;
    const words = b.md.replace(/[*_`#>]/g, '').trim().split(/\s+/).slice(0, 7).join(' ');
    if (words) return words.length < b.md.length ? `${words}…` : words;
  }
  const ru: Record<string, string> = { files: 'Что я поменял в файлах', timeline: 'Ход работы', sources: 'Источники', checklist: 'Список', text: 'Пояснение', table: 'Таблица', gallery: 'Картинки', art: 'Рисунок', diagram: 'Схема', diff: 'Правка в файле', stats: 'Цифры', chart: 'График', wasnow: 'Было и стало', compare: 'Сравнение', answer: 'Ответ', video: 'Видео', audio: 'Звук' };
  const en: Record<string, string> = { files: 'Files I changed', timeline: 'How it went', sources: 'Sources', checklist: 'List', text: 'Note', table: 'Table', gallery: 'Images', art: 'Drawing', diagram: 'Diagram', diff: 'Edit', stats: 'Numbers', chart: 'Chart', wasnow: 'Was and now', compare: 'Comparison', answer: 'Answer', video: 'Video', audio: 'Audio' };
  return (lang === 'ru' ? ru : en)[b.type] ?? b.type;
}

export function moreCount(b: Block): number | null {
  const items = (b as { items?: unknown[] }).items;
  return Array.isArray(items) ? items.length : null;
}

/* ───────────── заходы ───────────── */

export interface Said {
  key: string;
  at: string;
  text: string;
  /** Комментарий с экрана или из чата; у слов из сообщения его нет. */
  comment?: Comment;
  /** Сообщение чата с теми же словами (комментарий «сказано в чате» в паре с сообщением): ответ мог сослаться на него. */
  msg?: string;
}
export interface Round {
  n: number;
  at: string;
  said: Said[];
  /** Что сделал Claude в этом заходе: фраза из журнала отчёта. */
  what: string[];
  /** Блоки, изменившиеся в этом заходе. */
  changed: string[];
  /** Блоки, появившиеся в этом заходе. */
  added: string[];
  /** Почему Claude переписал уже прочитанное (если переписал). */
  rewrite?: string;
  /** Когда Claude ответил в этом заходе в последний раз. */
  logAt?: string;
  replies: Comment[];
}

function fragmentText(m: Message, f: { quote?: string; from?: string; to?: string }): string {
  if (f.quote) return f.quote;
  if (f.from && f.to) {
    const i = m.text.indexOf(f.from);
    const j = m.text.indexOf(f.to, Math.max(0, i));
    if (i >= 0 && j >= 0) return m.text.slice(i, j + f.to.length);
  }
  return m.text;
}

/**
 * Разговор по заходам. Заход начинается словами пользователя и кончается ответом Claude.
 * Слова берутся из сообщений чата (привязанные фрагменты) и из комментариев. Сказанное в чате с выделенным
 * элементом записано дважды — и сообщением, и комментарием; тогда берём комментарий.
 */
export function roundsOf(bubble: Bubble, report: Report | undefined, comments: Comment[], messages: Message[]): Round[] {
  const mine = comments.filter((c) => c.bubbleId === bubble.id);
  const userComments = mine.filter((c) => c.author === 'user');
  const sorted = [...messages].sort((a, b) => +new Date(a.at) - +new Date(b.at));
  // Слова из сообщений чата, привязанные к этому пузырю.
  // Записи не от пользователя (журнал разработчику, замечание из проекта, файл друга — foreign) его словами не показываем:
  // запись другого чата стояла в «Разговоре» с подписью «Ты» (пузырь logic-audit, 18.12)
  const spoken = sorted
    .filter((m) => !(m as { foreign?: boolean }).foreign)
    .map((m) => ({ m, fs: m.fragments.filter((f) => f.bubble === bubble.id) }))
    .filter((x) => x.fs.length)
    .map((x) => ({ key: x.m.id, at: x.m.at, text: x.fs.map((f) => fragmentText(x.m, f)).join(' … '), used: false }));
  // Комментарий «сказано в чате» Claude записывает уже после самого сообщения. Это одни и те же слова:
  // показываем их один раз — дословно, как в сообщении, но с пометкой комментария (к какой части, на какой вопрос).
  const said: Said[] = [];
  for (const c of [...userComments].sort((a, b) => +new Date(a.at) - +new Date(b.at))) {
    if (c.via === 'chat') {
      const pair = [...spoken].reverse().find((x) => !x.used && +new Date(x.at) <= +new Date(c.at));
      // пара — только если между сообщением и комментарием пользователь не говорил ничего другого: иначе это разные слова
      const apart = pair && userComments.some((o) => o !== c && +new Date(o.at) > +new Date(pair.at) && +new Date(o.at) < +new Date(c.at));
      if (pair && !apart) {
        pair.used = true;
        said.push({ key: c.id, at: pair.at, text: pair.text, comment: c, msg: pair.key });
        continue;
      }
    }
    said.push({ key: c.id, at: c.at, text: c.text, comment: c });
  }
  for (const x of spoken) if (!x.used) said.push({ key: x.key, at: x.at, text: x.text });
  said.sort((a, b) => +new Date(a.at) - +new Date(b.at));
  if (!said.length && bubble.quote) said.push({ key: 'quote', at: bubble.createdAt, text: bubble.quote });

  type Ev = { at: string; kind: 'said'; s: Said } | { at: string; kind: 'log'; what: string; changed: string[]; added?: string[]; rewrite?: string } | { at: string; kind: 'reply'; c: Comment };
  const evs: Ev[] = [
    ...said.map((s) => ({ at: s.at, kind: 'said' as const, s })),
    ...(report?.log ?? []).map((l) => ({ at: l.at, kind: 'log' as const, what: l.what, changed: l.changed ?? [], added: l.added ?? [], rewrite: l.rewrite })),
    // У старых отчётов журнала заходов нет. Но в истории пузыря записано, когда отчёт обновлялся:
    // это и есть моменты, когда Claude отвечал. По ним заходы делятся верно, хотя фразы «что сделал» там нет.
    ...(bubble.history ?? [])
      .filter((e) => e.type === 'report' && !(report?.log ?? []).some((l) => Math.abs(+new Date(l.at) - +new Date(e.at)) < 3000))
      .map((e) => ({ at: e.at, kind: 'log' as const, what: '', changed: [] as string[] })),
    ...mine.filter((c) => c.author === 'claude').map((c) => ({ at: c.at, kind: 'reply' as const, c })),
  ].sort((a, b) => +new Date(a.at) - +new Date(b.at));

  const rounds: Round[] = [];
  let answered = true; // первый же «сказал» открывает заход
  for (const e of evs) {
    if (e.kind === 'said') {
      if (answered || !rounds.length) {
        rounds.push({ n: rounds.length + 1, at: e.at, said: [], what: [], changed: [], added: [], replies: [] });
        answered = false;
      }
      rounds[rounds.length - 1].said.push(e.s);
      continue;
    }
    if (!rounds.length) rounds.push({ n: 1, at: e.at, said: [], what: [], changed: [], added: [], replies: [] });
    const r = rounds[rounds.length - 1];
    if (e.kind === 'log') {
      if (e.what) r.what.push(e.what);
      for (const id of e.changed) if (!r.changed.includes(id)) r.changed.push(id);
      for (const id of e.added ?? []) if (!r.added.includes(id)) r.added.push(id);
      if (e.rewrite) r.rewrite = e.rewrite;
      r.logAt = e.at;
    } else r.replies.push(e.c);
    answered = true;
  }
  return rounds;
}

/**
 * Где в отчёте ответ на эти его слова (пузырь one-answer-place). Ответов Claude в «Разговоре» нет: наведение на его сообщение
 * подсвечивает части отчёта, которые на него отвечают. Сначала — части со связью to на эти слова; связи нет —
 * всё, что Claude дописал и поправил в этом заходе, кроме частей, которые отвечают на другие его слова.
 */
export function answerBlocks(report: Report | undefined, r: Round, s: Said): string[] {
  if (!report) return [];
  const keys = [s.key, s.msg].filter(Boolean) as string[];
  const direct = report.blocks.filter((b) => b.to?.some((k) => keys.includes(k))).map((b) => b.id);
  if (direct.length) return direct;
  const others = new Set(r.said.flatMap((x) => [x.key, x.msg]).filter((k): k is string => !!k && !keys.includes(k)));
  const ids = [...r.added, ...r.changed.filter((x) => !r.added.includes(x))];
  return ids.filter((id) => {
    const b = report.blocks.find((x) => x.id === id);
    return !!b && b.type !== 'needs' && !b.to?.some((k) => others.has(k));
  });
}

/* ───────────── лента: итог сверху, под ним карточки по заходам ───────────── */

export interface FeedCard {
  n: number;
  /** Когда Claude ответил: по этому времени карточка считается непрочитанной. */
  at: string;
  /** Когда заход начался — время слов пользователя. */
  saidAt: string;
  /** Слова пользователя, с которых начался заход. Пусто — Claude дописал сам. */
  said: string;
  /** Что Claude сделал в этом заходе (фраза из журнала отчёта). */
  what?: string;
  answers: Zones['answers'];
  middle: Block[];
  more: Block[];
  /** На что это ответ: часть прежней карточки, о которой спросил пользователь. */
  about?: Block;
}

/**
 * Отчёт лентой: каждый заход («его слова → что дописал Claude») — своя карточка, старое с новым не перемешано.
 * Части первой версии лежат в первой карточке; дописанное позже — в карточке своего захода (по журналу отчёта).
 * Лента включается, когда содержательных заходов хотя бы два; иначе отчёт выглядит как раньше.
 */
export function feedOf(report: Report | undefined, rounds: Round[], z: Zones): FeedCard[] | null {
  if (!report || rounds.length < 2) return null;
  const first = rounds[0].n;
  const home = new Map<string, number>();
  for (const r of rounds) for (const id of r.added) home.set(id, r.n);
  const at = (id: string) => home.get(id) ?? first;
  const cards: FeedCard[] = [];
  for (const r of rounds) {
    const answers = z.answers.filter((a) => at(a.block.id) === r.n);
    const middle = z.middle.flatMap((g) => g.blocks).filter((b) => at(b.id) === r.n);
    const more = z.more.filter((b) => at(b.id) === r.n);
    if (!answers.length && !middle.length && !more.length) continue;
    cards.push({ n: r.n, at: r.logAt ?? r.at, saidAt: r.at, said: r.said.map((s) => s.text).join(' … ').replace(/\s+/g, ' ').trim(), what: r.what.at(-1), answers, middle, more, about: answers[0]?.about });
  }
  return cards.length >= 2 ? cards : null;
}

/** Сколько старых карточек ещё лежат строками; больше — складываются в одну строку «Раньше» (пузырь feed-tuck). */
const FEED_OLD_MAX = 3;
/**
 * Сколько первых карточек ленты сложить в строку «Раньше»: всё до первой непрочитанной, а прочитано всё — до последней.
 * Порядок разговора не меняется. Мало старых — 0, лента как была.
 */
export function feedOld(feed: FeedCard[], fresh: (c: FeedCard) => boolean): number {
  const i = feed.findIndex(fresh);
  const n = i < 0 ? feed.length - 1 : Math.min(i, feed.length - 1);
  return n > FEED_OLD_MAX ? n : 0;
}

/** Служебные записи истории пузыря: смены статуса, «отчёт обновлён». В ленте заходов они спрятаны. */
export function serviceEvents(bubble: Bubble): HistoryEvent[] {
  return (bubble.history ?? []).filter((e) => e.type !== 'note' || !!e.note);
}

/* ───────────── слои: что нового на старом месте ───────────── */

export type Mark = 'new' | 'changed';
const ts = (v?: string) => (v ? +new Date(v) : 0);

/**
 * Что в отчёте появилось и изменилось после момента `since` (когда пользователь открывал пузырь в прошлый раз).
 * Отчёт, которого пользователь ещё не видел совсем, новым по частям не метится: в нём новое всё.
 */
export function marksSince(report: Report | undefined, since: number): Map<string, Mark> {
  const m = new Map<string, Mark>();
  if (!report || !since) return m;
  if (!report.blocks.some((b) => ts(b.addedAt ?? b.changedAt) <= since)) return m;
  for (const b of report.blocks) {
    if (b.type === 'needs') continue;
    if (ts(b.addedAt) > since) m.set(b.id, 'new');
    else if (ts(b.changedAt) > since) m.set(b.id, 'changed');
  }
  return m;
}

/** То же для одного захода: что Claude тогда дописал и что поправил. */
export function marksOfRound(report: Report | undefined, r: Round | undefined): Map<string, Mark> {
  const m = new Map<string, Mark>();
  if (!report || !r) return m;
  for (const b of report.blocks) {
    if (b.type === 'needs') continue;
    if (r.added.includes(b.id)) m.set(b.id, 'new');
    else if (r.changed.includes(b.id)) m.set(b.id, 'changed');
  }
  return m;
}

/** В каком заходе часть появилась (для подписи «дописано в заходе N»). У частей первой версии — ничего. */
export function roundAdded(rounds: Round[], id: string): number | undefined {
  return rounds.find((r) => r.added.includes(id))?.n;
}

/** Убранные части, которые относятся к промежутку: после `from` и не позже `to`. */
export function droppedIn(report: Report | undefined, from: number, to = Infinity): { at: string; block: Block }[] {
  return (report?.dropped ?? []).filter((d) => ts(d.at) > from && ts(d.at) <= to);
}
