import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { actions, set, useStore, useT } from '../store';
import { Icon } from './Icon';
import './overlays.css';

/**
 * Короткая плашка «что сделано · Отменить». Ничему не мешает:
 *  · стоит там, где нет поля ввода и кнопок — над строкой внизу, а в открытом отчёте вверху по центру, в пустой середине его шапки;
 *  · фокус и щелчки не перехватывает: щёлкнул куда угодно, начал печатать, нажал Esc — она уходит сразу, а щелчок и буквы идут куда шли;
 *  · сама уходит через 3,5–4 секунды; мышь на ней — ждёт, но размер не меняется ни при появлении, ни при наведении;
 *  · ⌘Z отменяет последнее действие и без неё.
 */
export function Toast() {
  const t = useT();
  const toast = useStore((s) => s.toast);
  const shot = useStore((s) => s.shot);
  const [hover, setHover] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => setHover(false), [toast?.n]);
  useEffect(() => {
    if (!toast || hover) return;
    const id = window.setTimeout(() => set({ toast: null }), toast.undo || toast.action ? 4000 : 3500);
    return () => clearTimeout(id);
  }, [toast, hover]);
  // убрать сразу: щелчок мимо плашки, Esc, начало набора. Щелчок и буквы при этом не теряются — идут туда, куда шли
  useEffect(() => {
    if (!toast) return;
    const down = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) set({ toast: null });
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // Esc на этот раз только убирает плашку — отчёт или строка остаются как были
        e.preventDefault();
        e.stopImmediatePropagation();
        set({ toast: null });
      } else if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) set({ toast: null });
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key, true);
    };
  }, [toast]);
  if (shot) return null;
  return (
    <AnimatePresence>
      {toast && (
        <motion.div
          ref={box}
          key={toast.n}
          className="toast glass"
          role="status"
          title={toast.text.length > 48 ? toast.text : undefined}
          onPointerEnter={(e) => e.pointerType === 'mouse' && setHover(true)}
          onPointerLeave={() => setHover(false)}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, transition: { duration: 0.12 } }}
          transition={{ duration: 0.18, ease: [0.32, 0.72, 0, 1] }}
        >
          <span>{toast.text}</span>
          {toast.action && (
            <button className="toast-do" onClick={() => toast.action!.run()}>
              {toast.action.label}
            </button>
          )}
          {toast.undo && (
            <button className="toast-do" onClick={() => (set({ toast: null }), void actions.undo())} title={t('Отменить  ⌘Z', 'Undo  ⌘Z')}>
              {t('Отменить', 'Undo')}
            </button>
          )}
          <button className="toast-x" onClick={() => set({ toast: null })} aria-label={t('Убрать', 'Dismiss')}>
            <Icon name="close" size={12} stroke={2.2} />
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
