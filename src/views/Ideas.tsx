import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence } from 'motion/react';
import { actions, get, useStore, useT } from '../store';
import { IDEA_HUE, agoShort, groupId, groupsOf, ideaStale, media, plural } from '../lib';
import type { Block, Bubble, Report } from '../types';
import { Art } from '../report/blocks';
import { isVideoSrc } from '../report/CompareBoard';
import { Sort } from './Sort';
import { Win } from '../ui/Win';
import { Icon } from '../ui/Icon';
import { PlayFrame } from '../ui/PlayFrame';
import { dry, menuAt, say } from './taskBits';
import './ideas.css';

/**
 * Идеи — своя страница (решение 295): стена карточек, у каждой — её сценка из отчёта.
 * Идея — не задача: у неё нет хода и статуса, есть картинка «как это будет» и решение «берём / убрать».
 * Поэтому не строки и не колонки, а карточки с картинкой, свежие сверху. Открывается лампочкой в строке внизу (K).
 */
/**
 * Сценка карточки рисуется, когда карточка подъезжает к окну (ревизия 02.12.2026): раньше при открытии окна
 * разом запускались все рисунки и живые сценки. Нарисованная остаётся — листать назад не мигает.
 */
/**
 * Своей сценки у идеи ещё нет — на карточке её настоящий пузырь с графа: то же стекло, цвет группы, название.
 * Раньше здесь было пустое пятно, и у проектов, где чат не знал про сценку к идее, вся страница была из пятен
 * (пузырь idea-pics, 13.12.2026: «в идеях рисунки не создаются, когда пузырь становится идеей»).
 */
function IdeaBall({ title, hue }: { title: string; hue: number }) {
  return (
    <div className="idea-ball-wrap">
      <div className="bubble hue idea-ball" style={{ ['--h' as string]: hue, ['--r' as string]: 62 }}>
        <div className="bubble-body">
          <span className="bubble-glass" />
          <span className="bubble-title">{title}</span>
        </div>
      </div>
    </div>
  );
}

/**
 * Своего рисунка нет, а в отчёте задачи есть картинка, видео или «было/стало» — на карточке идеи они (жалоба 13.12:
 * «задача, ставшая идеей, теряет рисунок»; logic-audit-4). Раньше карточка видела только art и play и показывала пузырь.
 */
type Pic = { src: string; video: boolean; poster?: string };
function ideaPicOf(r?: Report): Pic | undefined {
  for (const x of r?.blocks ?? []) {
    if ((x.type === 'gallery' || x.type === 'pano') && x.items?.length) return { src: x.items[0].src, video: isVideoSrc(x.items[0].src) };
    if (x.type === 'video' && x.src) return { src: x.src, video: true, poster: x.poster };
    if (x.type === 'compare') {
      const it = x.after ?? x.items?.[0] ?? x.before;
      if (it) return { src: it.src, video: isVideoSrc(it.src) };
    }
  }
  return undefined;
}

function Scene({ scene, pic, title, hue }: { scene: Extract<Block, { type: 'art' | 'play' }> | undefined; pic?: Pic; title: string; hue: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    const el = box.current;
    if (seen || !el || (!scene && !pic)) return;
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setSeen(true), { rootMargin: '400px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [seen, scene, pic]);
  if (!scene && !pic) return <IdeaBall title={title} hue={hue} />;
  if (!seen) return <div className="idea-blank" ref={box} />;
  if (!scene && pic)
    return pic.video ? (
      <video className="idea-pic" src={media(pic.src)} poster={pic.poster ? media(pic.poster) : undefined} muted playsInline preload="metadata" />
    ) : (
      <img className="idea-pic" src={media(pic.src)} alt="" loading="lazy" />
    );
  if (!scene) return null;
  return scene.type === 'art' ? (
    <div className="idea-zoom">
      <Art b={scene} />
    </div>
  ) : (
    <div className="idea-zoom is-play">
      <PlayFrame url={media(scene.src)} title={scene.caption || title} height={scene.height ?? 340} className="idea-play" missing="" />
    </div>
  );
}

export function IdeasView() {
  const t = useT();
  const lang = useStore((s) => s.settings.lang);
  const graph = useStore((s) => s.data.graph)!;
  const reports = useStore((s) => s.data.reports);

  const ideas = useMemo(
    () => graph.bubbles.filter((b) => b.status === 'idea' && !b.archived).sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt)),
    [graph],
  );
  const [sorting, setSorting] = useState<string[] | null>(null);
  // сценки нарисованы под ширину отчёта (~560 точек): на карточке уменьшаем их ровно под её ширину
  const wall = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = wall.current;
    if (!el) return;
    const fit = () => {
      const card = el.querySelector<HTMLElement>('.idea-scene');
      if (card) el.style.setProperty('--z', String(Math.min(1, card.clientWidth / 560)));
    };
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    fit();
    return () => ro.disconnect();
  }, [ideas.length]);
  const startSort = () => setSorting(ideas.map((b) => b.id));

  // R — разобрать по одной
  useEffect(() => {
    if (!ideas.length || sorting) return;
    const onKey = (e: KeyboardEvent) => {
      const s = get();
      const el = e.target as HTMLElement | null;
      if (e.metaKey || e.ctrlKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(el?.tagName ?? '') || el?.isContentEditable) return;
      if (s.open || s.spotlight || s.settingsOpen || s.help || s.morning !== 'off' || s.menu) return;
      if (e.key.toLowerCase() !== 'r' && e.key.toLowerCase() !== 'к') return;
      e.preventDefault();
      setSorting(ideas.map((b) => b.id));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // сценка идеи — рисунок (art) или живая мини-сценка (play), как в разборе по одной
  const sceneOf = (b: Bubble) =>
    reports[b.id]?.blocks.find((x): x is Extract<Block, { type: 'art' | 'play' }> => x.type === 'art' || (x.type === 'play' && !x.src.startsWith('app:')));

  // цвет пузыря на карточке — цвет его группы на графе
  const hues = useMemo(() => new Map(groupsOf(graph).map((c) => [c.id, c.hue])), [graph]);
  const hueOf = (b: Bubble) => hues.get(groupId(graph, b)) ?? 265;

  const close = () => actions.toggleIdeas();
  return (
    // окно из строки внизу — то же, что у Входящих и Галереи (решение 297)
    <Win
      label={t('Идеи', 'Ideas')}
      title={t('Идеи', 'Ideas')}
      count={ideas.length > 0 ? (lang === 'ru' ? `${ideas.length} ${plural(ideas.length, 'идея', 'идеи', 'идей')}` : `${ideas.length} idea${ideas.length === 1 ? '' : 's'}`) : undefined}
      tools={
        ideas.length > 1 && (
          <button className="win-btn" onClick={startSort} title={t('Разобрать по одной — клавиша R', 'Sort one by one — key R')}>
            <Icon name="cards" size={15} />
            <span>{t('Разобрать по одной', 'Sort one by one')}</span>
          </button>
        )
      }
      onClose={close}
      className="win-ideas"
    >
      <div className="pics-body" tabIndex={-1}>
        {ideas.length === 0 && <p className="pics-empty">{t('Идей пока нет. Скажи «запиши как идею» — и она появится здесь.', 'No ideas yet. Say “note it as an idea” and it will appear here.')}</p>}
        <div className="ideas-wall" ref={wall}>
          {ideas.map((b) => {
            const scene = sceneOf(b);
            const old = ideaStale(b);
            return (
              <article key={b.id} className={`idea-card${old ? ' is-old' : ''}`} data-qa={b.id} style={{ ['--h' as string]: IDEA_HUE }} onClick={() => actions.openBubble(b.id)} onContextMenu={menuAt(b.id)}>
                <div className="idea-scene" aria-hidden>
                  <Scene scene={scene} pic={scene ? undefined : ideaPicOf(reports[b.id])} title={b.title} hue={hueOf(b)} />
                </div>
                <div className="idea-body">
                  <h3>{b.title}</h3>
                  {b.summary && <p>{b.summary}</p>}
                  <footer>
                    <span className="idea-age">{old ? t('давно не трогали', 'untouched for a while') : agoShort(+new Date(b.updatedAt), lang)}</span>
                    <span className="idea-acts" onClick={(e) => e.stopPropagation()}>
                      <button className="idea-drop" onClick={() => (dry() ? say(t('Только показ', 'Preview only')) : void actions.archive(b.id))} title={t('Убрать: идея уйдёт на Изнанку', 'Drop: moves to the Underside')}>
                        {t('Убрать', 'Drop')}
                      </button>
                      <button className="idea-take" onClick={() => (dry() ? say(t('Только показ', 'Preview only')) : void actions.status(b.id, 'new', 'Взято из идей'))} title={t('Берём: идея станет задачей на графе', 'Take it: the idea becomes a task on the graph')}>
                        {t('Берём', 'Take')}
                      </button>
                    </span>
                  </footer>
                </div>
              </article>
            );
          })}
        </div>
        {ideas.length > 0 && (
          <p className="ideas-foot">
            {t('Нетронутые 14 дней бледнеют, 30 дней — уходят на Изнанку сами.', 'Untouched for 14 days they fade, after 30 they go to the Underside by themselves.')}
          </p>
        )}
      </div>
      {createPortal(<AnimatePresence>{sorting && <Sort ids={sorting} onClose={() => setSorting(null)} />}</AnimatePresence>, document.querySelector('.app') ?? document.body)}
    </Win>
  );
}
