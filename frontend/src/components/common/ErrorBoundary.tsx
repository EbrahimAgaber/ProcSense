import React from 'react';
import { AlertTriangle, RotateCcw, Trash2 } from 'lucide-react';
import { ConfirmDialog } from './ConfirmDialog';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  scope?: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  confirmResetOpen: boolean;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null, confirmResetOpen: false };
  }

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error(`[ErrorBoundary${this.props.scope ? `: ${this.props.scope}` : ''}]`, error, info.componentStack);
  }

  handleRetry = (): void => {
    this.setState({ hasError: false, error: null, confirmResetOpen: false });
  };

  handleResetWorkspace = (): void => {
    try {
      window.localStorage.removeItem('piw-workbench-v3');
      window.localStorage.removeItem('piw-workbench-v2');
    } catch {
      // Ignore storage access errors
    }
    window.location.reload();
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const message = this.state.error?.message || 'An unexpected rendering error occurred.';

    return (
      <div
        role="alert"
        className="flex h-full min-h-[240px] w-full flex-col items-center justify-center bg-piw-canvas p-6 text-center text-piw-ink"
      >
        <div className="w-full max-w-md rounded-xl border border-red-200 bg-piw-surface p-6 shadow-card">
          <AlertTriangle className="mx-auto mb-3 h-8 w-8 text-piw-crit" />
          <h2 className="text-sm font-semibold text-piw-ink">
            {this.props.scope ? `${this.props.scope} encountered an error` : 'Something went wrong'}
          </h2>
          <p className="mt-2 break-words rounded-md border border-piw-border bg-piw-canvas px-3 py-2 font-mono text-[11px] text-piw-crit">
            {message}
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={this.handleRetry}
              className="inline-flex items-center gap-1.5 rounded-md bg-piw-accent px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-piw-accentHover"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Try Again
            </button>
            <button
              type="button"
              onClick={() => this.setState({ confirmResetOpen: true })}
              className="inline-flex items-center gap-1.5 rounded-md border border-red-200 bg-piw-critSoft px-3.5 py-1.5 text-xs font-medium text-piw-crit transition-colors hover:bg-red-100"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Reset Saved Workspace
            </button>
          </div>
        </div>
        <ConfirmDialog
          open={this.state.confirmResetOpen}
          title="Reset Saved Workspace?"
          message="This will clear your locally persisted P&ID sheets, tag mappings, and appearance settings from browser storage and reload the app. Unexported P&ID edits will be lost."
          confirmLabel="Reset & Reload"
          onConfirm={this.handleResetWorkspace}
          onCancel={() => this.setState({ confirmResetOpen: false })}
        />
      </div>
    );
  }
}
