import { useState } from 'react';
import { actions, useStore, useT } from '../store';
import { stepsOf } from '../lib';
import { useDraft } from '../draft';
import type { Bubble } from '../types';
import { Icon } from './Icon';

/**
 * Что можно сделать с задачей (решение 260). Человеку — действия, а не статусы: статусы — отчёт Claude о работе.
 * Набор один и тот же в меню пузыря и в отчёте и зависит от того, где задача сейчас:
 *  · готово — «Принять» или «Доделать…» (с причиной);
 *  · идея в Копилке — «Взять в работу» или «Снять»;
 *  · всё остальное — «В Копилку» или «Отменить задачу…» (с причиной).
 * Причина пишется одной строкой прямо здесь и не теряется, если закрыть окно (черновик).
 */
export function BubbleActions({ bubble, onDone, where }: { bubble: Bubble; onDone?: () => void; where: string }) {
  const t = useT();
  const [ask, setAsk] = useState<'back' | 'cancel' | null>(null);
  const [why, setWhy, clearWhy] = useDraft<string>(`${ask ?? 'x'}:${bubble.id}`, '');
  const run = (fn: () => Promise<unknown>) => {
    onDone?.();
    void fn();
  };
  // цель и шаги (решение 277): что закроется вместе — видно до нажатия
  const all = useStore((s) => s.data.graph?.bubbles);
  const kids = all ? stepsOf(all, bubble.id).filter((x) => !x.archived).length : 0;
  const goal = bubble.goal ? all?.find((x) => x.id === bubble.goal && !x.archived) : undefined;
  if (bubble.archived) return null;
  const done = bubble.status === 'done';
  const idea = bubble.status === 'idea';
  return (
    <div className="bact" onClick={(e) => e.stopPropagation()}>
      <div className="bact-row">
        {done ? (
          <>
            {goal ? (
              <span className="bact-note" title={t(`Шаг примется вместе с целью «${goal.title}»`, `The step is accepted with its goal “${goal.title}”`)}>
                {t('Примется вместе с целью', 'Accepted with its goal')}
              </span>
            ) : (
              <button className="bact-main" onClick={() => run(() => actions.archive(bubble.id))}>
                <Icon name="check" size={15} stroke={2.4} />
                {kids ? t('Принять всё', 'Accept all') : t('Принять', 'Accept')}
              </button>
            )}
            {/* «Доделать» — сразу, без вопроса «почему» (решение 273): что не так, Claude понимает сам */}
            <button onClick={() => run(() => actions.sendBack(bubble.id, '', where))} title={t('Не готово — Claude сам поймёт, что не так, и доделает', 'Not done — Claude works out what is wrong and continues')}>
              <Icon name="restore" size={15} />
              {t('Доделать', 'Send back')}
            </button>
          </>
        ) : idea ? (
          <>
            <button className="bact-main" onClick={() => run(() => actions.status(bubble.id, 'new', 'Взято из Копилки'))}>
              <Icon name="check" size={15} stroke={2.4} />
              {t('Взять в работу', 'Take it')}
            </button>
            <button onClick={() => run(() => actions.cancel(bubble.id, 'идея снята'))}>
              <Icon name="archive" size={15} />
              {t('Снять', 'Drop')}
            </button>
          </>
        ) : (
          <>
            <button onClick={() => run(() => actions.status(bubble.id, 'idea', 'Отложено в Копилку'))} >
              <Icon name="bulb" size={15} />
              {t('В Копилку', 'To the stash')}
            </button>
            {/* «Убрать» (menu-list): сразу на Изнанку, без вопроса «почему» — вернуть можно оттуда или «Отменить» внизу */}
            <button onClick={() => run(() => actions.cancel(bubble.id, ''))}>
              <Icon name="archive" size={15} />
              {t('На Изнанку', 'To the Underside')}
            </button>
          </>
        )}
      </div>
      {ask && (
        <form
          className="sendback bact-why"
          onSubmit={(e) => {
            e.preventDefault();
            const w = why;
            clearWhy();
            setAsk(null);
            run(() => (ask === 'back' ? actions.sendBack(bubble.id, w, where) : actions.cancel(bubble.id, w)));
          }}
        >
          <input autoFocus value={why} onChange={(e) => setWhy(e.target.value)} placeholder={ask === 'back' ? t('Что не так? Одной строкой', 'What is wrong? One line') : t('Почему не нужна? Можно пусто', 'Why not needed? Optional')} />
          <button type="submit" className="primary">{ask === 'back' ? t('Вернуть', 'Send back') : t('Отменить', 'Cancel it')}</button>
        </form>
      )}
    </div>
  );
}
