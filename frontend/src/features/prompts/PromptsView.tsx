import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowRightLeft,
  Check,
  Copy,
  History,
  Loader2,
  PanelRightOpen,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import { apiFetch, streamSSE } from '../../api/client';
import { MarkdownRenderer } from '../../components/MarkdownRenderer';
import { useAppStore } from '../../stores/useAppStore';

type SubTab = 'optimizer' | 'library';
type PromptType = 'system' | 'user';
type OptStrategy = 'structured' | 'analytical' | 'cot' | 'concise';

interface OptimizationRecord {
  id: string;
  prompt_type: PromptType;
  strategy: OptStrategy;
  original_prompt: string;
  optimized_prompt: string;
  iterate_note: string;
  model_name: string;
  parent_id: string;
  created_at: string;
}

const STRATEGIES: { id: OptStrategy; label: string; desc: string }[] = [
  { id: 'structured', label: '结构化分节', desc: '角色/目标/步骤/约束/输出格式' },
  { id: 'analytical', label: '严谨防错', desc: '强化边界条件与自检逻辑' },
  { id: 'cot', label: '思维链 (CoT)', desc: '引导分步推理降低出错率' },
  { id: 'concise', label: '精简高效', desc: '高信息密度节省 Token' },
];

export const PromptsView: React.FC = () => {
  const { prompts, fetchPrompts, models, openCanvas, pushToast } = useAppStore();

  const [subTab, setSubTab] = useState<SubTab>('optimizer');

  // ==================== Optimizer state ====================
  const [promptType, setPromptType] = useState<PromptType>('system');
  const [strategy, setStrategy] = useState<OptStrategy>('structured');
  const [optModelId, setOptModelId] = useState('');
  const [originalPrompt, setOriginalPrompt] = useState('');
  const [optimizedPrompt, setOptimizedPrompt] = useState('');
  const [currentOptId, setCurrentOptId] = useState('');
  const [iterateNote, setIterateNote] = useState('');
  const [optimizing, setOptimizing] = useState(false);
  const [copiedOpt, setCopiedOpt] = useState(false);
  const [optPreviewMode, setOptPreviewMode] = useState<'rendered' | 'raw'>('rendered');
  const [history, setHistory] = useState<OptimizationRecord[]>([]);

  // A/B Compare state
  const [testInput, setTestInput] = useState('');
  const [comparing, setComparing] = useState(false);
  const [origResult, setOrigResult] = useState('');
  const [optResult, setOptResult] = useState('');
  const [origMs, setOrigMs] = useState(0);
  const [optMs, setOptMs] = useState(0);

  // ==================== Library CRUD state ====================
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('通用');
  const [description, setDescription] = useState('');
  const [content, setContent] = useState('');
  const [creating, setCreating] = useState(false);
  const [filterCat, setFilterCat] = useState('全部');

  const loadHistory = useCallback(async () => {
    try {
      const list = await apiFetch<OptimizationRecord[]>('/api/prompts/optimizations?limit=25');
      setHistory(list);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  const runOptimize = async (isIterate: boolean) => {
    const source = isIterate ? optimizedPrompt.trim() : originalPrompt.trim();
    if (!source) {
      pushToast('error', isIterate ? '请先生成一版优化结果再迭代' : '请输入要优化的原始提示词');
      return;
    }
    if (isIterate && !iterateNote.trim()) {
      pushToast('error', '请输入本轮迭代改进要求');
      return;
    }
    if (models.length === 0) {
      pushToast('error', '请先在「设置 -> 模型管理」中配置至少一个大模型');
      return;
    }

    setOptimizing(true);
    if (!isIterate) setOptimizedPrompt('');
    else setOptimizedPrompt('');
    setOptPreviewMode('rendered');

    try {
      await streamSSE(
        '/api/prompts/optimize',
        {
          prompt: source,
          prompt_type: promptType,
          strategy,
          iterate_note: isIterate ? iterateNote.trim() : '',
          parent_id: isIterate ? currentOptId : '',
          model_config_id: optModelId || undefined,
        },
        (evt) => {
          if (evt.type === 'delta') {
            setOptimizedPrompt((prev) => prev + String(evt.content ?? ''));
          } else if (evt.type === 'done') {
            setCurrentOptId(String(evt.id ?? ''));
            if (isIterate) setIterateNote('');
            pushToast('success', isIterate ? '新一轮迭代优化完成' : 'Prompt 优化完成');
          } else if (evt.type === 'error') {
            pushToast('error', `优化失败: ${String(evt.message ?? '')}`);
          }
        },
      );
      await loadHistory();
    } catch (err) {
      pushToast('error', (err as Error).message);
    } finally {
      setOptimizing(false);
    }
  };

  const runCompare = async () => {
    if (!originalPrompt.trim() || !optimizedPrompt.trim()) {
      pushToast('error', '需要同时有「原始 Prompt」与「优化后 Prompt」才能对比');
      return;
    }
    if (!testInput.trim()) {
      pushToast('error', '请输入一条测试样例内容');
      return;
    }

    setComparing(true);
    setOrigResult('');
    setOptResult('');
    setOrigMs(0);
    setOptMs(0);

    try {
      await streamSSE(
        '/api/prompts/compare',
        {
          original_prompt: originalPrompt.trim(),
          optimized_prompt: optimizedPrompt.trim(),
          prompt_type: promptType,
          test_input: testInput.trim(),
          model_config_id: optModelId || undefined,
        },
        (evt) => {
          if (evt.type === 'delta') {
            if (evt.side === 'original') setOrigResult((p) => p + String(evt.content ?? ''));
            else setOptResult((p) => p + String(evt.content ?? ''));
          } else if (evt.type === 'side_done') {
            if (evt.side === 'original') setOrigMs(Number(evt.duration_ms ?? 0));
            else setOptMs(Number(evt.duration_ms ?? 0));
          } else if (evt.type === 'side_error') {
            const msg = `出错: ${String(evt.message ?? '')}`;
            if (evt.side === 'original') setOrigResult(msg);
            else setOptResult(msg);
          } else if (evt.type === 'compare_done') {
            pushToast('success', 'A/B 效果对比完成');
          }
        },
      );
    } catch (err) {
      pushToast('error', (err as Error).message);
    } finally {
      setComparing(false);
    }
  };

  const handleSaveOptToLibrary = async () => {
    if (!optimizedPrompt.trim()) return;
    try {
      await apiFetch('/api/prompts', {
        method: 'POST',
        body: JSON.stringify({
          title: `优化模板 (${promptType === 'system' ? 'System' : 'User'})`,
          category: '优化沉淀',
          description: `通过 Prompt 优化器 (${strategy}) 生成`,
          content: optimizedPrompt.trim(),
        }),
      });
      await fetchPrompts();
      pushToast('success', '已保存到 Prompt 模板库');
    } catch (err) {
      pushToast('error', (err as Error).message);
    }
  };

  const handleCopyOptimized = async () => {
    await navigator.clipboard.writeText(optimizedPrompt);
    setCopiedOpt(true);
    setTimeout(() => setCopiedOpt(false), 1500);
  };

  const handleDeleteHistory = async (id: string) => {
    await apiFetch(`/api/prompts/optimizations/${id}`, { method: 'DELETE' });
    await loadHistory();
  };

  // Library handlers
  const categories = ['全部', ...Array.from(new Set(prompts.map((p) => p.category)))];
  const filtered = filterCat === '全部' ? prompts : prompts.filter((p) => p.category === filterCat);

  const handleCreateTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !content.trim()) return;
    setCreating(true);
    try {
      await apiFetch('/api/prompts', {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim(),
          category: category.trim() || '通用',
          description: description.trim(),
          content: content.trim(),
        }),
      });
      setTitle('');
      setDescription('');
      setContent('');
      await fetchPrompts();
      pushToast('success', '模板已保存');
    } finally {
      setCreating(false);
    }
  };

  const handleDeleteTemplate = async (id: string) => {
    await apiFetch(`/api/prompts/${id}`, { method: 'DELETE' });
    await fetchPrompts();
    pushToast('success', '模板已删除');
  };

  return (
    <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
      {/* Header Switcher */}
      <header className="h-13 px-6 border-b border-white/[0.07] glass-panel flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3">
          <h1 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-amber-400" />
            Prompt 工作室
          </h1>
          <div className="flex items-center gap-1 bg-slate-950/70 p-1 rounded-lg border border-white/[0.06]">
            <button
              type="button"
              onClick={() => setSubTab('optimizer')}
              className={`flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                subTab === 'optimizer' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Wand2 className="w-3.5 h-3.5" />
              智能优化器
            </button>
            <button
              type="button"
              onClick={() => setSubTab('library')}
              className={`flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                subTab === 'library' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              模板库 ({prompts.length})
            </button>
          </div>
        </div>

        {subTab === 'optimizer' && (
          <select
            value={optModelId}
            onChange={(e) => setOptModelId(e.target.value)}
            className="bg-slate-950/80 border border-white/[0.08] rounded-lg px-2.5 py-1.5 text-xs text-slate-200"
          >
            <option value="">默认模型</option>
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        )}
      </header>

      {/* ===================== Tab 1: Prompt Optimizer ===================== */}
      {subTab === 'optimizer' ? (
        <div className="flex-1 flex min-h-0 overflow-hidden">
          <div className="flex-1 overflow-y-auto p-6">
            <div className="max-w-5xl mx-auto space-y-5">
              {/* Controls bar */}
              <div className="glass-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex items-center gap-1 bg-slate-950/70 p-1 rounded-lg border border-white/[0.06] text-xs">
                    <button
                      type="button"
                      onClick={() => setPromptType('system')}
                      className={`px-3 py-1 rounded-md font-medium ${
                        promptType === 'system' ? 'bg-violet-600 text-white' : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      System Prompt
                    </button>
                    <button
                      type="button"
                      onClick={() => setPromptType('user')}
                      className={`px-3 py-1 rounded-md font-medium ${
                        promptType === 'user' ? 'bg-violet-600 text-white' : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      User Prompt
                    </button>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {STRATEGIES.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        title={s.desc}
                        onClick={() => setStrategy(s.id)}
                        className={`px-2.5 py-1 rounded-lg border text-xs transition-colors ${
                          strategy === s.id
                            ? 'bg-blue-500/20 border-blue-500/40 text-blue-300'
                            : 'bg-white/[0.03] border-white/[0.07] text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  type="button"
                  disabled={optimizing || !originalPrompt.trim()}
                  onClick={() => runOptimize(false)}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-violet-600 to-blue-600 hover:from-violet-500 hover:to-blue-500 disabled:opacity-45 text-white text-xs font-medium shadow-lg shadow-blue-500/20"
                >
                  {optimizing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wand2 className="w-3.5 h-3.5" />}
                  一键优化
                </button>
              </div>

              {/* Dual Editor */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="glass-card rounded-2xl p-4 flex flex-col gap-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-200">原始提示词</span>
                    <span className="text-[11px] text-slate-500">{originalPrompt.length} 字符</span>
                  </div>
                  <textarea
                    rows={12}
                    value={originalPrompt}
                    onChange={(e) => setOriginalPrompt(e.target.value)}
                    placeholder="输入你简略或待优化的提示词，例如：帮我写一个代码审查助手，严格挑出 Bug 和性能问题。保留 {{变量}} 不会被改名。"
                    className="w-full flex-1 bg-slate-950/80 border border-white/[0.08] rounded-xl p-3 text-xs text-slate-100 leading-relaxed font-mono focus:outline-none focus:border-blue-500 resize-none"
                  />
                </div>

                <div className="glass-card rounded-2xl p-4 flex flex-col gap-2.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-emerald-400">优化结果</span>
                    <div className="flex items-center gap-1.5">
                      <div className="flex bg-slate-950/70 rounded-md p-0.5 border border-white/[0.06] text-[11px]">
                        <button
                          type="button"
                          onClick={() => setOptPreviewMode('rendered')}
                          className={`px-2 py-0.5 rounded ${optPreviewMode === 'rendered' ? 'bg-blue-600 text-white' : 'text-slate-400'}`}
                        >
                          渲染
                        </button>
                        <button
                          type="button"
                          onClick={() => setOptPreviewMode('raw')}
                          className={`px-2 py-0.5 rounded ${optPreviewMode === 'raw' ? 'bg-blue-600 text-white' : 'text-slate-400'}`}
                        >
                          源码
                        </button>
                      </div>
                      <button
                        type="button"
                        disabled={!optimizedPrompt}
                        onClick={handleCopyOptimized}
                        className="p-1 rounded hover:bg-white/[0.08] text-slate-300 disabled:opacity-40"
                        title="复制"
                      >
                        {copiedOpt ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      </button>
                      <button
                        type="button"
                        disabled={!optimizedPrompt}
                        onClick={handleSaveOptToLibrary}
                        className="p-1 rounded hover:bg-white/[0.08] text-amber-400 disabled:opacity-40"
                        title="保存到模板库"
                      >
                        <Save className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={!optimizedPrompt}
                        onClick={() =>
                          openCanvas({
                            title: '优化后的 Prompt',
                            artifact_type: 'markdown',
                            language: 'markdown',
                            content: optimizedPrompt,
                          })
                        }
                        className="p-1 rounded hover:bg-white/[0.08] text-sky-400 disabled:opacity-40"
                        title="送入 Canvas"
                      >
                        <PanelRightOpen className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {optPreviewMode === 'rendered' ? (
                    <div className="flex-1 min-h-[260px] max-h-[340px] overflow-y-auto bg-slate-950/60 border border-white/[0.08] rounded-xl p-3.5">
                      {optimizedPrompt ? (
                        <MarkdownRenderer content={optimizedPrompt} />
                      ) : (
                        <div className="h-full flex items-center justify-center text-xs text-slate-500">
                          点击右上角「一键优化」，这里将实时渲染结构化结果
                        </div>
                      )}
                    </div>
                  ) : (
                    <textarea
                      rows={12}
                      value={optimizedPrompt}
                      onChange={(e) => setOptimizedPrompt(e.target.value)}
                      className="w-full flex-1 bg-slate-950/80 border border-white/[0.08] rounded-xl p-3 text-xs text-slate-100 leading-relaxed font-mono focus:outline-none focus:border-emerald-500 resize-none"
                    />
                  )}

                  {/* Iterate refinement bar */}
                  <div className="flex gap-2 pt-1">
                    <input
                      value={iterateNote}
                      onChange={(e) => setIterateNote(e.target.value)}
                      placeholder="多轮迭代要求，如：增加 JSON 输出示例 / 强化边界防错..."
                      className="flex-1 bg-slate-950/80 border border-white/[0.08] rounded-lg px-3 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-violet-500"
                    />
                    <button
                      type="button"
                      disabled={optimizing || !optimizedPrompt.trim()}
                      onClick={() => runOptimize(true)}
                      className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-40 text-white text-xs shrink-0"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      迭代
                    </button>
                  </div>
                </div>
              </div>

              {/* A/B Side-by-Side Comparison */}
              <div className="glass-card rounded-2xl p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                    <ArrowRightLeft className="w-4 h-4 text-sky-400" />
                    效果对比评测（原始 vs 优化后 并行 A/B 测试）
                  </div>
                </div>

                <div className="flex gap-2">
                  <input
                    value={testInput}
                    onChange={(e) => setTestInput(e.target.value)}
                    placeholder="输入一条测试样例（例如：一段待审查代码、一段需要总结的会议纪要）..."
                    className="flex-1 bg-slate-950/80 border border-white/[0.08] rounded-xl px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-blue-500"
                  />
                  <button
                    type="button"
                    disabled={comparing || !originalPrompt.trim() || !optimizedPrompt.trim()}
                    onClick={runCompare}
                    className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-white text-xs font-medium shrink-0"
                  >
                    {comparing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ArrowRightLeft className="w-3.5 h-3.5" />}
                    并行对比测试
                  </button>
                </div>

                {(origResult || optResult || comparing) && (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <div className="rounded-xl bg-slate-950/60 border border-white/[0.08] p-3.5 space-y-2 max-h-96 overflow-y-auto">
                      <div className="flex items-center justify-between text-[11px] text-slate-400 border-b border-white/[0.06] pb-1.5">
                        <span className="font-semibold">A · 原始 Prompt 输出</span>
                        <span className="font-mono">{origMs > 0 ? `${(origMs / 1000).toFixed(2)}s · ` : ''}{origResult.length} 字</span>
                      </div>
                      <MarkdownRenderer content={origResult || '生成中...'} />
                    </div>
                    <div className="rounded-xl bg-slate-950/60 border border-emerald-500/30 p-3.5 space-y-2 max-h-96 overflow-y-auto">
                      <div className="flex items-center justify-between text-[11px] text-emerald-400 border-b border-white/[0.06] pb-1.5">
                        <span className="font-semibold">B · 优化后 Prompt 输出</span>
                        <span className="font-mono">{optMs > 0 ? `${(optMs / 1000).toFixed(2)}s · ` : ''}{optResult.length} 字</span>
                      </div>
                      <MarkdownRenderer content={optResult || '生成中...'} />
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Right: Optimization History Sidebar */}
          <aside className="w-64 border-l border-white/[0.07] glass-panel p-3 flex flex-col gap-2 shrink-0 overflow-y-auto">
            <div className="text-xs font-semibold text-slate-300 flex items-center gap-1.5 px-1 pb-1">
              <History className="w-3.5 h-3.5 text-slate-400" />
              优化历史 ({history.length})
            </div>
            {history.length === 0 ? (
              <p className="text-[11px] text-slate-500 px-1 py-4">暂无优化记录</p>
            ) : (
              history.map((h) => (
                <div
                  key={h.id}
                  onClick={() => {
                    setPromptType(h.prompt_type);
                    setStrategy(h.strategy);
                    setOriginalPrompt(h.original_prompt);
                    setOptimizedPrompt(h.optimized_prompt);
                    setCurrentOptId(h.id);
                  }}
                  className="group p-2.5 rounded-xl bg-slate-950/50 border border-white/[0.06] hover:border-blue-500/40 cursor-pointer space-y-1 text-[11px]"
                >
                  <div className="flex items-center justify-between">
                    <span className="px-1.5 py-0.5 rounded bg-violet-500/15 text-violet-300 font-mono text-[10px]">
                      {h.prompt_type} · {h.strategy}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteHistory(h.id);
                      }}
                      className="opacity-0 group-hover:opacity-100 text-slate-500 hover:text-rose-400"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                  <div className="text-slate-200 line-clamp-2">{h.original_prompt}</div>
                  {h.iterate_note && (
                    <div className="text-[10px] text-amber-300 truncate">迭代: {h.iterate_note}</div>
                  )}
                </div>
              ))
            )}
          </aside>
        </div>
      ) : (
        /* ===================== Tab 2: Template Library ===================== */
        <div className="flex-1 overflow-y-auto p-6">
          <div className="max-w-5xl mx-auto space-y-6">
            <form onSubmit={handleCreateTemplate} className="glass-card rounded-2xl p-5 space-y-4">
              <div className="text-sm font-medium text-slate-200 flex items-center gap-2">
                <Plus className="w-4 h-4 text-blue-400" />
                新建 Prompt 模板（支持 <code className="text-sky-400">{'{{变量名}}'}</code> 插槽）
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="模板名称" required className="bg-slate-950/80 border border-white/[0.1] rounded-lg px-3 py-2 text-sm text-slate-100" />
                <input value={category} onChange={(e) => setCategory(e.target.value)} placeholder="分类（如：编程开发）" className="bg-slate-950/80 border border-white/[0.1] rounded-lg px-3 py-2 text-sm text-slate-100" />
                <input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="简短描述（可选）" className="bg-slate-950/80 border border-white/[0.1] rounded-lg px-3 py-2 text-sm text-slate-100" />
              </div>
              <textarea rows={4} value={content} onChange={(e) => setContent(e.target.value)} placeholder="输入模板内容..." required className="w-full bg-slate-950/80 border border-white/[0.1] rounded-lg px-3 py-2 text-sm text-slate-100" />
              <div className="flex justify-end">
                <button type="submit" disabled={creating} className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium">
                  {creating ? '保存中...' : '保存模板'}
                </button>
              </div>
            </form>

            <div className="flex items-center gap-2 flex-wrap">
              {categories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setFilterCat(cat)}
                  className={`px-3 py-1 rounded-full text-xs transition-colors ${
                    filterCat === cat ? 'bg-blue-600 text-white' : 'bg-slate-900/80 text-slate-400 hover:text-slate-200 border border-white/[0.08]'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filtered.map((p) => (
                <div key={p.id} className="glass-card rounded-2xl p-4 flex flex-col justify-between gap-3">
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
                        <h3 className="font-medium text-slate-100 text-sm">{p.title}</h3>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setOriginalPrompt(p.content);
                            setSubTab('optimizer');
                            pushToast('info', `已将「${p.title}」载入优化器`);
                          }}
                          className="flex items-center gap-1 px-2 py-0.5 rounded bg-violet-500/15 text-violet-300 border border-violet-500/30 text-[11px] hover:bg-violet-500/25"
                        >
                          <Wand2 className="w-3 h-3" />
                          优化
                        </button>
                        <button type="button" onClick={() => handleDeleteTemplate(p.id)} className="p-1 rounded hover:bg-white/[0.08] text-slate-500 hover:text-rose-400">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    {p.description && <p className="text-xs text-slate-400 mt-1.5">{p.description}</p>}
                    <pre className="mt-3 p-2.5 rounded-xl bg-slate-950/70 border border-white/[0.06] text-xs text-slate-300 whitespace-pre-wrap max-h-36 overflow-y-auto font-mono">
                      {p.content}
                    </pre>
                  </div>
                  {p.variables.length > 0 && (
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[11px] text-slate-500">变量:</span>
                      {p.variables.map((v) => (
                        <span key={v} className="text-[11px] px-1.5 py-0.5 rounded bg-sky-500/10 text-sky-300 border border-sky-500/20 font-mono">
                          {v}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default PromptsView;
