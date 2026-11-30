import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { actions, get, reducedMotion, urlParams, useStore, useT } from '../store';
import type { Settings } from '../types';
import { Icon } from './Icon';
import { PlayGlyph } from '../report/mediaControls';
import './pomodoro.css';

/*
 * Помидор: работать N минут, отдыхать M. Значок в правой группе шапки «зреет» по мере работы — кольцо и цвет, без цифр.
 * Нажал — группа превращается в панель помидора тем же движением, что поле пожелания: сколько работать, сколько отдыхать,
 * Старт / Пауза / Сброс и сколько осталось. Время вышло — экран сам мягко закрывается заставкой перерыва (размытый граф,
 * круг отсчёта, дыхательный круг, «Пора отдохнуть»). Мягко: «Ещё 5 минут» — один раз за перерыв, дальше только ждать.
 * Считается только время, когда экран открыт и вкладка видна. По умолчанию помидор выключен — включает «Старт».
 * Панель (переделана 30.11 — «серая рамка внутри белой… всё ублюдское»): одна строка прямо в белой группе, без вложенной капсулы.
 * Слева время и подпись, что сейчас идёт; пуск и «сначала» отдельными кнопками; дальше «работа» и «отдых» числами с подписями
 * (нажатие перебирает привычные значения, колесо и стрелки — по минуте); звук; сколько помидоров сделано сегодня.
 * В конце работы и в конце перерыва — тихий сигнал из двух нот (выключается кнопкой звука). Тиканья нет.
 * Хранится там же, где настройки экрана (settings.pomo); живой счёт — здесь, на странице: данные с сервера его не перебивают.
 */

export type PomoSaved = NonNullable<Settings['pomo']>;

const MIN = 60_000;
const SNOOZE = 5 * MIN;
/** Ускорение для проверки: ?pomo=60 — минута за секунду. Человеку не нужно. */
const SPEED = Math.max(1, Math.min(600, Number(urlParams.get('pomo')) || 1));

let st: PomoSaved = { work: 25, rest: 5, run: 'off', phase: 'work', left: 25 * MIN, snoozed: false, sound: true, done: 0, day: '' };
let ready = false;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
function put(patch: Partial<PomoSaved>, save = true) {
  st = { ...st, ...patch };
  emit();
  if (save) persist();
}
let savedAt = 0;
function persist() {
  savedAt = Date.now();
  if (get().shot) return;
  void actions.settings({ pomo: { ...st, left: Math.round(st.left) } }).catch(() => {});
}

export function usePomo() {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => st,
  );
}

const total = (s: PomoSaved) => (s.phase === 'work' ? (s.snoozed && s.left <= SNOOZE ? SNOOZE : s.work * MIN) : s.rest * MIN);
export const fmt = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/* ───────── ход времени: раз в 250 мс, только пока вкладка видна ───────── */
let last = 0;
function tick() {
  const now = performance.now();
  const dt = Math.min(now - last, 2000); // компьютер спал или вкладка стояла — этот промежуток не считается
  last = now;
  if (!ready) {
    const s = get();
    if (!s.loaded) return;
    const saved = s.settings.pomo as Partial<PomoSaved> | undefined;
    if (saved && typeof saved === 'object') {
      const num = (v: unknown, d: number, lo: number, hi: number) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Math.round(Number(v)))) : d);
      const work = num(saved.work, 25, 1, 180);
      const rest = num(saved.rest, 5, 1, 60);
      const phase = saved.phase === 'rest' ? 'rest' : 'work';
      st = { work, rest, run: saved.run === 'run' || saved.run === 'pause' ? saved.run : 'off', phase, left: num(saved.left, (phase === 'work' ? work : rest) * MIN, 0, 180 * MIN), snoozed: !!saved.snoozed, sound: saved.sound !== false, done: saved.day === today() ? num(saved.done, 0, 0, 99) : 0, day: today() };
    }
    ready = true;
    emit();
    return;
  }
  if (st.run !== 'run' || document.visibilityState !== 'visible') return;
  const left = st.left - dt * SPEED;
  if (left > 0) {
    st = { ...st, left };
    emit();
    if (Date.now() - savedAt > 20_000) persist();
    return;
  }
  // время вышло: работа → перерыв, перерыв → снова работа. Помидор засчитывается один раз: «ещё 5 минут» второго не даёт
  if (st.phase === 'work') {
    const day = today();
    put({ phase: 'rest', left: st.rest * MIN, day, done: (st.day === day ? st.done ?? 0 : 0) + (st.snoozed ? 0 : 1) });
    chime('rest');
  } else {
    put({ phase: 'work', left: st.work * MIN, snoozed: false });
    chime('work');
  }
}

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/* Сигнал: две мягкие ноты. Конец работы — вниз («выдохни»), конец перерыва — вверх («за дело»). Звук собирается на месте,
   файлов нет. Браузер даёт звучать только после нажатия на странице — пуск помидора и есть такое нажатие. */
let audio: AudioContext | null = null;
function wake() {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    audio ??= new Ctx();
    if (audio.state === 'suspended') void audio.resume();
  } catch {
    audio = null;
  }
}
function chime(kind: 'rest' | 'work') {
  if (st.sound === false || !audio || get().shot) return;
  try {
    const t0 = audio.currentTime + 0.02;
    const notes = kind === 'rest' ? [783.99, 587.33] : [587.33, 783.99];
    notes.forEach((f, i) => {
      const osc = audio!.createOscillator();
      const gain = audio!.createGain();
      osc.type = 'sine';
      osc.frequency.value = f;
      const at = t0 + i * 0.26;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.16, at + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.9);
      osc.connect(gain).connect(audio!.destination);
      osc.start(at);
      osc.stop(at + 1);
    });
  } catch {
    /* звука нет — помидор всё равно работает */
  }
}
if (typeof window !== 'undefined') {
  last = performance.now();
  window.setInterval(tick, 250);
  document.addEventListener('visibilitychange', () => {
    last = performance.now();
    if (document.visibilityState === 'hidden' && st.run === 'run') persist();
  });
}

export const pomo = {
  start: () => {
    wake();
    put({ run: 'run', ...(st.run === 'off' ? { phase: 'work' as const, left: st.work * MIN, snoozed: false } : {}) });
  },
  /** Звук вкл/выкл; при включении сразу слышно, каким он будет. */
  sound: () => {
    const on = st.sound === false;
    put({ sound: on });
    if (on) {
      wake();
      chime('work');
    }
  },
  pause: () => put({ run: 'pause' }),
  reset: () => put({ run: 'off', phase: 'work', left: st.work * MIN, snoozed: false }),
  setWork: (v: number) => {
    const work = Math.min(180, Math.max(1, v));
    put({ work, ...(st.phase === 'work' && st.run === 'off' ? { left: work * MIN } : {}) });
  },
  setRest: (v: number) => put({ rest: Math.min(60, Math.max(1, v)) }),
  snooze: () => {
    if (st.snoozed) return;
    put({ phase: 'work', left: SNOOZE, snoozed: true });
  },
};

/** Значок-помидор: тело, хвостик и кольцо, которое заполняется по мере работы. Перерыв — зелёное кольцо. Цифр в покое нет. */
function Tomato({ size = 20 }: { size?: number }) {
  const s = usePomo();
  const on = s.run !== 'off';
  const p = on ? Math.min(1, Math.max(0, 1 - s.left / total(s))) : 0;
  return (
    <svg className={`tomato${on ? ' is-on' : ''}${s.phase === 'rest' ? ' is-rest' : ''}${s.run === 'pause' ? ' is-pause' : ''}`} width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <circle cx="10" cy="11.2" r="6.1" className="tomato-body" style={{ ['--p' as string]: p }} />
      <circle cx="10" cy="11.2" r="6.1" className="tomato-track" />
      {/* кольцо — только когда уже есть что показать: короткий огрызок у хвостика читался как коричневая палка */}
      {on && p >= 0.03 && <circle cx="10" cy="11.2" r="6.1" className="tomato-ring" pathLength={1} strokeDasharray={`${p} 1`} transform="rotate(-90 10 11.2)" />}
      <path className="tomato-stem" d="M10 4.3V2.9M7.6 4.6 10 4.3l2.4.3" />
    </svg>
  );
}

/** Кнопка в правой группе шапки, которая превращается в панель помидора — тем же приёмом, что поле пожелания. */
export function PomoTool({ onOpen }: { onOpen?: (open: boolean) => void }) {
  const t = useT();
  const s = usePomo();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const opened = useRef(onOpen);
  opened.current = onOpen;
  useLayoutEffect(() => opened.current?.(open), [open]);
  // Esc и щелчок мимо — обратно в группу
  useEffect(() => {
    if (!open) return;
    const off = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) close();
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      close();
    };
    const id = window.setTimeout(() => {
      window.addEventListener('pointerdown', off);
      window.addEventListener('keydown', esc, true);
    }, 0);
    return () => {
      clearTimeout(id);
      window.removeEventListener('pointerdown', off);
      window.removeEventListener('keydown', esc, true);
    };
  }, [open]);
  function close() {
    (document.activeElement as HTMLElement | null)?.blur?.();
    setOpen(false);
  }
  const label = t('Помидор: работать и отдыхать по таймеру', 'Pomodoro: work and rest on a timer');
  const state = s.run === 'off' ? t('выключен', 'off') : s.run === 'pause' ? t('на паузе', 'paused') : s.phase === 'rest' ? t('перерыв', 'break') : t('идёт работа', 'working');
  const off = s.run === 'off';
  return (
    <div ref={box} className={`pomo${open ? ' is-open' : ''}`} data-pomo-tool>
      {!open ? (
        <button className="tool" onClick={() => setOpen(true)} title={off ? label : `${t('Помидор', 'Pomodoro')}: ${state}, ${t('осталось', 'left')} ${fmt(s.left)}`} aria-label={label}>
          <Tomato />
        </button>
      ) : (
        // Одна строка прямо в белой группе: без вложенной серой капсулы.
        <div className="pomo-field" role="group" aria-label={label}>
          <span className={`pomo-clock is-${off ? 'off' : s.run === 'pause' ? 'pause' : s.phase}`}>
            <Tomato size={22} />
            <span className="pomo-read">
              <b className="pomo-time">{fmt(off ? s.work * MIN : s.left)}</b>
              <small>{off ? t('готов', 'ready') : state}</small>
            </span>
          </span>
          {s.run === 'run' ? (
            <button className="pomo-go" onClick={pomo.pause} title={t('Пауза', 'Pause')} aria-label={t('Пауза', 'Pause')}>
              <PlayGlyph playing size={16} />
            </button>
          ) : (
            <button className="pomo-go" onClick={pomo.start} title={s.run === 'pause' ? t('Продолжить', 'Resume') : t('Начать работу', 'Start working')} aria-label={s.run === 'pause' ? t('Продолжить', 'Resume') : t('Старт', 'Start')}>
              <PlayGlyph playing={false} size={16} />
            </button>
          )}
          <button className="pomo-ic" onClick={pomo.reset} disabled={off} title={t('Сначала: остановить и вернуть время', 'Start over: stop and reset the time')} aria-label={t('Сначала', 'Start over')}>
            <Icon name="restore" size={17} stroke={1.8} />
          </button>
          <i className="pomo-sep" />
          <Num value={s.work} onChange={pomo.setWork} label={t('Работа, минут', 'Work, minutes')} word={t('работа', 'work')} steps={[15, 25, 45, 50, 90]} min={1} max={180} />
          <Num value={s.rest} onChange={pomo.setRest} label={t('Отдых, минут', 'Rest, minutes')} word={t('отдых', 'rest')} steps={[3, 5, 10, 15]} min={1} max={60} />
          <i className="pomo-sep" />
          <button className={`pomo-ic${s.sound === false ? '' : ' on'}`} onClick={pomo.sound} title={s.sound === false ? t('Сигнал выключен. Включить', 'Chime is off. Turn on') : t('Тихий сигнал в конце работы и перерыва. Выключить', 'Soft chime when work or break ends. Turn off')} aria-label={t('Сигнал', 'Chime')} aria-pressed={s.sound !== false}>
            <Icon name={s.sound === false ? 'mute' : 'sound'} size={17} stroke={1.7} />
          </button>
          <span className="pomo-done" title={t(`Сегодня сделано помидоров: ${s.done ?? 0}`, `Pomodoros done today: ${s.done ?? 0}`)}>
            <i className="pomo-done-dot" />
            <b>{s.done ?? 0}</b>
          </span>
        </div>
      )}
    </div>
  );
}

/** Число минут: меняется колесом мыши над ним и стрелками ↑/↓, когда на нём фокус. Без кнопок −/+. */
function Num({ value, onChange, label, word, steps, min, max }: { value: number; onChange: (v: number) => void; label: string; word: string; steps: number[]; min: number; max: number }) {
  const t = useT();
  const ref = useRef<HTMLSpanElement>(null);
  const cur = useRef({ value, onChange });
  cur.current = { value, onChange };
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let acc = 0;
    // колесо мыши — шаг за щелчок; тачпад шлёт много мелких сдвигов — копим до шага
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      acc += e.deltaY;
      if (Math.abs(acc) < 24 && Math.abs(e.deltaY) < 24) return;
      const { value: v, onChange: set } = cur.current;
      set(v + (acc < 0 ? 1 : -1));
      acc = 0;
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);
  return (
    <span
      ref={ref}
      className="pomo-num"
      tabIndex={0}
      role="spinbutton"
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      title={`${label}. ${t('Нажми — следующее привычное значение; колесо или ↑↓ — по минуте', 'Click for the next usual value; scroll or ↑↓ for one minute')}`}
      onClick={() => onChange(steps.find((x) => x > value) ?? steps[0])}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
        e.preventDefault();
        e.stopPropagation();
        onChange(value + (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 5 : 1));
      }}
    >
      <b>{value}</b>
      <small>{word}</small>
    </span>
  );
}

/** Заставка перерыва поверх всего экрана: размытый граф, круг отсчёта, дыхательный круг. */
export function PomoBreak() {
  const t = useT();
  const s = usePomo();
  const reduced = useStore(reducedMotion);
  const on = s.run === 'run' && s.phase === 'rest';
  const card = useRef<HTMLDivElement>(null);
  // пока перерыв, клавиши экрана не работают: экран «закрыт». Кнопки самой заставки — работают
  useEffect(() => {
    if (!on) return;
    const key = (e: KeyboardEvent) => {
      if (card.current?.contains(e.target as Node)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [on]);
  const [shown, setShown] = useState(on);
  useEffect(() => {
    if (on) return setShown(true);
    if (reduced) return setShown(false);
    const id = window.setTimeout(() => setShown(false), 600);
    return () => clearTimeout(id);
  }, [on, reduced]);
  if (!on && !shown) return null;
  const k = on ? Math.min(1, Math.max(0, 1 - s.left / (s.rest * MIN))) : 1;
  const C = 2 * Math.PI * 54;
  return createPortal(
    <div className={`pomo-break${on ? ' is-on' : ''}`} role="dialog" aria-modal="true" aria-label={t('Перерыв', 'Break')}>
      <div className="pomo-card" ref={card}>
        <div className="pomo-breath" aria-hidden="true" />
        <div className="pomo-ring">
          <svg viewBox="0 0 120 120" aria-hidden="true">
            <circle cx="60" cy="60" r="54" className="pomo-ring-track" />
            <circle cx="60" cy="60" r="54" className="pomo-ring-arc" strokeDasharray={C} strokeDashoffset={C * k} />
          </svg>
          <span>{fmt(on ? s.left : 0)}</span>
        </div>
        <h3>{t('Пора отдохнуть', 'Time for a break')}</h3>
        <p>
          {t(`Ты работал ${s.work} ${s.work % 10 === 1 && s.work % 100 !== 11 ? 'минуту' : s.work % 10 >= 2 && s.work % 10 <= 4 && (s.work % 100 < 12 || s.work % 100 > 14) ? 'минуты' : 'минут'}. Встань, пройдись, посмотри вдаль. Экран подождёт.`, `You worked ${s.work} minutes. Stand up, walk around, look into the distance. The screen will wait.`)}
        </p>
        <button className="pomo-snooze" onClick={pomo.snooze} disabled={s.snoozed}>
          {s.snoozed ? t('Отложено один раз', 'Already put off once') : t('Ещё 5 минут', '5 more minutes')}
        </button>
      </div>
    </div>,
    document.body,
  );
}
