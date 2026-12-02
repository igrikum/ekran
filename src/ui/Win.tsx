import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { reducedMotion, useStore, useT } from '../store';
import { Icon } from './Icon';

/**
 * Окно из строки внизу — одно на всех (решение 297): Входящие, Галерея и Идеи открываются одинаковым стеклянным окном
 * между верхней панелью и строкой внизу. Шапка одна: название, число, свои кнопки справа, крестик. Щелчок мимо, крестик или Esc — закрыть.
 * Переключаешься между ними — меняется только содержимое, рамка та же.
 */
// Какое окно сейчас главное. Переключился с Входящих на Идеи — новое встаёт сразу, без появления, а прежнее
// пропадает в тот же миг: рамка будто стоит на месте, меняется только содержимое.
let seq = 0;
let active = 0;
let mounted = 0;
const subs = new Set<() => void>();
const sub = (f: () => void) => (subs.add(f), () => void subs.delete(f));

export function Win({ label, title, count, tools, onClose, className, children }: { label: string; title: ReactNode; count?: ReactNode; tools?: ReactNode; onClose: () => void; className?: string; children: ReactNode }) {
  const t = useT();
  const shot = useStore((s) => s.shot);
  const reduced = useStore(reducedMotion);
  const [me] = useState(() => ++seq);
  // другое окно ещё открыто (или только закрывается) — значит, это переключение: без анимации появления
  const [swap] = useState(() => mounted > 0);
  useEffect(() => {
    mounted++;
    active = me;
    subs.forEach((f) => f());
    return () => {
      mounted--;
    };
  }, [me]);
  const on = useSyncExternalStore(sub, () => active === me || active < me);
  const quiet = shot || reduced || swap;
  return (
    <>
      <motion.div className="pics-scrim" initial={quiet ? false : { opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} style={on ? undefined : { display: 'none' }} />
      <div className="pics-wrap" style={on ? undefined : { display: 'none' }}>
        <motion.section
          className={`pics glass${className ? ` ${className}` : ''}`}
          initial={quiet ? false : { opacity: 0, y: 24, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={reduced ? { opacity: 0, transition: { duration: 0.1 } } : { opacity: 0, scale: 0.97, y: 8, transition: { duration: 0.15 } }}
          transition={{ type: 'spring', stiffness: 280, damping: 28 }}
          role="dialog"
          aria-label={label}
        >
          <header className="pics-head">
            <h2>{title}</h2>
            {count != null && <span className="pics-count">{count}</span>}
            {tools && <span className="win-tools">{tools}</span>}
            <button className="tool sheet-close" onClick={onClose} title="Esc" aria-label={t('Закрыть', 'Close')}>
              <Icon name="close" />
            </button>
          </header>
          {children}
        </motion.section>
      </div>
    </>
  );
}
