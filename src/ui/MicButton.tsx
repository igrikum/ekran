import { appendDraft } from '../draft';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'motion/react';
import { actions, get, set, track, useStore, useT } from '../store';
import { Icon } from './Icon';
import './mic.css';

/**
 * Кнопка микрофона в поле сообщения. Сама выбирает лучший способ из того, что есть в этой среде:
 *  0) на Mac — системная диктовка, как клавиша микрофона на клавиатуре: текст печатает сама macOS прямо в поле;
 *  1) Whisper на этом компьютере: пишет страница (если ей дают микрофон) или сам экран через ffmpeg (панель рядом с чатом Claude);
 *  2) распознавание браузера (звук уходит в Google / Apple);
 *  3) ничего нет — нажатие открывает меню с вариантами.
 * Правый клик — меню вариантов этой среды. Распознанный текст встаёт в поле; отправляет человек сам.
 */

type VoiceInfo = {
  platform: string;
  whisper: boolean;
  ffmpeg: boolean;
  model: { name: string; size: number } | null;
  serverMic: boolean;
  /** Mac: языки системной диктовки (null — узнать не удалось) и раскладка; layoutRu — стандартная русская раскладка Apple. */
  dictation?: { langs: string[] | null; layout: string | null; layoutRu: boolean };
  rec: { seconds: number } | null;
  download: { got: number; total: number; error?: string; done?: boolean } | null;
  offer: { name: string; size: number; host: string; dir: string };
};

const MAX = 300; // секунд записи
let info: VoiceInfo | null = null;
/** Странице не дали микрофон (панель рядом с чатом Claude, запрет в браузере) — дальше сразу пишем через экран. */
let pageMicDenied = false;
/** Почему не включилась диктовка Mac в прошлый раз — меню говорит об этом под её пунктом. */
let dictateErr = '';
const subs = new Set<() => void>();
async function refresh() {
  try {
    const r = await fetch(`/api/voice?lang=${get().settings.lang}`, { cache: 'no-store' });
    if (r.ok) info = (await r.json()) as VoiceInfo;
  } catch {
    /* экран недоступен — оставим прежнее */
  }
  subs.forEach((f) => f());
}

type SR = { lang: string; continuous: boolean; interimResults: boolean; start(): void; stop(): void; abort(): void; onresult: ((e: any) => void) | null; onerror: ((e: any) => void) | null; onend: (() => void) | null };
const SpeechRec = (): (new () => SR) | null => ((window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition ?? null) as any;
const pageMicPossible = () => !pageMicDenied && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';
const isMac = () => /Mac/i.test(navigator.platform || navigator.userAgent);
const isWin = () => /Win/i.test(navigator.platform || navigator.userAgent);
/** Куда браузер отправляет звук для распознавания. */
const browserCloud = (lang: 'ru' | 'en') => {
  const ua = navigator.userAgent;
  if (/Edg\//.test(ua)) return 'Microsoft';
  if (/Chrome\//.test(ua)) return 'Google';
  if (/Safari\//.test(ua)) return 'Apple';
  return lang === 'ru' ? 'сервер браузера' : "the browser's server";
};
const mb = (n: number) => Math.round(n / 1e6);
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
/** Плашка; если причина в разрешении macOS — с кнопкой, которая открывает нужный раздел настроек (только открывает окно). */
const tr = (lang: 'ru' | 'en', ru: string, en: string) => (lang === 'ru' ? ru : en);
const say = (text: string, fix?: string) =>
  set((s) => ({
    toast: {
      text,
      undo: false,
      n: (s.toast?.n ?? 0) + 1,
      // и текст (его присылает сервер на языке экрана), и кнопка — на одном языке, языке экрана
      ...(fix ? { action: { label: tr(s.settings.lang, 'Открыть настройки', 'Open Settings'), run: () => void fetch('/api/voice/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pane: fix, lang: s.settings.lang }) }) } } : {}),
    },
  }));

/**
 * Язык, на котором человек говорит, — по его собственным словам: сообщения в чат и комментарии на экране
 * (последние 40). Интерфейс может быть английским, а говорит он по-русски — распознавать надо по-русски.
 */
let langMemo: { key: unknown; v: 'ru' | 'en' | null } = { key: null, v: null };
function spokenLang(): 'ru' | 'en' | null {
  const d = get().data;
  if (langMemo.key === d) return langMemo.v;
  const said = [...d.messages.map((m) => ({ at: m.at, text: m.text })), ...d.comments.filter((c) => c.author === 'user').map((c) => ({ at: c.at, text: c.text }))]
    .sort((a, b) => String(b.at).localeCompare(String(a.at)))
    .slice(0, 40)
    .map((x) => String(x.text ?? ''))
    .join(' ');
  const cyr = (said.match(/[а-яё]/gi) ?? []).length;
  const lat = (said.match(/[a-z]/gi) ?? []).length;
  const v = cyr >= 20 && cyr >= lat * 0.5 ? 'ru' : lat >= 20 && cyr < lat * 0.1 ? 'en' : null;
  langMemo = { key: d, v };
  return v;
}
/** Язык распознавания: выбранный в меню или язык разговора; null — непонятно (Whisper тогда определит сам). */
function speechOf(pref: 'auto' | 'ru' | 'en'): 'ru' | 'en' | null {
  return pref === 'auto' ? spokenLang() : pref;
}

type Method = 'dictation' | 'whisper' | 'browser';
function usable(i: VoiceInfo | null) {
  const whisperReady = !!i && i.whisper && !!i.model && i.ffmpeg;
  return { dictation: i?.platform === 'darwin', whisper: whisperReady && (pageMicPossible() || i!.serverMic), browser: !!SpeechRec() };
}
/**
 * Услышит ли системная диктовка язык экрана. true — да; false — нет (языка нет среди языков диктовки, или их несколько,
 * а язык выбирается по раскладке, которая у человека своя); null — узнать не удалось.
 */
function dictationHears(i: VoiceInfo | null, lang: 'ru' | 'en' | null): boolean | null {
  const d = i?.dictation;
  if (!d?.langs || !lang) return null;
  const mine = d.langs.filter((l) => l.toLowerCase().startsWith(lang));
  if (!mine.length) return false;
  if (mine.length === d.langs.length) return true;
  // несколько языков: macOS берёт язык по раскладке
  return lang === 'ru' ? d.layoutRu : !d.layoutRu;
}
function pick(pref: 'auto' | Method, i: VoiceInfo | null, lang: 'ru' | 'en' | null): Method | null {
  const u = usable(i);
  if (pref !== 'auto') return u[pref] ? pref : null;
  // диктовка Mac — как клавиша микрофона; но если она не поймёт язык экрана, а Whisper есть, первым берём Whisper
  if (u.dictation && !(dictationHears(i, lang) === false && u.whisper)) return 'dictation';
  return u.whisper ? 'whisper' : u.dictation ? 'dictation' : u.browser ? 'browser' : null;
}

/** Короткий звук начала и конца записи (пользователь, 01.12.2026: «я не услышал звук — он выключился или нет?»). */
function beep(up: boolean) {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(up ? 660 : 880, ctx.currentTime);
    o.frequency.exponentialRampToValueAtTime(up ? 880 : 600, ctx.currentTime + 0.12);
    g.gain.setValueAtTime(0.0001, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.05, ctx.currentTime + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.18);
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + 0.2);
  } catch {
    /* звука нет — останется значок */
  }
}

export function MicButton({ onText, field, noTip, keep }: { onText: (text: string) => void; field?: () => HTMLTextAreaElement | HTMLInputElement | null; /** без всплывающей подписи: рядом уже есть своя подсказка (меню «Напомнить») */ noTip?: boolean; /** черновик поля: если поле закрыли во время записи, запись доходит до конца и текст ложится туда */ keep?: string }) {
  const t = useT();
  const lang = useStore((s) => s.settings.lang);
  const pref = useStore((s) => s.settings.voice);
  const speech = speechOf(useStore((s) => s.settings.voiceLang));
  useStore((s) => s.data); // язык разговора меняется вместе с данными
  const [, rerender] = useState(0);
  const [phase, setPhase] = useState<'idle' | 'wait' | 'rec' | 'busy'>('idle');
  const [secs, setSecs] = useState(0);
  const [menu, setMenu] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  // всё, что нужно, чтобы остановить или отменить идущую запись
  const live = useRef<{ how: 'page' | 'server' | 'browser' | 'dictation'; started: number; stop: () => void; cancel: () => void } | null>(null);
  const textCb = useRef(onText);
  textCb.current = onText;

  useEffect(() => {
    const f = () => rerender((n) => n + 1);
    subs.add(f);
    if (!info) void refresh();
    return () => {
      subs.delete(f);
    };
  }, []);
  // идёт скачивание модели — раз в секунду сверяемся, сколько пришло
  const downloading = !!info?.download && !info.download.error && !info.download.done;
  useEffect(() => {
    if (!downloading) return;
    const id = window.setInterval(async () => {
      await refresh();
      if (info?.download?.done) say(lang === 'ru' ? 'Модель скачана — Whisper готов' : 'Model downloaded — Whisper is ready');
    }, 1000);
    return () => clearInterval(id);
  }, [downloading, lang]);

  // время записи, остановка на пяти минутах, Esc — отмена
  useEffect(() => {
    if (phase !== 'rec') return;
    const id = window.setInterval(() => {
      const s = (Date.now() - (live.current?.started ?? Date.now())) / 1000;
      setSecs(s);
      if (s >= MAX) live.current?.stop();
    }, 250);
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // диктовке Mac Esc нужен самой (она так останавливается) — не перехватываем, только не даём закрыть отчёт
      if (live.current?.how !== 'dictation') e.preventDefault();
      e.stopImmediatePropagation();
      live.current?.cancel();
    };
    window.addEventListener('keydown', esc, true);
    return () => {
      clearInterval(id);
      window.removeEventListener('keydown', esc, true);
    };
  }, [phase]);
  // Поле закрыли во время записи (ушёл из пузыря, нажал мимо): у поля с черновиком запись не пропадает — она доходит
  // до конца, расшифровывается и ложится в черновик этого поля; вернулся — текст там. Без черновика — отменяется, как раньше.
  const keepRef = useRef(keep);
  keepRef.current = keep;
  const gone = useRef(false);
  useEffect(
    () => () => {
      if (!live.current) return;
      if (keepRef.current && live.current.how !== 'dictation') {
        gone.current = true;
        say(lang === 'ru' ? 'Дописываю сказанное — текст будет в поле этого пузыря' : 'Finishing the recording — the text will be in this bubble\'s box');
        live.current.stop();
      } else live.current.cancel();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const fail = (msg: string, fix?: string) => {
    live.current = null;
    setPhase('idle');
    say(msg, fix);
  };
  const got = (text: string) => {
    live.current = null;
    beep(false);
    if (gone.current && keepRef.current) {
      // поле уже закрыто: текст — в его черновик
      if (text.trim()) {
        appendDraft(keepRef.current, text.trim());
        say(lang === 'ru' ? 'Записал сказанное — текст в поле пузыря' : 'Saved what you said — the text is in the bubble\'s box');
      } else say(lang === 'ru' ? 'Слов не расслышал' : 'No words heard');
      return;
    }
    setPhase('idle');
    if (text.trim()) textCb.current(text.trim());
    else say(lang === 'ru' ? 'Слов не расслышал' : 'No words heard');
  };
  const begin = (how: 'page' | 'server' | 'browser' | 'dictation', stop: () => void, cancel: () => void) => {
    live.current = { how, started: Date.now(), stop, cancel };
    if (how !== 'dictation') beep(true);
    setSecs(0);
    setPhase('rec');
  };

  /** Запись на стороне экрана (ffmpeg): там, где странице не дают микрофон. */
  const serverRec = async () => {
    setPhase('wait');
    try {
      const r = await fetch('/api/voice/rec', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'start', lang }) }).then((x) => x.json());
      if (!r.ok) return fail(r.error, r.fix);
    } catch {
      return fail(t('Экран не ответил', 'The Screen did not answer'));
    }
    let done = false;
    begin(
      'server',
      async () => {
        if (done) return;
        done = true;
        setPhase('busy');
        try {
          const r = await fetch('/api/voice/rec', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'stop', lang, speech: speech ?? 'auto' }) }).then((x) => x.json());
          if (!r.ok) return fail(r.error, r.fix);
          got(r.text);
        } catch {
          fail(t('Экран не ответил', 'The Screen did not answer'));
        }
      },
      () => {
        if (done) return;
        done = true;
        void fetch('/api/voice/rec', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'cancel', lang }) });
        live.current = null;
        setPhase('idle');
      },
    );
  };

  /** Запись в странице и распознавание Whisper на этом компьютере. */
  const pageRec = async () => {
    setPhase('wait');
    let stream: MediaStream;
    let ask: Promise<MediaStream> | null = null;
    try {
      // уже запрещено — сразу пишем через экран; в панели рядом с чатом Claude ответа может не быть вовсе — ждём не больше 6 с
      const state = await navigator.permissions?.query({ name: 'microphone' as PermissionName }).then((p) => p.state).catch(() => null);
      if (state === 'denied') throw Object.assign(new Error('denied'), { name: 'NotAllowedError' });
      ask = navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
      stream = state === 'granted' ? await ask : await Promise.race([ask, new Promise<never>((_, no) => window.setTimeout(() => no(Object.assign(new Error('timeout'), { name: 'TimeoutError' })), 6_000))]);
    } catch (e) {
      const name = (e as Error).name;
      // браузер ответил после того, как мы перестали ждать, — микрофон сразу отпускаем
      if (name === 'TimeoutError') ask?.then((s) => s.getTracks().forEach((x) => x.stop())).catch(() => {});
      if (name === 'NotFoundError') return fail(t('Микрофон не найден', 'No microphone found'));
      pageMicDenied = true;
      if (info?.serverMic) return serverRec();
      return fail(t('Браузер не дал микрофон', 'The browser did not allow the microphone'));
    }
    const type = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find((m) => MediaRecorder.isTypeSupported?.(m));
    const rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    const parts: Blob[] = [];
    let canceled = false;
    rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
    rec.onstop = async () => {
      stream.getTracks().forEach((x) => x.stop());
      if (canceled) return;
      setPhase('busy');
      const blob = new Blob(parts, { type: rec.mimeType || type || 'audio/webm' });
      try {
        const r = await fetch(`/api/voice/transcribe?lang=${lang}&speech=${speech ?? 'auto'}`, { method: 'POST', headers: { 'content-type': (blob.type || 'audio/webm').split(';')[0] }, body: blob }).then((x) => x.json());
        if (!r.ok) return fail(r.error, r.fix);
        got(r.text);
      } catch {
        fail(t('Экран не ответил', 'The Screen did not answer'));
      }
    };
    rec.start(1000);
    begin(
      'page',
      () => rec.state !== 'inactive' && rec.stop(),
      () => {
        canceled = true;
        if (rec.state !== 'inactive') rec.stop();
        else stream.getTracks().forEach((x) => x.stop());
        live.current = null;
        setPhase('idle');
      },
    );
  };

  /** Распознавание браузера: звук уходит на его сервер (Google в Chrome, Apple в Safari). */
  const browserRec = () => {
    const Rec = SpeechRec();
    if (!Rec) return setMenu(true);
    const sr = new Rec();
    // язык речи, а не интерфейса: интерфейс английский, а говорит он по-русски
    sr.lang = speech === 'ru' ? 'ru-RU' : speech === 'en' ? 'en-US' : navigator.language || 'ru-RU';
    sr.continuous = true;
    sr.interimResults = false;
    let text = '';
    let err = '';
    let canceled = false;
    const started = Date.now();
    sr.onresult = (e: any) => {
      for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) text += ' ' + e.results[i][0].transcript;
    };
    sr.onerror = (e: any) => {
      err = e.error === 'not-allowed' || e.error === 'service-not-allowed' ? t('Браузер не дал микрофон', 'The browser did not allow the microphone') : e.error === 'network' ? t('Нет связи с сервером распознавания браузера', "No connection to the browser's speech server") : e.error === 'no-speech' ? '' : `${t('Распознавание браузера', 'Browser speech')}: ${e.error}`;
    };
    sr.onend = () => {
      if (canceled) return;
      track('voice', { x: 'browser', s: (Date.now() - started) / 1000 });
      if (err) return fail(err);
      got(text);
    };
    try {
      sr.start();
    } catch {
      return fail(t('Распознавание браузера не запустилось', 'Browser speech did not start'));
    }
    begin(
      'browser',
      () => {
        setPhase('busy');
        sr.stop();
      },
      () => {
        canceled = true;
        sr.abort();
        live.current = null;
        setPhase('idle');
      },
    );
  };

  /** Диктовка Mac: экран нажимает «Правка → Начать диктовку» в переднем приложении, курсор остаётся в поле. */
  const dictate = async () => {
    const el = field?.() ?? null;
    el?.focus();
    setPhase('wait');
    const call = () => fetch('/api/voice/dictate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ lang }) }).then((x) => x.json());
    try {
      const r = await call();
      dictateErr = r.ok ? '' : String(r.error);
      if (!r.ok) return fail(dictateErr, r.fix);
    } catch {
      return fail(t('Экран не ответил', 'The Screen did not answer'));
    }
    el?.focus();
    // диктовка пошла — кнопка показывает запись так же, как у других способов. Когда диктовка кончилась, macOS не сообщает:
    // считаем её законченной, когда поле теряет курсор или 30 с в него ничего не печатается
    let last = Date.now();
    let over = false;
    const onInput = () => (last = Date.now());
    const end = () => {
      if (over) return;
      over = true;
      clearInterval(quiet);
      el?.removeEventListener('input', onInput);
      el?.removeEventListener('blur', end);
      live.current = null;
      setPhase('idle');
    };
    const quiet = window.setInterval(() => Date.now() - last > 30_000 && end(), 1000);
    el?.addEventListener('input', onInput);
    el?.addEventListener('blur', end);
    begin(
      'dictation',
      () => {
        // второе нажатие — «Остановить диктовку» в том же меню
        void call().catch(() => {});
        end();
      },
      end,
    );
  };

  const press = () => {
    if (phase === 'rec') return live.current?.stop();
    if (phase !== 'idle') return;
    setMenu(false);
    const how = pick(pref, info, speech);
    if (!how) return setMenu(true);
    if (how === 'dictation') return void dictate();
    if (how === 'browser') return browserRec();
    if (pageMicPossible()) return void pageRec();
    void serverRec();
  };

  const how = pick(pref, info, speech);
  const dl = info?.download;
  const pct = dl && !dl.error && !dl.done && dl.total ? Math.min(100, (dl.got / dl.total) * 100) : null;
  const label =
    phase === 'rec' || phase === 'wait'
      ? live.current?.how === 'dictation'
        ? t('Остановить диктовку', 'Stop dictation')
        : t('Остановить и распознать (Esc — отменить)', 'Stop and transcribe (Esc cancels)')
      : phase === 'busy'
        ? t('Распознаю…', 'Transcribing…')
        : how
          ? how === 'dictation'
            ? t('Диктовка, как клавиша микрофона, правый клик — варианты', 'Dictation, like the mic key, right-click for options')
            : t('Сказать голосом, правый клик — варианты', 'Dictate, right-click for options')
          : t('Голосовой ввод: выбрать способ', 'Voice input: pick a way');
  return (
    <>
      <button
        ref={btn}
        type="button"
        // «жду микрофон» и «пишу» выглядят одинаково — пилюля с точкой и временем; иначе кнопка мигала разными видами
        className={`mic is-${phase === 'wait' ? 'rec' : phase}${how ? '' : ' none'}${pct != null ? ' loading' : ''}`}
        style={pct != null ? ({ '--p': `${pct}%` } as React.CSSProperties) : undefined}
        // курсор остаётся в поле: туда печатает диктовка и туда встаёт распознанный текст
        onMouseDown={(e) => e.preventDefault()}
        onClick={press}
        onContextMenu={(e) => {
          e.preventDefault();
          if (phase === 'idle') {
            void refresh();
            setMenu((v) => !v);
          }
        }}
        aria-label={label}
        title={noTip ? undefined : label}
      >
        {phase === 'rec' || phase === 'wait' ? (
          <>
            <i className="mic-dot" />
            <span className="mic-time">{clock(phase === 'wait' ? 0 : secs)}</span>
          </>
        ) : phase === 'busy' ? (
          <i className="mic-spin" />
        ) : (
          <Icon name="mic" size={17} />
        )}
      </button>
      {menu && btn.current && createPortal(<VoiceMenu anchor={btn.current} onClose={() => setMenu(false)} />, document.body)}
    </>
  );
}

function VoiceMenu({ anchor, onClose }: { anchor: HTMLElement; onClose: () => void }) {
  const t = useT();
  const lang = useStore((s) => s.settings.lang);
  const pref = useStore((s) => s.settings.voice);
  const voiceLang = useStore((s) => s.settings.voiceLang);
  useStore((s) => s.data);
  const spoken = spokenLang();
  const speech = speechOf(voiceLang);
  const [, rerender] = useState(0);
  const [ask, setAsk] = useState(false);
  const [copied, setCopied] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useEffect(() => {
    const f = () => rerender((n) => n + 1);
    subs.add(f);
    return () => {
      subs.delete(f);
    };
  }, []);
  // меню встаёт над кнопкой, правым краем к ней; не помещается сверху — под ней
  useLayoutEffect(() => {
    const a = anchor.getBoundingClientRect();
    // размеры без анимации появления (она уменьшает меню, и прямоугольник с экрана был бы меньше настоящего)
    const m = { width: ref.current!.offsetWidth, height: ref.current!.offsetHeight };
    const left = Math.max(10, Math.min(a.right - m.width, window.innerWidth - m.width - 10));
    const top = a.top - m.height - 8 >= 10 ? a.top - m.height - 8 : Math.min(a.bottom + 8, window.innerHeight - m.height - 10);
    setPos((p) => (p && Math.abs(p.left - left) < 1 && Math.abs(p.top - top) < 1 ? p : { left, top }));
  });
  useEffect(() => {
    const off = (e: PointerEvent) => {
      const el = e.target as HTMLElement;
      if (!el.closest('.vmenu') && !anchor.contains(el)) onClose();
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      onClose();
    };
    const timer = window.setTimeout(() => window.addEventListener('pointerdown', off), 0);
    window.addEventListener('keydown', esc, true);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pointerdown', off);
      window.removeEventListener('keydown', esc, true);
    };
  }, [anchor, onClose]);

  const i = info;
  const u = usable(i);
  const now = pick(pref, i, speech);
  const mac = i ? i.platform === 'darwin' : isMac();
  const win = i ? i.platform === 'win32' : isWin();
  const dl = i?.download;
  const dlLive = !!dl && !dl.error && !dl.done;
  const choose = (v: 'auto' | Method) => {
    void actions.settings({ voice: v });
    onClose();
  };
  const copy = async (cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = cmd;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopied(cmd);
    window.setTimeout(() => setCopied(''), 1600);
  };
  const post = async (action: string) => {
    await fetch('/api/voice/model', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, lang }) }).catch(() => {});
    await refresh();
  };
  const whisperWhy = !i
    ? t('Экран не ответил', 'The Screen did not answer')
    : !i.whisper
      ? t('нет программы whisper-cli', 'whisper-cli is not installed')
      : !i.ffmpeg
        ? t('нет программы ffmpeg', 'ffmpeg is not installed')
        : !i.model
          ? t('нет модели — скачать ниже', 'no model — download below')
          : !u.whisper
            ? t('странице не дали микрофон, а записать сам экран умеет только на Mac', 'the page has no microphone, and the Screen records by itself only on a Mac')
            : '';
  const install = (what: string, cmd: string | null, why: string) => (
    <div className="vm-install">
      <span>{why}</span>
      {cmd ? (
        <div className="vm-cmd">
          <code className="selectable">{cmd}</code>
          <button onClick={() => void copy(cmd)} title={t('Скопировать команду', 'Copy the command')} aria-label={t('Скопировать команду', 'Copy the command')}>
            {copied === cmd ? <Icon name="check" size={15} /> : <Icon name="copy" size={15} />}
          </button>
        </div>
      ) : (
        <small>{what}</small>
      )}
    </div>
  );
  const offer = i?.offer;
  // слышит ли диктовка Mac язык экрана — подсказка под её пунктом
  const hears = dictationHears(i, speech);
  const sl = speech ?? lang;
  const langName = (l: string) => (/^en/i.test(l) ? t('английский', 'English') : /^ru/i.test(l) ? t('русский', 'Russian') : l);
  const dictLangs = i?.dictation?.langs ?? [];
  const where = t('Настройки → Клавиатура → Диктовка → Языки', 'Settings → Keyboard → Dictation → Languages');
  const dictHint =
    hears === true
      ? t('как клавиша микрофона: текст печатается прямо в поле', 'like the mic key: text is typed right into the box')
      : hears === false && !dictLangs.some((l) => l.toLowerCase().startsWith(sl))
        ? `${t('сейчас язык', 'the language now is')} ${[...new Set(dictLangs.map(langName))].join(', ')} — ${t('добавь', 'add')} ${langName(sl)}: ${where}`
        : hears === false
          ? t('может услышать английский: язык берётся по раскладке, а она у тебя своя', 'may hear another language: it follows the keyboard layout, and yours is a custom one')
          : `${t('если пишет по-английски — добавь русский', 'if it types another language, add yours')}: ${where}`;
  const sizeTxt = offer?.size ? `~${mb(offer.size)} ${t('МБ', 'MB')}` : '';
  return (
    <motion.div
      ref={ref}
      className="qmenu glass vmenu"
      style={pos ?? { left: -9999, top: -9999 }}
      initial={{ opacity: 0, scale: 0.9 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ type: 'spring', stiffness: 520, damping: 30 }}
      role="menu"
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="qmenu-title">{t('Голосовой ввод', 'Voice input')}</div>
      {/* язык речи — не язык интерфейса; «Авто» — язык, на котором человек пишет в разговоре */}
      <div className="vm-lang" role="group" aria-label={t('Язык речи', 'Speech language')}>
        <span>{t('Говорю', 'I speak')}</span>
        {(['auto', 'ru', 'en'] as const).map((v) => (
          <button key={v} className={voiceLang === v ? 'on' : ''} aria-pressed={voiceLang === v} onClick={() => void actions.settings({ voiceLang: v })}>
            {v === 'auto' ? `${t('Авто', 'Auto')}${spoken ? `, ${spoken.toUpperCase()}` : ''}` : v === 'ru' ? 'Русский' : 'English'}
          </button>
        ))}
      </div>
      {mac && (
        <button role="menuitemradio" aria-checked={now === 'dictation'} className={`vm-row${now === 'dictation' ? ' on' : ''}`} onClick={() => choose('dictation')}>
          <span className="vm-mark">{now === 'dictation' ? <Icon name="check" size={16} stroke={2} /> : <Icon name="keyboard" size={16} />}</span>
          <span className="vm-text">
            <b>{t('Диктовка Mac', 'Mac Dictation')}</b>
            <small className={dictateErr || hears === false ? 'vm-why' : ''}>{dictateErr || dictHint}</small>
          </span>
        </button>
      )}
      <button role="menuitemradio" aria-checked={now === 'whisper'} className={`vm-row${now === 'whisper' ? ' on' : ''}`} disabled={!u.whisper} onClick={() => choose('whisper')}>
        <span className="vm-mark">{now === 'whisper' ? <Icon name="check" size={16} stroke={2} /> : <Icon name="mic" size={16} />}</span>
        <span className="vm-text">
          <b>{t('Whisper на этом компьютере', 'Whisper on this computer')}</b>
          <small>{u.whisper && i?.model ? `${i.model.name}, ${mb(i.model.size)} ${t('МБ', 'MB')}, ${(speech ? `${t('слушает', 'listens in')} ${langName(speech)}` : t('язык определит сам', 'detects the language'))}, ${t('звук никуда не уходит', 'audio stays here')}` : whisperWhy}</small>
        </span>
      </button>
      <button role="menuitemradio" aria-checked={now === 'browser'} className={`vm-row${now === 'browser' ? ' on' : ''}`} disabled={!u.browser} onClick={() => choose('browser')}>
        <span className="vm-mark">{now === 'browser' ? <Icon name="check" size={16} stroke={2} /> : <Icon name="talk" size={16} />}</span>
        <span className="vm-text">
          <b>{t('Распознавание браузера', 'Browser speech recognition')}</b>
          <small>{u.browser ? `${t('звук уходит в', 'audio goes to')} ${browserCloud(lang)}` : t('этот браузер не умеет', 'this browser cannot')}</small>
        </span>
      </button>
      {win && (
        <div className="vm-row vm-hint">
          <span className="vm-mark">
            <Icon name="keyboard" size={16} />
          </span>
          <span className="vm-text">
            <b>{t('Голосовой ввод Windows: Win + H', 'Windows voice typing: Win + H')}</b>
            <small>{t('работает в любом поле, кнопка тут ни при чём', 'works in any text box, without this button')}</small>
          </span>
        </div>
      )}
      {i && (!i.model || dl) && (
        <>
          <hr />
          {dlLive ? (
            <div className="vm-install">
              <span>
                {t('Качаю модель', 'Downloading the model')}: {mb(dl!.got)} {dl!.total ? `${t('из', 'of')} ${mb(dl!.total)} ` : ''}
                {t('МБ', 'MB')}
              </span>
              <div className="vm-bar">
                <i style={{ width: `${dl!.total ? Math.min(100, (dl!.got / dl!.total) * 100) : 5}%` }} />
              </div>
              <div className="vm-actions">
                <button onClick={() => void post('cancel')}>{t('Отменить', 'Cancel')}</button>
              </div>
            </div>
          ) : dl?.done ? (
            <div className="vm-install">
              <span>{t('Модель скачана — Whisper готов', 'Model downloaded — Whisper is ready')}</span>
            </div>
          ) : ask && offer ? (
            <div className="vm-install">
              <span>
                {t('Скачать', 'Download')} {offer.name} {sizeTxt ? `(${sizeTxt})` : ''} {t('с', 'from')} {offer.host} {t('в папку', 'into')} {offer.dir}?
              </span>
              <div className="vm-actions">
                <button
                  className="primary"
                  onClick={() => {
                    setAsk(false);
                    void post('download');
                  }}
                >
                  {t('Скачать', 'Download')}
                </button>
                <button onClick={() => setAsk(false)}>{t('Не надо', 'Not now')}</button>
              </div>
            </div>
          ) : (
            <>
              {dl?.error && <div className="vm-install vm-bad">{dl.error}</div>}
              <button className="vm-row" onClick={() => setAsk(true)}>
                <span className="vm-mark">
                  <Icon name="download" size={16} />
                </span>
                <span className="vm-text">
                  <b>{t('Скачать модель Whisper', 'Download a Whisper model')}</b>
                  <small>large-v3-turbo{sizeTxt ? `, ${sizeTxt}` : ''}</small>
                </span>
              </button>
            </>
          )}
        </>
      )}
      {i && !i.whisper && (
        <>
          <hr />
          {install(t('Собери whisper.cpp: github.com/ggml-org/whisper.cpp', 'Build whisper.cpp: github.com/ggml-org/whisper.cpp'), mac ? 'brew install whisper-cpp' : null, t('Нет программы whisper-cli. Установи в Терминале:', 'whisper-cli is missing. Install it in Terminal:'))}
        </>
      )}
      {i && !i.ffmpeg && (
        <>
          <hr />
          {install(t('Установи ffmpeg: ffmpeg.org', 'Install ffmpeg: ffmpeg.org'), mac ? 'brew install ffmpeg' : null, t('Нет программы ffmpeg. Установи в Терминале:', 'ffmpeg is missing. Install it in Terminal:'))}
        </>
      )}
      {pref !== 'auto' && (
        <>
          <hr />
          <button className="vm-row" onClick={() => choose('auto')}>
            <span className="vm-mark">
              <Icon name="spark" size={16} />
            </span>
            <span className="vm-text">
              <b>{t('Снова выбирать лучшее само', 'Pick the best one automatically')}</b>
            </span>
          </button>
        </>
      )}
    </motion.div>
  );
}
