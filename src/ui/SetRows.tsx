import { actions, useStore } from '../store';
import type { Settings } from '../types';
import { Icon } from './Icon';

/* Строки настроек (решения 276, 281): как в Системных настройках Mac — цветной значок слева, название, справа короткий
   переключатель или значение со стрелкой. Одна строка на настройку; пояснение — при наведении, не под строкой. */
type Ic = { name: string; color: string };
function Mark({ ic }: { ic?: Ic }) {
  return ic ? (
    <span className="sr-ic" style={{ background: ic.color }}>
      <Icon name={ic.name as never} size={13} stroke={2} />
    </span>
  ) : null;
}
export function Group({ title, children }: { title?: string; children: React.ReactNode }) {
  return (
    <div className="sgrp">
      {title && <div className="sgrp-title">{title}</div>}
      <div className="sgrp-card">{children}</div>
    </div>
  );
}
export function SegRow<K extends keyof Settings>({ k, label, options, tip, ic }: { k: K; label: string; options: [Settings[K], string][]; tip?: string; ic?: Ic }) {
  const value = useStore((s) => s.settings[k]);
  return (
    <div className="sr" title={tip}>
      <Mark ic={ic} />
      <span className="sr-label">{label}</span>
      <div className="sr-segs" role="radiogroup" aria-label={label}>
        {options.map(([v, name]) => (
          <button key={String(v)} role="radio" aria-checked={value === v} className={value === v ? 'on' : ''} onClick={() => void actions.settings({ [k]: v } as Partial<Settings>)}>
            {name}
          </button>
        ))}
      </div>
    </div>
  );
}
export function SwitchRow<K extends keyof Settings>({ k, label, tip, ic }: { k: K; label: string; tip?: string; ic?: Ic }) {
  const value = useStore((s) => s.settings[k]) === true;
  return (
    <button className={`sr sr-switch${value ? ' on' : ''}`} role="switch" aria-checked={value} title={tip} onClick={() => void actions.settings({ [k]: !value } as Partial<Settings>)}>
      <Mark ic={ic} />
      <span className="sr-label">{label}</span>
      <i className="vp-switch" />
    </button>
  );
}
export function NavRow({ label, value, tip, ic, onClick }: { label: string; value?: string; tip?: string; ic?: Ic; onClick: () => void }) {
  return (
    <button className="sr sr-nav" title={tip} onClick={onClick}>
      <Mark ic={ic} />
      <span className="sr-label">{label}</span>
      {value && <em>{value}</em>}
      <Icon name="right" size={14} stroke={2} />
    </button>
  );
}
