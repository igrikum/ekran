import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Bubble as B, Status } from '../types';
import { actions, get, reducedMotion, resolvedTheme, set, track, useStore, useT, type Side } from '../store';
import { fixOpenKey, isFixOption, openQsOf, stopLine, userStopOf, STATUS_HUE, byTopic, changesSince, clamp, claudeTurn, fmtDay, groupId, groupsAsTopics, groupsOf, radiusByLinks, radiusOf, shownAt, statusAt, queueOf, remindWhen, firedText, turnLineOf, type TurnLine, doneAt, agoShort, asleep, dueInfo, stepsOf, tryOn, readyIn } from '../lib';
import { Engine, sizeScale, type ClusterIn, type NodeIn } from './engine';
import { StatusGlyph, STATUS_META } from '../ui/status';
import { Icon } from '../ui/Icon';
import { Persona } from '../ui/Persona';
import './graph.css';
import { putDraft } from '../draft';

/** Памятки (решение 330): имя скилла → как назвать при наведении (screen/tools/memos.mjs). */
const MEMO_NAMES: Record<string, [string, string]> = {
  'find-cause': ['поиск причины', 'find the cause'],
  'plan-steps': ['план по шагам', 'plan by steps'],
  'helper-per-step': ['помощник на шаг', 'a helper per step'],
  'check-before-done': ['проверка перед «готово»', 'check before done'],
};

const PAD = { airy: 30, normal: 18, dense: 8 } as const;

/** Пузырь стоит на обычном графе этой стороны. Идеи — на своей странице (решение 295, капля 293 отменена), пузырь-виджет — слева, а не кругом на графе. */
// отложенная до срока (напоминание «мне» ещё не сработало) ждёт в «Позже», а не на графе (решение 243)
// на Изнанке шаг, ушедший вместе со своей целью, лежит внутри неё — отдельным пузырём не стоит (решение 277)
const onFace = (b: B, side: Side, later = false) =>
  side === 'front' ? !b.archived && b.status !== 'idea' && !b.pinned && (later || !asleep(b)) : !!b.archived && !/(цель|^goal (accepted|removed))$/.test(b.archived.reason ?? '');

/** Понедельник недели, в которую попадает дата, — ключ группы «по датам» на Изнанке. */
function weekKey(iso: string) {
  const d = new Date(iso);
  const day = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - day);
  d.setHours(0, 0, 0, 0);
  return d;
}

/** Текущий масштаб — отдельным маленьким сигналом, чтобы не перерисовывать весь интерфейс на каждый кадр. */
export const zoomSignal = { k: 1, level: 1 as 0 | 1 | 2, listeners: new Set<() => void>() };

/** Кусок Экрана в ответе (решение 292): ?only=a,b — на графе только эти пузыри, где бы они ни лежали */
const ONLY = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('only')?.split(',').filter(Boolean) ?? null : null;

export function GraphView({ side }: { side: Side }) {
  const t = useT();
  const graph = useStore((s) => s.data.graph)!;
  const comments = useStore((s) => s.data.comments);
  const since = useStore((s) => s.since);
  const acks = useStore((s) => s.acks);
  const unread = useStore((s) => s.unread);
  const cats = useStore((s) => s.cats);
  const statuses = useStore((s) => s.statuses);
  // «Вид» → «Позже»: отложенные до срока видны на графе бледными (решение 244)
  const showLater = useStore((s) => s.showLater);
  const folded = useStore((s) => s.folded);
  const range = useStore((s) => s.range);
  const time = useStore((s) => s.time);
  const timeOpen = useStore((s) => s.timeOpen);
  const density = useStore((s) => s.settings.density);
  const sizeBy = useStore((s) => s.settings.bubbleSize);
  const colorBy = useStore((s) => s.settings.bubbleColor);
  const lang = useStore((s) => s.settings.lang);
  const group = useStore((s) => (side === 'back' ? s.archiveGroup : 'cat'));
  const dark = useStore((s) => resolvedTheme(s) === 'dark');
  const reduced = useStore(reducedMotion);
  const fly = useStore((s) => s.fly);
  const openId = useStore((s) => s.open);
  const wasIn = useStore((s) => s.wasIn);
  const wasN = useStore((s) => s.wasN);
  // короткая вспышка на пузыре, в который свернулся отчёт: один раз, полторы секунды
  const [pulse, setPulse] = useState<string | null>(null);
  useEffect(() => {
    if (!wasN || !wasIn) return;
    setPulse(wasIn);
    const t = window.setTimeout(() => setPulse(null), 1500);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wasN]);
  const shot = useStore((s) => s.shot);

  const rootRef = useRef<HTMLDivElement>(null);
  // семья цели (решение 277): навёл на цель или её шаг — цель и все её шаги на виду, остальные пузыри приглушены
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    let cur = '';
    const set = (fam: string) => {
      if (fam === cur) return;
      cur = fam;
      root.classList.toggle('has-family', !!fam);
      for (const el of root.querySelectorAll<HTMLElement>('.bubble')) el.classList.toggle('fam-out', !!fam && el.dataset.family !== fam);
    };
    const over = (e: PointerEvent) => set((e.target as HTMLElement).closest<HTMLElement>('.bubble[data-family]')?.dataset.family ?? '');
    const leave = () => set('');
    root.addEventListener('pointerover', over);
    root.addEventListener('pointerleave', leave);
    return () => {
      root.removeEventListener('pointerover', over);
      root.removeEventListener('pointerleave', leave);
    };
  }, []);
  /* Карточка при наведении: показывается не сразу, чтобы не мелькать, пока мышь просто едет по графу. */
  const [tip, setTip] = useState<{ id: string; x: number; y: number; side: 'right' | 'left' | 'below' | 'above' } | null>(null);
  const tipTimer = useRef(0);
  const tipFor = useRef<string | null>(null);
  const tipEl = useRef<HTMLElement>(null);
  /** Где встать подписи рядом с пузырём: с той стороны, где она меньше всего закрывает соседние пузыри и не уходит за край. */
  const placeTip = useCallback((id: string, keep?: string) => {
    const glass = (x: HTMLElement | undefined) => x?.querySelector('.bubble-glass') ?? x;
    const el = glass(els.current.get(id));
    const root = rootRef.current;
    if (!el || !root) return null;
    const b = el.getBoundingClientRect();
    const r = root.getBoundingClientRect();
    const W = 272;
    const H = 96;
    const G = 14;
    const cx = b.left + b.width / 2;
    const cy = b.top + b.height / 2;
    const others: DOMRect[] = [];
    for (const [oid, o] of els.current) {
      if (oid === id || o.style.visibility === 'hidden') continue;
      const g = glass(o);
      if (g) others.push(g.getBoundingClientRect());
    }
    const sides = [
      { side: 'right' as const, x: b.right + G, y: cy, l: b.right + G, t: cy - H / 2 },
      { side: 'left' as const, x: b.left - G, y: cy, l: b.left - G - W, t: cy - H / 2 },
      { side: 'below' as const, x: cx, y: b.bottom + G, l: cx - W / 2, t: b.bottom + G },
      { side: 'above' as const, x: cx, y: b.top - G, l: cx - W / 2, t: b.top - G - H },
    ];
    let best: (typeof sides)[number] | null = null;
    let bestCost = Infinity;
    for (const c of sides) {
      // за краем окна и под плашками сверху и снизу подпись не читается — это дороже любого соседа
      const out = Math.max(0, r.left + 12 - c.l) + Math.max(0, c.l + W - (r.right - 12)) + Math.max(0, r.top + 70 - c.t) + Math.max(0, c.t + H - (r.bottom - 70));
      let cover = 0;
      for (const o of others) cover += Math.max(0, Math.min(c.l + W, o.right) - Math.max(c.l, o.left)) * Math.max(0, Math.min(c.t + H, o.bottom) - Math.max(c.t, o.top));
      // сторона, где подпись уже стоит, получает фору: иначе она прыгала бы, пока пузыри плывут
      const cost = out * 1000 + cover - (c.side === keep ? 600 : 0);
      if (cost < bestCost - 1) {
        best = c;
        bestCost = cost;
      }
    }
    if (!best) return null;
    return { x: best.x - r.left, y: best.y - r.top, side: best.side };
  }, []);
  // карточка с вопросом (решение 231) — на неё можно перевести мышь и ответить; уходит не сразу, а через миг
  const tipLive = useRef(false);
  const hoverTip = useCallback(
    (id: string | null, now = false) => {
      if (!now && tipFor.current === id) return;
      tipFor.current = now ? null : id;
      clearTimeout(tipTimer.current);
      if (!id && !now && tipLive.current) {
        tipTimer.current = window.setTimeout(() => setTip(null), 420);
        return;
      }
      setTip((cur) => (cur && cur.id !== id ? null : cur));
      if (!id || now) return setTip(null);
      tipTimer.current = window.setTimeout(() => {
        const p = get().open || get().menu ? null : placeTip(id);
        if (p) setTip({ id, ...p });
      }, 480);
    },
    [placeTip],
  );
  // Пузыри живые: дрейфуют, окно меняет размер, граф приближают с клавиатуры. Пока карточка видна, она идёт за своим пузырём.
  const tipId = tip?.id;
  useEffect(() => {
    if (!tipId) return;
    let raf = 0;
    let frame = 0;
    // Сторону выбираем заново раз в 12 кадров: для этого меряются все пузыри. В остальные кадры карточка просто идёт
    // за своим пузырём с той же стороны — меряется только он (ревизия 02.12.2026: при 500 пузырях это было каждый кадр).
    const follow = (cur: string) => {
      const o = els.current.get(tipId);
      const g = (o?.querySelector('.bubble-glass') as HTMLElement | null) ?? o;
      const root = rootRef.current;
      if (!g || !root) return null;
      const b = g.getBoundingClientRect();
      const r = root.getBoundingClientRect();
      const G = 14;
      const x = cur === 'left' ? b.left - G : cur === 'right' ? b.right + G : b.left + b.width / 2;
      const y = cur === 'below' ? b.bottom + G : cur === 'above' ? b.top - G : b.top + b.height / 2;
      return { x: x - r.left, y: y - r.top, side: cur };
    };
    const tick = () => {
      const el = tipEl.current;
      const cur = el?.classList.contains('flip') ? 'left' : el?.classList.contains('below') ? 'below' : el?.classList.contains('above') ? 'above' : 'right';
      const p = frame++ % 12 === 0 ? placeTip(tipId, cur) : follow(cur);
      if (p && el) {
        el.style.left = `${p.x}px`;
        el.style.top = `${p.y}px`;
        el.classList.toggle('flip', p.side === 'left');
        el.classList.toggle('below', p.side === 'below');
        el.classList.toggle('above', p.side === 'above');
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [tipId, placeTip]);
  useEffect(() => () => clearTimeout(tipTimer.current), []);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engine = useRef<Engine | null>(null);
  const els = useRef(new Map<string, HTMLElement>());
  const cels = useRef(new Map<string, HTMLElement>());

  // Лента закрылась — её пузыри ещё полсекунды стоят на графе и гаснут на своих местах, и только потом уходят из набора.
  // Иначе прошлое пропадало в один кадр.
  const [timeLag, setTimeLag] = useState(timeOpen);
  useEffect(() => {
    if (timeOpen) return setTimeLag(true);
    const id = window.setTimeout(() => setTimeLag(false), 520);
    return () => window.clearTimeout(id);
  }, [timeOpen]);
  const listOpen = timeOpen || timeLag;

  // идеи стоят своей каплей «Идеи» (решение 293): свёрнута, пока её не раскрыли
  // Пока открыта лента времени, на графе стоят все пузыри, которые когда-либо были на этой стороне:
  // те, что в выбранный момент ещё не появились или уже ушли, просто скрыты. Так прошлое видно целиком.
  const leaving = useStore((st) => st.leaving);
  const bubbles = useMemo(
    () => graph.bubbles.filter((b) => (ONLY ? ONLY.includes(b.id) : listOpen ? side === 'back' ? !!b.archived : true : onFace(b, side, showLater) || (side === 'front' && b.id === leaving))),
    [graph, side, listOpen, showLater, leaving],
  );
  // Кто из них сейчас скрыт: на ленте — кого в выбранный момент не было; пока лента закрывается — всё, чего нет на обычном графе.
  const hidden = useMemo(() => {
    const out = new Set<string>();
    if (timeOpen) {
      const at = time ?? Date.now();
      for (const b of bubbles) if (!shownAt(b, at, side)) out.add(b.id);
    } else if (listOpen) for (const b of bubbles) if (!onFace(b, side, showLater)) out.add(b.id);
    // свёрнутая группа (решение 271): её пузыри спрятаны, на месте названия — плашка с числом задач
    if (!timeOpen && side === 'front' && folded.length) for (const b of bubbles) if (folded.includes(groupId(graph, b))) out.add(b.id);
    return out;
  }, [time, bubbles, timeOpen, listOpen, side, showLater, folded, graph]);
  const hiddenNow = useRef(hidden);
  hiddenNow.current = hidden;
  const catById = useMemo(() => new Map(groupsOf(graph).map((c) => [c.id, c])), [graph]);

  // «По датам»: пока принятого меньше чем на шесть недель — группа на каждый день, иначе по неделям.
  // Неделями при короткой истории всё сваливалось в две-три кучи, и казалось, что работы было три дня.
  const byDay = useMemo(() => {
    const ts = graph.bubbles.filter((b) => b.archived).map((b) => +new Date(b.archived!.at));
    return ts.length > 0 && Math.max(...ts) - Math.min(...ts) < 42 * 864e5;
  }, [graph]);
  const dayKey = (iso: string) => {
    const d = new Date(iso);
    d.setHours(0, 0, 0, 0);
    return d;
  };
  const clusterOf = useCallback(
    (b: B) => (group === 'date' && b.archived ? `w-${(byDay ? dayKey(b.archived.at) : weekKey(b.archived.at)).getTime()}` : groupId(graph, b)),
    [group, graph, byDay],
  );

  // где ход за Claude: пользователь уже ответил на все вопросы пузыря
  const reports = useStore((s) => s.data.reports);
  const turnMsgs = useStore((s) => s.data.messages);
  const turn = useMemo(() => claudeTurn(graph, reports, comments, turnMsgs), [graph, reports, comments, turnMsgs]);
  // Цвет пузыря (решение 284): по статусу задачи или по группе. По статусу красим только живой граф:
  // на Изнанке всё уже принято, а в прошлом статус был другой — там остаётся цвет группы.
  // Остров, подпись и свёрнутая группа всегда в цвете группы.
  const byStatus = colorBy === 'status' && side === 'front' && time == null;
  const hueOf = useCallback(
    (b: B, st: Status = b.status): number => {
      const own = catById.get(groupId(graph, b))?.hue ?? 265;
      if (!byStatus) return own;
      if (turn.has(b.id)) return STATUS_HUE.working ?? own; // человек ответил — ход за Claude
      return STATUS_HUE[st] ?? own;
    },
    [byStatus, catById, graph, turn],
  );
  // статус сменился или настройку переключили — движок перекрашивает пузыри, раскладка остаётся прежней
  useEffect(() => {
    const e = engine.current;
    if (!e) return;
    for (const b of bubbles) {
      e.setHue(b.id, hueOf(b));
      // Пока пузырь несут в другую группу, он берёт её цвет: так видно, куда он встанет. При цвете по группе он так и
      // остаётся, а при цвете по статусу должен вернуться к своему — иначе после переноса он застревал в цвете группы.
      if (byStatus) e.tintNode(b.id, null);
    }
  }, [bubbles, hueOf, byStatus]);
  const clusters = useMemo(() => {
    const out = new Map<string, ClusterIn & { title: string; count: number; waiting: number }>();
    for (const b of bubbles) {
      const key = clusterOf(b);
      let c = out.get(key);
      if (!c) {
        if (group === 'date' && b.archived) {
          const start = byDay ? dayKey(b.archived.at) : weekKey(b.archived.at);
          const end = new Date(start);
          end.setDate(end.getDate() + 6);
          const title = byDay ? fmtDay(+start, lang) : start.getMonth() === end.getMonth() ? `${start.getDate()}–${fmtDay(+end, lang)}` : `${fmtDay(+start, lang)} – ${fmtDay(+end, lang)}`;
          c = { key, hue: 265, order: start.getTime(), gray: true, title, count: 0, waiting: 0 };
        } else {
          const cat = catById.get(groupId(graph, b));
          c = { key, hue: cat?.hue ?? 265, pos: side === 'front' ? cat?.pos : undefined, order: groupsOf(graph).findIndex((x) => x.id === groupId(graph, b)), title: (lang === 'en' ? cat?.titleEn : cat?.title) ?? cat?.title ?? groupId(graph, b), count: 0, waiting: 0 };
        }
        out.set(key, c);
      }
      // на ленте времени в группе считаются только пузыри, которые видны в выбранный момент (и пока лента закрывается — тоже)
      // свёрнутая группа считает свои спрятанные пузыри: на плашке — сколько в ней задач (решение 271)
      if (hidden.has(b.id) && !(folded.includes(key) && !timeOpen)) continue;
      c.count++;
      if ((b.status === 'waiting' || b.status === 'blocked') && !turn.has(b.id)) c.waiting++;
    }
    return [...out.values()];
  }, [bubbles, clusterOf, group, catById, graph, lang, hidden, side, turn, folded, timeOpen]);
  // «Принять готовые» (пузырь group-accept): сколько в группе готовых задач с отчётом — зелёная галочка у названия.
  // Нет таких — галочки нет; щелчок открывает меню группы сразу с вопросом «Принять готовые: N?»
  const readyBy = useMemo(() => {
    const m = new Map<string, number>();
    if (side !== 'front' || !graph) return m;
    for (const c of clusters) m.set(c.key, readyIn(graph, reports, c.key).length);
    return m;
  }, [side, clusters, graph, reports]);

  // Карточка группы: своё название и цвет. Открывается тремя точками у названия.
  const [edit, setEdit] = useState<{ key: string; x: number; y: number; above?: number } | null>(null);
  const hadData = useRef(false);

  /* движок */
  useEffect(() => {
    const e = new Engine({
      root: rootRef.current!,
      canvas: canvasRef.current!,
      mirror: side === 'back',
      layout: 'ring',
      onLevel: (level, k) => {
        const kq = Math.round(k * 50) / 50;
        if (zoomSignal.level !== level || zoomSignal.k !== kq) {
          zoomSignal.level = level;
          zoomSignal.k = kq;
          zoomSignal.listeners.forEach((l) => l());
        }
      },
    });
    engine.current = e;
    (window as unknown as { __engine?: Engine }).__engine = e;
    const ro = new ResizeObserver(() => e.measure());
    ro.observe(rootRef.current!);
    return () => {
      ro.disconnect();
      e.destroy();
      engine.current = null;
    };
  }, [side]);

  // Размер пузыря: вес или число связей (среди показанных пузырей).
  const radii = useMemo(() => {
    const m = new Map<string, number>();
    if (sizeBy === 'links') {
      const shown = new Set(bubbles.map((b) => b.id));
      const deg = new Map<string, number>();
      for (const l of graph.links) if (shown.has(l.from) && shown.has(l.to)) for (const id of [l.from, l.to]) deg.set(id, (deg.get(id) ?? 0) + 1);
      for (const b of bubbles) m.set(b.id, radiusByLinks(deg.get(b.id) ?? 0));
    } else for (const b of bubbles) m.set(b.id, radiusOf(b));
    return m;
  }, [bubbles, graph.links, sizeBy]);
  // Лента времени открылась или закрылась. Смотрел весь граф — он мягко вписывается заново (лента стоит справа, граф
  // уходит левее, чтобы не оказаться под ней). Был приближен к чему-то — вид не трогаем: что было в центре, там и остаётся.
  // Стоит до загрузки данных в движок: «смотрел весь граф» решается по виду до перемены.
  const timeWas = useRef(false);
  const timeKeep = useRef(false);
  useEffect(() => {
    if (timeWas.current === timeOpen) return;
    timeWas.current = timeOpen;
    timeKeep.current = true;
    const e = engine.current;
    if (!e) return;
    const all = e.seesAll();
    e.inset = { ...e.inset, right: timeOpen ? 190 : 26 };
    if (!all) return;
    const id = window.setTimeout(() => engine.current?.fit(true, 4.2), 40);
    return () => window.clearTimeout(id);
  }, [timeOpen]);

  const signature = useMemo(
    () =>
      bubbles.map((b) => `${b.id}:${radii.get(b.id)}:${clusterOf(b)}`).join('|') +
      '#' + graph.links.length + ':' + graph.links.filter((l) => l.guess || l.disputed).length +
      // группы переставили или перекрасили — граф раскладывается заново
      '#' + clusters.map((c) => `${c.key}:${c.order}:${c.hue}:${c.pos ? `${c.pos.x},${c.pos.y}` : ''}`).join(','),
    [bubbles, clusterOf, graph.links, radii, clusters],
  );

  useEffect(() => {
    const e = engine.current;
    if (!e) return;
    e.reduced = reduced;
    e.setPad(PAD[density]);
    (e as unknown as { o: { layout: string } }).o.layout = group === 'date' ? 'row' : 'ring';
    // шаги цели (решение 277): номер шага и сколько их — движок ставит шаг на орбиту вокруг цели
    const slotOf = new Map<string, { parent: string; slot: number; slots: number }>();
    for (const g of graph.bubbles) {
      if (!graph.bubbles.some((x) => x.goal === g.id)) continue;
      const st = stepsOf(graph.bubbles, g.id).filter((x) => !x.archived);
      st.forEach((x, i) => slotOf.set(x.id, { parent: g.id, slot: i, slots: st.length }));
    }
    const nodes: NodeIn[] = bubbles.map((b) => ({ id: b.id, r: radii.get(b.id) ?? radiusOf(b), cluster: clusterOf(b), hue: hueOf(b), ...(slotOf.get(b.id) ?? {}) }));
    // свёрнутые группы движок знает до раскладки: иначе при первой расстановке капля держала место всей группы
    // и её отталкивало далеко от остальных (капля «Идеи» вставала на краю пустого поля)
    e.folded = new Set(side === 'front' && !timeOpen ? get().folded : []);
    e.measure();
    // Человек смотрел весь граф целиком — после того как состав пузырей изменился (принял, открепил, вернул), граф снова
    // вписывается в окно сам. Если он был приближен к чему-то своему, вид не трогаем.
    // Набор сменила лента времени: граф не перекладывается, пузыри стоят, камера — по правилу ленты выше.
    const keep = listOpen || timeKeep.current;
    timeKeep.current = false;
    const sawAll = hadData.current && !keep && e.seesAll();
    hadData.current = true;
    if (sawAll) window.setTimeout(() => engine.current && !engine.current.seesAll() && engine.current.fit(), 1100);
    // «ждёт» у законченной задачи уже ничего не держит: такую стрелку показываем только под курсором
    const over = new Set(graph.bubbles.filter((b) => b.archived || b.status === 'done').map((b) => b.id));
    const goalOf = new Map(graph.bubbles.filter((b) => b.goal).map((b) => [b.id, b.goal!]));
    // цель и её шаги (решения 257, 277): шаги стоят на орбите цели, лучи рисует движок; цепочка шагов видна только под курсором
    e.setData(
      nodes,
      clusters,
      [
        ...graph.links.map((l) =>
          (l.kind === 'depends' && goalOf.get(l.from) && goalOf.get(l.from) === goalOf.get(l.to)) || (l.kind === 'depends' && (over.has(l.from) || over.has(l.to))) ? { ...l, quiet: true } : l,
        ),
      ],
      !get().shot,
      { keep, hidden: hiddenNow.current },
    );
    els.current.forEach((el, id) => e.attach(id, el));
    cels.current.forEach((el, key) => e.attachCluster(key, el));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, density, group]);

  useEffect(() => {
    const e = engine.current;
    if (!e) return;
    e.dark = dark;
    e.cm = side === 'back' ? 0.42 : 1;
    e.reduced = reduced;
    e.request();
  }, [dark, side, reduced]);

  useEffect(() => {
    const e = engine.current;
    if (!e) return;
    // смотрел весь граф — после свёртки и развёртки он снова целиком в окне, вместе с каплями свёрнутых групп
    const all = e.seesAll();
    e.folded = new Set(side === 'front' && !timeOpen ? folded : []);
    e.setHidden(hidden);
    if (!all) return;
    const id = window.setTimeout(() => engine.current && !engine.current.seesAll() && engine.current.fit(), 900);
    return () => window.clearTimeout(id);
  }, [hidden, folded, side, timeOpen]);

  // Виджеты стоят слева поверх графа: общий вид вписывается правее, чтобы под ними не прятались группы и пузыри.
  const docked = useStore((s) => side === 'front' && (s.data.graph?.bubbles ?? []).some((b) => b.pinned && (!b.archived || b.archived.widget)));
  const dockWas = useRef<boolean | null>(null);
  useEffect(() => {
    const e = engine.current;
    if (!e || dockWas.current === docked) return;
    const first = dockWas.current === null;
    dockWas.current = docked;
    e.inset = { ...e.inset, left: docked ? 266 : 26 };
    if (first && !docked) return;
    const id = window.setTimeout(() => engine.current?.fit(), 700);
    return () => window.clearTimeout(id);
  }, [docked, side]);

  // Панель настроек стоит у правого края: граф отъезжает влево на половину её ширины, чтобы под ней ничего не пряталось, и возвращается.
  const settingsOpen = useStore((s) => s.settingsOpen);
  const settingsWas = useRef(false);
  useEffect(() => {
    if (settingsWas.current === settingsOpen) return;
    settingsWas.current = settingsOpen;
    engine.current?.panBy(settingsOpen ? -170 : 170, 0, false);
  }, [settingsOpen]);

  useEffect(() => {
    const e = engine.current;
    if (!e || !fly) return;
    if (fly.kind === 'fit') e.fit();
    else if (fly.kind === 'bubble' && fly.id) e.flyToBubble(fly.id);
    else if (fly.kind === 'center' && fly.id) e.centerOn(fly.id);
    else if (fly.kind === 'zoom' && fly.k) e.zoomAt(e.w / 2, e.h / 2, fly.k, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fly?.n]);

  // ?k=0.4 — для снимков экрана на заданном масштабе
  useEffect(() => {
    const k = parseFloat(new URLSearchParams(location.search).get('k') ?? '');
    const e = engine.current;
    if (e && k > 0) {
      const id = new URLSearchParams(location.search).get('at');
      const n = id ? e.byId.get(id) : null;
      e.go(n ? n.x : e.target.x, n ? n.y : e.target.y, k, false);
    }
  }, [side]);

  /* ввод: щипок, два пальца, перетаскивание, долгое нажатие */
  useEffect(() => {
    const root = rootRef.current!;
    const e = () => engine.current!;
    const local = (ev: { clientX: number; clientY: number }) => {
      const r = root.getBoundingClientRect();
      return { x: ev.clientX - r.left, y: ev.clientY - r.top };
    };
    // Колесо мыши и трекпад приходят одним и тем же событием, а ждут от них разного: колесо приближает, два пальца двигают поле,
    // щипок приближает. Первая версия угадывала устройство по одному признаку и ошиблась на Mac: щипок принимала за колесо
    // (приближение стало рваным), а колесо мыши — за трекпад. Теперь так:
    //  · щипок (приходит с Ctrl и мелким шагом) всегда идёт своей прежней дорогой и ни с чем не путается;
    //  · колесом считаем только то, что на него точно похоже: шаг строками, шаг Windows (wheelDelta кратно 120 и не втрое
    //    больше шага) или шаг Chrome на Mac — кратный 4,000244140625, у трекпада таких дробей не бывает;
    //  · всё неясное — трекпад: поле едет, как раньше. Ошибиться в эту сторону безопасно, в обратную — граф прыгает;
    //  · в настройках можно сказать прямо: «мышь» или «трекпад».
    const MAC_LINE = 4.000244140625;
    let wheelKind: 'mouse' | 'pad' = 'pad';
    let wheelAt = 0;
    const kindOf = (ev: WheelEvent): 'mouse' | 'pad' => {
      const forced = get().settings.wheel;
      if (forced === 'mouse') return ev.deltaX === 0 ? 'mouse' : 'pad';
      if (forced === 'pad') return 'pad';
      const now = performance.now();
      const fresh = now - wheelAt > 250;
      wheelAt = now;
      if (ev.deltaMode === 1) return (wheelKind = 'mouse');
      if (ev.deltaX !== 0) return (wheelKind = 'pad');
      if (!fresh) return wheelKind;
      const wd = (ev as unknown as { wheelDeltaY?: number }).wheelDeltaY ?? 0;
      const y = Math.abs(ev.deltaY);
      const windows = Math.abs(wd) >= 120 && wd % 120 === 0 && Math.abs(Math.abs(wd) - y * 3) > 0.5;
      const mac = y > 0 && !Number.isInteger(ev.deltaY) && Math.abs(y / MAC_LINE - Math.round(y / MAC_LINE)) < 1e-6;
      // Мышь пользователя в окне приложения (снято его колесом 23.11.2026): ровные шаги по 12–13 с первого же события.
      // Трекпад начинает жест с 1–3: пальцы трогаются с места. Ровный крупный первый шаг без сдвига вбок — колесо.
      const steady = Number.isInteger(ev.deltaY) && y >= 8 && y <= 60;
      return (wheelKind = windows || mac || steady ? 'mouse' : 'pad');
    };
    // Чем на самом деле крутит пользователь — в журнал действий, одной строкой чисел на начало жеста (не больше 40 за заход).
    // Мыши бывают разные, и угадать устройство по описанию нельзя: нужны его настоящие события.
    let wheelLogged = 0;
    let wheelLogAt = 0;
    const logWheel = (ev: WheelEvent, kind: string) => {
      const t = performance.now();
      const start = t - wheelLogAt > 400;
      wheelLogAt = t;
      if (!start || wheelLogged >= 40) return;
      wheelLogged++;
      const wd = (ev as unknown as { wheelDeltaY?: number }).wheelDeltaY ?? 0;
      const r = (v: number) => String(Math.round(v * 1000) / 1000);
      track('wheel', { x: `${kind[0]} y${r(ev.deltaY)} x${r(ev.deltaX)} m${ev.deltaMode} w${wd}${ev.ctrlKey ? ' c' : ''}`.slice(0, 40) });
    };
    const onWheel = (ev: WheelEvent) => {
      ev.preventDefault();
      const p = local(ev);
      // щипок на трекпаде: Ctrl ставит сам браузер, шаг мелкий. Колесо с зажатым Ctrl даёт шаг крупный или строками.
      const pinch = (ev.ctrlKey || ev.metaKey) && ev.deltaMode !== 1 && Math.abs(ev.deltaY) < 50;
      if (pinch) {
        logWheel(ev, 'pinch');
        return e().zoomAt(p.x, p.y, Math.exp(-ev.deltaY * 0.011));
      }
      const kind = ev.ctrlKey || ev.metaKey ? 'mouse' : kindOf(ev);
      logWheel(ev, kind);
      if (kind === 'mouse' && !ev.shiftKey) {
        // Один щелчок колеса — около пятой части масштаба, с Ctrl и без. На Windows щелчок — это шаг 100, на Mac — одна «строка».
        // Mac шлёт за один поворот несколько событий и сам их разгоняет — поэтому там шаг мельче и с потолком на событие.
        // Щелчок колеса: на Windows шаг 100, на Mac — «строка» в 4 точки, в окне приложения — ровные 12.
        const notches = ev.deltaMode === 1 ? clamp(ev.deltaY / 3, -3, 3) : Math.abs(ev.deltaY) >= 50 ? clamp(ev.deltaY / 100, -3, 3) : Number.isInteger(ev.deltaY) && Math.abs(ev.deltaY) >= 8 ? clamp(ev.deltaY / 12, -2, 2) : clamp(ev.deltaY / MAC_LINE / 4, -1.2, 1.2);
        e().zoomAt(p.x, p.y, Math.exp(-notches * 0.2), false);
      } else {
        const m = ev.deltaMode === 1 ? 32 : 1;
        // Колесо сообщает, на сколько прокрутить вид (deltaY > 0 — вниз), а panBy ждёт сдвиг содержимого.
        // Поэтому знак обратный: содержимое едет за пальцами, как в любом окне macOS.
        e().panBy(-ev.deltaX * m, -ev.deltaY * m);
      }
    };
    root.addEventListener('wheel', onWheel, { passive: false });

    let mode: 'none' | 'pan' | 'bubble' | 'dragging' | 'label' | 'labelDrag' | 'edit' | 'fold' | 'accept' = 'none';
    let id: string | null = null;
    let start = { x: 0, y: 0 };
    let last = { x: 0, y: 0, t: 0 };
    let vel = { x: 0, y: 0 };
    let press = 0;
    let longFired = false;
    let travel = 0; // сколько прошёл указатель с нажатия: нажатие без движения по полю на отдалении приближает группу
    // Поле двигают как в любой программе с холстом: левой кнопкой за пустое место, средней кнопкой где угодно, с пробелом — тоже где угодно.
    let space = false;
    const typing = (el: EventTarget | null) => !!(el as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable="true"]');
    const keyDown = (ev: KeyboardEvent) => {
      if (ev.code !== 'Space' || typing(ev.target) || ev.metaKey || ev.ctrlKey || ev.altKey) return;
      // граф смонтирован всегда, даже под Списком, Канбаном и окнами: пробел он берёт, только когда сам на виду —
      // иначе пробел не листал Список, Канбан и Идеи (ревизия 02.12.2026)
      const st = get();
      if (st.open || st.view !== 'graph' || st.pics || st.morning !== 'off' || st.settingsOpen || st.help || st.myOpen || st.spotlight || st.menu) return;
      if ((ev.target as HTMLElement | null)?.closest?.('button, a, [role="tab"]')) return;
      ev.preventDefault();
      if (!space) root.classList.add('can-pan');
      space = true;
    };
    const keyUp = (ev: KeyboardEvent) => {
      if (ev.code !== 'Space') return;
      space = false;
      root.classList.remove('can-pan');
    };
    const blur = () => {
      space = false;
      root.classList.remove('can-pan');
    };

    // спрятанный пузырь (в свёрнутой капле, вне ленты времени) — не цель для мыши: нажатие и правая кнопка
    // достаются капле и полю, а не невидимому пузырю под ними (решение 306)
    const bubbleOf = (target: EventTarget | null) => {
      const el = (target as HTMLElement | null)?.closest?.('.bubble') as HTMLElement | null;
      return el && !(el.dataset.id && hiddenNow.current.has(el.dataset.id)) ? el : null;
    };
    // Группы руками. Своими могут быть только темы проекта: «Без темы» и недели на Изнанке не трогаем.
    // Тем ещё нет — группы по виду работы ведут себя так же: в миг, когда перенос совершился (отпустил), они сами
    // становятся темами с теми же id, а затем выполняется само действие (решение 209). До этого данные не меняются.
    const isTopic = (key: string | null | undefined) => {
      const g = get().data.graph;
      if (!key || !g) return false;
      if (byTopic(g)) return g.topics!.some((x) => x.id === key);
      return side === 'front' && g.categories.some((x) => x.id === key);
    };
    const groupTitle = (key: string) => {
      const g = get().data.graph;
      return (g && groupsOf(g).find((x) => x.id === key)?.title) ?? key;
    };
    const labelOf = (key: string) => root.querySelector<HTMLElement>(`.cluster-label[data-key="${CSS.escape(key)}"]`);
    // Куда попадёт то, что тащат: всегда одна группа — dropKey.
    let dropKey: string | null = null;
    let marked = new Set<string>();
    const mark = (keys: string[]) => {
      const next = new Set(keys);
      for (const k of marked) if (!next.has(k)) labelOf(k)?.classList.remove('is-drop');
      for (const k of next) if (!marked.has(k)) labelOf(k)?.classList.add('is-drop');
      marked = next;
    };
    // Группа, которая тянется навстречу: у её названия тихо растёт точка цвета (--j от 0 до 1). Ни рамки, ни мигания.
    let reached = new Map<string, number>();
    const reachAll = (m: Map<string, number>) => {
      for (const k of reached.keys()) if (!m.has(k)) labelOf(k)?.style.removeProperty('--j');
      for (const [k, j] of m) labelOf(k)?.style.setProperty('--j', j.toFixed(2));
      reached = m;
    };
    const ease = (x: number) => x * x * (3 - 2 * x);
    const REACH = 120; // за сколько пикселей до чужой группы она начинает отвечать цветом и точкой у названия
    // места групп — вместе с переносом, чтобы граф не перекладывался рывком (на Изнанке места свои, их не пишем)
    const placed = () => {
      if (side !== 'front') return undefined;
      return Object.fromEntries(Object.entries(e().positions()).filter(([key]) => isTopic(key)));
    };
    const tintGroup = (key: string, hue: number | null, chroma = 1) => {
      e().tintCluster(key, hue);
      for (const n of e().nodes) if (n.cluster === key) e().tintNode(n.id, hue, chroma);
    };

    // Пузырь тащат. Цель у него всегда одна — группа, к пузырям которой он сейчас ближе всего (своя или чужая),
    // с небольшой «липкостью», чтобы цель не прыгала. Шейки тянутся ко всем пузырям цели в досягаемости: к ближнему —
    // толстая, к дальним — тоньше; к другим группам шеек нет. Отпустил — пузырь в группе-цели. Цели нет и он за краем
    // своей группы — шейки к своим сошлись в точку и порвались (половинки втягиваются, капли вздрагивают), пузырь
    // перетекает в цвет будущей новой группы, под ним проявляется «Новая группа». Вернул руку — шейки нарастают снова.
    const leaveChip = document.createElement('div');
    leaveChip.className = 'leave-chip';
    leaveChip.innerHTML = '<i></i><span></span>';
    leaveChip.querySelector('span')!.textContent = t('Новая группа', 'New group');
    root.appendChild(leaveChip);
    let heldEl: HTMLElement | null = null;
    let leaving = false;
    let leaveFrom: string | null = null;
    let newHue = 265;
    let grabR = 0; // размер своей группы в миг, когда пузырь взяли: без него группа сжимается и край «убегает»
    let target: string | null = null; // группа-цель, к пузырям которой идут шейки (может быть и своя)
    let necks = new Set<string>(); // id пузырей, к которым сейчас идут шейки
    const tintSpan = new Map<string, number>(); // с какого расстояния до поимки начался перелив цвета к этой группе
    const STICK = 22; // на сколько пикселей другая группа должна быть ближе, чтобы цель сменилась
    const NECKS = 4; // не больше стольких шеек сразу
    const TEAR = 90; // запасной порог: дальше стольких пикселей за краем своей группы шейки рвутся в любом случае
    // Шейка держится, пока зазор между пузырями меньше полутора их размеров.
    const tearGap = (r: number) => Math.max(1.7 * r, 64);
    /** Капля вздрагивает, когда шейка порвалась: короткая упругая волна вдоль направления рывка. */
    const wobble = (el: HTMLElement | null | undefined, ang: number, amp = 1) => {
      const body = el?.querySelector<HTMLElement>('.bubble-body');
      if (!body || e().reduced || !body.animate) return;
      const a = ((ang * 180) / Math.PI).toFixed(1);
      const f = (sx: number, sy: number) => ({ transform: `rotate(${a}deg) scale(${1 + (sx - 1) * amp}, ${1 + (sy - 1) * amp}) rotate(${-a}deg)` });
      body.animate([f(1, 1), Object.assign(f(1.07, 0.95), { offset: 0.22 }), Object.assign(f(0.96, 1.035), { offset: 0.5 }), Object.assign(f(1.012, 0.992), { offset: 0.76 }), f(1, 1)], { duration: 600, easing: 'cubic-bezier(0.3, 0.7, 0.3, 1)' });
    };
    /** Свободный цвет новой группы — тот же выбор и в том же порядке, что у сервера: первый незанятый. */
    const freeHue = () => {
      const g = get().data.graph;
      // в экране без тем сервер сначала превратит группы в темы — цвет выбирается среди уже их цветов
      const topics = !g ? [] : byTopic(g) ? g.topics! : groupsAsTopics(g);
      const used = new Set(topics.map((x) => x.hue));
      return NEW_GROUP_HUES.find((h) => !used.has(h)) ?? NEW_GROUP_HUES[topics.length % NEW_GROUP_HUES.length];
    };

    const dragFeel = (p: { x: number; y: number }) => {
      const E = e();
      const own = id ? E.byId.get(id) : null;
      if (!own || !id) return;
      const k = E.cam.k;
      const rb = own.r * sizeScale(k);
      // своя группа: насколько пузырь из неё высунулся
      const cl = side === 'front' && isTopic(own.cluster) ? E.clusters.find((c) => c.key === own.cluster) : null;
      const many = !!cl && E.nodes.some((n) => n.cluster === cl.key && n.id !== id);
      let over = -Infinity;
      let ang = 0;
      if (cl && many) {
        const c = E.toScreen(cl.cx, cl.cy);
        over = Math.hypot(p.x - c.x, p.y - c.y) - Math.max(cl.cr, grabR) * k;
        ang = Math.atan2(p.y - c.y, p.x - c.x);
      }
      // шейки к своим нарастают с первых пикселей, как только пузырь начал высовываться
      const grow = ease(clamp((over + rb * 0.7) / (rb * 0.6 + 14), 0, 1));
      // кандидаты в цель: своя группа (если в ней есть кто-то ещё) и чужие группы-темы
      type Cand = { key: string; hue: number; own: boolean; gaps: { id: string; gap: number; T: number }[]; g0: number; edge: number; live: boolean };
      const cands: Cand[] = [];
      for (const c of E.clusters) {
        const mine = c.key === own.cluster;
        if (!c.n || !isTopic(c.key) || (mine && (!many || side !== 'front'))) continue;
        const gaps = E.gapsTo(c.key, id).map((x) => ({ ...x, T: tearGap(x.r) }));
        if (!gaps.length) continue;
        const sc = E.toScreen(c.cx, c.cy);
        const edge = Math.hypot(p.x - sc.x, p.y - sc.y) - c.cr * k - rb;
        const g0 = gaps[0].gap;
        // в досягаемости: шейка к ближнему пузырю уже есть, или пузырь у края группы; своя — пока он внутри неё
        const live = mine ? over <= 0 || (g0 < gaps[0].T && over < TEAR * 1.6) : g0 < gaps[0].T || edge <= 14;
        cands.push({ key: c.key, hue: c.hue, own: mine, gaps, g0, edge, live });
      }
      // свёрнутая группа (решение 282): пузырь, поднесённый к её капле, переходит в неё — как в любую группу
      for (const c of E.clusters) {
        if (c.n || !E.folded.has(c.key) || c.key === own.cluster) continue;
        const sc = E.toScreen(c.x, c.y);
        const gap = Math.hypot(p.x - sc.x, p.y - sc.y) - E.foldR(c) * k - rb;
        if (gap < 24) cands.push({ key: c.key, hue: c.hue, own: false, gaps: [], g0: gap, edge: gap, live: true });
      }
      const pool = cands.filter((c) => c.live).sort((a, b) => a.g0 - b.g0);
      let next = pool[0] ?? null;
      const cur = target ? pool.find((c) => c.key === target) : null;
      if (cur && next && cur !== next && cur.g0 <= next.g0 + STICK) next = cur; // липкость: цель не прыгает
      target = next?.key ?? null;
      dropKey = next && !next.own ? next.key : null;
      // шейки — только к пузырям цели, в досягаемости, не больше NECKS
      const want = new Map<string, { gap: number; T: number }>();
      if (next) for (const x of next.gaps.slice(0, NECKS)) if (x.gap < x.T && (!next.own || over > -rb * 0.7)) want.set(x.id, x);
      for (const m of necks) {
        if (want.has(m)) continue;
        // отвёл пузырь — шейка сошлась в точку и рвётся каплями, тот пузырь чуть вздрагивает
        const at = E.snap(`n:${m}`);
        if (at) wobble(E.byId.get(at)?.el, ang, 0.5);
        E.setGoo(`n:${m}`, null);
      }
      for (const [m, x] of want) E.setGoo(`n:${m}`, { from: next!.key, node: id, anchor: m, grow: next!.own ? grow : 1, tear: x.T });
      const tore = necks.size > 0 && want.size === 0;
      necks = new Set(want.keys());
      // оторвался: за краем своей группы и ни одной цели
      const free = !!cl && many && over > 0 && !next;
      if (free && tore) wobble(heldEl, ang);
      if (free !== leaving) {
        leaving = free;
        leaveChip.style.setProperty('--h', String(newHue));
        root.classList.toggle('bubble-leaving', free);
        if (leaveFrom) labelOf(leaveFrom)?.classList.remove('is-leaving');
        leaveFrom = free && cl ? cl.key : null;
        if (leaveFrom) labelOf(leaveFrom)?.classList.add('is-leaving');
      }
      // метка — под самим пузырём, по центру; появляется на месте, не прилетает
      leaveChip.style.transform = `translate(calc(${Math.round(p.x)}px - 50%), ${Math.round(p.y + rb + 10)}px)`;
      mark(dropKey ? [dropKey] : []);
      heldEl?.classList.toggle('will-join', !!dropKey);
      // подсказка издали: ближняя чужая группа отвечает только точкой у названия
      const hint = dropKey ? cands.find((c) => c.key === dropKey)! : cands.filter((c) => !c.own && c.edge < REACH + 14).sort((a, b) => a.edge - b.edge)[0];
      const j = !hint ? 0 : dropKey ? 1 : ease(clamp(1 - (hint.edge - 14) / REACH, 0, 1)) * 0.6;
      reachAll(new Map(hint && j > 0 ? [[hint.key, j]] : []));
      // Цвет — только когда пузырь и правда присоединяется: пока подносишь, он свой (заранее цвет цели виден лишь в шейке
      // у его края). Поймала группа — за ~0,3 с перетекает в её цвет; ушёл — так же возвращается свой. При отрыве свой
      // держится, пока шейки не порвались, и в миг разрыва перетекает в цвет будущей новой группы.
      // Поправка: цвет начинает перетекать в тот миг, когда к цели появляется шейка (а не только когда «поймала») —
      // пользователь: «когда в моменте появляется это соединение, даже чуть-чуть раньше, чтобы плавно было».
      // Цвет — от расстояния, без порога (пользователь: «если очень медленно подводить, всё равно в какой-то момент резко
      // перекрашивается»): пузырь принимает оттенок цели постепенно, по мере приближения.
      // Оттенок смешивается коротким путём по кругу; движок дотягивает его мягко, поэтому даже медленное движение — плавное.
      // Расстояние меряется до мига, когда группа его поймает (шейка к ближнему пузырю или край группы — что раньше):
      // за 70 px до него цвет начинает перетекать и ровно к нему становится цветом группы — без скачка в момент поимки.
      const ownNode = E.byId.get(id!);
      const toJoin = (c: Cand) => Math.min(c.g0 - c.gaps[0].T, c.edge - 14);
      const tint = dropKey ? cands.find((c) => c.key === dropKey)! : cands.filter((c) => !c.own).sort((a, b) => toJoin(a) - toJoin(b))[0];
      // Взял пузырь, уже стоящий близко к чужой группе, — отсчёт идёт от этого места, чтобы цвет не прыгнул в первый миг.
      if (tint && !tintSpan.has(tint.key)) tintSpan.set(tint.key, clamp(toJoin(tint), 16, 70));
      const mixK = !tint || !ownNode ? 0 : dropKey ? 1 : ease(clamp(1 - toJoin(tint) / tintSpan.get(tint.key)!, 0, 1));
      if (tint && ownNode && mixK > 0.01) {
        const from = ownNode.hue;
        const d = ((((tint.hue - from) % 360) + 540) % 360) - 180;
        E.tintNode(id!, (from + d * mixK + 360) % 360);
      } else E.tintNode(id!, leaving ? newHue : null);
    };

    /** Группу несут за название: соседняя группа тянется к ней шейкой, цвет несомой перетекает в её цвет. */
    let groupP = 0; // сколько цвета цели уже перетекло в несомую группу (0..1)
    const groupFeel = (p: { x: number; y: number }) => {
      const E = e();
      const A = E.clusters.find((c) => c.key === id);
      if (!A || !id) return;
      const k = E.cam.k;
      // свёрнутая группа — своей каплей, и как несомая, и как цель: тянутся друг к другу в обе стороны одинаково
      const ab = E.heldBody(A);
      const a = E.toScreen(ab.x, ab.y);
      let best: (typeof E.clusters)[number] | null = null;
      let gap = Infinity;
      for (const B of E.clusters) {
        if (B === A || (!B.n && !E.foldR(B)) || !isTopic(B.key)) continue;
        const bb = E.body(B);
        const b = E.toScreen(bb.x, bb.y);
        const g = Math.hypot(a.x - b.x, a.y - b.y) - ab.r * k - bb.r * k;
        if (g < gap) {
          gap = g;
          best = B;
        }
      }
      const hit = E.clusterAt(p.x, p.y, 6, id);
      // Две развёрнутые группы ловят друг друга, когда круги зашли на треть. Если хоть одна — капля, хватает касания:
      // капля-цель теперь ждёт, и «вплотную» — ясный знак (пользователь ставил две капли вплотную, и они не сливались).
      const drop = !!best && (E.foldR(A) > 0 || E.foldR(best) > 0);
      const deep = !!best && gap < (drop ? 0 : -0.35 * Math.min(ab.r, E.body(best).r) * k);
      dropKey = hit && isTopic(hit.key) && hit.key !== id ? hit.key : deep && best ? best.key : null;
      mark(dropKey ? [dropKey] : []);
      const B = dropKey ? (E.clusters.find((c) => c.key === dropKey) ?? best) : best;
      const jt = dropKey ? 1 : best ? clamp(1 - gap / REACH, 0, 1) : 0;
      const j = ease(jt);
      const tk = jt > 0 && B ? B.key : null;
      reachAll(new Map(tk ? [[tk, j]] : []));
      // слизь между самими пузырями двух групп: каждый ближний тянется к ближним соседям, дальние — когда дотянутся
      E.setGoo('join', tk ? { from: id, to: tk, grow: 1 } : null);
      // Цвет — волной и от расстояния: за 90 px до касания пузыри несомой группы начинают перетекать в цвет цели, ближние к ней —
      // раньше, дальние — позже; к мигу, когда группу ловят (круги заходят друг в друга), вся группа уже цвета цели. Без порога.
      // Цель поймала группу раньше, чем перелив дошёл до конца (курсор зашёл в её круг), — доливаем не скачком,
      // а за несколько шагов: не больше 0,12 за движение мыши (замер: было до 53° за шаг).
      const want = !B ? 0 : dropKey ? 1 : clamp((90 - gap) / (90 + 0.35 * Math.min(A.cr, B.cr) * k), 0, 1);
      groupP = !B ? 0 : groupP + clamp(want - groupP, -0.12, 0.12);
      const P = groupP;
      const theirs0 = B ? E.nodes.filter((n) => n.cluster === B.key && n.a >= 0.5) : [];
      // у свёрнутой группы видимых пузырей нет — переливать цвет не к чему (иначе оттенок становился NaN и граф падал)
      if (B && P > 0.01 && theirs0.length) {
        const mine = E.nodes.filter((n) => n.cluster === id);
        const theirs = theirs0;
        const dist = mine.map((n) => Math.min(...theirs.map((m) => Math.hypot(n.x - m.x, n.y - m.y) - (n.r + m.r))) * k);
        const lo = Math.min(...dist);
        const span = Math.max(...dist) - lo || 1;
        const mixHue = (from: number, t: number) => (from + (((((B.hue - from) % 360) + 540) % 360) - 180) * t + 360) % 360;
        mine.forEach((n, i) => E.tintNode(n.id, mixHue(n.hue, ease(clamp(P * 1.5 - ((dist[i] - lo) / span) * 0.5, 0, 1)))));
        E.tintCluster(id, mixHue(A.hue, ease(P)));
      } else if (B && P > 0.01) {
        // цель — капля свёрнутой группы: волне течь не от чего, вся несомая группа ровно перетекает в цвет капли
        const mixHue = (from: number, t: number) => (from + (((((B.hue - from) % 360) + 540) % 360) - 180) * t + 360) % 360;
        for (const n of E.nodes) if (n.cluster === id) E.tintNode(n.id, mixHue(n.hue, ease(P)));
        E.tintCluster(id, mixHue(A.hue, ease(P)));
      } else tintGroup(id, null);
      root.classList.toggle('group-joining', !!dropKey);
    };
    /** Капля свёрнутой группы что-то впитала — чуть вздувается («бульк»). */
    const gulp = (key: string) => {
      const lab = labelOf(key);
      lab?.classList.remove('is-gulp');
      void lab?.offsetWidth;
      lab?.classList.add('is-gulp');
      window.setTimeout(() => lab?.classList.remove('is-gulp'), 700);
    };
    /** Всё, что рисовалось, пока тащили, — убрать. */
    const calm = () => {
      dropKey = null;
      groupP = 0;
      target = null;
      mark([]);
      reachAll(new Map());
      for (const m of necks) engine.current?.setGoo(`n:${m}`, null);
      necks = new Set();
      tintSpan.clear();
      engine.current?.setGoo('join', null);
      if (leaving) {
        leaving = false;
        root.classList.remove('bubble-leaving');
      }
      if (leaveFrom) labelOf(leaveFrom)?.classList.remove('is-leaving');
      leaveFrom = null;
      heldEl?.classList.remove('will-join', 'is-held');
      heldEl = null;
      root.classList.remove('group-joining');
    };

    const down = (ev: PointerEvent) => {
      if ((ev.target as Element | null)?.closest?.('.hover-card.is-live')) return;
      hoverTip(null, true);
      if (ev.button !== 0 && ev.button !== 1) return;
      const p = local(ev);
      start = p;
      last = { ...p, t: performance.now() };
      vel = { x: 0, y: 0 };
      longFired = false;
      travel = 0;
      const b = bubbleOf(ev.target);
      if (ev.button === 1 || space) {
        // средняя кнопка или пробел: двигаем поле, даже если под курсором пузырь
        ev.preventDefault();
        mode = 'pan';
        travel = 99;
        root.classList.add('panning');
        if (get().menu) set({ menu: null });
      } else if (b?.dataset.id) {
        mode = 'bubble';
        id = b.dataset.id;
        // удержание — то же меню, что по правой кнопке; разбить на части — пунктом меню (пользователь: «просто по правому клику и всё»)
        press = window.setTimeout(() => {
          longFired = true;
          mode = 'none';
          set({ menu: { id: id!, x: ev.clientX, y: ev.clientY } });
        }, 480);
      } else if ((ev.target as HTMLElement).closest('.cluster-fold')) {
        // стрелка у названия — свернуть группу; нажатие на свёрнутую плашку — развернуть (решение 271)
        mode = 'fold';
        id = ((ev.target as HTMLElement).closest('.cluster-label') as HTMLElement).dataset.key ?? null;
      } else if ((ev.target as HTMLElement).closest('.cluster-accept')) {
        // галочка у названия группы: принять её готовые задачи — сначала вопрос в меню группы (пузырь group-accept)
        mode = 'accept';
        id = ((ev.target as HTMLElement).closest('.cluster-label') as HTMLElement).dataset.key ?? null;
      } else if ((ev.target as HTMLElement).closest('.cluster-edit')) {
        // три точки у названия группы: открыть её карточку — название и цвет
        mode = 'edit';
        id = ((ev.target as HTMLElement).closest('.cluster-label') as HTMLElement).dataset.key ?? null;
      } else if ((ev.target as HTMLElement).closest('.cluster-label')) {
        // Название группы. Поле забирает указатель себе, и обычное «нажатие» до кнопки не доходит —
        // поэтому приближаем группу сами, когда кнопку отпустили на месте.
        mode = 'label';
        id = ((ev.target as HTMLElement).closest('.cluster-label') as HTMLElement).dataset.key ?? null;
      } else {
        mode = 'pan';
        root.classList.add('panning');
        if (get().menu) set({ menu: null });
      }
      try {
        root.setPointerCapture(ev.pointerId);
      } catch {
        /* указатель уже отпущен — захват не нужен */
      }
    };
    const move = (ev: PointerEvent) => {
      const p = local(ev);
      travel = Math.max(travel, Math.hypot(p.x - start.x, p.y - start.y));
      if (mode === 'none') {
        if ((ev.target as Element | null)?.closest?.('.hover-card.is-live')) {
          clearTimeout(tipTimer.current);
          return;
        }
        const b = bubbleOf(ev.target);
        // на отдалении пузыри собраны в группы: над группой курсор — лупа, нажатие её приближает
        root.classList.toggle('over-cluster', root.dataset.level === '0' && !!e().clusterAt(p.x, p.y));
        e().setHover(b?.dataset.id ?? null);
        hoverTip(ev.pointerType === 'mouse' ? (b?.dataset.id ?? null) : null);
        return;
      }
      const now = performance.now();
      const dt = Math.max(1, now - last.t);
      if (mode === 'pan') {
        e().panBy(p.x - last.x, p.y - last.y);
        vel = { x: vel.x * 0.6 + (((p.x - last.x) / dt) * 1000) * 0.4, y: vel.y * 0.6 + (((p.y - last.y) / dt) * 1000) * 0.4 };
      } else if (mode === 'bubble' && Math.hypot(p.x - start.x, p.y - start.y) > 5) {
        clearTimeout(press);
        mode = 'dragging';
        root.classList.add('dragging');
        const own0 = e().byId.get(id!);
        grabR = (own0 && e().clusters.find((c) => c.key === own0.cluster)?.cr) || 0;
        heldEl = own0?.el ?? null;
        heldEl?.classList.add('is-held');
        newHue = freeHue();
        e().grab(id!);
      } else if (mode === 'label' && travel > 6 && isTopic(id) && side === 'front') {
        // потянул название — группа едет за рукой целиком и останется там, где её отпустят
        mode = 'labelDrag';
        root.classList.add('dragging', 'moving-group');
      }
      if (mode === 'dragging') {
        e().drag(id!, p.x, p.y);
        dragFeel(p);
      } else if (mode === 'labelDrag') {
        e().moveCluster(id!, p.x - last.x, p.y - last.y);
        groupFeel(p);
      }
      last = { ...p, t: now };
    };
    const up = (ev: PointerEvent) => {
      clearTimeout(press);
      root.classList.remove('panning', 'dragging');
      if (root.hasPointerCapture(ev.pointerId)) root.releasePointerCapture(ev.pointerId);
      if (mode === 'pan') {
        const c = travel < 5 && root.dataset.level === '0' ? e().clusterAt(start.x, start.y) : null;
        if (c) e().flyToCluster(c.key);
        else if (performance.now() - last.t < 60) e().fling(vel.x, vel.y);
      } else if (mode === 'label') {
        if (travel < 5 && id) {
          if (get().folded.includes(id)) actions.fold(id);
          else e().flyToCluster(id);
        }
      } else if (mode === 'fold') {
        if (travel < 5 && id) actions.fold(id);
      } else if (mode === 'accept') {
        const el = id ? labelOf(id) : null;
        if (travel < 5 && el && id) {
          const r = el.getBoundingClientRect();
          set({ menu: { id, x: r.left, y: r.bottom + 6, group: true, accept: true } });
        }
      } else if (mode === 'edit') {
        const el = id ? labelOf(id) : null;
        if (travel < 5 && el && id) {
          const r = el.getBoundingClientRect();
          setEdit({ key: id, x: r.left, y: r.bottom + 6, above: r.top - 6 });
        }
      } else if (mode === 'labelDrag') {
        root.classList.remove('moving-group');
        const into = dropKey;
        calm();
        if (id && into) {
          // бросили на другую группу: её пузыри перетекают туда сразу, круги сливаются — сервер только записывает
          const pos = placed();
          // название несомой группы уезжает в название цели и тает; у цели на миг — «+N», сколько задач пришло
          const from = labelOf(id);
          const to = labelOf(into);
          const count = e().nodes.filter((n) => n.cluster === id).length;
          if (from && to && !e().reduced) {
            const a = from.getBoundingClientRect();
            const b = to.getBoundingClientRect();
            from.animate([{ translate: '0 0', opacity: 1 }, { translate: `${b.left - a.left}px ${b.top - a.top}px`, opacity: 0, scale: '0.85' }], { duration: 420, easing: 'cubic-bezier(.5,0,.3,1)', fill: 'forwards' });
            const plus = document.createElement('span');
            plus.className = 'merge-plus';
            plus.textContent = `+${count}`;
            to.appendChild(plus);
            setTimeout(() => plus.remove(), 1700);
          }
          // Свёрнутая сливается с развёрнутой: раскрываем её, и её пузыри видно перетекают в соседнюю.
          // Цель свёрнута: несомая (капля или группа) втекает в её каплю, ничего не раскрывая; капля-цель «булькает».
          // Отмена (⌘Z) вернёт несомую такой, какой она была, — свёрнутой или развёрнутой (wasFolded).
          const wasFolded = get().folded.includes(id);
          const intoDrop = get().folded.includes(into);
          if (wasFolded && !intoDrop) actions.fold(id);
          e().mergeCluster(id, into);
          const wait = e().reduced ? 0 : count * 60 + 400;
          if (intoDrop) window.setTimeout(() => gulp(into), Math.max(0, wait - 200));
          // сервер записывает после того, как все пузыри влились: иначе ответ данных перекладывает их разом
          const gid = id;
          setTimeout(() => void actions.topicMerge(gid, into, pos, wasFolded), wait);
        } else if (id) {
          tintGroup(id, null);
          e().dropCluster(id);
          // Запоминаем места всех групп разом: с этой минуты граф стоит так, как его расставил человек, и сам не перекладывается.
          const pos = placed() ?? {};
          // без плашки: что группа стоит, где отпустил, видно и так
          void actions.topicPlace(pos);
        }
      } else if (mode === 'dragging') {
        const to = dropKey;
        const away = leaving;
        const nid = id!;
        calm();
        const E = e();
        if (to) {
          // отпустил с шейками к чужой группе — пузырь сразу её и мягко втягивается внутрь
          const pos = placed();
          E.release(nid);
          E.moveNode(nid, to);
          const title = groupTitle(to);
          if (get().folded.includes(to)) gulp(to);
          void actions
            .topic(nid, to, pos)
            .then(() => actions.did(`Перенесено в «${title}»`, `Moved to “${title}”`))
            .catch(() => engine.current?.tintNode(nid, null));
        } else if (away) {
          // новая группа встаёт там, где пузырь отпустили; пока сервер её записывает, пузырь стоит на месте
          const pos = placed();
          const at = E.spotFor(nid);
          void actions
            .topicNew(nid, at, pos)
            .catch(() => engine.current?.tintNode(nid, null))
            .finally(() => engine.current?.release(nid));
        } else {
          // цели нет — мягко возвращается в свою группу
          E.release(nid);
          E.tintNode(nid, null);
        }
      } else if (mode === 'bubble' && !longFired && id) {
        const n = e().byId.get(id);
        const r = root.getBoundingClientRect();
        const s = n ? e().toScreen(n.x, n.y) : local(ev);
        actions.openBubble(id, { x: s.x + r.left, y: s.y + r.top });
      }
      mode = 'none';
      id = null;
    };
    const leave = () => {
      e()?.setHover(null);
      hoverTip(null);
    };
    const hideTip = () => hoverTip(null, true);
    const menu = (ev: MouseEvent) => {
      // меню группы (решение 306): правая кнопка по названию группы или по свёрнутой капле. Пузыри, спрятанные в капле,
      // в счёт не идут — раньше правая кнопка попадала в них и открывала меню чужого пузыря
      const groupMenu = (key: string) => {
        ev.preventDefault();
        clearTimeout(press);
        mode = 'none';
        set({ menu: { id: key, x: ev.clientX, y: ev.clientY, group: true } });
      };
      const label = (ev.target as HTMLElement).closest?.('.cluster-label') as HTMLElement | null;
      if (label?.dataset.key && side === 'front') return groupMenu(label.dataset.key);
      const b = bubbleOf(ev.target);
      if (b?.dataset.id) {
        ev.preventDefault();
        clearTimeout(press);
        mode = 'none';
        set({ menu: { id: b.dataset.id, x: ev.clientX, y: ev.clientY } });
        return;
      }
      if (side !== 'front') return;
      const p = local(ev);
      const c = e().clusterAt(p.x, p.y, 4);
      if (c && e().foldR(c) > 0) groupMenu(c.key);
    };
    const dbl = (ev: MouseEvent) => {
      if (bubbleOf(ev.target)) return;
      const p = local(ev);
      const label = (ev.target as HTMLElement).closest('.cluster-label') as HTMLElement | null;
      const c = label?.dataset.key ? { key: label.dataset.key } : e().nearestCluster(p.x, p.y);
      if (c) e().flyToCluster(c.key);
    };
    root.addEventListener('pointerdown', down);
    root.addEventListener('pointermove', move);
    root.addEventListener('pointerup', up);
    root.addEventListener('pointercancel', up);
    root.addEventListener('pointerleave', leave);
    root.addEventListener('wheel', hideTip, { passive: true });
    root.addEventListener('contextmenu', menu);
    root.addEventListener('dblclick', dbl);
    // средняя кнопка в браузере включает «автопрокрутку»: гасим её на поле
    const noAuto = (ev: MouseEvent) => ev.button === 1 && ev.preventDefault();
    root.addEventListener('mousedown', noAuto);
    window.addEventListener('keydown', keyDown);
    window.addEventListener('keyup', keyUp);
    window.addEventListener('blur', blur);
    return () => {
      calm();
      leaveChip.remove();
      root.classList.remove('bubble-leaving', 'group-joining');
      root.removeEventListener('mousedown', noAuto);
      window.removeEventListener('keydown', keyDown);
      window.removeEventListener('keyup', keyUp);
      window.removeEventListener('blur', blur);
      root.removeEventListener('wheel', onWheel);
      root.removeEventListener('pointerdown', down);
      root.removeEventListener('pointermove', move);
      root.removeEventListener('pointerup', up);
      root.removeEventListener('pointercancel', up);
      root.removeEventListener('pointerleave', leave);
      root.removeEventListener('wheel', hideTip);
      root.removeEventListener('contextmenu', menu);
      root.removeEventListener('dblclick', dbl);
    };
  }, [side]);

  /* что показать на каждом пузыре */
  // непрочитанные комментарии — одним проходом по всем, а не проходом на каждый пузырь (на Изнанке их сотни)
  const unreadBy = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of comments) if (c.author === 'user' && !c.read) m.set(c.bubbleId, (m.get(c.bubbleId) ?? 0) + 1);
    return m;
  }, [comments]);
  const changed = useMemo(() => {
    if (side !== 'front') return new Set<string>();
    return new Set(changesSince(graph, comments, since, lang, acks, unread).map((c) => c.bubble.id));
  }, [graph, comments, since, acks, unread, lang, side]);

  // Готовых много — последняя готовая светится и подписана «Готово последней» (отзыв: «не ясно, кто последний сделался»)
  const latest = useMemo(() => {
    if (side !== 'front' || time != null) return null;
    const done = bubbles.filter((b) => b.status === 'done' && !b.archived);
    if (done.length < 2) return null;
    let best = done[0];
    for (const b of done) if (doneAt(b) > doneAt(best)) best = b;
    return { id: best.id, at: doneAt(best) };
  }, [bubbles, side, time]);



  // помощники Claude, работающие прямо сейчас: по пузырям
  const helpers = useStore((s) => s.data.helpers);
  const queue = useMemo(() => (graph ? queueOf(graph, turn) : new Map()), [graph, turn]);
  const awake = useStore((st) => !!st.data.watch?.alive);
  // Строка «что делается сейчас» для пузыря: действие главного чата или, если задачу ведёт помощник, его действие.
  const nowLine = useStore((s) => s.data.now);
  const helpersBy = useMemo(() => {
    const m = new Map<string, NonNullable<typeof helpers>>();
    for (const h of helpers ?? []) if (h.bubble) m.set(h.bubble, [...(m.get(h.bubble) ?? []), h]);
    return m;
  }, [helpers]);
  // Подписи под пузырями считаются один раз и не пересчитываются на каждую смену строки «что делается»:
  // от неё зависят только задачи в работе — их подпись считается при каждом кадре отрисовки (ревизия 02.12.2026)
  const helpersOn = useCallback((id: string) => (side === 'front' ? (helpersBy.get(id) ?? []) : []), [side, helpersBy]);
  const msgs = useStore((s) => s.data.messages);
  const baseLines = useMemo(() => {
    const m = new Map<string, TurnLine | null>();
    if (side !== 'front' || time != null) return m;
    // открытые вопросы — той же меркой, что поле ввода: без них подпись гадала «нужен твой ответ», а отчёт писал «Claude не сказал, что нужно» (пузырь why-new)
    for (const b of bubbles) if (b.status !== 'working') m.set(b.id, turnLineOf(graph, b, { turn: turn.has(b.id), turns: turn, awake, lang, queue, openQs: b.status === 'waiting' || b.status === 'blocked' ? openQsOf(reports[b.id], comments, b.id, msgs).shown.length : undefined, helpers: helpersOn(b.id).filter((h) => !h.chat).length, result: reports[b.id]?.tldr || b.summary, brief: true }));
    return m;
  }, [bubbles, graph, side, time, turn, awake, lang, queue, helpersOn, reports, comments, msgs]);

  const now = Date.now();
  const rangeFrom = range === 'today' ? new Date().setHours(0, 0, 0, 0) : range === 'week' ? now - 7 * 864e5 : 0;

  const attach = useCallback((id: string, el: HTMLElement | null) => {
    if (el) els.current.set(id, el);
    else els.current.delete(id);
    engine.current?.attach(id, el);
  }, []);

  return (
    <>
    <div ref={rootRef} className={`graph${bubbles.length - hidden.size > 70 ? ' lite' : ''}${byStatus ? ' by-status' : ''}`} data-side={side} data-level="1">
      <canvas ref={canvasRef} className="graph-canvas" />
      <div className="graph-clusters">
        {clusters.map((c) => (
          <button
            key={c.key}
            data-key={c.key}
            data-count={c.count}
            className={`cluster-label hue${folded.includes(c.key) && side === 'front' ? ' is-folded' : ''}`}
            // новая группа проявляется на своём месте: до первого кадра движка название невидимо (иначе мелькало в углу)
            style={{ ['--h' as string]: c.hue, ['--cm' as string]: c.gray ? 0.1 : undefined, display: c.count ? undefined : 'none', opacity: 0 }}
            ref={(el) => {
              if (el) cels.current.set(c.key, el);
              else cels.current.delete(c.key);
              engine.current?.attachCluster(c.key, el);
            }}
            onClick={(ev) => ev.detail === 0 && (folded.includes(c.key) ? actions.fold(c.key) : engine.current?.flyToCluster(c.key))}
            title={folded.includes(c.key) ? t('Развернуть группу', 'Unfold the group') : t('Приблизить группу', 'Zoom to this group')}
          >
            <span className="dot" />
            <span className="cluster-title">{c.title}</span>
            <span className="cluster-count">{c.count}</span>
            {c.waiting > 0 && side === 'front' && <span className="cluster-wait" title={t('ждут тебя', 'waiting for you')}>{c.waiting}</span>}
            {side === 'front' && time == null && (readyBy.get(c.key) ?? 0) > 0 && (
              <span className="cluster-accept" title={t(`Принять готовые: ${readyBy.get(c.key)}`, `Accept the finished: ${readyBy.get(c.key)}`)} aria-label={t('Принять готовые', 'Accept the finished')}>
                <Icon name="check" size={11} stroke={3} />
                {readyBy.get(c.key)}
              </span>
            )}
            {side === 'front' && (
              <span className="cluster-fold" title={folded.includes(c.key) ? t('Развернуть группу', 'Unfold the group') : t('Свернуть группу', 'Fold the group')}>
                <Icon name={folded.includes(c.key) ? 'right' : 'down'} size={13} stroke={2} />
              </span>
            )}
            {byTopic(graph) && graph.topics!.some((x) => x.id === c.key) && (
              <span className="cluster-edit" title={t('Название и цвет группы', 'Group name and colour')}>
                <Icon name="dots" size={14} />
              </span>
            )}
          </button>
        ))}
      </div>
      <div className="graph-nodes">
        {bubbles.map((b) => {
          const status = time != null ? statusAt(b, time) : b.status;
          const dim =
            (cats.length > 0 && !cats.includes(groupId(graph, b))) ||
            (statuses.length > 0 && !statuses.includes(status)) ||
            (rangeFrom > 0 && +new Date(b.updatedAt) < rangeFrom);
          // одна подпись под пузырём: что делается, что нужно, когда Claude возьмётся или что вышло
          const hsAll = helpersOn(b.id);
          const hs = hsAll.filter((h) => !h.chat).length;
          const chatH = hsAll.find((h) => h.chat);
          const line = side === 'front' && time == null ? (b.status === 'working' ? turnLineOf(graph, b, { turn: turn.has(b.id), awake, lang, now: nowLine, queue, helpers: hs, chat: !!chatH, result: reports[b.id]?.tldr || b.summary, brief: true }) : (baseLines.get(b.id) ?? null)) : null;
          // на Изнанке и в прошлом подпись — то, чем задача была: её итог или описание
          const caption = side === 'front' && time == null ? (line?.text ?? '') : reports[b.id]?.tldr || b.summary;
          return (
            <BubbleNode
              key={b.id}
              b={b}
              hue={hueOf(b, status)}
              status={status}
              stalled={side === 'front' && time == null && status === 'working' && !line?.live}
              turn={time == null && turn.has(b.id)}
              dim={dim}
              changed={changed.has(b.id)}
              unread={unreadBy.get(b.id) ?? 0}
              helpers={hs}
              chat={chatH ? { title: chatH.title, app: chatH.app } : undefined}
              line={caption}
              lineYou={line?.who === 'you'}
              queue={side === 'front' && time == null && status === 'new' ? (queue.get(b.id)?.n ?? 0) : 0}
              focus={graph.focus?.id === b.id}
              open={openId === b.id}
              was={!openId && pulse === b.id}
              latest={latest?.id === b.id ? latest.at : 0}
              lang={lang}
              back={side === 'back'}
              attach={attach}
              r={radii.get(b.id) ?? radiusOf(b)}
            />
          );
        })}
      </div>
      {tip &&
        (() => {
          const b = bubbles.find((x) => x.id === tip.id);
          if (!b || openId) return null;
          const cat = catById.get(groupId(graph, b));
          const back = side === 'back';
          const real = time != null ? statusAt(b, time) : b.status;
          const st: Status = time == null && turn.has(b.id) ? 'working' : real;
          const rep = reports[b.id];
          const needs = !back && (st === 'waiting' || st === 'blocked') ? b.needs : '';
          // Подпись, а не карточка: то, чего не видно на самом пузыре. Первая строка — что вышло (или о чём задача),
          // вторая — что с ней сейчас. Название, цитата, дата и подсказка «нажми» убраны: они повторяли пузырь и отчёт.
          const name = (bid: string) => `«${graph.bubbles.find((x) => x.id === bid)?.title ?? bid}»`;
          const helpers = back ? [] : (helpersBy.get(b.id) ?? []);
          const q = !back && b.status === 'new' ? queue.get(b.id) : undefined;
          // новая задача, чья цепочка стоит на твоём ответе, в очередь не входит — подсказка говорит, где ответить (пузырь why-new)
          const stop = !back && time == null && b.status === 'new' ? userStopOf(graph, b, turn) : null;
          const now: string = back
            ? b.archived?.reason
              ? `${t('Убрано', 'Archived')}: ${b.archived.reason}`
              : t('В архиве', 'Archived')
            : helpers.length
              ? helpers.some((h) => h.chat)
                ? `${t('Отдельный чат', 'Separate chat')}: ${helpers.filter((h) => h.chat).map((h) => h.title.replace(/^отдельный чат: /, '')).join(', ')}`
                : `${t('Помощники', 'Helpers')}: ${helpers.map((h) => h.title).join(', ')}`
              : time == null && turn.has(b.id)
                ? awake
                  ? t('Ты ответил — я уже берусь', 'You answered — I am on it')
                  : t('Ты ответил — увижу при твоём сообщении в чате', "You answered — I'll see it with your next chat message")
                : needs
                  ? `${st === 'blocked' ? t('Нужно твоё действие', 'Your action is needed') : t('Ждёт тебя', 'Waiting for you')}: ${needs}`
                  : stop
                    ? stopLine(stop, lang !== 'en')
                  : q
                    ? q.waits.length
                      ? `${t('В очереди', 'Queued')}, ${t('ждёт', 'waits for')} ${q.waits.map(name).join(', ')}`
                      : q.n === 1
                        ? t('Следующая в очереди', 'Next in line')
                        : t(`В очереди, ${q.n}-я из ${q.of}`, `Queued, #${q.n} of ${q.of}`)
                    : st === 'done'
                      ? t('Готово — осталось принять', 'Done — just accept it')
                      : st === 'working'
                        ? t('В работе', 'In progress')
                        : STATUS_META[st][lang];
          // открытый вопрос с вариантами — прямо здесь, ответ одной кнопкой (решение 231)
          // снятый, обойдённый и отложенный Claude вопрос не ждёт ответа — та же мерка, что под полем ввода (openQsOf)
          const openQs = back || time != null ? [] : openQsOf(rep, comments, b.id, get().data.messages).shown.filter((q) => (q.options?.length ?? 0) > 0);
          const oq = openQs[0];
          // сработавшее напоминание тебе: в подсказке «Готово» и «Отложить» — пузырь открывать не нужно
          const fired = !back && time == null && b.reminded && b.status === 'waiting' ? b.reminded : null;
          // готовая — «Принять» прямо в подсказке, как ответы у ждущих (решение 250)
          const doneLive = !back && time == null && b.status === 'done' && !turn.has(b.id);
          tipLive.current = !!oq || !!fired || doneLive;
          return (
            <aside
              ref={tipEl}
              className={`hover-card glass hue${oq || fired || doneLive ? ' is-live' : ''}${tip.side === 'left' ? ' flip' : tip.side === 'right' ? '' : ` ${tip.side}`}`}
              style={{ left: tip.x, top: tip.y, ['--h' as string]: cat?.hue ?? 265 }}
              aria-hidden={oq || fired || doneLive ? undefined : true}
              onPointerEnter={() => clearTimeout(tipTimer.current)}
              onPointerLeave={() => (oq || fired || doneLive) && hoverTip(null)}
            >
              {doneLive && (
                <div className="hn-ask is-done">
                  <div className="hn-opts">
                    {!(b.goal && graph.bubbles.some((x) => x.id === b.goal && !x.archived)) && (
                      <button
                        onClick={(ev) => {
                          ev.stopPropagation();
                          tipLive.current = false;
                          setTip(null);
                          void actions.archive(b.id);
                        }}
                      >
                        {graph.bubbles.some((x) => x.goal === b.id && !x.archived) ? t('Принять всё', 'Accept all') : t('Принять', 'Accept')}
                      </button>
                    )}
                    <button
                      onClick={(ev) => {
                        ev.stopPropagation();
                        tipLive.current = false;
                        setTip(null);
                        void actions.sendBack(b.id, '', 'подсказки');
                      }}
                      title={t('Не готово — Claude сам поймёт, что не так, и доделает', 'Not done — Claude works out what is wrong and continues')}
                    >
                      {t('Доделать', 'Send back')}
                    </button>
                  </div>
                </div>
              )}
              {fired && (
                <div className="hn-ask is-remind">
                  <b>{firedText(fired, lang)}</b>
                  <div className="hn-opts">
                    {(
                      [
                        [t('Готово', 'Done'), null],
                        [t('Через час', 'In an hour'), () => new Date(Date.now() + 3600e3)],
                        [t('Завтра утром', 'Tomorrow morning'), () => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); return d; }],
                      ] as [string, (() => Date) | null][]
                    ).map(([label, f]) => (
                      <button
                        key={label}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          tipLive.current = false;
                          setTip(null);
                          void actions.remindDone(b.id, f ? f().toISOString() : undefined);
                        }}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {oq && (
                <div className="hn-ask">
                  <b>{oq.question}</b>
                  <div className="hn-opts">
                    {oq.options!.slice(0, 4).map((o) => (
                      <button
                        key={o}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          tipLive.current = false;
                          setTip(null);
                          // «Поправить» голым словом не уходит: открывается отчёт с полем «что поменять» (пузырь logic-audit-3)
                          if (isFixOption(o)) {
                            putDraft(fixOpenKey(b.id), oq.id, '');
                            return actions.openBubble(b.id);
                          }
                          void actions.comment(b.id, o, { answerTo: oq.id, blockId: oq.blockId });
                        }}
                      >
                        {o}
                      </button>
                    ))}
                  </div>
                  {openQs.length > 1 && <em>{lang === 'ru' ? `ещё ${openQs.length - 1} ${openQs.length === 2 ? 'вопрос' : 'вопроса'} — в пузыре` : `+${openQs.length - 1} more in the bubble`}</em>}
                </div>
              )}
              <p className="hn-main">{rep?.tldr || b.summary}</p>
              <p className="hn-now" style={{ ['--sc' as string]: STATUS_META[st].color }}>
                <i />
                <span>{now}</span>
              </p>
              {b.remind && !back && (
                <p className="hn-now">
                  <Icon name="clock" size={12} stroke={2} />
                  <span>{b.remind.who === 'claude' ? t('Claude вернётся', 'Claude comes back') : t('Напомню тебе', 'Reminder')}, {remindWhen(b.remind.at, lang)}{b.remind.every ? `, ${{ day: t('каждый день', 'daily'), weekdays: t('по будням', 'weekdays'), week: t('каждую неделю', 'weekly'), month: t('каждый месяц', 'monthly') }[b.remind.every]}` : ''}</span>
                </p>
              )}
            </aside>
          );
        })()}
      {bubbles.length === 0 && (
        <div className="graph-empty">
          <Persona mood="idle" size={72} still={shot} />
          <h2>{side === 'front' ? t('Пока пусто', 'Nothing here yet') : t('На Изнанке пока ничего', 'The Underside is empty')}</h2>
          <p>
            {side === 'front'
              ? t('Напиши Claude в чате — каждое обращение появится здесь пузырём.', 'Message Claude in chat — every request shows up here as a bubble.')
              : t('Закрытые задачи не удаляются, а уходят сюда.', 'Closed tasks are never deleted — they move here.')}
          </p>
        </div>
      )}
    </div>
    {edit && createPortal(<GroupCard key={edit.key} at={edit} onClose={() => setEdit(null)} />, document.body)}
    </>
  );
}

interface NodeProps {
  b: B;
  hue: number;
  status: Status;
  /** «В работе», а никто не действует (пузырь stale-work): кольцо не бежит — экран не делает вид, что работа идёт. */
  stalled?: boolean;
  /** Пользователь ответил на все вопросы — ход за Claude. */
  turn: boolean;
  dim: boolean;
  changed: boolean;
  unread: number;
  /** Сколько помощников Claude сейчас работает над этой задачей. */
  helpers: number;
  /** Пузырём занят отдельный чат (своя сессия): свой значок, нажатие открывает чат. */
  chat?: { title: string; app?: string };
  /** Серая подпись под пузырём вблизи: что делается, что нужно от пользователя, когда Claude возьмётся или что вышло. */
  line: string;
  /** Строка говорит о том, что нужно от пользователя. */
  lineYou: boolean;
  /** Место в очереди Claude (1 — следующая); 0 — не в очереди. */
  queue: number;
  focus: boolean;
  open: boolean;
  /** Эта готовая сделана последней из готовых на графе: когда (мс) или 0. */
  latest?: number;
  back: boolean;
  lang: 'ru' | 'en';
  attach: (id: string, el: HTMLElement | null) => void;
  r: number;
  /** В этот пузырь только что свернулся отчёт: короткая вспышка кольца. */
  was: boolean;
}

/** Цвета групп: круг оттенков без жёлтого. */
const GROUP_HUES = [25, 55, 85, 120, 140, 175, 220, 260, 295, 335]; // набор «В»: разведены по кругу, с чистым золотым
/** Порядок, в котором новой группе достаётся свободный цвет, — как у сервера (`topicNew`): соседние подряд — далеко по кругу. */
const NEW_GROUP_HUES = [25, 220, 295, 85, 175, 335, 260, 140, 55, 120];

/** Карточка группы: её название и цвет. Меняется сразу, отменяется плашкой «Отменить». */
function GroupCard({ at, onClose }: { at: { key: string; x: number; y: number; above?: number }; onClose: () => void }) {
  const t = useT();
  const topic = useStore((s) => s.data.graph?.topics?.find((x) => x.id === at.key));
  const shown = topic?.title ?? ''; // название темы — на языке разговора
  const [name, setName] = useState(shown);
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const saved = useRef(false);
  const save = () => {
    const next = name.replace(/\s+/g, ' ').trim();
    if (saved.current || !next || next === shown) return;
    saved.current = true;
    void actions.topicSet(at.key, { title: next }).then(() => actions.did('Группа переименована', 'Group renamed'));
  };
  const live = useRef(save);
  live.current = save;
  useEffect(() => {
    field.current?.select();
    const out = (e: PointerEvent) => {
      if (box.current?.contains(e.target as Node)) return;
      live.current();
      onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      saved.current = true; // Esc — выйти, не сохраняя название
      onClose();
    };
    window.addEventListener('pointerdown', out, true);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('pointerdown', out, true);
      window.removeEventListener('keydown', key, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!topic) return null;
  return (
    // карточка встаёт НАД названием: под ним лежат пузыри группы, их не закрываем (если сверху мало места — под названием)
    <div ref={box} className="group-card glass" style={{ left: Math.min(at.x, window.innerWidth - 268), top: at.above != null && at.above - 104 > 8 ? at.above - 104 : Math.min(at.y, window.innerHeight - 120) }} onKeyDown={(e) => e.stopPropagation()}>
      <input
        ref={field}
        value={name}
        maxLength={40}
        onChange={(e) => setName(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          save();
          onClose();
        }}
        aria-label={t('Название группы', 'Group name')}
      />
      <div className="group-hues" role="radiogroup" aria-label={t('Цвет группы', 'Group colour')}>
        {GROUP_HUES.map((h) => (
          <button
            key={h}
            type="button"
            role="radio"
            aria-checked={topic.hue === h}
            className="hue"
            style={{ ['--h' as string]: h }}
            onClick={() => void actions.topicSet(at.key, { hue: h }).then(() => actions.did('Цвет группы изменён', 'Group colour changed'))}
            aria-label={`${t('Цвет', 'Colour')} ${h}`}
          />
        ))}
      </div>
    </div>
  );
}

/** Шаги каждой цели — один раз на версию графа. Раньше каждый пузырь сам перебирал все пузыри графа на каждое изменение
    состояния экрана: на Изнанке с сотнями пузырей это сотни тысяч проверок на любое нажатие. */
const stepCache = new WeakMap<object, Map<string, B[]>>();
function stepsByGoal(g: { bubbles: B[] }) {
  let m = stepCache.get(g);
  if (!m) {
    m = new Map();
    for (const x of g.bubbles) if (x.goal && !m.has(x.goal)) m.set(x.goal, stepsOf(g.bubbles, x.goal));
    stepCache.set(g, m);
  }
  return m;
}

const BubbleNode = memo(function BubbleNode({ b, hue, status: real, stalled, turn, dim, changed, unread, helpers, chat, line, lineYou, queue, focus, open, back, lang, attach, r, was, latest }: NodeProps) {
  // Ответил на все вопросы — пузырь перестаёт просить внимания. Значок работы он не получает:
  // Claude за него ещё не взялся, и крутящееся кольцо читалось как «думает над этим».
  const status: Status = turn ? 'new' : real;
  const ref = useCallback((el: HTMLDivElement | null) => attach(b.id, el), [attach, b.id]);
  const attention = !back && (status === 'waiting' || status === 'blocked');
  // Цель с шагами (решение 239): кольцо прогресса вокруг пузыря и «3 из 8» под ним
  const prog = useStore((s) => {
    const g = s.data.graph;
    const steps = g ? stepsByGoal(g).get(b.id) : undefined;
    if (!g || !steps?.length) return '';
    return `${steps.filter((x) => x.status === 'done').length}/${steps.length}/${g.bubbles.find((x) => x.id === b.id)?.autopilot?.on ? 1 : 0}`;
  });
  const [gDone, gTotal, gOn] = prog ? prog.split('/').map(Number) : [0, 0, 0];
  const isGoal = !!prog;
  // шаг цели (решение 255): на значке — номер шага, а не место в общей очереди; под пузырём — «шаг 2 из 9»
  const step = useStore((s) => {
    if (!b.goal) return '';
    const g = s.data.graph;
    const all = g ? (stepsByGoal(g).get(b.goal) ?? []) : [];
    const i = all.findIndex((x) => x.id === b.id);
    return i < 0 ? '' : `${i + 1}/${all.length}`;
  });
  const [stepN, stepOf] = step ? step.split('/').map(Number) : [0, 0];
  // «Разбить на части» (hold-split): кипит и течёт, пока Claude разбивает и пока части в работе; все готовы — ровный круг
  // чат ждёт разрешения над этой задачей (perm-notice) — оранжевое кольцо
  const permWait = useStore((s) => !back && s.data.perm?.bubble === b.id);
  const leavingMe = useStore((st) => st.leaving === b.id);
  const boiling = !back && !!b.splitAsk && status !== 'done' && (!isGoal || gDone < gTotal);
  return (
    <div
      ref={ref}
      className={`bubble hue${dim ? ' dim' : ''}${open ? ' is-open' : ''}${was ? ' was-here' : ''}${attention ? ' attention' : ''}${b.demo ? ' demo' : ''}${b.alarm && !back && status !== 'done' ? ' alarm' : ''}${latest && status === 'done' ? ' is-latest' : ''}${!back && asleep(b) ? ' is-later' : ''}${boiling ? ' is-boiling' : ''}${leavingMe ? ' is-leaving' : ''}${permWait ? ' perm-wait' : ''}${stalled && status === 'working' && !back ? ' is-stalled' : ''}`}
      data-id={b.id}
      data-family={b.goal ?? (isGoal ? b.id : undefined)}
      data-step={b.goal ? '' : undefined}
      data-status={status}
      style={{ ['--h' as string]: hue, ['--r' as string]: r, visibility: 'hidden' }}
      role="button"
      tabIndex={dim ? -1 : 0}
      aria-label={`${b.title}. ${turn ? (lang === 'ru' ? 'Ты ответил, Claude продолжит' : 'You answered, Claude carries on') : STATUS_META[status][lang]}`}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
          actions.openBubble(b.id, { x: box.left + box.width / 2, y: box.top + box.height / 2 });
        }
      }}
    >
      {/* «Стоп» деления — вне .bubble-body: тело пузыря кипит и дёргается, кнопка стоит на месте */}
      {boiling && (
        <button
          className="bubble-boil-stop"
          title={lang === 'ru' ? 'Остановить деление на части' : 'Stop splitting into parts'}
          aria-label={lang === 'ru' ? 'Остановить деление на части' : 'Stop splitting into parts'}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            void actions.unsplit(b.id);
          }}
        >
          <Icon name="close" size={12} stroke={2.6} />
          <span>{lang === 'ru' ? 'Стоп' : 'Stop'}</span>
        </button>
      )}
      <div className="bubble-body">
        {(attention || (b.alarm && !back && status !== 'done')) && <span className="bubble-pulse" />}
        <span className="bubble-glass" />
        {boiling && <span className="bubble-boil" aria-hidden="true" />}
        {status === 'working' && !back && !stalled && <span className="bubble-orbit" />}
        {focus && !back && <span className="bubble-focus" />}
        <span className="bubble-title">{b.title}</span>
        {/* Новая задача стоит в очереди: вместо значка — её место. «1» — возьмусь следующей. Значок не кнопка: действия — в подсказке у пузыря (решение 250) */}
        <span className={`bubble-pip${queue > 0 && !stepN ? ' is-queue' : ''}${stepN && status !== 'done' ? ' is-step' : ''}`} title={stepN ? (lang === 'ru' ? `Шаг ${stepN} из ${stepOf}` : `Step ${stepN} of ${stepOf}`) : queue > 0 ? (lang === 'ru' ? (queue === 1 ? 'Следующая на очереди' : `В очереди: ${queue}-я`) : queue === 1 ? 'Next in line' : `Queued: #${queue}`) : undefined}>
          {stepN && status !== 'done' && status !== 'working' && status !== 'waiting' ? <b>{stepN}</b> : queue > 0 && !stepN ? <b>{queue}</b> : <StatusGlyph status={status} size={15} />}
        </span>
        {/* отдельный чат — не помощник: своя сессия со своей памятью (side-chat-look). Значок «чат» с живой точкой; нажал — открылся сам чат в приложении */}
        {chat && (
          <button
            className="bubble-chat"
            aria-label={lang === 'ru' ? 'Отдельный чат' : 'Separate chat'}
            title={lang === 'ru' ? `Этим пузырём занят отдельный чат «${chat.title.replace(/^отдельный чат: /, '')}». ${chat.app ? 'Нажми — откроется он сам.' : 'Итог он положит сюда.'}` : `A separate chat is on this bubble: “${chat.title.replace(/^отдельный чат: /, "")}”. ${chat.app ? 'Click to open it.' : 'It will put the result here.'}`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              if (chat.app) window.location.href = `claude://claude.ai/epitaxy/${chat.app}`;
            }}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M2 3.6A1.6 1.6 0 0 1 3.6 2h6.2a1.6 1.6 0 0 1 1.6 1.6v3.9a1.6 1.6 0 0 1-1.6 1.6H6.1L3.6 11V9.1A1.6 1.6 0 0 1 2 7.5z" fill="currentColor" />
              <path d="M12.6 5.6h.3A1.6 1.6 0 0 1 14.5 7.2v3.6a1.6 1.6 0 0 1-1.6 1.6v1.8l-2.4-1.8H8.4a1.6 1.6 0 0 1-1.6-1.6v-.3h3a2.8 2.8 0 0 0 2.8-2.8z" fill="currentColor" opacity="0.7" />
            </svg>
          </button>
        )}
        {helpers > 0 && (
          <span className="bubble-helpers" title={lang === 'ru' ? `Над задачей работают субагенты: ${helpers}` : `Subagents at work: ${helpers}`}>
            <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true">
              <circle cx="5.4" cy="6" r="2.6" fill="currentColor" />
              <circle cx="11.2" cy="7.2" r="2.1" fill="currentColor" opacity="0.7" />
              <path d="M1 14c.4-2.6 2.2-4 4.4-4s4 1.4 4.4 4z" fill="currentColor" />
              <path d="M9.6 14c.1-1.3-.3-2.5-1-3.4.8-.5 1.700-.8 2.600-.8 1.900 0 3.400 1.300 3.800 4.200z" fill="currentColor" opacity="0.7" />
            </svg>
            {helpers}
          </span>
        )}
        {b.remind && !back && (
          <span className={`bubble-remind${b.remind.who === 'claude' ? ' is-claude' : ''}`} title={lang === 'ru' ? (b.remind.who === 'claude' ? 'Claude вернётся к задаче' : 'Напомню тебе') : b.remind.who === 'claude' ? 'Claude will come back to it' : 'Reminder for you'}>
            <Icon name="clock" size={11} stroke={2} />
            {remindWhen(b.remind.at, lang)}
          </span>
        )}
        {/* памятка (решение 330, за флагом ?try=memo): какой скилл ведёт задачу и на каком шаге — мелко и серо, подробности при наведении */}
        {b.memo && !back && status === 'working' && MEMO_NAMES[b.memo.name] && tryOn('memo') && (
          <span
            className="bubble-memo"
            title={
              lang === 'ru'
                ? `Памятка: ${MEMO_NAMES[b.memo.name][0]}${b.memo.of ? `, шаг ${b.memo.step ?? 0} из ${b.memo.of}` : ''}`
                : `Memo: ${MEMO_NAMES[b.memo.name][1]}${b.memo.of ? `, step ${b.memo.step ?? 0} of ${b.memo.of}` : ''}`
            }
          >
            <svg width="11" height="11" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M3.5 1.8h6.2l2.8 2.8v9.6H3.5z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
              <path d="M5.8 7.4h4.4M5.8 10.4h3" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
            {b.memo.of ? `${b.memo.step ?? 0}/${b.memo.of}` : null}
          </span>
        )}
        {/* срок (решение 248): плашка внизу пузыря — сколько осталось; за день жёлтая, просрочено — красная */}
        {b.due && !back && status !== 'done' && (() => {
          const d = dueInfo(b.due, lang);
          return <span className={`bubble-due is-${d.tone}`} title={lang === 'ru' ? 'Срок, к которому успеть' : 'Deadline'}>⚑ {d.text}</span>;
        })()}
        {/* цель (решение 257): сколько шагов готово — полоской прямо на пузыре, видно и без приближения */}
        {prog && !back && status !== 'done' && (
          <span className={`bubble-goalbar${gOn ? ' is-on' : ''}`} style={{ ['--p' as string]: `${Math.round((gDone / Math.max(1, gTotal)) * 100)}%` }} title={lang === 'ru' ? `Цель: готово ${gDone} из ${gTotal} шагов${gOn ? ', автопилот идёт' : ''}` : `Goal: ${gDone} of ${gTotal} steps done${gOn ? ', autopilot running' : ''}`}>
            {gDone}/{gTotal}
          </span>
        )}
        {changed && <span className="bubble-fresh" title={lang === 'ru' ? 'Изменилось с тех пор, как ты открывал этот пузырь' : 'Changed since you last opened this bubble'} />}
        {unread > 0 && (
          <span className="bubble-note" title={lang === 'ru' ? 'Комментарий ждёт ответа Claude' : 'Comment awaiting Claude'}>
            <Icon name="comment" size={12} stroke={1.9} />
          </span>
        )}
        {b.pinned && !back && (
          <span className="bubble-pin">
            <Icon name="pin" size={11} stroke={1.9} />
          </span>
        )}
      </div>
      {/* Под пузырём вблизи — две строки: слово статуса цветом значка (оно объясняет значок)
          и короткая серая подпись: что делается, что нужно, после чего возьмётся или что вышло. */}
      <div className={`bubble-caption${lineYou ? ' is-you' : ''}`}>
        <span className="bubble-status" style={{ ['--sc' as string]: STATUS_META[status].color }}>
          {boiling ? (lang === 'ru' ? 'Claude делит на шаги' : 'Claude is splitting it into steps') : b.alarm && !back && status !== 'done' ? (lang === 'ru' ? 'Сломалось — чиню' : 'Broken — fixing') : turn ? (lang === 'ru' ? 'Ты ответил' : 'You answered') : queue > 0 && !stepN ? (lang === 'ru' ? (queue === 1 ? 'Следующая' : `В очереди, ${queue}`) : queue === 1 ? 'Next' : `Queued, ${queue}`) : latest && status === 'done' ? (lang === 'ru' ? `Готово последней, ${agoShort(latest, lang)}` : `Done last, ${agoShort(latest, lang)}`) : STATUS_META[status][lang]}
          {stepN ? (lang === 'ru' ? `, шаг ${stepN} из ${stepOf}` : `, step ${stepN} of ${stepOf}`) : ''}
          {b.demo ? (lang === 'ru' ? ', демо' : ', demo') : ''}
          {b.lesson ? (lang === 'ru' ? `, урок ${b.lesson}` : `, lesson ${b.lesson}`) : ''}
        </span>
        {prog && !back && (
          <span className="bubble-goal-n">
            {lang === 'ru' ? 'Цель' : 'Goal'}, {lang === 'ru' ? `${gDone} из ${gTotal}` : `${gDone} of ${gTotal}`}
            {gDone >= gTotal ? '' : gOn ? (lang === 'ru' ? ', идёт' : ', running') : b.autopilot?.at ? (lang === 'ru' ? ', пауза' : ', paused') : lang === 'ru' ? ', не запущена' : ', not started'}
          </span>
        )}
        {boiling ? <span className="bubble-line">{lang === 'ru' ? 'передумал — нажми «Стоп»' : 'changed your mind — press Stop'}</span> : line && <span className="bubble-line">{line}</span>}
      </div>
    </div>
  );
});
