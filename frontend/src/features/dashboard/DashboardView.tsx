import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Bot,
  CheckCircle2,
  Circle,
  FolderGit2,
  MessageSquarePlus,
  Network,
  Pin,
  Plus,
  Rocket,
  Sparkles,
  StickyNote,
  Trash2,
} from 'lucide-react';
import { apiFetch } from '../../api/client';
import { useAppStore } from '../../stores/useAppStore';
import type { DashboardSummary, NoteTodoItem } from '../../types';

function greetingText(): string {
  const h = new Date().getHours();
  if (h < 6) return '夜深了，注意休息';
  if (h < 12) return '早上好';
  if (h < 14) return '中午好';
  if (h < 18) return '下午好';
  return '晚上好';
}

export const DashboardView: React.FC = () => {
  const {
    setActiveTab,
    createConversation,
    selectConversation,
    setPendingTeamGoal,
    currentUser,
    pushToast,
  } = useAppStore();

  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [notes, setNotes] = useState<NoteTodoItem[]>([]);
  const [noteFilter, setNoteFilter] = useState<'todo' | 'note'>('todo');
  const [newTitle, setNewTitle] = useState('');
  const [newContent, setNewContent] = useState('');
  const [newPriority, setNewPriority] = useState<'low' | 'medium' | 'high'>('medium');

  const loadData = useCallback(async () => {
    try {
      const [sum, list] = await Promise.all([
        apiFetch<DashboardSummary>('/api/settings/dashboard'),
        apiFetch<NoteTodoItem[]>('/api/notes'),
      ]);
      setSummary(sum);
      setNotes(list);
    } catch {
      // ignore transient error
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleCreateNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    try {
      await apiFetch('/api/notes', {
        method: 'POST',
        body: JSON.stringify({
          kind: noteFilter,
          title: newTitle.trim(),
          content: newContent.trim(),
          priority: newPriority,
        }),
      });
      setNewTitle('');
      setNewContent('');
      await loadData();
    } catch (err) {
      pushToast('error', (err as Error).message);
    }
  };

  const handleToggleDone = async (item: NoteTodoItem) => {
    await apiFetch(`/api/notes/${item.id}`, {
      method: 'PUT',
      body: JSON.stringify({ is_done: !item.is_done }),
    });
    await loadData();
  };

  const handleTogglePin = async (item: NoteTodoItem) => {
    await apiFetch(`/api/notes/${item.id}`, {
      method: 'PUT',
      body: JSON.stringify({ is_pinned: !item.is_pinned }),
    });
    await loadData();
  };

  const handleDeleteNote = async (id: string) => {
    await apiFetch(`/api/notes/${id}`, { method: 'DELETE' });
    await loadData();
  };

  const dispatchToTeam = (item: NoteTodoItem) => {
    const goal = item.content ? `${item.title}\n补充背景：${item.content}` : item.title;
    setPendingTeamGoal(goal);
    setActiveTab('team');
    pushToast('info', '已将该任务发送到多 Agent 指挥中心');
  };

  const filteredNotes = notes.filter((n) => n.kind === noteFilter);

  return (
    <div className="flex-1 overflow-y-auto p-6">
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Hero Greeting */}
        <div className="glass-card rounded-2xl p-6 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-blue-500/15 border border-blue-500/25 text-blue-400 text-[11px] font-medium">
              <Sparkles className="w-3 h-3" />
              个人 AI 协同工作台
            </div>
            <h1 className="text-2xl font-semibold text-slate-100">
              {greetingText()}，{currentUser?.display_name || '探索者'}
            </h1>
            <p className="text-xs text-slate-400">
              这里集成了多 Agent 指挥官、知识库 RAG、代码工程模式与日常待办，让 AI 团队真正为你打工。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => setActiveTab('team')}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-violet-600 to-blue-600 hover:from-violet-500 hover:to-blue-500 text-white text-xs font-medium shadow-lg shadow-violet-500/20 transition-all"
            >
              <Network className="w-4 h-4" />
              启动多 Agent 团队
            </button>
            <button
              type="button"
              onClick={async () => {
                await createConversation();
                setActiveTab('chat');
              }}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-slate-100 text-xs font-medium transition-colors"
            >
              <MessageSquarePlus className="w-4 h-4 text-sky-400" />
              新建对话
            </button>
          </div>
        </div>

        {/* KPI Cards */}
        {summary && (
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3.5">
            {[
              { label: '已接入模型', value: summary.counts.models, icon: Bot, color: 'text-sky-400', tab: 'settings' as const },
              { label: '在线专家 Agent', value: summary.counts.agents, icon: Network, color: 'text-violet-400', tab: 'team' as const },
              { label: '协作任务', value: summary.counts.team_runs, icon: Rocket, color: 'text-amber-400', tab: 'team' as const },
              { label: '知识库文档', value: summary.counts.documents, icon: BookOpen, color: 'text-emerald-400', tab: 'knowledge' as const },
              { label: '待办事项', value: summary.counts.todos_open, icon: CheckCircle2, color: 'text-rose-400', tab: 'dashboard' as const },
            ].map((card) => {
              const Icon = card.icon;
              return (
                <button
                  key={card.label}
                  type="button"
                  onClick={() => setActiveTab(card.tab)}
                  className="glass-card rounded-xl p-4 text-left transition-all hover:-translate-y-0.5"
                >
                  <div className="flex items-center justify-between text-xs text-slate-400 mb-2">
                    <span>{card.label}</span>
                    <Icon className={`w-4 h-4 ${card.color}`} />
                  </div>
                  <div className="text-2xl font-semibold text-slate-100">{card.value}</div>
                </button>
              );
            })}
          </div>
        )}

        {/* Main 2-Column Body */}
        <div className="grid grid-cols-1 lg:grid-cols-5 gap-5">
          {/* Left: Personal Todos & Quick Notes (3 cols) */}
          <div className="lg:col-span-3 glass-card rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1 bg-slate-950/70 p-1 rounded-lg border border-white/[0.06]">
                <button
                  type="button"
                  onClick={() => setNoteFilter('todo')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium ${
                    noteFilter === 'todo' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  我的待办
                </button>
                <button
                  type="button"
                  onClick={() => setNoteFilter('note')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium ${
                    noteFilter === 'note' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <StickyNote className="w-3.5 h-3.5" />
                  灵感便签
                </button>
              </div>
              <span className="text-[11px] text-slate-500">点击右侧火箭可一键派发给多 Agent 团队</span>
            </div>

            <form onSubmit={handleCreateNote} className="space-y-2">
              <div className="flex gap-2">
                <input
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder={noteFilter === 'todo' ? '添加一项待办任务...' : '记录一条灵感或想法...'}
                  className="flex-1 bg-slate-950/80 border border-white/[0.08] rounded-xl px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-blue-500"
                />
                {noteFilter === 'todo' && (
                  <select
                    value={newPriority}
                    onChange={(e) => setNewPriority(e.target.value as 'low' | 'medium' | 'high')}
                    className="bg-slate-950/80 border border-white/[0.08] rounded-xl px-2.5 py-2 text-xs text-slate-200"
                  >
                    <option value="high">高优</option>
                    <option value="medium">普通</option>
                    <option value="low">低优</option>
                  </select>
                )}
                <button
                  type="submit"
                  className="flex items-center gap-1 px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  添加
                </button>
              </div>
              {noteFilter === 'note' && (
                <textarea
                  rows={2}
                  value={newContent}
                  onChange={(e) => setNewContent(e.target.value)}
                  placeholder="补充细节（可选）..."
                  className="w-full bg-slate-950/80 border border-white/[0.08] rounded-xl px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-blue-500 resize-none"
                />
              )}
            </form>

            <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
              {filteredNotes.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500">
                  {noteFilter === 'todo' ? '暂无待办，添加一个任务试试吧。' : '暂无灵感便签，随时记下你的好点子。'}
                </div>
              ) : (
                filteredNotes.map((item) => (
                  <div
                    key={item.id}
                    className="group flex items-start justify-between gap-3 p-3 rounded-xl bg-slate-950/60 border border-white/[0.06] hover:border-blue-500/30 transition-colors"
                  >
                    <div className="flex items-start gap-2.5 min-w-0 flex-1">
                      {item.kind === 'todo' && (
                        <button
                          type="button"
                          onClick={() => handleToggleDone(item)}
                          className="mt-0.5 text-slate-400 hover:text-emerald-400 shrink-0"
                        >
                          {item.is_done ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                          ) : (
                            <Circle className="w-4 h-4" />
                          )}
                        </button>
                      )}
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span
                            className={`text-xs font-medium break-words ${
                              item.is_done ? 'line-through text-slate-500' : 'text-slate-100'
                            }`}
                          >
                            {item.title}
                          </span>
                          {item.kind === 'todo' && item.priority === 'high' && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/25">
                              高优
                            </span>
                          )}
                        </div>
                        {item.content && (
                          <p className="text-[11px] text-slate-400 mt-1 whitespace-pre-wrap break-words">
                            {item.content}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => dispatchToTeam(item)}
                        title="派发给多 Agent 团队执行"
                        className="p-1.5 rounded-lg hover:bg-violet-500/20 text-violet-400 transition-colors"
                      >
                        <Rocket className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleTogglePin(item)}
                        title={item.is_pinned ? '取消置顶' : '置顶'}
                        className={`p-1.5 rounded-lg hover:bg-white/[0.08] ${
                          item.is_pinned ? 'text-amber-400' : 'text-slate-500'
                        }`}
                      >
                        <Pin className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteNote(item.id)}
                        title="删除"
                        className="p-1.5 rounded-lg hover:bg-white/[0.08] text-slate-500 hover:text-rose-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Right: Quick Launch & Recent Activity (2 cols) */}
          <div className="lg:col-span-2 space-y-5">
            {/* Quick Scenarios */}
            <div className="glass-card rounded-2xl p-5 space-y-3">
              <h2 className="text-xs font-semibold text-slate-200 uppercase tracking-wider">
                常用工作流快捷入口
              </h2>
              <div className="grid grid-cols-2 gap-2.5">
                {[
                  { label: '工程代码模式', desc: '浏览/编辑/Agent', icon: FolderGit2, tab: 'workspace' as const, color: 'text-sky-400' },
                  { label: '本地知识库', desc: '离线 RAG 检索', icon: BookOpen, tab: 'knowledge' as const, color: 'text-emerald-400' },
                  { label: 'Prompt 模板', desc: '变量复用库', icon: Sparkles, tab: 'prompts' as const, color: 'text-amber-400' },
                  { label: 'DAG 工作流', desc: '拖拽编排节点', icon: Network, tab: 'workflow' as const, color: 'text-violet-400' },
                ].map((q) => {
                  const Icon = q.icon;
                  return (
                    <button
                      key={q.label}
                      type="button"
                      onClick={() => setActiveTab(q.tab)}
                      className="p-3 rounded-xl bg-slate-950/60 border border-white/[0.06] hover:border-blue-500/35 text-left transition-all"
                    >
                      <Icon className={`w-4 h-4 ${q.color} mb-1.5`} />
                      <div className="text-xs font-medium text-slate-100">{q.label}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5">{q.desc}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Recent Conversations */}
            <div className="glass-card rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold text-slate-200 uppercase tracking-wider">
                  最近对话
                </h2>
                <button
                  type="button"
                  onClick={() => setActiveTab('chat')}
                  className="text-[11px] text-blue-400 hover:underline flex items-center gap-0.5"
                >
                  全部 <ArrowRight className="w-3 h-3" />
                </button>
              </div>
              <div className="space-y-1.5">
                {summary?.recent_conversations?.length ? (
                  summary.recent_conversations.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={async () => {
                        await selectConversation(c.id);
                        setActiveTab('chat');
                      }}
                      className="w-full flex items-center justify-between px-3 py-2 rounded-lg hover:bg-white/[0.05] text-xs text-slate-300 text-left"
                    >
                      <span className="truncate">{c.title}</span>
                      <span className="text-[10px] text-slate-500 shrink-0 ml-2">
                        {new Date(c.updated_at).toLocaleDateString('zh-CN')}
                      </span>
                    </button>
                  ))
                ) : (
                  <div className="text-xs text-slate-500 py-2">暂无最近对话</div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default DashboardView;
