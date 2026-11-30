import { useEffect, useRef } from 'react';
import { useStore, useT } from '../store';
import './permbanner.css';

/**
 * Чат Claude ждёт твоего разрешения (perm-notice): плашка наверху Экрана и тихий звук. Ответ — только в окне Claude
 * (это защита: нажать «Разрешить» за тебя Экран не может). Ответил — плашка уходит сама.
 */
export function PermBanner() {
  const t = useT();
  const perm = useStore((s) => s.data.perm);
  const rang = useRef('');
  useEffect(() => {
    if (!perm?.at || rang.current === perm.at) return;
    rang.current = perm.at;
    try {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new Ctx();
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.setValueAtTime(880, ctx.currentTime);
      o.frequency.exponentialRampToValueAtTime(660, ctx.currentTime + 0.25);
      g.gain.setValueAtTime(0.0001, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.06, ctx.currentTime + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.5);
      o.connect(g).connect(ctx.destination);
      o.start();
      o.stop(ctx.currentTime + 0.55);
    } catch {
      /* звука нет — останется плашка */
    }
  }, [perm?.at]);
  if (!perm) return null;
  return (
    <div className="permban glass" role="alert">
      <span className="permban-ic">!</span>
      <b>{t('Claude ждёт твоего разрешения', 'Claude is waiting for your permission')}</b>
      <em>{t('— ответь в окне Claude', '— answer in the Claude window')}</em>
    </div>
  );
}
