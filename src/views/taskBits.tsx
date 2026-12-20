import { get, actions, set, useStore, useT } from '../store';
import { firedText, fixOpenKey, isFixOption, openQsOf as qsOf, turnLineOf, type TurnLine } from '../lib';
import { putDraft } from '../draft';
import type { Bubble, Comment, Report } from '../types';
import { Icon } from '../ui/Icon';
import { Inline } from '../report/blocks';

/*
 * Общие кусочки строки «Списка» и карточки «Канбана» (list-views): что можно сделать с задачей на графе —
 * ответить на вопрос, принять, вернуть доделать, закрыть напоминание, — то же прямо в строке.
 * Действия — те же, что в подсказке у пузыря и в отчёте.
 */

export interface OpenQ {
  id: string;
  question: string;
  options?: string[];
  blockId: string;
}

/** Вопросы отчёта, на которые пользователь ещё не ответил. */
export function openQsOf(b: Bubble, reports: Record<string, Report>, comments: Comment[]): OpenQ[] {
  // обойдённый (написал, не ответив), снятый и отложенный Claude вопрос не ждёт ответа — та же мерка, что под полем ввода (lib openQsOf)
  return qsOf(reports[b.id], comments, b.id, get().data.messages).shown;
}

/** Вариант, записанный ссылкой на пузырь, — его название. */
export const optLabel = (o: string) => /^\[([^\]]+)\]/.exec(o.trim())?.[1] ?? o;

/** В окошке отчёта и в снимке ничего не пишем: только показываем, что было бы. */
export const dry = () => get().shot || document.documentElement.dataset.embed === '1';
export const say = (text: string) => set((s) => ({ toast: { text, undo: false, n: (s.toast?.n ?? 0) + 1 } }));

/** Правая кнопка по строке или карточке — то же меню, что у пузыря на графе. */
export const menuAt = (id: string) => (e: React.MouseEvent) => {
  e.preventDefault();
  set({ menu: { id, x: e.clientX, y: e.clientY } });
};

/** Строка «что делается» у задачи в работе: та же, что под пузырём на графе. */
export function useWorkLine(b: Bubble): TurnLine | null {
  const lang = useStore((s) => s.settings.lang);
  const graph = useStore((s) => s.data.graph);
  // строка «что делается» меняется на каждый шаг Claude: подписаны на неё только строки задач в работе, остальные не перерисовываются
  const working = b.status === 'working';
  const now = useStore((s) => (working ? s.data.now : undefined));
  const helpers = useStore((s) => (working ? s.data.helpers : undefined));
  if (!graph || !working) return null;
  // отдельный чат — не субагент: как под пузырём на графе, молчащий чат так и называется
  const mine = helpers?.filter((h) => h.bubble === b.id) ?? [];
  return turnLineOf(graph, b, { turn: false, lang, now, helpers: mine.filter((h) => !h.chat).length, chat: mine.some((h) => h.chat), brief: true });
}

/** Вопрос и кнопки ответа. Ответ — тем же действием, что кнопка в отчёте. */
export function AskInline({ b, q, more }: { b: Bubble; q: OpenQ; more?: number }) {
  const t = useT();
  const answer = (o: string) => {
    if (dry()) return say(t(`Только показ: ответ «${o}» ушёл бы Claude`, `Preview only: the answer “${o}” would go to Claude`));
    // «Поправить» голым словом не уходит: открывается отчёт с полем «что поменять» под вопросом (пузырь logic-audit-3)
    if (isFixOption(o)) {
      putDraft(fixOpenKey(b.id), q.id, '');
      return actions.openBubble(b.id);
    }
    void actions.comment(b.id, o, { blockId: q.blockId, answerTo: q.id });
  };
  return (
    <div className="tb-ask">
      <p>
        <Inline text={q.question} />
      </p>
      <div className="tb-opts">
        {q.options?.length ? (
          q.options.map((o) => (
            <button key={o} onClick={() => answer(optLabel(o))}>
              {optLabel(o)}
            </button>
          ))
        ) : (
          <button onClick={() => actions.openBubble(b.id)}>{t('Ответить', 'Answer')}</button>
        )}
      </div>
      {!!more && <em className="tb-more">{t(`и ещё ${more} в отчёте`, `and ${more} more in the report`)}</em>}
    </div>
  );
}

/** Сработавшее напоминание: «Готово», «Через час», «Завтра утром» — как в подсказке у пузыря. */
export function FiredInline({ b }: { b: Bubble }) {
  const t = useT();
  const lang = useStore((s) => s.settings.lang);
  const fired = b.reminded;
  const opts: [string, (() => Date) | null][] = [
    [t('Готово', 'Done'), null],
    [t('Через час', 'In an hour'), () => new Date(Date.now() + 3600e3)],
    [
      t('Завтра утром', 'Tomorrow morning'),
      () => {
        const d = new Date();
        d.setDate(d.getDate() + 1);
        d.setHours(9, 0, 0, 0);
        return d;
      },
    ],
  ];
  return (
    <div className="tb-ask is-remind">
      <p>
        <Icon name="clock" size={13} /> {firedText(fired, lang)}
      </p>
      <div className="tb-opts">
        {opts.map(([label, f]) => (
          <button key={label} onClick={() => (dry() ? say(t('Только показ', 'Preview only')) : void actions.remindDone(b.id, f ? f().toISOString() : undefined))}>
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** «Принять» и «Доделать» у готовой задачи. */
export function DoneButtons({ b, small }: { b: Bubble; small?: boolean }) {
  const t = useT();
  const graph = useStore((s) => s.data.graph);
  // шаг живой цели принимают вместе с целью (как в подсказке у пузыря)
  const step = !!b.goal && !!graph?.bubbles.some((x) => x.id === b.goal && !x.archived);
  const guard = (fn: () => unknown) => () => (dry() ? say(t('Только показ: в окошке задачи не меняются', 'Preview only: tasks do not change in this window')) : void fn());
  return (
    <span className={`tb-done${small ? ' is-small' : ''}`}>
      <button className="tb-back" onClick={guard(() => actions.sendBack(b.id, '', 'списка'))} title={t('Не готово — Claude сам поймёт, что не так, и доделает', 'Not done — Claude works out what is wrong and continues')}>
        {t('Доделать', 'Send back')}
      </button>
      {!step && (
        <button className="tb-accept" onClick={guard(() => actions.archive(b.id))} title={t('Принять: пузырь уйдёт на Изнанку', 'Accept: moves to the Underside')}>
          <Icon name="check" size={small ? 12 : 14} stroke={2.5} />
          {t('Принять', 'Accept')}
        </button>
      )}
    </span>
  );
}

/**
 * Булавка у закреплённой задачи в Списке и Канбане (пузырь pinned-where): на графе такой задачи нет — она виджетом слева.
 * Нажал — Экран переходит на граф, и её виджет мигает.
 */
export function PinMark({ id }: { id: string }) {
  const t = useT();
  return (
    <span
      role="button"
      tabIndex={0}
      className="pin-mark"
      title={t('Закреплена виджетом слева на графе — показать', 'Pinned as a widget on the left of the graph — show it')}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        e.preventDefault();
        actions.showWidget(id);
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        e.stopPropagation();
        actions.showWidget(id);
      }}
    >
      <Icon name="pin" size={12} stroke={2} />
    </span>
  );
}
