import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { flushSync } from 'react-dom';
import { actions, get, reducedMotion, resolvedTheme, set, useStore, useT } from '../store';
import { type Block, type Bubble, type MediaRef, type Status } from '../types';
import { NOMEDIA, asleep, byTopic, clamp, claudeTurn, fmtDay, fmtTime, groupOf, hash01, media, plural, shownAt } from '../lib';
import { agoText, levelOf, mainWindow, untilText, windowName } from './MyClaude';
import { Boundary } from './Boundary';
import { Icon } from './Icon';
import { WishTool } from './Wish';
import { ViewTool } from './ViewTool';
import { PomoTool } from './Pomodoro';
import { Persona, type Mood } from './Persona';
import { StatusGlyph, STATUS_META } from './status';
import { Lightbox } from '../report/blocks';
import { isVideoSrc } from '../report/CompareBoard';
import { PlayFrame } from './PlayFrame';
import { AudioPlayer } from '../report/AudioPlayer';
import { ProjectsList } from '../report/Projects';
import '../views/morning.css';
import './chrome.css';

export function useMood(): Mood | 'stalled' {
  const graph = useStore((s) => s.data.graph);
  const reports = useStore((s) => s.data.reports);
  const comments = useStore((s) => s.data.comments);
  // кто-то действует прямо сейчас: строка «сейчас» главного чата, помощника или отдельного чата, запущенный помощник
  const acting = useStore((s) => !!s.data.now?.main || (s.data.now?.helpers?.length ?? 0) > 0 || (s.data.helpers ?? []).some((h) => !h.chat));
  const msgs = useStore((s) => s.data.messages);
  return useMemo(() => {
    const live = graph?.bubbles.filter((b) => !b.archived && !asleep(b)) ?? [];
    const turn = graph ? claudeTurn(graph, reports, comments, msgs) : new Set<string>();
    if (live.some((b) => b.status === 'waiting' && !turn.has(b.id))) return 'waiting';
    // нажал «Сделал» — ход за Claude, «есть заблокированное» уже неправда (как у «ждёт» строкой выше, пузырь why-new)
    if (live.some((b) => b.status === 'blocked' && !turn.has(b.id))) return 'problem';
    // «Claude работает» — только когда кто-то правда действует; задача «в работе» при молчащем чате — не работа (пузырь stale-work)
    if (live.some((b) => b.status === 'working')) return acting ? 'working' : 'stalled';
    return live.length ? 'done' : 'idle';
  }, [graph, reports, comments, acting, msgs]);
}

/**
 * Панель слева вверху — «Claude сейчас» (my-claude-one, бывший brand-rethink): что Claude делает прямо сейчас,
 * сколько отдельных чатов работает и полоска лимитов. Нажатие открывает «Мой Claude» — окно вырастает из панели.
 * Сводки по нажатию больше нет: «что нового» — клавиша N и ⌘K.
 */
export function Brand() {
  const t = useT();
  const graph = useStore((s) => s.data.graph);
  const side = useStore((s) => s.side);
  const shot = useStore((s) => s.shot);
  const lang = useStore((s) => s.settings.lang);
  const open = useStore((s) => s.myOpen);
  const plan = useStore((s) => s.data.plan);
  const helpers = useStore((s) => s.data.helpers);
  const mood = useMood();
  const project = graph?.project?.name;
  const ru = lang !== 'en';
  // Второй экран (другой проект) должен отличаться и во вкладке браузера.
  useEffect(() => {
    if (project) document.title = project === 'Экран Claude' ? project : `${project} — ${lang === 'en' ? 'Ekran' : 'Экран Claude'}`;
  }, [project, lang]);
  // язык страницы: его читают сценки в отчётах, общие функции и программы чтения с экрана
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  const archived = graph?.bubbles.filter((b) => b.archived).length ?? 0;
  const nowText = useStore((s) => s.data.now?.main?.text);
  // отдельные чаты, которые сейчас работают (у каждого свой значок на пузыре)
  const chats = new Set((helpers ?? []).filter((h) => h.chat).map((h) => h.id)).size;
  const win = mainWindow(plan);
  const live = side !== 'back' && !!nowText;
  const head =
    side === 'back'
      ? t('Изнанка', 'Underside')
      : nowText ?? (mood === 'working' ? t('Claude работает', 'Claude is working') : mood === 'stalled' ? t('Чат молчит', 'The chat is idle') : mood === 'waiting' ? t('Claude ждёт тебя', 'Claude is waiting for you') : mood === 'problem' ? t('Есть заблокированное', 'Something is blocked') : t('Claude свободен', 'Claude is free'));
  const sub =
    side === 'back'
      ? ru ? `архив, ${archived} ${plural(archived, 'задача', 'задачи', 'задач')}` : `archive, ${archived}`
      : chats
        ? ru ? `ещё ${chats} ${plural(chats, 'чат работает', 'чата работают', 'чатов работают')}` : `${chats} more ${chats === 1 ? 'chat' : 'chats'} working`
        : '';
  const tip = [
    live ? nowText : '',
    project && project !== 'Экран Claude' ? project : '',
    chats ? sub : '',
    win ? `${windowName(win.id, ru)}: ${Math.round(win.pct)}%${untilText(win.resetsAt, ru) ? `, ${untilText(win.resetsAt, ru)}` : ''}${plan ? ` (${agoText(plan.at, ru)})` : ''}` : '',
    t('Мой Claude: лимиты и из чего он состоит', 'My Claude: limits and what it is made of'),
  ].filter(Boolean).join('\n');
  return (
    <button className={`brand glass${open ? ' on' : ''}`} data-my-toggle aria-expanded={open} onClick={() => set((s) => ({ myOpen: !s.myOpen, settingsOpen: false, viewOpen: false }))} title={tip}>
      <span className="brand-face">
        <Persona mood={side === 'back' || mood === 'stalled' ? 'idle' : mood} size={32} still={shot} />
      </span>
      <span className="brand-text">
        <span className={`brand-name${live ? ' is-now' : ''}`}>
          {live && <i />}
          <span>{head}</span>
        </span>
        {(sub || win) && (
          <span className="brand-line">
            {sub && side === 'back' && <span className="brand-chats">{sub}</span>}
            {sub && side !== 'back' && (
              <span className="brand-chats is-icon" aria-label={sub} title={sub}>
                <Icon name="talk" size={12} stroke={1.8} />
                {chats}
              </span>
            )}
            {win && side !== 'back' && (
              <span className={`brand-limit ${levelOf(win.pct)}`} aria-label={`${windowName(win.id, ru)}: ${Math.round(win.pct)}%`}>
                <span className="my-meter">
                  <i style={{ width: `${Math.min(100, Math.max(0, win.pct))}%` }} />
                </span>
                <b>{Math.round(win.pct)}%</b>
              </span>
            )}
          </span>
        )}
      </span>
    </button>
  );
}

export function ViewSwitch() {
  const t = useT();
  // Входящие — окно поверх (решение 236): вкладки показывают тот вид, что под окном, и не меняются
  const view = useStore((s) => (s.view === 'inbox' || s.view === 'ideas' ? s.inboxFrom : s.view));
  const inInbox = useStore((s) => s.view === 'inbox');
  const side = useStore((s) => s.side);
  const group = useStore((s) => s.archiveGroup);
  const topics = useStore((s) => (s.data.graph ? byTopic(s.data.graph) : false));
  // идей в шапке нет: у них своё окно из строки внизу (решения 295, 297), клавиша K
  if (side === 'back') {
    return (
      <div className="seg glass" role="tablist">
        <button role="tab" aria-selected={group === 'cat'} onClick={() => set({ archiveGroup: 'cat' })}>
          <Icon name="graph" size={16} />
          <span>{topics ? t('По темам', 'By topic') : t('По категориям', 'By category')}</span>
        </button>
        <button role="tab" aria-selected={group === 'date'} onClick={() => set({ archiveGroup: 'date' })}>
          <Icon name="clock" size={16} />
          <span>{t('По датам', 'By date')}</span>
        </button>
      </div>
    );
  }
  // Вкладки — значками; слово видно только у открытой, у остальных — быстрая подпись при наведении.
  // «Входящие» отсюда ушли: они значком с цифрой в строке внизу, а сама страница осталась (I, #/inbox).
  const tab = (v: 'graph' | 'list' | 'board' | 'ideas' | 'inbox', icon: string, word: string, tip: string, extra?: ReactNode) => {
    const on = view === v;
    return (
      <button
        role="tab"
        aria-selected={on}
        aria-label={word}
        className={on ? undefined : 'seg-icon'}
        onClick={() => (inInbox ? set({ view: v, open: null }) : v === 'graph' && on ? actions.fly('fit') : set({ view: v, open: null }))}
        title={on ? (v === 'graph' ? t('Показать весь граф  0', 'Show the whole graph  0') : undefined) : tip}
      >
        <Icon name={icon} size={16} />
        {on && <span>{word}</span>}
        {extra}
      </button>
    );
  };
  return (
    <div className="seg glass seg-views" role="tablist">
      {tab('graph', 'graph', t('Граф', 'Graph'), t('Граф  G', 'Graph  G'))}
      {tab('list', 'list', t('Список', 'List'), t('Список  L', 'List  L'))}
      {tab('board', 'board', t('Канбан', 'Kanban'), t('Канбан: задачи колонками  C', 'Kanban: tasks in columns  C'))}
      {/* Галерея переехала в строку внизу, к Входящим (решение 249): наверху — только места, целые страницы */}
    </div>
  );
}

export function Tools() {
  const t = useT();
  const settingsOpen = useStore((s) => s.settingsOpen);
  const viewOpen = useStore((s) => s.viewOpen);
  const myOpen = useStore((s) => s.myOpen);
  const dark = useStore((s) => resolvedTheme(s) === 'dark');
  const [wish, setWish] = useState(false);
  const [pomo, setPomo] = useState(false);
  // Справа вверху — «Вид», тема, помидор и настройки. Пожелание и помидор раскрываются в поле на месте группы,
  // настройки вырастают из неё в панель. Поиск и фильтры живут в строке внизу.
  return (
    <div className={`tools glass${wish ? ' is-wish' : ''}${pomo ? ' is-pomo' : ''}${settingsOpen || viewOpen || myOpen ? ' is-set' : ''}`}>
      {/* «Вид» на месте пожелания (решение 244); пожелание открывается из настроек и раскрывается здесь же */}
      <ViewTool />
      <WishTool onOpen={setWish} bare />
      {/* тема вернулась на своё место (my-claude-one): «Мой Claude» открывается панелью «Claude сейчас» слева вверху */}
      <button className="tool" onClick={() => switchTheme(dark ? 'light' : 'dark')} title={dark ? t('Светлая тема', 'Light theme') : t('Тёмная тема', 'Dark theme')} aria-label={dark ? t('Светлая тема', 'Light theme') : t('Тёмная тема', 'Dark theme')}>
        <Icon name={dark ? 'sun' : 'moon'} />
      </button>
      <PomoTool onOpen={setPomo} />
      <button className={`tool${settingsOpen ? ' on' : ''}`} data-settings-toggle onClick={() => set((s) => ({ settingsOpen: !s.settingsOpen, viewOpen: false, myOpen: false }))} title={t('Настройки  ,', 'Settings  ,')}>
        <Icon name="gear" />
      </button>
    </div>
  );
}

/**
 * Сменить тему одним щелчком: явная противоположная той, что на экране сейчас (и при «как в системе» тоже).
 * Смена — переливом за четверть секунды: браузер снимает экран «до», новая тема проявляется поверх, без мигания.
 */
function switchTheme(theme: 'light' | 'dark') {
  const doc = document as Document & { startViewTransition?: (cb: () => void) => { ready: Promise<void> } };
  if (reducedMotion(get()) || !doc.startViewTransition) return void actions.settings({ theme });
  const vt = doc.startViewTransition(() => {
    flushSync(() => void actions.settings({ theme }));
    document.documentElement.dataset.theme = theme; // тема на странице — сразу, в том же кадре «после»
  });
  vt.ready
    .then(() => document.documentElement.animate({ opacity: [0, 1] }, { duration: 250, easing: 'ease-out', pseudoElement: '::view-transition-new(root)' }))
    .catch(() => {});
}

export function SideSwitch() {
  const t = useT();
  const side = useStore((s) => s.side);
  const lang = useStore((s) => s.settings.lang);
  const n = useStore((s) => s.data.graph?.bubbles.filter((b) => b.archived).length ?? 0);
  // Круглая кнопка того же вида, что часы справа: низ экрана уравновешен — круг · строка · круг. Сколько на Изнанке — в подписи.
  const label = side === 'front' ? (lang === 'ru' ? `Изнанка${n ? `, ${n} ${plural(n, 'принятая задача', 'принятые задачи', 'принятых задач')}` : ''}  U` : `Underside${n ? `, ${n} accepted` : ''}  U`) : t('Лицевая сторона  U', 'Front side  U');
  return (
    <button className={`sideswitch glass${side === 'back' ? ' back' : ''}`} onClick={() => actions.flipTo(side === 'front' ? 'back' : 'front')} title={label} aria-label={side === 'front' ? t('Изнанка', 'Underside') : t('Лицевая сторона', 'Front side')}>
      <span className="coin">
        <Icon name="flip" size={19} />
      </span>
    </button>
  );
}

/** Готовое не должно висеть на графе вечно: одна кнопка принимает всё сделанное и убирает на Изнанку. */
/**
 * Лента времени: круглая кнопка с часами справа внизу. По нажатию от неё вверх вырастает лента из полосок.
 * Низ ленты — «сейчас», верх — самое начало. Двигаться можно мышью, колесом и пальцем. Нажал мимо ленты и часов — она исчезает.
 */
export function TimeBar() {
  const t = useT();
  const open = useStore((s) => s.timeOpen);
  const time = useStore((s) => s.time);
  const graph = useStore((s) => s.data.graph);
  const side = useStore((s) => s.side);
  const lang = useStore((s) => s.settings.lang);
  const wrap = useRef<HTMLDivElement>(null);
  const rail = useRef<HTMLDivElement>(null);
  const wheel = useRef(0);

  // Шкала идёт не по часам, а по событиям: пузырь появился, сменил статус, ушёл на Изнанку — один шаг.
  // По часам день, когда сделано сорок дел, сжимался в точку рядом с неделей тишины.
  const { stamps, days } = useMemo(() => {
    const list = (graph?.bubbles ?? []).filter((b) => side === 'front' || !!b.archived);
    const all = [
      ...new Set(
        list.flatMap((b) => [
          +new Date(b.createdAt),
          ...(b.history ?? []).filter((e) => e.type !== 'report' && e.type !== 'note').map((e) => +new Date(e.at)),
          ...(b.archived ? [+new Date(b.archived.at)] : []),
        ]),
      ),
    ]
      .filter(Number.isFinite)
      .sort((x, y) => x - y);
    const marks: { i: number; label: string }[] = [];
    let prev = '';
    all.forEach((st, i) => {
      const d = new Date(st).toDateString();
      if (d !== prev) {
        prev = d;
        marks.push({ i, label: fmtDay(st, lang) });
      }
    });
    return { stamps: all, days: marks };
  }, [graph, side, lang]);
  const n = stamps.length; // позиция n — «сейчас»
  const idx = time == null ? n : Math.max(0, stamps.findLastIndex((st) => st <= time));
  const go = (i: number) => {
    const v = Math.max(0, Math.min(n, Math.round(i)));
    set({ time: v >= n ? null : stamps[v] });
  };
  const at = (clientY: number) => {
    const r = rail.current?.getBoundingClientRect();
    if (!r) return;
    const pad = 18;
    go(Math.min(1, Math.max(0, (clientY - r.top - pad) / Math.max(1, r.height - pad * 2))) * n);
  };

  // нажал мимо ленты и часов — лента исчезает
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) set({ timeOpen: false, time: null });
    };
    window.addEventListener('pointerdown', down, true);
    return () => window.removeEventListener('pointerdown', down, true);
  }, [open]);

  const TICKS = 72;
  const value = time ?? Date.now();
  const count = (graph?.bubbles ?? []).filter((b) => shownAt(b, time ?? Date.now(), side)).length;
  // подписи дней не должны слипаться: рядом с уже подписанным днём следующий остаётся без подписи
  let lastLabel = -1;
  const dayMarks = days.map((d) => {
    const m = n ? d.i / n : 0;
    const show = m - lastLabel > 0.07 && m < 0.94;
    if (show) lastLabel = m;
    return { ...d, m, show };
  });
  return (
    <div className="timewrap" ref={wrap}>
      <AnimatePresence>
        {open && (
          <motion.div
            ref={rail}
            className="timerail"
            role="slider"
            aria-orientation="vertical"
            aria-label={t('Лента времени', 'Timeline')}
            aria-valuemin={0}
            aria-valuemax={n}
            aria-valuenow={idx}
            style={{ transformOrigin: '50% 100%', ['--p' as string]: n ? idx / n : 1 }}
            initial={{ scaleY: 0.15, opacity: 0 }}
            animate={{ scaleY: 1, opacity: 1 }}
            exit={{ scaleY: 0.15, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 300, damping: 26 }}
            onPointerDown={(e) => {
              at(e.clientY);
              try {
                (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
              } catch {
                /* указатель уже отпущен — лента всё равно встала на место нажатия */
              }
            }}
            onPointerMove={(e) => {
              if (e.buttons & 1) at(e.clientY);
            }}
            onWheel={(e) => {
              // колесо листает по одному событию: накопили шаг — сдвинулись на одно
              wheel.current += e.deltaY;
              if (Math.abs(wheel.current) < 24) return;
              go(idx + Math.sign(wheel.current));
              wheel.current = 0;
            }}
          >
            <div className="timerail-ticks" aria-hidden="true">
              {Array.from({ length: TICKS }, (_, i) => (
                <i key={i} style={{ ['--m' as string]: i / (TICKS - 1), ['--i' as string]: TICKS - 1 - i }} />
              ))}
            </div>
            {dayMarks.map((d) => (
              <i key={d.i} className="timerail-day" style={{ ['--m' as string]: d.m }} title={d.label}>
                {d.show && <em>{d.label}</em>}
              </i>
            ))}
            <div className="timerail-knob">
              <span className="timerail-label glass">
                <b>{time == null ? t('Сейчас', 'Now') : `${fmtDay(value, lang)}, ${fmtTime(value)}`}</b>
                <em>
                  {count} {lang === 'ru' ? plural(count, 'пузырь', 'пузыря', 'пузырей') : 'bubbles'}
                </em>
              </span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      <button
        className={`timebtn glass${open ? ' on' : ''}`}
        onClick={() => (open ? set({ timeOpen: false, time: null }) : set({ timeOpen: true, filtersOpen: false }))}
        title={t('Лента времени: как шла работа  T', 'Timeline: how the work went  T')}
        aria-pressed={open}
      >
        <Icon name="clock" size={19} />
      </button>
    </div>
  );
}

export function InboxBack() {
  const t = useT();
  const back = useStore((s) => (s.view === 'inbox' && s.returnTo && !s.open ? s.data.graph?.bubbles.find((b) => b.id === s.returnTo) ?? null : null));
  if (!back) return null;
  return (
    <button className="inbox-back glass" onClick={() => actions.back()} title={t('Назад в отчёт  ⌫', 'Back to the report  ⌫')}>
      <Icon name="left" size={16} stroke={2.2} />
      <span>
        {t('Назад в', 'Back to')} «{back.title}»
      </span>
    </button>
  );
}

/** Док: фокус дня и закреплённые пузыри — всегда под рукой. */
/**
 * Колонка виджетов слева. Растворение внизу (маска) включается, только когда виджетам тесно и колонка прокручивается:
 * под маской браузер не умеет размывать то, что лежит под стеклом, и виджет просвечивал насквозь — сквозь цифры
 * читались надписи пузырей (1.12.2026, слова пользователя: «что за беспонтовая прозрачность у виджета?»).
 */
function DockColumn({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => setOver(el.scrollHeight > el.clientHeight + 2);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    for (const c of Array.from(el.children)) ro.observe(c);
    return () => ro.disconnect();
  });
  return (
    <div ref={ref} className={`dock${over ? ' is-over' : ''}`}>
      {children}
    </div>
  );
}

export function Dock() {
  const graph = useStore((s) => s.data.graph);
  const reports = useStore((s) => s.data.reports);
  const comments = useStore((s) => s.data.comments);
  const side = useStore((s) => s.side);
  const view = useStore((s) => s.view);
  // ход перешёл к Claude — у виджета тот же спокойный значок, что был бы у пузыря
  const msgs = useStore((s) => s.data.messages);
  const turn = useMemo(() => (graph ? claudeTurn(graph, reports, comments, msgs) : new Set<string>()), [graph, reports, comments, msgs]);
  if (!graph || side === 'back' || view !== 'graph') return null;
  // Плашки «Фокус дня» больше нет: задачу в фокусе показывает кольцо на пузыре и строка «что делается сейчас» наверху.
  // принятый пузырь уходит с графа, а его виджет остаётся, пока пузырь закреплён
  // (старые принятые пузыри с забытой отметкой «закреплён» не всплывают: у них нет archived.widget)
  const pinned = graph.bubbles.filter((b) => b.pinned && (!b.archived || b.archived.widget));
  if (!pinned.length) return null;
  const hue = (b: Bubble) => groupOf(graph, b)?.hue ?? 265;
  const go = (b: Bubble) => {
    if (!b.archived) actions.fly('bubble', b.id);
    actions.openBubble(b.id);
  };
  // Виджет можно утащить за шапку в любое место экрана: место запоминается в самой задаче (pinAt).
  // Переставленные стоят свободно поверх графа, остальные — колонкой слева, как раньше.
  const docked = pinned.filter((b) => !b.pinAt);
  const free = pinned.filter((b) => b.pinAt);
  const card = (b: Bubble) => {
        // испорченный отчёт закреплённого пузыря не должен ронять весь экран: виджет тогда показывает только название и фразу
        let main: ShelfMain | null = null;
        let pics: MediaRef[] = [];
        try {
          main = mainOf(reports[b.id]?.blocks as Block[] | undefined);
          pics = main ? [] : shelfOf(reports[b.id]?.blocks);
        } catch {
          main = null;
          pics = [];
        }
        // пузыря на графе нет — всё, что он показывал, показывает виджет: статус значком, главное из отчёта, меню по правой кнопке
        return (
          <Boundary key={b.id} resetKey={reports[b.id]?.updatedAt} fallback={() => null}>
          <Shelf
            id={b.id}
            at={b.pinAt}
            onMove={(at) => void actions.pinMove(b.id, at)}
            title={b.title}
            pics={pics}
            main={main}
            line={reports[b.id]?.tldr}
            away={!b.archived}
            onUnpin={() => void actions.pin(b.id, false)}
            status={b.archived ? undefined : turn.has(b.id) ? 'new' : b.status}
            hue={hue(b)}
            onOpen={() => go(b)}
            onMenu={(x, y) => set({ menu: { id: b.id, x, y } })}
          />
          </Boundary>
        );
  };
  return (
    <>
      {docked.length > 0 && <DockColumn>{docked.map(card)}</DockColumn>}
      {free.length > 0 && <div className="dock-free">{free.map(card)}</div>}
    </>
  );
}

/**
 * Что виджет показывает, кроме картинок: главную часть отчёта, если она — список, цифры или шаги со сроками.
 * Главная — первая такая часть на виду (не сноска и не свёрнутая), стоящая раньше галерей. Список проверки («Что проверено и как») не в счёт.
 */
type ShelfMain = Extract<Block, { type: 'checklist' | 'stats' | 'timeline' | 'video' | 'audio' | 'table' | 'play' | 'projects' }>;
/** Виджет сам выбирает вид по главной части (пузырь auto-widget, мысль из проекта): видео — плеер, таблица — таблица,
    мини-программа — работает прямо в виджете, звук — плеер. Включено для всех (пользователь дал согласие на выпуск, 07.12.2026). */
const RICH = true;
function mainOf(blocks: Block[] | undefined): ShelfMain | null {
  for (const b of blocks ?? []) {
    if (b.under || b.role === 'more') continue;
    // мои проекты с Экраном (пузырь projects-widget): живой список, свежий без правки отчёта
    if (b.type === 'projects') return b;
    if (RICH) {
      if ((b.type === 'video' || b.type === 'audio') && typeof b.src === 'string' && b.src) return b;
      if (b.type === 'play' && typeof b.src === 'string' && b.src && !b.src.startsWith('app:')) return b;
      if (b.type === 'table' && Array.isArray(b.columns) && b.columns.length && Array.isArray(b.rows) && b.rows.every((r) => Array.isArray(r))) return b;
      // галерея из одних видео — плеер первого
      if (b.type === 'gallery' && Array.isArray(b.items) && b.items.length && b.items.every((i) => isVideoSrc(i?.src ?? ''))) return { id: b.id, type: 'video', src: b.items[0].src, caption: b.items[0].caption } as ShelfMain;
    }
    if (b.type === 'gallery') return null;
    // неправильно оформленная часть (items не список) виджет не роняет: он просто показывает название и главную фразу
    const items = (b as { items?: unknown }).items;
    const full = Array.isArray(items) && items.length > 0 && items.every((i) => i && typeof i === 'object');
    if (b.type === 'stats' || b.type === 'timeline') return full ? b : null;
    if (b.type === 'checklist' && !/провер|verif|check/i.test(b.title ?? '')) return full ? b : null;
  }
  return null;
}

/** Сколько дней до даты шага. Дата — та, что с годом («2026-11-27»); время вроде «12:15» сроком не считается. */
function daysTo(at: string | undefined): number | null {
  if (!at || !/\d{4}/.test(at)) return null;
  const d = new Date(at);
  if (Number.isNaN(+d)) return null;
  const day = (x: Date) => Date.UTC(x.getFullYear(), x.getMonth(), x.getDate());
  return Math.round((day(d) - day(new Date())) / 864e5);
}

/**
 * Картинки для виджета — из галерей отчёта закреплённого пузыря, в каком бы виде чат их ни собрал: лентой, сеткой или «плавают».
 * Есть галерея «плавают» — берём только такие: это прямой выбор «вот что показывать». Сноски к частям не берём. Видео в виджет не идут.
 */
function shelfOf(blocks: { type: string }[] | undefined): MediaRef[] {
  const all = (blocks ?? []).filter((x) => x.type === 'gallery') as unknown as { layout?: string; under?: string; items?: MediaRef[] }[];
  const float = all.filter((g) => g.layout === 'float');
  const seen = new Set<string>();
  return (float.length ? float : all.filter((g) => !g.under))
    .flatMap((g) => g.items ?? [])
    .filter((it) => !isVideoSrc(it.src) && !seen.has(it.src) && !!seen.add(it.src));
}


/** Свёрнутые виджеты (решение 307) — помнятся на этом компьютере. */
const SHELF_FOLD = 'ekran:shelfFold';
function readShelfFold() {
  try {
    const v = JSON.parse(localStorage.getItem(SHELF_FOLD) ?? '[]');
    return new Set<string>(Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
  } catch {
    return new Set<string>();
  }
}

/**
 * Виджет на экране с пузырями: закреплённые картинки плавают (нажал — картинка во весь экран); у пузыря без картинок — его главная фраза.
 * Видны все картинки: виджет растёт до четырёх рядов, дальше они листаются внутри него. Название открывает пузырь.
 */
function Shelf({ id, title, pics, main, line, status, hue, away, at, onMove, onOpen, onUnpin, onMenu }: { id: string; title: string; pics: MediaRef[]; main?: ShelfMain | null; line?: string; status?: Status; hue: number; away: boolean; at?: { x: number; y: number }; onMove: (at: { x: number; y: number } | null) => void; onOpen: () => void; onUnpin: () => void; onMenu: (x: number, y: number) => void }) {
  const t = useT();
  const [zoom, setZoom] = useState<number | null>(null);
  // Свёрнутый виджет (решение 307): остаётся одна шапка — булавка, название, статус. Помнится между заходами.
  const [shut, setShut] = useState(() => readShelfFold().has(id));
  const toggle = () => {
    const all = readShelfFold();
    if (shut) all.delete(id);
    else all.add(id);
    try {
      localStorage.setItem(SHELF_FOLD, JSON.stringify([...all]));
    } catch {}
    setShut(!shut);
  };
  // Перетаскивание за шапку. Пока тащат, виджет стоит под курсором сам по себе (fixed), поэтому колонка его не обрезает.
  // Отпустили у левого края — виджет возвращается в колонку; в другом месте — запоминает его долями экрана.
  const box = useRef<HTMLDivElement>(null);
  const grab = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(null);
  const [drag, setDrag] = useState<{ left: number; top: number; width: number } | null>(null);
  const dragged = useRef(false);
  const onDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !box.current) return;
    const el = box.current;
    const r = el.getBoundingClientRect();
    const g = { x: e.clientX, y: e.clientY, left: r.left, top: r.top, moved: false };
    grab.current = g;
    let last: { left: number; top: number; width: number } | null = null;
    // движение слушаем по всему окну: быстрый рывок уводит курсор с шапки раньше, чем виджет «схватится»
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - g.x;
      const dy = ev.clientY - g.y;
      if (!g.moved) {
        if (Math.hypot(dx, dy) < 6) return;
        g.moved = true;
        dragged.current = true;
      }
      const w = el.offsetWidth;
      last = { left: clamp(g.left + dx, 4, window.innerWidth - w - 4), top: clamp(g.top + dy, 4, window.innerHeight - 40), width: w };
      setDrag(last);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      grab.current = null;
      if (!g.moved || !last) return setDrag(null);
      // место считается в долях того слоя, в котором стоят виджеты: так оно не зависит от размера окна
      const area = (el.closest('.dock, .dock-free')?.parentElement ?? document.body).getBoundingClientRect();
      const left = last.left - area.left;
      const top = last.top - area.top;
      setDrag(null);
      onMove(left < 28 ? null : { x: clamp(left / Math.max(1, area.width), 0, 1), y: clamp(top / Math.max(1, area.height), 0, 1) });
      // отпускание после перетаскивания не должно «нажать» название: щелчок придёт сразу следом
      window.setTimeout(() => (dragged.current = false), 60);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };
  return (
    <div
      ref={box}
      data-id={id}
      className={`shelf glass hue${at ? ' is-free' : ''}${drag ? ' is-drag' : ''}${shut ? ' is-shut' : ''}`}
      style={{ ['--h' as string]: hue, ...(drag ? { position: 'fixed', left: drag.left, top: drag.top, width: drag.width } : at ? { ['--fx' as string]: at.x, ['--fy' as string]: at.y } : {}) }}
      // после перетаскивания отпускание мыши не должно «нажать» название или булавку
      onClickCapture={(e) => {
        if (!dragged.current) return;
        e.stopPropagation();
        e.preventDefault();
        dragged.current = false;
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        onMenu(e.clientX, e.clientY);
      }}
    >
      {/* Шапка у всех виджетов одна: булавка, название, статус. Булавка и есть путь назад: нажал — пузырь вернулся на граф. */}
      <div className="shelf-head" onPointerDown={onDown} title={t('Потяни, чтобы переставить', 'Drag to move')}>
        <button className="shelf-pin" onClick={onUnpin} aria-label={t('Открепить', 'Unpin')} title={away ? t('Открепить: пузырь вернётся на граф', 'Unpin: the bubble goes back to the graph') : t('Открепить: пузырь останется на Изнанке', 'Unpin: the bubble stays on the Underside')}>
          <Icon name="pin" size={14} />
        </button>
        <button className="shelf-title" onClick={onOpen} title={t('Открыть отчёт', 'Open the report')}>
          <span className="dock-title">{title}</span>
          {status && (
            <span className="shelf-status" title={STATUS_META[status][t('ru', 'en') as 'ru' | 'en']}>
              <StatusGlyph status={status} size={16} />
            </span>
          )}
        </button>
        <button className="shelf-fold" onClick={toggle} aria-expanded={!shut} aria-label={shut ? t('Развернуть', 'Expand') : t('Свернуть', 'Collapse')} title={shut ? t('Развернуть виджет', 'Expand the widget') : t('Свернуть до шапки', 'Collapse to the header')}>
          <Icon name={shut ? 'down' : 'up'} size={13} stroke={2.2} />
        </button>
      </div>
      {/* Под шапкой у всех одно и то же: главная фраза отчёта. Картинки, список или цифры идут ниже — если они в отчёте есть. */}
      {!shut && line && (
        <button className={`shelf-line${pics.length || main ? ' is-short' : ''}`} onClick={onOpen}>
          {line}
        </button>
      )}
      {!shut && main && <ShelfMainView main={main} onOpen={onOpen} id={id} />}
      {!shut && pics.length > 0 && (
        <div className={`shelf-pics${pics.length > 12 ? ' is-long' : ''}`}>
          {pics.map((it, i) => (
            <button
              key={it.src}
              className="shelf-pic"
              title={it.caption}
              onClick={() => setZoom(i)}
              style={{ '--d': hash01(`${it.src}d`).toFixed(2), '--r': (hash01(`${it.src}r`) * 3 - 1.5).toFixed(2) } as CSSProperties}
            >
              <img src={media(it.src)} alt={it.caption ?? ''} loading="lazy" draggable={false} />
            </button>
          ))}
        </div>
      )}
      <Lightbox items={pics} index={zoom} onIndex={setZoom} />
    </div>
  );
}

/** Список, цифры, сроки и шаги в виджете: та же часть отчёта, только мелко. Нажатие открывает пузырь. */
function ShelfMainView({ main, onOpen, id }: { main: ShelfMain; onOpen: () => void; id: string }) {
  const t = useT();
  if (main.type === 'video') return <ShelfVideo src={main.src} poster={main.poster} />;
  if (main.type === 'audio') return <div className="shelf-audio"><AudioPlayer src={main.src} caption={main.caption} /></div>;
  if (main.type === 'table') return <ShelfTable b={main} onOpen={onOpen} />;
  if (main.type === 'projects') return <ProjectsList b={main} compact />;
  if (main.type === 'play')
    return (
      <div className="shelf-play">
        <PlayFrame
          url={media(main.src)}
          title={main.caption || t('Мини-программа', 'Mini-app')}
          height={Math.min(main.height ?? 420, 260)}
          missing={t('Мини-программа не открылась', 'The mini-app did not open')}
          onTake={async (text) => void (await actions.comment(id, text, { blockId: main.id, via: 'play' }))}
        />
      </div>
    );
  if (main.type === 'checklist')
    return (
      <button className="shelf-list" onClick={onOpen}>
        {main.items.map((it, i) => (
          <span key={i} className={it.done ? 'is-done' : ''}>
            <i>{it.done && <Icon name="check" size={11} stroke={3} />}</i>
            <em>{it.text}</em>
          </span>
        ))}
      </button>
    );
  if (main.type === 'stats')
    return (
      <button className={`shelf-stats${main.items.length === 1 ? ' is-one' : ''}`} onClick={onOpen}>
        {main.items.slice(0, 4).map((it, i) => (
          <span key={i}>
            <b>{it.value}</b>
            <em>{it.label}</em>
          </span>
        ))}
      </button>
    );
  // шаги с датами — сроки: сколько дней осталось, ближайший первым; считается само, каждый день заново
  const dated = main.items.map((it) => ({ it, n: daysTo(it.at) })).filter((x) => x.n != null && x.it.state !== 'done') as { it: (typeof main.items)[number]; n: number }[];
  if (dated.length)
    return (
      <button className="shelf-dates" onClick={onOpen}>
        {dated
          .sort((a, b) => a.n - b.n)
          .slice(0, 4)
          .map(({ it, n }, i) => (
            <span key={i} className={n < 0 ? 'is-late' : ''}>
              <b>{n === 0 ? t('сегодня', 'today') : n < 0 ? t(`−${-n} ${plural(-n, 'день', 'дня', 'дней')}`, `${-n}d late`) : t(`${n} ${plural(n, 'день', 'дня', 'дней')}`, `${n}d`)}</b>
              <em>{it.title}</em>
            </span>
          ))}
      </button>
    );
  // шаги без дат — ход дела: сколько сделано и что идёт сейчас
  const done = main.items.filter((it) => it.state === 'done').length;
  const now = main.items.find((it) => it.state === 'now') ?? main.items.find((it) => it.state !== 'done');
  return (
    <button className="shelf-steps" onClick={onOpen}>
      <span>
        <b>{done}</b>
        <em>
          {t('из', 'of')} {main.items.length} {t('готово', 'done')}
        </em>
      </span>
      <i style={{ ['--p' as string]: main.items.length ? done / main.items.length : 0 }} />
      {now && <em className="shelf-now">{now.title}</em>}
    </button>
  );
}

/** Видео в виджете: без звука и без автозапуска (правило 14), пуск, кадр назад и вперёд, на весь экран. Правая кнопка — меню картинки и видео. */
function ShelfVideo({ src, poster }: { src: string; poster?: string }) {
  const t = useT();
  const v = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [zoom, setZoom] = useState<number | null>(null);
  const toggle = () => {
    const el = v.current;
    if (!el) return;
    if (el.paused) void el.play().catch(() => {});
    else el.pause();
  };
  const step = (d: number) => {
    const el = v.current;
    if (!el) return;
    el.pause();
    el.currentTime = clamp(el.currentTime + d / 24, 0, Number.isFinite(el.duration) ? el.duration : 0);
  };
  return (
    <div className="shelf-video">
      <video
        ref={v}
        src={NOMEDIA ? undefined : media(src)}
        data-src={src}
        poster={poster ? media(poster) : undefined}
        muted
        playsInline
        preload="metadata"
        loop
        onClick={toggle}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
      />
      <div className="shelf-vctl">
        <button onClick={() => step(-1)} title={t('Кадр назад', 'Frame back')} aria-label={t('Кадр назад', 'Frame back')}>
          <Icon name="left" size={13} />
        </button>
        <button onClick={toggle} title={playing ? t('Пауза', 'Pause') : t('Пуск', 'Play')} aria-label={playing ? t('Пауза', 'Pause') : t('Пуск', 'Play')}>
          <Icon name={playing ? 'pause' : 'play'} size={13} />
        </button>
        <button onClick={() => step(1)} title={t('Кадр вперёд', 'Frame forward')} aria-label={t('Кадр вперёд', 'Frame forward')}>
          <Icon name="right" size={13} />
        </button>
        <span />
        <button onClick={() => setZoom(0)} title={t('На весь экран', 'Full screen')} aria-label={t('На весь экран', 'Full screen')}>
          <Icon name="fit" size={13} />
        </button>
      </div>
      <Lightbox items={[{ src }]} index={zoom} onIndex={setZoom} />
    </div>
  );
}

const say = (text: string) => set((s) => ({ toast: { text, undo: false, n: (s.toast?.n ?? 0) + 1 } }));

/** Таблица в виджете: первые строки, сортировка нажатием на столбец (числа — как числа), копировать всю таблицу. */
function ShelfTable({ b, onOpen }: { b: Extract<Block, { type: 'table' }>; onOpen: () => void }) {
  const t = useT();
  const [sort, setSort] = useState<{ col: number; dir: 1 | -1 } | null>(null);
  const num = (x: string) => {
    const n = parseFloat(String(x).replace(/\s/g, '').replace(',', '.').replace(/[^0-9.+-]/g, ''));
    return Number.isFinite(n) ? n : null;
  };
  const rows = useMemo(() => {
    if (!sort) return b.rows;
    const { col, dir } = sort;
    return [...b.rows].sort((x, y) => {
      const a = num(x[col] ?? ''), c = num(y[col] ?? '');
      if (a != null && c != null) return (a - c) * dir;
      return String(x[col] ?? '').localeCompare(String(y[col] ?? ''), undefined, { numeric: true }) * dir;
    });
  }, [b.rows, sort]);
  const click = (col: number) => setSort((s) => (s?.col !== col ? { col, dir: 1 } : s.dir === 1 ? { col, dir: -1 } : null));
  const copy = () => {
    const tsv = [b.columns, ...rows].map((r) => r.map((c) => String(c ?? '').replace(/\s+/g, ' ')).join('\t')).join('\n');
    void navigator.clipboard?.writeText(tsv).then(
      () => say(t('Таблица скопирована', 'Table copied')),
      () => say(t('Не скопировалось: окно не в фокусе', 'Not copied: the window is not focused')),
    );
  };
  const MAX = 6;
  return (
    <div className="shelf-table">
      <table>
        <thead>
          <tr>
            {b.columns.map((c, i) => (
              <th key={i} onClick={() => click(i)} className={sort?.col === i ? 'is-sort' : ''} title={t('Сортировать', 'Sort')}>
                {c}
                {sort?.col === i ? (sort.dir === 1 ? ' ↑' : ' ↓') : ''}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, MAX).map((r, i) => (
            <tr key={i}>
              {b.columns.map((_, j) => (
                <td key={j}>{r[j]}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="shelf-tfoot">
        {rows.length > MAX ? <button onClick={onOpen}>{t(`ещё ${rows.length - MAX}`, `${rows.length - MAX} more`)}</button> : <span />}
        <button onClick={copy} title={t('Копировать таблицу', 'Copy the table')} aria-label={t('Копировать таблицу', 'Copy the table')}>
          <Icon name="copy" size={13} />
        </button>
      </div>
    </div>
  );
}
