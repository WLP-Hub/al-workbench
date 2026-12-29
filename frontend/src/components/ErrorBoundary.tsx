import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface State {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, errorMessage: error?.message || '界面渲染异常' };
  }

  override render() {
    if (this.state.hasError) {
      return (
        <div className="h-screen w-screen app-ambient-bg flex items-center justify-center p-6 text-slate-200">
          <div className="max-w-md w-full glass-card rounded-2xl p-6 text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-6 h-6 text-rose-400" />
            </div>
            <h2 className="text-base font-semibold">页面发生了意外错误</h2>
            <p className="text-xs text-slate-400 font-mono break-all bg-slate-950/70 p-3 rounded-lg border border-white/[0.06]">
              {this.state.errorMessage}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              重新加载页面
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
