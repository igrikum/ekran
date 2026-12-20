import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

const PANE = {
  plugin: 'ekran-pane',
  component: 'Pane',
  requestId: 'ekran',
  props: {
    title: 'Экран',
    isFocused: false,
    bodyColumns: 48,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const

const GRAPH = JSON.stringify({
  bubbles: [
    { id: 'probe', title: 'Проба панели', status: 'working' },
    { id: 'other', title: 'Чужая задача', status: 'working' },
    { id: 'old', title: 'Старая', status: 'done' },
  ],
})
const CHATS = JSON.stringify([
  { session: 's-me', bubble: 'probe' },
  { session: 's-gone', bubble: 'other' },
])

/** Мир под панелью: свой чат, данные Экрана и общее хранилище в памяти. */
function world(on: On) {
  const store = new Map<string, unknown>()
  on('command.register', () => ({ value: { command: 'ekran' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 's-me' }))
  on('session.root', () => ({ value: '/p' }))
  on('fs.exists', () => ({ value: true }))
  on('fs.stat', () => ({ value: { kind: 'file', size: 1, mtimeMs: 1, isLink: false } }))
  on('fs.read', (_, e) => ({ value: String(e.path).endsWith('graph.json') ? GRAPH : CHATS }))
  on('store.get', (_, e) => ({ value: store.get(String(e.key)) }))
  on('store.set', (_, e) => {
    store.set(String(e.key), e.value)
    return { value: undefined }
  })
  on('store.delete', (_, e) => {
    store.delete(String(e.key))
    return { value: undefined }
  })
  on('store.keys', () => ({ value: [...store.keys()] }))
  on('tool.call', () => ({ result: {} }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  return store
}

test('статус берётся из событий и гаснет сам, когда ход кончился', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  const store = world(on)
  // чат, который замолчал 10 минут назад: «нет связи», а не «работает»
  store.set('live:s-gone', { session: 's-gone', state: 'working', since: 0, at: 1_000_000 - 600_000 })

  await $.session.start({ cwd: '/p', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'сделай', turnId: 't1' })
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await clock.advance(5_000)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /^работает/ }))?.text).toMatch(/Bash/)
    expect(await ui.find({ type: 'Text', text: /нет связи/ })).toBeDefined()
    await ui.unmount()
  }

  // ход кончился: без единого слова Claude статус стал «стоит»
  await $.turn.complete({ turnId: 't1', reason: 'answer', answer: 'готово', durationMs: 5000, isAborted: false })
  await clock.advance(65_000)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /^стоит/ }))?.text).toMatch(/ответил/)
  expect(await ui.find({ type: 'Text', text: /^работает/ })).toBeUndefined()
  // Экран всё ещё пишет «в работе» — панель показывает расхождение
  expect(await ui.find({ type: 'Text', text: /Экран пишет «в работе», а чат стоит/ })).toBeDefined()
  await ui.unmount()
})

test('ход помощника не делает чат «работающим»', async ($, on) => {
  mock.clock(on, { now: 5_000 })
  world(on)
  await $.session.start({ cwd: '/p', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: '', turnId: 'a1', agentId: 'helper-1' })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^работает/ })).toBeUndefined()
  await ui.unmount()
})

test('чат открыли в приложении: панель открывается снова и это записано', async ($, on) => {
  mock.clock(on, { now: 7_000 })
  const store = world(on)
  on('session.attach', (_, e) => ({ clientId: e.clientId }))
  await $.session.start({ cwd: '/p', surface: 'desktop', isInteractive: true })
  await $.session.attach({ surface: 'desktop', clientId: 'app-1' })
  await new Promise(r => setTimeout(r, 0))
  const pane = store.get('pane:s-me') as { isPlaced: boolean; surface: string; attached: boolean } | undefined
  expect(pane?.attached).toBe(true)
  expect(pane?.surface).toBe('desktop')
  expect(pane?.isPlaced).toBe(true)
})
