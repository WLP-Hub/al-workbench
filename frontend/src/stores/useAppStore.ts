import { create } from 'zustand';
import { apiFetch, setStoredToken } from '../api/client';
import type {
  AuthUser,
  CanvasArtifact,
  ChatMessage,
  Conversation,
  KnowledgeBase,
  ModelConfig,
  NavTab,
  PromptTemplate,
  ToastItem,
  UserPreferences,
} from '../types';

export const DEFAULT_PREFS: UserPreferences = {
  theme: 'dark',
  accent: 'blue',
  font_size: 'md',
  default_home: 'dashboard',
  sidebar_compact: false,
  auto_title: true,
  show_timestamps: true,
  default_system_prompt: '你是我的个人 AI 工作台智能助手，回答清晰、结构化、务实且可直接落地。',
  max_context_messages: 20,
  rag_top_k: 4,
  rag_score_threshold: 0.05,
  send_on_enter: true,
  sound_notify: false,
};

export function applyPreferencesToDOM(prefs: UserPreferences) {
  if (typeof document === 'undefined') return;
  const html = document.documentElement;
  let effectiveTheme: 'dark' | 'light' = 'dark';
  if (prefs.theme === 'light') {
    effectiveTheme = 'light';
  } else if (prefs.theme === 'system') {
    effectiveTheme = window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  html.setAttribute('data-theme', effectiveTheme);
  html.setAttribute('data-accent', prefs.accent || 'blue');
  html.setAttribute('data-font-size', prefs.font_size || 'md');
}

interface AppState {
  activeTab: NavTab;
  setActiveTab: (tab: NavTab) => void;

  // Cross-view handoff (e.g. from Todo -> Multi-Agent Team)
  pendingTeamGoal: string;
  setPendingTeamGoal: (goal: string) => void;

  // Preferences & Theme
  preferences: UserPreferences;
  fetchPreferences: () => Promise<void>;
  updatePreferences: (patch: Partial<UserPreferences>) => Promise<void>;
  toggleThemeQuick: () => Promise<void>;

  // Auth
  authChecked: boolean;
  authEnabled: boolean;
  needsSetup: boolean;
  currentUser: AuthUser | null;
  checkAuthStatus: () => Promise<void>;
  completeAuth: (user: AuthUser, token: string) => Promise<void>;
  logout: () => Promise<void>;

  models: ModelConfig[];
  fetchModels: () => Promise<void>;

  conversations: Conversation[];
  activeConversationId: string | null;
  messages: ChatMessage[];
  fetchConversations: () => Promise<void>;
  selectConversation: (id: string) => Promise<void>;
  createConversation: (opts?: Partial<Conversation>) => Promise<string>;
  deleteConversation: (id: string) => Promise<void>;

  prompts: PromptTemplate[];
  fetchPrompts: () => Promise<void>;

  knowledgeBases: KnowledgeBase[];
  fetchKnowledgeBases: () => Promise<void>;

  canvasOpen: boolean;
  activeArtifact: CanvasArtifact | null;
  openCanvas: (artifact: CanvasArtifact) => void;
  closeCanvas: () => void;
  updateActiveArtifactContent: (content: string) => void;

  backendOnline: boolean;
  checkHealth: () => Promise<void>;

  toasts: ToastItem[];
  pushToast: (type: ToastItem['type'], message: string) => void;
  dismissToast: (id: string) => void;
}

export const useAppStore = create<AppState>((set, get) => ({
  activeTab: 'dashboard',
  setActiveTab: (tab) => set({ activeTab: tab }),

  pendingTeamGoal: '',
  setPendingTeamGoal: (goal) => set({ pendingTeamGoal: goal }),

  preferences: DEFAULT_PREFS,
  fetchPreferences: async () => {
    try {
      const prefs = await apiFetch<UserPreferences>('/api/settings/preferences');
      const merged = { ...DEFAULT_PREFS, ...prefs };
      set({ preferences: merged });
      applyPreferencesToDOM(merged);
      try {
        localStorage.setItem('al_theme_cache', JSON.stringify({ theme: merged.theme, accent: merged.accent, font_size: merged.font_size }));
      } catch {
        // ignore
      }
    } catch {
      // keep defaults
    }
  },
  updatePreferences: async (patch) => {
    const optimistic = { ...get().preferences, ...patch };
    set({ preferences: optimistic });
    applyPreferencesToDOM(optimistic);
    try {
      const saved = await apiFetch<UserPreferences>('/api/settings/preferences', {
        method: 'PUT',
        body: JSON.stringify({ values: patch }),
      });
      const merged = { ...DEFAULT_PREFS, ...saved };
      set({ preferences: merged });
      applyPreferencesToDOM(merged);
      try {
        localStorage.setItem('al_theme_cache', JSON.stringify({ theme: merged.theme, accent: merged.accent, font_size: merged.font_size }));
      } catch {
        // ignore
      }
    } catch (err) {
      get().pushToast('error', `保存设置失败: ${(err as Error).message}`);
    }
  },
  toggleThemeQuick: async () => {
    const current = get().preferences.theme;
    const next = current === 'light' ? 'dark' : 'light';
    await get().updatePreferences({ theme: next });
    get().pushToast('info', next === 'light' ? '已切换至浅色主题' : '已切换至深色主题');
  },

  authChecked: false,
  authEnabled: true,
  needsSetup: false,
  currentUser: null,
  checkAuthStatus: async () => {
    try {
      const res = await apiFetch<{
        auth_enabled: boolean;
        needs_setup: boolean;
        authenticated: boolean;
        user: AuthUser | null;
      }>('/api/auth/status');
      set({
        authChecked: true,
        authEnabled: res.auth_enabled,
        needsSetup: res.needs_setup,
        currentUser: res.user,
        backendOnline: true,
      });
    } catch {
      set({ authChecked: true, backendOnline: false });
    }
  },
  completeAuth: async (user, token) => {
    setStoredToken(token);
    set({ currentUser: user, needsSetup: false, authChecked: true });
    await Promise.allSettled([
      get().fetchPreferences(),
      get().fetchModels(),
      get().fetchConversations(),
      get().fetchPrompts(),
      get().fetchKnowledgeBases(),
    ]);
  },
  logout: async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setStoredToken('');
    set({
      currentUser: null,
      models: [],
      conversations: [],
      activeConversationId: null,
      messages: [],
      prompts: [],
      knowledgeBases: [],
    });
  },

  models: [],
  fetchModels: async () => {
    const models = await apiFetch<ModelConfig[]>('/api/models');
    set({ models });
  },

  conversations: [],
  activeConversationId: null,
  messages: [],
  fetchConversations: async () => {
    const conversations = await apiFetch<Conversation[]>('/api/chat/conversations');
    set({ conversations });
    const current = get().activeConversationId;
    if (!current && conversations.length > 0) {
      await get().selectConversation(conversations[0].id);
    }
  },
  selectConversation: async (id: string) => {
    set({ activeConversationId: id });
    const messages = await apiFetch<ChatMessage[]>(`/api/chat/conversations/${id}/messages`);
    set({ messages });
  },
  createConversation: async (opts) => {
    const defaultModel = get().models.find((m) => m.is_default) ?? get().models[0];
    const defaultSys = get().preferences.default_system_prompt;
    const res = await apiFetch<{ id: string }>('/api/chat/conversations', {
      method: 'POST',
      body: JSON.stringify({
        title: opts?.title ?? '新对话',
        model_config_id: opts?.model_config_id ?? defaultModel?.id ?? '',
        system_prompt: opts?.system_prompt ?? defaultSys ?? '',
        kb_id: opts?.kb_id ?? '',
      }),
    });
    await get().fetchConversations();
    await get().selectConversation(res.id);
    return res.id;
  },
  deleteConversation: async (id: string) => {
    await apiFetch(`/api/chat/conversations/${id}`, { method: 'DELETE' });
    const remaining = get().conversations.filter((c) => c.id !== id);
    set({ conversations: remaining });
    if (get().activeConversationId === id) {
      if (remaining.length > 0) {
        await get().selectConversation(remaining[0].id);
      } else {
        set({ activeConversationId: null, messages: [] });
      }
    }
    get().pushToast('success', '对话已删除');
  },

  prompts: [],
  fetchPrompts: async () => {
    const prompts = await apiFetch<PromptTemplate[]>('/api/prompts');
    set({ prompts });
  },

  knowledgeBases: [],
  fetchKnowledgeBases: async () => {
    const knowledgeBases = await apiFetch<KnowledgeBase[]>('/api/kb');
    set({ knowledgeBases });
  },

  canvasOpen: false,
  activeArtifact: null,
  openCanvas: (artifact) => set({ canvasOpen: true, activeArtifact: artifact }),
  closeCanvas: () => set({ canvasOpen: false }),
  updateActiveArtifactContent: (content) =>
    set((state) => ({
      activeArtifact: state.activeArtifact ? { ...state.activeArtifact, content } : null,
    })),

  backendOnline: false,
  checkHealth: async () => {
    try {
      await apiFetch('/api/health');
      set({ backendOnline: true });
    } catch {
      set({ backendOnline: false });
    }
  },

  toasts: [],
  pushToast: (type, message) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    set((state) => ({ toasts: [...state.toasts.slice(-4), { id, type, message }] }));
    setTimeout(() => {
      get().dismissToast(id);
    }, 3600);
  },
  dismissToast: (id) =>
    set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) })),
}));
