import React, { Suspense, useEffect } from 'react';
import {
  Activity,
  BookOpen,
  Cpu,
  FolderGit2,
  Loader2,
  LogOut,
  MessageSquare,
  Settings,
  Sparkles,
  Workflow,
} from 'lucide-react';
import { setUnauthorizedHandler } from './api/client';
import { ToastContainer } from './components/ToastContainer';
import { AuthView } from './features/auth/AuthView';
import { ChatView } from './features/chat/ChatView';
import { useAppStore } from './stores/useAppStore';
import type { NavTab } from './types';

// 代码分割懒加载重组件，显著降低首屏 Bundle 体积
const WorkspaceView = React.lazy(() =>
  import('./features/workspace/WorkspaceView').then((m) => ({ default: m.WorkspaceView })),
);
const PromptsView = React.lazy(() =>
  import('./features/prompts/PromptsView').then((m) => ({ default: m.PromptsView })),
);
const KnowledgeView = React.lazy(() =>
  import('./features/knowledge/KnowledgeView').then((m) => ({ default: m.KnowledgeView })),
);
const WorkflowView = React.lazy(() =>
  import('./features/workflow/WorkflowView').then((m) => ({ default: m.WorkflowView })),
);
const LogsView = React.lazy(() => import('./features/logs/LogsView'));
const SettingsView = React.lazy(() => import('./features/settings/SettingsView'));
const CanvasPanel = React.lazy(() => import('./features/canvas/CanvasPanel'));

const NAV_ITEMS: {
  id: NavTab;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
  adminOnly?: boolean;
}[] = [
  { id: 'chat', label: '智能对话', shortLabel: '对话', icon: MessageSquare },
  { id: 'workspace', label: '工程模式', shortLabel: '工程', icon: FolderGit2 },
  { id: 'prompts', label: 'Prompt 模板库', shortLabel: '模板', icon: Sparkles },
  { id: 'knowledge', label: '本地知识库', shortLabel: '知识库', icon: BookOpen },
  { id: 'workflow', label: '工作流编排', shortLabel: '工作流', icon: Workflow },
  { id: 'logs', label: '系统日志与监控', shortLabel: '日志', icon: Activity, adminOnly: true },
  { id: 'settings', label: '模型与系统设置', shortLabel: '设置', icon: Settings },
];

const ViewFallback: React.FC = () => (
  <div className="flex-1 flex items-center justify-center text-slate-400 text-xs gap-2">
    <Loader2 className="w-4 h-4 animate-spin text-blue-400" />
    <span>模块加载中...</span>
  </div>
);

export function App() {
  const {
    activeTab,
    setActiveTab,
    backendOnline,
    authChecked,
    authEnabled,
    needsSetup,
    currentUser,
    checkAuthStatus,
    logout,
    fetchModels,
    fetchConversations,
    fetchPrompts,
    fetchKnowledgeBases,
  } = useAppStore();

  useEffect(() => {
    setUnauthorizedHandler(() => {
      useAppStore.getState().checkAuthStatus();
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  useEffect(() => {
    const bootstrap = async () => {
      await checkAuthStatus();
    };
    bootstrap();
  }, [checkAuthStatus]);

  useEffect(() => {
    if (!authChecked) return;
    if (authEnabled && (!currentUser || needsSetup)) return;
    Promise.allSettled([
      fetchModels(),
      fetchConversations(),
      fetchPrompts(),
      fetchKnowledgeBases(),
    ]);
  }, [
    authChecked,
    authEnabled,
    currentUser,
    needsSetup,
    fetchModels,
    fetchConversations,
    fetchPrompts,
    fetchKnowledgeBases,
  ]);

  if (!authChecked) {
    return (
      <div className="h-screen w-screen app-ambient-bg flex items-center justify-center text-slate-300 text-sm gap-2">
        <Loader2 className="w-5 h-5 animate-spin text-blue-400" />
        <span>正在连接 AL 工作台引擎...</span>
      </div>
    );
  }

  if (authEnabled && (!currentUser || needsSetup)) {
    return (
      <>
        <AuthView />
        <ToastContainer />
      </>
    );
  }

  const visibleNav = NAV_ITEMS.filter(
    (item) => !item.adminOnly || !currentUser || currentUser.role === 'admin',
  );

  return (
    <div className="h-screen w-screen flex app-ambient-bg text-slate-100 overflow-hidden select-none">
      {/* Left Navigation Rail */}
      <nav className="w-[74px] border-r border-white/[0.07] glass-panel flex flex-col items-center py-4 justify-between shrink-0 z-10">
        <div className="flex flex-col items-center gap-5 w-full">
          <div
            className="w-11 h-11 rounded-2xl bg-gradient-to-br from-blue-500 via-indigo-500 to-violet-600 flex items-center justify-center shadow-lg shadow-indigo-500/25 ring-1 ring-white/20"
            title="AL 工作台"
          >
            <Cpu className="w-5 h-5 text-white" />
          </div>

          <div className="flex flex-col gap-1.5 w-full px-2">
            {visibleNav.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  title={item.label}
                  className={`relative group flex flex-col items-center justify-center py-2.5 rounded-xl transition-all duration-150 ${
                    active
                      ? 'bg-gradient-to-b from-blue-500/20 to-indigo-500/15 text-blue-300 border border-blue-400/30 shadow-inner'
                      : 'text-slate-400 hover:bg-white/[0.05] hover:text-slate-200 border border-transparent'
                  }`}
                >
                  {active && (
                    <span className="absolute left-0 top-2.5 bottom-2.5 w-[3px] rounded-r-full bg-gradient-to-b from-sky-400 to-indigo-400" />
                  )}
                  <Icon className="w-[18px] h-[18px]" />
                  <span className="text-[10px] mt-1 font-medium tracking-wide">
                    {item.shortLabel}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-col items-center gap-2">
          {authEnabled && currentUser && (
            <button
              type="button"
              onClick={logout}
              title={`退出登录 (${currentUser.display_name})`}
              className="p-2 rounded-xl text-slate-400 hover:text-rose-300 hover:bg-rose-500/10 border border-transparent hover:border-rose-500/25 transition-colors"
            >
              <LogOut className="w-4 h-4" />
            </button>
          )}
          <div
            className="flex flex-col items-center gap-1 px-2 py-1.5 rounded-xl bg-white/[0.03] border border-white/[0.06]"
            title={backendOnline ? 'FastAPI 引擎在线' : '后端未连接'}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                backendOnline
                  ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]'
                  : 'bg-rose-500'
              }`}
            />
            <span className="text-[10px] text-slate-400">{backendOnline ? '在线' : '离线'}</span>
          </div>
        </div>
      </nav>

      {/* Main Content */}
      <main className="flex-1 flex min-w-0 h-full select-text">
        <Suspense fallback={<ViewFallback />}>
          {activeTab === 'chat' && <ChatView />}
          {activeTab === 'workspace' && <WorkspaceView />}
          {activeTab === 'prompts' && <PromptsView />}
          {activeTab === 'knowledge' && <KnowledgeView />}
          {activeTab === 'workflow' && <WorkflowView />}
          {activeTab === 'logs' && <LogsView />}
          {activeTab === 'settings' && <SettingsView />}
        </Suspense>
      </main>

      {/* Right Canvas / Artifacts Panel */}
      <Suspense fallback={null}>
        <CanvasPanel />
      </Suspense>

      <ToastContainer />
    </div>
  );
}

export default App;
