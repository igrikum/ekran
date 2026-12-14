/* Звук запроса разрешения (пузырь perm-sound, журнал подключённого проекта: при нескольких чатах и двух вкладках Экрана звук шёл
   постоянно). Правило одно на все чаты и все вкладки проекта: звенит только вкладка, что на виду, не чаще раза в PERM_SOUND_GAP,
   и только если звук не выключен в настройках. Время последнего звонка лежит в localStorage — его видят все вкладки этого Экрана.
   Без JSX и без React: самопроверка проверяет это правило напрямую. */

/** Не чаще раза в минуту на все чаты вместе. */
export const PERM_SOUND_GAP = 60_000;
export const PERM_SOUND_KEY = 'ekran.permSound.last';

/** Пора ли звенеть: звук включён, вкладка на виду и с прошлого звонка прошло не меньше gap. Часы ушли назад — звенеть можно. */
export function permSoundDue(o: { on: boolean; visible: boolean; now: number; last: number; gap?: number }): boolean {
  if (!o.on || !o.visible) return false;
  const last = Number.isFinite(o.last) && o.last > 0 ? o.last : 0;
  if (last > o.now) return true;
  return o.now - last >= (o.gap ?? PERM_SOUND_GAP);
}

type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** Занять звонок: если пора — записать время и вернуть true. Вкладки одного Экрана видят одно и то же время. */
export function claimPermSound(store: Store | null, o: { on: boolean; visible: boolean; now: number; gap?: number }): boolean {
  let last = 0;
  try {
    last = Number(store?.getItem(PERM_SOUND_KEY) ?? 0) || 0;
  } catch {
    /* хранилище закрыто — считаем, что звонков не было */
  }
  if (!permSoundDue({ ...o, last })) return false;
  try {
    store?.setItem(PERM_SOUND_KEY, String(o.now));
  } catch {
    /* не записалось — позвоним, но следующий звонок не узнает о нём */
  }
  return true;
}

/** Две вкладки на виду получили запрос одновременно: замок браузера пропускает их по одной, вторая уже видит записанное время. */
export async function ringPermSound(on: boolean, play: () => void): Promise<boolean> {
  const decide = () => {
    const ok = claimPermSound(typeof localStorage === 'undefined' ? null : localStorage, { on, visible: typeof document !== 'undefined' && document.visibilityState === 'visible', now: Date.now() });
    if (ok) play();
    return ok;
  };
  const locks = typeof navigator !== 'undefined' ? (navigator as Navigator & { locks?: LockManager }).locks : undefined;
  if (!locks?.request) return decide();
  try {
    return await locks.request('ekran-perm-sound', decide);
  } catch {
    return decide();
  }
}
