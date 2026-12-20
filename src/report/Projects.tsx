import { useEffect, useState } from 'react';
import type { Block } from '../types';
import { useStore, useT } from '../store';
import { fmtDay, fmtTime, fmtWhen, sameDay } from '../lib';
import { Icon } from '../ui/Icon';
import './projects.css';

/* Мои проекты с Экраном (пузырь projects-widget): часть отчёта `projects` сама берёт свежий список у сервера (/api/projects)
   и обновляет его каждые полминуты и когда окно снова на виду. Руками отчёт обновлять не нужно.
   В строке: запущен ли экран проекта (точка), имя, адрес его экрана, когда ставили версию, и сама версия.
   Отстающий проект — оранжевый и стоит первым: видно сразу.
   Перед версией — оценка послушности из десяти (пузырь obey-score): проект считает её сам по словам пользователя; ниже девяти — красная. */

type Row = { name: string; title: string; folder: string; port: string | null; url: string | null; version: string | null; at: string | null; running: boolean; paused?: string | null; gone?: boolean; score?: number | null };
type Info = { latest: string | null; latestAt: string | null; projects: Row[]; at: string };

const EVERY = 30_000;

function useProjects() {
  const [info, setInfo] = useState<Info | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let stop = false;
    const load = () => {
      if (document.hidden) return;
      fetch('/api/projects')
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
        .then((v: Info) => {
          if (stop || !v || !Array.isArray(v.projects)) return;
          setInfo(v);
          setFailed(false);
        })
        .catch(() => !stop && setFailed(true));
    };
    load();
    const timer = window.setInterval(load, EVERY);
    const back = () => !document.hidden && load();
    document.addEventListener('visibilitychange', back);
    window.addEventListener('focus', back);
    return () => {
      stop = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', back);
      window.removeEventListener('focus', back);
    };
  }, []);
  return { info, failed };
}

const num = (v: string | null) => (v && /^v\d+$/.test(v) ? Number(v.slice(1)) : -1);

export function ProjectsList({ b, compact = false }: { b: Extract<Block, { type: 'projects' }>; compact?: boolean }) {
  const t = useT();
  const lang = useStore((s) => s.settings.lang);
  const { info, failed } = useProjects();
  if (!info) return <div className={`projects${compact ? ' is-compact' : ''} is-empty`}>{failed ? t('Список не загрузился', 'The list did not load') : t('Смотрю проекты…', 'Looking at the projects…')}</div>;
  if (!info.projects.length) return <div className={`projects${compact ? ' is-compact' : ''} is-empty`}>{t('Экран пока не стоит ни в одном проекте', 'Ekran is not in any project yet')}</div>;
  const names = b.names && typeof b.names === 'object' ? b.names : {};
  const top = num(info.latest);
  // проект на паузе (пузырь project-pause) не отстаёт: его нарочно не обновляют
  // удалённый проект (его папки нет) тоже не отстаёт: обновлять нечего — он последним, серым
  const late = (r: Row) => !r.paused && !r.gone && top > 0 && num(r.version) < top;
  const rank = (r: Row) => (late(r) ? 0 : r.gone ? 3 : r.paused ? 2 : 1);
  // отстающие — первыми, на паузе — последними, остальные — в порядке подключения
  const rows = info.projects.map((r, i) => ({ r, i })).sort((x, y) => rank(x.r) - rank(y.r) || x.i - y.i);
  const behind = rows.filter((x) => late(x.r)).length;
  return (
    <div className={`projects${compact ? ' is-compact' : ''}`}>
      <div className="projects-sum">
        {behind ? (
          <span className="is-late">{lang === 'en' ? `${behind} behind` : `${behind} ${behind === 1 ? 'отстаёт' : 'отстают'}`}</span>
        ) : (
          <span className="is-fresh">
            <Icon name="check" size={11} stroke={3} />
            {t('все на последней', 'all on the latest')}
          </span>
        )}
        {info.latest && (
          <span title={info.latestAt ? t(`на полке с ${fmtWhen(info.latestAt, 'ru')}`, `on the shelf since ${fmtWhen(info.latestAt, 'en')}`) : undefined}>
            {t('последняя', 'latest')} {info.latest}
          </span>
        )}
      </div>
      <ul>
        {rows.map(({ r }) => {
          const name = typeof names[r.name] === 'string' && names[r.name].trim() ? names[r.name] : r.title;
          const old = late(r);
          return (
            <li key={r.name} className={old ? 'is-late' : r.gone ? 'is-paused is-gone' : r.paused ? 'is-paused' : undefined}>
              <i className={`projects-dot${r.running ? ' is-on' : ''}`} title={r.gone ? t('Проект удалён: его папки больше нет', 'The project is deleted: its folder is gone') : r.paused ? t('На паузе: не обновляется', 'Paused: not updated') : r.running ? t('Экран проекта запущен', 'The project screen is running') : t('Экран проекта сейчас не запущен', 'The project screen is not running now')} />
              <span className="projects-main">
                <b title={name !== r.title ? t(`подключён как «${r.title}»`, `attached as “${r.title}”`) : r.folder ? t(`папка «${r.folder}»`, `folder “${r.folder}”`) : undefined}>{name}</b>
                <span className="projects-sub">
                  {r.url && (
                    <a href={r.url} target="_blank" rel="noreferrer" title={t('Открыть экран проекта', 'Open the project screen')}>
                      {r.url.replace(/^https?:\/\//, '')}
                    </a>
                  )}
                  {/* на паузе дата не важна: вместо неё — почему серая */}
                  {r.gone ? (
                    <span className="projects-pause">{t('проект удалён', 'project deleted')}</span>
                  ) : (
                    r.paused && <span className="projects-pause">{t('на паузе', 'paused')}</span>
                  )}
                  {r.at && !r.paused && !r.gone && (
                    <span title={`${t('Когда поставлена эта версия', 'When this version was installed')}: ${fmtWhen(r.at, lang === 'en' ? 'en' : 'ru')}`}>
                      {/* в узкой колонке виджета — только день, а сегодня — время */}
                      {compact ? (sameDay(new Date(r.at), new Date()) ? fmtTime(r.at) : fmtDay(r.at, lang === 'en' ? 'en' : 'ru')) : fmtWhen(r.at, lang === 'en' ? 'en' : 'ru')}
                    </span>
                  )}
                </span>
              </span>
              {typeof r.score === 'number' && (
                <span className={`projects-score${r.score < 9 ? ' is-low' : ''}`} title={t('Послушность за 14 дней, из десяти: считается по твоим «опять» и по готовому, которое вернулось. Цель — девять', 'Obedience in 14 days, out of ten: counted from your “again” and from done work that came back. The goal is nine')}>
                  {String(r.score).replace('.', lang === 'en' ? '.' : ',')}
                </span>
              )}
              <span className="projects-ver" title={r.gone ? t('Папки проекта больше нет', 'The project folder is gone') : r.paused ? t('На паузе: обновления этот проект пропускают', 'Paused: updates skip this project') : old ? t(`есть новее: ${info.latest}`, `newer one: ${info.latest}`) : t('последняя версия', 'the latest version')}>
                {r.gone ? '—' : r.version ?? t('из папки', 'from folder')}
                {old && info.latest && <em>→ {info.latest}</em>}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
