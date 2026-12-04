import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'motion/react';
import { actions, useStore, useT } from '../store';
import { asleep, changesSince, claudeTurn, dueInfo, fmtWhen, groupOf, queueOf } from '../lib';
import type { Bubble } from '../types';
import { AskInline, DoneButtons, FiredInline, PinMark, dry, menuAt, openQsOf, say, useWorkLine, type OpenQ } from './taskBits';
import './inbox.css';
import './list.css';
import './board.css';
import './taskbits.css';

/*
 * Канбан — третий вид рядом с «Граф» и «Список» (#/board, клавиша C; пользователь 01.12.2026: «это отдельный вид. граф, лист и канбан!»).
 * Колонки по статусу: Очередь → В работе → Ждёт тебя → Готово, прими. Всегда в один ряд, лентой (пользователь: «канбан так и оставался лентой,
 * и я просто мог мышкой или тачпадом пролистнуть»): не помещается — лента листается вбок; каждая колонка листается вниз сама.
 * Перенос карточки — только то, что человек и так может сделать кнопкой: вернуть в очередь, «Доделать», порядок очереди.
 * В работу, в «ждёт» и в «готово» задачу ставит Claude — туда карточка мягко отскакивает и говорит почему.
 * Колонка с прокруткой обрезала бы карточку в полёте, поэтому летит её копия поверх ленты, а сама карточка ждёт бледной.
 */

type Col = 'queue' | 'working' | 'waiting' | 'done';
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

/** Страница канбана: шапка как у списка, под ней лента колонок до низа окна. */
export function BoardView() {
  const t = useT();
  const lang = useStore((s) => s.settings.lang);
  const graph = useStore((s) => s.data.graph);
  const reports = useStore((s) => s.data.reports);
  const comments = useStore((s) => s.data.comments);
  const since = useStore((s) => s.since);
  const acks = useStore((s) => s.acks);
  const unread = useStore((s) => s.unread);
  const shot = useStore((s) => s.shot);
  const turn = useMemo(() => (graph ? claudeTurn(graph, reports, comments) : new Set<string>()), [graph, reports, comments]);
  const fresh = useMemo(() => (graph ? new Set(changesSince(graph, comments, since, lang, acks, unread).map((c) => c.bubble.id)) : new Set<string>()), [graph, comments, since, lang, acks, unread]);
  if (!graph) return null;
  const sleeping = graph.bubbles.filter((b) => !b.archived && b.status !== 'idea' && asleep(b)).length;
  return (
    <motion.div className="inbox list board-page" initial={shot ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.25 }}>
      <div className="inbox-col list-col is-board">
        {/* заголовок и пояснение не нужны: вид уже назван в переключателе наверху (решение 294) */}
        <header className="inbox-head is-quiet">
          {sleeping > 0 && <p className="kb-sleep">{t(`Ещё ${sleeping} отложено до срока — они в «Списке».`, `${sleeping} more are put off until later — see the List.`)}</p>}
        </header>
        <Board turn={turn} fresh={fresh} />
      </div>
    </motion.div>
  );
}

function Board({ turn, fresh }: { turn: Set<string>; fresh: Set<string> }) {
  const t = useT();
  const lang = useStore((s) => s.settings.lang);
  const content = useStore((s) => s.settings.content);
  const graph = useStore((s) => s.data.graph)!;
  const reports = useStore((s) => s.data.reports);
  const comments = useStore((s) => s.data.comments);
  // куда карточку уже перенесли, пока сервер не ответил (а в окошке — до конца показа)
  const [moved, setMoved] = useState<Record<string, Col>>({});
  const [order, setOrder] = useState<string[] | null>(null);
  const [over, setOver] = useState<{ col: Col; v: Verdict } | null>(null);
  // место в очереди, куда встанет карточка: черта над карточкой с этим номером (или под последней)
  const [slot, setSlot] = useState<number | null>(null);
  const [ghost, setGhost] = useState<Ghost | null>(null);
  const lastDrag = useRef(0);
  const lane = useRef<HTMLDivElement>(null);
  const [fade, setFade] = useState({ l: false, r: false });

  const spots = useMemo(() => queueOf(graph), [graph]);

  const cols = useMemo(() => {
    const out: Record<Col, Bubble[]> = { queue: [], working: [], waiting: [], done: [] };
    for (const b of graph.bubbles) {
      if (b.archived || b.status === 'idea' || asleep(b)) continue;
      const c: Col | null = moved[b.id] ?? (turn.has(b.id) || b.status === 'new' ? 'queue' : b.status === 'working' ? 'working' : b.status === 'waiting' || b.status === 'blocked' ? 'waiting' : b.status === 'done' ? 'done' : null);
      if (c) out[c].push(b);
    }
    const byWeight = (a: Bubble, b: Bubble) => b.weight - a.weight || +new Date(b.updatedAt) - +new Date(a.updatedAt);
    const n = (b: Bubble) => (order?.includes(b.id) ? order.indexOf(b.id) + 1 : spots.get(b.id)?.n ?? Infinity);
    // сначала то, где ты уже ответил (Claude возьмёт первым), потом очередь по номеру, потом шаги незапущенных целей
    out.queue.sort((a, b) => (turn.has(b.id) ? 1 : 0) - (turn.has(a.id) ? 1 : 0) || (n(a) === n(b) ? 0 : n(a) - n(b)) || byWeight(a, b));
    out.working.sort(byWeight);
    out.waiting.sort((a, b) => (b.reminded ? 1 : 0) - (a.reminded ? 1 : 0) || byWeight(a, b));
    out.done.sort(byWeight);
    return out;
  }, [graph, turn, moved, spots, order]);
  const queued = cols.queue.filter((b) => spots.has(b.id) && !turn.has(b.id));

  /* ───── лента: высота до низа окна, затухание у краёв, колесо над шапками и перетаскивание пустого места ───── */
  useLayoutEffect(() => {
    const el = lane.current;
    if (!el) return;
    const fit = () => {
      const top = el.getBoundingClientRect().top;
      el.style.setProperty('--kb-h', `${Math.max(320, window.innerHeight - top - 10)}px`);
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
  // куда встанет карточка внутри очереди: сколько середин других карточек выше курсора
  const slotAt = (id: string, y: number) =>
    [...document.querySelectorAll<HTMLElement>('[data-kbcol="queue"] .kb-card[data-q]')].filter((el) => el.dataset.qa !== id).filter((el) => {
      const r = el.getBoundingClientRect();
      return r.top + r.height / 2 < y;
    }).length;
  const reorderable = (b: Bubble, from: Col) => from === 'queue' && spots.has(b.id) && !turn.has(b.id) && queued.length > 1;

  const hover = (b: Bubble, from: Col, x: number, y: number) => {
    const to = colAt(x, y);
    if (to === 'queue' && reorderable(b, from)) {
      setOver((o) => (o ? null : o));
      const s = slotAt(b.id, y);
      setSlot((v) => (v === s ? v : s));
      return;
    }
    setSlot((v) => (v == null ? v : null));
    const v = to ? verdict(b, from, to) : null;
    setOver((o) => (!to || !v ? (o ? null : o) : o?.col === to && o.v.ok === v.ok ? o : { col: to, v }));
  };

  /** Отпустил карточку: true — она встала на новое место, false — отскакивает обратно. */
  const drop = (b: Bubble, from: Col, x: number, y: number): boolean => {
    setOver(null);
    setSlot(null);
    const to = colAt(x, y);
    if (to === 'queue' && reorderable(b, from)) {
      const ids = queued.map((q) => q.id).filter((id) => id !== b.id);
      ids.splice(slotAt(b.id, y), 0, b.id);
      if (ids.join() === queued.map((q) => q.id).join()) return false;
      setOrder(ids);
      if (dry()) {
        say(t('Только показ: в окошке очередь не меняется', 'Preview only: the queue does not change in this window'));
        return true;
      }
      actions
        .queue(ids)
        .catch((e) => say(String((e as Error).message || e)))
        .finally(() => setOrder(null));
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

  const titles: Record<Col, [string, string]> = {
    queue: [t('Очередь', 'Queue'), t('Claude берёт по порядку. Перенеси — поменяешь порядок', 'Claude takes them in order. Drag to reorder')],
    working: [t('В работе', 'In progress'), t('Claude делает сейчас', 'Claude is on it now')],
    waiting: [t('Ждёт тебя', 'Waiting for you'), t('Нужен твой ответ', 'Your answer is needed')],
    done: [t('Готово, прими', 'Done, accept'), t('Посмотри и прими', 'Review and accept')],
  };

  const card = (b: Bubble, c: Col, extra: { ghost?: boolean } = {}) => {
    const qi = queued.findIndex((q) => q.id === b.id);
    return (
      <Card
        key={b.id}
        b={b}
        col={c}
        n={c === 'queue' && qi >= 0 ? qi + 1 : undefined}
        gap={!extra.ghost && c === 'queue' && slot != null && qi >= 0 ? (slot === qi ? 'before' : slot === queued.length && qi === queued.length - 1 ? 'after' : null) : null}
        turn={turn.has(b.id)}
        fresh={fresh.has(b.id)}
        q={c === 'waiting' ? openQsOf(b, reports, comments) : []}
        cat={groupOf(graph, b)}
        lang={lang}
        ghost={extra.ghost}
        lifted={!extra.ghost && ghost?.b.id === b.id}
        onPress={(e) => press(b, c, e)}
        dragged={() => Date.now() - lastDrag.current < 350}
      />
    );
  };

  return (
    <>
      <div ref={lane} className={`kb${fade.l ? ' fade-l' : ''}${fade.r ? ' fade-r' : ''}${ghost ? ' is-dragging' : ''}`} onPointerDown={pan}>
        {COLS.map((c) => {
          const rows = cols[c];
          const here = over?.col === c ? over.v : null;
          return (
            <section key={c} data-kbcol={c} className={`kb-col${here ? (here.ok ? ' is-ok' : ' is-no') : ''}${c === 'queue' && slot != null ? ' is-sorting' : ''}`} style={{ ['--gc' as string]: COLOR[c] }}>
              <header>
                <h2>
                  {titles[c][0]}
                  <em>{rows.length}</em>
                </h2>
                {c === 'done' && rows.length > 1 && (
                  <button className="link" onClick={() => (dry() ? say(t('Только показ: в окошке задачи не меняются', 'Preview only: tasks do not change in this window')) : void actions.archiveDone())}>
                    {t('Принять все', 'Accept all')}
                  </button>
                )}
              </header>
              <span className="kb-hint">{titles[c][1]}</span>
              {here && <div className="kb-drop">{here.ok ? here.label : here.why}</div>}
              <div className="kb-cards">
                {rows.map((b) => card(b, c))}
                {rows.length === 0 && <p className="kb-empty">{t('Пусто', 'Empty')}</p>}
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

function Card(p: {
  b: Bubble;
  col: Col;
  n?: number;
  gap: 'before' | 'after' | null;
  turn: boolean;
  fresh: boolean;
  q: OpenQ[];
  cat: { title: string; titleEn?: string; hue: number } | undefined;
  lang: 'ru' | 'en';
  ghost?: boolean;
  lifted?: boolean;
  onPress: (e: React.PointerEvent<HTMLElement>) => void;
  dragged: () => boolean;
}) {
  const t = useT();
  const { b, col, q } = p;
  const work = useWorkLine(b);
  const ask = q[0];
  const fired = col === 'waiting' && !!b.reminded && b.status === 'waiting';
  const when = b.due && b.status !== 'done' ? `⚑ ${dueInfo(b.due, p.lang).text}` : fmtWhen(b.updatedAt, p.lang);
  return (
    <motion.article
      className={`kb-card is-${col}${p.turn ? ' is-turn' : ''}${p.ghost ? ' is-drag' : ''}${p.lifted ? ' is-lifted' : ''}${p.gap ? ` gap-${p.gap}` : ''}`}
      data-qa={p.ghost ? undefined : b.id}
      data-q={!p.ghost && p.n != null ? '' : undefined}
      initial={p.ghost ? false : { opacity: 0, scale: 0.96 }}
      animate={{ opacity: 1, scale: 1 }}
      onPointerDown={(e) => {
        // с кнопок карточку не тащим: на них отвечают и принимают
        if (p.ghost || e.button !== 0 || (e.target as HTMLElement).closest('button, a, input')) return;
        p.onPress(e);
      }}
      onClick={(e) => {
        if (p.ghost || p.dragged() || (e.target as HTMLElement).closest('button, a, input')) return;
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
      {p.turn ? (
        <span className="kb-turn">{t('Ты ответил — Claude продолжит', 'You answered — Claude carries on')}</span>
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
        {col === 'done' && !p.turn ? <DoneButtons b={b} small /> : <span className="kb-when">{when}</span>}
      </footer>
    </motion.article>
  );
}
