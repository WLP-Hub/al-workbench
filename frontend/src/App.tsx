import React, { Suspense, useEffect } from 'react';
import {
  Activity,
  BookOpen,
  FolderGit2,
  Home,
  Loader2,
  LogOut,
  MessageSquare,
  Moon,
  Network,
  Settings,
  Sparkles,
  Sun,
  Workflow,
} from 'lucide-react';
import { setUnauthorizedHandler } from './api/client';
import { BrandLogo } from './components/BrandLogo';
import { ToastContainer } from './components/ToastContainer';
import { AuthView } from './features/auth/AuthView';
import { ChatView } from './features/chat/ChatView';
import { applyPreferencesToDOM, DEFAULT_PREFS, useAppStore } from './stores/useAppStore';
import type { NavTab } from './types';

// 懒加载重模块，保持首屏流畅
const DashboardView = React.lazy(() => import('./features/dashboard/DashboardView'));
const TeamView = React.lazy(() => import('./features/team/TeamView'));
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
  { id: 'dashboard', label: '个人工作台首页', shortLabel: '首页', icon: Home },
  { id: 'chat', label: '智能对话', shortLabel: '对话', icon: MessageSquare },
  { id: 'team', label: '多 Agent 指挥中心', shortLabel: '团队', icon: Network },
  { id: 'workspace', label: '工程模式', shortLabel: '工程', icon: FolderGit2 },
  { id: 'knowledge', label: '本地知识库', shortLabel: '知识库', icon: BookOpen },
  { id: 'prompts', label: 'Prompt 模板库', shortLabel: '模板', icon: Sparkles },
  { id: 'workflow', label: '工作流编排', shortLabel: '工作流', icon: Workflow },
  { id: 'logs', label: '系统日志与监控', shortLabel: '日志', icon: Activity, adminOnly: true },
  { id: 'settings', label: '系统与偏好设置', shortLabel: '设置', icon: Settings },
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
    preferences,
    toggleThemeQuick,
    checkAuthStatus,
    logout,
    fetchPreferences,
    fetchModels,
    fetchConversations,
    fetchPrompts,
    fetchKnowledgeBases,
  } = useAppStore();

  // 首帧从 localStorage 恢复主题避免闪屏
  useEffect(() => {
    try {
      const cached = localStorage.getItem('al_theme_cache');
      if (cached) {
        applyPreferencesToDOM({ ...DEFAULT_PREFS, ...JSON.parse(cached) });
        return;
      }
    } catch {
      // ignore
    }
    applyPreferencesToDOM(DEFAULT_PREFS);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      useAppStore.getState().checkAuthStatus();
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  useEffect(() => {
    checkAuthStatus();
  }, [checkAuthStatus]);

  useEffect(() => {
    if (!authChecked) return;
    if (authEnabled && (!currentUser || needsSetup)) return;
    const loadAll = async () => {
      await fetchPreferences();
      const home = useAppStore.getState().preferences.default_home;
      if (home && useAppStore.getState().activeTab === 'dashboard' && home !== 'dashboard') {
        setActiveTab(home);
      }
      await Promise.allSettled([
        fetchModels(),
        fetchConversations(),
        fetchPrompts(),
        fetchKnowledgeBases(),
      ]);
    };
    loadAll();
  }, [
    authChecked,
    authEnabled,
    currentUser,
    needsSetup,
    fetchPreferences,
    fetchModels,
    fetchConversations,
    fetchPrompts,
    fetchKnowledgeBases,
    setActiveTab,
  ]);

  if (!authChecked) {
    return (
      <div className="h-screen w-screen app-ambient-bg flex flex-col items-center justify-center text-slate-300 text-sm gap-4">
        <BrandLogo variant="lockup" size={44} animated />
        <div className="flex items-center gap-2 text-xs text-slate-400">
          <Loader2 className="w-4 h-4 animate-spin text-sky-400" />
          <span>正在连接 AL 工作台引擎...</span>
        </div>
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

  const isLight = preferences.theme === 'light';

  return (
    <div className="h-screen w-screen flex app-ambient-bg text-slate-100 overflow-hidden select-none">
      {/* Left Navigation Rail */}
      <nav className="w-[74px] border-r border-white/[0.07] glass-panel flex flex-col items-center py-3 justify-between shrink-0 z-10 overflow-y-auto">
        <div className="flex flex-col items-center gap-3 w-full">
          <button
            type="button"
            onClick={() => setActiveTab('dashboard')}
            className="w-11 h-11 rounded-2xl bg-slate-950/75 border border-white/[0.1] flex items-center justify-center shadow-lg shadow-sky-500/15 hover:border-sky-400/40 hover:scale-105 transition-all"
            title="AURA NODE · AL 个人工作台"
          >
            <BrandLogo variant="mark" size={28} />
          </button>

          <div className="flex flex-col gap-1 w-full px-1.5">
            {visibleNav.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  title={item.label}
                  className={`relative group flex flex-col items-center justify-center py-2 rounded-xl transition-all duration-150 ${
                    active
                      ? 'bg-gradient-to-b from-blue-500/20 to-indigo-500/15 text-blue-400 border border-blue-400/30 shadow-inner'
                      : 'text-slate-400 hover:bg-white/[0.05] hover:text-slate-200 border border-transparent'
                  }`}
                >
                  {active && (
                    <span className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full bg-gradient-to-b from-sky-400 to-indigo-400" />
                  )}
                  <Icon className="w-[17px] h-[17px]" />
                  <span className="text-[10px] mt-0.5 font-medium tracking-wide">
                    {item.shortLabel}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-col items-center gap-1.5 pt-2">
          {/* 黑白主题一键切换 */}
          <button
            type="button"
            onClick={toggleThemeQuick}
            title={isLight ? '切换至深色主题' : '切换至浅色主题'}
            className="p-2 rounded-xl text-slate-400 hover:text-amber-400 hover:bg-white/[0.06] border border-transparent transition-colors"
          >
            {isLight ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
          </button>

          {authEnabled && currentUser && (
            <button
              type="button"
              onClick={logout}
              title={`退出登录 (${currentUser.display_name})`}
              className="p-2 rounded-xl text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 border border-transparent transition-colors"
            >
              <LogOut className="w-4 h-4" />
            </button>
          )}
          <div
            className="flex flex-col items-center gap-0.5 px-2 py-1 rounded-xl bg-white/[0.03] border border-white/[0.06]"
            title={backendOnline ? 'FastAPI 引擎在线' : '后端未连接'}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                backendOnline
                  ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]'
                  : 'bg-rose-500'
              }`}
            />
            <span className="text-[9px] text-slate-400">{backendOnline ? '在线' : '离线'}</span>
          </div>
        </div>
      </nav>

      {/* Main Content */}
      <main className="flex-1 flex min-w-0 h-full select-text">
        <Suspense fallback={<ViewFallback />}>
          {activeTab === 'dashboard' && <DashboardView />}
          {activeTab === 'chat' && <ChatView />}
          {activeTab === 'team' && <TeamView />}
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
