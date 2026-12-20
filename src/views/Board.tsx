import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { actions, set, useStore, useT, type BoardGroup, type BoardSort } from '../store';
import { asleep, changesSince, claudeTurn, dueInfo, fmtWhen, groupId, groupOf, queueOf } from '../lib';
import type { Bubble, Graph } from '../types';
import { Icon } from '../ui/Icon';
import { AskInline, DoneButtons, FiredInline, PinMark, dry, menuAt, openQsOf, say, useWorkLine, type OpenQ } from './taskBits';
import './inbox.css';
import './list.css';
import './board.css';
import './taskbits.css';

/*
 * Канбан — третий вид рядом с «Граф» и «Список» (#/board, клавиша C; пользователь 01.12.2026: «это отдельный вид. граф, лист и канбан!»).
 * Колонки по статусу: Очередь → В работе → Ждёт тебя → Готово, прими. Всегда в один ряд, лентой (пользователь: «канбан так и оставался лентой,
 * и я просто мог мышкой или тачпадом пролистнуть»): не помещается — лента листается вбок; каждая колонка листается вниз сама.
 * Перенос карточки — только то, что человек и так может сделать кнопкой: вернуть в очередь, «Доделать», порядок внутри колонки.
 * В работу, в «ждёт» и в «готово» задачу ставит Claude — туда карточка мягко отскакивает и говорит почему.
 * Колонка с прокруткой обрезала бы карточку в полёте, поэтому летит её копия поверх ленты, а сама карточка ждёт бледной.
 *
 * Как в TickTick (kanban-ticktick, 05.12.2026: «модернизируй наш канбан… как у тик-тик»):
 * — свой порядок в каждой колонке: карточку тянут вверх-вниз, черта цвета колонки показывает место; порядок пишется в graph.order
 *   (очередь — в graph.queue, её порядок и есть порядок, в котором берёт Claude);
 * — ⇅ над доской: группировать (тема, вес, срок) и сортировать (свой, вес, изменение, срок, название) — два независимых выбора,
 *   запоминаются; перенос при чужой сортировке включает свой порядок ровно в том виде, какой был на экране;
 * — подгруппы со счётчиком и стрелкой: «Нужно твоё действие» внизу «Ждёт тебя» (пятой колонки нет, у TickTick такого статуса нет вовсе),
 *   «Принято сегодня» внизу «Готово» — свёрнуто;
 * — ⌘-клик и Shift-клик выделяют несколько карточек, полоска сверху делает с ними разом то, что можно и кнопкой.
 */

type Col = 'queue' | 'working' | 'waiting' | 'done';
type Own = Exclude<Col, 'queue'>;
const COLS: Col[] = ['queue', 'working', 'waiting', 'done'];
const COLOR: Record<Col, string> = { queue: 'var(--info)', working: 'var(--work)', waiting: 'var(--warn)', done: 'var(--ok)' };

type Verdict = { ok: true; label: string; run: () => Promise<unknown>; said: [string, string] } | { ok: false; why: string };
interface Ghost {
  b: Bubble;
  col: Col;
  w: number;
  /** где курсор взял карточку — от её левого верхнего угла */
  dx: number;
  dy: number;
  x: number;
  y: number;
  /** отскок: летит обратно на своё место */
  back: boolean;
}
/** Куда встанет карточка внутри своей колонки: черта над карточкой id или под ней. */
interface Slot {
  col: Col;
  id: string;
  where: 'before' | 'after';
}
interface Sub {
  key: string;
  title: string;
  rows: Bubble[];
  hue?: number;
  tone?: 'bad';
}

const SHUT_KEY = 'ekran:kbShut';
const readShut = () => {
  try {
    const v = localStorage.getItem(SHUT_KEY);
    return new Set<string>(v ? JSON.parse(v) : ['done:accepted']);
  } catch {
    return new Set<string>(['done:accepted']);
  }
};
const DAY = 86400000;
const dayStart = (t = Date.now()) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return +d;
};
const dueAt = (b: Bubble) => (b.due ? +new Date(b.due) : b.remind ? +new Date(b.remind.at) : Infinity);
const byWeight = (a: Bubble, b: Bubble) => b.weight - a.weight || +new Date(b.updatedAt) - +new Date(a.updatedAt);

/** Подгруппы колонки при выбранной группировке; порядок карточек внутри — как отсортировано. */
function subsOf(graph: Graph, rows: Bubble[], group: BoardGroup, lang: 'ru' | 'en', t: (ru: string, en: string) => string): Sub[] {
  if (group === 'none' || !rows.length) return [{ key: 'all', title: '', rows }];
  const out = new Map<string, Sub>();
  const put = (key: string, title: string, b: Bubble, hue?: number) => {
    if (!out.has(key)) out.set(key, { key, title, rows: [], hue });
    out.get(key)!.rows.push(b);
  };
  if (group === 'topic') {
    for (const b of rows) {
      const g = groupOf(graph, b);
      put(`t:${groupId(graph, b) || '-'}`, (lang === 'en' ? g?.titleEn : g?.title) ?? g?.title ?? t('Без темы', 'No topic'), b, g?.hue);
    }
    return [...out.values()];
  }
  const keys: [string, string][] =
    group === 'weight'
      ? [
          ['big', t('Крупные', 'Big')],
          ['mid', t('Средние', 'Medium')],
          ['small', t('Мелкие', 'Small')],
        ]
      : [
          ['late', t('Просрочено', 'Overdue')],
          ['today', t('Сегодня', 'Today')],
          ['tomorrow', t('Завтра', 'Tomorrow')],
          ['week', t('На неделе', 'This week')],
          ['later', t('Позже', 'Later')],
          ['none', t('Без срока', 'No date')],
        ];
  const today = dayStart();
  for (const b of rows) {
    let k: string;
    if (group === 'weight') k = b.weight >= 4 ? 'big' : b.weight >= 2 ? 'mid' : 'small';
    else {
      const at = dueAt(b);
      k = at === Infinity ? 'none' : at < today ? 'late' : at < today + DAY ? 'today' : at < today + 2 * DAY ? 'tomorrow' : at < today + 7 * DAY ? 'week' : 'later';
    }
    put(k, keys.find(([x]) => x === k)![1], b);
  }
  return keys.map(([k]) => out.get(k)).filter((x): x is Sub => !!x);
}

/** Страница канбана: шапка как у списка, под ней лента колонок до низа окна. */
export function BoardView() {
  const graph = useStore((s) => s.data.graph);
  const reports = useStore((s) => s.data.reports);
  const comments = useStore((s) => s.data.comments);
  const lang = useStore((s) => s.settings.lang);
  const since = useStore((s) => s.since);
  const acks = useStore((s) => s.acks);
  const unread = useStore((s) => s.unread);
  const shot = useStore((s) => s.shot);
  const msgs = useStore((s) => s.data.messages);
  const turn = useMemo(() => (graph ? claudeTurn(graph, reports, comments, msgs) : new Set<string>()), [graph, reports, comments, msgs]);
  const fresh = useMemo(() => (graph ? new Set(changesSince(graph, comments, since, lang, acks, unread).map((c) => c.bubble.id)) : new Set<string>()), [graph, comments, since, lang, acks, unread]);
  if (!graph) return null;
  const sleeping = graph.bubbles.filter((b) => !b.archived && b.status !== 'idea' && asleep(b)).length;
  return (
    <motion.div className="inbox list board-page" initial={shot ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.25 }}>
      <div className="inbox-col list-col is-board">
        <Board turn={turn} fresh={fresh} sleeping={sleeping} />
      </div>
    </motion.div>
  );
}

function Board({ turn, fresh, sleeping }: { turn: Set<string>; fresh: Set<string>; sleeping: number }) {
  const t = useT();
  const lang = useStore((s) => s.settings.lang);
  const content = useStore((s) => s.settings.content);
  const graph = useStore((s) => s.data.graph)!;
  const reports = useStore((s) => s.data.reports);
  const comments = useStore((s) => s.data.comments);
  const sort = useStore((s) => s.boardSort);
  const group = useStore((s) => s.boardGroup);
  // куда карточку уже перенесли, пока сервер не ответил (а в окошке — до конца показа)
  const [moved, setMoved] = useState<Record<string, Col>>({});
  // новый порядок колонки, пока сервер не ответил
  const [order, setOrder] = useState<Partial<Record<Col, string[]>>>({});
  const [over, setOver] = useState<{ col: Col; v: Verdict } | null>(null);
  const [slot, setSlot] = useState<Slot | null>(null);
  const [ghost, setGhost] = useState<Ghost | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const anchor = useRef<string | null>(null);
  const [shut, setShut] = useState(readShut);
  const lastDrag = useRef(0);
  const lane = useRef<HTMLDivElement>(null);
  const [fade, setFade] = useState({ l: false, r: false });

  const spots = useMemo(() => queueOf(graph, turn), [graph, turn]);

  const cols = useMemo(() => {
    const out: Record<Col, Bubble[]> = { queue: [], working: [], waiting: [], done: [] };
    for (const b of graph.bubbles) {
      if (b.archived || b.status === 'idea' || asleep(b)) continue;
      const c: Col | null = moved[b.id] ?? (turn.has(b.id) || b.status === 'new' ? 'queue' : b.status === 'working' ? 'working' : b.status === 'waiting' || b.status === 'blocked' ? 'waiting' : b.status === 'done' ? 'done' : null);
      if (c) out[c].push(b);
    }
    const n = (b: Bubble) => (order.queue?.includes(b.id) ? order.queue.indexOf(b.id) + 1 : spots.get(b.id)?.n ?? Infinity);
    const rank = (c: Own, b: Bubble) => {
      const i = (order[c] ?? graph.order?.[c] ?? []).indexOf(b.id);
      return i < 0 ? Infinity : i;
    };
    const diff = (x: number, y: number) => (x === y ? 0 : x === Infinity ? 1 : y === Infinity ? -1 : x - y);
    // сначала то, где ты уже ответил (Claude возьмёт первым) — при любой сортировке
    const turnFirst = (a: Bubble, b: Bubble) => (turn.has(b.id) ? 1 : 0) - (turn.has(a.id) ? 1 : 0);
    const plain: Record<Col, (a: Bubble, b: Bubble) => number> = {
      queue: (a, b) => diff(n(a), n(b)) || byWeight(a, b),
      working: byWeight,
      waiting: (a, b) => (b.reminded ? 1 : 0) - (a.reminded ? 1 : 0) || byWeight(a, b),
      done: byWeight,
    };
    const by: Record<BoardSort, (c: Col) => (a: Bubble, b: Bubble) => number> = {
      own: (c) => (c === 'queue' ? plain.queue : (a, b) => diff(rank(c, a), rank(c, b)) || plain[c](a, b)),
      weight: () => byWeight,
      changed: () => (a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt),
      due: () => (a, b) => diff(dueAt(a), dueAt(b)) || byWeight(a, b),
      title: () => (a, b) => a.title.localeCompare(b.title, lang),
    };
    for (const c of COLS) out[c].sort((a, b) => (c === 'queue' ? turnFirst(a, b) : 0) || by[sort](c)(a, b));
    return out;
  }, [graph, turn, moved, spots, order, sort, lang]);
  const queued = cols.queue.filter((b) => spots.has(b.id) && !turn.has(b.id));
  // принятое сегодня — внизу «Готово», свёрнуто: видно итог дня, а колонка не засорена (как «Completed» у TickTick)
  const accepted = useMemo(() => {
    const today = dayStart();
    return graph.bubbles.filter((b) => b.archived && b.status === 'done' && +new Date(b.archived.at) >= today).sort((a, b) => +new Date(b.archived!.at) - +new Date(a.archived!.at));
  }, [graph]);

  /** Что видно в колонке: подгруппы по выбору, внизу — «Нужно твоё действие» и «Принято сегодня». */
  const view = useMemo(() => {
    const out = {} as Record<Col, Sub[]>;
    for (const c of COLS) {
      const live = c === 'waiting' ? cols[c].filter((b) => b.status !== 'blocked') : cols[c];
      const subs = subsOf(graph, live, group, lang, t);
      const blocked = c === 'waiting' ? cols[c].filter((b) => b.status === 'blocked') : [];
      if (blocked.length) subs.push({ key: 'blocked', title: t('Нужно твоё действие', 'Needs your action'), rows: blocked, tone: 'bad' });
      if (c === 'done' && accepted.length) subs.push({ key: 'accepted', title: t('Принято сегодня', 'Accepted today'), rows: accepted });
      out[c] = subs;
    }
    return out;
    // t зависит только от языка
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cols, group, lang, graph, accepted]);
  /** Порядок колонки целиком, как на экране (и свёрнутые подгруппы тоже): из него собирается новый свой порядок. */
  const shownIds = (c: Col) => (c === 'queue' ? queued.map((b) => b.id) : view[c].filter((s) => s.key !== 'accepted').flatMap((s) => s.rows.map((b) => b.id)));

  /* ───── лента: высота до низа окна, затухание у краёв, колесо над шапками и перетаскивание пустого места ───── */
  useLayoutEffect(() => {
    const el = lane.current;
    if (!el) return;
    const fit = () => {
      const top = el.getBoundingClientRect().top;
      // колонки кончаются над строкой внизу, а не уходят под неё (04.12.2026: «эта штука нахлёстом на канбан лежит»)
      const bar = document.querySelector('.askbar .ask-field')?.getBoundingClientRect();
      const floor = bar && bar.height ? bar.top - 12 : window.innerHeight - 72;
      el.style.setProperty('--kb-h', `${Math.max(320, floor - top)}px`);
      setFade((f) => {
        const l = el.scrollLeft > 2;
        const r = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
        return f.l === l && f.r === r ? f : { l, r };
      });
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    window.addEventListener('resize', fit);
    el.addEventListener('scroll', fit, { passive: true });
    // вертикальное колесо над шапкой колонки листает ленту вбок; над карточками — листает колонку вниз, как обычно
    const wheel = (e: WheelEvent) => {
      // два пальца вбок над карточками листают ленту (05.12.2026: «двумя пальцами канбан не листается»): колонка
      // со своей прокруткой раньше съедала боковое движение, и лента ехала только от трёх пальцев (перетаскивание)
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        if (el.scrollWidth <= el.clientWidth) return;
        e.preventDefault();
        el.scrollLeft += e.deltaX;
        return;
      }
      if (!(e.target as HTMLElement).closest('.kb-col > header, .kb-hint')) return;
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || el.scrollWidth <= el.clientWidth) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', fit);
      el.removeEventListener('scroll', fit);
      el.removeEventListener('wheel', wheel);
    };
  }, []);

  // выделение снимается клавишей Esc и само чистится от карточек, которых больше нет на доске
  useEffect(() => {
    if (!sel.size) return;
    // Esc снимает выделение и дальше не идёт: иначе общий Esc закрыл бы весь канбан
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      setSel(new Set());
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [sel.size]);
  useEffect(() => {
    const live = new Set(COLS.flatMap((c) => cols[c].map((b) => b.id)));
    setSel((s) => ([...s].every((id) => live.has(id)) ? s : new Set([...s].filter((id) => live.has(id)))));
  }, [cols]);

  // пустое место ленты тянется мышью вбок
  const pan = (e: React.PointerEvent) => {
    const el = lane.current;
    if (!el || e.button !== 0 || el.scrollWidth <= el.clientWidth) return;
    if ((e.target as HTMLElement).closest('.kb-card, button, a, input')) return;
    const x0 = e.clientX;
    const s0 = el.scrollLeft;
    el.classList.add('is-panning');
    const move = (ev: PointerEvent) => (el.scrollLeft = s0 - (ev.clientX - x0));
    const up = () => {
      el.classList.remove('is-panning');
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  const verdict = (b: Bubble, from: Col, to: Col): Verdict | null => {
    if (from === to) return null;
    if (to === 'queue') {
      if (from === 'working')
        return {
          ok: true,
          label: t('Вернуть в очередь', 'Back to the queue'),
          said: ['Вернул в очередь', 'Back in the queue'],
          run: () => actions.status(b.id, 'new', content === 'en' ? 'Back to the queue from the board' : 'Возвращено в очередь с канбана'),
        };
      if (from === 'done')
        return { ok: true, label: t('Доделать: вернуть Claude', 'Send back to Claude'), said: ['Вернул Claude доделать', 'Sent back to Claude'], run: () => actions.sendBack(b.id, '', 'канбана') };
      if (turn.has(b.id)) return null;
      return {
        ok: false,
        why: openQsOf(b, reports, comments).length ? t('Сначала ответь на вопрос — прямо на карточке', 'Answer the question first — right on the card') : t('Здесь нужно твоё действие', 'This needs something from you') + (b.needs ? `: ${b.needs}` : ''),
      };
    }
    if (to === 'working') return { ok: false, why: t('В работу Claude берёт сам, по очереди', 'Claude starts tasks on its own, in queue order') };
    if (to === 'waiting') return { ok: false, why: t('Сюда задача попадает, когда Claude задаёт вопрос', 'A task lands here when Claude asks you something') };
    return { ok: false, why: t('«Готово» ставит Claude, когда проверит работу', 'Claude marks a task done once the work is checked') };
  };

  const colAt = (x: number, y: number): Col | null => {
    for (const el of document.elementsFromPoint(x, y)) {
      const c = (el as HTMLElement).dataset?.kbcol;
      if (c) return c as Col;
    }
    return null;
  };
  /** Карточку двигают внутри её колонки: в очереди — те, что стоят по номеру; в остальных — любые, кроме принятых. */
  const reorderable = (b: Bubble, from: Col) => (from === 'queue' ? spots.has(b.id) && !turn.has(b.id) && queued.length > 1 : shownIds(from).length > 1);
  // куда встанет карточка: над первой видимой карточкой, чья середина ниже курсора, или под последней
  const slotAt = (c: Col, id: string, y: number): Slot | null => {
    const els = [...document.querySelectorAll<HTMLElement>(`[data-kbcol="${c}"] .kb-card[data-o]`)].filter((el) => el.dataset.qa !== id);
    if (!els.length) return null;
    const next = els.find((el) => {
      const r = el.getBoundingClientRect();
      return r.top + r.height / 2 > y;
    });
    return next ? { col: c, id: next.dataset.qa!, where: 'before' } : { col: c, id: els[els.length - 1].dataset.qa!, where: 'after' };
  };

  const hover = (b: Bubble, from: Col, x: number, y: number) => {
    const to = colAt(x, y);
    if (to === from && reorderable(b, from)) {
      setOver((o) => (o ? null : o));
      const s = slotAt(from, b.id, y);
      setSlot((v) => (v?.id === s?.id && v?.where === s?.where ? v : s));
      return;
    }
    setSlot((v) => (v == null ? v : null));
    const v = to ? verdict(b, from, to) : null;
    setOver((o) => (!to || !v ? (o ? null : o) : o?.col === to && o.v.ok === v.ok ? o : { col: to, v }));
  };

  /** Новый порядок колонки: сразу на экране, потом в данных; при чужой сортировке включается свой порядок — таким, каким он был виден. */
  const reorder = (c: Col, ids: string[]) => {
    if (sort !== 'own') {
      set({ boardSort: 'own' });
      say(t('Включён свой порядок: перенос запомнился. Сортировка — значком ⇅ сверху', 'Your own order is on: the move is kept. Sorting is under ⇅ above'));
    }
    setOrder((o) => ({ ...o, [c]: ids }));
    if (dry()) {
      say(t('Только показ: в окошке порядок не меняется', 'Preview only: the order does not change in this window'));
      return;
    }
    (c === 'queue' ? actions.queue(ids) : actions.order(c, ids))
      .catch((e) => say(String((e as Error).message || e)))
      .finally(() =>
        setOrder((o) => {
          const { [c]: _gone, ...rest } = o;
          return rest;
        }),
      );
  };

  /** Отпустил карточку: true — она встала на новое место, false — отскакивает обратно. */
  const drop = (b: Bubble, from: Col, x: number, y: number): boolean => {
    setOver(null);
    setSlot(null);
    const to = colAt(x, y);
    if (to === from && reorderable(b, from)) {
      const s = slotAt(from, b.id, y);
      const was = shownIds(from);
      if (!s) return false;
      const ids = was.filter((id) => id !== b.id);
      const at = ids.indexOf(s.id);
      ids.splice(at < 0 ? ids.length : s.where === 'before' ? at : at + 1, 0, b.id);
      if (ids.join() === was.join()) return false;
      reorder(from, ids);
      return true;
    }
    const v = to ? verdict(b, from, to) : null;
    if (!to || !v) return false;
    if (!v.ok) {
      say(v.why);
      return false;
    }
    setMoved((m) => ({ ...m, [b.id]: to }));
    if (dry()) {
      say(t('Только показ: в окошке задачи не меняются', 'Preview only: tasks do not change in this window'));
      return true;
    }
    v.run()
      .then(() => actions.did(...v.said))
      .catch((e) => say(String((e as Error).message || e)))
      .finally(() =>
        setMoved((m) => {
          const { [b.id]: _gone, ...rest } = m;
          return rest;
        }),
      );
    return true;
  };

  // карточку взяли: копия летит за курсором, у краёв ленты лента сама едет
  const press = (b: Bubble, col: Col, e: React.PointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX;
    const sy = e.clientY;
    let live = false;
    const move = (ev: PointerEvent) => {
      if (!live) {
        if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return;
        live = true;
        setGhost({ b, col, w: r.width, dx: sx - r.left, dy: sy - r.top, x: r.left, y: r.top, back: false });
      }
      setGhost((g) => g && { ...g, x: ev.clientX - g.dx, y: ev.clientY - g.dy });
      const el = lane.current;
      if (el) {
        const lr = el.getBoundingClientRect();
        if (ev.clientX < lr.left + 48) el.scrollLeft -= 14;
        else if (ev.clientX > lr.right - 48) el.scrollLeft += 14;
      }
      // у верха и низа колонки она сама листается, чтобы карточку можно было донести куда угодно
      const list = document.querySelector<HTMLElement>(`[data-kbcol="${col}"] .kb-cards`);
      if (list) {
        const cr = list.getBoundingClientRect();
        if (ev.clientX > cr.left && ev.clientX < cr.right) {
          if (ev.clientY < cr.top + 40) list.scrollTop -= 10;
          else if (ev.clientY > cr.bottom - 40) list.scrollTop += 10;
        }
      }
      hover(b, col, ev.clientX, ev.clientY);
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (!live) return;
      lastDrag.current = Date.now();
      const ok = ev.type === 'pointerup' && drop(b, col, ev.clientX, ev.clientY);
      if (ok) return setGhost(null);
      // отскок — к тому месту, где карточка стоит сейчас (лента могла уехать)
      const home = document.querySelector<HTMLElement>(`[data-kbcol="${col}"] [data-qa="${CSS.escape(b.id)}"]`)?.getBoundingClientRect();
      setOver(null);
      setSlot(null);
      setGhost((g) => g && { ...g, back: true, x: home?.left ?? r.left, y: home?.top ?? r.top });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  /** ⌘-клик — добавить или убрать одну, Shift-клик — всё от прошлой до этой в той же колонке. */
  const pick = (b: Bubble, c: Col, e: React.MouseEvent) => {
    setSel((s) => {
      const next = new Set(s);
      if (e.shiftKey && anchor.current) {
        const ids = view[c].flatMap((x) => x.rows.map((r) => r.id));
        const i = ids.indexOf(anchor.current);
        const j = ids.indexOf(b.id);
        if (i >= 0 && j >= 0) {
          for (const id of ids.slice(Math.min(i, j), Math.max(i, j) + 1)) next.add(id);
          return next;
        }
      }
      if (next.has(b.id)) next.delete(b.id);
      else next.add(b.id);
      return next;
    });
    anchor.current = b.id;
  };

  const fold = (key: string) =>
    setShut((s) => {
      const next = new Set(s);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      try {
        localStorage.setItem(SHUT_KEY, JSON.stringify([...next]));
      } catch {
        /* хранилища нет */
      }
      return next;
    });

  const titles: Record<Col, [string, string]> = {
    queue: [t('Очередь', 'Queue'), t('Claude берёт по порядку. Перенеси — поменяешь порядок', 'Claude takes them in order. Drag to reorder')],
    working: [t('В работе', 'In progress'), t('Claude делает сейчас', 'Claude is on it now')],
    waiting: [t('Ждёт тебя', 'Waiting for you'), t('Нужен твой ответ', 'Your answer is needed')],
    done: [t('Готово, прими', 'Done, accept'), t('Посмотри и прими', 'Review and accept')],
  };

  const card = (b: Bubble, c: Col, extra: { ghost?: boolean; past?: boolean } = {}) => {
    const qi = queued.findIndex((q) => q.id === b.id);
    const sortable = !extra.ghost && !extra.past && (c === 'queue' ? qi >= 0 : true);
    return (
      <Card
        key={b.id}
        b={b}
        col={c}
        n={c === 'queue' && qi >= 0 ? qi + 1 : undefined}
        sortable={sortable}
        past={extra.past}
        gap={sortable && slot?.col === c && slot.id === b.id ? slot.where : null}
        selected={!extra.ghost && sel.has(b.id)}
        turn={turn.has(b.id)}
        fresh={fresh.has(b.id)}
        q={c === 'waiting' ? openQsOf(b, reports, comments) : []}
        cat={groupOf(graph, b)}
        lang={lang}
        ghost={extra.ghost}
        lifted={!extra.ghost && ghost?.b.id === b.id}
        onPress={(e) => press(b, c, e)}
        onPick={(e) => pick(b, c, e)}
        picking={sel.size > 0}
        dragged={() => Date.now() - lastDrag.current < 350}
      />
    );
  };

  return (
    <>
      <div className="kb-bar">
        <AnimatePresence mode="popLayout" initial={false}>
          {sel.size ? (
            <SelBar key="sel" ids={[...sel]} graph={graph} turn={turn} clear={() => setSel(new Set())} />
          ) : (
            sleeping > 0 && (
              <motion.p key="sleep" className="kb-sleep" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                {t(`Ещё ${sleeping} отложено до срока — они в «Списке».`, `${sleeping} more are put off until later — see the List.`)}
              </motion.p>
            )
          )}
        </AnimatePresence>
        <ViewMenu sort={sort} group={group} />
      </div>
      <div ref={lane} className={`kb${fade.l ? ' fade-l' : ''}${fade.r ? ' fade-r' : ''}${ghost ? ' is-dragging' : ''}`} onPointerDown={pan}>
        {COLS.map((c) => {
          const n = cols[c].length;
          const here = over?.col === c ? over.v : null;
          return (
            <section key={c} data-kbcol={c} className={`kb-col${here ? (here.ok ? ' is-ok' : ' is-no') : ''}${slot?.col === c ? ' is-sorting' : ''}`} style={{ ['--gc' as string]: COLOR[c] }}>
              <header>
                <h2>
                  {titles[c][0]}
                  <em>{n}</em>
                </h2>
                {c === 'done' && n > 1 && (
                  <button className="link" onClick={() => (dry() ? say(t('Только показ: в окошке задачи не меняются', 'Preview only: tasks do not change in this window')) : void actions.archiveDone())}>
                    {t('Принять все', 'Accept all')}
                  </button>
                )}
              </header>
              <span className="kb-hint">{titles[c][1]}</span>
              {here && <div className="kb-drop">{here.ok ? here.label : here.why}</div>}
              <div className="kb-cards">
                {view[c].map((s) => {
                  if (s.key === 'all') return s.rows.map((b) => card(b, c));
                  const key = `${c}:${s.key}`;
                  const closed = shut.has(key);
                  return (
                    <div key={key} className={`kb-sub${s.tone ? ` is-${s.tone}` : ''}${s.key === 'accepted' ? ' is-past' : ''}`}>
                      <button className="kb-sub-head" aria-expanded={!closed} onClick={() => fold(key)}>
                        <Icon name={closed ? 'right' : 'down'} size={13} />
                        {s.hue != null && <span className="kb-sub-dot" style={{ ['--h' as string]: s.hue }} />}
                        <span className="kb-sub-name">{s.title}</span>
                        <em>{s.rows.length}</em>
                      </button>
                      {!closed && s.rows.map((b) => card(b, c, { past: s.key === 'accepted' }))}
                    </div>
                  );
                })}
                {n === 0 && !(c === 'done' && accepted.length) && <p className="kb-empty">{t('Пусто', 'Empty')}</p>}
              </div>
            </section>
          );
        })}
      </div>
      {ghost &&
        createPortal(
          <motion.div
            className="kb-ghost"
            style={{ width: ghost.w, left: 0, top: 0 }}
            initial={false}
            animate={{ x: ghost.x, y: ghost.y, scale: ghost.back ? 1 : 1.04, rotate: ghost.back ? 0 : -1.5 }}
            transition={ghost.back ? { type: 'spring', stiffness: 420, damping: 30 } : { duration: 0 }}
            onAnimationComplete={() => ghost.back && setGhost(null)}
          >
            {card(ghost.b, ghost.col, { ghost: true })}
          </motion.div>,
          document.querySelector('.app') ?? document.body,
        )}
    </>
  );
}

/** ⇅ над доской: группировать и сортировать — два независимых выбора, как в TickTick. Меню растёт из кнопки и закрывается кликом мимо. */
function ViewMenu({ sort, group }: { sort: BoardSort; group: BoardGroup }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      setOpen(false);
    };
    window.addEventListener('pointerdown', off);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('pointerdown', off);
      window.removeEventListener('keydown', key, true);
    };
  }, [open]);
  const groups: [BoardGroup, string][] = [
    ['none', t('Нет', 'None')],
    ['topic', t('Тема', 'Topic')],
    ['weight', t('Вес', 'Size')],
    ['due', t('Срок', 'Date')],
  ];
  const sorts: [BoardSort, string][] = [
    ['own', t('Свой порядок', 'My order')],
    ['weight', t('Вес', 'Size')],
    ['changed', t('Изменение', 'Changed')],
    ['due', t('Срок', 'Date')],
    ['title', t('Название', 'Title')],
  ];
  const custom = sort !== 'own' || group !== 'none';
  return (
    <div className="kb-view" ref={box}>
      <button className={`kb-view-btn${open ? ' on' : ''}${custom ? ' is-set' : ''}`} onClick={() => setOpen((v) => !v)} aria-expanded={open} title={t('Группировать и сортировать', 'Group and sort')}>
        <Icon name="sort" size={17} />
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            className="kb-view-menu glass"
            initial={{ opacity: 0, scale: 0.92, y: -4 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.1 } }}
            transition={{ type: 'spring', stiffness: 520, damping: 32 }}
          >
            <h6>{t('Группировать', 'Group by')}</h6>
            <div className="kb-chips" role="radiogroup">
              {groups.map(([k, label]) => (
                <button key={k} role="radio" aria-checked={group === k} className={group === k ? 'on' : ''} onClick={() => set({ boardGroup: k })}>
                  {label}
                </button>
              ))}
            </div>
            <h6>{t('Сортировать', 'Sort by')}</h6>
            <div className="kb-chips" role="radiogroup">
              {sorts.map(([k, label]) => (
                <button key={k} role="radio" aria-checked={sort === k} className={sort === k ? 'on' : ''} onClick={() => set({ boardSort: k })}>
                  {label}
                </button>
              ))}
            </div>
            {custom && (
              <button className="kb-view-reset" onClick={() => set({ boardSort: 'own', boardGroup: 'none' })}>
                {t('Вернуть как было: свой порядок, без групп', 'Back to default: my order, no groups')}
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Полоска выделения: что можно сделать сразу с несколькими — только то, что и так делается кнопкой у одной карточки. */
export function SelBar({ ids, graph, turn, clear }: { ids: string[]; graph: Graph; turn: Set<string>; clear: () => void }) {
  const t = useT();
  const content = useStore((s) => s.settings.content);
  const picked = ids.map((id) => graph.bubbles.find((b) => b.id === id)).filter((b): b is Bubble => !!b && !b.archived);
  const done = picked.filter((b) => b.status === 'done' && !turn.has(b.id));
  const working = picked.filter((b) => b.status === 'working');
  const run = (list: Bubble[], fn: (b: Bubble) => Promise<unknown>, said: [string, string]) => async () => {
    if (dry()) return say(t('Только показ: в окошке задачи не меняются', 'Preview only: tasks do not change in this window'));
    clear();
    try {
      for (const b of list) await fn(b);
      actions.did(...said);
    } catch (e) {
      say(String((e as Error).message || e));
    }
  };
  return (
    <motion.div className="kb-sel" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.16 }}>
      <span className="kb-sel-n">{t(`Выбрано ${picked.length}`, `${picked.length} selected`)}</span>
      {done.length > 0 && (
        <button onClick={run(done, (b) => actions.archive(b.id), [`Принято: ${done.length}`, `Accepted: ${done.length}`])}>
          <Icon name="check" size={14} />
          {t(`Принять ${done.length}`, `Accept ${done.length}`)}
        </button>
      )}
      {working.length > 0 && (
        <button
          onClick={run(working, (b) => actions.status(b.id, 'new', content === 'en' ? 'Back to the queue from the board' : 'Возвращено в очередь с канбана'), [
            `Вернул в очередь: ${working.length}`,
            `Back in the queue: ${working.length}`,
          ])}
        >
          <Icon name="left" size={14} />
          {t(`В очередь ${working.length}`, `To the queue ${working.length}`)}
        </button>
      )}
      <button className="kb-sel-x" onClick={clear} title={t('Снять выделение (Esc)', 'Clear selection (Esc)')}>
        <Icon name="close" size={14} />
      </button>
    </motion.div>
  );
}

function Card(p: {
  b: Bubble;
  col: Col;
  n?: number;
  sortable: boolean;
  past?: boolean;
  gap: 'before' | 'after' | null;
  selected: boolean;
  picking: boolean;
  turn: boolean;
  fresh: boolean;
  q: OpenQ[];
  cat: { title: string; titleEn?: string; hue: number } | undefined;
  lang: 'ru' | 'en';
  ghost?: boolean;
  lifted?: boolean;
  onPress: (e: React.PointerEvent<HTMLElement>) => void;
  onPick: (e: React.MouseEvent) => void;
  dragged: () => boolean;
}) {
  const t = useT();
  const { b, col, q } = p;
  const work = useWorkLine(b);
  const awake = useStore((s) => !!s.data.watch?.alive);
  const ask = q[0];
  const fired = col === 'waiting' && !!b.reminded && b.status === 'waiting';
  const when = p.past && b.archived ? fmtWhen(b.archived.at, p.lang) : b.due && b.status !== 'done' ? `⚑ ${dueInfo(b.due, p.lang).text}` : fmtWhen(b.updatedAt, p.lang);
  return (
    <motion.article
      className={`kb-card is-${col}${p.turn ? ' is-turn' : ''}${p.ghost ? ' is-drag' : ''}${p.lifted ? ' is-lifted' : ''}${p.gap ? ` gap-${p.gap}` : ''}${p.selected ? ' is-selected' : ''}${p.past ? ' is-past' : ''}${b.status === 'blocked' ? ' is-blocked' : ''}`}
      data-qa={p.ghost ? undefined : b.id}
      data-o={p.sortable ? '' : undefined}
      initial={p.ghost ? false : { opacity: 0, scale: 0.96 }}
      animate={{ opacity: 1, scale: 1 }}
      layout={p.ghost ? false : 'position'}
      transition={{ layout: { type: 'spring', stiffness: 500, damping: 40 } }}
      onPointerDown={(e) => {
        // с кнопок карточку не тащим: на них отвечают и принимают; с ⌘ и Shift — выделяют, а не тащат
        if (p.ghost || p.past || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || (e.target as HTMLElement).closest('button, a, input')) return;
        p.onPress(e);
      }}
      onClick={(e) => {
        if (p.ghost || p.dragged() || (e.target as HTMLElement).closest('button, a, input')) return;
        if (!p.past && (e.metaKey || e.ctrlKey || e.shiftKey || p.picking)) return p.onPick(e);
        actions.openBubble(b.id);
      }}
      onContextMenu={p.ghost ? undefined : menuAt(b.id)}
    >
      <header>
        {p.n != null && <i className="kb-n">{p.n}</i>}
        <b>
          {b.title}
          {b.pinned && <PinMark id={b.id} />}
          {p.fresh && <i className="lrow-fresh" title={t('Изменилось с тех пор, как ты открывал этот пузырь', 'Changed since you last opened it')} />}
        </b>
      </header>
      {p.past ? null : p.turn ? (
        // сторож не ждёт — «Claude продолжит» было бы неправдой: ответ дойдёт с сообщением в чат (как на графе и в отчёте, пузырь why-new)
        <span className="kb-turn">{awake ? t('Ты ответил — Claude продолжит', 'You answered — Claude carries on') : t('Ты ответил — увижу, когда напишешь в чат', "You answered — I'll see it when you write in the chat")}</span>
      ) : fired ? (
        <FiredInline b={b} />
      ) : col === 'waiting' ? (
        ask ? <AskInline b={b} q={ask} more={q.length - 1} /> : <p className="kb-needs">{b.needs ?? b.summary}</p>
      ) : work ? (
        <span className={`tb-work${work.live ? ' is-live' : ''}`}>{work.text}</span>
      ) : (
        b.summary && <p>{b.summary}</p>
      )}
      <footer>
        <span className="kb-cat hue" style={{ ['--h' as string]: p.cat?.hue ?? 265 }}>
          <span className="dot" />
          {(p.lang === 'en' ? p.cat?.titleEn : p.cat?.title) ?? p.cat?.title ?? b.category}
        </span>
        {col === 'done' && !p.turn && !p.past ? <DoneButtons b={b} small /> : <span className="kb-when">{when}</span>}
      </footer>
    </motion.article>
  );
}
