import { Component, type ReactNode } from "react";

export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (this.state.failed) {
      return (
        <main role="alert">
          <h1>Не удалось открыть раздел</h1>
          <a href="/">Вернуться в приложение</a>
        </main>
      );
    }
    return this.props.children;
  }
}
