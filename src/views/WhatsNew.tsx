import { useEffect, useMemo, useRef, useState } from 'react';
import { showVersion } from '../lib';
import { AnimatePresence, motion } from 'motion/react';
import { useStore, useT } from '../store';
import { Icon } from '../ui/Icon';
import { Persona } from '../ui/Persona';
import { loadText, PlayFrame } from '../ui/PlayFrame';
import { Thanks } from './Thanks';
import notes from '../../docs/whats-new.json';
import './whatsnew.css';

/* Окно «Что нового»: заметки о версиях программы, от новой к старой. Заметки пишутся перед каждым выпуском
   в docs/whats-new.json простыми словами; экран показывает те, что новее последней закрытой (seenVersion).
   У пункта может быть живой пример — сценка кодом (`play`): маленький экран в миниатюре, который сам показывает, что изменилось,
   и который можно потрогать. Сценки лежат в public/whats-new/ и едут вместе с программой; общая часть сценок — kit.html. */

export type WhatsNewItem = { title: string; text: string; icon?: string; play?: string };

const SCENES = `${import.meta.env.BASE_URL}whats-new/`;

/** Общая часть сценок: пока грузится — undefined, не загрузилась — null (тогда пункты показываются текстом). */
function useKit() {
  const [kit, setKit] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let stale = false;
    void loadText(`${SCENES}kit.html`).then((t) => !stale && setKit(t));
    return () => {
      stale = true;
    };
  }, []);
  return kit;
}
export type WhatsNewEntry = { version: number; date?: string; items: WhatsNewItem[] };

/** Все заметки, от новой версии к старой. Битая запись пропускается, а не роняет экран. */
export const NOTES: WhatsNewEntry[] = (Array.isArray(notes) ? (notes as unknown[]) : [])
  .filter((e): e is WhatsNewEntry => !!e && typeof e === 'object' && Number.isInteger((e as WhatsNewEntry).version) && Array.isArray((e as WhatsNewEntry).items))
  .sort((a, b) => b.version - a.version);

/** Что показать при входе: версии новее увиденной и не новее той, что стоит. Пусто — окна нет. */
export function unseenNotes(version: number | undefined, seen: number | undefined, from: number | undefined): WhatsNewEntry[] {
  const top = version || NOTES[0]?.version || 0;
  const after = seen ?? from ?? 0;
  return NOTES.filter((e) => e.version > after && e.version <= top);
}

/** Кнопка «Что нового» в настройках шлёт это событие: окно открывается с тремя последними версиями. */
export const WHATS_NEW_EVENT = 'ekran:whatsnew';

// цвета значков — по кругу оттенков пузырей, без жёлтого
const HUES = [265, 200, 330, 160, 20, 295];

export function WhatsNew({ list, from, onClose }: { list: WhatsNewEntry[]; from: number | null; onClose: () => void }) {
  const t = useT();
  const lang = useStore((s) => s.settings.lang);
  const shot = useStore((s) => s.shot);
  const kit = useKit();
  const to = list[0]?.version ?? 0;
  const day = (iso?: string) => {
    if (!iso) return '';
    const d = new Date(`${iso}T12:00:00`);
    return Number.isNaN(+d) ? iso : d.toLocaleDateString(lang === 'en' ? 'en-GB' : 'ru-RU', { day: 'numeric', month: 'long' });
  };
  // Пункты листаются по одному, как «Что нового» в больших программах: крупная живая сценка, над ней название, под ней — как пользоваться.
  const slides = useMemo(() => list.flatMap((e) => e.items.map((it, i) => ({ e, it, i }))), [list]);
  const [at, setAt] = useState(0);
  // окно открылось само после обновления — сначала поздравление и спасибо; из настроек — сразу пункты
  const [thanks, setThanks] = useState(from != null && slides.length > 0);
  const [dir, setDir] = useState(1);
  const n = slides.length;
  const cur = slides[Math.min(at, n - 1)];
  const go = (k: number) => {
    if (k < 0 || k >= n) return;
    setDir(k > at ? 1 : -1);
    setAt(k);
  };
  const next = () => (thanks ? setThanks(false) : at < n - 1 ? go(at + 1) : onClose());
  const prev = () => (thanks ? undefined : go(at - 1));
  const nav = useRef({ next, prev, onClose });
  nav.current = { next, prev, onClose };

  // Окно лежит поверх графа: стрелки листают, Enter — дальше, Esc закрывает; остальные клавиши до графа не доходят.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      e.stopImmediatePropagation();
      const k = { Escape: () => nav.current.onClose(), Enter: () => nav.current.next(), ArrowRight: () => nav.current.next(), ArrowLeft: () => nav.current.prev() }[e.key];
      if (k) {
        e.preventDefault();
        k();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const live = !!cur?.it.play && kit !== null;
  return (
    <>
      <motion.div className="sheet-scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} />
      <div className="sheet-wrap">
        <motion.section
          className="morning glass wn wn-live"
          initial={shot ? false : { opacity: 0, y: 30, scale: 0.94 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, scale: 0.95, y: 10, transition: { duration: 0.16 } }}
          transition={{ type: 'spring', stiffness: 260, damping: 26 }}
          role="dialog"
          aria-label={t('Что нового', "What's new")}
        >
          <header className="wn-head">
            <Persona mood="done" size={40} still={shot} />
            <div>
              <h1>{t('Что нового', "What's new")}</h1>
              <p>{from != null && from < to ? t(`версия ${showVersion(from)} → ${showVersion(to)}`, `version ${showVersion(from)} → ${showVersion(to)}`) : t('последние версии', 'recent versions')}</p>
            </div>
          </header>
          {thanks ? (
            <div className="wn-stage">
              <Thanks version={to} sinceDate={NOTES.find((e) => e.version === from)?.date} onNext={() => setThanks(false)} />
            </div>
          ) : cur ? (
            <div className="wn-stage">
              <AnimatePresence initial={false} mode="popLayout" custom={dir}>
                <motion.article
                  key={`${cur.e.version}-${cur.i}`}
                  className="wn-slide hue"
                  style={{ ['--h' as string]: HUES[cur.i % HUES.length] }}
                  custom={dir}
                  initial={shot ? false : { opacity: 0, x: dir * 60 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: dir * -60, transition: { duration: 0.18 } }}
                  transition={{ type: 'spring', stiffness: 300, damping: 32 }}
                >
                  <div className="wn-meta">
                    <span>
                      {t(`Версия ${showVersion(cur.e.version)}`, `Version ${showVersion(cur.e.version)}`)}, {day(cur.e.date)}
                    </span>
                    <span>
                      {at + 1} / {n}
                    </span>
                  </div>
                  <h2>{cur.it.title}</h2>
                  {live ? (
                    kit ? (
                      <PlayFrame url={SCENES + cur.it.play} head={kit} title={cur.it.title} height={340} className="wn-play" missing={t('Пример не открылся', 'The example did not open')} />
                    ) : (
                      <div className="wn-play" aria-hidden />
                    )
                  ) : (
                    <div className="wn-play wn-noplay">
                      <span className="wn-ic">
                        <Icon name={cur.it.icon ?? 'spark'} size={34} />
                      </span>
                    </div>
                  )}
                  <p className="wn-how">
                    <span className="wn-ic">
                      <Icon name={cur.it.icon ?? 'spark'} size={15} />
                    </span>
                    <span>{cur.it.text}</span>
                  </p>
                </motion.article>
              </AnimatePresence>
            </div>
          ) : null}
          <div className="wn-nav" hidden={thanks}>
            <button className="btn ghost" onClick={() => go(at - 1)} disabled={at === 0} aria-label={t('Назад', 'Back')}>
              <Icon name="left" size={18} />
            </button>
            <div className="wn-dots">
              {slides.map((sl, k) => (
                <button key={k} className={k === at ? 'on' : sl.i === 0 && k ? 'ver' : ''} onClick={() => go(k)} aria-label={`${k + 1}`} title={sl.it.title} />
              ))}
            </div>
            <button className="btn ghost" onClick={() => go(at + 1)} disabled={at >= n - 1} aria-label={t('Дальше', 'Next')}>
              <Icon name="right" size={18} />
            </button>
            <button className="btn primary" onClick={next}>
              {at < n - 1 ? t('Дальше', 'Next') : t('Понятно', 'Got it')}
            </button>
          </div>
        </motion.section>
      </div>
    </>
  );
}
