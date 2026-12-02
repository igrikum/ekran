import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { actions, set, useStore, useT } from '../store';
import { groupMembers, groupsOf, splitRemindSpeech } from '../lib';
import { MicButton } from './MicButton';
import { useDraft } from '../draft';
import { ClockPicker, PillMenu } from './ClockPicker';
import { Icon } from './Icon';
import './remind.css';

/**
 * Окно напоминания у пузыря (решение 230; третья версия — по замечанию «громоздкое»).
 * Сверху — «когда» словами или голосом, под ним четыре частых срока, лента дней,
 * одна строка мелких плашек: время, повтор, кому. Заметка — по ссылке. Внизу — итог и кнопка.
 * Enter — поставить, Esc — закрыть.
 */
export function RemindSheet() {
  const at = useStore((s) => s.remindAt);
  return <AnimatePresence>{at && <Sheet key={at.id} {...at} />}</AnimatePresence>;
}

type Every = 'none' | 'day' | 'weekdays' | 'week' | 'month';
const pad = (n: number) => String(n).padStart(2, '0');
const hm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

function Sheet({ id, x, y, note: saidNote, said: saidText, group }: { id: string; x: number; y: number; note?: string; said?: string; group?: boolean }) {
  const t = useT();
  const lang = useStore((s) => s.settings.lang);
  const graph = useStore((s) => s.data.graph);
  // группа (решение 306): окно то же, время ставится каждой её задаче; «прежнего» напоминания у группы нет
  const members = useMemo(() => (group && graph ? groupMembers(graph, id) : []), [group, graph, id]);
  const own = useStore((s) => (group ? undefined : s.data.graph?.bubbles.find((v) => v.id === id)));
  const gTitle = group && graph ? (groupsOf(graph).find((x) => x.id === id)?.title ?? id) : '';
  const b = group ? ({ id, title: lang === 'ru' ? `Группа «${gTitle}»: ${members.length}` : `Group “${gTitle}”: ${members.length}`, remind: undefined, due: undefined } as { id: string; title: string; remind?: NonNullable<typeof own>['remind']; due?: string }) : own;
  const ref = useRef<HTMLDivElement>(null);
  const words = useRef<HTMLInputElement>(null);
  const loc = lang === 'ru' ? 'ru-RU' : 'en-GB';
  const now = useMemo(() => new Date(), []);
  // начальное: прежнее напоминание этого пузыря или «завтра 9:00»
  const init = useMemo(() => {
    const heard = saidText ? splitRemindSpeech(saidText).when : null;
    if (heard) return heard;
    if (b?.remind) return new Date(b.remind.at);
    if (b?.due) return new Date(b.due);
    const d = new Date(now);
    d.setDate(d.getDate() + 1);
    d.setHours(9, 0, 0, 0);
    return d;
  }, [b?.remind, now]);
  const [day, setDay] = useState(() => startOfDay(init));
  const [time, setTime] = useState(() => hm(init));
  const [who, setWho] = useState<'me' | 'claude'>(b?.remind?.who ?? 'me');
  const [every, setEvery] = useState<Every>((b?.remind?.every as Every) ?? 'none');
  // «Спрятать до…» как snooze в Linear (find-snooze): по умолчанию пузырь вернётся и раньше, если по нему появится новое от Claude
  const [news, setNews] = useState(() => (b?.remind ? !!b.remind.news : true));
  // заметка — черновиком (решение 242): щёлкнул мимо окна, открыл снова — написанное на месте
  const [noteDraft, setNote, clearNote] = useDraft<string | null>(`remind-note:${id}`, null);
  const note = noteDraft ?? (saidNote || (saidText ? splitRemindSpeech(saidText).note : '') || b?.remind?.note || '');
  const [noteOpen, setNoteOpen] = useState(!!note);
  const [clockOpen, setClockOpen] = useState(false);
  // напомнить (прячет до срока) или срок (к которому успеть, не прячет) — решение 248
  const [mode, setMode] = useState<'remind' | 'due'>(() => (b?.due && !b?.remind ? 'due' : 'remind'));
  const [said, setSaid] = useState(saidText ?? '');
  const [busy, setBusy] = useState(false);
  const [pos, setPos] = useState({ x, y });
  const close = () => set({ remindAt: null });

  const when = useMemo(() => {
    const [h, m] = time.split(':').map(Number);
    const d = new Date(day);
    d.setHours(h || 0, m || 0, 0, 0);
    return d;
  }, [day, time]);
  const past = +when <= Date.now();
  const days = useMemo(() => Array.from({ length: 14 }, (_, i) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + i)), [now]);

  // окно встаёт сбоку от пузыря, как меню; не влезает — сдвигается внутрь окна
  useLayoutEffect(() => {
    const r = { width: ref.current!.offsetWidth, height: ref.current!.offsetHeight };
    const el = group ? document.querySelector<HTMLElement>(`.cluster-label[data-key="${CSS.escape(id)}"]`) : document.querySelector<HTMLElement>(`.bubble[data-id="${CSS.escape(id)}"]`);
    const br = el?.getBoundingClientRect();
    let nx = x;
    let ny = y - 40;
    if (br && br.width) {
      nx = br.right + 14 + r.width <= window.innerWidth - 10 ? br.right + 14 : br.left - 14 - r.width;
      ny = br.top + br.height / 2 - r.height / 2;
    }
    setPos({ x: Math.max(10, Math.min(nx, window.innerWidth - r.width - 10)), y: Math.max(10, Math.min(ny, window.innerHeight - r.height - 10)) });
  }, [x, y, id]);

  // выбранный день всегда виден в ленте (например, «через неделю»)
  useEffect(() => {
    const el = ref.current?.querySelector<HTMLElement>('.rs-days .on');
    const strip = el?.parentElement;
    if (el && strip) strip.scrollTo({ left: Math.max(0, el.offsetLeft - strip.offsetLeft - strip.clientWidth / 2 + el.offsetWidth / 2), behavior: 'smooth' });
  }, [day]);

  useEffect(() => {
    const off = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest('.rsheet')) close();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
      }
    };
    const timer = window.setTimeout(() => window.addEventListener('pointerdown', off), 0);
    window.addEventListener('keydown', key, true);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pointerdown', off);
      window.removeEventListener('keydown', key, true);
    };
  }, []);

  if (!b) return null;

  const pick = (d: Date) => {
    setDay(startOfDay(d));
    setTime(hm(d));
  };
  const quick: [string, () => Date][] = [
    [t('Через час', 'In an hour'), () => new Date(Date.now() + 3600e3)],
    now.getHours() < 18
      ? [t('Вечером', 'Tonight'), () => { const d = new Date(); d.setHours(19, 0, 0, 0); return d; }]
      : [t('Через 3 часа', 'In 3 hours'), () => new Date(Date.now() + 3 * 3600e3)],
    [t('Завтра', 'Tomorrow'), () => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); return d; }],
    [t('Через неделю', 'In a week'), () => { const d = new Date(Date.now() + 7 * 864e5); d.setHours(9, 0, 0, 0); return d; }],
  ];
  const heard = said.trim() ? splitRemindSpeech(said) : null;
  const hear = (v: string) => {
    setSaid(v);
    const r = splitRemindSpeech(v);
    if (r.when) pick(r.when);
    if (r.when && r.note) (setNote(r.note), setNoteOpen(true));
  };
  const everyLabel: Record<Every, string> = { none: t('Один раз', 'Once'), day: t('Каждый день', 'Daily'), weekdays: t('По будням', 'Weekdays'), week: t('Каждую неделю', 'Weekly'), month: t('Каждый месяц', 'Monthly') };
  const dayName = (d: Date) => {
    const diff = Math.round((+startOfDay(d) - +startOfDay(now)) / 864e5);
    if (diff === 0) return t('сег', 'tod');
    if (diff === 1) return t('завт', 'tmr');
    return d.toLocaleDateString(loc, { weekday: 'short' }).replace('.', '');
  };
  const whenText = when.toLocaleDateString(loc, { weekday: 'short', day: 'numeric', month: 'long' }).replace('.', '') + ', ' + time;

  const save = async () => {
    if (past || busy) return;
    setBusy(true);
    try {
      if (group) {
        const ids = members.map((m) => m.id);
        if (mode === 'due') await actions.remindMany(ids, 'due', when.toISOString());
        else await actions.remindMany(ids, 'remind', when.toISOString(), who, { ...(every !== 'none' ? { every } : {}), ...(note.trim() ? { note: note.trim() } : {}), ...(who === 'me' && news ? { news: true } : {}) });
        clearNote();
      } else if (mode === 'due') await actions.due(b.id, when.toISOString());
      else {
        await actions.remind(b.id, when.toISOString(), who, { ...(every !== 'none' ? { every } : {}), ...(note.trim() ? { note: note.trim() } : {}), ...(who === 'me' && news ? { news: true } : {}) });
        clearNote();
      }
      close();
    } finally {
      setBusy(false);
    }
  };

  return (
    <motion.div
      ref={ref}
      className="rsheet glass"
      style={{ left: pos.x, top: pos.y }}
      initial={{ opacity: 0, scale: 0.92, y: 6 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.95, transition: { duration: 0.12 } }}
      transition={{ type: 'spring', stiffness: 460, damping: 32 }}
      role="dialog"
      aria-label={t('Напоминание', 'Reminder')}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.nativeEvent.isComposing && (e.target as HTMLElement).tagName !== 'BUTTON') {
          e.preventDefault();
          void save();
        }
      }}
    >
      <header className="rs-head">
        <span className="rs-title" title={b.title}>
          <Icon name="clock" size={13} stroke={2} />
          {b.title}
        </span>
        <button className="rs-x" onClick={close} aria-label={t('Закрыть', 'Close')}>
          <Icon name="close" size={12} stroke={2.2} />
        </button>
      </header>
      <div className="vp-seg rs-mode" role="radiogroup" aria-label={t('Что ставим', 'What to set')}>
        <button role="radio" aria-checked={mode === 'remind'} className={mode === 'remind' ? 'on' : ''} onClick={() => setMode('remind')} title={t('До этого дня задача уходит с графа в «Позже»', 'The task leaves the graph for Later until then')}>
          <Icon name="clock" size={15} stroke={1.9} />
          {t('Спрятать до', 'Hide until')}
        </button>
        <button role="radio" aria-checked={mode === 'due'} className={mode === 'due' ? 'on' : ''} onClick={() => setMode('due')} title={t('Задача остаётся на графе, видно, сколько осталось', 'The task stays on the graph, showing how much time is left')}>
          <Icon name="flag" size={15} stroke={1.9} />
          {t('Срок', 'Deadline')}
        </button>
      </div>

      <div className={`rs-words${heard ? (heard.when ? ' ok' : ' no') : ''}`}>
        <input ref={words} value={said} autoFocus placeholder={t('Когда? «в пятницу в 15»', 'When? “Friday 3pm”')} onChange={(e) => hear(e.target.value)} />
        <span className="rs-mic">
          <MicButton noTip field={() => words.current} onText={hear} />
        </span>
      </div>

      <div className="rs-quick">
        {quick.map(([label, f]) => {
          const d = f();
          const on = dayKey(d) === dayKey(day) && hm(d) === time;
          return (
            <button key={label} className={on ? 'on' : ''} onClick={() => (setSaid(''), pick(d))}>
              {label}
            </button>
          );
        })}
      </div>

      <div className="rs-days">
        {days.map((d) => {
          const on = dayKey(d) === dayKey(day);
          return (
            <button key={dayKey(d)} className={`${on ? 'on' : ''}${d.getDay() === 0 || d.getDay() === 6 ? ' we' : ''}`} onClick={() => (setSaid(''), setDay(d))}>
              <small>{dayName(d)}</small>
              <b>{d.getDate()}</b>
            </button>
          );
        })}
      </div>

      <div className="rs-pills">
        {/* время — циферблатом, как в TickTick (решение 246): нажал — появились часы, крутишь стрелки по очереди */}
        <button type="button" className={`rs-pill${clockOpen ? ' on' : ''}`} onClick={() => setClockOpen((v) => !v)} aria-expanded={clockOpen} aria-label={t('Время', 'Time')}>
          <Icon name="clock" size={12} stroke={2} />
          <span className="rs-time">{time}</span>
        </button>
        {mode === 'remind' && (<>
        <PillMenu value={every} className={every !== 'none' ? 'on' : ''} options={(Object.keys(everyLabel) as Every[]).map((e) => [e, everyLabel[e]] as [Every, string])} onChange={setEvery}>
          <span>↻</span>
          {everyLabel[every]}
          <Icon name="down" size={10} stroke={2.4} />
        </PillMenu>
        <PillMenu value={who} className={who === 'claude' ? 'on' : ''} options={[['me', t('Мне', 'Me')], ['claude', t('Claude вернётся сам', 'Claude comes back')]]} onChange={setWho}>
          {who === 'me' ? t('Мне', 'Me') : 'Claude'}
          <Icon name="down" size={10} stroke={2.4} />
        </PillMenu>
        </>)}
      </div>
      {/* вернуть раньше, если по пузырю новое: отчёт, ответ, статус от Claude. Своё не в счёт — ты это и так видел */}
      {mode === 'remind' && who === 'me' && (
        <button
          type="button"
          className={`rs-news${news ? ' on' : ''}`}
          role="switch"
          aria-checked={news}
          onClick={() => setNews((v) => !v)}
          title={t('Пузырь вернётся раньше срока, если Claude допишет отчёт, ответит или сменит статус', 'The bubble comes back early if Claude updates the report, replies or changes the status')}
        >
          <Icon name="spark" size={13} stroke={2} />
          <span>{t('Вернуть раньше, если будет новое', 'Bring back sooner if there is news')}</span>
          <i aria-hidden />
        </button>
      )}
      {clockOpen && (
        <ClockPicker
          value={time}
          onChange={(v) => {
            setSaid('');
            setTime(v);
          }}
          onDone={() => setClockOpen(false)}
        />
      )}

      {mode === 'due' ? null : noteOpen ? (
        <input className="rs-note" value={note} maxLength={200} autoFocus={!note} onChange={(e) => setNote(e.target.value)} placeholder={who === 'claude' ? t('Что сделать, когда вернёшься', 'What to do on return') : t('О чём напомнить', 'What about')} />
      ) : (
        <button className="rs-addnote" onClick={() => setNoteOpen(true)}>
          + {t('заметка', 'note')}
        </button>
      )}

      <footer className="rs-foot">
        <p className={past ? 'past' : ''}>{past ? t('Это время прошло', 'That time has passed') : mode === 'due' ? `${t('Успеть к', 'Due')} ${whenText}` : whenText}</p>
        {mode === 'due' && b.due && (
          <button
            className="rs-off"
            onClick={async () => {
              await actions.due(b.id, null);
              close();
            }}
          >
            {t('Убрать срок', 'Remove')}
          </button>
        )}
        {mode === 'remind' && b.remind && (
          <button
            className="rs-off"
            onClick={async () => {
              await actions.remind(b.id, null);
              close();
            }}
          >
            {t('Убрать', 'Remove')}
          </button>
        )}
        <button className="rs-go" disabled={past || busy} onClick={() => void save()}>
          {mode === 'due' ? (b.due ? t('Сохранить', 'Save') : t('Поставить срок', 'Set deadline')) : b.remind ? t('Сохранить', 'Save') : who === 'me' ? t('Спрятать', 'Hide') : t('Напомнить', 'Remind')}
        </button>
      </footer>
    </motion.div>
  );
}
