import { useStore, useT } from '../store';
import './updatebanner.css';

/**
 * Сервер Экрана не отвечает (ревизия 02.12.2026): раньше экран молча стоял со старыми данными. Теперь — тихая плашка
 * наверху по центру; связь вернулась — плашка уходит сама, данные подтягиваются.
 */
export function OfflineBanner() {
  const t = useT();
  const offline = useStore((s) => s.offline);
  if (!offline) return null;
  return (
    <div className="offban glass" role="status">
      <span className="offban-dot" />
      <b>{t('Нет связи с Экраном', 'No connection to Ekran')}</b>
      <em>{t('— на экране последние данные, переподключаюсь сам', '— showing the last data, reconnecting by itself')}</em>
    </div>
  );
}
