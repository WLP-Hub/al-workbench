import { create } from 'zustand';
import { apiFetch } from '../api/client';
import type {
  CanvasArtifact,
  ChatMessage,
  Conversation,
  KnowledgeBase,
  ModelConfig,
  NavTab,
  PromptTemplate,
} from '../types';

interface AppState {
  activeTab: NavTab;
  setActiveTab: (tab: NavTab) => void;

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
}

export const useAppStore = create<AppState>((set, get) => ({
  activeTab: 'chat',
  setActiveTab: (tab) => set({ activeTab: tab }),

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
    const res = await apiFetch<{ id: string }>('/api/chat/conversations', {
      method: 'POST',
      body: JSON.stringify({
        title: opts?.title ?? '新对话',
        model_config_id: opts?.model_config_id ?? defaultModel?.id ?? '',
        system_prompt: opts?.system_prompt ?? '',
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
}));
