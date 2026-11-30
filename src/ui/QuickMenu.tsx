import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { actions, set, useStore, useT } from '../store';
import { byTopic, changesSince, dueInfo, goalProgress, remindWhen, splitRemindSpeech } from '../lib';
import { MicButton } from './MicButton';
import { Icon } from './Icon';
import { BubbleActions } from './BubbleActions';
import './overlays.css';

/** Быстрые действия по долгому нажатию или правому клику на пузыре. */
export function QuickMenu() {
  const menu = useStore((s) => s.menu);
  return <AnimatePresence>{menu && <Menu key={menu.id} {...menu} />}</AnimatePresence>;
}

function Menu({ id, x, y }: { id: string; x: number; y: number }) {
  const t = useT();
  const lang = useStore((s) => s.settings.lang);
  const graph = useStore((s) => s.data.graph)!;
  // «Отметить непрочитанным» (menu-unread): синяя точка возвращается, пока пузырь не откроют — пункт вернули по просьбе
  const comments = useStore((s) => s.data.comments);
  const since = useStore((s) => s.since);
  const acks = useStore((s) => s.acks);
  const unread = useStore((s) => s.unread);
  const isUnread = useMemo(() => changesSince(graph, comments, since, 'ru', acks, unread).some((c) => c.bubble.id === id), [graph, comments, since, acks, unread, id]);
  const b = graph.bubbles.find((v) => v.id === id);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  const close = () => set({ menu: null });
  // Меню встаёт сбоку от пузыря и не закрывает его: справа, если там хватает места, иначе слева; по высоте — от верха пузыря.
  useLayoutEffect(() => {
    // размер без масштаба появления: getBoundingClientRect посреди анимации дал бы 80% ширины
    const r = { width: ref.current!.offsetWidth, height: ref.current!.offsetHeight };
    const el = document.querySelector<HTMLElement>(`.bubble[data-id="${CSS.escape(id)}"]`);
    const br = el?.getBoundingClientRect();
    let nx = x;
    let ny = y;
    if (br && br.width) {
      const gap = 12;
      nx = br.right + gap + r.width <= window.innerWidth - 10 ? br.right + gap : br.left - gap - r.width;
      ny = br.top;
    }
    setPos({ x: Math.max(10, Math.min(nx, window.innerWidth - r.width - 10)), y: Math.max(10, Math.min(ny, window.innerHeight - r.height - 10)) });
  }, [x, y, id]);
  useEffect(() => {
    const off = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest('.qmenu')) close();
    };
    const timer = window.setTimeout(() => window.addEventListener('pointerdown', off), 0);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pointerdown', off);
    };
  }, []);
  if (!b) return null;
  const prog = goalProgress(graph, b.id);
  const run = (fn: () => unknown) => () => {
    close();
    void fn();
  };
  return (
    <motion.div
      ref={ref}
      className="qmenu glass"
      style={{ left: pos.x, top: pos.y }}
      initial={{ opacity: 0, scale: 0.8 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.92, transition: { duration: 0.1 } }}
      transition={{ type: 'spring', stiffness: 520, damping: 30 }}
      role="menu"
    >
      <div className="qmenu-title">{b.title}</div>
      {/* действия вместо статусов (решение 260): что можно сделать с задачей сейчас — одинаково здесь и в отчёте */}
      {!b.archived && <BubbleActions bubble={b} onDone={close} where="меню" />}
      {!b.archived && (
        <>
          <button role="menuitem" onClick={run(() => actions.pin(b.id, !b.pinned))}>
            <Icon name="pin" size={16} />
            {b.pinned ? t('Открепить: вернуть на граф', 'Unpin: back to the graph') : t('Закрепить слева', 'Pin to the side')}
          </button>
          {/* Разбить на части (hold-split): то же открывается удержанием пузыря — меню по удержанию уже есть */}
          {!b.goal && !prog && b.status !== 'done' && !b.splitAsk && (
            <button role="menuitem" onClick={run(() => actions.split(b.id))}>
              <Icon name="split" size={16} />
              {t('Разбить на части', 'Split into parts')}
            </button>
          )}
          <button role="menuitem" onClick={run(() => (isUnread ? actions.ack(b.id) : actions.unread(b.id)))}>
            <i className={`qmenu-dot${isUnread ? ' off' : ''}`} />
            {isUnread ? t('Отметить прочитанным', 'Mark as read') : t('Отметить непрочитанным', 'Mark as unread')}
          </button>
          {/* Напомнить (решение 230): открывает окно напоминания у этого пузыря */}
          <div className="qmenu-row">
            <button role="menuitem" onClick={() => set({ menu: null, remindAt: { id: b.id, x: pos.x, y: pos.y } })}>
              <Icon name="clock" size={16} />
              <span className="qmenu-label">{b.remind ? `${t('Напомню', 'Reminder')}: ${remindWhen(b.remind.at, lang)}` : b.due ? `${t('Срок', 'Due')}: ${dueInfo(b.due, lang).text}` : t('Напомнить или срок…', 'Remind or deadline…')}</span>
              <span className="qmenu-hint">{t('Скажи, когда напомнить', 'Say when to remind you')}</span>
            </button>
            {/* сказать голосом, когда и о чём: «завтра в 10 позвонить клиенту» — напоминание ставится сразу, внизу «Отменить» */}
            <span className="qmenu-mic">
              <MicButton
                noTip
                onText={(said) => {
                  const { when, note } = splitRemindSpeech(said);
                  if (when && +when > Date.now()) {
                    close();
                    void actions.remind(b.id, when.toISOString(), 'me', note ? { note } : {}).then(() =>
                      actions.did(`Напомню ${remindWhen(when.toISOString(), 'ru')}${note ? ` — ${note}` : ''}`, `Reminder ${remindWhen(when.toISOString(), 'en')}${note ? ` — ${note}` : ''}`),
                    );
                  } else set({ menu: null, remindAt: { id: b.id, x: pos.x, y: pos.y, said } });
                }}
              />
            </span>
          </div>
          {/* Цель с шагами (решение 239): автопилот — запустить или поставить на паузу */}
          {prog && prog.done < prog.total && (
            <button role="menuitem" onClick={run(() => actions.autopilot(b.id, !prog.on))}>
              <Icon name={prog.on ? 'pause' : 'play'} size={16} />
              {prog.on ? t(`Пауза автопилота, ${prog.done} из ${prog.total}`, `Pause autopilot, ${prog.done} of ${prog.total}`) : t(`Запустить автопилот, ${prog.done} из ${prog.total}`, `Start autopilot, ${prog.done} of ${prog.total}`)}
            </button>
          )}
          {/* пузырь один в своей группе — выносить некуда, пункта нет. Тем ещё нет — группы станут темами в миг выноса (решение 209) */}
          {graph.bubbles.some((o) => o.id !== b.id && (byTopic(graph) ? o.topic === b.topic : o.category === b.category && graph.categories.some((c) => c.id === b.category)) && !o.archived && o.status !== 'idea' && !o.pinned) && (
            <button role="menuitem" onClick={run(() => actions.topicNew(b.id))}>
              <Icon name="plus" size={16} />
              {t('Вынести в отдельную группу', 'Move to a group of its own')}
            </button>
          )}
        </>
      )}
      {b.archived && b.pinned && (
        <button role="menuitem" onClick={run(() => actions.pin(b.id, false))}>
          <Icon name="pin" size={16} />
          {t('Открепить', 'Unpin')}
        </button>
      )}
      {b.archived && (
        <>
          <hr />
          <button role="menuitem" onClick={run(() => actions.restore(b.id))}>
            <Icon name="restore" size={16} />
            {t('Вернуть с Изнанки', 'Bring back')}
          </button>
        </>
      )}
    </motion.div>
  );
}
