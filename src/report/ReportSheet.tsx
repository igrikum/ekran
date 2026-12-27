import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { Block, Bubble, Comment, Report, Status } from '../types';
import { BubbleActions } from '../ui/BubbleActions';
import { actions, get, reducedMotion, set, useStore, useT } from '../store';
import { type TurnLine, asleep, blockersOf, byTopic, commentsOf, chainOf, claudeTurn, fmtTime, fmtWhen, groupOf, isImageName, fixOpenKey, isFixOption, media, needsGone, neighborsOf, newSwipe, openQsOf, pinchOnEnd, queueOf, questionsOf, remindWhen, stepsOf, statusHintOf, stopLine, swipeFeed, tryOn, turnCardOf, turnLineOf, upload, userStopOf } from '../lib';

/** Холст, которым поле ввода меряет ширину текста: один на всю страницу. */
const measure: { canvas?: HTMLCanvasElement } = {};

/** Куда уйдёт то, что пользователь пишет в единственном поле справа: к части отчёта или ответом на вопрос. */
type Target = { blockId?: string; answerTo?: string; label: string; quote?: string } | null;

/** Название части отчёта для пометки «к части: …» (сноска — по части, под которой стоит). */
function partLabel(report: Report | null | undefined, id: string, lang: 'ru' | 'en') {
  const L = lang === 'ru' ? 0 : 1;
  const b = report?.blocks.find((x) => x.id === id);
  if (!b) return id;
  if (b.type === 'needs') return L ? 'question' : 'вопрос';
  const par = b.under ? report?.blocks.find((x) => x.id === b.under) : undefined;
  if (par) return `${L ? 'note on' : 'сноска к'} «${par.title ?? ROLE_LABEL[roleOf(par)][L]}»`;
  return b.title ?? ROLE_LABEL[roleOf(b)][L];
}

/** «Цитировать» в полоске над выделенными словами: слова встают текстом в поле «Разговора» этого пузыря. */
const QUOTE_EVENT = 'ekran:quote';
import { Icon } from '../ui/Icon';
import { MicButton } from '../ui/MicButton';
import { Persona } from '../ui/Persona';
import { Boundary } from '../ui/Boundary';
import { StatusGlyph, StatusPill, STATUS_META } from '../ui/status';
import { BlockView, Inline, Lightbox, liveItem, liveNote } from './blocks';
import { MarkPlace } from './Marker';
import { markedPairs } from '../../screen/tools/frame-names.mjs';
import { ROLE_LABEL, answerBlocks, droppedIn, feedOf, feedOld, marksOfRound, marksSince, moreCount, moreTitle, roleOf, roundAdded, roundsOf, zonesOf, type FeedCard, type Mark, type Round } from './arch';
import '../views/morning.css';
import '../views/pics.css';
import './report.css';
import { useDraft } from '../draft';
import { SelectAsk } from './SelectAsk';
import { MARK_EVENT, ReportVideos } from './mediaControls';
import { videosOf } from '../../screen/tools/frame-names.mjs';
import { ActionPlate } from './ActionPlate';


/** Жест листания один на все отчёты: после перехода к соседу хвост того же взмаха не должен листнуть ещё раз. */
const sheetSwipe = newSwipe();

export function ReportSheet() {
  const id = useStore((s) => s.open);
  const graph = useStore((s) => s.data.graph);
  const nav = useStore((s) => s.nav);
  const bubble = graph?.bubbles.find((b) => b.id === id) ?? null;
  return (
    <>
      <AnimatePresence custom={nav}>
        {bubble && (
          <Boundary key={bubble.id} resetKey={graph?.updatedAt} fallback={() => <SheetCrash title={bubble.title} />}>
            <Sheet bubble={bubble} />
          </Boundary>
        )}
      </AnimatePresence>
      {bubble && <Pager id={bubble.id} />}
    </>
  );
}

/** Отчёт не открылся из-за ошибки в его данных: говорим это прямо, остальной экран работает. */
function SheetCrash({ title }: { title: string }) {
  const t = useT();
  return (
    <>
      <div className="sheet-scrim" onClick={() => actions.close()} />
      <div className="sheet-wrap">
        <article className="sheet sheet-crash" role="alert">
          <h2>{title}</h2>
          <p>{t('Этот отчёт не открывается: в его данных ошибка. Остальной экран работает.', 'This report cannot open: its data are damaged. The rest of the screen works.')}</p>
          <p className="crash-note">{t('Скажи Claude: «проверь экран» — он найдёт и починит запись.', 'Tell Claude: “check the screen” — he will find and fix the record.')}</p>
          <button className="btn" onClick={() => actions.close()}>
            {t('Закрыть', 'Close')}
          </button>
        </article>
      </div>
    </>
  );
}

/**
 * Ряд точек под отчётом: где ты среди соседних пузырей. Точка — пузырь, цвет — его статус, длинная — открытый.
 * Стрелки по краям ряда и сами точки нажимаются. Ряд живёт отдельно от отчёта, поэтому при перелистывании
 * он не пересоздаётся, а длинная точка переезжает на соседнее место.
 */
/* ───────────── док точек как на Mac (pager-mag) ─────────────
   Всё считается от спокойного места точек (замер при входе мыши) — точки не толкают сами себя.
   Вход мыши: увеличение нарастает за 0,26 с, а не рывком (пользователь, 01.12.2026: «панель внезапно становится большой, не плавно, как док»).
   Точку под курсором держит на месте сдвиг панели --shift. Уход мыши — CSS-переход возвращает всё плавно. */
const dock = new WeakMap<HTMLElement, { x: number; t0: number; raf: number }>();
function dockApply(box: HTMLElement) {
  const st = dock.get(box);
  if (!st) return;
  const kids = Array.from(box.children) as HTMLElement[];
  const p = Math.min(1, (performance.now() - st.t0) / 260);
  const ramp = p * p * (3 - 2 * p); // мягко разгоняется и мягко доходит — без рывка
  for (const el of kids) {
    const c = Number(el.dataset.rest) + Number(el.dataset.w) / 2;
    const d = Math.abs(st.x - c);
    const k = d >= 70 ? 0 : (1 + Math.cos((Math.PI * d) / 70)) / 2;
    el.style.setProperty('--mag', (1 + 0.9 * k * ramp).toFixed(3));
  }
  let total = 0;
  let left = 0;
  for (const el of kids) {
    const rl = Number(el.dataset.rest);
    const rw = Number(el.dataset.w);
    const extra = el.getBoundingClientRect().width - rw;
    total += extra;
    left += extra * Math.min(1, Math.max(0, (st.x - rl) / rw));
  }
  box.parentElement?.style.setProperty('--shift', `${(total / 2 - left).toFixed(2)}px`);
  if (p < 1) st.raf = requestAnimationFrame(() => dockApply(box));
  else st.raf = 0;
}
function dockMove(box: HTMLElement, x: number) {
  let st = dock.get(box);
  if (!st) {
    box.parentElement?.style.setProperty('--shift', '0px');
    const kids = Array.from(box.children) as HTMLElement[];
    for (const el of kids) el.style.setProperty('--mag', '1');
    for (const el of kids) {
      const r = el.getBoundingClientRect();
      el.dataset.rest = String(r.left);
      el.dataset.w = String(r.width);
    }
    st = { x, t0: performance.now(), raf: 0 };
    dock.set(box, st);
  }
  st.x = x;
  if (!st.raf) dockApply(box);
}
function dockLeave(box: HTMLElement) {
  const st = dock.get(box);
  if (st?.raf) cancelAnimationFrame(st.raf);
  dock.delete(box);
  for (const el of Array.from(box.children) as HTMLElement[]) {
    el.style.setProperty('--mag', '1');
    delete el.dataset.rest;
    delete el.dataset.w;
  }
  box.parentElement?.style.setProperty('--shift', '0px');
}

function Pager({ id }: { id: string }) {
  const t = useT();
  const graph = useStore((s) => s.data.graph);
  const reports = useStore((s) => s.data.reports);
  const comments = useStore((s) => s.data.comments);
  const order = useMemo(() => (graph ? neighborsOf(graph, reports, comments, id) : []), [graph, reports, comments, id]);
  // ход за Claude (ты ответил или написал) — точка того же цвета, что метка «ход за Claude» в отчёте, а не цвета статуса
  const msgs = useStore((s) => s.data.messages);
  const turn = useMemo(() => (graph ? claudeTurn(graph, reports, comments, msgs) : new Set<string>()), [graph, reports, comments, msgs]);
  const at = order.indexOf(id);
  if (!graph || at < 0 || order.length < 2) return null;
  // все пузыри разом, как иконки в доке (пользователь, 01.12.2026: «мы же можем все точки разом показать»); больше 25 — окно по 12 соседей, крайняя мельче
  const R = order.length <= 25 ? order.length : 12;
  const all = order.length <= 25;
  const to = Math.min(order.length, Math.max(0, at - R) + 2 * R + 1);
  const from = Math.max(0, to - (2 * R + 1));
  return (
    <div className="pager" role="navigation" aria-label={t('Соседние пузыри', 'Neighbouring bubbles')}>
      <button className="pager-arrow" disabled={at === 0} onClick={() => actions.step(-1)} title={t('Предыдущий  ←', 'Previous  ←')} aria-label={t('К предыдущему пузырю', 'Previous bubble')}>
        <Icon name="left" size={13} stroke={2.4} />
      </button>
      {/* Увеличение под мышью, как док на Mac (пользователь, 01.12.2026): точка у курсора растёт, соседи — меньше */}
      <div
        className="pager-dots"
        onPointerMove={(e) => {
          if (e.pointerType !== 'mouse') return;
          dockMove(e.currentTarget as HTMLElement, e.clientX);
        }}
        onPointerLeave={(e) => dockLeave(e.currentTarget as HTMLElement)}
      >
        {order.slice(from, to).map((bid, k) => {
          const b = graph.bubbles.find((x) => x.id === bid);
          const i = from + k;
          const more = (k === 0 && from > 0) || (i === to - 1 && to < order.length);
          return (
            <motion.button
              layout
              key={bid}
              transition={{ type: 'spring', stiffness: 520, damping: 34 }}
              className={`pager-dot${i === at ? ' on' : ''}${more ? ' more' : ''}`}
              style={{ ['--sc' as string]: b ? (turn.has(b.id) ? 'var(--work)' : STATUS_META[b.status].color) : 'var(--ink-4)' }}
              title={b?.title}
              aria-label={b?.title}
              aria-current={i === at}
              onClick={() => actions.step(i > at ? 1 : -1, bid)}
            />
          );
        })}
      </div>
      <button className="pager-arrow" disabled={at === order.length - 1} onClick={() => actions.step(1)} title={t('Следующий  →', 'Next  →')} aria-label={t('К следующему пузырю', 'Next bubble')}>
        <Icon name="right" size={13} stroke={2.4} />
      </button>
      {/* все точки на виду — счётчик «7 / 13» не нужен */}
      {!all && (
        <span className="pager-count">
        {at + 1} / {order.length}
      </span>
      )}
    </div>
  );
}

function Sheet({ bubble }: { bubble: Bubble }) {
  const t = useT();
  const lang = useStore((s) => s.settings.lang);
  const graph = useStore((s) => s.data.graph)!;
  const report = useStore((s) => s.data.reports[bubble.id]);
  // ролики отчёта по номерам: из них складывается имя кадра «2-148» (frame-names)
  const clipKey = videosOf(report?.blocks).join('\n');
  const clips = useMemo(() => (clipKey ? clipKey.split('\n') : []), [clipKey]);
  const comments = useStore((s) => s.data.comments);
  const messages = useStore((s) => s.data.messages);
  const origin = useStore((s) => s.origin);
  const reduced = useStore(reducedMotion);
  const shot = useStore((s) => s.shot);
  // слева вверху — группа пузыря: тема проекта, а пока тем нет — вид работы
  const cat = groupOf(graph, bubble);
  const kind = byTopic(graph) ? graph.categories.find((c) => c.id === bubble.category) : undefined;
  const chain = useMemo(() => chainOf(graph, bubble.id), [graph, bubble.id]);
  const mine = commentsOf(comments, bubble.id);
  const z = useMemo(() => zonesOf(report), [report]);
  const rounds = useMemo(() => roundsOf(bubble, report, comments, messages), [bubble, report, comments, messages]);
  // Лента: итог сверху, под ним карточки по заходам. Включается сама, когда в отчёт дописывали хотя бы раз.
  const feed = useMemo(() => feedOf(report, rounds, z), [report, rounds, z]);
  // Сколько старых ответов сложено в строку «Раньше» — решается один раз при открытии: пришёл новый ответ,
  // а карточка, которую человек читает, остаётся на месте (пузырь feed-tuck)
  const oldN = useRef<number | null>(null);
  const [target, setTarget] = useState<Target>(null);
  const [statusOpen, setStatusOpen] = useState(false);
  const menuHere = useStore((st) => !!st.menu && st.menu.id === bubble.id && !!st.menu.at);
  // Esc при открытом меню закрывает меню, а не весь отчёт
  useEffect(() => {
    if (!statusOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setStatusOpen(false);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [statusOpen]);
  const scroller = useRef<HTMLDivElement>(null);
  // Пузырь помнит, что в нём раскрыто (remember-open): свёрнутые части, карточки заходов, проверки — у каждого пузыря своё,
  // переживает закрытие и перезагрузку. Ключ части — её номер блока или захода и подпись без чисел (числа меняются).
  useEffect(() => {
    const root = scroller.current;
    if (!root) return;
    const store = `ekran:open:${bubble.id}`;
    let saved: Record<string, boolean> = {};
    try {
      saved = JSON.parse(localStorage.getItem(store) ?? '{}');
    } catch {
      saved = {};
    }
    const idOf = (d: HTMLDetailsElement) =>
      `${d.dataset.round ?? d.dataset.block ?? ''}|${(d.querySelector(':scope > summary')?.textContent ?? '').replace(/\d+/g, '').trim().slice(0, 48)}`;
    const restore = () => root.querySelectorAll('details').forEach((d) => {
      const k = idOf(d);
      if (k in saved && d.open !== saved[k]) d.open = saved[k];
    });
    restore();
    const t = window.setTimeout(restore, 60);
    const onToggle = (e: Event) => {
      const d = e.target as HTMLElement;
      if (d.tagName !== 'DETAILS' || !e.isTrusted) return;
      saved[idOf(d as HTMLDetailsElement)] = (d as HTMLDetailsElement).open;
      try {
        localStorage.setItem(store, JSON.stringify(saved));
      } catch {
        /* память браузера переполнена — не страшно */
      }
    };
    root.addEventListener('toggle', onToggle, true);
    return () => {
      window.clearTimeout(t);
      root.removeEventListener('toggle', onToggle, true);
    };
  }, [bubble.id, report]);
  const links = graph.links
    .filter((l) => l.from === bubble.id || l.to === bubble.id)
    .map((l) => ({ kind: l.kind, out: l.from === bubble.id, from: l.from, to: l.to, guess: l.guess, disputed: l.disputed, other: graph.bubbles.find((b) => b.id === (l.from === bubble.id ? l.to : l.from)) }))
    .filter((l) => l.other) as { kind: string; out: boolean; from: string; to: string; guess?: boolean | string; disputed?: boolean; other: Bubble }[];
  // связи, которых нет в цепочке «с чего началось»: в цепочке стоят прямой предок и прямые продолжения
  const inChain = new Set([chain.up[chain.up.length - 1]?.id, ...chain.next.map((o) => o.id)]);
  // соседние шаги цели уже стоят в переходе по шагам — второй раз в «Связано» их не показываем
  const steps = bubble.goal ? stepsOf(graph.bubbles, bubble.goal) : [];
  const at = steps.findIndex((x) => x.id === bubble.id);
  const nearSteps = new Set(at < 0 ? [] : [steps[at - 1]?.id, steps[at + 1]?.id]);
  const rest = links.filter((l) => !(l.kind === 'continues' && inChain.has(l.other.id)) && !(l.kind === 'depends' && nearSteps.has(l.other.id)));
  const linkChip = (o: Bubble, label?: string, guess = false) => (
    <button
      key={o.id + (label ?? '')}
      className={`linkchip hue${guess ? ' guess' : ''}`}
      style={{ ['--h' as string]: groupOf(graph, o)?.hue ?? 265 }}
      onClick={() => {
        if (!!o.archived !== !!bubble.archived) {
          // переход на другую сторону (граф ↔ Изнанка) закрывает отчёт — путь «назад» запоминаем сами,
          // иначе из пузыря на Изнанке не вернуться (пользователь, 01.12.2026: «нет никакой кнопки вернуться назад»)
          const from = bubble.id;
          actions.close();
          actions.flipTo(o.archived ? 'back' : 'front');
          window.setTimeout(() => {
            actions.openBubble(o.id);
            set({ trail: [from] });
          }, 1000);
        } else {
          actions.fly('bubble', o.id);
          actions.openBubble(o.id);
        }
      }}
    >
      {label && <em>{label}</em>}
      <span className="dot" />
      {o.title}
      <StatusGlyph status={o.status} size={13} />
      {guess && <i className="linkchip-q">?</i>}
    </button>
  );

  const reports = useStore((s) => s.data.reports);
  const since = useStore((s) => s.since);
  const wide = useWide();
  const onGraph = useStore((s) => s.view === 'graph');
  // Что пользователь уже видел в этом пузыре: от этого момента считается «новое». Берём один раз при открытии,
  // а сам факт открытия сразу записываем — синяя точка на графе гаснет.
  const [seenBefore] = useState(() => {
    const seen = get().seen[bubble.id];
    return seen ? +new Date(seen) : Math.max(since ? +new Date(since) : 0, get().acks[bubble.id] ? +new Date(get().acks[bubble.id]) : 0);
  });
  if (feed && oldN.current == null) oldN.current = feedOld(feed, (c) => seenBefore > 0 && +new Date(c.at) > seenBefore);
  useEffect(() => {
    void actions.ack(bubble.id);
  }, [bubble.id]);
  const msgs = useStore((s) => s.data.messages);
  const turns = useMemo(() => claudeTurn(graph, reports, comments, msgs), [graph, reports, comments, msgs]);
  const turn = turns.has(bubble.id);
  // что задача трогала (решение 233): файлы, которые Claude писал и правил, пока работал над ней
  const touched = useStore((s) => (s.settings.showTouched ? s.data.touched?.[bubble.id] : undefined));
  // те вопросы, что стоят над полем ввода справа: без ответа, не сняты и не обойдены — одна мерка с полем ввода и графом (пузырь why-new)
  const openQs = useMemo(() => openQsOf(report, comments, bubble.id, msgs).shown, [report, comments, bubble.id, msgs]);
  // помощники на задаче — тот же счёт, что под пузырём на графе: иначе здесь «чат молчит», а там «работает субагент»
  const helpersHere = useStore((s) => (s.data.helpers ?? []).filter((h) => h.bubble === bubble.id && !h.chat).length);
  const ownChat = useStore((s) => (s.data.helpers ?? []).some((h) => h.bubble === bubble.id && h.chat));
  // Одна строка наверху отчёта: чей ход и что именно нужно. Чаще всего пользователь спрашивал именно это:
  // «Что мне здесь делать? Что от меня ждётся? Или ты сейчас сам над этим работаешь?»
  const nowLine = useStore((s) => s.data.now);
  const awake = useStore((st) => !!st.data.watch?.alive);
  const turnLine = useMemo(() => turnLineOf(graph, bubble, { turn, awake, lang, now: nowLine, openQs: openQs.length, turns, helpers: helpersHere, chat: ownChat }), [bubble, graph, turn, awake, openQs.length, nowLine, lang, turns, helpersHere, ownChat]);
  // главная фраза уже начинается с названия пузыря — второй раз его не ставим
  const leadHasTitle = (report?.tldr ?? bubble.summary).trim().toLowerCase().startsWith(bubble.title.trim().toLowerCase().replace(/[.!?:…]+$/, ''));
  const toBlock = (id: string) => {
    const el = scroller.current?.querySelector(`[data-block="${CSS.escape(id)}"]`);
    // часть может лежать в свёрнутой строке внутри свёрнутой карточки захода — раскрываем всё по пути
    for (let fold = el?.closest('details') ?? null; fold; fold = fold.parentElement?.closest('details') ?? null) if (!fold.open) fold.open = true;
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    // перевёл — покажи, куда: часть коротко подсвечивается (пользователь, 01.12.2026: «если переводишь — пусть подсветится»)
    if (el) {
      el.classList.remove('is-flash');
      void (el as HTMLElement).offsetWidth;
      el.classList.add('is-flash');
      window.setTimeout(() => el.classList.remove('is-flash'), 2200);
    }
  };
  // Пришли из «Всех картинок»: подвести отчёт к той самой картинке и коротко обвести её. Сначала ждём, пока лист раскроется;
  // картинки выше по отчёту грузятся лениво и сдвигают страницу — поэтому через полсекунды подводим ещё раз, уже без движения.
  const seek = useStore((s) => s.seek);
  useEffect(() => {
    if (!seek || seek.id !== bubble.id) return;
    const find = () => {
      const root = scroller.current;
      if (!root) return null;
      const url = media(seek.src);
      const same = (v: string | null) => !!v && (v === url || v.split('#')[0] === url);
      // файл из разговора пузыря: его плашка в разговоре (сбоку или под отчётом)
      if (seek.talk) return ([...(sheetRef.current ?? root).querySelectorAll<HTMLElement>('.sheet-talk a.talk-file')].find((a) => same(a.getAttribute('href'))) ?? null) as HTMLElement | null;
      const part = root.querySelector(`[data-block="${CSS.escape(seek.block)}"]`);
      const hit = [...(part ?? root).querySelectorAll('img, video')].find((m) => same(m.getAttribute('src')) || same(m.getAttribute('poster')));
      return (hit?.closest('figure') ?? hit ?? part) as HTMLElement | null;
    };
    const go = (smooth: boolean) => {
      const el = find();
      if (!el) return;
      for (let fold = el.closest('details'); fold; fold = fold.parentElement?.closest('details') ?? null) if (!fold.open) fold.open = true;
      el.scrollIntoView({ behavior: smooth && !reduced ? 'smooth' : 'auto', block: 'center' });
      return el;
    };
    // поздние шаги не отменяются, когда seek обнуляется: они безвредны и после закрытия отчёта
    const id = window.setTimeout(() => {
      const el = go(true);
      set({ seek: null });
      if (!el) return;
      el.classList.add('is-sought');
      window.setTimeout(() => go(false), 650);
      window.setTimeout(() => el.classList.remove('is-sought'), 2400);
    }, reduced ? 80 : 420);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seek, bubble.id]);
  // Слои отчёта. Старое стоит на месте и не меняется; новое встаёт рядом и подсвечено.
  // Подсветка — либо «с твоего прошлого захода» (сама, при открытии), либо один заход, выбранный справа.
  const [focus, setFocus] = useState<number | null>(null);
  const [calm, setCalm] = useState(false);
  const focusAt = focus != null ? rounds.findIndex((r) => r.n === focus) : -1;
  const focusRound = focusAt >= 0 ? rounds[focusAt] : undefined;
  // В ленте меток «новое» на частях нет: новое лежит в своей карточке, и этого достаточно.
  const marks = useMemo(() => (feed ? new Map<string, Mark>() : focusRound ? marksOfRound(report, focusRound) : calm ? new Map<string, Mark>() : marksSince(report, seenBefore)), [feed, focusRound, report, calm, seenBefore]);
  const checksId = z.unverified[0]?.blockId ?? z.verified[0]?.blockId;
  // части в том порядке, в каком они стоят на экране
  const flow = useMemo(() => {
    const withKids = (b: Block) => [b.id, ...(z.kids.get(b.id) ?? []).map((k) => k.id)];
    return [...z.answers.map((a) => a.block.id), ...z.middle.flatMap((g) => g.blocks.flatMap(withKids)), ...(checksId ? [checksId] : []), ...z.more.flatMap(withKids)];
  }, [z, checksId]);
  const markIds = flow.filter((x) => marks.has(x));
  const layers = markIds.length > 0;
  // новое всё — метить каждую часть незачем: говорим об этом одной строкой
  const allMarked = layers && flow.length > 1 && markIds.length >= flow.length;
  const gone = focusRound ? droppedIn(report, focusAt > 0 ? +new Date(rounds[focusAt - 1].logAt ?? rounds[focusAt - 1].at) : 0, +new Date(focusRound.logAt ?? focusRound.at)) : calm || !seenBefore ? [] : droppedIn(report, seenBefore);
  const rewriteWhy = focusRound ? focusRound.rewrite : calm ? undefined : rounds.filter((r) => r.rewrite && +new Date(r.logAt ?? r.at) > seenBefore && seenBefore > 0).at(-1)?.rewrite;
  const [jumpAt, setJumpAt] = useState(-1);
  const jump = () => {
    if (!markIds.length) return;
    const i = (jumpAt + 1) % markIds.length;
    setJumpAt(i);
    toBlock(markIds[i]);
  };
  const pickRound = (n: number | null) => {
    if (feed) {
      // в ленте заход — это карточка: раскрываем её и подводим к ней
      const card = n == null ? null : (scroller.current?.querySelector(`[data-round="${n}"]`) as HTMLDetailsElement | null);
      if (card) {
        card.open = true;
        card.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      return;
    }
    setFocus(n);
    setJumpAt(-1);
  };
  // Соседи: к ним можно перейти, не закрывая отчёт — смахнуть двумя пальцами, нажать ← → или точку в ряду под отчётом.
  const nav = useStore((s) => s.nav);
  const sheetRef = useRef<HTMLElement>(null);
  // «Пометка» на ролике: файл и секунда встают над полем ввода, как выбранная часть отчёта
  useEffect(() => {
    const root = sheetRef.current;
    if (!root) return;
    const onMark = (e: Event) => {
      const blockId = (e.target as HTMLElement).closest<HTMLElement>('[data-block]')?.dataset.block || undefined;
      const quote = String((e as CustomEvent).detail?.quote ?? '');
      setTarget({ blockId, quote, label: blockId ? partLabel(report, blockId, lang) : '' });
      // плеер и доска сворачиваются в этом же шаге; поле ввода видно и готово, когда они ушли
      window.setTimeout(() => root.querySelector<HTMLTextAreaElement>('.composer textarea')?.focus(), 60);
    };
    root.addEventListener(MARK_EVENT, onMark);
    return () => root.removeEventListener(MARK_EVENT, onMark);
  }, [report, lang]);
  useEffect(() => {
    const root = sheetRef.current;
    if (!root) return;
    // Части отчёта, у которых свои жесты: доска сравнения и шторка (щипок приближает, палец двигает картинку),
    // всё раскрытое «на всё окно» (доска, видео). Над ними отчёт жестов не слушает — иначе один жест делал бы два дела.
    const owns = (t: EventTarget | null) => !!(t as HTMLElement | null)?.closest?.('.b-cmp, [data-full]');
    const onWheel = (e: WheelEvent) => {
      if (owns(e.target)) return;
      // щипок: свёл пальцы и отпустил — отчёт закрылся. Пока пальцы на тачпаде, отчёт не шевелится.
      if (e.ctrlKey) {
        e.preventDefault();
        pinchOnEnd(e.deltaY, () => actions.close());
        return;
      }
      const ax = Math.abs(e.deltaX);
      if (ax < 0.5 || ax < Math.abs(e.deltaY) * 1.4) return;
      // под пальцами то, что само листается вбок (лента картинок, широкая таблица) — не мешаем
      for (let el = e.target as HTMLElement | null; el && el !== root; el = el.parentElement) {
        if (el.scrollWidth > el.clientWidth + 4 && /(auto|scroll)/.test(getComputedStyle(el).overflowX)) return;
      }
      e.preventDefault();
      // один жест — одна карточка: состояние жеста общее для всех отчётов и переживает переход к соседу
      const dir = swipeFeed(sheetSwipe, e.deltaX, performance.now());
      if (dir) actions.step(dir);
    };
    root.addEventListener('wheel', onWheel, { passive: false });
    return () => root.removeEventListener('wheel', onWheel);
  }, [bubble.id]);

  // сначала отчёт сворачивается в свой пузырь, потом пузырь уходит на Изнанку — видно, какой ушёл
  const accept = () => {
    const id = bubble.id;
    actions.close();
    window.setTimeout(() => void actions.archive(id), 140);
  };
  // Навёл на своё сообщение в «Разговоре» — части отчёта, которые на него отвечают, светятся (пузырь one-answer-place).
  // Часть в свёрнутой карточке или строке не видна — светится сама свёрнутая строка: там ответ.
  const hoverAns = (ids: string[] | null) => {
    const root = scroller.current;
    if (!root) return;
    root.querySelectorAll('.is-ans').forEach((e) => e.classList.remove('is-ans'));
    for (const id of ids ?? []) {
      const el = root.querySelector(`[data-block="${CSS.escape(id)}"]`);
      if (!el) continue;
      // закрыто несколько складок одна в другой — подсвечиваем верхнюю: остальные не видны
      let fold: Element | null = null;
      for (let d = el.closest('details:not([open])'); d; d = d.parentElement?.closest('details:not([open])') ?? null) fold = d;
      (fold?.querySelector(':scope > summary') ?? el).classList.add('is-ans');
    }
  };
  const talk = <Talk bubble={bubble} report={report} comments={mine} rounds={rounds} turn={turn} seenBefore={seenBefore} toBlock={toBlock} focus={focus} onFocus={pickRound} onHover={hoverAns} inline={!wide} target={target} setTarget={setTarget} accept={accept} caveat={z.unverified[0]} caveats={z.unverified.length} tryIt={z.tryIt} line={turnLine} />;
  const markOf = (bid: string) => (allMarked ? undefined : marks.get(bid));
  const shell = (b: Block, i: number, bare = false) => (
    <BlockShell
      key={b.id}
      block={bare ? ({ ...b, title: undefined } as Block) : b}
      index={i}
      bubbleId={bubble.id}
      comments={mine}
      mark={markOf(b.id)}
      dim={layers && !allMarked && !marks.has(b.id)}
      layers={layers && !allMarked}
      kids={z.kids.get(b.id) ?? []}
      markOf={markOf}
      roundOf={(bid) => roundAdded(rounds, bid)}
      onRound={pickRound}
    />
  );
  const nNew = markIds.filter((x) => marks.get(x) === 'new').length;
  const nCh = markIds.length - nNew;
  const parts = (n: number) => (lang === 'ru' ? `${n} ${n % 10 === 1 && n % 100 !== 11 ? 'часть' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'части' : 'частей'}` : `${n} part${n === 1 ? '' : 's'}`);
  const layerText = allMarked
    ? t('отчёт написан заново', 'the report was rewritten')
    : [nNew ? `${t('дописал', 'added')} ${parts(nNew)}` : '', nCh ? `${t('поправил', 'edited')} ${parts(nCh)}` : '', gone.length ? `${t('убрал', 'removed')} ${parts(gone.length)}` : ''].filter(Boolean).join(', ') || t('части отчёта не менялись', 'no parts changed');

  const prevId = useStore((s) => s.trail[s.trail.length - 1]);
  // шаг цели (решение 277): «назад» ведёт в его цель всегда — даже если шаг открыли прямо с графа
  const goalOfStep = bubble.goal ? graph.bubbles.find((b) => b.id === bubble.goal) : null;
  const prev = prevId ? graph.bubbles.find((b) => b.id === prevId) : goalOfStep;
  const dx = origin ? origin.x - window.innerWidth / 2 : 0;
  const dy = origin ? origin.y - window.innerHeight / 2 : 40;
  // листнули от соседа — отчёт выезжает сбоку; открыли с графа — вырастает из своего пузыря
  const from = reduced ? { opacity: 0 } : nav ? { opacity: 0, x: nav * 110, scale: 0.985 } : { opacity: 0, scale: origin ? 0.16 : 0.94, x: dx, y: dy, borderRadius: origin ? 200 : 30 };

  return (
    <ReportVideos.Provider value={clips}>
      <motion.div className="sheet-scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: shot ? 0 : 0.3 }} onClick={() => actions.close()} />
      <div className="sheet-wrap">
        <motion.article
          className={`sheet hue${wide ? ' has-talk' : ''}`}
          style={{ ['--h' as string]: cat?.hue ?? 265 }}
          initial={shot ? false : from}
          animate={{ opacity: 1, scale: 1, x: 0, y: 0, borderRadius: 30 }}
          ref={sheetRef}
          // Уходит по-разному: листнули к соседу — уезжает вбок; закрыли — на графе сворачивается в свой пузырь.
          variants={{
            exit: (dir: number) =>
              reduced
                ? { opacity: 0 }
                : dir
                  ? { opacity: 0, x: dir * -110, scale: 0.985, transition: { duration: 0.2, ease: [0.4, 0, 1, 1] } }
                  : onGraph
                    ? { opacity: 0, scale: 0.1, x: 0, y: 0, borderRadius: 220, transition: { duration: 0.36, ease: [0.4, 0, 0.2, 1], opacity: { duration: 0.22, delay: 0.14 } } }
                    : { opacity: 0, scale: 0.9, y: 24, transition: { duration: 0.18, ease: [0.4, 0, 1, 1] } },
          }}
          exit="exit"
          transition={{ type: 'spring', stiffness: 260, damping: 28, mass: 0.9 }}
          role="dialog"
          aria-label={bubble.title}
        >
          <header className="sheet-bar">
            {prev && (
              <button className="sheet-back" onClick={() => (prevId ? actions.back() : actions.openBubble(prev.id))} title={prevId ? t('Назад  ⌫', 'Back  ⌫') : t('В цель', 'To the goal')}>
                <Icon name="left" size={15} stroke={2.2} />
                <span>{prev.title}</span>
              </button>
            )}
            <span className={`sheet-cat${prev ? ' with-back' : ''}`}>
              <span className="dot" />
              {(lang === 'en' ? cat?.titleEn : cat?.title) ?? cat?.title ?? bubble.category}
              {!kind && bubble.sub && <em>— {bubble.sub}</em>}
            </span>
            <span className="sheet-bar-space" />
            <div className="pop-anchor">
              {/* «⋯» открывает то же меню, что правая кнопка по пузырю (решение 308): одно меню везде */}
              <button
                className={`tool${menuHere ? ' on' : ''}`}
                data-menu-anchor
                onClick={(e) => {
                  if (menuHere) return set({ menu: null });
                  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  set({ menu: { id: bubble.id, x: r.right, y: r.bottom + 6, at: true } });
                }}
                title={t('Действия', 'Actions')}
              >
                <Icon name="dots" stroke={2.6} />
              </button>
            </div>
            <button className="tool sheet-close" onClick={() => actions.close()} title={t('Закрыть  Esc', 'Close  Esc')}>
              <Icon name="close" />
            </button>
          </header>

          <div className="sheet-cols">
          <div className="sheet-scroll scroll" ref={scroller}>
            <div className="sheet-body">
              <div className="sheet-head">
                <div className="sheet-meta">
                  <div className="pop-anchor">
                    <button className="status-btn" onClick={() => setStatusOpen((o) => !o)} title={t('Что можно сделать с задачей', 'What you can do with the task')}>
                      {turn ? (
                        <span className="status-pill" style={{ ['--sc' as string]: 'var(--work)' }}>
                          <StatusGlyph status="new" size={14} />
                          {t('Ответ у Claude', 'Claude has your answer')}
                        </span>
                      ) : (
                        <StatusPill status={bubble.status} lang={lang} />
                      )}
                      <Icon name="down" size={12} stroke={2.2} />
                    </button>
                    <AnimatePresence>
                      {statusOpen && (
                        <Pop onClose={() => setStatusOpen(false)} align="left">
                          {/* статус — отчёт Claude о работе, не кнопка (решение 260); здесь — что можно сделать с задачей */}
                          <p className="status-explain">{statusHintOf(graph, bubble, turns, lang)}</p>
                          <BubbleActions bubble={bubble} onDone={() => setStatusOpen(false)} where="отчёта" />
                        </Pop>
                      )}
                    </AnimatePresence>
                  </div>
                  {/* «ты ответил — ход за Claude» уже говорит значок статуса: вторую строку о том же не пишем */}
                  {turnLine && turnLine.who !== 'claude' && (
                    <span className={`turn-line is-${turnLine.who}`} title={turnLine.text}>
                      {turnLine.text}
                    </span>
                  )}
                  {/* отложенная до срока: её нет на графе, поэтому здесь видно, когда она вернётся, и её можно вернуть сразу (ловушка 26.11: «не могу его обратно достать») */}
                  {bubble.remind && (
                    <span className="sheet-remind">
                      <button
                        className="sheet-remind-when"
                        onClick={(e) => {
                          const r = e.currentTarget.getBoundingClientRect();
                          set({ remindAt: { id: bubble.id, x: r.left, y: r.bottom + 6 } });
                        }}
                        title={t('Поменять время', 'Change the time')}
                      >
                        <Icon name="clock" size={13} stroke={2} />
                        {bubble.remind.who === 'claude' ? t('Claude вернётся', 'Claude returns') : t('Напомню', 'Reminder')} {remindWhen(bubble.remind.at, lang)}
                      </button>
                      <button className="sheet-remind-off" onClick={() => void actions.remind(bubble.id, null)} title={t('Убрать напоминание: задача сразу вернётся на граф', 'Remove the reminder: the task returns to the graph now')} aria-label={t('Убрать напоминание', 'Remove the reminder')}>
                        <Icon name="close" size={11} stroke={2.4} />
                      </button>
                    </span>
                  )}
                  {bubble.demo && <span className="sheet-form demo">{t('демо-данные', 'demo data')}</span>}
                  {bubble.lesson && <span className="sheet-form lesson">{lang === 'ru' ? `урок ${bubble.lesson} из 3` : `lesson ${bubble.lesson} of 3`}</span>}
                  {bubble.archived && <span className="sheet-form">{t('на Изнанке', 'on the Underside')}</span>}
                  <span className="sheet-when">{fmtWhen(report?.updatedAt ?? bubble.updatedAt, lang)}</span>
                </div>
                {bubble.archived?.reason && (
                  <p className="sheet-archived selectable">
                    <Icon name="archive" size={15} />
                    {bubble.archived.reason}
                  </p>
                )}
              </div>

              {/* Отчёт без ярлыков сбоку: одна фраза-ответ, под ней то, что нужно показать. Остальное свёрнуто. */}
              <p className="lead selectable">
                {/* Одно название, а не два: короткое имя пузыря — начало главной фразы, дальше она его продолжает. */}
                {!leadHasTitle && <b className="lead-title">{/[.!?:…]$/.test(bubble.title.trim()) ? bubble.title.trim() : `${bubble.title.trim()}.`} </b>}
                <Inline text={report?.tldr ?? bubble.summary} />
              </p>

              {/* Цель с шагами (решение 255): шаги видны прямо в цели — какой готов, какой в работе, какой ждёт тебя */}
              <GoalSteps id={bubble.id} />
              {/* План задачи — наверху, а не внутри старого захода (решение 289): полоска шагов и текущий шаг, нажал — весь план */}
              <PlanStrip report={report} bubbleId={bubble.id} comments={comments} />

              {/* Строка «что от тебя нужно» есть, только когда и правда что-то нужно или задача стоит в очереди. */}
              {!bubble.archived && (turn || bubble.status === 'waiting' || bubble.status === 'blocked' || bubble.status === 'new') && !(wide && (openQs.length > 0 || (!turn && (bubble.status === 'waiting' || bubble.status === 'blocked') && !!bubble.needs))) && <TurnStrip bubble={bubble} turn={turn} openQs={openQs} />}
              {!wide && talk}

              {/* Ответ на вопрос пользователя стоит сразу под главной фразой, вместе с вопросом. Свежий — на виду, прежние — в строке ниже. */}
              {!feed && z.answers.length > 0 && (
                <div className="answers">
                  {z.answers.slice(0, 1).map((a) => (
                    <AnswerCard key={a.block.id} a={a} mark={markOf(a.block.id)} bubbleId={bubble.id} comments={mine} lang={lang} />
                  ))}
                  {z.answers.length > 1 && (
                    <details className="answers-more">
                      <summary>
                        {t('Ещё ответы', 'Earlier answers')} <em>{z.answers.length - 1}</em>
                      </summary>
                      {z.answers.slice(1).map((a) => (
                        <AnswerCard key={a.block.id} a={a} mark={markOf(a.block.id)} bubbleId={bubble.id} comments={mine} lang={lang} />
                      ))}
                    </details>
                  )}
                </div>
              )}

              {!report && (
                <div className="sheet-empty">
                  <Persona mood={bubble.status === 'working' ? 'working' : bubble.status === 'new' ? 'thinking' : 'idle'} size={52} still={shot} />
                  <p>
                    {/* «не приступал» — только если пузырь правда ни разу не был в работе: вернули на доделку без отчёта — это не так (пузырь why-new) */}
                    {bubble.status === 'new' && !(bubble.history ?? []).some((e) => e.type === 'status' && (e.to === 'working' || e.to === 'done'))
                      ? t('К этому пузырю я ещё не приступал. Отчёт появится, когда начну.', "I haven't started on this one yet. A report will appear once I do.")
                      : t('Отчёта пока нет — он появится здесь, когда работа продвинется.', 'No report yet — it will appear here as work progresses.')}
                  </p>
                </div>
              )}

              {report && !feed && (layers || gone.length > 0 || focus != null || rewriteWhy) && (
                <div className={`layer-strip${focus != null ? ' is-focus' : ''}`}>
                  <i className="fresh-dot" />
                  <div className="layer-text">
                    <b>{focus != null ? `${t('Заход', 'Round')} ${focus}` : t('С твоего прошлого захода', 'Since you last looked')}</b>
                    <span>{layerText}</span>
                  </div>
                  {markIds.length > 0 && !allMarked && (
                    <button className="layer-go" onClick={jump}>
                      {jumpAt < 0 ? t('Показать', 'Show') : `${jumpAt + 1} ${t('из', 'of')} ${markIds.length}`}
                      <Icon name="down" size={13} stroke={2.4} />
                    </button>
                  )}
                  <button className="layer-x" onClick={() => (focus != null ? pickRound(null) : setCalm(true))} title={t('Убрать подсветку', 'Hide the highlight')} aria-label={t('Убрать подсветку', 'Hide the highlight')}>
                    <Icon name="close" size={13} stroke={2.4} />
                  </button>
                </div>
              )}

              {!feed && z.middle.flatMap((g) => g.blocks).map((b, i) => shell(b, i))}

              {/* Лента. Сверху остаётся итог — главная фраза. Ниже каждый заход лежит своей карточкой: сверху твои слова, под ними то,
                  что я тогда ответил. Старые карточки свёрнуты в строку, последняя и непрочитанные раскрыты. */}
              {feed && (
                <div className="feed">
                  {tuck(feed, oldN.current ?? 0, t('Раньше', 'Earlier'), (c, k) => {
                    const last = k === feed.length - 1;
                    const fresh = seenBefore > 0 && +new Date(c.at) > seenBefore;
                    const count = c.answers.length + c.middle.length + c.more.length;
                    return (
                      <details
                        key={c.n}
                        className={`feed-card${last ? ' is-last' : ''}`}
                        data-round={c.n}
                        ref={(el) => {
                          if (!el || el.dataset.set) return;
                          el.dataset.set = '1';
                          el.open = last || fresh;
                        }}
                      >
                        <summary>
                          <span className="feed-who">
                            {c.said ? t('ты', 'you') : 'Claude'}, {fmtWhen(c.saidAt, lang)}
                          </span>
                          <span className="feed-said">{c.said || c.what || t('дописал сам', 'added on his own')}</span>
                          {fresh && <i className="fresh-dot" title={t('Ты этого ещё не видел', "You haven't seen this yet")} />}
                          <span className="feed-n">{count}</span>
                          <Icon name="right" size={14} stroke={2.2} />
                        </summary>
                        <div className="feed-body">
                          {c.said && c.what && <p className="feed-what">{c.what}</p>}
                          {c.answers.map((a) => (
                            <AnswerCard key={a.block.id} a={a} bubbleId={bubble.id} comments={mine} lang={lang} inFeed onAbout={a.about && a.about.type !== 'needs' ? () => toBlock(a.about!.id) : undefined} />
                          ))}
                          {c.middle.map((b, i) => shell(b, i))}
                          {c.more.length > 0 && (
                            <div className="fold z-more">
                              {c.more.map((b, i) => (
                                <details key={b.id} className="more-row">
                                  <summary>
                                    <i className="more-dot" />
                                    {moreTitle(b, lang)}
                                    {moreCount(b) != null && <span>{moreCount(b)}</span>}
                                    <Icon name="right" size={14} stroke={2.2} />
                                  </summary>
                                  {shell(b, i, true)}
                                </details>
                              ))}
                            </div>
                          )}
                        </div>
                      </details>
                    );
                  })}
                </div>
              )}

              {(z.unverified.length > 0 || z.verified.length > 0 || (!feed && z.more.length > 0) || gone.length > 0 || !!touched?.length) && (
                <div className="fold z-more">
                  {z.unverified.length > 0 && (
                    <details className={`more-row is-warn${!allMarked && !!checksId && marks.has(checksId) ? ' is-fresh' : ''}`} data-block={z.unverified[0].blockId}>
                      <summary>
                        <i className="more-dot warn" />
                        {t('Не проверено', 'Not verified')}
                        <span>{z.unverified.length}</span>
                        <Icon name="right" size={14} stroke={2.2} />
                      </summary>
                      <ul className="z-nv selectable">
                        {z.unverified.map((it, i) => (
                          <li key={i}>
                            <span>
                              <Inline text={it.text.replace(/^(Не проверил|Not checked|Not verified):\s*/i, '')} />
                            </span>
                            {it.note && (
                              <em>
                                <Inline text={it.note} />
                              </em>
                            )}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                  {(feed ? [] : z.more).map((b, i) => (
                    <details key={b.id} className={`more-row${markOf(b.id) ? ' is-fresh' : ''}`}>
                      <summary>
                        <i className="more-dot" />
                        {moreTitle(b, lang)}
                        {moreCount(b) != null && <span>{moreCount(b)}</span>}
                        <Icon name="right" size={14} stroke={2.2} />
                      </summary>
                      {shell(b, i, true)}
                    </details>
                  ))}
                  {!!touched?.length && (
                    <details className="more-row">
                      <summary>
                        <i className="more-dot" />
                        {t('Что задача трогала', 'Files this task touched')}
                        <span>{touched.length}</span>
                        <Icon name="right" size={14} stroke={2.2} />
                      </summary>
                      <BlockView block={{ type: 'files', id: 'touched', items: touched.map((x) => ({ path: x.path, change: x.kind })) } as Block} bubbleId={bubble.id} comments={mine} />
                    </details>
                  )}
                  {z.verified.length > 0 && (
                    <details className="more-row" data-block={z.unverified.length ? undefined : z.verified[0].blockId}>
                      <summary>
                        <i className="more-dot ok" />
                        {t('Проверено', 'Verified')}
                        <span>{z.verified.length}</span>
                        <Icon name="right" size={14} stroke={2.2} />
                      </summary>
                      <ul className="z-ok selectable">
                        {z.verified.map((it, i) => (
                          <li key={i}>
                            <span>
                              <Inline text={it.text} />
                            </span>
                            {it.note && (
                              <em>
                                <Inline text={it.note} />
                              </em>
                            )}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                  {/* убранное не шумит: одна строка, внутри — что именно убрано */}
                  {gone.length > 0 && (
                    <details className="more-row">
                      <summary>
                        <i className="more-dot" />
                        {t('Убрано', 'Removed')}
                        <span>{gone.length}</span>
                        <Icon name="right" size={14} stroke={2.2} />
                      </summary>
                      <div className="gone-list">
                        {gone.map((d) => (
                          <details key={`gone-${d.block.id}`} className="more-row">
                            <summary>
                              <i className="more-dot" />
                              {moreTitle(d.block, lang)}
                              <em className="more-when">{fmtWhen(d.at, lang)}</em>
                              <Icon name="right" size={14} stroke={2.2} />
                            </summary>
                            <section className={`block block-${d.block.type} block-gone`}>
                              <BlockView block={{ ...d.block, title: undefined } as Block} bubbleId={bubble.id} comments={mine} />
                            </section>
                          </details>
                        ))}
                      </div>
                    </details>
                  )}
                </div>
              )}

              {(chain.up.length > 0 || chain.next.length > 0) && (
                <section className="sheet-links sheet-chain">
                  <h3>{t('С чего началось и что дальше', 'How it started and what came next')}</h3>
                  <div>
                    {chain.up.map((o) => (
                      <span key={o.id} className="chain-step">
                        {linkChip(o)}
                        <i className="chain-arrow">→</i>
                      </span>
                    ))}
                    <span className="chain-here">{t('эта задача', 'this task')}</span>
                    {chain.next.map((o, n) => (
                      <span key={o.id} className="chain-step">
                        <i className="chain-arrow">{n === 0 ? '→' : '→'}</i>
                        {linkChip(o)}
                      </span>
                    ))}
                  </div>
                </section>
              )}

              <StepNav bubble={bubble} />
              {rest.length > 0 && (
                <section className="sheet-links">
                  <h3>{chain.up.length + chain.next.length > 0 ? t('Ещё связано', 'Also linked') : t('Связано', 'Related')}</h3>
                  <div>
                    {rest.map((l) =>
                      linkChip(
                        l.other,
                        l.kind === 'part'
                          ? l.out
                            ? t('часть', 'part of')
                            : t('включает', 'includes')
                          : l.kind === 'depends'
                            ? l.out
                              ? t('ждёт', 'waits for')
                              : t('его ждёт', 'awaited by')
                            : l.kind === 'continues'
                              ? l.out
                                ? t('выросло из', 'grew from')
                                : t('дальше', 'next')
                              : t('рядом', 'related'),
                        !!(l.guess || l.disputed),
                      ),
                    )}
                  </div>
                  {links
                    .filter((l) => l.guess || l.disputed)
                    .map((l) => (
                      <div key={`q-${l.from}-${l.to}`} className={`guess-ask${l.disputed ? ' disputed' : ''}`}>
                        <span>
                          <b>?</b>
                          {l.disputed
                            ? t(`Ты сказал, что связь с «${l.other.title}» неверная. Уберу или поправлю.`, `You said the link to “${l.other.title}” is wrong. I will fix it.`)
                            : t(`Связь с «${l.other.title}» я додумал сам. Верно?`, `I guessed the link to “${l.other.title}”. Right?`)}
                        </span>
                        {!l.disputed && (
                          <span className="guess-btns">
                            <button onClick={() => void actions.guess({ kind: 'link', from: l.from, to: l.to, ok: true })}>{t('Да, верно', 'Yes')}</button>
                            <button onClick={() => void actions.guess({ kind: 'link', from: l.from, to: l.to, ok: false })}>{t('Нет', 'No')}</button>
                          </span>
                        )}
                      </div>
                    ))}
                </section>
              )}

            </div>
          </div>
          {wide && talk}
          </div>
          {/* выделил слова — «Спросить» или «Цитировать» (пузырь ask-selected); пока за флагом */}
          {tryOn('ask-selected') && (
            <SelectAsk
              root={sheetRef}
              onAsk={(quote, blockId) => setTarget({ blockId, quote, label: blockId ? partLabel(report, blockId, lang) : '' })}
              onQuote={(quote) => window.dispatchEvent(new CustomEvent(QUOTE_EVENT, { detail: { bubbleId: bubble.id, text: quote } }))}
            />
          )}
        </motion.article>
      </div>
    </ReportVideos.Provider>
  );
}

/** Лента: первые n карточек лежат одной строкой с их числом, остальные — как есть. */
function tuck(feed: FeedCard[], n: number, label: string, card: (c: FeedCard, k: number) => React.ReactNode) {
  const cards = feed.map(card);
  if (!n) return cards;
  return [
    <details key="old" className="feed-old">
      <summary>
        {label} <em>{n}</em>
        <Icon name="right" size={14} stroke={2.2} />
      </summary>
      <div className="feed-old-body">{cards.slice(0, n)}</div>
    </details>,
    ...cards.slice(n),
  ];
}

function useWide() {
  const q = '(min-width: 1000px)';
  const [wide, setWide] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setWide(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return wide;
}

/** Часть «Твой ход»: чей сейчас ход и что именно нужно. Кнопок здесь нет — ответить и принять можно справа, в одном месте. */
function TurnStrip({ bubble, turn, openQs }: { bubble: Bubble; turn: boolean; openQs: { id: string; question: string; blockId: string }[] }) {
  const lang = useStore((s) => s.settings.lang);
  const graph = useStore((s) => s.data.graph);
  const reports = useStore((s) => s.data.reports);
  const comments = useStore((s) => s.data.comments);
  // Что сказать — общая чистая функция (turnCardOf в lib.ts): её же проверяет стресс-тест статусов (пузырь bubble-stress)
  const card = useMemo(() => (graph ? turnCardOf(graph, reports, comments, bubble, { turn, openQs, lang }) : null), [graph, reports, comments, bubble, turn, openQs, lang]);
  if (!card) return null;
  const { tone, title, text } = card;
  return (
    // своя задача ждёт твоего дела — карточка в тон красной плашки (в узком окне, где разговор ниже); тон для проверок прежний
    <div className={`turn turn-${tone}${tone === 'you' && bubble.status === 'blocked' && bubble.needs && !openQs.length ? ' turn-act' : ''}`}>
      <div>
        <b>
          <Inline text={title} />
        </b>
        <span className="selectable">{text}</span>
      </div>
    </div>
  );
}

const EVENT_RU: Record<string, string> = { idea: 'идея', new: 'новая', working: 'в работе', waiting: 'ждёт тебя', done: 'готово', blocked: 'нужно твоё действие' };
const EVENT_EN: Record<string, string> = { idea: 'idea', new: 'new', working: 'in progress', waiting: 'waiting for you', done: 'done', blocked: 'needs your action' };

/**
 * Правая колонка — единственное место, где пользователь отвечает и пишет.
 * Сверху разговор по заходам: слова пользователя → что сделал Claude → что изменилось. Служебные записи спрятаны.
 * Снизу — карточка «твой ход» с вариантами ответа и одно поле ввода.
 */
function Talk({
  bubble,
  report,
  comments,
  rounds,
  turn,
  seenBefore,
  toBlock,
  focus,
  onFocus,
  onHover,
  inline,
  target,
  setTarget,
  accept,
  caveat,
  caveats,
  tryIt,
  line,
}: {
  bubble: Bubble;
  report: Report | undefined;
  comments: Comment[];
  rounds: Round[];
  turn: boolean;
  seenBefore: number;
  toBlock: (id: string) => void;
  /** Заход, который сейчас подсвечен в отчёте слева. */
  focus: number | null;
  onFocus: (n: number | null) => void;
  /** Навёл на своё сообщение: какие части отчёта на него отвечают (null — убрал мышь). */
  onHover: (ids: string[] | null) => void;
  inline: boolean;
  target: Target;
  setTarget: (t: Target) => void;
  accept: () => void;
  /** Первое непроверенное и сколько их всего: стоят у кнопки «Принять», чтобы было видно, на что соглашаешься. */
  caveat?: { text: string; blockId: string };
  caveats: number;
  /** Один шаг «проверь сам за минуту». */
  tryIt?: string;
  /** Чей ход и что делается сейчас — та же строка, что под пузырём на графе. */
  line?: TurnLine | null;
}) {
  const t = useT();
  const graph = useStore((s) => s.data.graph)!;
  const lang = useStore((s) => s.settings.lang);
  const shot = useStore((s) => s.shot);
  const awake = useStore((s) => !!s.data.watch?.alive);
  const bubbles = useStore((s) => s.data.graph?.bubbles);
  const feed = useRef<HTMLDivElement>(null);
  // служебные записи раскрыты или нет — пузырь помнит (remember-open)
  const [svc, setSvc] = useDraft(`open:svc:${bubble.id}`, false);
  const [busy, setBusy] = useState<string | null>(null);
  const qs = useMemo(() => new Map(questionsOf(report).map((q) => [q.id, q.question])), [report]);
  const L = lang === 'ru' ? 0 : 1;
  const blockLabel = (id: string) => partLabel(report, id, lang);
  const isNew = (r: Round) => seenBefore > 0 && (+new Date(r.at) > seenBefore || r.replies.some((c) => +new Date(c.at) > seenBefore));
  const firstNew = rounds.findIndex(isNew);
  const events = useMemo(() => {
    const S = lang === 'ru' ? EVENT_RU : EVENT_EN;
    const out: { at: string; text: string; note?: string }[] = [];
    for (const e of bubble.history ?? []) {
      const who = e.by === 'user' ? t('Ты', 'You') : 'Claude';
      let text: string | null = null;
      if (e.type === 'created') text = t('Пузырь появился', 'Bubble created');
      else if (e.type === 'status') text = `${who}: ${S[e.from ?? 'new']} → ${S[e.to ?? 'new']}`;
      else if (e.type === 'archived') text = e.by === 'user' ? t('Ты принял — пузырь ушёл на Изнанку', 'You accepted it — moved to the Underside') : t('Claude убрал на Изнанку', 'Claude moved it to the Underside');
      else if (e.type === 'restored') text = `${who}: ${t('вернул с Изнанки', 'brought back from the Underside')}`;
      else if (e.type === 'report') text = t('Отчёт обновлён', 'Report updated');
      else if (e.type === 'note') text = '';
      if (text !== null) out.push({ at: e.at, text, note: e.note });
    }
    // прежние ответы Claude в «Разговоре» (до пузыря one-answer-place): теперь ответ только в отчёте, а старые не пропадают — лежат здесь
    for (const c of comments) if (c.author === 'claude') out.push({ at: c.at, text: t('Ответ Claude в разговоре', "Claude's reply in the conversation"), note: c.text });
    return out.sort((a, b) => +new Date(a.at) - +new Date(b.at));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bubble.history, comments, lang]);

  // открытые вопросы: варианты ответа стоят здесь, а не в теле отчёта
  // вопрос, который ты обошёл (написал, не ответив), уходит из-под поля ввода; снятый Claude — тоже
  // одна мерка с графом, списком и командами (openQsOf): без ответа, не сняты, не обойдены и не отложены Claude
  const messages = useStore((s) => s.data.messages);
  const qsNow = useMemo(() => openQsOf(report ?? undefined, comments, bubble.id, messages), [report, comments, bubble.id, messages]);
  const open = useMemo(
    () => (bubble.archived ? [] : qsNow.shown.map((q) => ({ id: q.id, blockId: q.blockId, question: q.question, hint: q.kept ? t(`Ещё нужен: ${q.kept.why}`, `Still needed: ${q.kept.why}`) : q.hint, options: q.options }))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [qsNow, bubble.archived, lang],
  );
  // «ответ пока не нужен» (later): вопрос виден тихо, без кнопок — над ним не стоит «следующая в очереди» с кнопками ответа (пузырь logic-audit-3)
  const laterQs = bubble.archived ? [] : qsNow.later;
  // «Поправить»: какой вопрос ждёт текста «что поменять» — помнит пузырь, как черновик
  const [fixing, setFixing] = useDraft(fixOpenKey(bubble.id), '');
  const answer = async (q: { id: string; blockId: string }, text: string) => {
    setBusy(q.id);
    try {
      await actions.comment(bubble.id, text, { blockId: q.blockId, answerTo: q.id });
      if (fixing === q.id) setFixing('');
    } finally {
      setBusy(null);
    }
  };
  // «нужно от тебя» не встаёт над полем ввода, если это и есть вопрос, который Claude снял, отложил или который ты обошёл.
  // Старый снятый вопрос про другое плашку не прячет: раньше любой такой вопрос в отчёте убирал «ждёт тебя» насовсем (пузырь logic-audit-3)
  const quiet = useMemo(() => {
    // задача отложена до срока: над полем ввода не просить ни действия, ни ответа (пузырь later-quiet)
    if (asleep(bubble)) return true;
    return needsGone(bubble, report ?? undefined, qsNow);
  }, [report, qsNow, bubble]);
  // Написанное в поле — обычное сообщение, а не ответ на вопрос: раньше при одном открытом вопросе всё написанное
  // записывалось ответом, и Claude задавал вопрос заново по кругу (журнал проекта, 07.12.2026). Ответ — кнопкой или «Свой ответ».
  const auto: Target = null;
  const [noAuto, setNoAuto] = useState(false);
  const eff = target ?? (noAuto ? null : auto);

  useEffect(() => {
    const el = feed.current;
    if (!el) return;
    const mark = el.querySelector('.talk-new');
    if (mark) el.scrollTop = Math.max(0, (mark as HTMLElement).offsetTop - 12);
    else el.scrollTop = el.scrollHeight;
  }, [rounds.length, svc]);

  // написал в готовом пузыре — вопрос «Принимаешь?» уступает место строке «Ты ответил», пока Claude не ответит
  const done = bubble.status === 'done' && !bubble.archived && !turn;
  const idea = bubble.status === 'idea' && !bubble.archived;
  // Карточку хода можно свернуть крестиком в маленький значок (решение 287). Ключ — то, что в ней стоит:
  // пришёл новый вопрос или пузырь стал «готово» — карточка снова раскрыта.
  const moveKey = `${bubble.id}|${open.map((q) => q.id).join(',')}|${done ? 'd' : ''}${idea ? 'i' : ''}${turn ? 't' : ''}`;
  const [tucked, setTucked] = useDraft(`tuck:${moveKey}`, false);
  const tuckLabel = open.length > 1 ? t(`Вопросов: ${open.length}`, `${open.length} questions`) : open.length ? t('Вопрос к тебе', 'A question for you') : done ? t('Принять?', 'Accept?') : idea ? t('Берём?', 'Take it?') : t('Ты ответил', 'You answered');

  return (
    <aside className={`sheet-talk${inline ? ' inline' : ''}`}>
      <header>
        <Icon name="talk" size={17} />
        <b>{t('Разговор', 'Conversation')}</b>
      </header>
      <div className="talk-feed scroll" ref={feed}>
        {rounds.map((r, i) => (
          <div key={r.n}>
            {i === firstNew && <div className="talk-new">{t('новое с твоего прошлого захода', 'new since you last looked')}</div>}
            <div className={`round${isNew(r) || i === rounds.length - 1 ? ' now' : ''}${focus === r.n ? ' picked' : ''}`}>
              <h5>{fmtWhen(r.at, lang)}</h5>
              {/* В «Разговоре» только его слова: ответ Claude — в отчёте, на своём месте (пузырь one-answer-place).
                  Навёл на сообщение — в отчёте светится ответ на него, нажал — отчёт подводит к нему. */}
              {r.said.map((sd) => {
                const ans = answerBlocks(report, r, sd);
                const go = ans.length ? () => toBlock(ans[0]) : undefined;
                return (
                  <div
                    key={sd.key}
                    className={`talk-bubble talk-user${ans.length ? ' has-ans' : ''}`}
                    onMouseEnter={ans.length ? () => onHover(ans) : undefined}
                    onMouseLeave={ans.length ? () => onHover(null) : undefined}
                    onClick={go && ((e) => !(e.target as HTMLElement).closest('a, button, .selectable-active') && !window.getSelection()?.toString() && go())}
                  >
                    <b className="talk-who">{t('Ты', 'You')}</b>
                    {sd.comment && (sd.comment.blockId || sd.comment.answerTo) && (
                      <button className="talk-ref" onClick={(e) => (e.stopPropagation(), sd.comment!.blockId && toBlock(sd.comment!.blockId))}>
                        {sd.comment.answerTo ? (qs.get(sd.comment.answerTo) ? `${t('ответ на', 'answer to')}: ${qs.get(sd.comment.answerTo)}` : t('ответ на вопрос', 'answer to a question')) : `${t('к части', 'on')}: ${blockLabel(sd.comment.blockId!)}`}
                      </button>
                    )}
                    {sd.comment?.quote && <q className="talk-quote">{sd.comment.quote}</q>}
                    {sd.text && <LongText text={sd.text} />}
                    {sd.comment?.files?.length ? <TalkFiles files={sd.comment.files} /> : null}
                    {ans.length > 0 ? (
                      <button className="talk-ans" onClick={(e) => (e.stopPropagation(), go!())} title={t('Ответ в отчёте — показать', 'The answer is in the report — show it')} aria-label={t('Показать ответ в отчёте', 'Show the answer in the report')}>
                        <Icon name={inline ? 'down' : 'left'} size={11} stroke={2.2} />
                      </button>
                    ) : (
                      sd.comment && !sd.comment.read && <span className="thread-meta">{awake ? t('Claude уже видит, ответ будет в отчёте', 'Claude already sees it, the answer will be in the report') : t('Claude увидит при следующем сообщении', 'Claude will see it with your next message')}</span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
        {rounds.length === 0 && <p className="talk-none">{t('Пока тихо.', 'Quiet so far.')}</p>}
        {events.length > 0 && (
          <button className="link talk-svc" onClick={() => setSvc((v) => !v)}>
            {t('Служебные записи', 'Service log')}, {events.length} {svc ? '‹' : '›'}
          </button>
        )}
        {svc &&
          events.map((e, i) => (
            <div key={i} className="talk-item talk-event">
              <span className="talk-dot" />
              <span className="talk-event-text">
                {e.text}
                {e.note && <em>{e.text ? ' — ' : ''}{e.note}</em>}
              </span>
              <time>{fmtTime(e.at)}</time>
            </div>
          ))}
      </div>

      {/* Задача в работе или ход за Claude: над полем чата видно, что делается прямо сейчас, а не пустое место
          (журнал проекта, 04.12.2026: «когда пузырёк в работе, над чатом ничего нет»). Кнопок нет — отвечать не на что. */}
      {!open.length && !done && !idea && line && (turn || bubble.status === 'working') && (
        <div className="move-wrap">
          <div className={`move-card is-work${line.live ? ' is-live' : ''}`}>
            <div className="move-q">
              <b>{turn ? (awake ? t('Ответ у Claude', 'Claude has your answer') : t('Чат молчит', 'The chat is idle')) : line.live ? t('Claude работает', 'Claude is working') : t('В работе', 'In progress')}</b>
              <span className="selectable">
                <Inline text={line.text} />
              </span>
            </div>
          </div>
        </div>
      )}
      {/* Ждёт тебя без кнопок: что от тебя нужно — тоже над чатом, как вопрос
          (журнал проекта, 04.12.2026: «почему здесь предупреждение? Ну над чатом же должно быть»). */}
      {!open.length && !bubble.archived && !quiet && !done && !idea && !turn && bubble.status === 'waiting' && bubble.needs && (
        <div className="move-wrap">
          <div className="move-card ask">
            <div className="move-q">
              <b className="selectable">
                <Inline text={bubble.needs} />
              </b>
              <span>{t('Ответь здесь, в чате, — Claude продолжит.', 'Answer here in the chat and Claude carries on.')}</span>
            </div>
          </div>
        </div>
      )}
      {/* Нужно твоё действие — своя красная плашка, сестра оранжевой с вопросом (решение 350). Снятый или обойдённый вопрос
          её не прячет — дело от этого не сделано; на Изнанке её нет (снимок из studio.example, 13.12.2026: пузырь красный, над полем пусто,
          «а ты че красный пузырь, тебе че надо?»). Прячет только срок «отложено». */}
      {!open.length && !bubble.archived && !asleep(bubble) && !done && !idea && !turn && bubble.status === 'blocked' && bubble.needs && (
        <ActionPlate
          needs={bubble.needs}
          busy={busy === 'did'}
          onPress={(text) => {
            setBusy('did');
            void actions.comment(bubble.id, text, { quote: bubble.needs }).finally(() => setBusy(null));
          }}
        />
      )}
      {/* Вопрос, ответ на который пока не нужен (later): тихо, без кнопок — Claude сам вернётся к нему (пузырь logic-audit-3) */}
      {laterQs.length > 0 && !open.length && !done && !idea && !turn && bubble.status !== 'working' && !asleep(bubble) && (
        <div className="move-wrap">
          <div className="move-card is-later">
            <div className="move-q">
              <em className="move-later-tag">{t('Вопрос на потом', 'A question for later')}</em>
              {laterQs.map((q) => (
                <span key={q.id} className="selectable">
                  <Inline text={q.question} />
                  {q.later?.why ? ` (${t('ответ пока не нужен', 'no answer needed yet')}: ${q.later.why})` : ''}
                </span>
              ))}
            </div>
          </div>
        </div>
      )}
      {(open.length > 0 || done || idea || turn) && tucked && (
        <button className={`move-tucked${open.length ? ' ask' : done ? ' ok' : ''}`} onClick={() => setTucked(false)} title={t('Показать снова', 'Show again')}>
          <span className="move-tucked-dot">{open.length ? '?' : done ? <Icon name="check" size={11} stroke={3} /> : idea ? '•' : '✓'}</span>
          {tuckLabel}
          <Icon name="up" size={13} stroke={2} />
        </button>
      )}
      {(open.length > 0 || done || idea) && !tucked && (
        <div className="move-wrap">
        <button className="move-close" onClick={() => setTucked(true)} title={t('Свернуть в значок', 'Tuck away')} aria-label={t('Свернуть', 'Tuck away')}>
          <Icon name="close" size={11} stroke={2.4} />
        </button>
        <div className={`move-card scroll${open.length ? ' ask' : done ? ' ok' : ''}`}>
          {open.length > 1 && <span className="move-count">{t(`Вопросов: ${open.length} — листай вниз`, `${open.length} questions — scroll down`)}</span>}
          {open.map((q) => (
            <div key={q.id} className="move-q">
              <b className="selectable">
                <Inline text={q.question} />
              </b>
              {q.hint && <span className="selectable">{q.hint}</span>}
              {q.options && (
                <div className="move-options">
                  {q.options.map((o) => {
                    // Вариант-ссылка на пузырь живёт вместе с ним: если тот уже принят или снят, вариант гаснет.
                    const live = liveItem(o, bubbles);
                    const label = live ? /^\[([^\]]+)\]/.exec(o.trim())![1] : o;
                    if (live?.archived)
                      return (
                        <span key={o} className="b-needs-gone" title={liveNote(live, lang)}>
                          <s>{label}</s>
                        </span>
                      );
                    // «Поправить» голым словом Claude ничего не говорит: сначала поле «что поменять» (пузырь logic-audit-3)
                    const fix = isFixOption(label);
                    return (
                      <button key={o} className={fix && fixing === q.id ? 'on' : undefined} disabled={busy === q.id} aria-expanded={fix ? fixing === q.id : undefined} onClick={() => (fix ? setFixing(fixing === q.id ? '' : q.id) : void answer(q, label))}>
                        {label}
                      </button>
                    );
                  })}
                </div>
              )}
              {fixing === q.id && (() => {
                const label = (q.options ?? []).map((o) => /^\[([^\]]+)\]/.exec(o.trim())?.[1] ?? o).find(isFixOption);
                return label ? <FixField key={q.id} bubbleId={bubble.id} qid={q.id} busy={busy === q.id} onSend={(text) => answer(q, `${label}: ${text}`)} onClose={() => setFixing('')} /> : null;
              })()}
            </div>
          ))}

          {done && open.length === 0 && (
            <div className="move-q">
              <b>{t('Готово. Принимаешь?', 'Done. Accept it?')}</b>
              {caveat && (
                <button className="move-nv" onClick={() => toBlock(caveat.blockId)} title={t('Показать в отчёте', 'Show in the report')}>
                  <em>
                    {t('Не проверено', 'Not verified')}
                    {caveats > 1 ? `, ${caveats}` : ''}
                  </em>
                  <span>
                    <Inline text={caveat.text.replace(/^(Не проверил|Not checked|Not verified):\s*/i, '')} />
                  </span>
                </button>
              )}
              {tryIt && (
                <p className="move-try selectable">
                  <em>{t('Проверь сам за минуту', 'Check it yourself in a minute')}</em>
                  <span>
                    <Inline text={tryIt} />
                  </span>
                </p>
              )}
              <div className="move-options is-accept">
                {/* шаг цели принимается вместе с целью (решение 277) */}
                {bubble.goal && graph.bubbles.some((x) => x.id === bubble.goal && !x.archived) ? (
                  <span className="move-later">{t('Примется вместе с целью', 'Accepted with its goal')}</span>
                ) : (
                  <button className="primary" onClick={accept} title={stepsOf(graph.bubbles, bubble.id).length ? t(`Цель и её ${stepsOf(graph.bubbles, bubble.id).filter((x) => !x.archived).length} шагов уйдут на Изнанку вместе`, 'The goal and its steps move to the Underside together') : undefined}>
                    <Icon name="check" size={15} stroke={2.4} />
                    {stepsOf(graph.bubbles, bubble.id).length ? t('Принять всё', 'Accept all') : t('Принять', 'Accept')}
                  </button>
                )}
                <button onClick={() => void actions.sendBack(bubble.id, '', 'отчёта')} title={t('Не готово — Claude сам поймёт, что не так, и доделает', 'Not done — Claude works out what is wrong and continues')}>
                  {t('Доделать', 'Send back')}
                </button>
              </div>
            </div>
          )}
          {idea && (
            <div className="move-q">
              <b>{t('Это идея. Берём в работу?', 'An idea. Take it?')}</b>
              <div className="move-options">
                <button className="primary" onClick={() => void actions.status(bubble.id, 'new', 'Взято из идей')}>{t('Берём', 'Take it')}</button>
                <button onClick={() => void actions.cancel(bubble.id, 'идея снята').then(() => actions.close())}>{t('Снять', 'Drop')}</button>
              </div>
            </div>
          )}
        </div>
        </div>
      )}
      <Composer
        bubbleId={bubble.id}
        compact
        target={eff}
        onClearTarget={() => {
          if (target) setTarget(null);
          else setNoAuto(true);
        }}
        onSent={() => setTarget(null)}
        placeholder={eff?.answerTo ? t('Свой ответ…', 'Your own answer…') : t('Написать Claude…', 'Write to Claude…')}
      />
    </aside>
  );
}

function Pop({ children, onClose, align = 'right' }: { children: React.ReactNode; onClose: () => void; align?: 'left' | 'right' }) {
  useEffect(() => {
    const off = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest('.pop')) onClose();
    };
    const t = window.setTimeout(() => window.addEventListener('pointerdown', off), 0);
    return () => {
      clearTimeout(t);
      window.removeEventListener('pointerdown', off);
    };
  }, [onClose]);
  return (
    <motion.div
      className={`pop glass pop-${align}`}
      initial={{ opacity: 0, scale: 0.9, y: -6 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.94, y: -4, transition: { duration: 0.12 } }}
      transition={{ type: 'spring', stiffness: 480, damping: 32 }}
      onClick={onClose}
    >
      {children}
    </motion.div>
  );
}

function BlockShell({
  block,
  index,
  bubbleId,
  comments,
  mark,
  dim,
  layers,
  kids = [],
  markOf,
  roundOf,
  onRound,
}: {
  block: Block;
  index: number;
  bubbleId: string;
  comments: Comment[];
  /** Часть новая или поправлена — с прошлого захода пользователя или в заходе, выбранном справа. */
  mark?: Mark;
  /** Идёт показ нового, а эта часть старая: она отступает на второй план. */
  dim?: boolean;
  layers?: boolean;
  /** Сноски под этой частью. */
  kids?: Block[];
  markOf?: (id: string) => Mark | undefined;
  roundOf?: (id: string) => number | undefined;
  onRound?: (n: number) => void;
}) {
  const t = useT();
  const lang = useStore((s) => s.settings.lang);
  const shot = useStore((s) => s.shot);
  const [was, setWas] = useState(false);
  // Новое вспыхивает один раз — в тот момент, когда до него долистали.
  const ref = useRef<HTMLElement>(null);
  const [lit, setLit] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!mark || !el || lit) return;
    const io = new IntersectionObserver(
      (es) => {
        if (es.some((e) => e.isIntersecting)) {
          setLit(true);
          io.disconnect();
        }
      },
      { threshold: 0.35 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [mark, lit]);
  const roundN = roundOf?.(block.id);
  return (
    <motion.section
      ref={ref}
      className={`block block-${block.type}${mark ? ` is-mark is-${mark}` : ''}${dim ? ' dim' : ''}${lit ? ' lit' : ''}`}
      data-block={block.id}
      initial={shot ? false : { opacity: 0, y: 18 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ type: 'spring', stiffness: 240, damping: 30, delay: 0.12 + Math.min(index, 6) * 0.05 }}
    >
      {/* тихих подписей «дописано в заходе N» больше нет: они шумели. Метка есть, только когда показывается новое. */}
      {(mark || block.prev) && (
        <div className="block-layer">
          {mark ? (
            <span className="mark-tag">{mark === 'new' ? t('новое', 'new') : t('поправлено', 'edited')}</span>
          ) : roundN ? (
            <button className="layer-note" onClick={() => onRound?.(roundN)} title={t('Показать всё, что добавилось в этом заходе', 'Show everything this round added')}>
              {t('дописано в заходе', 'added in round')} {roundN}
            </button>
          ) : (
            <span className="layer-note">{t('поправлено', 'edited')}</span>
          )}
          {block.prev && (
            <button className="layer-was" onClick={() => setWas((v) => !v)}>
              {was ? t('скрыть, как было', 'hide the old version') : t('как было', 'how it was')}
            </button>
          )}
        </div>
      )}
      {block.title && <h3>{block.title}</h3>}
      {/* одна испорченная часть не роняет весь отчёт */}
      <Boundary resetKey={block.changedAt} fallback={() => <p className="block-broken">{t('Эта часть не показывается: в её данных ошибка.', 'This part cannot be shown: its data are damaged.')}</p>}>
        <BlockView block={block} bubbleId={bubbleId} comments={comments} />
      </Boundary>
      {was && block.prev && (
        <div className="block-was">
          <span>
            {t('Так было до', 'It was like this until')} {fmtWhen(block.prev.at, lang)}
          </span>
          <BlockView block={{ ...block.prev.block, title: undefined } as Block} bubbleId={bubbleId} comments={comments} />
        </div>
      )}
      {/* Сноски: пояснение по просьбе пользователя встаёт под той частью, о которой он спросил. Саму часть не трогаем. */}
      {kids.length > 0 && (
        <div className="addenda">
          {kids.map((k) => {
            const km = markOf?.(k.id);
            const rn = roundOf?.(k.id);
            return (
              <div key={k.id} className={`addendum${km ? ' is-mark' : ''}${layers && !km ? ' dim' : ''}`} data-block={k.id}>
                <div className="addendum-head">
                  <b>{t('Дополнение', 'Addition')}</b>
                  {km && <span className="mark-tag">{km === 'new' ? t('новое', 'new') : t('поправлено', 'edited')}</span>}
                  <span>
                    {rn ? `${t('заход', 'round')} ${rn}, ` : ''}
                    {fmtWhen(k.addedAt ?? k.changedAt ?? '', lang)}
                  </span>
                </div>
                {k.ask && (
                  <p className="addendum-ask selectable">
                    {t('Ты сказал:', 'You said:')} «{k.ask}»
                  </p>
                )}
                {k.title && <h4>{k.title}</h4>}
                <BlockView block={k} bubbleId={bubbleId} comments={comments} />
              </div>
            );
          })}
        </div>
      )}
      {/* Кнопки «написать про эту часть» в заголовке нет (07.12.2026, пользователь: «бери эту кнопку… она нам не нужна»): она вылезала
          поверх стрелки сворачивания. Про часть пишут в поле справа или выделив её текст. */}
    </motion.section>
  );
}

/**
 * Файлы, прикреплённые к комментарию: картинка — миниатюрой, другое — значком с именем. Щелчок открывает файл.
 * Кадр с пометками — одна картинка: нажал — раскрылась на весь экран, стрелка вбок показывает тот же кадр чистым.
 */
export function TalkFiles({ files }: { files: string[] }) {
  const t = useT();
  const { pairs, rest } = useMemo(() => markedPairs(files), [files]);
  const [open, setOpen] = useState<{ pair: number; i: number } | null>(null);
  const cur = open && pairs[open.pair];
  return (
    <div className="talk-files">
      {pairs.map((p, k) => (
        <button key={p.marked} type="button" className="talk-file is-image is-marked" onClick={(e) => (e.stopPropagation(), setOpen({ pair: k, i: 0 }))} title={t('Кадр с пометками — раскрыть', 'The marked frame — open')} aria-label={t('Раскрыть кадр с пометками', 'Open the marked frame')}>
          <img src={media(p.marked)} alt="" loading="lazy" draggable={false} />
        </button>
      ))}
      {cur && (
        <MarkPlace.Provider value={null}>
          <Lightbox items={[{ src: cur.marked, caption: t('С пометками', 'Marked') }, { src: cur.clean, caption: t('Чистый кадр', 'Clean frame') }]} index={open.i} onIndex={(i) => setOpen(i == null ? null : { pair: open.pair, i })} />
        </MarkPlace.Provider>
      )}
      {rest.map((f) => {
        const name = f.split('/').pop() ?? f;
        return (
          <a key={f} className={`talk-file${isImageName(f) ? ' is-image' : ''}`} href={media(f)} target="_blank" rel="noreferrer" title={name}>
            {isImageName(f) ? (
              <img src={media(f)} alt={name} loading="lazy" draggable={false} />
            ) : (
              <>
                <Icon name="file" size={15} />
                <span>{name}</span>
              </>
            )}
          </a>
        );
      })}
    </div>
  );
}

type Attach = { key: string; name: string; image: boolean; preview?: string; path?: string; error?: string };

export function Composer({
  bubbleId,
  blockId,
  placeholder,
  autoFocus,
  compact,
  onSent,
  target,
  onClearTarget,
}: {
  bubbleId: string;
  blockId?: string;
  placeholder: string;
  autoFocus?: boolean;
  compact?: boolean;
  onSent?: () => void;
  target?: Target;
  onClearTarget?: () => void;
}) {
  const t = useT();
  // черновик разговора в этом пузыре (решение 242): закрыл пузырь, вернулся, перезагрузил — написанное на месте
  const [text, setText] = useDraft(`talk:${bubbleId}`, '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Файлы к комментарию (решение 21A): загружаются сразу, как только их бросили, вставили или выбрали скрепкой; уходят вместе с текстом.
  // и прикреплённые файлы тоже; недогруженные к прошлому разу не возвращаем — их уже нет
  const [files, setFiles] = useDraft<Attach[]>(`talk-files:${bubbleId}`, []);
  useEffect(() => {
    setFiles((fs) => fs.filter((f) => f.path || f.error).map((f) => ({ ...f, preview: undefined })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bubbleId]);
  const [over, setOver] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus]);
  // Текст не влез в одну строку рядом с кнопками — поле встаёт во всю ширину, кнопки уходят строкой ниже.
  // Иначе текст тянется узким столбиком, прокрутка торчит посередине, а над кнопками пусто.
  // Считаем по ширине самого текста, а не по высоте поля: так вид не скачет туда-обратно на границе.
  const box = useRef<HTMLDivElement>(null);
  const [tall, setTall] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    const host = box.current;
    if (!el || !host) return;
    const fits = () => {
      if (!text) return true;
      if (text.includes('\n')) return false;
      const cs = getComputedStyle(el);
      const ctx = (measure.canvas ??= document.createElement('canvas')).getContext('2d');
      if (!ctx) return true;
      ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      let room = host.clientWidth - 22;
      host.querySelectorAll<HTMLElement>(':scope > button').forEach((b) => (room -= b.offsetWidth + 8));
      return ctx.measureText(text).width <= room - 4;
    };
    const check = () => setTall(!fits());
    check();
    const ro = new ResizeObserver(check);
    ro.observe(host);
    return () => ro.disconnect();
  }, [text]);
  // превью до загрузки — адрес на сам файл в памяти браузера; ушёл с поля — освобождаем
  const previews = useRef<string[]>([]);
  useEffect(() => () => previews.current.forEach((u) => URL.revokeObjectURL(u)), []);
  // выбрали часть отчёта — курсор сразу в поле
  const tkey = target ? `${target.blockId ?? ''}:${target.answerTo ?? ''}:${target.quote ?? ''}` : '';
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (tkey && !target?.answerTo) ref.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tkey]);
  // «Цитировать» в полоске над выделенными словами: цитата встаёт в поле, дальше человек пишет сам
  useEffect(() => {
    const onQuote = (e: Event) => {
      const d = (e as CustomEvent<{ bubbleId: string; text: string }>).detail;
      if (!d || d.bubbleId !== bubbleId) return;
      setText((v) => `${v.trim() ? `${v.replace(/\s*$/, '')}\n` : ''}«${d.text}» `);
      window.setTimeout(() => {
        const el = ref.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }, 0);
    };
    window.addEventListener(QUOTE_EVENT, onQuote);
    return () => window.removeEventListener(QUOTE_EVENT, onQuote);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bubbleId]);
  const attach = (list: File[]) => {
    for (const file of list.slice(0, 10)) {
      const key = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      // картинка из буфера обмена приходит безымянной («image.png») — даём ей имя со временем
      const stamp = new Date().toTimeString().slice(0, 8).replace(/:/g, '-');
      const name = !file.name || /^image\.(png|jpe?g|gif|webp)$/i.test(file.name) ? `${t('вставка', 'pasted')}-${stamp}.${(file.type.split('/')[1] || 'png').replace('jpeg', 'jpg')}` : file.name;
      const image = file.type.startsWith('image/') || isImageName(name);
      const preview = image ? URL.createObjectURL(file) : undefined;
      if (preview) previews.current.push(preview);
      setFiles((fs) => [...fs, { key, name, image, preview }]);
      upload(bubbleId, file, name).then(
        (r) => setFiles((fs) => fs.map((f) => (f.key === key ? { ...f, path: r.path, name: r.name } : f))),
        (e) => setFiles((fs) => fs.map((f) => (f.key === key ? { ...f, error: (e as Error).message } : f))),
      );
    }
  };
  const loading = files.some((f) => !f.path && !f.error);
  const ready = files.filter((f) => f.path).map((f) => f.path!);
  const send = async () => {
    if ((!text.trim() && !ready.length) || busy || loading) return;
    setBusy(true);
    setError(null);
    // Поле очищается сразу, в момент отправки, а не когда сервер ответил: иначе слова, набранные следом,
    // стирались вместе с отправленными (обзор 30.11). Не ушло — текст и файлы возвращаются в поле.
    const sentText = text;
    const sentFiles = files;
    setText('');
    setFiles([]);
    try {
      await actions.comment(bubbleId, sentText.trim(), { blockId: target?.blockId ?? blockId, answerTo: target?.answerTo, ...(target?.quote ? { quote: target.quote } : {}), ...(ready.length ? { files: ready } : {}) });
      onSent?.();
    } catch (e) {
      setText((now) => (now ? `${sentText}\n${now}` : sentText));
      setFiles((now) => [...sentFiles, ...now]);
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes('Files');
  return (
    <div
      ref={box}
      className={`composer${compact ? ' compact' : ''}${tall ? ' is-tall' : ''}${target ? ' has-target' : ''}${files.length ? ' has-files' : ''}${over ? ' is-over' : ''}`}
      onDragOver={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        if (!over) setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        setOver(false);
        attach(Array.from(e.dataTransfer.files));
        ref.current?.focus();
      }}
    >
      {target && (
        <span className="composer-target">
          {target.answerTo ? target.label : target.label ? `${t('к части', 'on')}: ${target.label}` : t('про слова', 'about the words')}
          <button onClick={onClearTarget} aria-label={t('Убрать пометку', 'Remove the tag')}>
            ×
          </button>
        </span>
      )}
      {target?.quote && <q className="composer-quote">{target.quote}</q>}
      {files.length > 0 && (
        <div className="composer-files">
          {files.map((f) => (
            <span key={f.key} className={`composer-file${f.image ? ' is-image' : ''}${!f.path && !f.error ? ' is-loading' : ''}${f.error ? ' is-error' : ''}`} title={f.error ? `${f.name}: ${f.error}` : f.name}>
              {f.image && (f.preview || f.path) ? <img src={f.preview ?? media(f.path!)} alt="" draggable={false} /> : <Icon name="file" size={14} />}
              {!f.image && <em>{f.name}</em>}
              <button type="button" onClick={() => setFiles((fs) => fs.filter((x) => x.key !== f.key))} aria-label={t('Убрать файл', 'Remove the file')}>
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      <textarea
        ref={ref}
        value={text}
        rows={compact ? 1 : 2}
        placeholder={placeholder}
        onChange={(e) => setText(e.target.value)}
        onPaste={(e) => {
          // ⌘V с картинкой или файлом из Finder — прикрепляем; обычный текст вставляется как всегда
          const list = Array.from(e.clipboardData.files);
          if (!list.length) return;
          e.preventDefault();
          attach(list);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey || !e.shiftKey)) {
            e.preventDefault();
            void send();
          }
          e.stopPropagation();
        }}
      />
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          attach(Array.from(e.currentTarget.files ?? []));
          e.currentTarget.value = '';
          ref.current?.focus();
        }}
      />
      <button type="button" className="clip" onClick={() => picker.current?.click()} aria-label={t('Прикрепить файл', 'Attach a file')} title={t('Прикрепить файл — или перетащи на поле, или ⌘V', 'Attach a file — or drop it on the box, or ⌘V')}>
        <Icon name="clip" size={16} />
      </button>
      {/* голос: распознанный текст встаёт в поле, отправляет человек сам */}
      <MicButton
        keep={`talk:${bubbleId}`}
        field={() => ref.current}
        onText={(said) => {
          setText((v) => (v.trim() ? `${v.replace(/\s*$/, '')} ${said}` : said));
          ref.current?.focus();
        }}
      />
      <button onClick={() => void send()} disabled={(!text.trim() && !ready.length) || busy || loading} aria-label={t('Отправить', 'Send')}>
        <Icon name="up" size={17} stroke={2.4} />
      </button>
      {error && <span className="composer-error">{error}</span>}
    </div>
  );
}


/** Ответ на вопрос пользователя: его слова, мой ответ и подпись, о какой части отчёта шла речь. */
/**
 * Поле «что поменять» под вариантом «Поправить»: короткая строка, отправка — вариант и текст вместе («Поправить: …»).
 * Текст — черновиком (решение 242): закрыл пузырь, вернулся — он на месте. Пузырь logic-audit-3.
 */
function FixField({ bubbleId, qid, busy, onSend, onClose }: { bubbleId: string; qid: string; busy: boolean; onSend: (text: string) => Promise<void>; onClose: () => void }) {
  const t = useT();
  const [text, setText, clear] = useDraft(`fix:${bubbleId}:${qid}`, '');
  return (
    <form
      className="b-needs-form move-fix"
      onSubmit={(e) => {
        e.preventDefault();
        const v = text.trim();
        if (v) void onSend(v).then(clear, () => {});
      }}
    >
      <input autoFocus value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && onClose()} placeholder={t('Что поменять?', 'What to change?')} />
      <button type="submit" disabled={!text.trim() || busy} aria-label={t('Отправить', 'Send')}>
        <Icon name="up" size={15} stroke={2.4} />
      </button>
    </form>
  );
}

function AnswerCard({ a, mark, bubbleId, comments, lang, inFeed, onAbout }: { a: { block: Block; about?: Block }; mark?: Mark; bubbleId: string; comments: Comment[]; lang: 'ru' | 'en'; inFeed?: boolean; onAbout?: () => void }) {
  const ru = lang === 'ru';
  const about = a.about ? moreTitle(a.about, lang) : '';
  // Свежий ответ раскрыт целиком. Прочитанный длинный — первые строки и «читать дальше», чтобы не отодвигать сам отчёт.
  const long = a.block.type === 'text' && a.block.md.length > 360;
  const [open, setOpen] = useState(!!mark || !!inFeed);
  return (
    <section className={`answer-card${mark ? ' is-mark' : ''}${inFeed ? ' in-feed' : ''}`} data-block={a.block.id}>
      {/* В ленте шапка карточки захода показывает только слова, сказанные на экране; вопрос из чата там не стоит —
          поэтому в ленте вопрос показываем коротко прямо над ответом (пользователь: «я уже не помню, о чём мы говорили»). */}
      {inFeed && a.block.ask && (
        <p className="answer-ask in-feed selectable">
          <b>{ru ? 'Ты спросил:' : 'You asked:'}</b> «{a.block.ask}»
        </p>
      )}
      {!inFeed && (
        <>
          <div className="answer-head">
            <b>{ru ? 'Ты спросил' : 'You asked'}</b>
            {mark && <span className="mark-tag">{ru ? 'новое' : 'new'}</span>}
            <span>{fmtWhen(a.block.addedAt ?? a.block.changedAt ?? '', lang)}</span>
          </div>
          <p className="answer-ask selectable">{a.block.ask}</p>
        </>
      )}
      <div className={`answer-body${long && !open ? ' clamp' : ''}`}>
        <BlockView block={{ ...a.block, title: undefined } as Block} bubbleId={bubbleId} comments={comments} />
      </div>
      <div className="answer-foot">
      {long && (
        <button className="answer-toggle" onClick={() => setOpen((v) => !v)}>
          {open ? (ru ? 'Свернуть' : 'Show less') : ru ? 'Читать дальше' : 'Read on'}
        </button>
      )}
      {about &&
        (onAbout ? (
          // «на что это ответ»: нажал — отчёт подвёл к той части в прежней карточке
          <button className="answer-about is-link" onClick={onAbout}>
            <Icon name="up" size={12} stroke={2.4} />
            {ru ? `Это ответ про «${about}»` : `This answers “${about}”`}
          </button>
        ) : (
          <p className="answer-about">{ru ? `Это о части «${about}»` : `About the part “${about}”`}</p>
        ))}
      </div>
    </section>
  );
}

/**
 * Итог по шагам в отчёте цели (решения 255, 257, 277): кольцо прогресса, состояние автопилота и карточка на каждый шаг —
 * номер, название, одна строка «что вышло» (главная фраза отчёта шага, живьём) и кто его делает. Нажал — открылся шаг.
 */
function PlanStrip({ report, bubbleId, comments }: { report?: Report | null; bubbleId: string; comments: Comment[] }) {
  const t = useT();
  const [open, setOpen] = useDraft(`open:plan:${bubbleId}`, false);
  const plan = [...(report?.blocks ?? [])].reverse().find((b) => b.type === 'timeline' && /^(План|Plan)$/.test(b.title ?? '')) as Extract<Block, { type: 'timeline' }> | undefined;
  if (!plan || plan.items.length < 2) return null;
  const items = plan.items;
  const nowAt = items.findIndex((i) => i.state === 'now');
  const done = items.filter((i) => (i.state ?? 'done') === 'done').length;
  const cur = nowAt >= 0 ? nowAt : items.findIndex((i) => i.state === 'next');
  const label = cur < 0 ? t('Все шаги плана сделаны', 'All plan steps are done') : t(`Шаг ${cur + 1} из ${items.length}: `, `Step ${cur + 1} of ${items.length}: `);
  return (
    <div className={`plan-strip${open ? ' is-open' : ''}`}>
      <button className="plan-strip-head" onClick={() => setOpen(!open)} title={open ? t('Свернуть план', 'Collapse the plan') : t('Показать весь план', 'Show the whole plan')}>
        <span className="plan-strip-bar" aria-label={t(`Сделано ${done} из ${items.length}`, `${done} of ${items.length} done`)}>
          {items.map((it, k) => (
            <i key={k} className={`is-${it.state ?? 'done'}`} />
          ))}
        </span>
        <span className="plan-strip-now">
          {label}
          {cur >= 0 && <b>{items[cur].title}</b>}
        </span>
        <Icon name={open ? 'up' : 'down'} size={13} stroke={2.2} />
      </button>
      {open && (
        <div className="plan-strip-body">
          <BlockView block={{ ...plan, title: undefined } as Block} bubbleId={bubbleId} comments={comments} />
        </div>
      )}
    </div>
  );
}

function GoalSteps({ id }: { id: string }) {
  const t = useT();
  const all = useStore((s) => s.data.graph?.bubbles);
  const reports = useStore((s) => s.data.reports);
  const helpers = useStore((s) => s.data.helpers);
  const goal = (all ?? []).find((x) => x.id === id);
  const sorted = stepsOf(all ?? [], id);
  // хук — до раннего выхода: появились или пропали шаги у открытого пузыря — число хуков не меняется, отчёт не падает
  const [open, setOpen] = useDraft(`open:goal:${id}`, false);
  if (!sorted.length || !goal) return null;
  const done = sorted.filter((x) => x.status === 'done').length;
  const on = !!goal.autopilot?.on;
  const left = done < sorted.length;
  const next = sorted.find((x) => x.status !== 'done');
  const state = !left
    ? t('все шаги готовы — цель можно принять', 'all steps done — the goal can be accepted')
    : on
      ? t('автопилот идёт', 'autopilot running')
      : goal.autopilot?.at
        ? t('на паузе', 'paused')
        : t('не запущена', 'not started');
  const p = done / sorted.length;
  // свёрнуто по умолчанию (решение 280): строка прогресса и кружки шагов; развернул — короткие строки, что вышло
  // и помнит это для каждой цели (remember-open): зашёл снова — список такой же, как оставил
  const helperOf = (sid: string) => helpers?.find((h) => h.bubble === sid);
  return (
    <section className={`goal-steps${open ? ' is-open' : ''}`}>
      <header onClick={() => setOpen((v) => !v)} role="button" aria-expanded={open}>
        <svg className="gs-ring" width="34" height="34" viewBox="0 0 36 36" aria-hidden="true">
          <circle cx="18" cy="18" r="15" />
          <circle cx="18" cy="18" r="15" className="on" style={{ strokeDasharray: `${(p * 94.2).toFixed(1)} 94.2` }} />
          <text x="18" y="22" textAnchor="middle">{done}</text>
        </svg>
        <span className="gs-head">
          <b>{t(`Шаги: ${done} из ${sorted.length}`, `Steps: ${done} of ${sorted.length}`)}</b>
          <span>
            {state}
            {left && next ? t(`, дальше «${next.title}»`, `, next “${next.title}”`) : ''}
          </span>
        </span>
        {left && !goal.archived && (
          <button
            className="goal-run"
            onClick={(e) => {
              e.stopPropagation();
              void actions.autopilot(id, !on);
            }}
          >
            {on ? t('Пауза', 'Pause') : t('Запустить', 'Start')}
          </button>
        )}
        <Icon name={open ? 'up' : 'down'} size={14} stroke={2} />
      </header>
      {!open && (
        <div className="gs-dots">
          {sorted.map((x, i) => (
            <button
              key={x.id}
              className={`is-${x.status}${x.status === 'working' || x.status === 'waiting' ? ' is-now' : ''}`}
              title={x.title}
              onClick={() => actions.openBubble(x.id)}
            >
              {x.status === 'done' ? <Icon name="check" size={11} stroke={2.8} /> : i + 1}
            </button>
          ))}
        </div>
      )}
      {open && (
      <ol>
        {sorted.map((x, i) => {
          const res = reports[x.id]?.tldr;
          const h = helperOf(x.id);
          const now = x.status === 'working' || x.status === 'waiting';
          // дорожка шагов (goal-view): у сделанного — итог, у текущего — что с ним, у следующего — метка, дальше — одно название
          const next = !now && x.status !== 'done' && sorted.findIndex((y) => y.status !== 'done') === i && !sorted.some((y) => y.status === 'working' || y.status === 'waiting');
          return (
            <li key={x.id} className={`is-${x.status}${now ? ' is-now' : ''}${next ? ' is-next' : ''}`}>
              <button onClick={() => actions.openBubble(x.id)}>
                <i>{x.status === 'done' ? <Icon name="check" size={12} stroke={2.6} /> : i + 1}</i>
                <span className="gs-text">
                  <b>{x.title}</b>
                  {x.status === 'done' && res ? <span>{res}</span> : now ? <span>{x.status === 'waiting' ? t('ждёт твоего ответа', 'waiting for your answer') : h ? t('делает помощник', 'a helper is on it') : t('делаю я', 'I am on it')}</span> : next ? <span className="gs-next">{t('следующий', 'next')}</span> : null}
                  {h && !now && <em>{t('делает помощник', 'a helper is on it')}</em>}
                </span>
                <Icon name="right" size={13} stroke={2} />
              </button>
            </li>
          );
        })}
      </ol>
      )}
      {open && <p className="gs-close">{t(`Принять цель — уйдёт на Изнанку вместе со всеми ${sorted.length} шагами.`, `Accepting the goal moves it to the Underside with all ${sorted.length} steps.`)}</p>}
    </section>
  );
}

/** Внизу отчёта шага (решение 277): к соседним шагам той же цели — «‹ шаг 3» и «шаг 5 ›». */
function StepNav({ bubble }: { bubble: Bubble }) {
  const t = useT();
  const all = useStore((s) => s.data.graph?.bubbles);
  if (!bubble.goal) return null;
  const sorted = stepsOf(all ?? [], bubble.goal);
  const i = sorted.findIndex((x) => x.id === bubble.id);
  if (i < 0) return null;
  const a = sorted[i - 1];
  const b = sorted[i + 1];
  // одна стеклянная плашка: слева прошлый шаг, справа следующий
  const side = (o: Bubble | undefined, n: number, next: boolean) =>
    o ? (
      <button className={`sn-side${next ? ' is-next' : ''}`} onClick={() => actions.openBubble(o.id)}>
        <i className="sn-arrow">
          <Icon name={next ? 'right' : 'left'} size={14} stroke={2.2} />
        </i>
        <span className="sn-text">
          <em>{next ? t(`Дальше, шаг ${n}`, `Next, step ${n}`) : t(`Назад, шаг ${n}`, `Back, step ${n}`)}</em>
          <b>{o.title}</b>
        </span>
      </button>
    ) : (
      <span className={`sn-side is-end${next ? ' is-next' : ''}`}>
        <span className="sn-text">
          <em>{next ? t('Последний шаг', 'Last step') : t('Первый шаг', 'First step')}</em>
        </span>
      </span>
    );
  return (
    <nav className="step-nav">
      {side(a, i, false)}
      <i className="sn-sep" />
      {side(b, i + 2, true)}
    </nav>
  );
}


/** Твои слова в разговоре пузыря (решение 278): длинные свёрнуты до нескольких строк, «Показать целиком» разворачивает. */
function LongText({ text }: { text: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const long = text.length > 320;
  return (
    <>
      <p className="selectable">{long && !open ? `${text.slice(0, 310).replace(/\s+\S*$/, '')}…` : text}</p>
      {long && (
        <button className="talk-more" onClick={() => setOpen((v) => !v)}>
          {open ? t('Свернуть', 'Show less') : t('Показать целиком', 'Show all')}
        </button>
      )}
    </>
  );
}
