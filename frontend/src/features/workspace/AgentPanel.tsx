import React, { useEffect, useRef, useState } from 'react';
import {
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  FileEdit,
  FileSearch,
  FolderTree,
  Loader2,
  Send,
  Shield,
  ShieldAlert,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  User,
  XCircle,
} from 'lucide-react';
import { streamSSE } from '../../api/client';
import { MarkdownRenderer } from '../../components/MarkdownRenderer';
import { useAppStore } from '../../stores/useAppStore';

interface PlanStep {
  title: string;
  status: 'pending' | 'in_progress' | 'done' | 'failed';
}

interface ToolCallItem {
  kind: 'tool';
  id: string;
  name: string;
  args: Record<string, unknown>;
  status: 'running' | 'done' | 'error';
  result?: string;
}

interface TextBlockItem {
  kind: 'text';
  content: string;
}

type TimelineBlock = ToolCallItem | TextBlockItem;

interface AgentTurn {
  id: string;
  role: 'user' | 'agent';
  blocks: TimelineBlock[];
}

interface AgentPanelProps {
  rootPath: string;
  activeFilePath: string;
  activeFileContent: string;
  onFileChanged: (changedPath: string) => void;
}

function toolLabel(name: string, args: Record<string, unknown>): string {
  if (name === 'list_files') return `浏览目录 ${String(args.path ?? '.')}`;
  if (name === 'read_file') return `读取文件 ${String(args.path ?? '')}`;
  if (name === 'search_code') return `搜索代码 "${String(args.query ?? '')}"`;
  if (name === 'write_file') return `写入文件 ${String(args.path ?? '')}`;
  if (name === 'edit_file') return `编辑文件 ${String(args.path ?? '')}`;
  if (name === 'run_command') return `执行命令 ${String(args.command ?? '')}`;
  if (name === 'update_plan') return '更新任务步骤清单';
  return name;
}

function ToolIcon({ name }: { name: string }) {
  if (name === 'list_files') return <FolderTree className="w-3.5 h-3.5 text-amber-400" />;
  if (name === 'read_file' || name === 'search_code')
    return <FileSearch className="w-3.5 h-3.5 text-sky-400" />;
  if (name === 'write_file' || name === 'edit_file')
    return <FileEdit className="w-3.5 h-3.5 text-violet-400" />;
  if (name === 'run_command') return <Terminal className="w-3.5 h-3.5 text-emerald-400" />;
  return <Sparkles className="w-3.5 h-3.5 text-blue-400" />;
}

export const AgentPanel: React.FC<AgentPanelProps> = ({
  rootPath,
  activeFilePath,
  activeFileContent,
  onFileChanged,
}) => {
  const models = useAppStore((s) => s.models);

  const [modelId, setModelId] = useState('');
  const [readOnly, setReadOnly] = useState(false);
  const [input, setInput] = useState('');
  const [running, setRunning] = useState(false);
  const [planSteps, setPlanSteps] = useState<PlanStep[]>([]);
  const [planCollapsed, setPlanCollapsed] = useState(false);
  const [turns, setTurns] = useState<AgentTurn[]>([]);
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});

  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [turns, planSteps]);

  const runGoal = async (goalOverride?: string) => {
    const goal = (goalOverride ?? input).trim();
    if (!goal || running || !rootPath) return;

    if (!goalOverride) setInput('');
    const userTurn: AgentTurn = {
      id: `u-${Date.now()}`,
      role: 'user',
      blocks: [{ kind: 'text', content: goal }],
    };
    const agentTurnId = `a-${Date.now()}`;
    const initialAgentTurn: AgentTurn = {
      id: agentTurnId,
      role: 'agent',
      blocks: [],
    };

    // Build concise history for multi-turn context
    const history = turns.map((t) => ({
      role: t.role === 'user' ? 'user' : 'assistant',
      content: t.blocks
        .filter((b): b is TextBlockItem => b.kind === 'text')
        .map((b) => b.content)
        .join('\n'),
    }));

    setTurns((prev) => [...prev, userTurn, initialAgentTurn]);
    setRunning(true);

    const controller = new AbortController();
    abortRef.current = controller;

    const appendBlock = (updater: (blocks: TimelineBlock[]) => TimelineBlock[]) => {
      setTurns((prev) =>
        prev.map((t) => (t.id === agentTurnId ? { ...t, blocks: updater(t.blocks) } : t)),
      );
    };

    try {
      await streamSSE(
        '/api/agent/run',
        {
          root: rootPath,
          goal,
          active_file_path: activeFilePath,
          active_file_content: activeFileContent,
          history,
          model_config_id: modelId || undefined,
          read_only: readOnly,
        },
        (evt) => {
          if (evt.type === 'plan_update') {
            setPlanSteps((evt.steps as PlanStep[]) ?? []);
          } else if (evt.type === 'tool_start') {
            const tc: ToolCallItem = {
              kind: 'tool',
              id: String(evt.id),
              name: String(evt.name),
              args: (evt.args as Record<string, unknown>) ?? {},
              status: 'running',
            };
            appendBlock((blocks) => [...blocks, tc]);
          } else if (evt.type === 'tool_end') {
            const tid = String(evt.id);
            const ok = Boolean(evt.ok);
            const res = String(evt.result ?? '');
            appendBlock((blocks) =>
              blocks.map((b) =>
                b.kind === 'tool' && b.id === tid
                  ? { ...b, status: ok ? 'done' : 'error', result: res }
                  : b,
              ),
            );
          } else if (evt.type === 'file_changed') {
            onFileChanged(String(evt.path ?? ''));
          } else if (evt.type === 'assistant_delta') {
            const delta = String(evt.content ?? '');
            appendBlock((blocks) => {
              const last = blocks[blocks.length - 1];
              if (last && last.kind === 'text') {
                return [...blocks.slice(0, -1), { kind: 'text', content: last.content + delta }];
              }
              return [...blocks, { kind: 'text', content: delta }];
            });
          } else if (evt.type === 'error') {
            appendBlock((blocks) => [
              ...blocks,
              { kind: 'text', content: `\n> **执行出错**: ${String(evt.message ?? '')}` },
            ]);
          }
        },
        controller.signal,
      );
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        appendBlock((blocks) => [
          ...blocks,
          { kind: 'text', content: `\n> **请求失败**: ${String(err)}` },
        ]);
      }
    } finally {
      setRunning(false);
      abortRef.current = null;
    }
  };

  return (
    <aside className="w-[380px] xl:w-[440px] border-l border-white/[0.07] glass-panel flex flex-col shrink-0">
      {/* Header */}
      <div className="h-11 px-3 border-b border-white/[0.07] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2">
          <div className="w-6 h-6 rounded-lg bg-gradient-to-br from-violet-500/30 to-blue-500/30 border border-violet-400/30 flex items-center justify-center">
            <Bot className="w-3.5 h-3.5 text-violet-300" />
          </div>
          <span className="text-xs font-semibold text-slate-100">自主工程 Agent</span>
          {running && (
            <span className="flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-full bg-blue-500/20 text-blue-300 border border-blue-400/30">
              <Loader2 className="w-2.5 h-2.5 animate-spin" />
              运行中
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setReadOnly((v) => !v)}
            title={readOnly ? '当前为只读安全模式（禁止改文件和执行命令）' : '当前为自主模式（允许读写文件与执行命令）'}
            className={`flex items-center gap-1 px-2 py-1 rounded-md text-[11px] border transition-colors ${
              readOnly
                ? 'bg-amber-500/15 border-amber-500/30 text-amber-300'
                : 'bg-emerald-500/10 border-emerald-500/25 text-emerald-300'
            }`}
          >
            {readOnly ? <ShieldAlert className="w-3 h-3" /> : <Shield className="w-3 h-3" />}
            {readOnly ? '只读' : '自主'}
          </button>

          <select
            value={modelId}
            onChange={(e) => setModelId(e.target.value)}
            className="bg-slate-950/80 border border-white/[0.08] rounded-md px-2 py-1 text-[11px] text-slate-300 max-w-[115px]"
          >
            <option value="">默认模型</option>
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => {
              setTurns([]);
              setPlanSteps([]);
            }}
            title="清空 Agent 会话"
            className="p-1 rounded-md hover:bg-white/[0.08] text-slate-400 hover:text-slate-200"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Live Steps Checklist */}
      {planSteps.length > 0 && (
        <div className="border-b border-white/[0.07] bg-slate-950/50 px-3 py-2 shrink-0">
          <button
            type="button"
            onClick={() => setPlanCollapsed((v) => !v)}
            className="w-full flex items-center justify-between text-[11px] font-medium text-slate-300"
          >
            <span>
              任务进度 ({planSteps.filter((s) => s.status === 'done').length}/{planSteps.length})
            </span>
            {planCollapsed ? (
              <ChevronRight className="w-3.5 h-3.5 text-slate-500" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
            )}
          </button>
          {!planCollapsed && (
            <div className="mt-2 space-y-1.5">
              {planSteps.map((step, i) => (
                <div key={i} className="flex items-center gap-2 text-xs">
                  {step.status === 'done' && (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  )}
                  {step.status === 'in_progress' && (
                    <Loader2 className="w-3.5 h-3.5 text-blue-400 animate-spin shrink-0" />
                  )}
                  {step.status === 'failed' && (
                    <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                  )}
                  {step.status === 'pending' && (
                    <Circle className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                  )}
                  <span
                    className={
                      step.status === 'done'
                        ? 'text-slate-400 line-through'
                        : step.status === 'in_progress'
                          ? 'text-slate-100 font-medium'
                          : 'text-slate-400'
                    }
                  >
                    {step.title}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Timeline & Tool Call Cards */}
      <div className="flex-1 overflow-y-auto p-3 space-y-4">
        {turns.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-4">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-violet-500/20 to-sky-500/20 border border-violet-400/25 flex items-center justify-center mb-3">
              <Sparkles className="w-6 h-6 text-violet-300" />
            </div>
            <p className="text-sm font-medium text-slate-200 mb-1">自主工程 Agent</p>
            <p className="text-xs text-slate-400 mb-4 leading-relaxed">
              可直接阅读项目结构、检索代码、修改文件并运行命令验证。试试下面的快捷指令：
            </p>
            <div className="w-full space-y-2 text-left">
              {[
                '梳理当前工程的目录结构与核心模块架构',
                '检查当前打开的文件并优化潜在问题',
                '运行项目测试或构建命令并汇报结果',
              ].map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => runGoal(q)}
                  className="w-full px-3 py-2 rounded-xl bg-white/[0.04] hover:bg-violet-500/15 border border-white/[0.07] hover:border-violet-400/30 text-xs text-slate-300 transition-colors"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        ) : (
          turns.map((turn) => (
            <div key={turn.id} className="space-y-2">
              {turn.role === 'user' ? (
                <div className="flex items-start gap-2.5">
                  <div className="w-6 h-6 rounded-lg bg-slate-800 border border-white/[0.08] flex items-center justify-center shrink-0 mt-0.5">
                    <User className="w-3.5 h-3.5 text-slate-300" />
                  </div>
                  <div className="flex-1 bg-white/[0.05] border border-white/[0.07] rounded-xl px-3 py-2 text-xs text-slate-100 leading-relaxed">
                    {turn.blocks.map((b, idx) =>
                      b.kind === 'text' ? <span key={idx}>{b.content}</span> : null,
                    )}
                  </div>
                </div>
              ) : (
                <div className="space-y-2 pl-1">
                  {turn.blocks.map((b, idx) => {
                    if (b.kind === 'tool') {
                      const isOpen = !!expandedTools[b.id];
                      return (
                        <div
                          key={b.id}
                          className="rounded-xl border border-white/[0.07] bg-slate-950/70 overflow-hidden"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedTools((prev) => ({ ...prev, [b.id]: !prev[b.id] }))
                            }
                            className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-white/[0.03]"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <ToolIcon name={b.name} />
                              <span className="text-xs text-slate-200 truncate">
                                {toolLabel(b.name, b.args)}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {b.status === 'running' && (
                                <Loader2 className="w-3.5 h-3.5 text-blue-400 animate-spin" />
                              )}
                              {b.status === 'done' && (
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                              )}
                              {b.status === 'error' && (
                                <XCircle className="w-3.5 h-3.5 text-rose-400" />
                              )}
                              {isOpen ? (
                                <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
                              ) : (
                                <ChevronRight className="w-3.5 h-3.5 text-slate-500" />
                              )}
                            </div>
                          </button>
                          {isOpen && (
                            <div className="px-3 pb-2.5 pt-1 border-t border-white/[0.05] space-y-1.5 text-[11px] font-mono">
                              <div className="text-slate-500">参数:</div>
                              <pre className="text-slate-300 whitespace-pre-wrap break-all bg-black/30 p-2 rounded">
                                {JSON.stringify(b.args, null, 2)}
                              </pre>
                              {b.result && (
                                <>
                                  <div className="text-slate-500">输出:</div>
                                  <pre className="text-slate-300 whitespace-pre-wrap break-all bg-black/30 p-2 rounded max-h-40 overflow-y-auto">
                                    {b.result}
                                  </pre>
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    }
                    return (
                      <div key={idx} className="pl-1">
                        <MarkdownRenderer content={b.content} />
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ))
        )}
        <div ref={bottomRef} />
      </div>

      {/* Input box */}
      <div className="p-3 border-t border-white/[0.07]">
        <div className="flex gap-2 items-end bg-slate-950/80 border border-white/[0.08] focus-within:border-violet-500/60 rounded-xl p-2">
          <textarea
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                runGoal();
              }
            }}
            placeholder="下达工程任务（如：帮我新增一个接口并测试）..."
            className="flex-1 bg-transparent text-xs text-slate-100 placeholder-slate-500 focus:outline-none resize-none"
          />
          {running ? (
            <button
              type="button"
              onClick={() => abortRef.current?.abort()}
              className="p-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white"
              title="停止执行"
            >
              <Square className="w-3.5 h-3.5" />
            </button>
          ) : (
            <button
              type="button"
              disabled={!input.trim()}
              onClick={() => runGoal()}
              className="p-2 rounded-lg bg-gradient-to-r from-violet-600 to-blue-600 hover:from-violet-500 hover:to-blue-500 disabled:opacity-40 text-white"
              title="启动 Agent"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
    </aside>
  );
};
