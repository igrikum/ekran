import { AnimatePresence, motion } from 'motion/react';
import { set, useStore, useT } from '../store';
import { Icon } from './Icon';
import './overlays.css';

export function Help() {
  const t = useT();
  const open = useStore((s) => s.help);
  const close = () => set({ help: false });
  const keys: [string, string][] = [
    ['⌘K  /', t('Строка внизу: попросить Claude, найти пузырь, команда, фильтр. ↑ — выбрать похожий пузырь, тогда слова уйдут в него', 'The bar at the bottom: ask Claude, find a bubble, a command, a filter. ↑ picks a similar bubble — then the words go into it')],
    ['N', t('Что нового', "What's new")],
    ['I', t('Входящие', 'Inbox')],
    ['C', t('Канбан: задачи колонками — очередь, в работе, ждёт тебя, готово', 'Kanban: tasks in columns — queue, in progress, waiting for you, done')],
    ['U', t('Перевернуть на Изнанку', 'Flip to the Underside')],
    ['P', t('Медиа проекта: картинки, видео и файлы из всех задач. Щелчок — посмотреть; «Открыть в пузыре» — задача у этого места', 'Project media: pictures, videos and files from every task. Click to view; “Open in its bubble” jumps to that spot')],
    ['K', t('Идеи: открыть или закрыть', 'Ideas: open or close')],
    ['⌘Z', t('Отменить последнее действие на экране: принял по ошибке, сменил статус, отправил комментарий', 'Undo the last action on the screen: an accidental accept, a status change, a sent comment')],
    ['←  →', t('В открытом пузыре: к соседнему. То же — смахнуть двумя пальцами вбок или нажать точку в ряду под отчётом', 'In an open bubble: go to the next one. Same as a two-finger sideways swipe or a dot in the row below the report')],
    ['B', t('Снова открыть пузырь, из которого только что вышел', 'Reopen the bubble you just left')],
    ['T', t('Ползунок времени', 'Time slider')],
    ['0', t('Показать весь граф', 'Fit the graph')],
    ['+  −', t('Приблизить и отдалить', 'Zoom in and out')],
    [',', t('Настройки', 'Settings')],
    ['Esc', t('Закрыть верхний слой', 'Close the top layer')],
  ];
  const gestures: [string, string][] = [
    [t('Колесо мыши', 'Mouse wheel'), t('приблизить и отдалить', 'zoom in and out')],
    [t('Нажатое колесо или пробел + левая кнопка', 'Middle button, or Space + left button'), t('двигать граф', 'pan the graph')],
    [t('Щипок', 'Pinch'), t('масштаб: группы → пузыри → детали', 'zoom: groups → bubbles → details')],
    [t('Два пальца', 'Two fingers'), t('двигать граф', 'pan the graph')],
    [t('Нажатие по группе на отдалении', 'Click a group when zoomed out'), t('приблизить её', 'zoom to it')],
    [t('Нажатие по пузырю', 'Click a bubble'), t('открыть отчёт', 'open the report')],
    [t('Потянуть пузырь', 'Drag a bubble'), t('подвинуть; отпустил над другой группой — перенёс в неё', 'move it; drop on another group to move it there')],
    [t('Потянуть название группы', 'Drag a group name'), t('поставить группу куда нужно — она там останется', 'put the group where you want — it stays there')],
    [t('Три точки у названия группы', 'Three dots by a group name'), t('своё название и цвет', 'your own name and colour')],
    [t('Правая кнопка или долгое нажатие', 'Right-click or long press'), t('быстрые действия', 'quick actions')],
    [t('Вкладка «Граф» ещё раз', 'The Graph tab once more'), t('показать весь граф', 'show the whole graph')],
  ];
  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div className="spot-scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={close} />
          <div className="modal-wrap">
            <motion.section className="modal glass" initial={{ opacity: 0, scale: 0.94, y: 16 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.97, transition: { duration: 0.12 } }} transition={{ type: 'spring', stiffness: 340, damping: 30 }} role="dialog">
              <header>
                <h2>{t('Клавиши и жесты', 'Shortcuts and gestures')}</h2>
                <button className="tool sheet-close" onClick={close} title="Esc">
                  <Icon name="close" />
                </button>
              </header>
              <div className="help-grid">
                <div>
                  <label>{t('Клавиатура', 'Keyboard')}</label>
                  {keys.map(([k, v]) => (
                    <p key={k}>
                      <span className="help-keys">
                        {k.split('  ').map((x) => (
                          <span key={x} className="kbd">
                            {x}
                          </span>
                        ))}
                      </span>
                      {v}
                    </p>
                  ))}
                </div>
                <div>
                  <label>{t('Трекпад и мышь', 'Trackpad and mouse')}</label>
                  {gestures.map(([k, v]) => (
                    <p key={k} className="help-gesture">
                      <b>{k}</b>
                      {v}
                    </p>
                  ))}
                </div>
              </div>
            </motion.section>
          </div>
        </>
      )}
    </AnimatePresence>
  );
}
