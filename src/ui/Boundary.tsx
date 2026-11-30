import { Component, type ReactNode } from 'react';

/**
 * Ловушка ошибок. Если при отрисовке части экрана случилась ошибка, падает только эта часть: на её месте
 * появляется короткая надпись, остальной экран работает. Без ловушки одна испорченная запись давала белый экран.
 */
export class Boundary extends Component<{ fallback: (error: Error, retry: () => void) => ReactNode; resetKey?: unknown; children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidUpdate(prev: { resetKey?: unknown }) {
    // данные обновились — пробуем показать заново
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }
  render() {
    if (this.state.error) return this.props.fallback(this.state.error, () => this.setState({ error: null }));
    return this.props.children;
  }
}
