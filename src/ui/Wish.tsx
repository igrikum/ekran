import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'motion/react';
import { actions, set, useStore, useT } from '../store';
import { Icon } from './Icon';
import { MicButton } from './MicButton';
import './wish.css';
import { useDraft } from '../draft';

/* Пожелание разработчику — значок в верхней панели. Нажал — на месте значка раскрывается поле: строка, микрофон
   и, когда есть текст, круглая стрелка «Отправить»; Enter — тоже отправить. Куда ляжет пожелание, решает сервер: там, где программу делают, — во «Входящие»;
   в проекте и в копии из архива — копится и уходит разработчику при обновлении. */

/** Открыть поле пожелания откуда угодно (например, щелчком по кнопке в подсказке). */
export const WISH_EVENT = 'ekran:wish';

export function WishTool({ onOpen, bare }: { onOpen?: (open: boolean) => void; /** без своего значка: открывается из настроек (решение 244) */ bare?: boolean }) {
  const t = useT();
  const [phase, setPhase] = useState<'closed' | 'open' | 'sent'>('closed');
  const [text, setText] = useDraft('wish', '');
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const opened = useRef(onOpen);
  opened.current = onOpen;
  // «Помогать разработчику» выключено в настройках — пожелания не копятся и не уходят: поле не открывается, а говорит почему
  const helpDev = useStore((s) => s.settings.helpDev);
  const tryOpen = () => {
    if (helpDev) return setPhase('open');
    set((s) => ({ toast: { text: t('Пожелания не уходят: в настройках выключено «Помогать разработчику».', 'Wishes are off: “Help the developer” is turned off in Settings.'), undo: false, n: (s.toast?.n ?? 0) + 1 } }));
  };
  const openRef = useRef(tryOpen);
  openRef.current = tryOpen;

  // Поле занимает место значка, а пока оно открыто — и место соседних значков: в панели больше ничего не лежит поверх.
  // Открытие и закрытие — без промежуточных кадров: одно состояние сменяет другое, новое проявляется само (CSS).
  useLayoutEffect(() => opened.current?.(phase !== 'closed'), [phase]);
  // ширина поля — сколько есть места справа от переключателя видов, но не больше 286 px: панель не вылезает за окно и не наезжает на соседей
  const [width, setWidth] = useState(286);
  useLayoutEffect(() => {
    if (phase === 'closed') return;
    const fit = () => {
      // Верхняя полоса — сетка «край · переключатель видов · край». Правому краю достаётся половина свободного места,
      // а если левый край (название) шире половины — остаток. Считаем по ширинам, а не по местам: места сдвигаются, ширины нет.
      const top = box.current?.closest('.chrome-top') as HTMLElement | null;
      const left = top?.children[0] as HTMLElement | undefined;
      const sw = top?.children[1] as HTMLElement | undefined;
      if (!top || !left || !sw) return;
      const free = top.clientWidth - 20 - sw.offsetWidth;
      const right = free - Math.max(left.offsetWidth, free / 2);
      setWidth(Math.round(Math.max(170, Math.min(286, right - 13))));
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [phase]);
  useEffect(() => {
    const open = () => openRef.current();
    window.addEventListener(WISH_EVENT, open);
    return () => window.removeEventListener(WISH_EVENT, open);
  }, []);
  useEffect(() => {
    if (phase !== 'open') return;
    input.current?.focus({ preventScroll: true }); // без прокрутки: в узком окне панель выходит за край, и фокус сдвинул бы весь экран вбок
    // щелчок мимо поля закрывает его; написанное остаётся до следующего раза. Меню микрофона — часть поля
    const off = (e: PointerEvent) => {
      const el = e.target as HTMLElement;
      if (!box.current?.contains(el) && !el.closest('.vmenu')) close();
    };
    const id = window.setTimeout(() => window.addEventListener('pointerdown', off), 0);
    return () => {
      clearTimeout(id);
      window.removeEventListener('pointerdown', off);
    };
  }, [phase]);
  useEffect(() => {
    if (phase !== 'sent') return;
    const id = window.setTimeout(close, 1600);
    return () => clearTimeout(id);
  }, [phase]);

  /** Закрыть: курсор уходит из поля, чтобы на значке не осталось рамки фокуса. */
  function close() {
    (document.activeElement as HTMLElement | null)?.blur?.();
    setPhase('closed');
  }

  const send = async () => {
    const v = text.trim();
    if (v.length < 2 || busy) return;
    setBusy(true);
    try {
      await actions.wish(v);
      setText('');
      (document.activeElement as HTMLElement | null)?.blur?.();
      setPhase('sent');
    } catch (e) {
      set((s) => ({ toast: { text: (e as Error).message, undo: false, n: (s.toast?.n ?? 0) + 1 } }));
    } finally {
      setBusy(false);
    }
  };

  const label = t('Пожелание разработчику', 'A wish for the developer');
  return (
    <div ref={box} className={`wish is-${phase}`} data-wish-tool>
      {phase === 'closed' ? (
        bare ? null : (
          <button className="tool" onClick={tryOpen} title={label} aria-label={label}>
            <Icon name="wish" />
          </button>
        )
      ) : phase === 'open' ? (
        <div className="wish-field" style={{ width }}>
          <Icon name="wish" size={16} className="wish-mark" />
          <input
            ref={input}
            value={text}
            maxLength={4000}
            placeholder={t('Пожелание разработчику…', 'A wish for the developer…')}
            aria-label={label}
            enterKeyHint="send"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                close();
              }
              e.stopPropagation();
            }}
          />
          <MicButton
            field={() => input.current}
            onText={(said) => {
              setText((v) => (v.trim() ? `${v.replace(/\s*$/, '')} ${said}` : said));
              input.current?.focus({ preventScroll: true });
            }}
          />
          {/* стрелка «Отправить» — как в поле разговора в отчёте; видна, только когда есть что отправить */}
          {text.trim() && (
            <button className="wish-send" onMouseDown={(e) => e.preventDefault()} onClick={() => void send()} disabled={busy} aria-label={t('Отправить', 'Send')}>
              <Icon name="up" size={16} stroke={2.4} />
            </button>
          )}
        </div>
      ) : (
        <div className="wish-sent" role="status" style={{ maxWidth: width }}>
          <Icon name="check" size={16} stroke={2.2} />
          {t('Спасибо, записано', 'Thanks, noted')}
        </div>
      )}
    </div>
  );
}

/**
 * Одноразовая подсказка после поздравления и «Что нового»: весь экран затемнён, кроме кнопки пожелания.
 * Закрывается щелчком куда угодно или Esc; щелчок по самой кнопке ещё и открывает поле.
 */
export function WishHint({ onDone }: { onDone: () => void }) {
  const t = useT();
  const shot = useStore((s) => s.shot);
  const off = useStore((s) => !s.settings.helpDev);
  const [r, setR] = useState<DOMRect | null>(null);
  const done = useRef(onDone);
  done.current = onDone;
  useLayoutEffect(() => {
    // пожелания выключены в настройках — показывать на кнопку незачем
    if (off) return void done.current();
    const find = () => {
      const el = document.querySelector('[data-wish-tool]');
      const rect = el?.getBoundingClientRect();
      if (!rect || !rect.width) return false;
      setR(rect);
      return true;
    };
    // кнопки нет на экране (узкое окно) — подсказывать не на что
    if (!find()) return void done.current();
    window.addEventListener('resize', find);
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      done.current();
    };
    window.addEventListener('keydown', esc, true);
    return () => {
      window.removeEventListener('resize', find);
      window.removeEventListener('keydown', esc, true);
    };
  }, []);
  if (!r) return null;
  const pad = 5;
  const hole = { left: r.left - pad, top: r.top - pad, width: r.width + pad * 2, height: r.height + pad * 2 };
  const cardW = 340;
  const cardLeft = Math.max(12, Math.min(window.innerWidth - cardW - 12, r.left + r.width / 2 - cardW + 36));
  const arrow = Math.max(18, Math.min(cardW - 18, r.left + r.width / 2 - cardLeft));
  return createPortal(
    <motion.div
      className="wish-coach"
      role="dialog"
      aria-label={t('Подсказка', 'Tip')}
      initial={shot ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.18 } }}
      transition={{ duration: 0.3 }}
      onPointerDown={(e) => {
        e.preventDefault();
        const inHole = e.clientX >= hole.left && e.clientX <= hole.left + hole.width && e.clientY >= hole.top && e.clientY <= hole.top + hole.height;
        done.current();
        if (inHole) window.dispatchEvent(new Event(WISH_EVENT));
      }}
    >
      <div className="wish-coach-hole" style={hole} />
      <motion.div
        className="wish-coach-card glass"
        style={{ left: cardLeft, top: hole.top + hole.height + 12, width: cardW, ['--arrow' as string]: `${arrow}px` }}
        initial={shot ? false : { opacity: 0, y: -6, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ type: 'spring', stiffness: 380, damping: 28, delay: 0.12 }}
      >
        {t('Здесь можно оставить пожелание разработчику — текстом или голосом', 'Here you can leave a wish for the developer — typed or spoken')}
      </motion.div>
    </motion.div>,
    document.body,
  );
}
