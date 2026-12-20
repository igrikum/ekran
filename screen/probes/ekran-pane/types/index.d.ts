/** Живое состояние одного чата: пишет сам чат из событий приложения. */
export type Live = {
  session: string
  state: 'working' | 'stopped'
  /** когда началось нынешнее состояние, мс */
  since: number
  /** последний знак жизни, мс: старше минуты — «нет связи» */
  at: number
  tool?: string
  reason?: string
}

/** То, что панель берёт из данных Экрана. */
export type Bubble = { id: string; title: string; status: string }
export type ScreenView = {
  found: boolean
  /** пузырь этого чата по записи Экрана (attached.chats.json) */
  mine?: Bubble
  working: { bubble: Bubble; sessions: string[] }[]
  readAt: number
}

declare module 'claude-code' {
  interface PluginState {
    'ekran-pane': {
      me: Shaped<Live | null>
      others: Shaped<Live[]>
      view: Shaped<ScreenView>
      now: Shaped<number>
    }
  }
}
