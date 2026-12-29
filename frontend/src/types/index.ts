export type NavTab =
  | 'chat'
  | 'workspace'
  | 'prompts'
  | 'knowledge'
  | 'workflow'
  | 'logs'
  | 'settings';

export interface AuthUser {
  id: string;
  username: string;
  display_name: string;
  role: 'admin' | 'user';
}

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

export interface LogsOverview {
  uptime_seconds: number;
  access_total: number;
  access_24h: number;
  error_24h: number;
  avg_latency_ms: number;
  audit_total: number;
  audit_24h: number;
  sys_warn_err: number;
  models_count: number;
  kb_count: number;
  conv_count: number;
  msg_count: number;
  db_size_bytes: number;
  logs_size_bytes: number;
}

export interface AccessLogItem {
  id: string;
  request_id: string;
  user_id: string;
  username: string;
  method: string;
  path: string;
  query: string;
  status_code: number;
  duration_ms: number;
  ip: string;
  user_agent: string;
  created_at: string;
}

export interface AuditLogItem {
  id: string;
  user_id: string;
  username: string;
  action: string;
  resource_type: string;
  resource_id: string;
  summary: string;
  detail: Record<string, unknown>;
  ip: string;
  status: string;
  created_at: string;
}

export interface SystemLogItem {
  id: string;
  level: string;
  logger_name: string;
  message: string;
  module: string;
  extra: string;
  created_at: string;
}

export interface PagedResult<T> {
  total: number;
  page: number;
  page_size: number;
  items: T[];
}

export interface ToastItem {
  id: string;
  type: 'success' | 'error' | 'info';
  message: string;
}
