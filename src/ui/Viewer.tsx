import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { reducedMotion, useStore, useT } from '../store';
import { clamp, media, newSwipe, pinchOnEnd, swipeFeed } from '../lib';
import { isVideoSrc } from '../report/CompareBoard';
import { Icon } from './Icon';
import { VideoPlayer } from '../report/VideoPlayer';
import { PlayGlyph } from '../report/mediaControls';
import { inMarkBar, Marker, PEN_EVENT, useMarks } from '../report/Marker';
import './viewer.css';

/*
 * Один просмотрщик картинок и видео на весь экран — для галереи в отчёте, виджета на графе и окна «Медиа».
 * Тёмный фон, картинка по центру. Приближается как в просмотрщиках фото: щипок трекпада, колесо мыши (с ⌘/Ctrl и без),
 * двойной щелчок — вдвое к точке и обратно; приближенную тянут мышью. Зум — к курсору, от 1 до 8 раз.
 * Стрелки ←/→, жест вбок и протяжка без зума — соседняя; Esc, крестик или щелчок по фону — закрыть.
 * Видео — нашим плеером (тот же пульт, что в отчёте), без автозапуска и сначала без звука; видео не приближается.
 * Внизу — пульт в стиле плееров (30.11): листание и счёт, приближение, скачать; над ним лента маленьких кадров и подпись.
 * Значок маркера (frame-marker) — обвести место красным и тут же написать, что сделать; без маркера всё по-прежнему.
 * Повод — слова пользователя: «когда я раскрываю фото на весь экран, я не могу тачпадом приблизить».
 */

export type ViewItem = { src: string; caption?: string; poster?: string; label?: ReactNode };

const MAX = 8;
/** Состояние жеста вбок. Общее и живёт вне эффекта: смена картинки не должна сбрасывать его, иначе хвост взмаха листает дальше. */
const swipe = newSwipe();

export function Viewer({ items, index, onIndex, onOpen, openTitle, pen }: { items: ViewItem[]; index: number | null; onIndex: (i: number | null) => void; onOpen?: (i: number) => void; openTitle?: string; /** открыть сразу с маркером в руке */ pen?: boolean }) {
  const it = index == null ? null : items[index];
  // в теле страницы, а не на месте: внутри стеклянной плашки «во весь экран» значило бы «во всю плашку»
  return createPortal(<AnimatePresence>{it && <Stage key="viewer" items={items} index={index!} onIndex={onIndex} onOpen={onOpen} openTitle={openTitle} startPen={pen} />}</AnimatePresence>, document.body);
}

type View = { s: number; x: number; y: number };
const ONE: View = { s: 1, x: 0, y: 0 };

function Stage({ items, index, onIndex, onOpen, openTitle, startPen }: { items: ViewItem[]; index: number; onIndex: (i: number | null) => void; onOpen?: (i: number) => void; openTitle?: string; startPen?: boolean }) {
  const t = useT();
  const reduced = useStore(reducedMotion);
  const n = items.length;
  const it = items[index];
  const video = isVideoSrc(it.src);
  const [view, setViewState] = useState<View>(ONE);
  const [anim, setAnim] = useState(false);
  const ink = useMarks(media(it.src));
  const [pen, setPen] = useState(!!startPen);
  const [dock, setDock] = useState<HTMLElement | null>(null);
  const first = useRef(index);
  useEffect(() => {
    if (first.current !== index) setPen(false); // другая картинка — маркер отложен
    first.current = index;
  }, [index]);
  useEffect(() => {
    const el = stage.current;
    if (!el || video) return;
    const onPen = () => setPen(true);
    el.addEventListener(PEN_EVENT, onPen);
    return () => el.removeEventListener(PEN_EVENT, onPen);
  }, [video]);
  const live = useRef(view);
  const stage = useRef<HTMLDivElement>(null);
  const pic = useRef<HTMLImageElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  // лента маленьких кадров следует за выбранным
  useEffect(() => {
    strip.current?.querySelector('.vw-thumb.on')?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
  }, [index]);
  const setView = (v: View, smooth = false) => {
    live.current = v;
    setAnim(smooth && !reduced);
    setViewState(v);
  };
  // другая картинка — снова целиком
  useLayoutEffect(() => setView(ONE), [index]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Сдвиг не даёт картинке уйти с экрана: край приближенной картинки не отходит от края окна. */
  const fit = (v: View): View => {
    const img = pic.current;
    const st = stage.current;
    if (!img || !st) return v;
    const mx = Math.max(0, (img.offsetWidth * v.s - st.clientWidth) / 2);
    const my = Math.max(0, (img.offsetHeight * v.s - st.clientHeight) / 2);
    return { s: v.s, x: clamp(v.x, -mx, mx), y: clamp(v.y, -my, my) };
  };
  /** Приблизить в factor раз так, чтобы точка картинки под курсором осталась под курсором. */
  const zoomAt = (factor: number, cx: number, cy: number, smooth = false) => {
    const st = stage.current;
    if (!st || video) return;
    const r = st.getBoundingClientRect();
    const v = live.current;
    const s2 = clamp(v.s * factor, 1, MAX);
    const ox = cx - (r.left + r.width / 2);
    const oy = cy - (r.top + r.height / 2);
    // точка под курсором в координатах картинки (до масштаба) — та же после
    const ux = (ox - v.x) / v.s;
    const uy = (oy - v.y) / v.s;
    setView(s2 <= 1.001 ? ONE : fit({ s: s2, x: ox - ux * s2, y: oy - uy * s2 }), smooth);
  };
  const turn = (d: number) => n > 1 && onIndex((index + d + n) % n);

  // клавиши, колесо и щипок — пока открыт просмотр, ничто под ним их не получает
  useEffect(() => {
    const centre = () => {
      const r = stage.current?.getBoundingClientRect();
      return r ? [r.left + r.width / 2, r.top + r.height / 2] : [innerWidth / 2, innerHeight / 2];
    };
    const onKey = (e: KeyboardEvent) => {
      const k = e.key;
      if (inMarkBar(e.target)) return; // печатают в поле пометки
      if (k === 'Escape') {
        e.preventDefault();
        if (pen) setPen(false);
        else onIndex(null);
      } else if (k === 'ArrowRight' || k === 'ArrowLeft') {
        e.preventDefault();
        turn(k === 'ArrowRight' ? 1 : -1);
      } else if ((k === '+' || k === '=') && !e.metaKey) {
        e.preventDefault();
        zoomAt(1.6, ...(centre() as [number, number]), true);
      } else if (k === '-' && !e.metaKey) {
        e.preventDefault();
        zoomAt(1 / 1.6, ...(centre() as [number, number]), true);
      } else if (k === '0' && !e.metaKey) {
        e.preventDefault();
        setView(ONE, true);
      } else if (k === ' ' && video && !(document.activeElement instanceof HTMLButtonElement)) {
        e.preventDefault();
        const v = stage.current?.querySelector('video');
        if (v) void (v.paused ? v.play() : v.pause());
      } else if (k === 'Enter' && onOpen && !(document.activeElement instanceof HTMLButtonElement)) {
        e.preventDefault();
        onOpen(index);
      }
      // буквы не переключают экран под просмотром (P, L, G и другие)
      if (!e.metaKey && !e.ctrlKey && !e.altKey) e.stopPropagation();
    };
    const onWheel = (e: WheelEvent) => {
      // страница под просмотром не листается и не увеличивается
      e.preventDefault();
      e.stopPropagation();
      const v = live.current;
      const dx = e.deltaX;
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      // щипок трекпада (браузер шлёт колесо с Ctrl) и колесо с ⌘/Ctrl — приближение к курсору
      if (e.ctrlKey || e.metaKey) {
        // свёл пальцы на неприближенной — закрыть, как раньше
        if (e.ctrlKey && v.s <= 1.001 && dy > 0) return pinchOnEnd(dy, () => onIndex(null));
        return zoomAt(Math.exp(-dy * (e.ctrlKey ? 0.012 : 0.0025)), e.clientX, e.clientY);
      }
      const side = Math.abs(dx) > Math.abs(dy) * 1.4;
      if (side && v.s <= 1.001) {
        // жест вбок — соседняя картинка: один жест — одна картинка
        const dir = swipeFeed(swipe, dx, performance.now());
        if (dir) turn(dir);
        return;
      }
      if (side) return setView(fit({ ...v, x: v.x - dx }));
      // обычное колесо — приближение, как в просмотрщиках фото
      zoomAt(Math.exp(-dy * 0.0025), e.clientX, e.clientY);
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('wheel', onWheel, { capture: true, passive: false });
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('wheel', onWheel, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, n, onIndex, onOpen, video, pen]);

  // протяжка: приближенную — двигать; неприближенную — вбок к соседней. Щелчок по фону без протяжки — закрыть.
  const drag = useRef<{ x: number; y: number; vx: number; vy: number; moved: boolean; id: number; bg: boolean } | null>(null);
  const zoomedAt = useRef(0);
  const onDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button, video, a, input, .videop')) return;
    // где нажал, запоминаем сразу: после захвата указателя отпускание приходит самой сцене
    drag.current = { x: e.clientX, y: e.clientY, vx: live.current.x, vy: live.current.y, moved: false, id: e.pointerId, bg: !(e.target as HTMLElement).closest('img, .vw-dock') };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* указатель уже отпущен */
    }
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const mx = e.clientX - d.x;
    const my = e.clientY - d.y;
    if (Math.abs(mx) + Math.abs(my) > 4) d.moved = true;
    if (d.moved && live.current.s > 1.001) setView(fit({ s: live.current.s, x: d.vx + mx, y: d.vy + my }));
  };
  const onUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.id !== e.pointerId) return;
    const mx = e.clientX - d.x;
    if (live.current.s <= 1.001 && d.moved && Math.abs(mx) > 70 && Math.abs(mx) > Math.abs(e.clientY - d.y)) return turn(mx < 0 ? 1 : -1);
    // щелчок мимо картинки — закрыть
    if (!d.moved && d.bg) return onIndex(null);
    // Щелчок по самой картинке приближает вдвое к этому месту: курсор там — лупа с плюсом, и он должен срабатывать с первого раза
    // (пользователь 30.11: «курсор плюсик в лупе не срабатывает с первого раза» — раньше приближал только двойной щелчок).
    if (!d.moved && !d.bg && !video && live.current.s <= 1.001) {
      zoomedAt.current = performance.now();
      zoomAt(2, e.clientX, e.clientY, true);
    }
  };
  const onDouble = (e: React.MouseEvent) => {
    // попал ли по картинке — по её месту на экране: после захвата указателя событие приходит самой сцене
    const r = pic.current?.getBoundingClientRect();
    if (video || !r || e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return;
    // первый щелчок двойного уже приблизил картинку — второй её не отдаляет обратно; двойной по приближенной — вернуть целиком
    if (performance.now() - zoomedAt.current < 500) return;
    if (live.current.s > 1.001) setView(ONE, true);
  };

  const zoomed = view.s > 1.001;
  const zoomBy = (factor: number) => {
    const r = stage.current?.getBoundingClientRect();
    zoomAt(factor, r ? r.left + r.width / 2 : innerWidth / 2, r ? r.top + r.height / 2 : innerHeight / 2, true);
  };
  return (
    <motion.div
      className="viewer"
      role="dialog"
      aria-modal="true"
      aria-label={t('Просмотр', 'Viewer')}
      // Щелчок по любому свободному месту закрывает просмотр — и внизу, вокруг пульта и ленты, тоже. После переделки 30.11 низ стал
      // отдельной полосой, и щелчки по её свободным местам никуда не попадали (пользователь: «почему ничего не происходит?»).
      onClick={(e) => {
        const el = e.target as HTMLElement;
        if (el === e.currentTarget || el.classList.contains('vw-dock') || el.classList.contains('vw-top') || el.classList.contains('vw-space')) onIndex(null);
      }}
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reduced ? 0 : 0.18 }}>
      <div className="vw-top">
        <span className="vw-space" />
        {onOpen && (
          <button className="vw-btn" onClick={() => onOpen(index)} title={openTitle ?? t('Открыть в пузыре  ↩', 'Open in its bubble  ↩')} aria-label={t('Открыть в пузыре', 'Open in its bubble')}>
            <Icon name="inbubble" size={19} />
          </button>
        )}
        <button className="vw-btn" onClick={() => onIndex(null)} title="Esc" aria-label={t('Закрыть', 'Close')}>
          <Icon name="close" size={18} />
        </button>
      </div>
      <div ref={stage} data-pen={ink.place && !video ? '' : undefined} className={`vw-stage${zoomed ? ' is-zoomed' : ''}${video ? ' is-video' : ''}`} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => (drag.current = null)} onDoubleClick={onDouble}>
        {video ? (
          <VideoPlayer key={index} src={media(it.src)} poster={it.poster ? media(it.poster) : undefined} embed startMuted />
        ) : (
          <motion.img
            key={index}
            ref={pic}
            src={media(it.src)}
            alt={it.caption ?? ''}
            draggable={false}
            className={anim ? 'is-anim' : undefined}
            initial={reduced ? false : { opacity: 0, scale: 0.94 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ type: 'spring', stiffness: 320, damping: 30 }}
            // зум и сдвиг — отдельными свойствами CSS (translate, scale): transform остаётся за появлением картинки
            style={{ ['--x' as string]: `${view.x}px`, ['--y' as string]: `${view.y}px`, ['--s' as string]: view.s }}
          />
        )}
        {!video && <Marker key={it.src} marks={ink} target={() => pic.current} at="" still armed={pen} hint dock={dock} onDone={() => setPen(false)} />}
      </div>
      {n > 1 && (
        <>
          <button className="vw-nav is-prev" onClick={() => turn(-1)} title="←" aria-label={t('Предыдущая', 'Previous')}>
            <Icon name="left" size={20} stroke={2} />
          </button>
          <button className="vw-nav is-next" onClick={() => turn(1)} title="→" aria-label={t('Следующая', 'Next')}>
            <Icon name="right" size={20} stroke={2} />
          </button>
        </>
      )}
      <div className="vw-dock">
        <div ref={setDock} className="mk-dock" />
        {(it.caption || it.label) && (
          <div className="vw-cap">
            {it.label}
            {it.caption && <span>{it.caption}</span>}
          </div>
        )}
        {n > 1 && (
          <div className="vw-strip" ref={strip}>
            {/* в окне «Медиа» кадров сотни: в ленте стоят только соседи выбранного, по дюжине с каждой стороны */}
            {items.map((x, i) =>
              n > 40 && Math.abs(i - index) > 12 ? null : (
              <button key={i} className={`vw-thumb${i === index ? ' on' : ''}`} onClick={() => onIndex(i)} aria-label={`${i + 1}`} aria-current={i === index}>
                {isVideoSrc(x.src) ? (
                  x.poster ? (
                    <img src={media(x.poster)} data-src={x.src} alt="" draggable={false} loading="lazy" />
                  ) : (
                    <span className="vw-thumb-video">
                      <PlayGlyph playing={false} size={14} />
                    </span>
                  )
                ) : (
                  <img src={media(x.src)} alt="" draggable={false} loading="lazy" />
                )}
              </button>
              ),
            )}
          </div>
        )}
        <div className="vw-bar">
          {n > 1 && (
            <>
              <button className="vw-ic" onClick={() => turn(-1)} title={t('Предыдущая  ←', 'Previous  ←')} aria-label={t('Предыдущая', 'Previous')}>
                <Icon name="left" size={18} stroke={1.9} />
              </button>
              <span className="vw-count">
                <b>{index + 1}</b>
                <i>{n}</i>
              </span>
              <button className="vw-ic" onClick={() => turn(1)} title={t('Следующая  →', 'Next  →')} aria-label={t('Следующая', 'Next')}>
                <Icon name="right" size={18} stroke={1.9} />
              </button>
            </>
          )}
          {!video && (
            <>
              {n > 1 && <i className="vw-sep" />}
              <button className="vw-ic" onClick={() => zoomBy(1 / 1.6)} disabled={!zoomed} title={t('Отдалить  −', 'Zoom out  −')} aria-label={t('Отдалить', 'Zoom out')}>
                <Icon name="minus" size={18} stroke={1.9} />
              </button>
              <button className="vw-zoom" onClick={() => setView(ONE, true)} title={t('Вернуть целиком  0', 'Fit to screen  0')}>
                {Math.round(view.s * 100)}%
              </button>
              <button className="vw-ic" onClick={() => zoomBy(1.6)} disabled={view.s >= MAX - 0.001} title={t('Приблизить  +', 'Zoom in  +')} aria-label={t('Приблизить', 'Zoom in')}>
                <Icon name="plus" size={18} stroke={1.9} />
              </button>
            </>
          )}
          <i className="vw-sep" />
          {!video && ink.place && (
            <button className={`vw-ic${pen ? ' on' : ''}`} onClick={() => setPen(!pen)} aria-pressed={pen} title={t('Обвести место', 'Circle a spot')} aria-label={t('Обвести место', 'Circle a spot')}>
              <Icon name="pen" size={18} stroke={1.7} />
              {!pen && !!ink.kept['']?.strokes.length && <i className="mk-dot" />}
            </button>
          )}
          <a className="vw-ic" href={media(it.src)} download title={t('Скачать файл', 'Download the file')} aria-label={t('Скачать файл', 'Download the file')}>
            <Icon name="download" size={18} stroke={1.8} />
          </a>
        </div>
      </div>
    </motion.div>
  );
}
