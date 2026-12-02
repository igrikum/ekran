import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { actions, reducedMotion, set, useStore, useT } from '../store';
import { asleep, groupId, groupsOf } from '../lib';
import type { Status } from '../types';
import { Icon } from './Icon';
import './view.css';

/**
 * «Вид» (решения 244, 263): что показывать на графе и как плотно. Открывается тем же движением, что настройки, —
 * панель вырастает из правой группы шапки; шапка с крестиком — та же, что у настроек. Порядок списка живёт
 * в самом списке, а не здесь. Включён фильтр — на значке точка, чтобы было видно, почему пузырей меньше.
 */
const STATUS_CHIPS: { key: string; ru: string; en: string; st: Status[] }[] = [
  { key: 'wait', ru: 'Ждёт тебя', en: 'Waiting for you', st: ['waiting', 'blocked'] },
  { key: 'work', ru: 'В работе', en: 'In progress', st: ['working'] },
  { key: 'new', ru: 'Новые', en: 'New', st: ['new'] },
  { key: 'done', ru: 'Готово', en: 'Done', st: ['done'] },
];

/** Кнопка в правой группе шапки. */
export function ViewTool() {
  const t = useT();
  const open = useStore((s) => s.viewOpen);
  const active = useStore((s) => s.statuses.length > 0 || s.cats.length > 0 || s.showLater);
  return (
    <button className={`tool${open ? ' on' : ''}`} data-view-toggle onClick={() => set((s) => ({ viewOpen: !s.viewOpen, settingsOpen: false, myOpen: false }))} title={t('Вид: что показывать и как плотно', 'View: what to show and how dense')} aria-label={t('Вид', 'View')} aria-expanded={open}>
      <Icon name="filter" />
      {active && <i className="viewtool-dot" />}
    </button>
  );
}

/** Панель «Вида» — рядом с панелью настроек, тем же стеклом и тем же движением. */
export function ViewSheet() {
  const t = useT();
  const open = useStore((s) => s.viewOpen);
  const reduced = useStore(reducedMotion);
  const statuses = useStore((s) => s.statuses);
  const cats = useStore((s) => s.cats);
  const showLater = useStore((s) => s.showLater);
  const density = useStore((s) => s.settings.density);
  const lang = useStore((s) => s.settings.lang);
  const graph = useStore((s) => s.data.graph);
  const panel = useRef<HTMLElement>(null);
  const close = () => set({ viewOpen: false });
  const later = (graph?.bubbles ?? []).filter((b) => asleep(b)).length;
  const groups = graph ? groupsOf(graph).filter((g) => graph.bubbles.some((b) => !b.archived && b.status !== 'idea' && groupId(graph, b) === g.id)) : [];
  const active = statuses.length > 0 || cats.length > 0 || showLater;

  // нажал мимо — закрылось; потащил граф, чтобы рассмотреть, — не закрылось (как у настроек)
  useEffect(() => {
    if (!open) return;
    let from: { x: number; y: number } | null = null;
    const inside = (e: Event) => !!panel.current && e.target instanceof Node && panel.current.contains(e.target);
    const onDown = (e: PointerEvent) => {
      from = inside(e) ? null : { x: e.clientX, y: e.clientY };
    };
    const onClick = (e: MouseEvent) => {
      if (inside(e) || (e.target as HTMLElement | null)?.closest?.('[data-view-toggle]')) return;
      if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > 6) return;
      close();
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('click', onClick, true);
    };
  }, [open]);

  // вырастает из прямоугольника правой группы шапки, закрываясь — сворачивается в неё обратно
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
  if (!shown) return null;

  const toggleStatus = (st: Status[]) => {
    const on = st.every((x) => statuses.includes(x));
    set({ statuses: on ? statuses.filter((x) => !st.includes(x)) : [...new Set([...statuses, ...st])] });
  };
  const toggleCat = (id: string) => set({ cats: cats.includes(id) ? cats.filter((x) => x !== id) : [...cats, id] });

  return (
    <section ref={panel} className={`set-panel view-panel glass${open ? '' : ' is-closing'}`} style={{ ['--from-w' as string]: `${fromW}px` }} role="dialog" aria-label={t('Вид', 'View')}>
      <header>
        <h2>{t('Вид', 'View')}</h2>
        <button className="tool sheet-close" onClick={close} title="Esc" aria-label={t('Закрыть', 'Close')}>
          <Icon name="close" />
        </button>
      </header>
      {/* тот же язык, что у настроек (решение 276): подписи разделов и карточки */}
      <div className="sgrp">
        <div className="sgrp-title">{t('Показывать', 'Show')}</div>
        <div className="sgrp-card vp-card">
          <div className="vp-chips">
            {STATUS_CHIPS.map((c) => {
              const on = c.st.every((x) => statuses.includes(x));
              return (
                <button key={c.key} className={on ? 'on' : ''} onClick={() => toggleStatus(c.st)}>
                  {lang === 'ru' ? c.ru : c.en}
                </button>
              );
            })}
          </div>
          {groups.length > 1 && (
            <div className="vp-chips">
              {groups.map((g) => (
                <button key={g.id} className={`hue${cats.includes(g.id) ? ' on' : ''}`} style={{ ['--h' as string]: g.hue }} onClick={() => toggleCat(g.id)}>
                  <i className="dot" />
                  {(lang === 'en' ? g.titleEn : g.title) ?? g.title}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      <div className="sgrp">
        <div className="sgrp-card">
          <button className={`sr sr-switch${showLater ? ' on' : ''}`} role="switch" aria-checked={showLater} onClick={() => set({ showLater: !showLater })} disabled={!later && !showLater}>
            <span className="sr-text">
              <span className="sr-label">{t('Отложенные — бледными', 'Snoozed — faded')}</span>
              <span className="sr-hint">{later ? t(`на графе: ${later}`, `on the graph: ${later}`) : t('сейчас нет отложенных', 'nothing snoozed now')}</span>
            </span>
            <i className="vp-switch" />
          </button>
          <div className="sr sr-seg">
            <span className="sr-label">{t('Плотность', 'Density')}</span>
            <div className="sr-segs" role="radiogroup">
              {(['airy', 'normal', 'dense'] as const).map((d) => (
                <button key={d} role="radio" aria-checked={density === d} className={density === d ? 'on' : ''} onClick={() => void actions.settings({ density: d })}>
                  {{ airy: t('Реже', 'Airy'), normal: t('Обычно', 'Normal'), dense: t('Плотнее', 'Dense') }[d]}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
      {active && (
        <button className="vp-reset" onClick={() => set({ statuses: [], cats: [], showLater: false })}>
          {t('Показать всё как было', 'Show everything')}
        </button>
      )}
    </section>
  );
}
