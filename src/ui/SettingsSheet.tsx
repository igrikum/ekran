import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { actions, get, reducedMotion, set, useStore, useT } from '../store';
import { Icon } from './Icon';
import { WHATS_NEW_EVENT } from '../views/WhatsNew';
import { showVersion } from '../lib';
import './overlays.css';
import { WISH_EVENT } from './Wish';
import { Group, NavRow, SegRow, SwitchRow } from './SetRows';

/* Настройки — панель у правого края, на месте панели фильтров. Фон под ней не затемнён и не размыт:
   переключил тему или размер пузырей — и сразу видишь это на графе рядом. Граф под открытой панелью живой:
   его можно двигать и приближать. Закрывают панель крестик, Esc и нажатие мимо. */
/** Подсказка у замка: что именно не пропустит Экран. */
const ironTip = (where: string[] | undefined, t: (ru: string, en: string) => string) => {
  const w = where?.length ? where : ['report', 'code'];
  const parts = [w.includes('report') && t('в отчётах', 'in reports'), w.includes('code') && t('в коде интерфейса', 'in interface code')].filter(Boolean).join(t(' и ', ' and '));
  return t(`Железное: Экран сам не пропустит нарушение ${parts}`, `Iron: Ekran itself blocks a violation ${parts}`);
};

export function SettingsSheet() {
  const t = useT();
  const rules = useStore((st) => st.data.rules ?? []);
  const open = useStore((s) => s.settingsOpen);
  const reduced = useStore(reducedMotion);
  const close = () => set({ settingsOpen: false });
  const panel = useRef<HTMLElement>(null);
  const [page, setPage] = useState<'main' | 'graph' | 'rules' | 'about'>('main');
  const go = (p: 'main' | 'graph' | 'rules' | 'about') => {
    setPage(p);
    panel.current?.scrollTo({ top: 0 });
  };
  const version = useStore((s) => s.data.version ?? 0);
  // закрыли панель — в следующий раз она открывается с главной страницы
  useEffect(() => {
    if (!open) setPage('main');
  }, [open]);

  useEffect(() => {
    if (!open) return;
    // одно место — одна панель: фильтры стоят там же
    if (get().filtersOpen) set({ filtersOpen: false });
    let from: { x: number; y: number } | null = null;
    const inside = (e: Event) => !!panel.current && e.target instanceof Node && panel.current.contains(e.target);
    const onDown = (e: PointerEvent) => {
      from = inside(e) ? null : { x: e.clientX, y: e.clientY };
    };
    const onClick = (e: MouseEvent) => {
      if (inside(e)) return;
      // шестерёнка открывает и закрывает панель сама
      if ((e.target as HTMLElement | null)?.closest?.('[data-settings-toggle]')) return;
      // потащили граф, чтобы рассмотреть, — это не «нажал мимо»
      if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > 6) return;
      set({ settingsOpen: false });
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('click', onClick, true);
    };
  }, [open]);

  // Панель вырастает из правой группы шапки — тем же движением, что поле пожелания, только больше:
  // начинается ровно с прямоугольника группы и раскрывается вниз и влево; закрываясь — сворачивается обратно в группу.
  const [shown, setShown] = useState(open);
  const [fromW, setFromW] = useState(208);
  useLayoutEffect(() => {
    if (open) {
      setFromW(document.querySelector<HTMLElement>('.chrome-top > .tools')?.offsetWidth || 208);
      setShown(true);
      return;
    }
    if (!shown) return;
    const id = window.setTimeout(() => setShown(false), reduced ? 0 : 200);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  return (
    <>
      {shown && (
        <section
          ref={panel}
          className={`set-panel glass${open ? '' : ' is-closing'}`}
          style={{ ['--from-w' as string]: `${fromW}px` }}
          role="dialog"
          aria-label={t('Настройки', 'Settings')}
        >
          <header>
            {page === 'main' ? (
              <h2>{t('Настройки', 'Settings')}</h2>
            ) : (
              <button className="set-back" onClick={() => go('main')}>
                <Icon name="left" size={15} stroke={2.2} />
                <h2>{{ graph: t('Граф', 'Graph'), rules: t('Мои правила', 'My rules'), about: t('О программе', 'About'), main: '' }[page]}</h2>
              </button>
            )}
            <button className="tool sheet-close" onClick={close} title="Esc" aria-label={t('Закрыть', 'Close')}>
              <Icon name="close" />
            </button>
          </header>
          {page === 'main' && (
            <div className="set-page" key="main">
              <Group title={t('Внешний вид', 'Appearance')}>
                <SegRow k="theme" ic={{ name: 'moon', color: '#7b7fd6' }} label={t('Тема', 'Theme')} options={[['light', t('Светлая', 'Light')], ['dark', t('Тёмная', 'Dark')], ['auto', t('Авто', 'Auto')]]} tip={t('«Авто» — светлеет и темнеет вместе с macOS.', '“Auto” follows macOS light and dark.')} />
                <SegRow k="lang" ic={{ name: 'talk', color: '#4f9bd9' }} label={t('Язык кнопок', 'Language')} options={[['ru', 'Рус'], ['en', 'Eng']]} tip={t('Только кнопки и подписи. Отчёты остаются на своём языке.', 'Buttons and labels only. Reports keep their language.')} />
                <SegRow k="motion" ic={{ name: 'spark', color: '#d9884f' }} label={t('Анимации', 'Animations')} options={[['full', t('Все', 'All')], ['reduced', t('Меньше', 'Less')], ['auto', t('Авто', 'Auto')]]} tip={t('«Меньше» — всё меняется сразу, без плавных переходов. «Авто» — как настроено в macOS.', '“Less”: changes happen at once. “Auto” follows macOS.')} />
              </Group>
              <Group title={t('Граф', 'Graph')}>
                <SegRow k="wheel" ic={{ name: 'fit', color: '#5aa88a' }} label={t('Ввод', 'Input')} options={[['auto', t('Авто', 'Auto')], ['mouse', t('Мышь', 'Mouse')], ['pad', t('Трекпад', 'Pad')]]} tip={t('Чем двигаешь и приближаешь граф. Мышь: колесо приближает. Трекпад: два пальца двигают, щипок приближает. «Авто» определяет само.', 'What you pan and zoom with. Mouse: the wheel zooms. Trackpad: two fingers pan, pinch zooms. “Auto” guesses.')} />
                <SegRow k="bubbleColor" ic={{ name: 'spark', color: '#4f7cff' }} label={t('Цвет пузыря', 'Bubble colour')} options={[['status', t('Статус', 'Status')], ['group', t('Группа', 'Group')]]} tip={t('Статус: синий — в работе, оранжевый — ждёт тебя, зелёный — готово. Группа: у каждой группы свой цвет, как раньше. Остров и подпись группы всегда в её цвете.', 'Status: blue is in progress, orange waits for you, green is done. Group: each group has its own colour, as before. The island and its label always keep the group colour.')} />
                <SegRow k="bubbleSize" ic={{ name: 'graph', color: '#3fa98f' }} label={t('Размер пузыря', 'Bubble size')} options={[['weight', t('Важность', 'Weight')], ['links', t('Связи', 'Links')]]} tip={t('Что делает пузырь крупнее: важность задачи или число линий к нему.', 'What makes a bubble bigger: task weight or how many lines lead to it.')} />
              </Group>
              <Group title={t('Claude и чат', 'Claude and chat')}>
                <SwitchRow k="quietChat" ic={{ name: 'comment', color: '#9a7ad8' }} label={t('Короткие ответы в чате', 'Short chat replies')} tip={t('В чате — одна строка и ссылка на пузырь, всё остальное здесь.', 'One line and a link in the chat; the rest stays here.')} />
                <SwitchRow k="notifyWaiting" ic={{ name: 'bang', color: '#d96a6a' }} label={t('Звать, когда нужен ответ', 'Notify when I’m needed')} tip={t('Сообщение на Mac, когда Claude задал тебе вопрос.', 'A Mac notification when Claude asks you something.')} />
                <SwitchRow k="permSound" ic={{ name: 'sound', color: '#d9884f' }} label={t('Звук, когда нужно разрешение', 'Sound when permission is needed')} tip={t('Тихий сигнал, когда чат ждёт твоего разрешения в окне Claude. Звучит только вкладка на виду и не чаще раза в минуту.', 'A soft chime when a chat waits for your permission in Claude. Only the visible tab plays it, at most once a minute.')} />
                <SwitchRow k="summaryAuto" ic={{ name: 'cards', color: '#e0a03c' }} label={t('Новое при открытии', 'What’s new on open')} tip={t('Сводка «Пока тебя не было» открывается сама при запуске.', '“While you were away” opens by itself on launch.')} />
                <SwitchRow k="showTouched" ic={{ name: 'file', color: '#8a8f9e' }} label={t('Файлы задачи', 'Task files')} tip={t('Внизу отчёта — какие файлы задача создала или поменяла. Для работы с кодом.', 'Under the report: which files a task changed. For code work.')} />
              </Group>
              <Group title={t('Ещё', 'More')}>
                <NavRow ic={{ name: 'list', color: '#8a8f9e' }} label={t('Мои правила', 'My rules')} value={String(rules.length)} onClick={() => go('rules')} />
                <NavRow ic={{ name: 'gear', color: '#8a8f9e' }} label={t('О программе', 'About')} value={version ? showVersion(version) : ''} onClick={() => go('about')} />
              </Group>
            </div>
          )}
          {page === 'rules' && (
            <div className="set-page" key="rules">
              <p className="sgrp-note">{t('Твои замечания. Claude читает их в начале каждого разговора и соблюдает во всех проектах с Экраном. Изменить или убрать — скажи Claude.', 'Your remarks. Claude reads them at the start of every chat and follows them in every project with the Screen. To change one, tell Claude.')}</p>
              <ol className="sgrp-rules selectable">
                {rules.map((r, i) => (
                  <li key={i} title={r.quote ? `«${r.quote}»` : undefined} className={r.pending ? 'is-pending' : undefined}>
                    {r.text}
                    {/* железное правило (решение 304): его не пропустит сам Экран — серый замок, что проверяется — при наведении */}
                    {r.iron && !r.pending && (
                      <span className="sgrp-rule-iron" title={ironTip(r.iron.where, t)} aria-label={t('Железное правило', 'Iron rule')}>
                        <Icon name="lock" size={12} stroke={1.8} />
                      </span>
                    )}
                    {/* предложено чатом подключённого проекта: общим правилом станет только после твоего «да» */}
                    {r.pending && (
                      <span className="sgrp-rule-ask">
                        <small>{r.from ? t(`предложено в проекте «${r.from}»`, `proposed in “${r.from}”`) : t('предложено в проекте', 'proposed in a project')}</small>
                        <button className="sgrp-rule-yes" onClick={() => void actions.rule(r, true)} title={t('Сделать общим правилом', 'Make it a rule')} aria-label={t('Принять правило', 'Accept the rule')}>
                          <Icon name="check" size={14} stroke={2.2} />
                        </button>
                        <button className="sgrp-rule-no" onClick={() => void actions.rule(r, false)} title={t('Отклонить', 'Decline')} aria-label={t('Отклонить правило', 'Decline the rule')}>
                          <Icon name="close" size={13} stroke={2.2} />
                        </button>
                      </span>
                    )}
                  </li>
                ))}
              </ol>
            </div>
          )}
          {page === 'about' && (
            <div className="set-page" key="about">
              <Group>
                <NavRow
                  label={t('Что нового', 'What’s new')}
                  onClick={() => {
                    window.dispatchEvent(new Event(WHATS_NEW_EVENT));
                    void actions.replay();
                  }}
                />
                <NavRow label={t('Клавиши и жесты', 'Shortcuts')} onClick={() => set({ settingsOpen: false, help: true })} />
                <NavRow
                  label={t('Пожелание разработчику', 'A wish for the developer')}
                  onClick={() => {
                    set({ settingsOpen: false });
                    window.setTimeout(() => window.dispatchEvent(new Event(WISH_EVENT)), 260);
                  }}
                />
                <SwitchRow k="updateCheck" label={t('Сообщать о новой версии', 'Tell me about new versions')} tip={t('Раз в день Экран спрашивает GitHub, вышла ли новая версия. Больше ничего не отправляется.', 'Once a day Ekran asks GitHub whether a new version is out. Nothing else is sent.')} />
                <SwitchRow k="helpDev" label={t('Помогать разработчику', 'Help the developer')} tip={t('Вопросы о программе и ошибки уходят разработчику при обновлении. Твои задачи — никогда.', 'Questions and errors go to the developer on update. Your tasks never do.')} />
              </Group>
              <About />
            </div>
          )}
        </section>
      )}
    </>
  );
}

/** Внизу настроек, мелко и серо: какая версия программы, откуда она и какой это проект. */
/** «Проверить обновления» (решение 288, пользователь: «закрыл плашку — а в настройках кнопка проверить обновление»).
    Копия из архива или с GitHub спрашивает GitHub сейчас; подключённые проекты и рабочая папка обновляются с полки. */
function UpdateCheck({ version, kind }: { version: number; kind?: string }) {
  const t = useT();
  const [st, setSt] = useState<{ busy?: boolean; latest?: number; asked?: boolean; err?: boolean } | null>(null);
  if (kind === 'shelf' || kind === 'working')
    return <span className="set-upd">{kind === 'shelf' ? t('Обновляется вместе с другими проектами — скажи Claude «обнови проекты»', 'Updated together with your other projects — tell Claude "update the projects"') : t('Рабочая папка: новая версия выпускается отсюда', 'Working folder: new versions are released from here')}</span>;
  const check = async () => {
    setSt({ busy: true });
    try {
      const r = await fetch('/api/update-check').then((x) => x.json());
      setSt({ latest: r.latest ?? 0, err: !r.latest });
    } catch {
      setSt({ err: true });
    }
  };
  const newer = st?.latest && st.latest > version;
  return (
    <span className="set-upd">
      {st?.asked ? (
        t('Попросил Claude обновить Экран', 'Asked Claude to update Ekran')
      ) : newer ? (
        <>
          {t(`Вышла версия 0.${st!.latest}`, `Version 0.${st!.latest} is out`)}{' '}
          <button className="link" onClick={() => { setSt({ ...st, asked: true }); void actions.say(t(`Обнови Экран: на GitHub вышла версия 0.${st!.latest} (screen upgrade --github)`, `Update Ekran: version 0.${st!.latest} is out on GitHub (screen upgrade --github)`)); }}>
            {t('Обновить', 'Update')}
          </button>
        </>
      ) : st?.err ? (
        <>{t('GitHub не ответил — попробуй позже', 'GitHub did not answer — try later')} <button className="link" onClick={check}>{t('Ещё раз', 'Again')}</button></>
      ) : st?.latest ? (
        t('Это последняя версия', 'This is the latest version')
      ) : (
        <button className="link" disabled={st?.busy} onClick={check}>
          {st?.busy ? t('Проверяю…', 'Checking…') : t('Проверить обновления', 'Check for updates')}
        </button>
      )}
    </span>
  );
}

function About() {
  const t = useT();
  const version = useStore((s) => s.data.version ?? 0);
  const kind = useStore((s) => s.data.versionKind);
  const project = useStore((s) => s.data.graph?.project?.name);
  const watch = useStore((s) => s.data.watch?.alive);
  const where =
    kind === 'shelf' ? t('версия с полки', 'installed version') : kind === 'archive' ? t('копия из архива', 'copy from an archive') : t('рабочая папка', 'working folder');
  return (
    <footer className="set-about">
      <span>
        {t('Экран Claude', 'Claude Screen')} {version ? showVersion(version) : '—'}, {where}
      </span>
      {project ? <span>{t('Проект', 'Project')}: {project}</span> : null}
      <span>{watch ? t('Claude на связи', 'Claude is connected') : t('Claude сейчас не отвечает', 'Claude is not answering now')}</span>
      <UpdateCheck version={version} kind={kind} />
    </footer>
  );
}
