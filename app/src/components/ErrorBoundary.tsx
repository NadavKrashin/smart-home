// The last line of defence. If drawing the app throws (a real device reporting
// something the bench never did), show one calm screen with a way out instead
// of a blank page, which on a tablet in Guided Access has no reload button.

import { Component, type ComponentChildren } from "preact";

export class ErrorBoundary extends Component<{ children: ComponentChildren }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error(error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main class="sign-in">
        <h1>Something went wrong</h1>
        <p role="alert">The app hit a problem it did not expect. The home itself is not affected.</p>
        <button class="primary-button" type="button" onClick={() => location.reload()}>
          Reload
        </button>
      </main>
    );
  }
}
