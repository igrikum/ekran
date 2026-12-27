import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { actions, set, useT } from '../store';
import { clamp, upload } from '../lib';
import { useDraft } from '../draft';
import { Icon } from '../ui/Icon';
import { MicButton } from '../ui/MicButton';
import { clockOf, fileOf } from './mediaControls';
import './marker.css';

/**
 * Красный маркер поверх кадра (frame-marker, 24.12.2026). Один слой на все места: плеер, доска сравнения, просмотр картинок.
 * Человек обводит место прямо на кадре и тут же пишет или говорит, что сделать. У каждой обводки свой номер — в поле он встаёт сам:
 * «1 — заблюрить, 2 — заплатка». Отправил — ролик стоит на том же кадре, можно листать дальше.
 * Claude получает обычный комментарий к части отчёта и две картинки в родном размере кадра: с пометками и чистую.
 * Нарисованное хранится в долях кадра, поэтому не съезжает от размера окна и приближения. Неотправленное — черновик своего кадра.
 */

type Pt = [number, number];
export type Stroke = { n: number; pts: Pt[] };
type Kept = Record<string, { sec: number; strokes: Stroke[] }>;
type El = HTMLVideoElement | HTMLImageElement;

/** Куда уйдёт пометка: пузырь и часть отчёта. Нет места — нет и маркера. */
export const MarkPlace = createContext<{ bubbleId: string; blockId?: string } | null>(null);
/** «Обвести» из меню правой кнопки: событие идёт от самого файла вверх, до того, кто его показывает. */
export const PEN_EVENT = 'ekran:pen';
export const canPen = (el: Element | null | undefined) => !!el?.closest('[data-pen]');
export const callPen = (el: Element) => el.dispatchEvent(new CustomEvent(PEN_EVENT, { bubbles: true }));
/** Печатают в поле пометки: клавиши плеера, доски и просмотра его не трогают. */
export const inMarkBar = (t: EventTarget | null) => t instanceof Element && !!t.closest('.mk-bar');

const NOTHING: Kept = {};
const NONE: Stroke[] = [];
const RED = '#ff2a2a';

export function useMarks(src: string) {
  const ctx = useContext(MarkPlace);
  const file = fileOf(src);
  const place = ctx && file ? ctx : null;
  const [kept, setKept] = useDraft<Kept>(place ? `mark:${place.bubbleId}:${file}` : null, NOTHING);
  return { place, file, kept, setKept };
}
export type Marks = ReturnType<typeof useMarks>;

/* ── размеры и рисование: на экране и в файле одно и то же ── */
const natural = (el: El): [number, number] => (el instanceof HTMLVideoElement ? [el.videoWidth, el.videoHeight] : [el.naturalWidth, el.naturalHeight]);
/** Где на экране сам кадр, без чёрных полей вокруг него. */
function frameBox(el: El) {
  const r = el.getBoundingClientRect();
  const [w, h] = natural(el);
  if (!w || !h || !r.width || !r.height) return null;
  const fit = getComputedStyle(el).objectFit;
  if (fit !== 'contain' && fit !== 'cover' && fit !== 'scale-down') return { left: r.left, top: r.top, width: r.width, height: r.height };
  const k = fit === 'cover' ? Math.max(r.width / w, r.height / h) : Math.min(r.width / w, r.height / h);
  return { left: r.left + (r.width - w * k) / 2, top: r.top + (r.height - h * k) / 2, width: w * k, height: h * k };
}
/** Толщина линии и радиус номера в точках кадра. scale — во сколько раз кадр уменьшен на экране: в мелком окне линия не тоньше видимой. */
function pen(w: number, h: number, scale = 1) {
  const base = Math.max(2.2, Math.sqrt(w * h) * 0.0062);
  const lw = scale > 0 ? Math.max(base, 2.6 / scale) : base;
  return { lw, r: Math.max(9, lw * 2.7) };
}
const pathOf = (pts: Pt[], w: number, h: number) => {
  const p = pts.map(([x, y]) => [x * w, y * h]);
  if (p.length < 2) return '';
  let d = `M${p[0][0]} ${p[0][1]}`;
  for (let i = 1; i < p.length - 1; i++) d += `Q${p[i][0]} ${p[i][1]} ${(p[i][0] + p[i + 1][0]) / 2} ${(p[i][1] + p[i + 1][1]) / 2}`;
  const z = p[p.length - 1];
  return `${d}L${z[0]} ${z[1]}`;
};
/** Где стоит номер: у начала обводки, а у точки — рядом, чтобы не закрыть само место. */
function badges(strokes: Stroke[], w: number, h: number, r: number) {
  const seen = new Set<number>();
  return strokes.flatMap((s) => {
    if (seen.has(s.n)) return [];
    seen.add(s.n);
    let x = s.pts[0][0] * w;
    let y = s.pts[0][1] * h;
    if (s.pts.length < 2) {
      x += x + r * 2.6 > w ? -r * 1.6 : r * 1.6;
      y += y - r * 2.6 < 0 ? r * 1.6 : -r * 1.6;
    }
    return [{ n: s.n, x: clamp(x, r + 1, w - r - 1), y: clamp(y, r + 1, h - r - 1) }];
  });
}
/** Кадр в родном размере; с обводками — если они даны. */
function shot(el: El, strokes?: Stroke[]) {
  const [w, h] = natural(el);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  if (!w || !h || !g || (el instanceof HTMLVideoElement && el.readyState < 2)) return null;
  g.drawImage(el, 0, 0, w, h);
  if (!strokes) return c;
  const { lw, r } = pen(w, h);
  g.lineCap = g.lineJoin = 'round';
  for (const s of strokes) {
    if (s.pts.length < 2) {
      const [x, y] = [s.pts[0][0] * w, s.pts[0][1] * h];
      for (const [color, rad] of [['#fff', lw * 1.6], [RED, lw * 1.15]] as const) {
        g.fillStyle = color;
        g.beginPath();
        g.arc(x, y, rad, 0, Math.PI * 2);
        g.fill();
      }
      continue;
    }
    const p = new Path2D(pathOf(s.pts, w, h));
    for (const [color, width] of [['rgba(255,255,255,0.85)', lw * 1.6], [RED, lw]] as const) {
      g.strokeStyle = color;
      g.lineWidth = width;
      g.stroke(p);
    }
  }
  g.textAlign = 'center';
  g.font = `700 ${r * 1.35}px -apple-system, system-ui, sans-serif`;
  for (const b of badges(strokes, w, h, r)) {
    g.beginPath();
    g.arc(b.x, b.y, r, 0, Math.PI * 2);
    g.fillStyle = RED;
    g.fill();
    g.strokeStyle = '#fff';
    g.lineWidth = r * 0.16;
    g.stroke();
    g.fillStyle = '#fff';
    g.fillText(String(b.n), b.x, b.y + r * 0.48);
  }
  return c;
}
/** Холст в файл PNG. В скрытой вкладке toBlob может не ответить — тогда берём ту же картинку адресом. */
const toPng = (c: HTMLCanvasElement) =>
  new Promise<Blob>((done, fail) => {
    const plan = window.setTimeout(() => {
      try {
        const raw = atob(c.toDataURL('image/png').split(',')[1]);
        done(new Blob([Uint8Array.from(raw, (x) => x.charCodeAt(0))], { type: 'image/png' }));
      } catch (e) {
        fail(e as Error);
      }
    }, 4000);
    c.toBlob((b) => {
      if (!b) return;
      window.clearTimeout(plan);
      done(b);
    }, 'image/png');
  });

/* ── номера в тексте ── */
const label = (n: number) => `${n} — `;
const hasLabel = (text: string, n: number) => new RegExp(`(^|\\n)${n} — `).test(text);
const bare = (text: string) => text.split('\n').filter((l) => !/^\s*\d+ —\s*$/.test(l)).join('\n').trim();

/** Рамка обводок с одним номером: быстрый второй росчерк рядом (наконечник стрелки, крестик) — то же место, а не новое. */
function near(a: Stroke[], b: Pt[]) {
  const box = (p: Pt[], m: number) => [Math.min(...p.map((q) => q[0])) - m, Math.min(...p.map((q) => q[1])) - m, Math.max(...p.map((q) => q[0])) + m, Math.max(...p.map((q) => q[1])) + m];
  const A = box(a.flatMap((s) => s.pts), 0.03);
  const B = box(b, 0);
  return A[0] < B[2] && B[0] < A[2] && A[1] < B[3] && B[1] < A[3];
}

let lastInk: string | null = null; // чей росчерк был последним: на доске слоёв несколько, а ⌘Z один

export function Marker({
  marks,
  target,
  at,
  frame,
  still,
  armed,
  auto,
  hint,
  title,
  dock,
  onBegin,
  onStep,
  onDone,
}: {
  marks: Marks;
  /** Сам ролик или картинка. */
  target: () => El | null;
  /** Какой это кадр: у каждого свои пометки. У картинки — пусто. */
  at: string;
  /** Имя кадра для Claude: «2-148». */
  frame?: string;
  /** Кадр стоит: по идущему ролику не рисуют. */
  still: boolean;
  /** Маркер взяли в руку: рисует любое движение. */
  armed?: boolean;
  /** Плеер: маркер в руку не берут — потянул по стоящему кадру, и рисуешь; щелчок по-прежнему пускает ролик. */
  auto?: boolean;
  /** Пока ничего не нарисовано, показать на месте поля подсказку. */
  hint?: boolean;
  /** Чьё это поле: на доске кадров несколько, у каждого своё. */
  title?: string;
  /** Где стоит поле для слов. */
  dock: HTMLElement | null;
  onBegin?: () => void;
  onStep?: (d: number) => void;
  onDone?: () => void;
}) {
  const t = useT();
  const id = useId();
  const layer = useRef<SVGSVGElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const { place, file, kept, setKept } = marks;
  const strokes = kept[at]?.strokes ?? NONE;
  const [cur, setCur] = useState<Pt[] | null>(null);
  const [text, setText] = useDraft<string>(place ? `mark-text:${place.bubbleId}:${file}@${at}` : null, '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);
  const [scale, setScale] = useState(1);
  const inkLast = useRef(false); // последним действием был росчерк, а не буква: ⌘Z снимает его
  const wantField = useRef(false);
  const lastEnd = useRef(-1e6);

  const live = !!place && still;
  const engaged = live && !busy && (!!armed || (!!auto && strokes.length > 0));
  const drawn = live && (!!armed || !!auto) && (strokes.length > 0 || !!cur);
  const now = useRef({ engaged, at, strokes, text, onBegin });
  now.current = { engaged, at, strokes, text, onBegin };

  const commit = (pts: Pt[], began: number) => {
    const s = now.current;
    const last = s.strokes[s.strokes.length - 1];
    const same = !!last && pts.length > 1 && began - lastEnd.current < 700 && near(s.strokes.filter((x) => x.n === last.n), pts);
    const n = same ? last.n : (last?.n ?? 0) + 1;
    const el = target();
    lastEnd.current = performance.now();
    inkLast.current = true;
    lastInk = id;
    wantField.current = true;
    setError('');
    setSent(false);
    setKept((k) => ({ ...k, [s.at]: { sec: el instanceof HTMLVideoElement ? el.currentTime : 0, strokes: [...(k[s.at]?.strokes ?? []), { n, pts }] } }));
    if (!hasLabel(s.text, n)) setText((v) => `${v.trim() ? `${v.replace(/\s*$/, '')}\n` : ''}${label(n)}`);
  };
  const undo = () => {
    const { strokes: s, at: a } = now.current;
    const last = s[s.length - 1];
    if (!last) return;
    const rest = s.slice(0, -1);
    inkLast.current = true;
    if (!rest.length && lastInk === id) lastInk = null;
    setKept((k) => {
      const { [a]: old, ...others } = k;
      return rest.length ? { ...k, [a]: { ...old, strokes: rest } } : others;
    });
    // вместе с обводкой уходит её пустой номер; написанные слова остаются
    if (!rest.some((x) => x.n === last.n)) setText((v) => v.replace(new RegExp(`\\n?(^|(?<=\\n))${last.n} —\\s*$`), '').replace(/\n+$/, ''));
  };
  const acts = useRef({ commit, undo });
  acts.current = { commit, undo };

  // рисование: указатель слушаем на том, внутри чего стоит кадр, и раньше остальных
  useEffect(() => {
    if (!live) return;
    const el = target();
    const host = el?.parentElement;
    if (!el || !host) return;
    let stop: (() => void) | null = null;
    const mine = (e: Event) => e.target === el || (e.target instanceof Node && !!layer.current?.contains(e.target));
    const down = (e: PointerEvent) => {
      const { engaged: on } = now.current;
      if (e.button !== 0 || e.altKey || e.metaKey || e.ctrlKey || stop || !mine(e)) return;
      if (!on && !auto) return;
      // пальцем в отчёте листают: рисует он только на всё окно или когда маркер уже в руке
      if (!on && e.pointerType === 'touch' && !host.closest('[data-full]')) return;
      const b = frameBox(el);
      if (!b || e.clientX < b.left - 6 || e.clientX > b.left + b.width + 6 || e.clientY < b.top - 6 || e.clientY > b.top + b.height + 6) return;
      const pt = (x: number, y: number): Pt => [Math.round(clamp((x - b.left) / b.width, 0, 1) * 1e4) / 1e4, Math.round(clamp((y - b.top) / b.height, 0, 1) * 1e4) / 1e4];
      const pts: Pt[] = [pt(e.clientX, e.clientY)];
      const began = performance.now();
      let begun = false;
      if (on) {
        e.preventDefault();
        e.stopPropagation();
      }
      const move = (ev: PointerEvent) => {
        if (ev.pointerId !== e.pointerId) return;
        if (!begun) {
          if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 5) return;
          begun = true;
          now.current.onBegin?.();
          host.toggleAttribute('data-drawing', true);
          window.getSelection()?.removeAllRanges();
        }
        const all = ev.getCoalescedEvents?.() ?? [];
        for (const c of all.length ? all : [ev]) {
          const p = pt(c.clientX, c.clientY);
          const z = pts[pts.length - 1];
          if (Math.hypot((p[0] - z[0]) * b.width, (p[1] - z[1]) * b.height) >= 1.5) pts.push(p);
        }
        setCur([...pts]);
      };
      const end = (ev: PointerEvent) => {
        if (ev.pointerId !== e.pointerId) return;
        stop?.();
        if (ev.type === 'pointercancel' || (!begun && !on)) return;
        // щелчок после росчерка не пускает ролик и ничего не открывает
        const eat = (c: MouseEvent) => (c.stopPropagation(), c.preventDefault());
        window.addEventListener('click', eat, { capture: true, once: true });
        window.setTimeout(() => window.removeEventListener('click', eat, true), 60);
        acts.current.commit(begun ? pts : [pts[0]], began);
      };
      stop = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', end);
        window.removeEventListener('pointercancel', end);
        host.toggleAttribute('data-drawing', false);
        setCur(null);
        stop = null;
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', end);
      window.addEventListener('pointercancel', end);
    };
    // нажатие по слою не уводит курсор из поля и не доходит до двойного щелчка «на всё окно»
    const hush = (e: Event) => {
      if (!now.current.engaged || !(e.target instanceof Node) || !layer.current?.contains(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
    };
    host.addEventListener('pointerdown', down, true);
    host.addEventListener('mousedown', hush, true);
    host.addEventListener('dblclick', hush, true);
    return () => {
      stop?.();
      host.removeEventListener('pointerdown', down, true);
      host.removeEventListener('mousedown', hush, true);
      host.removeEventListener('dblclick', hush, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, auto, file]);

  // слой лежит ровно на кадре: окно, приближение и раскрытие он догоняет сам
  const shown = engaged || drawn;
  const lay = () => {
    const el = target();
    const svg = layer.current;
    const host = svg?.parentElement;
    const b = el && frameBox(el);
    if (!svg || !host || !b) return;
    const hr = host.getBoundingClientRect();
    const k = hr.width / host.offsetWidth || 1;
    const css = `left:${((b.left - hr.left) / k).toFixed(2)}px;top:${((b.top - hr.top) / k).toFixed(2)}px;width:${(b.width / k).toFixed(2)}px;height:${(b.height / k).toFixed(2)}px`;
    if (svg.dataset.at === css) return;
    svg.dataset.at = css;
    svg.style.cssText = css;
    setScale(b.width / k / natural(el)[0]);
  };
  useLayoutEffect(() => {
    if (shown) lay();
  });
  useEffect(() => {
    if (!shown) return;
    let raf = 0;
    const tick = () => {
      lay();
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const el = target();
    const ro = new ResizeObserver(lay);
    if (el) ro.observe(el);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown]);

  // ⌘Z снимает последнюю обводку. Последним печатал — отмену букв оставляем полю
  const undoable = engaged && strokes.length > 0;
  useEffect(() => {
    if (!undoable) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.code !== 'KeyZ' || (lastInk && lastInk !== id)) return;
      const el = e.target as HTMLElement | null;
      if (el === field.current ? !inkLast.current : /^(INPUT|TEXTAREA)$/.test(el?.tagName ?? '')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      acts.current.undo();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [undoable, id]);
  useEffect(() => () => void (lastInk === id && (lastInk = null)), [id]);

  // обвёл — курсор уже в поле, сразу после номера. На телефоне сам не встаёт: клавиатура закрыла бы кадр
  useEffect(() => {
    if (!wantField.current || !strokes.length) return;
    wantField.current = false;
    const f = field.current;
    if (!f) return;
    if (!matchMedia('(pointer: coarse)').matches) {
      f.focus({ preventScroll: true });
      f.setSelectionRange(f.value.length, f.value.length);
    }
    f.closest('.mk-bar')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [strokes, text]);
  useEffect(() => {
    if (!sent) return;
    const off = window.setTimeout(() => setSent(false), 1800);
    return () => window.clearTimeout(off);
  }, [sent]);

  const back = () => target()?.closest<HTMLElement>('[tabindex]')?.focus({ preventScroll: true });
  const send = async () => {
    const el = target();
    if (!el || !place || busy || !strokes.length) return;
    // оба снимка — сразу, пока на экране тот самый кадр
    const marked = shot(el, strokes);
    const clean = shot(el);
    if (!marked || !clean) return setError(t('кадр ещё не загрузился', 'the frame has not loaded yet'));
    const name = file.split('/').pop() ?? file;
    const words = bare(text);
    const quote = `${name}${el instanceof HTMLVideoElement ? `, ${clockOf(el)}` : ''}${frame ? `, ${t('кадр', 'frame')} ${frame}` : ''}`;
    const stem = `${name.replace(/\.[^.]+$/, '').slice(0, 42)}${frame ? `-${t('кадр', 'frame')}-${frame}` : ''}`;
    setBusy(true);
    setError('');
    try {
      const put = async (c: HTMLCanvasElement, as: string) => upload(place.bubbleId, new File([await toPng(c)], as, { type: 'image/png' }), as);
      // порядок важен: сначала с пометками, следом его чистая пара (markedPairs в frame-names.mjs)
      const a = await put(marked, `${stem}-${t('пометки', 'marks')}.png`);
      const b = await put(clean, `${stem}.png`);
      await actions.comment(place.bubbleId, words, { ...(place.blockId ? { blockId: place.blockId } : {}), quote, files: [a.path, b.path] });
      setKept((k) => {
        const { [at]: _gone, ...others } = k;
        return others;
      });
      setText('');
      // Кадр во всё окно закрывает плашку «Комментарий отправлен»: говорим об этом здесь, а её убираем — иначе невидимая забрала бы Esc
      if (el.closest('[data-full], .viewer')) {
        set({ toast: null });
        setSent(true);
      }
      onDone?.();
      back();
    } catch (e) {
      setError(e instanceof TypeError ? t('нет связи с Экраном, пометка цела — отправь ещё раз', 'no connection to the Screen, the note is kept — send it again') : (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const el = shown ? target() : null;
  const [w, h] = el ? natural(el) : [0, 0];
  const p = pen(w || 1, h || 1, scale);
  const all: Stroke[] = cur && cur.length > 1 ? [...strokes, { n: 0, pts: cur }] : strokes;
  const bar = live && (strokes.length > 0 || busy) && (armed || auto);
  const swallow = (e: { stopPropagation: () => void }) => e.stopPropagation();
  return (
    <>
      {shown && w > 0 && (
        <svg ref={layer} className="mk-layer" data-on={engaged || undefined} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden>
          {all.map((s, i) =>
            s.pts.length < 2 ? (
              <circle key={i} cx={s.pts[0][0] * w} cy={s.pts[0][1] * h} r={p.lw * 1.35} fill={RED} stroke="#fff" strokeWidth={p.lw * 0.45} />
            ) : (
              <g key={i} fill="none" strokeLinecap="round" strokeLinejoin="round">
                <path d={pathOf(s.pts, w, h)} stroke="rgba(255,255,255,0.85)" strokeWidth={p.lw * 1.6} />
                <path d={pathOf(s.pts, w, h)} stroke={RED} strokeWidth={p.lw} />
              </g>
            ),
          )}
          {badges(strokes, w, h, p.r).map((b) => (
            <g key={`n${b.n}`}>
              <circle cx={b.x} cy={b.y} r={p.r} fill={RED} stroke="#fff" strokeWidth={p.r * 0.16} />
              <text x={b.x} y={b.y + p.r * 0.48} textAnchor="middle" fontSize={p.r * 1.35} fontWeight={700} fill="#fff">
                {b.n}
              </text>
            </g>
          ))}
        </svg>
      )}
      {dock &&
        (bar || sent || (hint && engaged)) &&
        createPortal(
          <div className={`mk-bar${bar ? '' : ' is-hint'}${error ? ' is-error' : ''}`} onPointerDown={swallow} onPointerMove={swallow} onPointerUp={swallow} onClick={swallow} onDoubleClick={swallow}>
            {!bar ? (
              <span className={`mk-hint${sent ? ' is-sent' : ''}`} role="status">
                <Icon name={sent ? 'check' : 'pen'} size={16} stroke={sent ? 2.2 : 1.7} />
                {sent ? t('Отправлено', 'Sent') : t('Обведи место на кадре', 'Circle a spot on the frame')}
              </span>
            ) : (
              <>
                {title && <b className="mk-title">{title}</b>}
                <textarea
                  ref={field}
                  rows={1}
                  value={text}
                  disabled={busy}
                  placeholder={t('Что здесь сделать?', 'What to do here?')}
                  aria-label={t('Что сделать в обведённом месте', 'What to do in the circled spot')}
                  onChange={(e) => {
                    inkLast.current = false;
                    setText(e.target.value);
                  }}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      void send();
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      back();
                    } else if (onStep && (e.altKey || e.metaKey) && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !bare(text)) {
                      // слов ещё нет — ⌥ со стрелкой листает кадры, как и раньше
                      e.preventDefault();
                      back();
                      onStep(e.key === 'ArrowRight' ? 1 : -1);
                    }
                  }}
                />
                <MicButton
                  keep={place ? `mark-text:${place.bubbleId}:${file}@${at}` : undefined}
                  field={() => field.current}
                  onText={(said) => {
                    inkLast.current = false;
                    setText((v) => (v.trim() ? `${v.replace(/\s*$/, '')} ${said}` : said));
                    field.current?.focus({ preventScroll: true });
                  }}
                />
                <button type="button" onClick={undo} disabled={busy} title={t('Убрать последнюю обводку  ⌘Z', 'Remove the last mark  ⌘Z')} aria-label={t('Убрать последнюю обводку', 'Remove the last mark')}>
                  <Icon name="restore" size={17} />
                </button>
                <button type="button" className="mk-send" onClick={() => void send()} disabled={busy} title={t('Отправить Claude кадр с пометками  ↩', 'Send the marked frame to Claude  ↩')} aria-label={t('Отправить кадр с пометками', 'Send the marked frame')}>
                  {busy ? <span className="mic-spin" /> : <Icon name="up" size={17} stroke={2.4} />}
                </button>
                {error && <em role="alert">{t(`Не ушло: ${error}`, `Not sent: ${error}`)}</em>}
              </>
            )}
          </div>,
          dock,
        )}
    </>
  );
}
