/**
 * Слова, которые пользователю нужно просто сказать, из подписи «что нужно от тебя» (b.needs).
 * «Напиши в чате «да, запускай»» → «да, запускай»; «…и «да» в чате на запуск» → «да».
 * Нашлись — под красной плашкой «Нужно твоё действие» встаёт кнопка с этими словами (пузырь action-plate, решение 350).
 * Та же мерка — в screen.mjs (sayWords): подсказка Claude «это вопрос, а не действие». Меняешь здесь — поменяй и там.
 */
const Q = `[«"“„]([^«»"“”„]{1,60})[»"”“]`;
const VERB = new RegExp(`(?:^|[^\\p{L}])(?:напиши|скажи|ответь|набери|пришли|write|say|type|reply)(?:\\s+(?:мне|сюда|здесь|в\\s+чат[еу]?|here|in\\s+(?:the\\s+)?chat))*\\s*[:—-]?\\s*${Q}`, 'iu');
const INCHAT = new RegExp(`${Q}\\s*(?:в\\s+чат[еу]?|in\\s+(?:the\\s+)?chat)`, 'iu');

export function sayOf(needs: string | undefined | null): string | null {
  if (!needs) return null;
  const text = needs.replace(/\s+/g, ' ');
  const m = VERB.exec(text) ?? INCHAT.exec(text);
  const words = m?.[1].trim();
  return words ? words : null;
}
