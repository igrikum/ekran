import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { animate, motion, useMotionValue, useMotionValueEvent, useTransform } from 'motion/react';
import { load, reducedMotion, track, useStore, useT } from '../store';
import { fmtWhen, groupOf, media, post } from '../lib';
import type { Block, Bubble, Report } from '../types';
import { Icon } from '../ui/Icon';
import { PlayFrame } from '../ui/PlayFrame';
import { Art } from '../report/blocks';
import { Boundary } from '../ui/Boundary';
import './sort.css';

/**
 * Разбор Копилки по одной карточке: → беру, ← убрать, ↓ потом.
 * Каждое решение сразу меняет данные теми же действиями, что и кнопки в Копилке: «Беру» — статус «новая»,
 * «Убрать» — на Изнанку. «Потом» данных не трогает: идея остаётся в Копилке. Отмена (⌘Z или название в корзине)
 * просит сервер отменить ровно это решение — история пузыря остаётся чистой.
 */
type V = 'take' | 'drop' | 'later';
const FLY: Record<V, [number, number]> = { take: [1, 0], drop: [-1, 0], later: [0, 1] };
const ORDER: V[] = ['take', 'later', 'drop'];

/** Когда идею отложили: последний переход в Копилку, иначе — когда пузырь завели. */
const putAside = (b: Bubble) => [...(b.history ?? [])].reverse().find((h) => h.type === 'status' && h.to === 'idea')?.at ?? b.createdAt;

/** Сценка идеи — первый рисунок или живая сценка из её отчёта (как у пунктов «Что нового»). Нет — карточка без сценки. */
type SceneBlock = Extract<Block, { type: 'art' }> | Extract<Block, { type: 'play' }>;
const sceneOf = (r?: Report) => r?.blocks.find((x): x is SceneBlock => (x.type === 'art' || x.type === 'play') && !x.under && x.role !== 'more');

const dirOf = (x: number, y: number): V | null => {
  if (Math.abs(x) > 18) return Math.abs(x) >= y ? (x > 0 ? 'take' : 'drop') : 'later';
  if (y > 18) return 'later';
  return null;
};

export function Sort({ ids, onClose }: { ids: string[]; onClose: () => void }) {
  const t = useT();
  const lang = useStore((s) => s.settings.lang);
  // пометки в истории задачи — на языке содержимого экрана, а не кнопок
  const content = useStore((s) => s.settings.content);
  const tc = (ru: string, en: string) => (content === 'en' ? en : ru);
  const graph = useStore((s) => s.data.graph)!;
  const reports = useStore((s) => s.data.reports);
  const reduced = useStore(reducedMotion);
  const NAME: Record<V, string> = { take: t('Беру', 'Take'), later: t('Потом', 'Later'), drop: t('Убрать', 'Drop') };

  const [total] = useState(ids.length);
  const [queue, setQueue] = useState(ids);
  const [log, setLog] = useState<{ id: string; v: V }[]>([]);
  const [flying, setFlying] = useState<{ key: string; id: string; v: V; x: number; y: number }[]>([]);
  const [from, setFrom] = useState<Record<string, V>>({});
  const [pending, setPending] = useState<Record<string, number>>({});
  const [got, setGot] = useState<{ v: V; n: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const started = useRef(Date.now());
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const seq = useRef(0);

  // Карточка помнит пузырь, даже когда он ушёл из Копилки: в корзине «Убрать» он уже на Изнанке.
  const cache = useRef(new Map<string, Bubble>());
  for (const b of graph.bubbles) if (ids.includes(b.id)) cache.current.set(b.id, b);

  // Пока разбирали, Claude мог сам взять или снять идею — такую карточку не показываем.
  const gone = (id: string) => {
    if (pending[id]) return false;
    const b = graph.bubbles.find((x) => x.id === id);
    return !b || b.status !== 'idea' || !!b.archived;
  };
  const live = queue.filter((id) => !gone(id));
  const counts = { take: 0, later: 0, drop: 0 } as Record<V, number>;
  for (const h of log) counts[h.v]++;
  const decided = log.length;
  const finished = live.length === 0;

  /** Действия уходят на сервер по одному и в том же порядке, что и решения: так отмена попадает в своё. */
  const run = (id: string, fn: () => Promise<unknown>, onFail: () => void) => {
    setPending((p) => ({ ...p, [id]: (p[id] ?? 0) + 1 }));
    chain.current = chain.current
      .then(fn)
      .then(() => load())
      .catch((e: Error) => {
        setErr(e.message);
        onFail();
      })
      .finally(() =>
        setPending((p) => {
          const n = { ...p };
          if (--n[id] <= 0) delete n[id];
          return n;
        }),
      );
  };

  const decide = (v: V, drag?: { x: number; y: number }) => {
    const id = live[0];
    if (!id) return;
    setErr(null);
    setQueue((q) => q.filter((x) => x !== id));
    setLog((l) => [...l, { id, v }]);
    setFlying((f) => [...f, { key: `${id}-${++seq.current}`, id, v, x: drag?.x ?? 0, y: drag?.y ?? 0 }]);
    setFrom((f) => {
      const n = { ...f };
      delete n[id];
      return n;
    });
    setGot({ v, n: seq.current });
    const undoLocal = () => {
      setLog((l) => l.filter((h) => !(h.id === id && h.v === v)));
      setQueue((q) => [id, ...q.filter((x) => x !== id)]);
    };
    if (v === 'take') run(id, () => post({ type: 'status', id, status: 'new', note: tc('Взято при разборе Копилки', 'Taken while sorting the Stash') }), undoLocal);
    if (v === 'drop') run(id, () => post({ type: 'archive', id, reason: tc('Снято при разборе Копилки', 'Dropped while sorting the Stash') }), undoLocal);
  };

  /** Вернуть карточку в стопку: отменить решение по ней. Сервер отменяет ровно его, даже если оно не последнее. */
  const bringBack = (id: string) => {
    const h = [...log].reverse().find((x) => x.id === id);
    if (!h) return;
    setErr(null);
    setLog((l) => l.filter((x) => x !== h));
    setFrom((f) => ({ ...f, [id]: h.v }));
    setQueue((q) => [id, ...q.filter((x) => x !== id)]);
    if (h.v === 'later') return;
    run(
      id,
      async () => {
        const r = (await post({ type: 'undo', id, kind: h.v === 'take' ? 'status' : 'archive' })) as { kind: string | null; failed?: string };
        if (r.failed) throw new Error(r.failed);
        // экран перезапускали — сервер отмену забыл; возвращаем обратным действием
        if (!r.kind) await post(h.v === 'take' ? { type: 'status', id, status: 'idea', note: tc('Возвращено при разборе Копилки', 'Returned while sorting the Stash') } : { type: 'restore', id });
      },
      () => {
        setQueue((q) => q.filter((x) => x !== id));
        setLog((l) => [...l, h]);
      },
    );
  };
  const undo = () => {
    const h = log[log.length - 1];
    if (h) bringBack(h.id);
  };

  const close = () => {
    track('sort', { x: `${counts.take}/${counts.drop}/${counts.later}/${live.length}`, s: (Date.now() - started.current) / 1000 });
    onClose();
  };

  // Клавиши разбора перехватываются раньше общих: Esc не уводит из Копилки, ⌘Z отменяет решение, а не что-то другое.
  const keys = useRef({ decide, undo, close, finished });
  keys.current = { decide, undo, close, finished };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      e.stopPropagation();
      const k = keys.current;
      const v = ({ ArrowRight: 'take', ArrowLeft: 'drop', ArrowDown: 'later' } as Record<string, V>)[e.key];
      let done = true;
      if (e.key === 'Escape') k.close();
      else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') k.undo();
      else if (e.key === 'Backspace') k.undo();
      else if (v && !e.metaKey && !e.ctrlKey) k.decide(v);
      else if (e.key === 'Enter' && k.finished) k.close();
      else done = false;
      if (done) e.preventDefault();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const info = (id: string) => {
    const b = cache.current.get(id);
    const g = groupOf(graph, b);
    return { b, topic: g ? (lang === 'en' ? g.titleEn : g.title) ?? g.title : b?.category ?? '', hue: g?.hue ?? 265, scene: sceneOf(reports[id]) };
  };
  const binRows = (v: V) => log.filter((h) => h.v === v);

  return (
    <>
      <motion.div className="spot-scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={close} />
      <div className="modal-wrap">
        <motion.section
          className="modal glass sort"
          role="dialog"
          aria-label={t('Разбор Копилки по одной', 'Sorting the Stash one by one')}
          initial={{ opacity: 0, scale: 0.95, y: 16 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.97, transition: { duration: 0.12 } }}
          transition={{ type: 'spring', stiffness: 340, damping: 30 }}
        >
          <header className="sort-head">
            <h2>{t('Разбор по одной', 'One by one')}</h2>
            <div className="sort-prog" aria-hidden>
              {ORDER.map((v) => (
                <i key={v} className={`p-${v}`} style={{ width: `${(counts[v] / Math.max(1, total)) * 100}%` }} />
              ))}
            </div>
            <span className="sort-count">
              {decided} {t('из', 'of')} {decided + live.length}
            </span>
            <button className="tool sheet-close" onClick={close} title={t('Выйти — Esc. Решения уже сохранены', 'Leave — Esc. Decisions are already saved')}>
              <Icon name="close" />
            </button>
          </header>

          <div className="sort-main">
            <div>
              <div className={`sort-stack${live[0] && info(live[0]).scene ? ' tall' : ''}`}>
                {live
                  .slice(0, 3)
                  .map((id, i) => ({ id, i }))
                  .reverse()
                  .map(({ id, i }) => (
                    <Card key={id} {...info(id)} i={i} from={from[id]} reduced={reduced} names={NAME} lang={lang} onDecide={i === 0 ? decide : undefined} />
                  ))}
                {flying.map((f) => (
                  <Flying key={f.key} {...info(f.id)} f={f} names={NAME} lang={lang} reduced={reduced} onDone={() => setFlying((x) => x.filter((y) => y.key !== f.key))} />
                ))}
                {finished && (
                  <motion.div className="sort-end" initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: reduced ? 0 : 0.18, type: 'spring', stiffness: 300, damping: 28 }}>
                    <b>{decided ? t(`Разобрано ${decided}`, `Sorted ${decided}`) : t('В Копилке пусто', 'The Stash is empty')}</b>
                    {decided > 0 && (
                      <span>
                        {t(`беру ${counts.take}, убрал ${counts.drop}, потом ${counts.later}`, `taken ${counts.take}, dropped ${counts.drop}, later ${counts.later}`)}
                      </span>
                    )}
                    <button className="sort-done" onClick={close} autoFocus>
                      {t('Готово', 'Done')}
                    </button>
                  </motion.div>
                )}
              </div>
              <div className="sort-acts">
                {(['drop', 'later', 'take'] as V[]).map((v) => (
                  <button key={v} className={`sort-act a-${v}${got?.v === v ? ' flash' : ''}`} disabled={finished} onClick={() => decide(v)} title={NAME[v]}>
                    <span className="sort-dot">
                      <Icon name={v === 'take' ? 'check' : v === 'drop' ? 'close' : 'clock'} size={20} stroke={2.2} />
                    </span>
                    <span>
                      {NAME[v]}
                      <kbd className="kbd">{v === 'take' ? '→' : v === 'drop' ? '←' : '↓'}</kbd>
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <aside className="sort-bins">
              {ORDER.map((v) => (
                <div key={got?.v === v ? `${v}-${got.n}` : v} className={`sort-bin b-${v}${got?.v === v ? ' got' : ''}`}>
                  <h4>
                    <i />
                    {NAME[v]}
                    <b>{counts[v]}</b>
                  </h4>
                  <ul>
                    {binRows(v).map((h) => (
                      <li key={h.id}>
                        <button onClick={() => bringBack(h.id)} title={t('Вернуть в стопку', 'Put back on the stack')}>
                          <span>{cache.current.get(h.id)?.title ?? h.id}</span>
                          <Icon name="restore" size={13} />
                        </button>
                      </li>
                    ))}
                  </ul>
                  {!counts[v] && <p className="sort-none">{t('пусто', 'empty')}</p>}
                </div>
              ))}
            </aside>
          </div>

          <footer className="sort-foot">
            <button className="sort-ghost" onClick={undo} disabled={!log.length} title="⌘Z">
              <Icon name="restore" size={14} />
              {t('Вернуть', 'Undo')}
            </button>
            <span className={`sort-hint${err ? ' bad' : ''}`}>
              {err ?? (finished && decided ? t('Решения уже сохранены. Передумал — нажми на название справа.', 'Decisions are already saved. Changed your mind — click the title on the right.') : null) ?? t('Тяни карточку или жми стрелки. Передумал — нажми на название справа.', 'Drag the card or press the arrows. Changed your mind — click the title on the right.')}
            </span>
          </footer>
        </motion.section>
      </div>
    </>
  );
}

type CardInfo = { b?: Bubble; topic: string; hue: number; scene?: SceneBlock; names: Record<V, string>; lang: 'ru' | 'en'; reduced: boolean };

/** Сценка целиком в рамке: выше рамки — уменьшается, ниже — встаёт по середине. */
function Fit({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [f, setF] = useState({ s: 1, dy: 0 });
  useLayoutEffect(() => {
    const b = box.current;
    const el = inner.current;
    if (!b || !el) return;
    const fit = () => {
      const H = b.clientHeight;
      const h = el.offsetHeight;
      if (!h || !H) return;
      const s = Math.min(1, H / h);
      setF({ s, dy: Math.max(0, (H - h * s) / 2) });
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    ro.observe(b);
    return () => ro.disconnect();
  }, []);
  return (
    <div className="sort-fit" ref={box}>
      <div ref={inner} className="sort-fit-in" style={{ transform: `translateY(${f.dy}px) scale(${f.s})` }}>
        {children}
      </div>
    </div>
  );
}

/**
 * Сценка на карточке. Она только показывает — потрогать её можно в отчёте идеи. Здесь она «инертна»: не ловит мышь и фокус,
 * поэтому карточку можно тянуть и за сценку, а стрелки разбора работают и после щелчка по ней.
 * live=false — пустая рамка: третья карточка в стопке и улетающая не открывают свою страничку.
 */
function SceneBox({ scene, title, live }: { scene: SceneBlock; title: string; live: boolean }) {
  return (
    <div className="sort-scene" inert>
      {live && scene.type === 'play' && (
        <Fit>
          <PlayFrame url={media(scene.src)} title={scene.caption || title} height={scene.height ?? 240} className="sort-play" missing="" />
        </Fit>
      )}
      {live && scene.type === 'art' && (
        <Fit>
          <Boundary resetKey={scene.changedAt} fallback={() => null}>
            <Art b={{ ...scene, caption: undefined }} />
          </Boundary>
        </Fit>
      )}
    </div>
  );
}

function Face({ b, topic, hue, lang, stamp, scene, live = true }: { b?: Bubble; topic: string; hue: number; lang: 'ru' | 'en'; stamp: ReactNode; scene?: SceneBlock; live?: boolean }) {
  return (
    <div className={`sort-face hue${scene ? ' has-scene' : ''}`} style={{ ['--h' as string]: hue }}>
      {scene && <SceneBox scene={scene} title={b?.title ?? ''} live={live} />}
      <div className="sort-meta">
        <span className="sort-topic">
          <span className="dot" />
          {topic}
        </span>
        {b && <span className="sort-when">{fmtWhen(putAside(b), lang)}</span>}
      </div>
      <h3>{b?.title}</h3>
      {b?.summary && <p>{b.summary}</p>}
      {stamp}
    </div>
  );
}

/** Карточка в стопке. Верхнюю можно утянуть мышью: вправо — беру, влево — убрать, вниз — потом. */
function Card({ i, from, onDecide, ...c }: CardInfo & { i: number; from?: V; onDecide?: (v: V, drag?: { x: number; y: number }) => void }) {
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const rotate = useTransform(x, (v) => v * 0.05);
  const power = useTransform([x, y], ([a, b]) => Math.min(1, Math.max(Math.abs(a as number) / 110, (b as number) / 90)));
  const stampScale = useTransform(power, (k) => 0.85 + 0.15 * k);
  const [dir, setDir] = useState<V | null>(null);
  const follow = () => setDir(dirOf(x.get(), y.get()));
  useMotionValueEvent(x, 'change', follow);
  useMotionValueEvent(y, 'change', follow);

  const [fx, fy] = from ? FLY[from] : [0, 0];
  const initial = from ? { opacity: 0, x: fx * 420, y: fy * 220, rotate: fx * 14, scale: 1 } : { opacity: 0, y: (i + 1) * 9, scale: 1 - (i + 1) * 0.04 };
  const top = !!onDecide;
  return (
    <motion.div
      className="sort-slot"
      style={{ zIndex: 10 - i }}
      initial={c.reduced ? false : initial}
      animate={{ opacity: 1, x: 0, y: i * 9, rotate: 0, scale: 1 - i * 0.04 }}
      transition={{ type: 'spring', stiffness: 320, damping: 30 }}
    >
      <motion.div
        className={`sort-card${top ? ' top' : i === 1 ? ' next' : ' under'}`}
        style={{ x, y, rotate }}
        drag={top}
        dragMomentum={false}
        dragConstraints={{ top: -30 }}
        dragElastic={{ top: 0.15, left: 1, right: 1, bottom: 1 }}
        onDragEnd={(_, info) => {
          const dx = x.get();
          const dy = y.get();
          const fling = Math.abs(info.velocity.x) > 900 && Math.abs(dx) > 30;
          if (onDecide && (Math.abs(dx) > 110 || dy > 90 || fling)) onDecide(Math.abs(dx) >= dy || fling ? (dx > 0 ? 'take' : 'drop') : 'later', { x: dx, y: dy });
          else {
            animate(x, 0, { type: 'spring', stiffness: 420, damping: 32 });
            animate(y, 0, { type: 'spring', stiffness: 420, damping: 32 });
          }
        }}
      >
        <Face {...c} live={i < 2} stamp={top && dir && <motion.span className={`sort-stamp s-${dir}`} style={{ opacity: power, scale: stampScale }}>{c.names[dir]}</motion.span>} />
      </motion.div>
    </motion.div>
  );
}

/** Решённая карточка улетает в свою сторону со штампом решения. */
function Flying({ f, onDone, ...c }: CardInfo & { f: { v: V; x: number; y: number }; onDone: () => void }) {
  const [fx, fy] = FLY[f.v];
  return (
    <motion.div
      className="sort-slot fly"
      initial={{ x: f.x, y: f.y, rotate: f.x * 0.05, opacity: 1 }}
      animate={{ x: f.x + fx * 560, y: f.y + fy * 280, rotate: fx * 18 + f.x * 0.04, opacity: 0 }}
      transition={{ duration: c.reduced ? 0.01 : 0.4, ease: [0.3, 0.6, 0.3, 1] }}
      onAnimationComplete={onDone}
    >
      <div className="sort-card">
        <Face {...c} live={false} stamp={<span className={`sort-stamp s-${f.v}`}>{c.names[f.v]}</span>} />
      </div>
    </motion.div>
  );
}
