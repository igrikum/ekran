// Проба (пузырь main-repair-4): панель Экрана внутри приложения Claude.
// Пузыри и статусы берёт из данных Экрана (только читает, ничего не пишет туда),
// а «работает или стоит» — из событий самого приложения: начало хода, вызов
// инструмента, конец хода. Слова Claude тут ни при чём.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Bubble, Live, ScreenView } from '../types'

const PANE = 'ekran'
const TITLE = 'Экран'
const SCREEN_URL = 'http://localhost:5199/#/b/'
const TICK_MS = 5_000
/** Нет знака жизни дольше минуты — чат молчит: закрыт или упал. */
const STALE_MS = 60_000
/** Экран пишет «в работе», а чат стоит дольше этого — показываем расхождение. */
const MISMATCH_MS = 60_000

const me = atom({ plugin: 'ekran-pane', key: 'me' } as const, null as Live | null, { shape: 'live-1' })
const others = atom({ plugin: 'ekran-pane', key: 'others' } as const, [] as Live[], { shape: 'live-1' })
const view = atom(
  { plugin: 'ekran-pane', key: 'view' } as const,
  { found: false, working: [], readAt: 0 } as ScreenView,
  { shape: 'view-1' },
)
const now = atom({ plugin: 'ekran-pane', key: 'now' } as const, 0, { shape: 'now-1' })

// Свои переменные модуля начинаются заново при перезагрузке — это только кэш.
let sid = ''
let graphMtime = -1
let chatsMtime = -1
let graph: { bubbles?: { id: string; title: string; status: string }[] } = {}
let chats: { session: string; bubble: string }[] = []

async function sessionId($: EngineInterface): Promise<string> {
  if (!sid) sid = await $.session.id()
  return sid
}

/** Записать своё состояние: в панель и в общее хранилище, которое видят другие чаты. */
async function setLive($: EngineInterface, patch: Partial<Live>): Promise<void> {
  try {
    const session = await sessionId($)
    const t = await $.clock.now()
    let next: Live | null = null
    await update($, me, old => {
      const base: Live = old ?? { session, state: 'stopped', since: t, at: t }
      const changed = patch.state !== undefined && patch.state !== base.state
      next = { ...base, ...patch, session, at: t, since: changed ? t : base.since }
      return next
    })
    if (next) await $.store.set('live:' + session, next)
  } catch {
    // проба: панель не должна мешать чату ни при какой ошибке
  }
}

async function readJson<T>($: EngineInterface, path: string, mtime: number): Promise<{ value?: T; mtime: number }> {
  const st = await $.fs.stat(path)
  if (st.mtimeMs === mtime) return { mtime }
  return { value: JSON.parse(await $.fs.read(path)) as T, mtime: st.mtimeMs }
}

/** Раз в несколько секунд: знак жизни, соседние чаты, данные Экрана. */
async function tick($: EngineInterface): Promise<void> {
  try {
    const t = await $.clock.now()
    await update($, now, () => t)
    const session = await sessionId($)
    const mine = await read($, me)
    if (mine) {
      // чат жив, пока идёт его таймер: знак жизни и себе, и в общее хранилище
      const fresh = { ...mine, at: t }
      await update($, me, () => fresh)
      await $.store.set('live:' + session, fresh)
    }

    const list: Live[] = []
    for (const key of await $.store.keys()) {
      if (!key.startsWith('live:') || key === 'live:' + session) continue
      const v = (await $.store.get(key)) as Live | undefined
      if (!v) continue
      // чат, молчащий больше суток, из хранилища убираем
      if (t - v.at > 86_400_000) await $.store.delete(key)
      else list.push(v)
    }
    await update($, others, () => list)

    const dir = (await $.session.root()) + '/screen/data/'
    if (!(await $.fs.exists(dir + 'graph.json'))) {
      await update($, view, () => ({ found: false, working: [], readAt: t }))
      return
    }
    const g = await readJson<typeof graph>($, dir + 'graph.json', graphMtime)
    if (g.value) graph = g.value
    graphMtime = g.mtime
    if (await $.fs.exists(dir + 'attached.chats.json')) {
      const c = await readJson<typeof chats>($, dir + 'attached.chats.json', chatsMtime)
      if (c.value) chats = c.value
      chatsMtime = c.mtime
    }
    const bubbles = graph.bubbles ?? []
    const byId = new Map(bubbles.map(b => [b.id, b]))
    const pick = (b: { id: string; title: string; status: string }): Bubble => ({ id: b.id, title: b.title, status: b.status })
    const myRow = chats.filter(c => c.session === session).pop()
    const myBubble = myRow ? byId.get(myRow.bubble) : undefined
    const working = bubbles
      .filter(b => b.status === 'working')
      .map(b => ({ bubble: pick(b), sessions: chats.filter(c => c.bubble === b.id).map(c => c.session) }))
    await update($, view, () => ({
      found: true,
      mine: myBubble ? pick(myBubble) : undefined,
      working,
      readAt: t,
    }))
  } catch (err) {
    $.ui.log('ekran-pane: ' + String(err))
  }
}

const STATUS_RU: Record<string, string> = {
  working: 'в работе',
  new: 'новая',
  waiting: 'ждёт тебя',
  blocked: 'нужно твоё действие',
  done: 'готово',
  idea: 'идея',
}

function ago(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return s + ' с'
  const m = Math.round(s / 60)
  if (m < 60) return m + ' мин'
  return Math.round(m / 60) + ' ч'
}

/** Что на самом деле делает чат — по событиям, а не по записи на Экране. */
function liveWord(l: Live | undefined, t: number): { text: string; color: string } {
  if (!l) return { text: 'не слышно: панели в этом чате нет', color: 'inactive' }
  if (t - l.at > STALE_MS) return { text: 'нет связи ' + ago(t - l.at), color: 'warning' }
  if (l.state === 'working') return { text: 'работает ' + ago(t - l.since) + (l.tool ? ', сейчас ' + l.tool : ''), color: 'success' }
  return { text: 'стоит ' + ago(t - l.since), color: 'subtle' }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'ekran', description: 'Открыть панель Экрана рядом с чатом' })
    // Показало ли приложение панель — пишем рядом, чтобы проверить пробу не на слово.
    void $.ui
      .open({ id: PANE, title: TITLE })
      .then(async r => $.store.set('pane:' + (await sessionId($)), { ...r, surface: await $.session.surface(), at: await $.clock.now() }))
      .catch(() => undefined)
    $.clock.every(TICK_MS, () => void tick($))
    void setLive($, { state: 'stopped' }).then(() => tick($))
    return next(e)
  })

  // Окно приложения подключилось к чату (чат открыли): открываем панель снова
  // и записываем, показало ли её приложение.
  on('session.attach', async ($, e, next) => {
    const r = await next(e)
    void $.ui
      .open({ id: PANE, title: TITLE })
      .then(async o =>
        $.store.set('pane:' + (await sessionId($)), { ...o, surface: e.surface, attached: true, at: await $.clock.now() }),
      )
      .catch(() => undefined)
    return r
  })

  on('command.run', { command: 'ekran' }, async $ => {
    await $.ui.open({ id: PANE, title: TITLE })
    return { text: 'Панель Экрана открыта.' }
  })

  // Главный цикл начал ход — чат работает. Ходы помощников не считаем.
  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) await setLive($, { state: 'working', tool: undefined, reason: undefined })
    return next(e)
  })

  // Какой инструмент идёт сейчас — только чтобы видеть, что чат жив.
  on('tool.call', async ($, e, next) => {
    if (e.agentId === undefined) void setLive($, { state: 'working', tool: String(e.tool) })
    return next(e)
  }).catch(($, e, next) => next(e)) // панель никогда не останавливает инструмент

  // Ход кончился (ответ, остановка, ошибка) — статус гаснет сам.
  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) await setLive($, { state: 'stopped', tool: undefined, reason: e.reason })
    return next(e)
  })

  on('session.end', async ($, e, next) => {
    try {
      await $.store.delete('live:' + e.sessionId)
    } catch {
      // ничего
    }
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Link } = $.ui.resolve(e)
    const t = (await read($, now)) || (await $.clock.now())
    const mine = await read($, me)
    const v = await read($, view)
    const peers = await read($, others)
    const self = liveWord(mine ?? undefined, t)
    const mismatch =
      v.mine?.status === 'working' && mine?.state === 'stopped' && t - mine.since > MISMATCH_MS
    const reasonRu: Record<string, string> = { answer: 'ответил', aborted: 'остановлен', error: 'ошибка', refusal: 'отказ' }

    return (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="column">
          <Text bold>Этот чат</Text>
          <Text color={self.color}>
            {self.text}
            {mine?.state === 'stopped' && mine.reason ? ', ' + (reasonRu[mine.reason] ?? mine.reason) : ''}
          </Text>
          {v.mine ? (
            <Box flexDirection="column">
              <Link href={SCREEN_URL + v.mine.id} label={v.mine.title} />
              <Text dimColor>на Экране «{STATUS_RU[v.mine.status] ?? v.mine.status}»</Text>
            </Box>
          ) : (
            <Text dimColor>{v.found ? 'пузырь за этим чатом не записан' : 'Экрана в этой папке нет'}</Text>
          )}
          {mismatch && (
            <Text color="error">Экран пишет «в работе», а чат стоит {ago(t - (mine?.since ?? t))}</Text>
          )}
        </Box>

        {v.found && (
          <Box flexDirection="column">
            <Text bold>На Экране «в работе»: {v.working.length}</Text>
            {v.working.length === 0 && <Text dimColor>ничего</Text>}
            {v.working.slice(0, 12).map(w => {
              const lives = w.sessions.map(s => (s === mine?.session ? mine : peers.find(p => p.session === s)))
              const heard = lives.filter((l): l is Live => !!l)
              const best = heard.find(l => l.state === 'working' && t - l.at <= STALE_MS) ?? heard[0]
              const word =
                w.sessions.length === 0
                  ? { text: 'чат не записан', color: 'inactive' }
                  : liveWord(best, t)
              return (
                <Box flexDirection="column">
                  <Link href={SCREEN_URL + w.bubble.id} label={w.bubble.title} />
                  <Text color={word.color} dimColor={word.color === 'inactive'}>
                    {word.text}
                  </Text>
                </Box>
              )
            })}
          </Box>
        )}

        <Text dimColor>Проба: «работает» и «стоит» берутся из событий приложения, обновление раз в 5 секунд.</Text>
      </Box>
    )
  })
}
