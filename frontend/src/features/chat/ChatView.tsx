import React, { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Bot,
  FileText,
  MessageSquarePlus,
  Send,
  Sparkles,
  Square,
  Trash2,
  User,
} from 'lucide-react';
import { apiFetch, streamSSE } from '../../api/client';
import { MarkdownRenderer } from '../../components/MarkdownRenderer';
import { useAppStore } from '../../stores/useAppStore';
import type { ChatMessage, Citation, PromptTemplate } from '../../types';

export const ChatView: React.FC = () => {
  const {
    models,
    conversations,
    activeConversationId,
    messages,
    prompts,
    knowledgeBases,
    fetchConversations,
    selectConversation,
    createConversation,
    deleteConversation,
    setActiveTab,
    openCanvas,
  } = useAppStore();

  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [streamContent, setStreamContent] = useState('');
  const [streamCitations, setStreamCitations] = useState<Citation[]>([]);
  const [localMessages, setLocalMessages] = useState<ChatMessage[]>([]);
  const [errorMsg, setErrorMsg] = useState('');
  const [promptModalOpen, setPromptModalOpen] = useState(false);
  const [selectedPrompt, setSelectedPrompt] = useState<PromptTemplate | null>(null);
  const [varValues, setVarValues] = useState<Record<string, string>>({});

  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setLocalMessages(messages);
  }, [messages]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [localMessages, streamContent]);

  const activeConv = conversations.find((c) => c.id === activeConversationId);

  const handleUpdateConvField = async (patch: { model_config_id?: string; kb_id?: string }) => {
    if (!activeConversationId) return;
    await apiFetch(`/api/chat/conversations/${activeConversationId}`, {
      method: 'PUT',
      body: JSON.stringify(patch),
    });
    await fetchConversations();
  };

  const handleSend = async () => {
    const text = input.trim();
    if (!text || streaming) return;
    if (models.length === 0) {
      setErrorMsg('尚未配置大模型，请先前往「模型设置」添加一个模型。');
      return;
    }

    setErrorMsg('');
    let convId = activeConversationId;
    if (!convId) {
      convId = await createConversation();
    }

    const tempUserMsg: ChatMessage = {
      id: `temp-${Date.now()}`,
      conversation_id: convId,
      role: 'user',
      content: text,
      citations: [],
      created_at: new Date().toISOString(),
    };
    setLocalMessages((prev) => [...prev, tempUserMsg]);
    setInput('');
    setStreaming(true);
    setStreamContent('');
    setStreamCitations([]);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      await streamSSE(
        '/api/chat/stream',
        {
          conversation_id: convId,
          content: text,
          model_config_id: activeConv?.model_config_id || undefined,
          kb_id: activeConv?.kb_id || undefined,
        },
        (evt) => {
          if (evt.type === 'citations') {
            setStreamCitations((evt.citations as Citation[]) ?? []);
          } else if (evt.type === 'delta') {
            setStreamContent((prev) => prev + String(evt.content ?? ''));
          } else if (evt.type === 'error') {
            setErrorMsg(String(evt.message ?? '生成失败'));
          }
        },
        controller.signal,
      );
      await selectConversation(convId);
      await fetchConversations();
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setErrorMsg(String(err));
      }
    } finally {
      setStreaming(false);
      setStreamContent('');
      setStreamCitations([]);
      abortRef.current = null;
    }
  };

  const handleStop = () => {
    abortRef.current?.abort();
  };

  const applyPromptTemplate = () => {
    if (!selectedPrompt) return;
    let rendered = selectedPrompt.content;
    for (const v of selectedPrompt.variables) {
      rendered = rendered.replaceAll(`{{${v}}}`, varValues[v] ?? '');
    }
    setInput((prev) => (prev ? `${prev}\n\n${rendered}` : rendered));
    setPromptModalOpen(false);
    setSelectedPrompt(null);
    setVarValues({});
  };

  return (
    <div className="flex h-full min-w-0 flex-1">
      {/* Conversations sidebar */}
      <div className="w-64 border-r border-white/[0.07] glass-panel flex flex-col shrink-0">
        <div className="p-3 border-b border-white/[0.06]">
          <button
            type="button"
            onClick={() => createConversation()}
            className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white text-xs font-medium shadow-md shadow-blue-500/20 transition-all"
          >
            <MessageSquarePlus className="w-4 h-4" />
            新建对话
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {conversations.length === 0 ? (
            <p className="text-xs text-slate-500 text-center py-8">暂无历史对话</p>
          ) : (
            conversations.map((conv) => (
              <div
                key={conv.id}
                onClick={() => selectConversation(conv.id)}
                className={`group flex items-center justify-between px-3 py-2 rounded-xl cursor-pointer text-xs transition-all ${
                  conv.id === activeConversationId
                    ? 'bg-white/[0.08] text-white border border-white/[0.08]'
                    : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-200 border border-transparent'
                }`}
              >
                <span className="truncate">{conv.title}</span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    deleteConversation(conv.id);
                  }}
                  className="opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-white/[0.08] text-slate-400 hover:text-rose-400"
                  title="删除对话"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Main chat area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top bar */}
        <header className="h-12 px-4 border-b border-white/[0.07] glass-panel flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <select
              value={activeConv?.model_config_id ?? ''}
              onChange={(e) => handleUpdateConvField({ model_config_id: e.target.value })}
              className="bg-slate-950/80 border border-white/[0.08] rounded-lg px-2.5 py-1 text-xs text-slate-200 focus:outline-none focus:border-blue-500"
            >
              <option value="">默认模型</option>
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ({m.provider})
                </option>
              ))}
            </select>

            <div className="flex items-center gap-1.5 text-xs text-slate-400">
              <BookOpen className="w-3.5 h-3.5 text-emerald-400" />
              <select
                value={activeConv?.kb_id ?? ''}
                onChange={(e) => handleUpdateConvField({ kb_id: e.target.value })}
                className="bg-slate-950/80 border border-white/[0.08] rounded-lg px-2.5 py-1 text-xs text-slate-200 focus:outline-none focus:border-blue-500"
              >
                <option value="">不挂载知识库</option>
                {knowledgeBases.map((kb) => (
                  <option key={kb.id} value={kb.id}>
                    知识库: {kb.name} ({kb.doc_count} 文件)
                  </option>
                ))}
              </select>
            </div>
          </div>

          <button
            type="button"
            onClick={() =>
              openCanvas({
                title: '新建草稿',
                artifact_type: 'markdown',
                language: 'markdown',
                content: '# 工作区草稿\n\n在这里编写或预览文档、HTML、Mermaid 图表。',
              })
            }
            className="text-xs px-3 py-1 rounded-lg border border-white/[0.08] bg-white/[0.04] hover:bg-white/[0.08] text-slate-200 transition-colors"
          >
            打开 Canvas
          </button>
        </header>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto px-6 py-6 space-y-6">
          {localMessages.length === 0 && !streaming && (
            <div className="h-full flex flex-col items-center justify-center text-center max-w-xl mx-auto">
              <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-blue-500/20 to-violet-500/20 border border-blue-400/30 flex items-center justify-center mb-4 shadow-lg shadow-blue-500/10">
                <Sparkles className="w-7 h-7 text-blue-400" />
              </div>
              <h2 className="text-xl font-semibold text-slate-100 mb-2">AL 工作台已就绪</h2>
              <p className="text-sm text-slate-400 mb-6 leading-relaxed">
                支持 OpenAI 兼容接口、Google Gemini 与本地 Ollama 模型；可随时切换至「工程模式」编辑代码、挂载本地知识库或在右侧 Canvas 中预览作品。
              </p>
              <div className="grid grid-cols-3 gap-3 w-full text-left">
                <button
                  type="button"
                  onClick={() => setActiveTab('workspace')}
                  className="glass-card p-3.5 rounded-xl transition-all hover:-translate-y-0.5"
                >
                  <div className="text-xs font-medium text-sky-300 mb-1">工程模式</div>
                  <div className="text-[11px] text-slate-400">打开本地项目树与 AI 编程助手</div>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('knowledge')}
                  className="glass-card p-3.5 rounded-xl transition-all hover:-translate-y-0.5"
                >
                  <div className="text-xs font-medium text-emerald-300 mb-1">本地知识库</div>
                  <div className="text-[11px] text-slate-400">上传文档构建离线 RAG 检索</div>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('settings')}
                  className="glass-card p-3.5 rounded-xl transition-all hover:-translate-y-0.5"
                >
                  <div className="text-xs font-medium text-violet-300 mb-1">模型设置</div>
                  <div className="text-[11px] text-slate-400">
                    {models.length > 0 ? `已接入 ${models.length} 个模型` : '配置您的第一个大模型'}
                  </div>
                </button>
              </div>
            </div>
          )}

          {localMessages.map((msg) => (
            <div key={msg.id} className="flex gap-3.5 max-w-4xl mx-auto">
              <div
                className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                  msg.role === 'user'
                    ? 'bg-slate-800/90 text-slate-200 border border-white/[0.08]'
                    : 'bg-gradient-to-br from-blue-500/25 to-indigo-500/25 text-blue-300 border border-blue-400/30'
                }`}
              >
                {msg.role === 'user' ? <User className="w-4 h-4" /> : <Bot className="w-4 h-4" />}
              </div>
              <div
                className={`flex-1 min-w-0 ${
                  msg.role === 'user'
                    ? 'bg-white/[0.04] border border-white/[0.06] rounded-2xl px-4 py-3'
                    : ''
                }`}
              >
                {msg.citations && msg.citations.length > 0 && (
                  <div className="mb-2 flex flex-wrap gap-1.5">
                    {msg.citations.map((c, idx) => (
                      <span
                        key={c.chunk_id + idx}
                        title={c.content}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/25 text-[11px] text-emerald-300"
                      >
                        <FileText className="w-3 h-3" />
                        {c.filename} ({c.score})
                      </span>
                    ))}
                  </div>
                )}
                {msg.role === 'user' ? (
                  <div className="text-sm text-slate-100 whitespace-pre-wrap leading-relaxed">
                    {msg.content}
                  </div>
                ) : (
                  <MarkdownRenderer content={msg.content} />
                )}
              </div>
            </div>
          ))}

          {streaming && (
            <div className="flex gap-3 max-w-4xl mx-auto">
              <div className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 bg-blue-600/20 text-blue-400 border border-blue-500/30">
                <Bot className="w-4 h-4 animate-pulse" />
              </div>
              <div className="flex-1 min-w-0">
                {streamCitations.length > 0 && (
                  <div className="mb-2 flex flex-wrap gap-1.5">
                    {streamCitations.map((c, idx) => (
                      <span
                        key={c.chunk_id + idx}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/25 text-[11px] text-emerald-300"
                      >
                        <FileText className="w-3 h-3" />
                        {c.filename}
                      </span>
                    ))}
                  </div>
                )}
                <MarkdownRenderer content={streamContent || '思考中...'} />
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="max-w-4xl mx-auto px-4 py-2.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
              {errorMsg}
            </div>
          )}
          <div ref={bottomRef} />
        </div>

        {/* Input box */}
        <div className="p-4 border-t border-slate-800 bg-slate-900/40">
          <div className="max-w-4xl mx-auto">
            <div className="flex items-center gap-2 mb-2">
              <button
                type="button"
                onClick={() => setPromptModalOpen(true)}
                className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-xs text-slate-300"
              >
                <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                使用 Prompt 模板
              </button>
            </div>
            <div className="flex gap-2 items-end bg-slate-900 border border-slate-700 rounded-xl p-2 focus-within:border-blue-500">
              <textarea
                rows={3}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleSend();
                  }
                }}
                placeholder="输入问题或指令... (Enter 发送，Shift + Enter 换行)"
                className="flex-1 bg-transparent text-sm text-slate-100 placeholder-slate-500 focus:outline-none resize-none px-2 py-1"
              />
              {streaming ? (
                <button
                  type="button"
                  onClick={handleStop}
                  className="p-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white"
                  title="停止生成"
                >
                  <Square className="w-4 h-4" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleSend}
                  disabled={!input.trim()}
                  className="p-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white transition-colors"
                  title="发送"
                >
                  <Send className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Prompt selector modal */}
      {promptModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-slate-900 border border-slate-700 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-100">选择 Prompt 模板</h3>
              <button
                type="button"
                onClick={() => {
                  setPromptModalOpen(false);
                  setSelectedPrompt(null);
                }}
                className="text-xs text-slate-400 hover:text-white"
              >
                关闭
              </button>
            </div>
            {!selectedPrompt ? (
              <div className="space-y-2 max-h-80 overflow-y-auto">
                {prompts.map((p) => (
                  <div
                    key={p.id}
                    onClick={() => setSelectedPrompt(p)}
                    className="p-3 rounded-lg border border-slate-800 hover:border-blue-500/60 bg-slate-950/60 cursor-pointer"
                  >
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-sm font-medium text-slate-100">{p.title}</span>
                      <span className="text-[11px] px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                        {p.category}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400">{p.description}</p>
                  </div>
                ))}
              </div>
            ) : (
              <div className="space-y-3">
                <div className="text-sm font-medium text-blue-400">{selectedPrompt.title}</div>
                {selectedPrompt.variables.length === 0 ? (
                  <p className="text-xs text-slate-400">该模板无需填写变量，点击确认即可填入。</p>
                ) : (
                  selectedPrompt.variables.map((v) => (
                    <div key={v}>
                      <label className="block text-xs text-slate-300 mb-1">{v}</label>
                      <textarea
                        rows={2}
                        value={varValues[v] ?? ''}
                        onChange={(e) => setVarValues((prev) => ({ ...prev, [v]: e.target.value }))}
                        className="w-full bg-slate-950 border border-slate-700 rounded-md px-3 py-1.5 text-xs text-slate-100"
                      />
                    </div>
                  ))
                )}
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setSelectedPrompt(null)}
                    className="px-3 py-1.5 rounded-md text-xs text-slate-300 hover:bg-slate-800"
                  >
                    返回
                  </button>
                  <button
                    type="button"
                    onClick={applyPromptTemplate}
                    className="px-3 py-1.5 rounded-md text-xs bg-blue-600 hover:bg-blue-500 text-white"
                  >
                    填入输入框
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
