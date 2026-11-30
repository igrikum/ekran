import { useEffect, useMemo, useRef } from 'react';
import { showVersion } from '../lib';
import { reducedMotion, useStore, useT } from '../store';
import './thanks.css';

/* Поздравление при входе в новую версию: первая страница окна «Что нового», только если окно открылось само
   (человек пользовался прежней версией). Чистая карточка, всё внимание на номере версии — вариант B, выбранный
   пользователем: плотные цифры с мягким переливом наших цветов и один блик при появлении. Никаких шаров, лент,
   конфетти и холстов (пользователь: «без всех шариков и мусора и ленточек, просто такая карточка»).
   Точка в «0.25» посажена отдельно — иначе число читается как «025».
   Дальше — кнопкой, колесом, свайпом, → / Enter / пробелом или щелчком по окну. «Меньше движения» — без анимаций. */

const TILT = 2.4; // наклон окна за мышью, градусов

/** Блёстки вокруг числа: [x %, y %, размер px, задержка с, цвет] — вспыхивают один раз и гаснут. Без жёлтого. */
const SPARKS: [number, number, number, number, string][] = [
  [16, 30, 24, 0.5, 'var(--sp-w)'], [24, 70, 15, 0.62, 'oklch(0.8 0.12 335)'], [31, 18, 12, 0.75, 'oklch(0.85 0.09 220)'],
  [38, 82, 19, 0.58, 'var(--sp-w)'], [62, 16, 20, 0.66, 'oklch(0.82 0.11 295)'], [70, 78, 14, 0.8, 'var(--sp-w)'],
  [78, 34, 26, 0.54, 'var(--sp-w)'], [85, 62, 15, 0.7, 'oklch(0.85 0.09 220)'], [12, 52, 14, 0.88, 'oklch(0.82 0.11 295)'],
  [90, 22, 12, 0.95, 'oklch(0.8 0.12 335)'], [50, 10, 15, 0.85, 'var(--sp-w)'], [48, 90, 12, 0.98, 'oklch(0.82 0.11 295)'],
  [27, 44, 10, 1.05, 'var(--sp-w)'], [73, 54, 10, 1.1, 'var(--sp-w)'],
];

function useSince(date: string | undefined) {
  const graph = useStore((s) => s.data.graph);
  const comments = useStore((s) => s.data.comments);
  return useMemo(() => {
    if (!date || !graph) return null;
    const since = `${date}T00:00:00`;
    const accepted = graph.bubbles.filter((b) => b.archived?.by === 'user' && b.archived.at >= since).length;
    const notes = (comments ?? []).filter((c) => c.author === 'user' && c.at >= since).length;
    return { accepted, notes };
  }, [graph, comments, date]);
}

export function Thanks({ version, sinceDate, onNext }: { version: number; sinceDate?: string; onNext: () => void }) {
  const t = useT();
  const calm = useStore(reducedMotion);
  const since = useSince(sinceDate);
  const root = useRef<HTMLDivElement>(null);
  const leaving = useRef(false);
  const next = useRef(onNext);
  next.current = onNext;
  const v = showVersion(version);
  const dot = v.indexOf('.');
  const head = dot < 0 ? v : v.slice(0, dot);
  const tail = dot < 0 ? '' : v.slice(dot + 1);

  // Дальше: первый пункт въезжает сразу.
  const go = useRef(() => {});
  go.current = () => {
    if (leaving.current) return;
    leaving.current = true;
    // сразу к первому пункту, без ожидания: пользователь заметил задержку («какая-то задержка в анимации появления»)
    next.current();
  };

  // Параллакс и блеск окна: окно чуть наклоняется за мышью, число и блёстки идут против мыши с разной глубиной,
  // по кромке и стеклу окна бегут перелив и блик (переменные --mx/--my в стилях). На касании и при «меньше движения» — нет.
  useEffect(() => {
    const el = root.current;
    const win = el?.closest<HTMLElement>('.wn-live');
    if (!el || !win || calm || !matchMedia('(pointer: fine)').matches) return;
    let raf = 0;
    let tx = 0;
    let ty = 0;
    let x = 0;
    let y = 0;
    const step = () => {
      x += (tx - x) * 0.12;
      y += (ty - y) * 0.12;
      win.style.setProperty('--mx', x.toFixed(3));
      win.style.setProperty('--my', y.toFixed(3));
      win.style.transform = `rotateY(${(x * TILT).toFixed(2)}deg) rotateX(${(-y * TILT).toFixed(2)}deg)`;
      el.style.setProperty('--px', x.toFixed(3));
      el.style.setProperty('--py', y.toFixed(3));
      raf = Math.abs(tx - x) + Math.abs(ty - y) > 0.002 ? requestAnimationFrame(step) : 0;
    };
    const onMove = (e: PointerEvent) => {
      const r = win.getBoundingClientRect();
      tx = Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width) * 2 - 1));
      ty = Math.max(-1, Math.min(1, ((e.clientY - r.top) / r.height) * 2 - 1));
      if (!raf) raf = requestAnimationFrame(step);
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => {
      window.removeEventListener('pointermove', onMove);
      cancelAnimationFrame(raf);
      win.style.removeProperty('--mx');
      win.style.removeProperty('--my');
      win.style.transform = '';
    };
  }, [calm]);

  // Любое «листнул» ведёт дальше: колесо, свайп, → / ↓ / Enter / пробел, щелчок по окну.
  useEffect(() => {
    const el = root.current;
    const section = el?.closest<HTMLElement>('.wn-live');
    const wrapStage = el?.closest<HTMLElement>('.wn-stage');
    // Обработчик ставится раньше обработчика окна (дочерний эффект идёт первым), поэтому перехватывает Enter и →.
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Enter' || e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === 'PageDown' || e.key === ' ') {
        e.preventDefault();
        e.stopImmediatePropagation();
        go.current();
      }
    };
    let acc = 0;
    let accAt = 0;
    const onWheel = (e: WheelEvent) => {
      // если поздравление не влезло и его можно докрутить — сначала докручиваем
      if (wrapStage && e.deltaY > 0 && wrapStage.scrollHeight - wrapStage.clientHeight - wrapStage.scrollTop > 2) return;
      const now = performance.now();
      if (now - accAt > 400) acc = 0;
      accAt = now;
      acc += Math.abs(e.deltaY) + Math.abs(e.deltaX);
      if (acc > 50) go.current();
    };
    let sx = 0;
    let sy = 0;
    const onTouchStart = (e: TouchEvent) => {
      sx = e.touches[0]?.clientX ?? 0;
      sy = e.touches[0]?.clientY ?? 0;
    };
    const onTouchEnd = (e: TouchEvent) => {
      const p = e.changedTouches[0];
      if (p && Math.hypot(p.clientX - sx, p.clientY - sy) > 40) go.current();
    };
    const onClick = (e: MouseEvent) => {
      if ((e.target as HTMLElement).closest('button, a, input, textarea, select')) return;
      go.current();
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('wheel', onWheel, { passive: true });
    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchend', onTouchEnd, { passive: true });
    section?.addEventListener('click', onClick);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchend', onTouchEnd);
      section?.removeEventListener('click', onClick);
      // первый пункт после поздравления въезжает мягко
      if (leaving.current && section) {
        section.classList.add('wn-after-thanks');
        window.setTimeout(() => section.classList.remove('wn-after-thanks'), 700);
      }
    };
  }, []);

  const parts: string[] = [];
  if (since?.accepted) parts.push(t(`ты принял ${since.accepted} ${plural(since.accepted, 'задачу', 'задачи', 'задач')}`, `you accepted ${since.accepted} task${since.accepted === 1 ? '' : 's'}`));
  if (since?.notes) parts.push(t(`оставил ${since.notes} ${plural(since.notes, 'замечание', 'замечания', 'замечаний')}`, `left ${since.notes} note${since.notes === 1 ? '' : 's'}`));
  return (
    <div ref={root} className={`wn-thanks${calm ? ' calm' : ''}`}>
      {/* сцена: своя подложка, число по центру; блёстки вспыхивают и гаснут; слои ходят за мышью с разной глубиной */}
      <div className="wn-thanks-stage">
        <div className="wn-thanks-mid">
          <div className="wn-thanks-ver">{t('Версия', 'Version')}</div>
          <div className="wn-thanks-num-big" aria-label={v}>
            {/* одно число — один перелив и один блик; точка отдельным куском только ради посадки */}
            <span className="tw">
              {head}
              {tail ? <span className="dot">.</span> : null}
              {tail}
            </span>
          </div>
        </div>
        <div className="wn-thanks-spark" aria-hidden>
          {SPARKS.map(([x, y, s, d, c], i) => (
            <i key={i} style={{ left: `${x}%`, top: `${y}%`, width: s, height: s, animationDelay: `${d}s`, color: c }} />
          ))}
        </div>
      </div>
      <h2>{t('Спасибо, что ты с нами', 'Thank you for being here')}</h2>
      <p>
        {t(
          'Ты пользовался прошлой версией и говорил, что не так. Из твоих замечаний и сделана эта версия — ты молодец.',
          'You used the previous version and told us what was wrong. This version is made of your notes — well done.',
        )}
      </p>
      {parts.length ? (
        <p className="wn-thanks-num">
          {t('С прошлой версии ', 'Since the last version ')}
          {parts.join(t(' и ', ' and '))}.
        </p>
      ) : null}
      <button className="btn primary" onClick={() => go.current()} autoFocus>
        {t('Посмотреть, что нового', 'See what’s new')}
      </button>
    </div>
  );
}

function plural(n: number, one: string, few: string, many: string) {
  const a = n % 10;
  const b = n % 100;
  if (a === 1 && b !== 11) return one;
  if (a >= 2 && a <= 4 && (b < 12 || b > 14)) return few;
  return many;
}
