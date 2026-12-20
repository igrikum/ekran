import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, Reorder, useDragControls } from 'motion/react';
import { actions, set, useStore, useT } from '../store';
import { asleep, bubbleHue, dueInfo, blockersOf, changesSince, claudeTurn, fmtDay, fmtTime, fmtWhen, groupId, groupOf, groupsOf, plural, offQueueOf, queueOf, remindWhen, stepsOf } from '../lib';
import type { Bubble, Graph } from '../types';
import { Icon } from '../ui/Icon';
import { StatusGlyph } from '../ui/status';
import { AskInline, DoneButtons, FiredInline, PinMark, dry, menuAt, openQsOf, say, useWorkLine } from './taskBits';
import './inbox.css';
import './list.css';
import './taskbits.css';
import './board.css';
import { SelBar } from './Board';

interface Group {
  key: string;
  title: string;
  hint?: string;
  color?: string;
  rows: Bubble[];
  action?: 'acceptAll';
}

type ListSort = 'sections' | 'topics' | 'due' | 'changed';

/** Свёрнутые разделы списка — помнятся между заходами. */
const FOLD_KEY = 'ekran:listFold';
const readFold = () => {
  try {
    return new Set<string>(JSON.parse(localStorage.getItem(FOLD_KEY) ?? '[]'));
  } catch {
    return new Set<string>();
  }
};

/**
 * Вид списком — те же пузыри, что на графе, но в порядке «что от меня нужно».
 * Всё, что делаешь с задачей на графе, — прямо в строке (list-views): ответ на вопрос, «Принять» и «Доделать»,
 * напоминание, правая кнопка — то же меню, порядок очереди — переносом строки.
 */
export function ListView() {
  const t = useT();
  // та же правда, что в отчёте: сторож не спит — Claude возьмётся сам
  const awake = useStore((st) => !!st.data.watch?.alive);
  const lang = useStore((s) => s.settings.lang);
  const colorBy = useStore((s) => s.settings.bubbleColor);
  const graph = useStore((s) => s.data.graph)!;
  const comments = useStore((s) => s.data.comments);
  const side = useStore((s) => s.side);
  const since = useStore((s) => s.since);
  const acks = useStore((s) => s.acks);
  const unread = useStore((s) => s.unread);
  const shot = useStore((s) => s.shot);
  const reports = useStore((s) => s.data.reports);
  // «Вид» → порядок списка (решение 244)
  const listSort = useStore((s) => s.listSort) as ListSort;
  const msgs = useStore((s) => s.data.messages);
  const turn = useMemo(() => claudeTurn(graph, reports, comments, msgs), [graph, reports, comments, msgs]);
  const spots = useMemo(() => queueOf(graph, turn), [graph, turn]);

  const fresh = useMemo(() => new Set(changesSince(graph, comments, since, lang, acks, unread).map((c) => c.bubble.id)), [graph, comments, since, lang, acks, unread]);

  const groups = useMemo<Group[]>(() => {
    const byWeight = (a: Bubble, b: Bubble) => b.weight - a.weight || +new Date(b.updatedAt) - +new Date(a.updatedAt);
    if (side === 'back') {
      const weeks = new Map<number, Bubble[]>();
      for (const b of graph.bubbles.filter((x) => x.archived)) {
        const d = new Date(b.archived!.at);
        d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
        d.setHours(0, 0, 0, 0);
        weeks.set(+d, [...(weeks.get(+d) ?? []), b]);
      }
      return [...weeks.entries()]
        .sort((a, b) => b[0] - a[0])
        .map(([start, rows]) => {
          const end = new Date(start);
          end.setDate(end.getDate() + 6);
          return { key: String(start), title: `${fmtDay(start, lang)} – ${fmtDay(+end, lang)}`, rows: rows.sort((a, b) => +new Date(b.archived!.at) - +new Date(a.archived!.at)) };
        });
    }
    // шаги живой цели стоят под ней, а не по разделам (решение 277)
    const all = graph.bubbles.filter((b) => !b.archived && b.status !== 'idea' && !(b.goal && graph.bubbles.some((x) => x.id === b.goal && !x.archived && x.status !== 'idea')));
    if (listSort === 'due') {
      // сначала то, у чего есть срок, — по сроку; потом остальное, свежее сверху
      const at = (b: Bubble) => Math.min(b.remind ? +new Date(b.remind.at) : Infinity, b.due ? +new Date(b.due) : Infinity);
      return [{ key: 'due', title: t('По сроку', 'By time'), hint: t('Сначала задачи с напоминанием — по дате, потом остальные', 'Tasks with a reminder first, by date, then the rest'), rows: [...all].sort((a, b) => at(a) - at(b) || +new Date(b.updatedAt) - +new Date(a.updatedAt)) }];
    }
    if (listSort === 'changed') return [{ key: 'changed', title: t('По изменению', 'By last change'), hint: t('Что менялось недавно — сверху', 'Most recently changed first'), rows: [...all].sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt)) }];
    // отложенные до срока (решение 243) — отдельно, внизу, по дням; в остальных разделах их нет
    const live = all.filter((b) => !asleep(b));
    if (listSort === 'topics') {
      // по темам — как острова на графе; внутри темы сначала то, что ждёт тебя
      const rank = (b: Bubble) => (turn.has(b.id) ? 2 : b.status === 'waiting' || b.status === 'blocked' ? 0 : b.status === 'done' ? 1 : b.status === 'working' ? 3 : 4);
      const by = new Map<string, Bubble[]>();
      for (const b of live) by.set(groupId(graph, b), [...(by.get(groupId(graph, b)) ?? []), b]);
      return groupsOf(graph)
        .filter((c) => by.has(c.id))
        .map((c) => ({ key: `topic-${c.id}`, title: (lang === 'en' ? c.titleEn : c.title) ?? c.title, color: `oklch(0.62 0.15 ${c.hue})`, rows: by.get(c.id)!.sort((a, b) => rank(a) - rank(b) || byWeight(a, b)) }));
    }
    const sleeping = all.filter((b) => asleep(b)).sort((a, b) => +new Date(a.remind!.at) - +new Date(b.remind!.at));
    const dayOf = (at: string) => {
      const d = new Date(at);
      const n = new Date();
      const diff = Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(n.getFullYear(), n.getMonth(), n.getDate())) / 864e5);
      if (diff <= 0) return t('сегодня', 'today');
      if (diff === 1) return t('завтра', 'tomorrow');
      if (diff < 7) return d.toLocaleDateString(lang === 'ru' ? 'ru-RU' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
      return t('через неделю и дальше', 'next week and later');
    };
    const later: Group[] = [];
    for (const b of sleeping) {
      const day = dayOf(b.remind!.at);
      const g = later.find((x) => x.title.endsWith(day));
      if (g) g.rows.push(b);
      else later.push({ key: `later-${later.length}`, title: `${t('Позже', 'Later')}, ${day}`, hint: later.length ? undefined : t('До срока этих задач нет на графе и в очереди Claude. В срок — или раньше, если Claude что-то сделал по задаче, — уведомление, и она вернётся золотой', 'Until their time these tasks are off the graph and out of Claude\'s queue. Then, or sooner if Claude did something on the task, you get a notification and it comes back gold'), color: 'var(--ink-3)', rows: [b] });
    }
    const idleStep = (b: Bubble) => b.status === 'new' && !!b.goal && !graph.bubbles.find((x) => x.id === b.goal)?.autopilot?.on;
    // «ждут другой пузырь» — только новые: задача в работе уже взята, её место — «в работе», как на графе и канбане (пузырь why-new)
    const held = live.filter((b) => b.status === 'new' && !turn.has(b.id) && !idleStep(b) && blockersOf(graph, b).length > 0);
    const heldIds = new Set(held.map((b) => b.id));
    const n = (b: Bubble) => spots.get(b.id)?.n ?? Infinity;
    // свой порядок раздела (kanban-ticktick): тот же, что у колонки канбана; кого не двигали — по весу ниже
    const own = (col: 'working' | 'waiting' | 'done', then: (a: Bubble, b: Bubble) => number) => (a: Bubble, b: Bubble) => {
      const list = graph.order?.[col] ?? [];
      const x = list.indexOf(a.id);
      const y = list.indexOf(b.id);
      return (x === y ? 0 : x < 0 ? 1 : y < 0 ? -1 : x - y) || then(a, b);
    };
    return [
      { key: 'waiting', title: t('Ждёт тебя', 'Waiting for you'), hint: t('Здесь нужен твой ответ или решение', 'Your answer or decision is needed'), color: 'var(--warn)', rows: live.filter((b) => (b.status === 'waiting' || b.status === 'blocked') && !turn.has(b.id)).sort(own('waiting', (a, b) => (b.reminded ? 1 : 0) - (a.reminded ? 1 : 0) || byWeight(a, b))) },
      { key: 'turn', title: t('Ты ответил — Claude продолжит', 'You answered — Claude carries on'), hint: awake ? t('Claude уже видит ответ и берётся сам. В чат писать не нужно', 'Claude already sees it and picks it up. No need to write in the chat') : t('Claude продолжит при твоём следующем сообщении в чате', 'Claude continues with your next chat message'), color: 'var(--work)', rows: live.filter((b) => turn.has(b.id)).sort(byWeight) },
      { key: 'done', title: t('Готово — прими', 'Done — accept'), hint: t('Посмотри и нажми «Принять»: пузырь уйдёт на Изнанку', 'Review and press Accept: the bubble moves to the Underside'), color: 'var(--ok)', rows: live.filter((b) => b.status === 'done' && !turn.has(b.id)).sort(own('done', byWeight)), action: 'acceptAll' as const },
      { key: 'working', title: t('В работе', 'In progress'), color: 'var(--work)', rows: live.filter((b) => b.status === 'working' && !heldIds.has(b.id)).sort(own('working', byWeight)) },
      // очередь — в том порядке, в каком Claude возьмёт; перенос строки меняет порядок
      { key: 'ready', title: t('Очередь', 'Queue'), hint: t('Claude берёт по порядку. Перенеси строку — поменяешь порядок', 'Claude takes them in order. Drag a row to reorder'), color: 'var(--info)', rows: live.filter((b) => b.status === 'new' && !heldIds.has(b.id) && !turn.has(b.id) && !idleStep(b) && !offQueueOf(graph, b)).sort((a, b) => (n(a) === n(b) ? 0 : n(a) - n(b)) || byWeight(a, b)) },
      { key: 'held', title: t('Ждут другой пузырь', 'Waiting on another bubble'), rows: held.sort(byWeight) },
      // сами не возьмутся: ты остановил, цель на паузе, ждут внешнего (пузырь logic-audit) — раньше стояли в «Очереди»
      { key: 'off', title: t('Стоят', 'Standing'), hint: t('Claude их сам не возьмёт: ты остановил, цель на паузе или ждут внешнего', 'Claude won’t take these by itself: you stopped them, the goal is paused, or they wait for something outside'), color: 'var(--ink-3)', rows: live.filter((b) => b.status === 'new' && !heldIds.has(b.id) && !turn.has(b.id) && !idleStep(b) && !!offQueueOf(graph, b)).sort(byWeight) },
      // шаги цели, которую ещё не запустили или поставили на паузу (решение 257): ни «можно брать», ни очередь — ждут кнопки «Запустить» в цели
      { key: 'goalwait', title: t('Ждут запуска цели', 'Waiting for their goal to start'), hint: t('Шаги пойдут сами, когда в цели нажмут «Запустить»', 'The steps run once their goal is started'), rows: live.filter((b) => idleStep(b) && !turn.has(b.id)) },
      ...later,
    ].filter((g) => g.rows.length > 0);
  }, [graph, side, lang, t, turn, awake, listSort, spots]);

  const total = groups.reduce((n, g) => n + g.rows.length, 0);

  // свёрнутые разделы — как свёрнутые группы на графе
  const [folded, setFolded] = useState(readFold);
  const fold = (key: string) =>
    setFolded((f) => {
      const next = new Set(f);
      if (!next.delete(key)) next.add(key);
      localStorage.setItem(FOLD_KEY, JSON.stringify([...next]));
      return next;
    });

  // порядок очереди переносом строки: пока тянешь — порядок свой, отпустил — уходит Claude
  // и свой порядок разделов «Ждёт тебя», «Готово», «В работе» — тем же переносом (kanban-ticktick)
  const SORTABLE: Record<string, 'working' | 'waiting' | 'done' | 'queue'> = { ready: 'queue', working: 'working', waiting: 'waiting', done: 'done' };
  const idsOf = (key: string) => (key === 'ready' ? groups.find((g) => g.key === 'ready')?.rows.filter((b) => spots.has(b.id)).map((b) => b.id) ?? [] : groups.find((g) => g.key === key)?.rows.map((b) => b.id) ?? []);
  const [order, setOrder] = useState<{ key: string; ids: string[] } | null>(null);
  const orderRef = useRef<{ key: string; ids: string[] } | null>(null);
  orderRef.current = order;
  const commitOrder = async () => {
    const o = orderRef.current;
    if (!o || o.ids.join() === idsOf(o.key).join()) return setOrder(null);
    if (dry()) {
      say(t('Только показ: в окошке порядок не меняется', 'Preview only: the order does not change in this window'));
      return;
    }
    const col = SORTABLE[o.key];
    try {
      if (col === 'queue') {
        // остальная очередь (ждущие другую задачу) остаётся за ними в прежнем порядке
        const rest = [...spots.entries()].sort((a, b) => a[1].n - b[1].n).map(([id]) => id).filter((id) => !o.ids.includes(id));
        await actions.queue([...o.ids, ...rest]);
      } else await actions.order(col, o.ids);
    } catch (e) {
      say(String((e as Error).message || e));
    } finally {
      setOrder(null);
    }
  };

  // ⌘-клик и Shift-клик выделяют строки, полоска сверху — те же действия, что у канбана
  const [sel, setSel] = useState<Set<string>>(new Set());
  const anchor = useRef<string | null>(null);
  const pick = (id: string, e: React.MouseEvent) => {
    setSel((s0) => {
      const next = new Set(s0);
      if (e.shiftKey && anchor.current) {
        const ids = [...document.querySelectorAll<HTMLElement>('.lrow[data-qa]')].map((el) => el.dataset.qa!);
        const i = ids.indexOf(anchor.current);
        const j = ids.indexOf(id);
        if (i >= 0 && j >= 0) {
          for (const x of ids.slice(Math.min(i, j), Math.max(i, j) + 1)) next.add(x);
          return next;
        }
      }
      if (!next.delete(id)) next.add(id);
      return next;
    });
    anchor.current = id;
  };
  // стрелки ↑↓ ходят по строкам, Enter открывает отчёт, Esc снимает выделение — без мыши, как в TickTick
  const [cursor, setCursor] = useState<string | null>(null);
  const openId = useStore((s) => s.open);
  useEffect(() => {
    if (side !== 'front') return;
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (openId || /^(INPUT|TEXTAREA)$/.test(el?.tagName ?? '') || el?.isContentEditable || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Escape' && sel.size) {
        e.stopImmediatePropagation();
        return setSel(new Set());
      }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Enter') return;
      const ids = [...document.querySelectorAll<HTMLElement>('.lrow[data-qa]')].map((x) => x.dataset.qa!);
      if (!ids.length) return;
      if (e.key === 'Enter') {
        if (!cursor || !ids.includes(cursor)) return;
        e.preventDefault();
        return actions.openBubble(cursor);
      }
      e.preventDefault();
      const i = cursor ? ids.indexOf(cursor) : -1;
      const next = ids[Math.max(0, Math.min(ids.length - 1, i < 0 ? 0 : i + (e.key === 'ArrowDown' ? 1 : -1)))];
      if (e.shiftKey && cursor) setSel((s0) => new Set([...s0, cursor, next]));
      setCursor(next);
      document.querySelector(`.lrow[data-qa="${CSS.escape(next)}"]`)?.scrollIntoView({ block: 'nearest' });
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [side, openId, sel.size, cursor]);
  useEffect(() => {
    const live = new Set(groups.flatMap((g) => g.rows.map((b) => b.id)));
    setSel((s0) => ([...s0].every((id) => live.has(id)) ? s0 : new Set([...s0].filter((id) => live.has(id)))));
  }, [groups]);

  const front = side === 'front';
  const rowProps = { graph, side, colorBy, turn, fresh, lang, sel, cursor, onPick: front ? pick : undefined, picking: sel.size > 0 };

  return (
    <motion.div className="inbox list scroll" initial={shot ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.25 }}>
      <div className="inbox-col list-col">
        <header className={`inbox-head${front ? ' is-quiet' : ''}`}>
          {/* на лицевом списке заголовок и пояснение не нужны: вид уже назван в переключателе наверху (решение 294) */}
          {!front && <h1>{side === 'back' ? t('Изнанка списком', 'The Underside as a list') : t('Список', 'List')}</h1>}
          {front && sel.size > 0 && (
            <AnimatePresence>
              <SelBar ids={[...sel]} graph={graph} turn={turn} clear={() => setSel(new Set())} />
            </AnimatePresence>
          )}
          {front && !sel.size && (
            // порядок списка — здесь, в самом списке (решение 245), а не в «Виде»
            <div className="vp-seg list-sort" role="radiogroup" aria-label={t('Порядок', 'Order')}>
              {(['sections', 'topics', 'due', 'changed'] as const).map((k) => (
                <button key={k} role="radio" aria-checked={listSort === k} className={listSort === k ? 'on' : ''} onClick={() => set({ listSort: k })}>
                  {{ sections: t('По разделам', 'Sections'), topics: t('По темам', 'Topics'), due: t('По сроку', 'By time'), changed: t('По изменению', 'By change') }[k]}
                </button>
              ))}
            </div>
          )}
          {!front && <p>
            {side === 'back'
              ? t('Всё принятое и снятое, по неделям. Свежие сверху.', 'Everything accepted or dropped, week by week. Newest first.')
              : t('Те же пузыри, что на графе, в порядке «что от меня нужно». Правая кнопка по строке — то же меню, что на графе.', 'The same bubbles as on the graph, ordered by what needs you. Right-click a row for the same menu as on the graph.')}
          </p>}
        </header>
        {total === 0 && <p className="inbox-none">{t('Здесь пока пусто.', 'Nothing here yet.')}</p>}
        {groups.map((g) => {
          const shut = folded.has(g.key);
          const own = idsOf(g.key);
          const sortable = front && listSort === 'sections' && g.key in SORTABLE && own.length > 1;
          const ids = order?.key === g.key ? order.ids : own;
          return (
            <section key={g.key} id={g.key === 'later-0' ? 'later' : undefined} className={`lgroup${shut ? ' is-shut' : ''}`} style={{ ['--gc' as string]: g.color ?? 'var(--ink-3)' }}>
              <header>
                <h2>
                  <button className="lgroup-fold" onClick={() => fold(g.key)} aria-expanded={!shut} title={shut ? t('Развернуть', 'Expand') : t('Свернуть', 'Collapse')}>
                    <Icon name={shut ? 'right' : 'down'} size={13} stroke={2.4} />
                    {g.title}
                    <em>{g.rows.length}</em>
                  </button>
                </h2>
                {g.hint && !shut && <span>{g.hint}</span>}
                {g.action === 'acceptAll' && g.rows.length > 1 && (
                  <button className="link" onClick={() => (dry() ? say(t('Только показ', 'Preview only')) : void actions.archiveDone())}>
                    {lang === 'ru' ? `Принять все ${g.rows.length}` : `Accept all ${g.rows.length}`}
                  </button>
                )}
              </header>
              {!shut &&
                (sortable ? (
                  <Reorder.Group as="div" axis="y" className="lrows" values={ids} onReorder={(v) => setOrder({ key: g.key, ids: v })}>
                    {[...ids.map((id) => g.rows.find((b) => b.id === id)!).filter(Boolean), ...g.rows.filter((b) => !ids.includes(b.id))].map((b) => (
                      <Row key={b.id} b={b} gkey={g.key} n={g.key !== 'ready' || !ids.includes(b.id) ? undefined : order?.key === 'ready' ? ids.indexOf(b.id) + 1 : spots.get(b.id)?.n} onDragEnd={() => void commitOrder()} sortable={ids.includes(b.id)} {...rowProps} />
                    ))}
                  </Reorder.Group>
                ) : (
                  <div className="lrows">
                    {g.rows.map((b) => (
                      <Row key={b.id} b={b} gkey={g.key} n={front && g.key === 'ready' ? spots.get(b.id)?.n : undefined} {...rowProps} />
                    ))}
                  </div>
                ))}
            </section>
          );
        })}
        {front && total > 0 && (
          <p className="list-foot">
            {lang === 'ru' ? `${total} ${plural(total, 'пузырь', 'пузыря', 'пузырей')} на лицевой стороне.` : `${total} bubbles on the front side.`}{' '}
            <button className="link" onClick={() => actions.flipTo('back')}>
              {t('Показать Изнанку', 'Show the Underside')}
            </button>
          </p>
        )}
      </div>
    </motion.div>
  );
}

/** Одна строка списка — пузырь со всем, что с ним можно сделать на графе. */
function Row(p: {
  b: Bubble;
  gkey: string;
  n?: number;
  sortable?: boolean;
  onDragEnd?: () => void;
  graph: Graph;
  side: 'front' | 'back';
  colorBy: 'status' | 'group';
  turn: Set<string>;
  fresh: Set<string>;
  lang: 'ru' | 'en';
  sel: Set<string>;
  cursor: string | null;
  picking: boolean;
  onPick?: (id: string, e: React.MouseEvent) => void;
}) {
  const t = useT();
  const { b, graph, side, turn, lang } = p;
  const reports = useStore((s) => s.data.reports);
  const comments = useStore((s) => s.data.comments);
  const controls = useDragControls();
  const dragged = useRef(0);
  const work = useWorkLine(b);
  const cat = groupOf(graph, b);
  const front = side === 'front';
  const by = p.gkey === 'held' ? blockersOf(graph, b) : [];
  const isTurn = turn.has(b.id);
  const waits = front && !isTurn && (b.status === 'waiting' || b.status === 'blocked');
  const fired = waits && !!b.reminded && b.status === 'waiting';
  const qs = waits && !fired ? openQsOf(b, reports, comments) : [];
  // с чего задача началась: связь «выросла из»
  const from = front ? graph.links.find((l) => l.kind === 'continues' && l.from === b.id) : undefined;
  const fromTitle = from ? graph.bubbles.find((x) => x.id === from.to)?.title : undefined;
  const sub = by.length
    ? `${t('после', 'after')}: ${by.map((x) => x.title).join(', ')}`
    : b.status === 'waiting' || b.status === 'blocked'
      ? b.needs ?? b.summary
      : b.archived?.reason ?? b.summary;
  const inner = (
    <>
      <button
        className="lrow-main"
        onClick={(e) => {
          if (Date.now() - dragged.current < 350) return;
          if (p.onPick && (e.metaKey || e.ctrlKey || e.shiftKey || p.picking)) return p.onPick(b.id, e);
          actions.openBubble(b.id);
        }}
      >
        {p.n != null ? <i className="lrow-n">{p.n}</i> : <StatusGlyph status={p.gkey === 'turn' || isTurn ? 'new' : b.status} size={18} />}
        <span className="lrow-text">
          <b>
            {b.title}
            {b.pinned && <PinMark id={b.id} />}
            {p.fresh.has(b.id) && <i className="lrow-fresh" title={t('Изменилось с тех пор, как ты открывал этот пузырь', 'Changed since you last opened it')} />}
          </b>
          {front && work ? <span className={`tb-work${work.live ? ' is-live' : ''}`}>{work.text}</span> : !qs.length && !fired && <span>{sub}</span>}
          {fromTitle && <span className="lrow-from">{t(`выросла из «${fromTitle}»`, `grew out of “${fromTitle}”`)}</span>}
        </span>
        {/* подпись группы — всегда в цвете группы, даже когда строка покрашена по статусу */}
        <span className="lrow-cat hue" style={{ ['--h' as string]: cat?.hue ?? 265 }}>
          <span className="dot" />
          {(lang === 'en' ? cat?.titleEn : cat?.title) ?? cat?.title ?? b.category}
        </span>
        <span className={`lrow-when${b.reminded ? ' is-fired' : ''}`}>
          {/* у отложенной — когда вернётся; у сработавшей — когда сработала; у остальных — когда менялась */}
          {asleep(b) && b.remind
            ? `⏰ ${remindWhen(b.remind.at, lang)}${b.remind.every ? `, ${{ day: t('каждый день', 'daily'), weekdays: t('по будням', 'weekdays'), week: t('каждую неделю', 'weekly'), month: t('каждый месяц', 'monthly') }[b.remind.every]}` : ''}`
            : b.reminded
              ? `⏰ ${b.reminded.early ? t('вернулся', 'back') : t('сработало', 'fired')} ${fmtTime(b.reminded.at)}`
              : b.due && b.status !== 'done'
                ? `⚑ ${dueInfo(b.due, lang).text}`
                : fmtWhen(b.archived?.at ?? b.updatedAt, lang)}
        </span>
      </button>
      {front && b.status === 'done' && !isTurn && <DoneButtons b={b} />}
      {(fired || qs.length > 0) && <div className="lrow-act">{fired ? <FiredInline b={b} /> : <AskInline b={b} q={qs[0]} more={qs.length - 1} />}</div>}
      {front && stepsOf(graph.bubbles, b.id).length > 0 && (
        <div className="lrow-steps">
          {stepsOf(graph.bubbles, b.id).map((x, i) => (
            <button key={x.id} className={`is-${x.status}`} onClick={() => actions.openBubble(x.id)} title={x.title}>
              <i>{x.status === 'done' ? <Icon name="check" size={10} stroke={2.8} /> : i + 1}</i>
              <span>{x.title}</span>
            </button>
          ))}
        </div>
      )}
      {side === 'back' && (
        <button className="lrow-restore" onClick={() => void actions.restore(b.id)} title={t('Вернуть на лицевую сторону', 'Bring back to the front')}>
          <Icon name="restore" size={16} />
        </button>
      )}
    </>
  );
  const cls = `lrow hue${waits ? ' is-waits' : ''}${p.sortable ? ' is-sortable' : ''}${p.sel.has(b.id) ? ' is-selected' : ''}${p.cursor === b.id ? ' is-cursor' : ''}`;
  const style = { ['--h' as string]: bubbleHue(graph, b, p.colorBy, turn) };
  if (p.sortable)
    return (
      <Reorder.Item
        as="div"
        value={b.id}
        className={cls}
        style={style}
        data-qa={b.id}
        dragListener={false}
        dragControls={controls}
        onPointerDown={(e) => {
          if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || (e.target as HTMLElement).closest('.lrow-act, .tb-done, .lrow-steps')) return;
          controls.start(e);
        }}
        onDragStart={() => (dragged.current = Date.now())}
        onDragEnd={() => {
          dragged.current = Date.now();
          p.onDragEnd?.();
        }}
        whileDrag={{ scale: 1.015, zIndex: 5, boxShadow: '0 16px 36px -14px rgba(20,24,50,0.4)' }}
        onContextMenu={menuAt(b.id)}
      >
        {inner}
      </Reorder.Item>
    );
  return (
    <div className={cls} style={style} data-qa={b.id} onContextMenu={front || p.side === 'back' ? menuAt(b.id) : undefined}>
      {inner}
    </div>
  );
}
