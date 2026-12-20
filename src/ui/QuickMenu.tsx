import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { actions, get, set, useStore, useT } from '../store';
import { byTopic, changesSince, claudeTurn, dueInfo, goalProgress, groupMembers, groupsOf, queueOf, readyIn, remindWhen, splitRemindSpeech } from '../lib';
import { MicButton } from './MicButton';
import { Icon } from './Icon';
import { BubbleActions } from './BubbleActions';
import './overlays.css';

/** Быстрые действия по долгому нажатию или правому клику на пузыре. */
export function QuickMenu() {
  const menu = useStore((s) => s.menu);
  return <AnimatePresence>{menu && (menu.group ? <GroupMenu key={`g:${menu.id}:${menu.accept ? 'a' : ''}`} {...menu} /> : <Menu key={menu.id} {...menu} />)}</AnimatePresence>;
}

function Menu({ id, x, y, at }: { id: string; x: number; y: number; at?: boolean }) {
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
  // «Наверх» — только в канбане и списке, где у колонки и раздела есть свой порядок (kanban-ticktick)
  const where = useStore((s) => s.view);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  const close = () => set({ menu: null });
  // Подсказка к пункту (menu-hints): курсор задержался на пункте — сбоку от меню карточка, что он делает
  const [tip, setTip] = useState<{ text: string; top: number; left: number } | null>(null);
  const tipTimer = useRef(0);
  const onOver = (e: React.PointerEvent) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-hint]');
    window.clearTimeout(tipTimer.current);
    if (!el) return setTip(null);
    const text = el.dataset.hint!;
    if (tip?.text === text) return;
    tipTimer.current = window.setTimeout(() => {
      const m = ref.current!.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      const w = 260;
      const left = m.right + 8 + w <= window.innerWidth - 8 ? m.right + 8 : m.left - 8 - w;
      setTip({ text, top: Math.min(r.top, window.innerHeight - 130), left });
    }, tip ? 120 : 450);
  };
  useEffect(() => () => window.clearTimeout(tipTimer.current), []);
  // Меню встаёт сбоку от пузыря и не закрывает его: справа, если там хватает места, иначе слева; по высоте — от верха пузыря.
  useLayoutEffect(() => {
    // размер без масштаба появления: getBoundingClientRect посреди анимации дал бы 80% ширины
    const r = { width: ref.current!.offsetWidth, height: ref.current!.offsetHeight };
    // в «Списке» и «Канбане» меню встаёт у строки или карточки (data-qa), на графе — у пузыря
    const el = document.querySelector<HTMLElement>(`[data-qa="${CSS.escape(id)}"]`) ?? document.querySelector<HTMLElement>(`.bubble[data-id="${CSS.escape(id)}"]`);
    const br = el?.getBoundingClientRect();
    let nx = at ? x - r.width : x;
    let ny = y;
    // открыто кнопкой «⋯» в отчёте (решение 308): меню встаёт под ней, правым краем к ней; иначе — сбоку от пузыря
    // широкая строка списка — меню у курсора, а не сбоку от неё
    if (!at && br && br.width && br.width < 420) {
      const gap = 12;
      nx = br.right + gap + r.width <= window.innerWidth - 10 ? br.right + gap : br.left - gap - r.width;
      ny = br.top;
    }
    setPos({ x: Math.max(10, Math.min(nx, window.innerWidth - r.width - 10)), y: Math.max(10, Math.min(ny, window.innerHeight - r.height - 10)) });
  }, [x, y, id, at]);
  useEffect(() => {
    const off = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest('.qmenu, [data-menu-anchor]')) close();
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
      onPointerOver={onOver}
      onPointerLeave={() => {
        window.clearTimeout(tipTimer.current);
        setTip(null);
      }}
    >
      {/* вне меню: меню появляется с масштабом, внутри него fixed-карточка съезжала бы */}
      {tip && createPortal(<div className="qmenu-tip glass" style={{ position: 'fixed', top: tip.top, left: tip.left }} role="tooltip">{tip.text}</div>, document.body)}
      <div className="qmenu-title">{b.title}</div>
      {/* действия вместо статусов (решение 260): что можно сделать с задачей сейчас — одинаково здесь и в отчёте */}
      {!b.archived && <BubbleActions bubble={b} onDone={close} where="меню" />}
      {!b.archived && (
        <>
          {/* Пузырь делится — «Стоп» первым и красным: самое нужное сейчас */}
          {b.splitAsk && b.status !== 'done' && (
            <button role="menuitem" data-hint={t('Передумал делить: задача останется одним пузырём, Claude её не разбивает.', "Changed your mind: the task stays one bubble, Claude won't split it.")} className="qmenu-stop" onClick={run(() => actions.unsplit(b.id))}>
              <Icon name="close" size={16} />
              {t('Стоп: не делить на части', 'Stop: don’t split it')}
            </button>
          )}
          <button role="menuitem" data-hint={t('Пузырь встаёт слева виджетом: название, главная фраза и главное из отчёта всегда на виду. Нужно для того, что держишь под рукой.', 'The bubble becomes a widget on the left: its title, the key line and the main part of the report stay in sight. For things you keep at hand.')} onClick={run(() => actions.pin(b.id, !b.pinned))}>
            <Icon name="pin" size={16} />
            {b.pinned ? t('Открепить: вернуть на граф', 'Unpin: back to the graph') : t('Закрепить слева', 'Pin to the side')}
          </button>
          {(where === 'board' || where === 'list') &&
            (() => {
              const spots = queueOf(graph, claudeTurn(graph, get().data.reports, comments, get().data.messages));
              const col = spots.has(b.id) ? 'queue' : b.status === 'working' ? 'working' : b.status === 'waiting' || b.status === 'blocked' ? 'waiting' : b.status === 'done' ? 'done' : null;
              if (!col) return null;
              const first = col === 'queue' ? [...spots.entries()].sort((a, c) => a[1].n - c[1].n)[0]?.[0] === b.id : graph.order?.[col]?.[0] === b.id;
              if (first) return null;
              const up = () => {
                if (col === 'queue') {
                  const rest = [...spots.entries()].sort((a, c) => a[1].n - c[1].n).map(([k]) => k).filter((k) => k !== b.id);
                  return actions.queue([b.id, ...rest]);
                }
                if (where === 'board' && get().boardSort !== 'own') set({ boardSort: 'own' });
                return actions.order(col, [b.id, ...(graph.order?.[col] ?? []).filter((k) => k !== b.id)]);
              };
              return (
                <button
                  role="menuitem"
                  data-hint={col === 'queue' ? t('Claude возьмёт эту задачу следующей.', 'Claude takes this task next.') : t('Карточка встанет первой в своей колонке и останется там, пока не передвинешь.', 'The card goes first in its column and stays there until you move it.')}
                  onClick={run(up)}
                >
                  <Icon name="up" size={16} />
                  {col === 'queue' ? t('Взять следующей', 'Take it next') : t('Наверх колонки', 'To the top')}
                </button>
              );
            })()}
          {/* «Разбить на части» убран из меню по слову пользователя (01.12.2026: «Убрать совсем»); большие задачи Claude делит сам — screen goal */}
          <button role="menuitem" data-hint={t('Синяя точка на пузыре значит «есть новое». Убери её или верни, чтобы не забыть заглянуть.', 'The blue dot on a bubble means "something new". Clear it, or bring it back so you remember to look.')} onClick={run(() => (isUnread ? actions.ack(b.id) : actions.unread(b.id)))}>
            <i className={`qmenu-dot${isUnread ? ' off' : ''}`} />
            {isUnread ? t('Отметить прочитанным', 'Mark as read') : t('Отметить непрочитанным', 'Mark as unread')}
          </button>
          {/* Напомнить (решение 230): открывает окно напоминания у этого пузыря */}
          <div className="qmenu-row">
            <button role="menuitem" data-hint={t('Пузырь уйдёт с графа и вернётся в выбранный день — или раньше, если Claude допишет отчёт, ответит или сменит статус. Там же — срок: задача останется на графе и будет считать дни.', 'The bubble leaves the graph and comes back on the chosen day, or sooner if Claude updates the report, replies or changes the status. A deadline is there too: the task stays on the graph and counts the days.')} onClick={() => set({ menu: null, remindAt: { id: b.id, x: pos.x, y: pos.y } })}>
              <Icon name="clock" size={16} />
              <span className="qmenu-label">{b.remind ? `${b.remind.who === 'me' ? t('Спрятан до', 'Hidden until') : t('Claude вернётся', 'Claude comes back')}: ${remindWhen(b.remind.at, lang)}` : b.due ? `${t('Срок', 'Due')}: ${dueInfo(b.due, lang).text}` : t('Спрятать до…', 'Hide until…')}</span>
              <span className="qmenu-hint">{t('или раньше, если будет новое', 'or sooner if there is news')}</span>
            </button>
            {/* сказать голосом, когда и о чём: «завтра в 10 позвонить клиенту» — напоминание ставится сразу, внизу «Отменить» */}
            <span className="qmenu-mic">
              <MicButton
                noTip
                onText={(said) => {
                  const { when, note } = splitRemindSpeech(said);
                  if (when && +when > Date.now()) {
                    close();
                    void actions.remind(b.id, when.toISOString(), 'me', { ...(note ? { note } : {}), news: true }).then(() =>
                      actions.did(`Спрятано до: ${remindWhen(when.toISOString(), 'ru')}, или раньше, если будет новое${note ? ` — ${note}` : ''}`, `Hidden until ${remindWhen(when.toISOString(), 'en')}, or sooner if there is news${note ? ` — ${note}` : ''}`),
                    );
                  } else set({ menu: null, remindAt: { id: b.id, x: pos.x, y: pos.y, said } });
                }}
              />
            </span>
          </div>
          {/* Цель с шагами (решение 239): автопилот — запустить или поставить на паузу */}
          {prog && prog.done < prog.total && (
            <button role="menuitem" data-hint={t('Автопилот: Claude сам проходит шаги цели один за другим и зовёт тебя только на развилке.', 'Autopilot: Claude goes through the steps of the goal one by one and calls you only at a fork.')} onClick={run(() => actions.autopilot(b.id, !prog.on))}>
              <Icon name={prog.on ? 'pause' : 'play'} size={16} />
              {prog.on ? t(`Пауза автопилота, ${prog.done} из ${prog.total}`, `Pause autopilot, ${prog.done} of ${prog.total}`) : t(`Запустить автопилот, ${prog.done} из ${prog.total}`, `Start autopilot, ${prog.done} of ${prog.total}`)}
            </button>
          )}
          {/* пузырь один в своей группе — выносить некуда, пункта нет. Тем ещё нет — группы станут темами в миг выноса (решение 209) */}
          {graph.bubbles.some((o) => o.id !== b.id && (byTopic(graph) ? o.topic === b.topic : o.category === b.category && graph.categories.some((c) => c.id === b.category)) && !o.archived && o.status !== 'idea' && !o.pinned) && (
            <button role="menuitem" data-hint={t('Задача получит свою группу — свой остров на графе.', 'The task gets a group of its own: its own island on the graph.')} onClick={run(() => actions.topicNew(b.id))}>
              <Icon name="plus" size={16} />
              {t('Вынести в отдельную группу', 'Move to a group of its own')}
            </button>
          )}
        </>
      )}
      {/* одно меню везде (решение 308): то же, что было в «⋯» отчёта — фокус дня и ссылка */}
      {!b.archived && (
        <button role="menuitem" data-hint={t('Задача в фокусе подсвечена кольцом на графе: главное на сегодня.', 'The task in focus is ringed on the graph: the main thing for today.')} onClick={run(() => actions.focus(graph.focus?.id === b.id ? null : b.id))}>
          <Icon name="target" size={16} />
          {graph.focus?.id === b.id ? t('Снять фокус дня', 'Clear focus') : t('Сделать фокусом дня', 'Make focus of the day')}
        </button>
      )}
      <button role="menuitem" data-hint={t('Ссылка прямо на этот пузырь: вставь её в чат или заметку.', 'A link straight to this bubble: paste it into the chat or a note.')} onClick={run(() => navigator.clipboard?.writeText(`${location.origin}/#/${b.archived ? 'back/' : ''}b/${b.id}`))}>
        <Icon name="link" size={16} />
        {t('Скопировать ссылку', 'Copy link')}
      </button>
      {b.archived && b.pinned && (
        <button role="menuitem" data-hint={t('Убрать виджет слева: пузырь вернётся на граф.', 'Remove the widget on the left: the bubble goes back to the graph.')} onClick={run(() => actions.pin(b.id, false))}>
          <Icon name="pin" size={16} />
          {t('Открепить', 'Unpin')}
        </button>
      )}
      {b.archived && (
        <>
          <hr />
          <button role="menuitem" data-hint={t('Достать задачу с Изнанки обратно на граф.', 'Take the task off the Underside back to the graph.')} onClick={run(() => actions.restore(b.id))}>
            <Icon name="restore" size={16} />
            {t('Вернуть с Изнанки', 'Bring back')}
          </button>
        </>
      )}
    </motion.div>
  );
}

/**
 * Меню группы (решение 306): правая кнопка по названию группы или по свёрнутой капле. Раньше правая кнопка по капле
 * попадала в спрятанный под ней пузырь — то открывала его меню, то ничего. Теперь у группы своё меню, всегда одно и то же.
 */
function GroupMenu({ id, x, y, accept }: { id: string; x: number; y: number; accept?: boolean }) {
  const t = useT();
  const graph = useStore((s) => s.data.graph)!;
  const reports = useStore((s) => s.data.reports);
  const folded = useStore((s) => s.folded.includes(id));
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  const close = () => set({ menu: null });
  const title = groupsOf(graph).find((g) => g.id === id)?.title ?? id;
  const n = groupMembers(graph, id).length;
  // «Принять готовые» (пузырь group-accept): сначала вопрос на месте пункта — случайный щелчок не принимает 13 задач разом;
  // галочка у названия группы открывает меню сразу с вопросом
  const ready = useMemo(() => readyIn(graph, reports, id), [graph, reports, id]);
  const [ask, setAsk] = useState(!!accept);
  const [busy, setBusy] = useState(false);
  const acceptAll = async () => {
    if (get().shot || document.documentElement.dataset.embed === '1') return close();
    setBusy(true);
    try {
      await actions.acceptGroup(ready.map((b) => b.id));
      close();
    } catch (e) {
      setBusy(false);
      actions.did((e as Error).message, (e as Error).message);
    }
  };
  const names = ready.slice(0, 3).map((b) => (b.title.length > 34 ? `${b.title.slice(0, 33).trimEnd()}…` : b.title));
  useLayoutEffect(() => {
    const r = { width: ref.current!.offsetWidth, height: ref.current!.offsetHeight };
    setPos({ x: Math.max(10, Math.min(x, window.innerWidth - r.width - 10)), y: Math.max(10, Math.min(y, window.innerHeight - r.height - 10)) });
  }, [x, y, ask]);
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
      <div className="qmenu-title">
        {title}
        <span className="qmenu-n">{n}</span>
      </div>
      {ready.length > 0 &&
        (ask ? (
          <div className="qmenu-accept" role="group" aria-label={t('Принять готовые', 'Accept the finished')}>
            <div className="qmenu-accept-q">{t(`Принять готовые: ${ready.length}?`, `Accept ${ready.length} finished?`)}</div>
            <div className="qmenu-accept-list">
              {names.join(', ')}
              {ready.length > names.length && t(` и ещё ${ready.length - names.length}`, ` and ${ready.length - names.length} more`)}
            </div>
            {n > ready.length && <div className="qmenu-accept-left">{t(`Остальные ${n - ready.length} останутся на графе`, `The other ${n - ready.length} stay on the graph`)}</div>}
            <div className="bact-row qmenu-accept-row">
              <button className="bact-main" disabled={busy} onClick={() => void acceptAll()}>
                <Icon name="check" size={15} stroke={2.4} />
                {t(`Принять ${ready.length}`, `Accept ${ready.length}`)}
              </button>
              <button onClick={() => (accept ? close() : setAsk(false))}>{t('Нет', 'No')}</button>
            </div>
          </div>
        ) : (
          <button role="menuitem" className="qmenu-accept-item" onClick={() => setAsk(true)}>
            <Icon name="check" size={16} stroke={2.2} />
            <span className="qmenu-label">{t('Принять готовые', 'Accept the finished')}</span>
            <span className="qmenu-n">{ready.length}</span>
          </button>
        ))}
      <button role="menuitem" onClick={() => (close(), actions.fold(id))}>
        <Icon name={folded ? 'right' : 'down'} size={16} />
        {folded ? t('Развернуть группу', 'Unfold the group') : t('Свернуть группу', 'Fold the group')}
      </button>
      {n > 0 && (
        <button role="menuitem" onClick={() => set({ menu: null, remindAt: { id, x: pos.x, y: pos.y, group: true } })}>
          <Icon name="clock" size={16} />
          <span className="qmenu-label">{t('Спрятать группу до…', 'Hide the group until…')}</span>
          <span className="qmenu-hint">{t(`все ${n}, или раньше, если будет новое`, `all ${n}, or sooner if there is news`)}</span>
        </button>
      )}
    </motion.div>
  );
}

/**
 * Кусок отчёта «Принять готовые» (piece, part: "group-accept", пузырь group-accept): настоящее название группы с галочкой
 * и настоящее меню группы, открытое на вопросе. Группа — та, где больше всего готовых. В окошке отчёта «Принять» ничего не меняет.
 */
export const GROUP_PIECE = typeof location !== 'undefined' && new URLSearchParams(location.search).get('part') === 'group-accept';

export function GroupAcceptPiece() {
  const graph = useStore((s) => s.data.graph);
  const reports = useStore((s) => s.data.reports);
  const key = useMemo(() => {
    if (!graph) return null;
    const best = groupsOf(graph)
      .map((g) => ({ id: g.id, n: readyIn(graph, reports, g.id).length }))
      .sort((a, b) => b.n - a.n)[0];
    return best?.n ? best.id : null;
  }, [graph, reports]);
  useEffect(() => {
    if (!key) return;
    document.documentElement.dataset.pieceKey = key;
    // название встаёт в угол окошка (стили в overlays.css), меню открывается под ним — тем же путём, что от галочки
    // ждём только само название (оно появляется с графом), без лишней паузы: снимок отчёта видит меню сразу
    let tries = 0;
    let id = 0;
    const open = () => {
      const el = document.querySelector<HTMLElement>(`.cluster-label[data-key="${CSS.escape(key)}"]`);
      if (!el) return void (tries++ < 60 && (id = window.setTimeout(open, 100)));
      el.classList.add('is-piece');
      const r = el.getBoundingClientRect();
      set({ menu: { id: key, x: r.left, y: r.bottom + 6, group: true, accept: true } });
    };
    open();
    return () => window.clearTimeout(id);
  }, [key]);
  return null;
}
