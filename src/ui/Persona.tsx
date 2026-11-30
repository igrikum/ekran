import { useEffect, useState } from 'react';
import './persona.css';

export type Mood = 'idle' | 'thinking' | 'working' | 'done' | 'waiting' | 'problem';

const TINT: Record<Mood, [string, string, string]> = {
  //            свет сверху, тело, глубина
  idle: ['#aab8ff', '#6d7df0', '#3b3fb8'],
  thinking: ['#c6b2ff', '#8c6cf2', '#4a34b4'],
  working: ['#9cc7ff', '#4f8cf5', '#2a49c0'],
  done: ['#a4ecc6', '#3fc38c', '#1d8a66'],
  waiting: ['#ffdf9e', '#f5a83a', '#c46a12'],
  problem: ['#ffb9a8', '#f0694f', '#b3322a'],
};

/**
 * Блик — «мордочка» экрана. Капля тёмного цветного стекла, а глаза у неё — два блика света.
 * Состояние читается по форме бликов и движению, цвет лишь поддерживает.
 */
export function Persona({ mood = 'idle', size = 44, still = false }: { mood?: Mood; size?: number; still?: boolean }) {
  const [blink, setBlink] = useState(false);
  useEffect(() => {
    if (still) return;
    let t: number;
    const loop = () => {
      t = window.setTimeout(() => {
        setBlink(true);
        window.setTimeout(() => setBlink(false), 130);
        loop();
      }, 2600 + Math.random() * 3200);
    };
    loop();
    return () => clearTimeout(t);
  }, [still]);

  const [hi, mid, lo] = TINT[mood];
  const id = `p-${mood}`;
  return (
    <span className={`persona persona-${mood}${still ? ' persona-still' : ''}${blink ? ' persona-blink' : ''}`} style={{ width: size, height: size }} role="img" aria-label="Блик">
      <svg viewBox="0 0 64 64" width={size} height={size}>
        <defs>
          <radialGradient id={`${id}-body`} cx="38%" cy="26%" r="80%">
            <stop offset="0" stopColor={hi} />
            <stop offset="0.48" stopColor={mid} />
            <stop offset="1" stopColor={lo} />
          </radialGradient>
          <radialGradient id={`${id}-rim`} cx="50%" cy="100%" r="62%">
            <stop offset="0" stopColor="#fff" stopOpacity="0.55" />
            <stop offset="1" stopColor="#fff" stopOpacity="0" />
          </radialGradient>
          <linearGradient id={`${id}-top`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#fff" stopOpacity="0.75" />
            <stop offset="1" stopColor="#fff" stopOpacity="0" />
          </linearGradient>
        </defs>
        <ellipse className="persona-shadow" cx="32" cy="59.500" rx="15" ry="2.600" fill={lo} opacity="0.22" />
        <g className="persona-ring">
          <circle cx="32" cy="32" r="29.500" fill="none" stroke={mid} strokeWidth="1.600" strokeLinecap="round" strokeDasharray="34 152" opacity="0.7" />
        </g>
        <g className="persona-body">
          {/* капля, лежащая на поверхности: чуть шире книзу */}
          <path d="M32 7.500c11.200 0 21.500 9.300 22.300 23.200.800 14.200-8.800 25.300-22.300 25.300S8.900 44.900 9.700 30.700C10.500 16.800 20.800 7.500 32 7.500z" fill={`url(#${id}-body)`} />
          <path d="M32 7.500c11.200 0 21.500 9.300 22.300 23.200.800 14.200-8.800 25.300-22.300 25.300S8.900 44.900 9.700 30.700C10.500 16.800 20.800 7.500 32 7.500z" fill={`url(#${id}-rim)`} />
          <path d="M32 10c8.500 0 16 5.600 18.600 14.200-4.200-3.900-10.700-6.200-18.600-6.200s-14.400 2.300-18.600 6.200C16 15.600 23.500 10 32 10z" fill={`url(#${id}-top)`} opacity="0.55" />
          <g className="persona-eyes">
            <rect className="persona-eye persona-eye-l" x="20.800" y="27.500" width="6.400" height="10" rx="3.200" fill="#fff" />
            <rect className="persona-eye persona-eye-r" x="36.800" y="27.500" width="6.400" height="10" rx="3.200" fill="#fff" />
            <path className="persona-smile persona-smile-l" d="M20.500 34.500q3.500-5.500 7 0" fill="none" stroke="#fff" strokeWidth="2.800" strokeLinecap="round" />
            <path className="persona-smile persona-smile-r" d="M36.500 34.500q3.500-5.500 7 0" fill="none" stroke="#fff" strokeWidth="2.800" strokeLinecap="round" />
          </g>
          <g className="persona-dots" fill={mid}>
            <circle cx="46" cy="14" r="1.900" />
            <circle cx="51.500" cy="9" r="1.300" />
          </g>
        </g>
      </svg>
    </span>
  );
}
