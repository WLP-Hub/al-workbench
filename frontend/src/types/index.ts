export type NavTab = 'chat' | 'workspace' | 'prompts' | 'knowledge' | 'workflow' | 'settings';

export interface WorkspaceNode {
  name: string;
  path: string;
  is_dir: boolean;
  size?: number;
  children?: WorkspaceNode[];
}

export interface OpenEditorTab {
  path: string;
  name: string;
  ext: string;
  content: string;
  savedContent: string;
}

export type ProviderType = 'openai' | 'gemini' | 'ollama';

export interface ModelConfig {
  id: string;
  name: string;
  provider: ProviderType;
  model_id: string;
  base_url: string;
  has_api_key: boolean;
  api_key_masked: string;
  temperature: number;
  max_tokens: number;
  is_default: boolean;
  created_at: string;
}

export interface Conversation {
  id: string;
  title: string;
  model_config_id: string;
  system_prompt: string;
  kb_id: string;
  created_at: string;
  updated_at: string;
}

export interface Citation {
  chunk_id: string;
  doc_id: string;
  filename: string;
  content: string;
  score: number;
}

export interface ChatMessage {
  id: string;
  conversation_id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  citations: Citation[];
  created_at: string;
}

export interface PromptTemplate {
  id: string;
  title: string;
  category: string;
  description: string;
  content: string;
  variables: string[];
  created_at: string;
  updated_at: string;
}

export interface KnowledgeBase {
  id: string;
  name: string;
  description: string;
  embedding_provider: string;
  doc_count: number;
  chunk_count: number;
  created_at: string;
}

export interface KBDocument {
  id: string;
  kb_id: string;
  filename: string;
  file_size: number;
  chunk_count: number;
  status: string;
  created_at: string;
}

export interface CanvasArtifact {
  id?: string;
  title: string;
  artifact_type: 'code' | 'html' | 'markdown' | 'mermaid' | 'svg';
  language: string;
  content: string;
  version?: number;
}

export interface WorkflowItem {
  id: string;
  name: string;
  description: string;
  nodes: Record<string, unknown>[];
  edges: Record<string, unknown>[];
  created_at: string;
  updated_at: string;
}
