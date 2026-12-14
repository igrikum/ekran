import { useState } from 'react';
import { useT } from '../store';
import { Inline } from './blocks';
import { chatOnly, sayOf } from './say';

/**
 * Красная плашка «нужно твоё действие» над полем ввода (решение 350, пузырь action-plate): сестра оранжевой плашки вопроса.
 * Крупно — что сделать (подпись needs), строкой ниже — что задача стоит. Кнопка одна: «Сделал» или, если дело —
 * просто сказать слово («скажи «готово»»), сами эти слова. Слова «в чате» — без кнопки (разбор проекта студии, 13.12). Нажатие — комментарий с цитатой подписи: будит чат,
 * как ответ на вопрос, и пузырь сразу уходит из красного.
 */
export function ActionPlate({ needs, busy, onPress }: { needs: string; busy?: boolean; onPress: (text: string) => void }) {
  const t = useT();
  const say = sayOf(needs);
  // написать в чате (обычно разрешение на действие): кнопка на экране его не заменит — защита Claude такое нажатие не принимает,
  // и человека гоняли бы между экраном и чатами (разбор проекта студии, 13.12). Кнопки нет, строка ниже говорит, где написать
  const chat = chatOnly(needs);
  if (chat)
    return (
      <div className="move-wrap">
        <div className="move-card act">
          <div className="move-q">
            <b className="selectable">
              <Inline text={needs} />
            </b>
            <span>{t('Напиши это в чате Claude: нажатие на экране разрешением не считается.', 'Type this in the Claude chat: a press on the screen does not count as permission.')}</span>
          </div>
        </div>
      </div>
    );
  return (
    <div className="move-wrap">
      <div className="move-card act">
        <div className="move-q">
          <b className="selectable">
            <Inline text={needs} />
          </b>
          <span>{say ? t('Задача стоит, пока ты не ответишь. Нажми кнопку — Claude продолжит.', 'The task is on hold until you answer. Press the button, and Claude carries on.') : t('Задача стоит, пока это не сделано. Сделал — нажми, Claude продолжит.', 'The task is on hold until this is done. Done it? Press, and Claude carries on.')}</span>
          <div className="move-options">
            <button disabled={busy} title={say ? t('Отправит эти слова Claude', 'Sends these words to Claude') : t('Скажет Claude, что ты это сделал', 'Tells Claude you have done it')} onClick={() => onPress(say ?? t('Сделал', 'Done it'))}>
              {say ? `«${say}»` : t('Сделал', 'Done it')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Кусок для отчёта (piece с part: "action-plate"): одна плашка на примере, без поля ввода, графа и шапки. Нажатие ничего не пишет. */
export function ActionPlatePiece() {
  const t = useT();
  const [pressed, setPressed] = useState(false);
  // part "action-plate-chat": просят написать в чате — кнопки нет (решение 354)
  const chat = new URLSearchParams(location.search).get('part') === 'action-plate-chat';
  return (
    <div className="plate-piece">
      <ActionPlate needs={chat ? t('Нарезать ролики: напиши «да» в чате сайтов', 'Cut the clips: type “yes” in the site chat') : t('Нажми «Allow» в окне Cloudflare', 'Press “Allow” in the Cloudflare window')} busy={pressed} onPress={() => setPressed(true)} />
    </div>
  );
}
