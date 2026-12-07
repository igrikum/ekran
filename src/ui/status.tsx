import type { Status } from '../types';
import './status.css';

export const STATUS_META: Record<Status, { ru: string; en: string; color: string }> = {
  idea: { ru: 'Идея', en: 'Idea', color: 'var(--idea)' },
  new: { ru: 'Новая', en: 'New', color: 'var(--info)' },
  working: { ru: 'В работе', en: 'In progress', color: 'var(--work)' },
  waiting: { ru: 'Ждёт тебя', en: 'Waiting for you', color: 'var(--warn)' },
  done: { ru: 'Готово', en: 'Done', color: 'var(--ok)' },
  blocked: { ru: 'Нужно твоё действие', en: 'Needs your action', color: 'var(--bad)' },
};

/** Значок статуса: форма различается, а не только цвет. */
export function StatusGlyph({ status, size = 16 }: { status: Status; size?: number }) {
  const c = STATUS_META[status].color;
  return (
    <svg className={`sg sg-${status}`} width={size} height={size} viewBox="0 0 16 16" style={{ color: c, flex: 'none' }} aria-hidden>
      {status === 'idea' && (
        <>
          <circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.6" strokeDasharray="2.2 2.6" strokeLinecap="round" />
          <circle cx="8" cy="8" r="1.8" fill="currentColor" />
        </>
      )}
      {status === 'new' && (
        <>
          {/* ждёт Claude: кольцо выходит из центра, расходится до края и гаснет, за ним следующее —
              задача жива, но над ней сейчас не работают. Без движения (снимок, «меньше анимации») кольцо стоит на краю. */}
          <circle className="sg-breath" cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.5" opacity="0.35" />
          <circle className="sg-breath sg-breath-2" cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.5" opacity="0" />
          <circle cx="8" cy="8" r="2.6" fill="currentColor" />
        </>
      )}
      {status === 'working' && (
        <>
          <circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.6" opacity="0.25" />
          <path className="sg-spin" d="M8 1.8a6.2 6.2 0 0 1 6.2 6.2" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </>
      )}
      {status === 'waiting' && (
        <>
          <circle cx="8" cy="8" r="7" fill="currentColor" />
          <path d="M8 4.300v4.400M8 11.300v.200" stroke="#fff" strokeWidth="1.800" strokeLinecap="round" />
        </>
      )}
      {status === 'done' && (
        <>
          <circle cx="8" cy="8" r="7" fill="currentColor" />
          <path d="M4.900 8.300 7.100 10.400 11.200 5.900" fill="none" stroke="#fff" strokeWidth="1.700" strokeLinecap="round" strokeLinejoin="round" />
        </>
      )}
      {status === 'blocked' && (
        <>
          <circle cx="8" cy="8" r="7" fill="currentColor" />
          <path d="M6.200 5.500v5M9.800 5.500v5" stroke="#fff" strokeWidth="1.700" strokeLinecap="round" />
        </>
      )}
    </svg>
  );
}

export function StatusPill({ status, lang = 'ru' }: { status: Status; lang?: 'ru' | 'en' }) {
  const m = STATUS_META[status];
  return (
    <span className="status-pill" style={{ ['--sc' as string]: m.color }}>
      <StatusGlyph status={status} size={14} />
      {m[lang]}
    </span>
  );
}
