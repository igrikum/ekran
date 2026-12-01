import { useEffect, useState } from 'react';
import { actions, useStore, useT } from '../store';
import { useDraft } from '../draft';
import { Icon } from './Icon';
import './updatebanner.css';

/**
 * Вышла новая версия Экрана на GitHub (решение 288): тихая плашка наверху по центру, на месте плашки «ждёт разрешения»
 * (та важнее и, если есть, стоит вместо этой). «Обновить» — просьба Claude во «Входящие»: он скачает версию с GitHub
 * и перезапустит экран. Крестик прячет плашку до следующей версии. Выключается в настройках («Сообщать о новой версии»).
 * ?update=N в адресе — показать плашку для проверки вида.
 */
export function UpdateBanner() {
  const t = useT();
  const real = useStore((s) => s.data.update);
  const perm = useStore((s) => s.data.perm);
  const demo = Number(new URLSearchParams(location.search).get('update') || 0);
  const upd = demo ? { current: demo - 1, latest: demo, page: 'https://github.com/igrikum/ekran' } : real;
  const [hidden, setHidden] = useDraft<number>('update:hidden', 0);
  const [asked, setAsked] = useDraft<number>('update:asked', 0);
  const [thanks, setThanks] = useState(false);
  useEffect(() => {
    if (!thanks) return;
    const id = window.setTimeout(() => setThanks(false), 5000);
    return () => clearTimeout(id);
  }, [thanks]);
  if (!upd || perm) return null;
  if (hidden >= upd.latest || (asked >= upd.latest && !thanks)) return null;
  const v = `0.${upd.latest}`;
  return (
    <div className="updban glass" role="status">
      <span className="updban-dot" />
      {thanks ? (
        <b>{t('Попросил Claude обновить Экран — задачи и отчёты останутся', 'Asked Claude to update Ekran — tasks and reports stay')}</b>
      ) : (
        <>
          <b>{t(`Вышла новая версия ${v}`, `Version ${v} is out`)}</b>
          <a className="updban-what" href={`${upd.page}`} target="_blank" rel="noreferrer">
            {t('на GitHub', 'on GitHub')}
          </a>
          <button
            className="updban-go"
            title={t('Claude скачает её с GitHub и перезапустит экран. Задачи и отчёты останутся', 'Claude downloads it from GitHub and restarts the screen. Tasks and reports stay')}
            onClick={() => {
              setAsked(upd.latest);
              setThanks(true);
              if (!demo) void actions.say(t(`Обнови Экран: на GitHub вышла версия ${v} (screen upgrade --github)`, `Update Ekran: version ${v} is out on GitHub (screen upgrade --github)`));
            }}
          >
            {t('Обновить', 'Update')}
          </button>
          <button className="updban-x" onClick={() => setHidden(upd.latest)} title={t('Скрыть до следующей версии', 'Hide until the next version')} aria-label={t('Скрыть', 'Hide')}>
            <Icon name="close" size={11} stroke={2.4} />
          </button>
        </>
      )}
    </div>
  );
}
