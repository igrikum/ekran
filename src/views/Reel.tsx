import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { actions, get, reducedMotion, set, useStore, useT } from '../store';
import { answeredOf, asleep, bubbleHue, fixOpenKey, isFixOption, passedOf, changesSince, claudeTurn, groupOf, media, queueOf } from '../lib';
import type { Block, Bubble, Comment, Message, Report } from '../types';
import { Icon } from '../ui/Icon';
import { Composer } from '../report/ReportSheet';
import { Art, Inline } from '../report/blocks';
import { roundsOf } from '../report/arch';
import { Boundary } from '../ui/Boundary';
import { PlayFrame } from '../ui/PlayFrame';
import { putDraft } from '../draft';

/* ───────────── Сводка «Пока тебя не было» ─────────────
   Окно-карусель над живым графом. Граф за ним мягко размыт и притушен, а пузырь текущей карточки виден ясно —
   в нём «окно» в дымке и мерцающее кольцо его цвета; если пузырь стоит под окном, граф плавно отъезжает, чтобы он встал сбоку.
   Карточка: сверху живая сценка (рисунок задачи из отчёта, нет его — простая сценка по виду задачи), метка вида с точкой,
   крупное название, одна-две фразы, внизу настоящие кнопки ответа. Ответил — галочка, горсть точек цвета задачи, следующая.
   Последняя — «На сегодня всё»: что идёт и что следом, номерами очереди в цветах задач.
   Решение 247 — сторис: сначала «посмотреть» (готовое, новое) — листается само, полоски сверху, держишь мышь — пауза;
   потом «решить» — вопросы, они ждут ответа. Листать можно и самому (‹ ›, точки, стрелки, свайп, колесо вбок), Esc закрывает.
   Слова пользователя: «когда приходишь на граф, такая карусель с обновлениями, что случилось на графе, пока тебя не было». */

export function finish() {
  set({ morning: 'off' });
  void actions.visit();
}

/** Ушёл в отчёт: граф летит к пузырю сам, прежний вид камеры не возвращаем. */
let leaving = false;
function openReport(id: string) {
  leaving = true;
  finish();
  actions.fly('bubble', id);
  actions.openBubble(id);
}

export type SlideKind = 'ask' | 'done' | 'news' | 'intro' | 'tray';
export type Slide = { id: string; kind: SlideKind; bubble: Bubble; what?: string };
type Q = { blockId?: string; id?: string; question: string; hint?: string; options: string[] };

/** Открытые вопросы пузыря: из блоков needs, на которые ещё нет его ответа. Вопросы с готовыми ответами — раньше. */
function openQs(b: Bubble, report: Report | undefined, comments: Comment[]): Q[] {
  if (b.archived || asleep(b) || (b.status !== 'waiting' && b.status !== 'blocked')) return [];
  const answered = answeredOf(comments, b.id);
  const passed = passedOf(report, comments, b.id, get().data.messages);
  const out: Q[] = [];
  let any = false;
  for (const blk of report?.blocks ?? []) {
    if (blk.type !== 'needs') continue;
    for (const q of blk.items) {
      any = true;
      // отложенный Claude вопрос (later) ответа пока не ждёт — та же мерка, что под полем ввода (пузырь logic-audit-3)
      if (!answered.has(q.id) && !q.dropped && !q.later && !passed.has(q.id)) out.push({ blockId: blk.id, id: q.id, question: q.question, hint: q.hint, options: q.options ?? [] });
    }
  }
  // вопроса в отчёте нет вовсе, а пузырь ждёт — спрашиваем тем, что записано в «нужно от тебя»
  if (!any && b.needs) out.push({ question: b.needs, options: [] });
  return out.sort((a, c) => (a.options.length ? 0 : 1) - (c.options.length ? 0 : 1));
}

/** Слайды фиксируются при входе: пока он листает, порядок не прыгает. Сначала — посмотреть: готовое и новое (листается само, как сторис);
 *  в конце — решить: вопросы с самым коротким выбором (решение 247, пользователь: «захожу, и ты мне сразу предлагаешь что-то решить»). */
export function buildSlides(withNews: boolean): Slide[] {
  const s = get();
  const g = s.data.graph;
  if (!g) return [];
  const ask: { s: Slide; n: number }[] = [];
  const done: Slide[] = [];
  for (const b of g.bubbles) {
    if (b.archived) continue;
    const qs = openQs(b, s.data.reports[b.id], s.data.comments);
    if (qs.length) ask.push({ s: { id: b.id, kind: 'ask', bubble: b }, n: qs[0].options.length || 99 });
    // готовый шаг живой цели — не отдельная карточка: он внутри цели (решение 277)
    else if (b.status === 'done' && !(b.goal && g.bubbles.some((x) => x.id === b.goal && !x.archived))) done.push({ id: b.id, kind: 'done', bubble: b });
  }
  ask.sort((a, b) => a.n - b.n);
  done.sort((a, b) => +new Date(b.bubble.updatedAt) - +new Date(a.bubble.updatedAt));
  const show: Slide[] = [...done];
  if (withNews) {
    const have = new Set([...show, ...ask.map((x) => x.s)].map((x) => x.id));
    for (const c of changesSince(g, s.data.comments, s.since, s.settings.lang, s.acks, s.unread)) if (!have.has(c.bubble.id) && !c.bubble.archived && !(c.bubble.goal && g.bubbles.some((x) => x.id === c.bubble.goal && !x.archived))) show.push({ id: c.bubble.id, kind: 'news', bubble: c.bubble, what: c.what });
  }
  const asks = ask.map((x) => x.s);
  // заставка «Пока тебя не было» со счётчиками — первой; плитки всех решений — перед вопросами (решение 247, шаг 2)
  const stub = g.bubbles[0];
  const intro: Slide[] = show.length || asks.length ? [{ id: '__intro', kind: 'intro', bubble: stub }] : [];
  const tray: Slide[] = asks.length > 1 ? [{ id: '__tray', kind: 'tray', bubble: stub }] : [];
  return [...intro, ...show, ...tray, ...asks];
}

/* ───────────── текст карточки ───────────── */
const plain = (s: string) =>
  s
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*`]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
function cut(s: string, n: number) {
  if (s.length <= n) return s;
  const sp = s.lastIndexOf(' ', n);
  return `${s.slice(0, sp > n * 0.6 ? sp : n).replace(/[\s,.;:—–-]+$/, '')}…`;
}
const same = (a: string, b: string) => a.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '') === b.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
/** Одна-две фразы: главная фраза отчёта; нет её — его первые слова или описание задачи. */
function phraseOf(b: Bubble, report: Report | undefined, comments: Comment[], messages: Message[]) {
  const did = plain(report?.tldr || '');
  if (did) return cut(did, 210);
  const first = roundsOf(b, report, comments, messages)[0]?.said[0]?.text || b.quote || '';
  return cut(plain(!first || same(first, b.title) ? b.summary || '' : `«${first}»`), 210);
}

/* ───────────── сценка карточки ───────────── */
type SceneBlock = Extract<Block, { type: 'art' }> | Extract<Block, { type: 'play' }>;
const isVideo = (src: string) => /\.(mp4|webm|mov|m4v)(\?|#|$)/i.test(src);
/** Первая картинка отчёта. У видео берём обложку: само видео в карточке не играем. */
function leadImage(r: Report | undefined): string | null {
  const still = (it?: { src: string; poster?: string }) => (!it ? undefined : isVideo(it.src) ? it.poster : it.src);
  for (const b of r?.blocks ?? []) {
    if (b.role === 'more' || b.under) continue;
    if (b.type === 'compare') {
      const src = still(b.after) ?? b.items?.map(still).find(Boolean);
      if (src) return src;
    }
    if (b.type === 'gallery' || b.type === 'pano') {
      const src = b.items.map(still).find(Boolean);
      if (src) return src;
    }
    if (b.type === 'video' && b.poster) return b.poster;
  }
  return null;
}

/** Рисунок целиком в рамке сценки: выше рамки — уменьшается, ниже — встаёт по середине. */
function Fit({ children }: { children: React.ReactNode }) {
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
      const s = Math.min(1, (H - 16) / h);
      setF({ s, dy: Math.max(0, (H - h * s) / 2) });
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    ro.observe(b);
    return () => ro.disconnect();
  }, []);
  return (
    <div className="reel-fit" ref={box}>
      <div ref={inner} className="reel-fit-in" style={{ transform: `translateY(${f.dy}px) scale(${f.s})` }}>
        {children}
      </div>
    </div>
  );
}

/** Сценка-заглушка, если в отчёте нет рисунка: пузырь цвета задачи и одно действие по виду — галочка, вопрос, искры. */
function Stub({ kind }: { kind: SlideKind }) {
  return (
    <svg className={`reel-stub is-${kind}`} viewBox="0 0 440 190" aria-hidden="true">
      <defs>
        <radialGradient id={`rs-${kind}`} cx="35%" cy="30%" r="75%">
          <stop offset="0" stopColor="#fff" stopOpacity="0.55" />
          <stop offset="0.45" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
      </defs>
      {/* соседи по группе — дымкой */}
      <g className="rs-mates">
        <circle cx="128" cy="70" r="13" />
        <circle cx="112" cy="122" r="9" />
        <circle cx="352" cy="146" r="12" />
        <circle cx="306" cy="150" r="7" />
      </g>
      <circle className="rs-halo" cx="220" cy="95" r="58" />
      <g className="rs-bub">
        <circle cx="220" cy="95" r="44" />
        <circle cx="220" cy="95" r="44" fill={`url(#rs-${kind})`} className="rs-gloss" />
      </g>
      {kind === 'done' && <path className="rs-check" d="M200 96 l14 14 l27 -30" />}
      {kind === 'ask' && (
        <g className="rs-ask">
          <path className="rs-tail" d="M262 70 q22 -34 64 -30 q30 3 30 26 q0 24 -32 26 l-22 1 l-14 14 l2 -16 q-30 -4 -28 -21z" />
          <circle className="rs-d1" cx="291" cy="68" r="4.5" />
          <circle className="rs-d2" cx="307" cy="68" r="4.5" />
          <circle className="rs-d3" cx="323" cy="68" r="4.5" />
        </g>
      )}
      {kind === 'news' && (
        <g className="rs-sparks">
          {[0, 60, 120, 180, 240, 300].map((a) => (
            <circle key={a} cx={220 + Math.cos((a * Math.PI) / 180) * 70} cy={95 + Math.sin((a * Math.PI) / 180) * 70} r="4" style={{ ['--a' as string]: `${a}deg` }} />
          ))}
        </g>
      )}
    </svg>
  );
}

function Scene({ slide, report, kind }: { slide: Slide; report: Report | undefined; kind: SlideKind }) {
  const t = useT();
  const blk = report?.blocks.find((x): x is SceneBlock => (x.type === 'art' || x.type === 'play') && !x.under && x.role !== 'more');
  const img = blk ? null : leadImage(report);
  if (blk?.type === 'art')
    return (
      <div className="reel-scene">
        <Fit>
          <Boundary resetKey={blk.changedAt} fallback={() => null}>
            <Art b={{ ...blk, caption: undefined }} />
          </Boundary>
        </Fit>
      </div>
    );
  if (blk?.type === 'play')
    return (
      <div className="reel-scene is-play">
        <Fit>
          <PlayFrame
            url={media(blk.src)}
            title={blk.caption || slide.bubble.title}
            height={blk.height ?? 420}
            className="reel-play"
            missing={t('Сценка не открылась', 'The scene did not open')}
            onTake={async (text) => {
              await actions.comment(slide.id, text, { blockId: blk.id });
            }}
          />
        </Fit>
      </div>
    );
  if (img)
    return (
      <div className="reel-scene is-img">
        <img src={media(img)} alt="" draggable={false} />
      </div>
    );
  return (
    <div className="reel-scene is-stub">
      <Stub kind={kind} />
    </div>
  );
}

/* ───────────── отклик на ответ ───────────── */
/** Горсть точек цвета задачи (без жёлтого) из нажатой кнопки — подтверждение, что ответ ушёл. WAAPI, только transform и opacity. */
function burst(layer: HTMLElement | null, x: number, y: number) {
  if (!layer) return;
  const colors = ['var(--c-accent)', 'oklch(0.7 0.18 var(--h2))', 'var(--ok)'];
  for (let k = 0; k < 16; k++) {
    const el = document.createElement('i');
    const a = ((-90 + (Math.random() - 0.5) * 150) * Math.PI) / 180;
    const r = 40 + Math.random() * 70;
    const sz = 4 + Math.random() * 4;
    el.style.cssText = `left:${x}px;top:${y}px;width:${sz}px;height:${sz}px;background:${colors[k % colors.length]}`;
    layer.appendChild(el);
    el.animate(
      [
        { transform: 'translate(-50%, -50%) scale(0.4)', opacity: 1 },
        { transform: `translate(-50%, -50%) translate(${Math.cos(a) * r}px, ${Math.sin(a) * r + 24}px) scale(0.8)`, opacity: 0 },
      ],
      { duration: 620 + Math.random() * 260, easing: 'cubic-bezier(0.16, 0.72, 0.32, 1)', fill: 'forwards' },
    ).onfinish = () => el.remove();
  }
}

/* ───────────── пузырь на графе за окном ───────────── */
type EngNode = { x: number; y: number; r: number };
type Eng = {
  byId: Map<string, EngNode>;
  target: { x: number; y: number; k: number };
  cam: { x: number; y: number; k: number };
  w: number;
  h: number;
  inset: { top: number; bottom: number; left: number; right: number };
  go: (x: number, y: number, k: number, animated?: boolean) => void;
  toScreen: (x: number, y: number) => { x: number; y: number };
};
const engine = () => (window as unknown as { __engine?: Eng }).__engine;
const graphRoot = () => document.querySelector<HTMLElement>('.graph[data-side="front"]');
/** Где пузырь на экране сейчас: по самому пузырю, а если он не нарисован (далёкий вид) — по координатам движка. */
function spotOf(e: Eng, id: string): { x: number; y: number; r: number } | null {
  const root = graphRoot();
  if (!root) return null;
  const el = root.querySelector<HTMLElement>(`.bubble[data-id="${CSS.escape(id)}"]`);
  if (el && el.style.visibility !== 'hidden') {
    const body = el.querySelector<HTMLElement>('.bubble-body') ?? el;
    const b = body.getBoundingClientRect();
    if (b.width > 2) return { x: b.left + b.width / 2, y: b.top + b.height / 2, r: b.width / 2 };
  }
  const n = e.byId.get(id);
  if (!n) return null;
  const g = root.getBoundingClientRect();
  const p = e.toScreen(n.x, n.y);
  return { x: p.x + g.left, y: p.y + g.top, r: n.r * e.cam.k };
}

/**
 * Пузырь текущей карточки на живом графе: в дымке за окном для него ясное «окошко», вокруг — кольцо его цвета.
 * Стоит под окном или за краем — камера мягко отъезжает так, чтобы он встал сбоку от окна (масштаб не меняется,
 * пока он помещается). Движок не трогаем: только читаем его координаты и зовём его же go(). Закрыл сводку —
 * граф возвращается туда, где стоял; ушёл в отчёт — нет, туда летит сам отчёт.
 */
function useSpot(id: string | null, hue: number, still: boolean, anchor: React.RefObject<HTMLElement | null>) {
  const [host, setHost] = useState<HTMLElement | null>(null);
  const ring = useRef<HTMLDivElement>(null);
  const scrim = useRef<HTMLElement | null>(null);
  const saved = useRef<{ e: Eng; x: number; y: number; k: number } | null>(null);
  const moved = useRef(false);
  const cur = useRef(id);
  cur.current = id;
  const first = useRef(true);
  const win = () => anchor.current?.closest<HTMLElement>('.morning') ?? null;

  useEffect(() => {
    leaving = false;
    const sc = win()?.closest('.sheet-wrap')?.previousElementSibling as HTMLElement | null;
    if (sc?.classList.contains('sheet-scrim')) {
      scrim.current = sc;
      setHost(sc.parentElement);
    }
    const e = engine();
    if (e && get().view === 'graph' && graphRoot()) saved.current = { e, ...e.target };
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const s = scrim.current;
      const r = ring.current;
      const eng = engine();
      const p = s && eng && cur.current && saved.current?.e === eng ? spotOf(eng, cur.current) : null;
      if (!s) return;
      if (!p) {
        s.style.setProperty('--reel-r', '-60px');
        if (r) r.style.opacity = '0';
        return;
      }
      const b = s.getBoundingClientRect();
      const x = p.x - b.left;
      const y = p.y - b.top;
      s.style.setProperty('--reel-x', `${x}px`);
      s.style.setProperty('--reel-y', `${y}px`);
      s.style.setProperty('--reel-r', `${p.r + 8}px`);
      if (r) {
        r.style.opacity = '1';
        r.style.transform = `translate(${x}px, ${y}px)`;
        r.style.setProperty('--rr', `${p.r}px`);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      const sv = saved.current;
      if (sv && moved.current && !leaving && engine() === sv.e) sv.e.go(sv.x, sv.y, sv.k, !get().shot);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // сменилась карточка — пузырь должен быть виден сбоку от окна
  useEffect(() => {
    if (!id) return;
    const place = () => {
      const e = engine();
      const root = graphRoot();
      const w = win();
      if (!e || !root || !w || saved.current?.e !== e) return;
      const n = e.byId.get(id);
      if (!n) return;
      const G = root.getBoundingClientRect();
      const k = e.target.k;
      const at = (kk: number) => ({ x: (n.x - e.target.x) * kk + e.w / 2 + G.left, y: (n.y - e.target.y) * kk + e.h / 2 + G.top });
      const p = at(k);
      const rad = n.r * k + 10;
      // окно стоит по центру своей обёртки; берём его размер из раскладки — на появлении оно ещё чуть уменьшено
      const wrap = w.parentElement!.getBoundingClientRect();
      const ww = w.offsetWidth;
      const wh = w.offsetHeight;
      const wl = wrap.left + (wrap.width - ww) / 2;
      const wt = wrap.top + (wrap.height - wh) / 2;
      const pad = 26;
      const L = G.left + e.inset.left;
      const R = G.right - e.inset.right;
      const T = G.top + e.inset.top;
      const B = G.bottom - e.inset.bottom;
      const under = p.x + rad + pad > wl && p.x - rad - pad < wl + ww && p.y + rad + pad > wt && p.y - rad - pad < wt + wh;
      const out = p.x - rad < L || p.x + rad > R || p.y - rad < T || p.y + rad > B;
      if (!under && !out) return;
      const zones = [
        { a: L, b: wl - pad },
        { a: wl + ww + pad, b: R },
      ].filter((z) => z.b - z.a > 48);
      if (!zones.length) return;
      // ближняя к пузырю сторона, если обе годятся; иначе та, что шире
      const fits = zones.filter((z) => z.b - z.a >= rad * 2);
      const zone = (fits.length ? fits : zones).sort((a, b) => (fits.length ? Math.abs((a.a + a.b) / 2 - p.x) - Math.abs((b.a + b.b) / 2 - p.x) : b.b - b.a - (a.b - a.a)))[0];
      const zw = zone.b - zone.a;
      const kk = zw >= rad * 2 ? k : Math.max(0.3, (k * zw) / (rad * 2));
      const tx = (zone.a + zone.b) / 2;
      const ty = Math.min(Math.max(p.y, T + rad), B - rad);
      e.go(n.x - (tx - G.left - e.w / 2) / kk, n.y - (ty - G.top - e.h / 2) / kk, kk, !still);
      moved.current = true;
    };
    // на первой карточке ждём, пока окно встанет на место
    const tm = window.setTimeout(place, first.current ? 380 : 40);
    first.current = false;
    return () => window.clearTimeout(tm);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  return host
    ? createPortal(
        <div className="reel-ring-layer" aria-hidden="true">
          <div className="reel-ring hue" ref={ring} style={{ ['--h' as string]: hue, opacity: 0 }}>
            <i />
            <i />
          </div>
        </div>,
        host,
      )
    : null;
}

/* ───────────── одна карточка ───────────── */
type Api = { next: () => void; win: (id: string, how: 'answered' | 'accepted' | 'returned') => void };

const KIND: Record<SlideKind, [string, string]> = { ask: ['Ждёт тебя', 'Waiting for you'], done: ['Готово', 'Done'], news: ['Новое', 'New'], intro: ['', ''], tray: ['', ''] };

/** Заставка: что было, пока тебя не было, — тремя большими числами, они досчитывают сами. */
function IntroCard({ slides }: { slides: Slide[] }) {
  const t = useT();
  const since = useStore((s) => s.since);
  const working = useStore((s) => s.data.graph?.bubbles.filter((b) => !b.archived && b.status === 'working').length ?? 0);
  const done = slides.filter((x) => x.kind === 'done').length;
  const ask = slides.filter((x) => x.kind === 'ask').length;
  const news = slides.filter((x) => x.kind === 'news').length;
  const hours = since ? Math.max(1, Math.round((Date.now() - +new Date(since)) / 36e5)) : 0;
  const [k, setK] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setK((v) => Math.min(1, v + 0.08)), 40);
    return () => clearInterval(id);
  }, []);
  const n = (x: number) => Math.round(x * k);
  return (
    <article className="reel-card reel-intro">
      <h2 className="reel-title">{t('Пока тебя не было', 'While you were away')}</h2>
      <p className="reel-text">{hours ? t(`${hours} ч — Claude работал сам`, `${hours} h — Claude worked on its own`) : t('Claude работал сам', 'Claude worked on its own')}</p>
      <div className="reel-nums">
        <div className="is-done"><b>{n(done)}</b><span>{t('готово', 'done')}</span></div>
        {news > 0 && <div><b>{n(news)}</b><span>{t('нового', 'new')}</span></div>}
        <div className="is-ask"><b>{n(ask)}</b><span>{t('ждут тебя', 'need you')}</span></div>
        <div><b>{n(working)}</b><span>{t('в работе', 'in progress')}</span></div>
      </div>
      <p className="reel-hint">{t('Сначала покажу, что сделано, потом — что решить. Держи мышь — пауза.', "First what's done, then what to decide. Hold the mouse to pause.")}</p>
    </article>
  );
}

/** Перед вопросами — все решения разом, плитками с картинкой: видно, о чём каждое, и можно начать с любого. */
function TrayCard({ slides, onPick }: { slides: Slide[]; onPick: (id: string) => void }) {
  const colorBy = useStore((st) => st.settings.bubbleColor);
  const t = useT();
  const graph = useStore((s) => s.data.graph)!;
  const reports = useStore((s) => s.data.reports);
  const comments = useStore((s) => s.data.comments);
  const asks = slides.filter((x) => x.kind === 'ask');
  return (
    <article className="reel-card reel-tray">
      <p className="reel-kind is-ask"><i />{t(`Решить: ${asks.length}`, `To decide: ${asks.length}`)}</p>
      <div className="reel-tiles scroll">
        {asks.map((x) => {
          const b = graph.bubbles.find((v) => v.id === x.id) ?? x.bubble;
          const img = leadImage(reports[x.id]);
          const q = openQs(b, reports[x.id], comments)[0];
          return (
            <button key={x.id} className="reel-tile hue" style={{ ['--h' as string]: bubbleHue(graph, b, colorBy) }} onClick={() => onPick(x.id)}>
              <span className="reel-tile-vis">{img ? <img src={media(img)} alt="" loading="lazy" /> : <i />}</span>
              <b>{b.title}</b>
              {q && <em>{q.question}</em>}
            </button>
          );
        })}
      </div>
    </article>
  );
}

function Card({ slide, still, api }: { slide: Slide; still: boolean; api: Api }) {
  const t = useT();
  const graph = useStore((s) => s.data.graph)!;
  const report = useStore((s) => s.data.reports[slide.id]);
  const comments = useStore((s) => s.data.comments);
  const messages = useStore((s) => s.data.messages);
  const b = graph.bubbles.find((x) => x.id === slide.id) ?? slide.bubble;
  const group = groupOf(graph, b);
  const phrase = useMemo(() => phraseOf(b, report, comments, messages), [b, report, comments, messages]);
  const qs = useMemo(() => (slide.kind === 'ask' ? openQs(b, report, comments) : []), [slide.kind, b, report, comments]);
  const [won, setWon] = useState<string | null>(null);
  const [compose, setCompose] = useState<null | 'answer' | 'rework'>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const root = useRef<HTMLElement>(null);
  const fx = useRef<HTMLDivElement>(null);
  const q = qs[0];
  // вопрос уже отвечен (вернулся к карточке) — так и пишем
  const settled = slide.kind === 'ask' && !q;

  const pop = (el: HTMLElement | null) => {
    if (still || !el || !root.current) return;
    const r = root.current.getBoundingClientRect();
    const e = el.getBoundingClientRect();
    burst(fx.current, e.left + e.width / 2 - r.left, e.top + e.height / 2 - r.top);
  };
  /* Отклик сразу, не дожидаясь сервера; к следующей карточке — когда запись дошла (не раньше чем через ~0,9 с,
     чтобы он успел увидеть «записано»). Не дошла — отклик снимается, под кнопками встаёт ошибка. */
  const settle = async (work: Promise<unknown>, text: string | null, how: 'answered' | 'accepted' | 'returned') => {
    setBusy(true);
    setErr(null);
    if (text != null) setWon(text);
    const t0 = performance.now();
    try {
      await work;
      if (text == null) return;
      api.win(slide.id, how);
      window.setTimeout(() => api.next(), Math.max(0, 900 - (performance.now() - t0)));
    } catch (e) {
      setWon(null);
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const answer = (label: string, el: HTMLElement) => {
    if (!q || busy || won) return;
    // «Поправить» голым словом не уходит: открывается отчёт с полем «что поменять» под вопросом (пузырь logic-audit-3)
    if (isFixOption(label) && q.id) {
      putDraft(fixOpenKey(slide.id), q.id, '');
      return openReport(slide.id);
    }
    pop(el);
    // последний вопрос задачи — «записано» и дальше; иначе на месте встаёт следующий вопрос
    void settle(actions.comment(slide.id, label, { blockId: q.blockId, answerTo: q.id }), qs.length <= 1 ? label : null, 'answered');
  };
  const accept = (el: HTMLElement) => {
    if (busy || won) return;
    pop(el);
    void settle(actions.archive(slide.id), t('Принято', 'Accepted'), 'accepted');
  };
  const opt = (o: string) => /^\[([^\]]+)\]\(/.exec(o.trim())?.[1] ?? o;
  const look = (
    <button className="btn" onClick={() => openReport(slide.id)}>
      {t('Открыть отчёт', 'Open report')}
    </button>
  );

  return (
    <article className={`reel-card hue is-${slide.kind}`} ref={root} style={{ ['--h' as string]: group?.hue ?? 265 }}>
      <div className="reel-scroll scroll">
        <Scene slide={slide} report={report} kind={slide.kind} />
        <p className="reel-kind">
          <i />
          {t(...KIND[slide.kind])}
          {slide.kind === 'news' && slide.what && <span>— {slide.what}</span>}
        </p>
        <h2 className="reel-title">{b.title}</h2>
        {phrase && <p className="reel-text">{phrase}</p>}
      </div>

      <div className={`reel-panel${won ? ' is-won' : ''}`}>
        {won ? (
          <div className="reel-won">
            <span className="reel-check">
              <Icon name="check" size={18} stroke={2.6} />
            </span>
            <div>
              <b>{slide.kind === 'ask' ? t('Ответ записан', 'Answer saved') : won}</b>
              {slide.kind === 'ask' && <span>«{won}»</span>}
            </div>
          </div>
        ) : compose ? (
          <div className="reel-compose">
            <Composer
              bubbleId={slide.id}
              autoFocus
              compact
              target={compose === 'answer' && q?.id ? { blockId: q.blockId, answerTo: q.id, label: cut(plain(q.question), 60) } : undefined}
              onClearTarget={() => setCompose(null)}
              placeholder={compose === 'rework' ? t('Что доделать?', 'What needs more work?') : t('Твой ответ…', 'Your answer…')}
              onSent={() => {
                setCompose(null);
                if (compose === 'rework') void settle(actions.status(slide.id, 'new', 'Доделать — из сводки'), t('Вернул Claude доделать', 'Sent back to Claude'), 'returned');
                else if (qs.length <= 1) void settle(Promise.resolve(), t('словами', 'in words'), 'answered');
              }}
            />
            <button className="reel-link" onClick={() => setCompose(null)}>
              {t('Отмена', 'Cancel')}
            </button>
          </div>
        ) : q ? (
          <>
            <p className="reel-q">
              <Inline text={q.question} />
            </p>
            <div className="reel-opts">
              {q.options.length > 0 ? (
                q.options.map((o, k) => (
                  <button key={o} className={`btn${k === 0 ? ' primary' : ''}`} disabled={busy} onClick={(e) => answer(opt(o), e.currentTarget)}>
                    {opt(o)}
                  </button>
                ))
              ) : (
                <button className="btn primary" onClick={() => setCompose('answer')}>
                  <Icon name="comment" size={16} />
                  {t('Ответить', 'Answer')}
                </button>
              )}
            </div>
            <div className="reel-side">
              <button onClick={() => openReport(slide.id)}>{t('Открыть отчёт', 'Open report')}</button>
              {q.options.length > 0 && <button onClick={() => setCompose('answer')}>{t('Ответить словами', 'Answer in words')}</button>}
            </div>
            {err && <p className="reel-err">{err}</p>}
          </>
        ) : (
          <>
            <div className="reel-opts">
              {slide.kind === 'done' ? (
                <button className="btn primary" disabled={busy} onClick={(e) => accept(e.currentTarget)}>
                  <Icon name="check" size={16} stroke={2.3} />
                  {t('Принять', 'Accept')}
                </button>
              ) : settled ? (
                <span className="reel-said">
                  <Icon name="check" size={15} stroke={2.4} />
                  {t('Ответ уже записан', 'Already answered')}
                </span>
              ) : null}
              {look}
              {slide.kind === 'done' && (
                <button className="reel-link is-right" onClick={() => void settle(actions.status(slide.id, 'new', 'Доделать — из сводки'), t('Вернул Claude доделать', 'Sent back to Claude'), 'returned')}>
                  {t('Доделать', 'Send back')}
                </button>
              )}
            </div>
            {err && <p className="reel-err">{err}</p>}
          </>
        )}
      </div>
      <div className="reel-fx" ref={fx} aria-hidden="true" />
    </article>
  );
}

/* ───────────── последняя карточка ───────────── */
function EndCard({ wins, left, onBack }: { wins: Record<string, string>; left: number; onBack: () => void }) {
  const colorBy = useStore((st) => st.settings.bubbleColor);
  const t = useT();
  const lang = useStore((s) => s.settings.lang);
  const graph = useStore((s) => s.data.graph)!;
  const awake = useStore((s) => !!s.data.watch?.alive);
  const count = (how: string) => Object.values(wins).filter((x) => x === how).length;
  const answered = count('answered');
  const accepted = count('accepted');
  const returned = count('returned');
  const total = answered + accepted + returned;
  const working = graph.bubbles.filter((b) => !b.archived && b.status === 'working').slice(0, 3);
  const queue = useMemo(() => {
    const q = queueOf(graph, claudeTurn(graph, get().data.reports, get().data.comments, get().data.messages));
    return graph.bubbles
      .filter((b) => q.has(b.id))
      .sort((a, b) => q.get(a.id)!.n - q.get(b.id)!.n)
      .slice(0, 4)
      .map((b) => ({ b, n: q.get(b.id)!.n }));
  }, [graph]);
  const row = (b: Bubble, mark: React.ReactNode, note?: string) => (
    <li key={b.id}>
      <button className="reel-row hue" style={{ ['--h' as string]: bubbleHue(graph, b, colorBy) }} onClick={() => openReport(b.id)}>
        <b className={note ? 'is-now' : ''}>{mark}</b>
        <span>{b.title}</span>
        {note && <em>{note}</em>}
      </button>
    </li>
  );
  const stats = [
    answered ? (lang === 'ru' ? `ответил: ${answered}` : `answered: ${answered}`) : '',
    accepted ? (lang === 'ru' ? `принял: ${accepted}` : `accepted: ${accepted}`) : '',
    returned ? (lang === 'ru' ? `вернул: ${returned}` : `sent back: ${returned}`) : '',
  ].filter(Boolean);
  return (
    <article className="reel-card reel-end">
      <div className="reel-scroll scroll">
        <p className="reel-kind is-end">
          <i />
          {t('На сегодня всё', "That's all for today")}
        </p>
        <h2 className="reel-title">{working.length || queue.length ? t('Что идёт и что следом', "What's on and what's next") : t('Тебя ничего не ждёт', 'Nothing is waiting for you')}</h2>
        {(working.length > 0 || queue.length > 0) && (
          <ol className="reel-queue">
            {working.map((b) => row(b, <Icon name="play" size={11} stroke={2.4} />, t('идёт', 'on')))}
            {queue.map(({ b, n }) => row(b, n))}
          </ol>
        )}
        <p className="reel-text">
          {stats.length ? `${lang === 'ru' ? 'За этот заход' : 'This time'}: ${stats.join(', ')}. ` : ''}
          {total > 0
            ? awake
              ? t('Твои ответы я уже вижу и берусь сам.', 'I already see your answers and pick them up.')
              : t('Твои ответы прочитаю при следующем сообщении в чате.', "I'll read your answers with your next chat message.")
            : t('Граф — твой: листай, когда захочешь.', 'The graph is yours: browse whenever you like.')}
        </p>
      </div>
      <div className="reel-panel">
        <div className="reel-opts">
          <button className="btn primary" onClick={finish}>
            {t('К графу', 'To the graph')}
          </button>
          {left > 0 && (
            <button className="btn" onClick={onBack}>
              {lang === 'ru' ? `Пропущенные: ${left}` : `Skipped: ${left}`}
            </button>
          )}
        </div>
      </div>
    </article>
  );
}

/* ───────────── карусель ───────────── */
/** Сколько показывается карточка «посмотреть», прежде чем пролистнуться самой. */
const SHOW_MS = 4500;

export function Reel({ slides }: { slides: Slide[] }) {
  const t = useT();
  const still = useStore(reducedMotion);
  const graph = useStore((s) => s.data.graph)!;
  const [i, setI] = useState(() => Math.max(0, Math.min(slides.length, parseInt(new URLSearchParams(location.search).get('stories') || '0', 10) || 0)));
  const [dir, setDir] = useState(1);
  const [wins, setWins] = useState<Record<string, string>>({});
  // сторис: готовое и новое листаются сами; держишь кнопку мыши на карточке или пишешь — пауза; вопросы ждут тебя
  const [paused, setPaused] = useState(false);
  const end = i >= slides.length;
  const cur = slides[i];
  const iRef = useRef(i);
  iRef.current = i;
  const view = useRef<HTMLDivElement>(null);
  const curB = cur ? (graph.bubbles.find((b) => b.id === cur.id) ?? cur.bubble) : null;
  const real = cur && cur.kind !== 'intro' && cur.kind !== 'tray';
  const ring = useSpot(real ? cur.id : null, groupOf(graph, curB)?.hue ?? 265, still, view);
  const auto = !end && !!cur && (cur.kind === 'done' || cur.kind === 'news' || cur.kind === 'intro');

  const go = useCallback(
    (k: number) => {
      const v = iRef.current;
      const n = Math.max(0, Math.min(slides.length, k));
      if (n === v) return;
      // ушёл вперёд с готового или новости — отмечаем как просмотренное (как прежняя сводка)
      if (n > v && slides[v] && (slides[v].kind === 'done' || slides[v].kind === 'news')) void actions.ack(slides[v].id);
      setDir(n > v ? 1 : -1);
      setI(n);
    },
    [slides],
  );
  const api = useMemo<Api>(
    () => ({
      // после ответа листаем дальше, только если он всё ещё на этой карточке
      next: () => {
        if (iRef.current === i) go(i + 1);
      },
      win: (id, how) => setWins((w) => ({ ...w, [id]: how })),
    }),
    [go, i],
  );

  // время показа карточки: идёт, пока не пауза; пауза — запоминаем, сколько осталось
  const clock = useRef({ start: 0, acc: 0 });
  useEffect(() => {
    clock.current = { start: performance.now(), acc: 0 };
  }, [i]);
  useEffect(() => {
    if (!auto) return;
    const c = clock.current;
    if (paused) {
      c.acc += performance.now() - c.start;
      return;
    }
    c.start = performance.now();
    const id = window.setTimeout(() => go(iRef.current + 1), Math.max(0, SHOW_MS - c.acc));
    return () => clearTimeout(id);
  }, [auto, paused, i, go]);
  // пишет в поле карточки — пауза, пока поле в фокусе
  useEffect(() => {
    const on = (e: FocusEvent) => (e.target as HTMLElement)?.closest?.('.reel-view') && /^(INPUT|TEXTAREA)$/.test((e.target as HTMLElement).tagName) && setPaused(true);
    const off = (e: FocusEvent) => (e.target as HTMLElement)?.closest?.('.reel-view') && setPaused(false);
    window.addEventListener('focusin', on);
    window.addEventListener('focusout', off);
    return () => {
      window.removeEventListener('focusin', on);
      window.removeEventListener('focusout', off);
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (/^(INPUT|TEXTAREA)$/.test(el?.tagName ?? '') || el?.isContentEditable || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'ArrowRight') go(iRef.current + 1);
      else if (e.key === 'ArrowLeft') go(iRef.current - 1);
      else if (e.key === 'Escape') finish();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go]);

  // свайп: пальцем или мышью — сдвиг в сторону; на трекпаде — горизонтальный жест двумя пальцами (одна карточка за жест)
  // отпустить можно и за краем окна: конец жеста ловим на всём окне браузера
  const onDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button, a, textarea, input, .reel-scene.is-play, .reel-panel')) return;
    const x0 = e.clientX;
    const y0 = e.clientY;
    setPaused(true);
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', off);
      setPaused(false);
      const dx = ev.clientX - x0;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(ev.clientY - y0) * 1.5) go(iRef.current + (dx < 0 ? 1 : -1));
    };
    const off = () => {
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', off);
      setPaused(false);
    };
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', off);
  };
  const wheel = useRef({ sum: 0, lock: 0 });
  const onWheel = (e: React.WheelEvent) => {
    if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
    const w = wheel.current;
    const now = performance.now();
    if (now < w.lock) return;
    w.sum += e.deltaX;
    if (Math.abs(w.sum) > 80) {
      go(iRef.current + (w.sum > 0 ? 1 : -1));
      w.sum = 0;
      w.lock = now + 600;
    }
  };

  // пропущенное (стрелкой, точкой) — к нему можно вернуться с последней карточки
  const left = slides.filter((s) => (s.kind === 'ask' || s.kind === 'done') && !wins[s.id]);

  return (
    <div className="reel-view" ref={view} onPointerDown={onDown} onWheel={onWheel}>
      {ring}
      <header className="reel-head">
        <span>{t('Пока тебя не было', 'While you were away')}</span>
        <span className="reel-count">
          {(() => {
            const d = slides.filter((x) => x.kind === 'done' || x.kind === 'news').length;
            const a = slides.filter((x) => x.kind === 'ask').length;
            return t(`${d ? `смотреть ${d}` : ''}${d && a ? ', ' : ''}${a ? `решить ${a}` : ''}`, `${d ? `${d} to see` : ''}${d && a ? ', ' : ''}${a ? `${a} to decide` : ''}`);
          })()}
        </span>
        <button className="reel-x" onClick={finish} title={t('Закрыть  Esc', 'Close  Esc')} aria-label={t('Закрыть', 'Close')}>
          <Icon name="close" size={14} stroke={2.2} />
        </button>
      </header>
      {/* полоски, как в сторис: пройденные — полные, текущая наполняется, пока идёт показ; у вопросов — ждёт тебя */}
      <div className="reel-bars" aria-hidden>
        {slides.map((x, k) => (
          <i key={x.id} className={`${k < i ? 'full' : ''}${k === i ? (auto ? ' run' : ' here') : ''}${x.kind === 'ask' ? ' is-ask' : ''}`}>
            {k === i && auto && <b key={i} style={{ animationDuration: `${SHOW_MS}ms`, animationPlayState: paused ? 'paused' : 'running' }} />}
          </i>
        ))}
      </div>
      <div className="reel-stage">
        <AnimatePresence initial={false} mode="popLayout" custom={dir}>
          <motion.div
            key={end ? 'end' : cur.id}
            className="reel-frame"
            custom={dir}
            initial={still ? { opacity: 0 } : { opacity: 0, x: dir * 70 }}
            animate={{ opacity: 1, x: 0 }}
            exit={still ? { opacity: 0, transition: { duration: 0.1 } } : { opacity: 0, x: dir * -70, transition: { duration: 0.2 } }}
            transition={still ? { duration: 0.12 } : { type: 'spring', stiffness: 300, damping: 32 }}
          >
            {end ? (
              <EndCard wins={wins} left={left.length} onBack={() => go(slides.findIndex((s) => (s.kind === 'ask' || s.kind === 'done') && !wins[s.id]))} />
            ) : (
              cur.kind === 'intro' ? <IntroCard slides={slides} /> : cur.kind === 'tray' ? <TrayCard slides={slides} onPick={(id) => go(slides.findIndex((x) => x.id === id))} /> : <Card slide={cur} still={still} api={api} />
            )}
          </motion.div>
        </AnimatePresence>
      </div>
      <nav className="reel-nav">
        <button className="reel-arrow" onClick={() => go(i - 1)} disabled={i === 0} aria-label={t('Назад', 'Back')} title="←">
          <Icon name="left" size={16} stroke={2.2} />
        </button>
        {/* точки убраны: их место заняли полоски сверху (решение 247); здесь — только стрелки и итог */}
        <button className={`reel-endlink${end ? ' on' : ''}`} onClick={() => go(slides.length)} title={t('На сегодня всё', "That's all for today")}>
          {end ? '' : `${i + 1} / ${slides.length}`}
        </button>
        <button className="reel-arrow" onClick={() => go(i + 1)} disabled={end} aria-label={t('Дальше', 'Next')} title="→">
          <Icon name="right" size={16} stroke={2.2} />
        </button>
      </nav>
    </div>
  );
}
