import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { MediaRef } from '../types';
import { useT } from '../store';
import { clamp, media, NOMEDIA } from '../lib';
import { Icon } from '../ui/Icon';
import { MARK_EVENT, PlayGlyph, ReportVideos, useFrames, useFrameSwipe } from './mediaControls';
import { inMarkBar, Marker, MarkPlace, PEN_EVENT, useMarks } from './Marker';
import './audio.css';
import './compare-skin.css';

export const isVideoSrc = (src: string) => /\.(mp4|webm|mov|m4v)(\?|#|$)/i.test(src);

const MAX_ZOOM = 8;
/** Значок-контур 16×16 одной линией: вся панель доски собрана из таких. */
export const Ico = ({ d }: { d: string }) => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={d} />
  </svg>
);
const EYE = 'M1.6 8s2.3-4.2 6.4-4.2S14.4 8 14.4 8s-2.3 4.2-6.4 4.2S1.6 8 1.6 8zM8 9.9a1.9 1.9 0 1 0 0-3.8 1.9 1.9 0 0 0 0 3.8z';
const EYE_OFF = `${EYE}M2.6 13.4 13.4 2.6`;
type El = HTMLVideoElement | HTMLImageElement;
type Zone = 'tile' | 'chip';
/** focus годится, только если это область внутри кадра в долях: иначе доска открывается как обычно, целым кадром. */
const okFocus = (f?: CompareFocus): f is CompareFocus =>
  !!f && [f.x, f.y, f.w, f.h].every((v) => typeof v === 'number' && Number.isFinite(v)) && f.w > 0 && f.h > 0 && f.x >= 0 && f.y >= 0 && f.x + f.w <= 1.001 && f.y + f.h <= 1.001;
const natural = (el: El) => (el instanceof HTMLVideoElement ? [el.videoWidth, el.videoHeight] : [el.naturalWidth, el.naturalHeight]);

/**
 * Сравнение нескольких картинок или видео прямо в отчёте. Выросло из программы пользователя «Video compare»:
 * сетка с выбором колонок и перестановкой, шторка с несколькими границами, показ по одному,
 * общий зум, один плеер на всех (кадр в кадр, петля, отрезок A–B, скорость, шаг по кадрам), сохранение вида в PNG.
 * Видео играют только по нажатию и по умолчанию молча. Значок звука (решение 21B) включает звук у одного ролика —
 * того, на который навёл (или того, что показан один); остальные молчат. Громкость — тонкий ползунок у значка, при наведении.
 * by="sound" (пузырь compare-by-sound) — картинка у роликов одна, отличается звук: на доске один ролик, кнопки сверху переключают
 * дорожку на том же месте, звук включён сразу, шторки, сетки и глазиков нет.
 */
/** Место, к которому доска открывается приближенной: доли кадра от левого верхнего угла (0…1). */
export type CompareFocus = { x: number; y: number; w: number; h: number; label?: string };

/** Нет ли у ролика звука: браузер считает разобранные байты звука. null — ролик ещё не играл или браузер не говорит. */
function noSound(v: HTMLVideoElement): boolean | null {
  const n = (v as HTMLVideoElement & { webkitAudioDecodedByteCount?: number }).webkitAudioDecodedByteCount;
  if (typeof n !== 'number') return null;
  if (n > 0) return false;
  let sum = 0;
  for (let k = 0; k < v.played.length; k++) sum += v.played.end(k) - v.played.start(k);
  return sum > 0.5 ? true : null;
}

/** Маркер на одной плитке: у каждого ролика и картинки доски свои пометки. */
function TileMarker({ src, onHave, ...rest }: { src: string; onHave: (have: boolean) => void } & Omit<React.ComponentProps<typeof Marker>, 'marks'>) {
  const ink = useMarks(media(src));
  const have = Object.keys(ink.kept).length > 0;
  useEffect(() => onHave(have), [have]); // eslint-disable-line react-hooks/exhaustive-deps
  return <Marker marks={ink} {...rest} />;
}

export function CompareBoard({ items, caption, focus, by }: { items: MediaRef[]; caption?: string; focus?: CompareFocus; by?: 'sound' }) {
  const t = useT();
  const n = items.length;
  const hasVideo = items.some((i) => isVideoSrc(i.src));
  const firstVideo = items.findIndex((x) => isVideoSrc(x.src));
  const [mode, setMode] = useState<'grid' | 'wipe'>(n === 2 && by !== 'sound' ? 'wipe' : 'grid');
  const [order, setOrder] = useState(() => items.map((_, i) => i));
  const [out, setOut] = useState<number[]>([]); // убранные из шторки
  const bySound = by === 'sound' && items.every((i) => isVideoSrc(i.src));
  const [solo, putSolo] = useState<number | null>(bySound ? 0 : null);
  // сравниваем звук — всегда показан ровно один ролик: «вернуть всех» здесь не бывает
  const setSolo = (i: number | null) => (bySound && i == null ? undefined : putSolo(i));
  // «Рядом» — значит в один ряд, слева направо. Цифра на панели считает ряды: 1 — все в ряд, 2 — в два ряда.
  // Цифра на панели — число РЯДОВ (слова пользователя 21.11 и снова 30.11: «почему видео опять вертикально друг над другом,
  // а не рядом слева направо?»). 1 — все кадры в один ряд слева направо; «+» добавляет ряд. 23.11 цифру перевели на
  // «сколько рядом», и «−» до единицы ставил кадры столбиком — так больше не будет. Четыре кадра и больше — по умолчанию два ряда.
  // null — человек ещё не выбирал: вертикальные кадры встают до четырёх в ряд (compare-vertical, 23.12.2026)
  const [rowsPick, setRowsPick] = useState<number | null>(null);
  const [cuts, setCuts] = useState<number[]>([]);
  // общий вид на всех: сдвиг в долях размера плитки и масштаб
  // Общий вид на всех. s = 1 — картинка заполняет плитку целиком; cx, cy — какая точка кадра стоит в центре плитки (0…1).
  // null — вид по умолчанию: он зависит от пропорций кадра и плитки, а они известны только после загрузки.
  const [view, setView] = useState<{ s: number; cx: number; cy: number } | null>(null);
  // Пузырь compare-focus (14.12.2026): на доску кладут целые кадры, а нужное место задаёт focus — доска открывается
  // приближенной к нему на всех кадрах сразу; отдалился или сдвинул — дальше вид твой. Пока не трогали, вид считается
  // от focus заново: пропорции кадра и плитки становятся известны только после загрузки и замера.
  const [aim, setAim] = useState(() => okFocus(focus));
  const [ta, setTa] = useState(16 / 9); // пропорция одной плитки, меряется на экране
  const [ratio, setRatio] = useState(16 / 9);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [dur, setDur] = useState(0);
  const [loop, setLoop] = useState(true);
  const [range] = useState<{ a: number | null; b: number | null }>({ a: null, b: null });
  const [rate, setRate] = useState(1);
  const [full, setFull] = useState(false);
  const [hold, setHold] = useState(0);
  const [help, setHelp] = useState(false);
  // красный маркер: пока он в руке, мышь рисует, а не двигает кадр; колесо приближает по-прежнему
  const place = useContext(MarkPlace);
  const allVideos = useContext(ReportVideos);
  const [pen, setPen] = useState(false);
  const [dock, setDock] = useState<HTMLElement | null>(null);
  const [kept, setKept] = useState<Record<number, boolean>>({});
  // звук: выключен, пока его не включили; слышно один ролик — под курсором, а если курсор ушёл — последний, на который наводили
  const [sound, setSound] = useState(bySound);
  const [volume, setVolume] = useState(0.8);
  const [heard, setHeard] = useState(firstVideo);
  const [silent, setSilent] = useState<Record<number, boolean>>({}); // ролики без звуковой дорожки — узнаём, когда они играют
  const insert = useRef<HTMLElement>(null); // черта «сюда встанет»
  const root = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const els = useRef<(El | null)[]>([]);
  const live = useRef({ view: { s: 1, cx: 0.5, cy: 0.5 }, full, loop, range, order, bw: 1, bh: 1, sMin: 1 });

  const wipe = mode === 'wipe' && solo == null;
  const inWipe = order.filter((i) => !out.includes(i));
  const shown = solo != null ? [solo] : inWipe;
  const tall = ratio < 1;
  const rowsAuto = items.length < 4 ? 1 : tall ? Math.ceil(items.length / 4) : 2;
  const rowsWant = clamp(rowsPick ?? rowsAuto, 1, Math.max(1, shown.length));
  const perRow = Math.max(1, Math.ceil(shown.length / rowsWant));
  const cols = solo != null || wipe ? 1 : perRow;
  const rows = solo != null || wipe ? 1 : Math.ceil(shown.length / perRow);
  // шаг «+» и «−»: следующее число рядов, которое на деле получается (пять кадров встают в 1, 2, 3 или 5 рядов — четырёх не бывает)
  const stepRows = (dir: 1 | -1) => {
    const n = shown.length;
    for (let want = rows + dir; want >= 1 && want <= n; want += dir) {
      if (Math.ceil(n / Math.ceil(n / want)) !== rows) return setRowsPick(want);
    }
  };
  // вертикальные кадры: клетка ровно по кадру, без чёрных полосок от зазоров, пока доска не выходит слишком высокой или низкой
  const boxTall = (ratio * cols) / rows;
  const snug = tall && !full && !wipe && solo == null && boxTall >= 1 && boxTall <= 2.4;
  const label = (i: number) => items[i].label ?? String(i + 1);

  // Картинка заполняет плитку (как «cover»), а не вписывается в неё: в узкой плитке виден крупный кусок кадра, и все плитки показывают один и тот же.
  // bw, bh — размер картинки в долях плитки при s = 1; sMin — масштаб, при котором кадр виден целиком.
  const bw = ratio >= ta ? ratio / ta : 1;
  const bh = ratio >= ta ? 1 : ta / ratio;
  const sMin = Math.min(1 / bw, 1 / bh);
  // место из focus: видна вся область и немного вокруг, её середина — в середине плитки
  const focusView = () => {
    const f = focus!;
    const s = clamp(0.75 * Math.min(1 / (bw * Math.max(f.w, 0.01)), 1 / (bh * Math.max(f.h, 0.01))), sMin, MAX_ZOOM);
    return { s, cx: clamp(f.x + f.w / 2, 0, 1), cy: clamp(f.y + f.h / 2, 0, 1) };
  };
  // вертикальный кадр виден целиком: заполняя плитку, он терял ноги и половину героя (замечание из подключённого проекта)
  const home = { s: tall ? sMin : 1, cx: 0.5, cy: 0.5 };
  const v0 = aim && okFocus(focus) ? focusView() : (view ?? home);
  // любое движение рукой — вид дальше свой, focus больше не ведёт
  const setV = (v: { s: number; cx: number; cy: number } | null) => (setAim(false), setView(v));
  const mw = bw * v0.s;
  const mh = bh * v0.s;
  const inside = (c: number, m: number) => (m <= 1 ? 0.5 : clamp(c, 0.5 / m, 1 - 0.5 / m));
  const cx = inside(v0.cx, mw);
  const cy = inside(v0.cy, mh);
  const pannable = mw > 1.002 || mh > 1.002;
  const moved = Math.abs(v0.s - home.s) > 0.01 || Math.abs(cx - 0.5) > 0.004 || Math.abs(cy - 0.5) > 0.004;
  const mediaStyle = { width: `${mw * 100}%`, height: `${mh * 100}%`, left: `${(0.5 - cx * mw) * 100}%`, top: `${(0.5 - cy * mh) * 100}%` };
  live.current = { view: { s: v0.s, cx, cy }, full, loop, range, order, bw, bh, sMin };

  // границы шторки делят кадр поровну между теми, кто в ней остался
  const wipeCount = inWipe.length;
  useEffect(() => setCuts(Array.from({ length: Math.max(0, wipeCount - 1) }, (_, i) => (i + 1) / wipeCount)), [wipeCount]);
  const bounds = [0, ...cuts, 1];

  /* ── один плеер на всех ── */
  const vids = () => els.current.filter((e): e is HTMLVideoElement => !!e && e.tagName === 'VIDEO');
  const master = () => (firstVideo >= 0 ? (els.current[firstVideo] as HTMLVideoElement | null) : null);
  const seek = (to: number) => {
    const m = master();
    if (!m) return;
    const tt = clamp(to, 0, m.duration || 0);
    for (const v of vids()) {
      try {
        v.currentTime = tt;
      } catch {
        /* ролик ещё не готов */
      }
    }
    setTime(tt);
  };
  const play = () => {
    for (const v of vids()) void v.play().catch(() => {});
  };
  const pause = () => {
    for (const v of vids()) v.pause();
  };
  // кадр один на всех роликах доски; частота — первого ролика, по нему идёт и общий ход (frame-names)
  const frames = useFrames(firstVideo >= 0 ? media(items[firstVideo].src) : '', { get current() { return master(); } });
  const toggle = () => {
    if (master()?.paused) return play();
    pause();
    const at = frames.settle();
    if (at) seek(at);
  };
  const takePen = useRef<() => void>(() => {});
  takePen.current = () => {
    if (!place) return;
    pause();
    const at = frames.settle();
    if (at) seek(at);
    setPen(true);
  };
  const step = (d: number) => {
    pause();
    const at = frames.step(d);
    if (at) seek(at);
  };
  useFrameSwipe(root, (d) => hasVideo && step(d), true);
  // первый ролик ведёт, остальные подтягиваются к его кадру; здесь же петля и отрезок A–B
  useEffect(() => {
    if (!hasVideo) return;
    let raf = 0;
    let last = 0;
    let shownAt = -1;
    const tick = (ts: number) => {
      raf = requestAnimationFrame(tick);
      const m = master();
      if (!m) return;
      if (Math.abs(m.currentTime - shownAt) > 0.03) setTime((shownAt = m.currentTime));
      const { loop: lp, range: rg } = live.current;
      if (!m.paused && rg.a != null && rg.b != null && m.currentTime >= rg.b) {
        if (lp) seek(rg.a);
        else pause();
      }
      if (ts - last < 250) return;
      last = ts;
      for (const v of vids()) {
        if (v === m) continue;
        if (Math.abs(v.currentTime - m.currentTime) > 0.08 && v.readyState >= 2) {
          try {
            v.currentTime = m.currentTime;
          } catch {
            /* не готов */
          }
        }
        if (!m.paused && v.paused) void v.play().catch(() => {});
        if (m.paused && !v.paused) v.pause();
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasVideo]);
  useEffect(() => {
    for (const v of vids()) v.playbackRate = rate;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rate]);
  // показан один ролик — слышно его; иначе тот, на который навели. Картинку услышать нельзя — тогда первый ролик среди видимых.
  const aimed = (() => {
    const pickable = (i: number) => i >= 0 && isVideoSrc(items[i].src) && shown.includes(i);
    if (solo != null && pickable(solo)) return solo;
    if (pickable(heard)) return heard;
    return shown.find((i) => isVideoSrc(items[i].src)) ?? -1;
  })();
  const audible = sound ? aimed : -1;
  useEffect(() => {
    els.current.forEach((el, i) => {
      if (!el || el.tagName !== 'VIDEO') return;
      const v = el as HTMLVideoElement;
      v.volume = volume;
      v.muted = i !== audible;
    });
  }, [audible, volume]);
  // какой ролик под курсором: в сетке — плитка, в шторке — полоса между границами
  // место помним и при выключенном звуке: значок звука показывает ролик под курсором, и включится именно он
  const hearAt = (clientX: number, clientY: number) => {
    const st = stage.current;
    if (!st) return;
    let i = -1;
    if (wipe) {
      const r = st.getBoundingClientRect();
      const x = (clientX - r.left) / r.width;
      const pos = bounds.findIndex((b, k) => k < bounds.length - 1 && x >= b && x <= bounds[k + 1]);
      i = pos >= 0 ? (inWipe[pos] ?? -1) : -1;
    } else {
      const hit = document.elementsFromPoint(clientX, clientY).find((x) => x.classList.contains('cmp-tile')) as HTMLElement | undefined;
      i = Number(hit?.dataset.i ?? -1);
    }
    if (i >= 0 && isVideoSrc(items[i].src)) setHeard(i);
  };

  /* ── общий зум и сдвиг ── */
  const zoomAt = (factor: number, ux: number, uy: number) => {
    const { view: v, bw: w0, bh: h0, sMin: lo } = live.current;
    const s2 = clamp(v.s * factor, lo, MAX_ZOOM);
    // точка кадра под курсором остаётся под курсором
    const px = v.cx + (ux - 0.5) / (w0 * v.s);
    const py = v.cy + (uy - 0.5) / (h0 * v.s);
    setV({ s: s2, cx: px - (ux - 0.5) / (w0 * s2), cy: py - (uy - 0.5) / (h0 * s2) });
  };
  const resetView = () => setV(null);
  const toFocus = () => okFocus(focus) && setAim(true);
  // пропорция плитки зависит от ширины окна, числа рядов и вида — меряем её на экране
  useLayoutEffect(() => {
    const st = stage.current;
    if (!st) return;
    const measure = () => {
      const tile = Array.from(st.querySelectorAll<HTMLElement>('.cmp-tile')).find((x) => x.offsetWidth > 0) ?? st;
      const r = tile.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) setTa((old) => (Math.abs(old - r.width / r.height) > 0.004 ? r.width / r.height : old));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(st);
    return () => ro.disconnect();
  }, [cols, rows, shown.length, wipe, solo, full, ratio]);
  const pointIn = (clientX: number, clientY: number) => {
    const tile = (document.elementFromPoint(clientX, clientY) as HTMLElement | null)?.closest('.cmp-tile') ?? stage.current?.querySelector('.cmp-tile');
    const r = (tile ?? stage.current)!.getBoundingClientRect();
    return { ux: (clientX - r.left) / r.width, uy: (clientY - r.top) / r.height, w: r.width, h: r.height };
  };
  // Щипок на трекпаде (колесо с ⌘ или Ctrl) зумит всегда; обычное колесо — только на всё окно: в отчёте оно листает отчёт.
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey || live.current.full)) return;
      e.preventDefault();
      const p = pointIn(e.clientX, e.clientY);
      zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.012 : 0.0025)), p.ux, p.uy);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const pan = useRef<{ x: number; y: number; vx: number; vy: number; w: number; h: number; moved: boolean } | null>(null);
  const onDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('.cmp-divider, .cmp-tag, .cmp-eye, .cmp-snd')) return;
    const p = pointIn(e.clientX, e.clientY);
    pan.current = { x: e.clientX, y: e.clientY, vx: cx, vy: cy, w: p.w, h: p.h, moved: false };
    if (pannable) {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        /* указатель уже отпущен */
      }
    }
  };
  const onMove = (e: React.PointerEvent) => {
    hearAt(e.clientX, e.clientY);
    const p = pan.current;
    if (!p) return;
    if (Math.abs(e.clientX - p.x) + Math.abs(e.clientY - p.y) > 4) p.moved = true;
    if (!pannable || !p.moved) return;
    // тянешь картинку — она едет за курсором сразу во всех плитках
    setV({ s: v0.s, cx: inside(p.vx - (e.clientX - p.x) / (p.w * mw), mw), cy: inside(p.vy - (e.clientY - p.y) / (p.h * mh), mh) });
  };
  const onUp = () => {
    const p = pan.current;
    pan.current = null;
    void p;
  };
  const onDouble = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('.cmp-divider, .cmp-eye, .cmp-snd')) return;
    // Двойное нажатие на плитку — только она, во весь блок; ещё раз — вернуть всех (как в «Video compare»).
    // Плитку ищем по месту нажатия, а не по цели события: пока картинку можно таскать, доска забирает указатель себе, и целью оказывается она сама.
    const hit = document.elementsFromPoint(e.clientX, e.clientY).find((x) => x.classList.contains('cmp-tile')) as HTMLElement | undefined;
    const at = Number(hit?.dataset.i ?? -1);
    if (solo != null) return setSolo(null);
    if (at >= 0 && shown.length > 1) setSolo(at);
  };

  /* ── граница шторки ── */
  const dragCut = (i: number) => (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const el = e.currentTarget;
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      /* указатель уже отпущен — граница всё равно двигается, пока курсор над ней */
    }
    const move = (ev: PointerEvent) => {
      const r = stage.current!.getBoundingClientRect();
      setCuts((c) => c.map((v, k) => (k === i ? clamp((ev.clientX - r.left) / r.width, (c[i - 1] ?? 0) + 0.03, (c[i + 1] ?? 1) - 0.03) : v)));
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };

  /* ── перестановка: тащи подпись на плитке или кнопку примера сверху ──
     Тащишь по доске — на доске и видно, куда встанет: цветная черта между картинками. Кнопки сверху при этом молчат.
     Тащишь кнопку сверху — черта стоит между кнопками, а доска молчит. Левая половина цели — встать перед ней, правая — после.
     Подсветка, черта и бледность ставятся прямо на странице, мимо React: наведение и перетаскивание не перерисовывают доску с её роликами.
     Доска перерисовывается один раз — когда картинку бросили и порядок изменился. */
  const dragFrom = useRef<{ i: number; zone: Zone } | null>(null);
  const mark = useRef<{ el: HTMLElement | null; after: boolean }>({ el: null, after: false });
  const frame = useRef(0);
  const lit = (i: number | null) => {
    const el = root.current;
    if (!el) return;
    for (const x of el.querySelectorAll('.cmp-tag.is-hot')) x.classList.remove('is-hot');
    if (i != null) el.querySelector(`.cmp-tag[data-i="${i}"]`)?.classList.add('is-hot');
  };
  const unmark = () => {
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    mark.current.el?.classList.remove('is-before', 'is-after');
    mark.current = { el: null, after: false };
    if (insert.current) insert.current.hidden = true;
  };
  const dragDone = () => {
    dragFrom.current = null;
    unmark();
    for (const x of root.current?.querySelectorAll('.cmp-tile.is-dragging') ?? []) x.classList.remove('is-dragging');
  };
  // встать туда, где и так стоит, — не перестановка
  const moves = (from: number, to: number, after: boolean) => {
    const o = live.current.order;
    return from !== to && o.indexOf(from) !== o.indexOf(to) + (after ? 1 : -1);
  };
  const dragProps = (i: number, zone: Zone) => ({
    draggable: true,
    onDragStart: (e: React.DragEvent<HTMLElement>) => {
      dragFrom.current = { i, zone };
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(i));
      lit(null);
      // плитка темнеет чуть позже: сначала браузер должен снять с подписи картинку, которая поедет за курсором
      const tile = zone === 'tile' ? e.currentTarget.closest('.cmp-tile') : null;
      if (tile) setTimeout(() => dragFrom.current?.i === i && tile.classList.add('is-dragging'), 0);
    },
    onDragEnd: dragDone,
  });
  const dropProps = (i: number, zone: Zone) => ({
    onDragOver: (e: React.DragEvent<HTMLElement>) => {
      const from = dragFrom.current;
      if (!from || from.zone !== zone) return;
      e.preventDefault();
      // событие приходит десятки раз в секунду, даже когда курсор стоит: считаем место не чаще раза за кадр
      if (frame.current) return;
      const el = e.currentTarget;
      const x = e.clientX;
      frame.current = requestAnimationFrame(() => {
        frame.current = 0;
        if (!dragFrom.current) return;
        const r = el.getBoundingClientRect();
        const after = x > r.left + r.width / 2;
        const m = mark.current;
        if (!moves(from.i, i, after)) return m.el || !insert.current?.hidden ? unmark() : undefined;
        if (m.el === el && m.after === after) return;
        m.el?.classList.remove('is-before', 'is-after');
        mark.current = { el, after };
        if (zone === 'chip') return el.classList.add(after ? 'is-after' : 'is-before');
        const line = insert.current;
        if (!line) return;
        line.style.left = `${clamp(el.offsetLeft + (after ? el.offsetWidth + 2 : -2), 3, (stage.current?.clientWidth ?? 6) - 3)}px`;
        line.style.top = `${el.offsetTop}px`;
        line.style.height = `${el.offsetHeight}px`;
        line.hidden = false;
      });
    },
    onDrop: (e: React.DragEvent<HTMLElement>) => {
      e.preventDefault();
      const from = dragFrom.current;
      dragDone();
      if (!from || from.zone !== zone) return;
      const r = e.currentTarget.getBoundingClientRect();
      const after = e.clientX > r.left + r.width / 2;
      if (!moves(from.i, i, after)) return;
      const next = live.current.order.filter((x) => x !== from.i);
      next.splice(next.indexOf(i) + (after ? 1 : 0), 0, from.i);
      setOrder(next);
    },
  });
  // ушёл с доски или со строки кнопок, не бросив, — черта гаснет
  const dropOut = (e: React.DragEvent<HTMLElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) unmark();
  };

  /* ── сохранить то, что на доске, в картинку ── */
  const snapshot = () => {
    const st = stage.current;
    if (!st) return;
    const sr = st.getBoundingClientRect();
    const k = Math.min(3, 1800 / sr.width);
    const cvs = document.createElement('canvas');
    cvs.width = Math.round(sr.width * k);
    cvs.height = Math.round(sr.height * k);
    const g = cvs.getContext('2d');
    if (!g) return;
    g.fillStyle = '#0b0c12';
    g.fillRect(0, 0, cvs.width, cvs.height);
    shown.forEach((i, pos) => {
      const el = els.current[i];
      const tile = el?.closest('.cmp-tile') as HTMLElement | null;
      if (!el || !tile) return;
      const [nw, nh] = natural(el);
      if (!nw || !nh) return;
      const tr = tile.getBoundingClientRect();
      const x = (tr.left - sr.left) * k;
      const y = (tr.top - sr.top) * k;
      const w = tr.width * k;
      const h = tr.height * k;
      const cx0 = wipe ? x + bounds[pos] * w : x;
      const cw = wipe ? (bounds[pos + 1] - bounds[pos]) * w : w;
      g.save();
      g.beginPath();
      g.rect(cx0, y, cw, h);
      g.clip();
      g.drawImage(el, x + (0.5 - cx * mw) * w, y + (0.5 - cy * mh) * h, mw * w, mh * h);
      g.restore();
      g.font = `600 ${Math.round(13 * k)}px -apple-system, system-ui, sans-serif`;
      g.fillStyle = '#fff';
      g.shadowColor = 'rgba(0,0,0,.8)';
      g.shadowBlur = 6 * k;
      g.textAlign = wipe ? 'center' : 'left';
      g.fillText(label(i), wipe ? cx0 + cw / 2 : x + 12 * k, y + 24 * k);
      g.shadowBlur = 0;
      if (wipe && pos) {
        g.fillStyle = '#fff';
        g.fillRect(cx0 - k, y, 2 * k, h);
      }
    });
    // сразу в адрес-картинку: toBlob в фоновой вкладке может так и не ответить
    const a = document.createElement('a');
    a.href = cvs.toDataURL('image/png');
    a.download = `${document.documentElement.lang === 'en' ? 'compare' : 'сравнение'}-${frames.clock(time).replaceAll(':', '-')}.png`;
    a.click();
  };

  /* ── на всё окно: тот же верхний слой, что у видео, — панель приложения полный экран не даёт ── */
  const openFull = () => {
    setHold(root.current?.offsetHeight ?? 0);
    setFull(true);
  };
  useLayoutEffect(() => {
    const el = root.current;
    if (!full || !el) return;
    try {
      el.showPopover?.();
    } catch {
      /* старый браузер */
    }
    el.focus();
    return () => {
      try {
        if (el.matches(':popover-open')) el.hidePopover();
      } catch {
        /* уже закрыто */
      }
    };
  }, [full]);
  // «Пометка» к кадру из меню правой кнопки: все ролики встают, раскрытая доска сворачивается — поле ввода под ней
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const onMark = () => {
      pause();
      setFull(false);
    };
    const onPen = () => takePen.current();
    el.addEventListener(MARK_EVENT, onMark);
    el.addEventListener(PEN_EVENT, onPen);
    return () => {
      el.removeEventListener(MARK_EVENT, onMark);
      el.removeEventListener(PEN_EVENT, onPen);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Esc сворачивает доску и не должен заодно закрыть отчёт: ловим его раньше всех, пока доска раскрыта
  useEffect(() => {
    if (!full && !help && !pen) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || inMarkBar(e.target)) return;
      e.stopPropagation();
      if (help) setHelp(false);
      else if (pen) setPen(false);
      else setFull(false);
    };
    window.addEventListener('keydown', onEsc, true);
    return () => window.removeEventListener('keydown', onEsc, true);
  }, [full, help, pen]);

  // Глазик убирает пример с доски и возвращает — и в сетке, и в шторке. Последний оставшийся убрать нельзя.
  // Глазиков два: на кнопке примера сверху и в углу самой картинки. Сама кнопка сверху ничего не скрывает — её только тянут и на неё наводят.
  const pick = (i: number) => {
    if (solo != null) setSolo(null);
    setOut((o) => (o.includes(i) ? o.filter((x) => x !== i) : order.length - o.length > 1 ? [...o, i] : o));
  };
  const allBack = () => {
    setSolo(null);
    setOut([]);
  };
  const onKey = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input, select')) return;
    if (hasVideo && (e.altKey || e.metaKey) && (e.code === 'ArrowLeft' || e.code === 'ArrowRight')) return e.preventDefault(), e.stopPropagation(), step(e.code === 'ArrowRight' ? 1 : -1);
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const c = e.code;
    // клавиши доски дальше не идут: иначе L заодно открывал бы список и закрывал отчёт, запятая — настройки, «?» — справку экрана
    const mine =
      e.key === '?' ||
      ['KeyG', 'KeyW', 'KeyZ', 'KeyS', 'Enter', 'Digit0'].includes(c) ||
      (c === 'KeyF' && okFocus(focus)) ||
      /^Digit[1-9]$/.test(c) ||
      (hasVideo && (['Space', 'ArrowLeft', 'ArrowRight', 'KeyL'].includes(c) || e.key === ',' || e.key === '.'));
    if (mine) e.stopPropagation();
    if (e.key === '?') return setHelp((h) => !h);
    if (c === 'Space' && hasVideo) return e.preventDefault(), toggle();
    if (e.key === ',' && hasVideo) return step(-1);
    if (e.key === '.' && hasVideo) return step(1);
    if (c === 'ArrowLeft' && hasVideo) return e.preventDefault(), pause(), seek(time - (e.shiftKey ? 5 : 1));
    if (c === 'ArrowRight' && hasVideo) return e.preventDefault(), pause(), seek(time + (e.shiftKey ? 5 : 1));
    if (bySound && ['KeyG', 'KeyW', 'Digit0'].includes(c)) return;
    if (c === 'KeyG') return setMode('grid'), setSolo(null);
    if (c === 'KeyW') return setMode(wipe ? 'grid' : 'wipe'), setSolo(null);
    if (c === 'KeyL' && hasVideo) return setLoop((l) => !l);
    if (c === 'KeyZ') return resetView();
    if (c === 'KeyF' && okFocus(focus)) return toFocus();
    if (c === 'KeyS') return snapshot();
    if (c === 'Enter') return full ? setFull(false) : openFull();
    if (c === 'Digit0') return allBack();
    const d = /^Digit([1-9])$/.exec(c)?.[1];
    if (d && Number(d) <= n) {
      const i = order[Number(d) - 1];
      return wipe ? pick(i) : setSolo(solo === i ? null : i);
    }
  };

  const hasRange = range.a != null && range.b != null;
  const keys: [string, string][] = [
    ['Enter', t('раскрыть на всё окно и свернуть', 'full window on and off')],
    ...((bySound
      ? [['1–9', t('слушать эту дорожку с того же места', 'hear this track from the same place')]]
      : [
          ['G / W', t('рядом / шторка', 'side by side / wipe')],
          ['1–9', t('рядом: показать только этот, шторка: убрать или вернуть', 'grid: only this one, wipe: take out or put back')],
          ['0', t('вернуть все', 'bring all back')],
        ]) as [string, string][]),
    ['Z', t('весь кадр', 'whole frame')],
    ...(okFocus(focus) ? ([['F', t('снова к месту, о котором речь', 'back to the place in question')]] as [string, string][]) : []),
    ['S', t('сохранить вид в PNG', 'save the view as a PNG')],
    ...(hasVideo
      ? ([
          [t('Пробел', 'Space'), t('играть и пауза для всех', 'play / pause all')],
          ['⌥ ← →', t('кадр назад / вперёд; ещё — запятая и точка', 'frame back / forward; also comma and period')],
          ['← →', t('секунда назад / вперёд, с Shift — пять', '1 s back / forward, Shift for 5 s')],
          ['L', t('петля', 'loop')],
        ] as [string, string][])
      : []),
  ];

  // Откуда звук (compare-sound-mark, 23.12.2026): значок стоит на том ролике, который слышно, и переходит за курсором.
  // Звук выключен — на ролике под курсором перечёркнутый динамик: нажал — слышно этот. Нажал ещё раз — тишина.
  const soundMark = (i: number, left?: string) => {
    if (bySound) return null;
    const none = !!silent[i];
    const tip = none ? t('В этом ролике нет звука', 'This video has no sound') : sound ? t('Слышно этот ролик. Нажми — выключить звук', 'You hear this video. Click to mute') : t('Включить звук этого ролика', 'Hear this video');
    return (
      <button key={`s${i}`} type="button" className={`cmp-snd${sound && !none ? ' is-on' : ''}${sound ? ' is-kept' : ''}`} style={left ? { left } : undefined} onClick={() => (setHeard(i), setSound(!sound))} onDoubleClick={(e) => e.stopPropagation()} aria-pressed={sound} aria-label={`${label(i)} — ${tip}`} title={tip}>
        <Icon name={sound && !none ? 'sound' : 'mute'} size={17} />
      </button>
    );
  };

  return (
    <figure className="b-cmp">
      <div className="b-cmp-slot" style={full && hold ? { height: hold } : undefined}>
        <div ref={root} className="cmp" data-full={full || undefined} popover={full ? 'manual' : undefined} tabIndex={0} onKeyDown={onKey}>
          {/* Верхняя панель: только значки. Слева — как показывать, справа — справка и «На всё окно» в углу, где его ищут. */}
          <div className="cmp-bar cmp-top">
            {!bySound && <div className="cmp-seg" role="tablist">
              <button type="button" role="tab" aria-selected={mode === 'grid' && solo == null} onClick={() => (setMode('grid'), setSolo(null))} aria-label={t('Рядом', 'Side by side')} title={t('Рядом (G)', 'Side by side (G)')}>
                <Ico d="M2.5 2.5h4.6v4.6H2.5zM8.9 2.5h4.6v4.6H8.9zM2.5 8.9h4.6v4.6H2.5zM8.9 8.9h4.6v4.6H8.9z" />
              </button>
              <button type="button" role="tab" aria-selected={wipe} onClick={() => (setMode('wipe'), setSolo(null))} aria-label={t('Шторка', 'Wipe')} title={t('Шторка: один кадр с границами (W)', 'Wipe: one frame with dividers (W)')}>
                <Ico d="M2.5 3.5h11v9h-11zM8 2v12M5.6 6.6 4.2 8l1.4 1.4M10.4 6.6 11.8 8l-1.4 1.4" />
              </button>
            </div>}
            {/* сравниваем звук: кнопки — дорожки одного плеера; нажал — слышно эту, с того же места */}
            {bySound && (
              <div className="cmp-chips">
                {order.map((i, pos) => (
                    <button key={i} type="button" className={`cmp-chip is-track${solo === i ? ' on' : ''}`} aria-pressed={solo === i} onClick={() => setSolo(i)} title={`${label(i)}. ${t('Слушать с того же места', 'Hear it from the same place')} (${pos + 1})`}>
                      <b>{pos + 1}</b>
                      {items[i].label && <span>{items[i].label}</span>}
                      {i === audible && <Icon name="sound" size={13} />}
                    </button>
                  ))}
              </div>
            )}
            {!wipe && solo == null && shown.length > 1 && (
              <div className="cmp-step" title={t('Сколько рядов: 1 — все в один ряд', 'Rows: 1 puts them all in one row')}>
                <button type="button" onClick={() => stepRows(-1)} disabled={rows <= 1} aria-label={t('Меньше рядов', 'Fewer rows')} title={t('Меньше рядов: 1 — все кадры в один ряд', 'Fewer rows: 1 puts all frames in one row')}>
                  <Icon name="minus" size={13} stroke={2.4} />
                </button>
                <span title={t('Сколько рядов', 'Rows')}>{rows}</span>
                <button type="button" onClick={() => stepRows(1)} disabled={rows >= shown.length} aria-label={t('Больше рядов', 'More rows')} title={t('Больше рядов', 'More rows')}>
                  <Icon name="plus" size={13} stroke={2.4} />
                </button>
              </div>
            )}
            <span className="cmp-space" />
            {place && (
              <button type="button" className={`cmp-icon is-pen${pen ? ' on' : ''}`} onClick={() => (pen ? setPen(false) : takePen.current())} aria-pressed={pen} aria-label={t('Обвести место', 'Circle a spot')} title={t('Обвести место на кадре', 'Circle a spot on the frame')}>
                <Icon name="pen" size={16} />
                {!pen && Object.values(kept).some(Boolean) && <i className="mk-dot" />}
              </button>
            )}
            {/* Одна кнопка на месте прежней: приближено — «весь кадр»; весь кадр, а у доски есть своё место — «к месту» */}
            {moved ? (
              <button type="button" className="cmp-chipbtn" onClick={resetView} title={t('Весь кадр (Z)', 'Whole frame (Z)')}>
                {Math.round(v0.s * 100)}%
              </button>
            ) : (
              okFocus(focus) && (
                <button type="button" className="cmp-icon cmp-aim" onClick={toFocus} aria-label={t('К месту', 'To the place')} title={`${t('К месту', 'To the place')}${focus!.label ? `: ${focus!.label}` : ''} (F)`}>
                  <Ico d="M8 1.8v2.6M8 11.6v2.6M1.8 8h2.6M11.6 8h2.6M8 11.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4z" />
                </button>
              )
            )}
            <button type="button" className={`cmp-icon${help ? ' on' : ''}`} onClick={() => setHelp(!help)} aria-label={t('Клавиши', 'Keys')} title={t('Клавиши и жесты', 'Keys and gestures')}>
              <Icon name="keyboard" size={16} />
            </button>
            <button type="button" className="cmp-icon is-full" onClick={() => (full ? setFull(false) : openFull())} aria-label={full ? t('Свернуть', 'Exit full window') : t('На всё окно', 'Full window')} title={full ? t('Свернуть (Esc)', 'Exit (Esc)') : t('На всё окно, Enter', 'Full window, Enter')}>
              <Ico d={full ? 'M6.5 2.5v4h-4M9.5 13.5v-4h4M6.5 6.5 2.5 2.5M9.5 9.5l4 4' : 'M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5 9.5 6.5M2.5 13.5l4-4'} />
            </button>
          </div>

          {/* Примеры — на своей строке под панелью: глазик убирает с доски и возвращает, потянул — переставил, навёл — подпись этой картинки на доске отозвалась */}
          {!bySound && (
          <div className="cmp-bar cmp-items">
            <div className="cmp-chips" onDragLeave={dropOut}>
              {order.map((i, pos) => {
                const off = out.includes(i);
                const last = !off && inWipe.length <= 1;
                return (
                  <div
                    key={i}
                    className={`cmp-chip${off ? ' off' : ''}${solo === i ? ' on' : ''}`}
                    title={`${label(i)}. ${t('Потяни, чтобы переставить', 'Drag to reorder')}`}
                    onPointerEnter={() => {
                      if (dragFrom.current) return;
                      lit(i);
                      if (isVideoSrc(items[i].src) && !off) setHeard(i);
                    }}
                    onPointerLeave={() => lit(null)}
                    {...dragProps(i, 'chip')}
                    {...dropProps(i, 'chip')}
                  >
                    <b>{pos + 1}</b>
                    {items[i].label && <span>{items[i].label}</span>}
                    <button type="button" className="cmp-chip-eye" onClick={() => pick(i)} disabled={last} aria-pressed={!off} aria-label={`${label(i)} — ${off ? t('вернуть на доску', 'put back') : t('убрать с доски', 'take out')}`} title={off ? t('Вернуть на доску', 'Put back') : last ? t('Последнюю картинку убрать нельзя', 'The last one stays') : t('Убрать с доски', 'Take out')}>
                      <Ico d={off ? EYE_OFF : EYE} />
                    </button>
                  </div>
                );
              })}
              {(solo != null || out.length > 0) && (
                <button type="button" className="cmp-chipbtn" onClick={allBack} title={t('Вернуть все (0)', 'Bring all back (0)')}>
                  {t('все', 'all')}
                </button>
              )}
            </div>
          </div>
          )}

          <div
            ref={stage}
            className={`cmp-stage${wipe ? ' is-wipe' : ''}${pannable ? ' is-zoomed' : ''}${solo != null && !bySound ? ' is-solo' : ''}${cols >= 4 && !full ? ' is-tight' : ''}${snug ? ' is-snug' : ''}${wipe && tall ? ' is-slim' : ''}`}
            style={{ ['--cols' as string]: cols, ['--ratio' as string]: ratio, ['--box' as string]: solo != null || wipe ? clamp(ratio, 1, 3) : clamp((ratio * cols) / rows, tall ? 1 : 1.2, tall ? 2.4 : 16 / 9) }}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={() => (pan.current = null)}
            onDoubleClick={onDouble}
            onDragLeave={dropOut}
          >
            {items.map((it, i) => {
              const pos = shown.indexOf(i);
              const hidden = pos < 0;
              const clip = wipe && !hidden ? { clipPath: `inset(0 ${(1 - bounds[pos + 1]) * 100}% 0 ${bounds[pos] * 100}%)` } : undefined;
              return (
                <div key={i} data-i={i} data-pen={place ? '' : undefined} className="cmp-tile" style={{ ...clip, order: order.indexOf(i), display: hidden ? 'none' : undefined }} {...(wipe ? {} : dropProps(i, 'tile'))}>
                  {isVideoSrc(it.src) ? (
                    <video
                      ref={(el) => void (els.current[i] = el)}
                      src={NOMEDIA ? undefined : media(it.src)}
                      muted
                      loop={loop && !hasRange}
                      playsInline
                      preload="metadata"
                      style={mediaStyle}
                      onLoadedMetadata={(e) => {
                        const v = e.currentTarget;
                        // первый кадр вместо чёрного прямоугольника: ролик стоит, пока не нажали «играть»
                        if (v.currentTime === 0) {
                          try {
                            v.currentTime = 0.001;
                          } catch {
                            /* не готов */
                          }
                        }
                        if (i === firstVideo) {
                          setDur(v.duration || 0);
                          if (v.videoWidth && v.videoHeight) setRatio(v.videoWidth / v.videoHeight);
                        }
                      }}
                      onPlay={() => i === firstVideo && (setPlaying(true), setPen(false))}
                      onPause={() => i === firstVideo && setPlaying(false)}
                      onTimeUpdate={(e) => {
                        const no = noSound(e.currentTarget);
                        if (no != null) setSilent((old) => (!!old[i] === no ? old : { ...old, [i]: no }));
                      }}
                    />
                  ) : (
                    <img
                      ref={(el) => void (els.current[i] = el)}
                      src={media(it.src)}
                      alt={it.label ?? ''}
                      draggable={false}
                      style={mediaStyle}
                      onLoad={(e) => {
                        const im = e.currentTarget;
                        if (i === 0 && !hasVideo && im.naturalWidth && im.naturalHeight) setRatio(im.naturalWidth / im.naturalHeight);
                      }}
                    />
                  )}
                  {place && (
                    <TileMarker
                      src={it.src}
                      onHave={(have) => setKept((k) => (!!k[i] === have ? k : { ...k, [i]: have }))}
                      target={() => els.current[i]}
                      at={isVideoSrc(it.src) ? frames.name(time, true) || `s${time.toFixed(2)}` : ''}
                      frame={isVideoSrc(it.src) && frames.rate ? `${allVideos.length > 1 && allVideos.includes(it.src) ? `${allVideos.indexOf(it.src) + 1}-` : ''}${frames.name(time, true)}` : undefined}
                      still={!playing && !hidden}
                      armed={pen}
                      hint={i === shown[0]}
                      title={label(i)}
                      dock={dock}
                      onStep={hasVideo ? step : undefined}
                    />
                  )}
                  {!wipe && !bySound && (
                    <span data-i={i} className="cmp-tag is-grab" title={t('Потяни, чтобы переставить', 'Drag to reorder')} {...(solo == null ? dragProps(i, 'tile') : {})}>
                      <b>{order.indexOf(i) + 1}</b>
                      {label(i)}
                    </span>
                  )}
                  {!wipe && i === aimed && soundMark(i)}
                  {!wipe && !bySound && inWipe.length > 1 && (
                    <button type="button" className="cmp-eye" onClick={() => pick(i)} onDoubleClick={(e) => e.stopPropagation()} aria-label={`${label(i)} — ${t('убрать с доски', 'take out')}`} title={t('Убрать с доски. Вернуть — глазиком на кнопке сверху', 'Take out. Bring back with the eye on its chip above')}>
                      <Ico d={EYE} />
                    </button>
                  )}
                </div>
              );
            })}
            {wipe &&
              inWipe.map((i, pos) => (
                <span key={`t${i}`} data-i={i} className="cmp-tag is-wipe" style={{ left: `${((bounds[pos] + bounds[pos + 1]) / 2) * 100}%`, opacity: bounds[pos + 1] - bounds[pos] > 0.12 ? 1 : 0 }}>
                  {label(i)}
                </span>
              ))}
            {wipe &&
              inWipe.map((i, pos) => i === aimed && bounds[pos + 1] - bounds[pos] > 0.1 && soundMark(i, `calc(${bounds[pos] * 100}% + ${pos > 0 ? 22 : 10}px)`))}
            {wipe &&
              inWipe.length > 1 &&
              inWipe.map((i, pos) => (
                <button key={`e${i}`} type="button" className="cmp-eye is-wipe" style={{ right: `calc(${(1 - bounds[pos + 1]) * 100}% + ${pos < inWipe.length - 1 ? 22 : 10}px)`, opacity: bounds[pos + 1] - bounds[pos] > 0.1 ? undefined : 0, pointerEvents: bounds[pos + 1] - bounds[pos] > 0.1 ? undefined : 'none' }} onClick={() => pick(i)} onDoubleClick={(e) => e.stopPropagation()} aria-label={`${label(i)} — ${t('убрать с доски', 'take out')}`} title={t('Убрать с доски. Вернуть — глазиком на кнопке сверху', 'Take out. Bring back with the eye on its chip above')}>
                  <Ico d={EYE} />
                </button>
              ))}
            {wipe &&
              cuts.map((c, i) => (
                <div key={`d${i}`} className="cmp-divider" style={{ left: `${c * 100}%` }} role="slider" aria-label={t('Граница сравнения', 'Comparison divider')} aria-valuenow={Math.round(c * 100)} aria-valuemin={0} aria-valuemax={100} onPointerDown={dragCut(i)}>
                  <i>
                    <Icon name="left" size={12} stroke={2.2} />
                    <Icon name="right" size={12} stroke={2.2} />
                  </i>
                </div>
              ))}
            <i ref={insert} className="cmp-insert" hidden />
            {help && (
              <div className="cmp-help" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
                <b>{t('Клавиши — когда доска выбрана', 'Keys — while the board is focused')}</b>
                <dl>
                  {keys.map(([k, d]) => (
                    <div key={k}>
                      <dt>{k}</dt>
                      <dd>{d}</dd>
                    </div>
                  ))}
                </dl>
                {!bySound && <p>{t('Глазик убирает пример с доски и возвращает: он есть на кнопке сверху и в углу картинки. Потяни кнопку с цифрой или подпись на плитке, чтобы переставить: цветная черта покажет, куда встанет. Навёл на кнопку сверху — подпись этой картинки подсветится. Двойное нажатие на плитку — только она, ещё раз — все. Приблизить — щипок на трекпаде или колесо с ⌘; приближенное можно таскать.', 'The eye takes an item out and puts it back: it sits on the chip above and in the corner of the picture. Drag a numbered chip or a tile label to reorder: a coloured line shows where it will land. Hover a chip to light up that picture\'s label. Double click a tile to see only it, again for all. Zoom with a pinch or ⌘ + wheel; drag to pan.')}</p>}
              </div>
            )}
          </div>

          <div ref={setDock} className="mk-dock" />
          {hasVideo && (
            <div className="cmp-bar cmp-play">
              <button type="button" className="cmp-icon" onClick={() => step(-1)} aria-label={t('Кадр назад', 'Frame back')} title={t('Кадр назад (⌥ ←)', 'Frame back (⌥ ←)')}>
                <Icon name="left" size={15} stroke={2.2} />
              </button>
              <button type="button" className="cmp-icon is-play" onClick={toggle} aria-label={playing ? t('Пауза', 'Pause') : t('Играть все', 'Play all')} title={t('Пробел', 'Space')}>
                <PlayGlyph playing={playing} size={18} />
              </button>
              <button type="button" className="cmp-icon" onClick={() => step(1)} aria-label={t('Кадр вперёд', 'Frame forward')} title={t('Кадр вперёд (⌥ →)', 'Frame forward (⌥ →)')}>
                <Icon name="right" size={15} stroke={2.2} />
              </button>
              <span className="cmp-time audiop-time">
                <b>{frames.clock(time)}</b>
                <i>{frames.length(dur)}</i>
                {!playing && frames.rate && <em title={t('Имя кадра: назови его Claude', 'Frame name: say it to Claude')}>{t('кадр', 'frame')} {frames.name(time, true)}</em>}
              </span>
              <input className="cmp-scrub" type="range" min={0} max={dur || 0} step={0.01} value={Math.min(time, dur || 0)} onChange={(e) => seek(Number(e.currentTarget.value))} aria-label={t('Место в ролике', 'Position')} style={{ ['--v' as string]: `${dur ? (Math.min(time, dur) / dur) * 100 : 0}%` }} />
              <button type="button" className={`cmp-icon${loop ? ' on' : ''}`} onClick={() => setLoop(!loop)} aria-label={t('Петля', 'Loop')} title={t('Петля (L)', 'Loop (L)')}>
                <Ico d="M2.8 7.2V6.4a2.4 2.4 0 0 1 2.4-2.4h7.6M10.6 1.8 12.8 4l-2.2 2.2M13.2 8.8v.8a2.4 2.4 0 0 1-2.4 2.4H3.2M5.4 14.2 3.2 12l2.2-2.2" />
              </button>
              {/* Скорость: при наведении кнопка раздвигается в ползунок с шагом в одну десятую; нажатие на число возвращает 1× */}
              <div className="cmp-rate">
                <input type="range" min={0.1} max={3} step={0.1} value={rate} onChange={(e) => setRate(Math.round(Number(e.currentTarget.value) * 10) / 10)} onDoubleClick={() => setRate(1)} aria-label={t('Скорость', 'Speed')} title={t('Двойное нажатие — снова 1×', 'Double click for 1× again')} />
                <button type="button" onClick={() => setRate(1)} title={t('Скорость: наведи и двигай ползунок; нажатие или двойное нажатие по ползунку — снова 1×', 'Speed: hover and drag; click, or double click the slider, for 1× again')}>
                  {rate.toFixed(1)}×
                </button>
              </div>
              {/* Звук: значок включает и выключает; у включённого при наведении раздвигается тонкий ползунок громкости */}
              <div className={`cmp-vol${sound ? ' on' : ''}`}>
                <button type="button" className="cmp-icon" onClick={() => setSound(!sound)} aria-pressed={sound} aria-label={sound ? t('Выключить звук', 'Sound off') : t('Включить звук', 'Sound on')} title={bySound ? (sound ? t('Выключить звук', 'Sound off') : t('Включить звук', 'Sound on')) : sound ? t('Звук включён: слышно ролик под курсором. Нажми — выключить', 'Sound is on for the video under the pointer. Click to mute') : t('Включить звук — у одного ролика, на который наведёшь', 'Sound on — for the one video under the pointer')}>
                  <Icon name={sound ? 'sound' : 'mute'} size={16} />
                </button>
                {sound && <input type="range" min={0} max={1} step={0.05} value={volume} onChange={(e) => setVolume(Number(e.currentTarget.value))} aria-label={t('Громкость', 'Volume')} title={`${t('Громкость', 'Volume')} ${Math.round(volume * 100)}%`} />}
              </div>
            </div>
          )}
        </div>
      </div>
      {caption && <figcaption>{caption}</figcaption>}
    </figure>
  );
}
