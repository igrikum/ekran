import { useEffect, useRef, useState } from 'react';
import { useT } from '../store';

/**
 * Циферблат времени (решение 246, пользователь: «как в TickTick — нажимаешь на часы, появляются аналоговые часы,
 * стрелочки по очереди крутишь»). Сначала часы: внешнее кольцо 1–12, внутреннее 13–00. Отпустил — сам переходит
 * к минутам (шаг 5, тянешь — любая минута). Сверху крупно «09 : 30»: нажал на часы или минуты — вернулся к ним.
 */
export function ClockPicker({ value, onChange, onDone }: { value: string; onChange: (v: string) => void; onDone?: () => void }) {
  const t = useT();
  const [h, m] = value.split(':').map((x) => parseInt(x, 10) || 0);
  const [mode, setMode] = useState<'h' | 'm'>('h');
  const face = useRef<SVGSVGElement>(null);
  const drag = useRef(false);
  const pad = (n: number) => String(n).padStart(2, '0');
  const set = (hh: number, mm: number) => onChange(`${pad(hh)}:${pad(mm)}`);

  // угол и расстояние от центра → час или минута
  const pick = (cx: number, cy: number, fine: boolean) => {
    const r = face.current!.getBoundingClientRect();
    const x = cx - (r.left + r.width / 2);
    const y = cy - (r.top + r.height / 2);
    const ang = (Math.atan2(y, x) * 180) / Math.PI + 90;
    const a = (ang + 360) % 360;
    const dist = Math.hypot(x, y) / (r.width / 2);
    if (mode === 'h') {
      let n = Math.round(a / 30) % 12;
      const inner = dist < 0.62;
      // внешнее кольцо 1–12, внутреннее 13–23 и 00
      const hh = inner ? (n === 0 ? 0 : n + 12) : n === 0 ? 12 : n;
      set(hh, m);
    } else {
      const raw = Math.round(a / 6) % 60;
      set(h, fine ? raw : Math.round(raw / 5) * 5 % 60);
    }
  };

  useEffect(() => {
    const up = () => {
      if (!drag.current) return;
      drag.current = false;
      // часы выбраны — сами переходим к минутам; минуты — готово
      if (mode === 'h') setMode('m');
      else onDone?.();
    };
    window.addEventListener('pointerup', up);
    return () => window.removeEventListener('pointerup', up);
  }, [mode, onDone]);

  const hourAng = ((h % 12) / 12) * 360;
  const minAng = (m / 60) * 360;
  const innerHour = h === 0 || h > 12;
  const handLen = mode === 'h' ? (innerHour ? 52 : 78) : 78;
  const ang = mode === 'h' ? hourAng : minAng;
  const rad = ((ang - 90) * Math.PI) / 180;
  const tipX = 100 + Math.cos(rad) * handLen;
  const tipY = 100 + Math.sin(rad) * handLen;

  const nums = mode === 'h'
    ? [...Array.from({ length: 12 }, (_, i) => ({ n: i === 0 ? 12 : i, r: 78, a: i * 30 })), ...Array.from({ length: 12 }, (_, i) => ({ n: i === 0 ? 0 : i + 12, r: 52, a: i * 30 }))]
    : Array.from({ length: 12 }, (_, i) => ({ n: i * 5, r: 78, a: i * 30 }));
  const isOn = (n: number) => (mode === 'h' ? n === h : n === m);

  return (
    <div className="clock">
      <div className="clock-head">
        <button className={mode === 'h' ? 'on' : ''} onClick={() => setMode('h')} aria-label={t('Часы', 'Hours')}>
          {pad(h)}
        </button>
        <span>:</span>
        <button className={mode === 'm' ? 'on' : ''} onClick={() => setMode('m')} aria-label={t('Минуты', 'Minutes')}>
          {pad(m)}
        </button>
      </div>
      <svg
        ref={face}
        className={`clock-face is-${mode}`}
        viewBox="0 0 200 200"
        onPointerDown={(e) => {
          drag.current = true;
          (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
          pick(e.clientX, e.clientY, false);
        }}
        onPointerMove={(e) => drag.current && pick(e.clientX, e.clientY, mode === 'm')}
      >
        <circle cx="100" cy="100" r="96" className="clock-bg" />
        <line x1="100" y1="100" x2={tipX} y2={tipY} className="clock-hand" />
        <circle cx="100" cy="100" r="3.5" className="clock-pin" />
        <circle cx={tipX} cy={tipY} r="15" className="clock-tip" />
        {nums.map(({ n, r, a }) => {
          const rr = ((a - 90) * Math.PI) / 180;
          return (
            <text key={`${mode}${n}`} x={100 + Math.cos(rr) * r} y={100 + Math.sin(rr) * r + 4} className={`clock-n${r < 60 ? ' is-inner' : ''}${isOn(n) ? ' on' : ''}`} textAnchor="middle">
              {mode === 'm' ? pad(n) : n === 0 ? '00' : n}
            </text>
          );
        })}
      </svg>
    </div>
  );
}

/** Своё выпадающее меню вместо системного: стекло Экрана, галочка у выбранного. */
export function PillMenu<T extends string>({ value, options, onChange, children, className }: { value: T; options: [T, string][]; onChange: (v: T) => void; children: React.ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener('pointerdown', off, true);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('pointerdown', off, true);
      window.removeEventListener('keydown', key, true);
    };
  }, [open]);
  return (
    <div ref={box} className={`pillmenu${open ? ' is-open' : ''}`}>
      <button type="button" className={`rs-pill${className ? ` ${className}` : ''}`} onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        {children}
      </button>
      {open && (
        <div className="pillmenu-list glass" role="listbox">
          {options.map(([v, label]) => (
            <button
              key={v}
              role="option"
              aria-selected={v === value}
              className={v === value ? 'on' : ''}
              onClick={() => {
                onChange(v);
                setOpen(false);
              }}
            >
              <i>{v === value ? '✓' : ''}</i>
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
