import React, { Component, ErrorInfo, ReactNode } from 'react';

interface Props {
  children: ReactNode;
  tabName?: string;
}

interface State {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
}

const css = `
.err { flex: 1; overflow-y: auto; padding: 32px 40px; color: var(--text); font: 400 14px/21px 'Hanken Grotesk Variable', 'Hanken Grotesk', 'Segoe UI', sans-serif; }
.err h2 { margin: 0; font: 700 32px/36px 'Bricolage Grotesque Variable', 'Bricolage Grotesque', 'Segoe UI', sans-serif; font-variation-settings: 'wdth' 82; }
.err p { margin: 8px 0 0; max-width: 68ch; color: var(--text-2); }
.err-detail { max-width: 720px; margin-top: 24px; padding: 12px 16px; border-left: 2px solid #FF2E7E; background: var(--surface-1); font: 400 13px/18px 'JetBrains Mono', Consolas, monospace; overflow-wrap: anywhere; user-select: text; }
.err-detail pre { max-height: 200px; margin: 12px 0 0; overflow: auto; color: var(--text-2); font: inherit; white-space: pre-wrap; }
.err button { height: 36px; margin-top: 24px; padding: 0 16px; border: 0; border-radius: 6px; background: var(--text); color: #000; font: inherit; font-weight: 600; cursor: pointer; }
.err button:hover { opacity: .92; }
.err button:focus-visible { outline: 2px solid var(--text); outline-offset: 2px; }
[data-theme='light'] .err button { color: #fff; }
`;

export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = {
      hasError: false,
      error: null,
      errorInfo: null,
    };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      error,
      errorInfo: null,
    };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    console.error('[ErrorBoundary caught error]:', error, errorInfo);
    this.setState({ errorInfo });
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null, errorInfo: null });
  };

  render(): ReactNode {
    if (!this.state.hasError) return this.props.children;
    const { error } = this.state;

    return (
      <div className="err" role="alert">
        <style>{css}</style>
        <h2>{this.props.tabName ? `${this.props.tabName} stopped working` : 'This view stopped working'}</h2>
        <p>Reload the view to try again. If it fails again, the details below show what went wrong.</p>

        {error && (
          <div className="err-detail">
            <div>
              {error.name}: {error.message}
            </div>
            {error.stack && <pre tabIndex={0}>{error.stack}</pre>}
          </div>
        )}

        <button type="button" onClick={this.handleReset}>
          Reload view
        </button>
      </div>
    );
  }
}