import { useEffect, useState, type CSSProperties } from 'react';
import { useT } from '../store';
import { clamp } from '../lib';
import { Icon } from '../ui/Icon';

/**
 * Общие части пульта для аудио и видео: одна скорость и одна громкость на оба плеера (запоминаются),
 * одни и те же кнопки на одних и тех же местах. Играет всегда что-то одно: включил видео — аудио замолчало.
 */

export const RATES = [0.75, 1, 1.25, 1.5, 2];
const RATE_KEY = 'ekran:audio-rate';
const VOL_KEY = 'ekran:audio-volume';

export const fmtClock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
export const rateText = (r: number) => `${String(r).replace('.', ',')}×`;

const num = (key: string, fallback: number, ok: (v: number) => boolean) => {
  const raw = localStorage.getItem(key);
  const v = raw == null ? NaN : Number(raw);
  return ok(v) ? v : fallback;
};

let current: HTMLMediaElement | null = null;
/** Перед пуском: тот, кто играл до этого, замолкает. */
export function claimPlayback(el: HTMLMediaElement) {
  if (current && current !== el) current.pause();
  current = el;
}
export function releasePlayback(el: HTMLMediaElement | null) {
  if (current === el) current = null;
}

export function useRate() {
  const [rate, setRate] = useState(() => num(RATE_KEY, 1, (v) => RATES.includes(v)));
  return [
    rate,
    (r: number) => {
      setRate(r);
      localStorage.setItem(RATE_KEY, String(r));
    },
  ] as const;
}

export function useVolume(startMuted = false) {
  const [volume, setVolume] = useState(() => num(VOL_KEY, 1, (v) => v >= 0 && v <= 1));
  const [muted, setMuted] = useState(startMuted);
  const loud = (v: number) => {
    const next = clamp(Math.round(v * 100) / 100, 0, 1);
    setVolume(next);
    setMuted(false);
    localStorage.setItem(VOL_KEY, String(next));
  };
  return { volume, muted, setMuted, loud, quiet: muted || volume === 0 };
}

/** Значок пуска и паузы: залитый, со скруглёнными углами. */
export function PlayGlyph({ playing, size = 20 }: { playing: boolean; size?: number }) {
  return (
    <svg viewBox="0 0 20 20" width={size} height={size} aria-hidden>
      {playing ? <path d="M6.2 4.6h2.4v10.8H6.2zM11.4 4.6h2.4v10.8h-2.4z" /> : <path d="M7.4 4.5v11a.7.7 0 0 0 1.07.59l8.3-5.5a.7.7 0 0 0 0-1.18L8.47 3.91A.7.7 0 0 0 7.4 4.5z" />}
    </svg>
  );
}

/** «На 5 секунд»: круговая стрелка с пятёркой внутри; вперёд — та же стрелка зеркально. */
export function SkipButton({ forward, onSkip }: { forward?: boolean; onSkip: () => void }) {
  const t = useT();
  const label = forward ? t('Вперёд на 5 секунд', 'Forward 5 seconds') : t('Назад на 5 секунд', 'Back 5 seconds');
  return (
    <button className={`audiop-ic audiop-skip${forward ? ' is-fwd' : ''}`} onClick={onSkip} title={`${label}  ${forward ? '→' : '←'}`} aria-label={label}>
      <Icon name="restore" size={22} stroke={1.5} />
      <b>5</b>
    </button>
  );
}

/** Скорость: кнопка и список над ней. Закрывается щелчком мимо и клавишей Esc. */
export function RateMenu({ rate, onPick }: { rate: number; onPick: (r: number) => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const off = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !(e.target as HTMLElement).closest('.audiop-pop')) setOpen(false);
    };
    document.addEventListener('pointerdown', off);
    document.addEventListener('keydown', off);
    return () => {
      document.removeEventListener('pointerdown', off);
      document.removeEventListener('keydown', off);
    };
  }, [open]);
  return (
    <span className="audiop-pop">
      <button className={`audiop-rate${rate !== 1 ? ' on' : ''}`} onClick={() => setOpen((o) => !o)} title={t('Скорость', 'Speed')} aria-label={t(`Скорость ${rate}`, `Speed ${rate}`)} aria-expanded={open}>
        {rateText(rate)}
      </button>
      {open && (
        <span className="audiop-rates" role="menu">
          {RATES.map((r) => (
            <button
              key={r}
              role="menuitemradio"
              aria-checked={r === rate}
              className={r === rate ? 'on' : ''}
              onClick={() => {
                onPick(r);
                setOpen(false);
              }}
            >
              {rateText(r)}
            </button>
          ))}
        </span>
      )}
    </span>
  );
}

/** Громкость: значок («без звука» по нажатию) и ползунок. */
export function VolumeControl({ volume, muted, quiet, onMute, onLoud }: { volume: number; muted: boolean; quiet: boolean; onMute: () => void; onLoud: (v: number) => void }) {
  const t = useT();
  return (
    <span className="audiop-vol">
      <button className="audiop-ic" onClick={onMute} title={quiet ? t('Включить звук  M', 'Unmute  M') : t('Без звука  M', 'Mute  M')} aria-label={quiet ? t('Включить звук', 'Unmute') : t('Без звука', 'Mute')}>
        <Icon name={quiet ? 'mute' : 'sound'} size={18} stroke={1.7} />
      </button>
      <input
        type="range"
        min={0}
        max={1}
        step={0.01}
        value={muted ? 0 : volume}
        onChange={(e) => onLoud(Number(e.currentTarget.value))}
        aria-label={t('Громкость', 'Volume')}
        title={t('Громкость  ↑ ↓', 'Volume  ↑ ↓')}
        style={{ '--v': `${(muted ? 0 : volume) * 100}%` } as CSSProperties}
      />
    </span>
  );
}
