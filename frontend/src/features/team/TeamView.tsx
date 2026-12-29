import React, { useCallback, useEffect, useState } from 'react';
import {
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Crown,
  Eye,
  Loader2,
  PanelRightOpen,
  Plus,
  Rocket,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { apiFetch, streamSSE } from '../../api/client';
import { MarkdownRenderer } from '../../components/MarkdownRenderer';
import { useAppStore } from '../../stores/useAppStore';
import type {
  AgentProfile,
  TeamPlanItem,
  TeamRunSummary,
  TeamStepRecord,
} from '../../types';

const COLOR_BADGE: Record<string, string> = {
  amber: 'bg-amber-500/20 text-amber-300 border-amber-500/30',
  blue: 'bg-blue-500/20 text-blue-300 border-blue-500/30',
  emerald: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30',
  violet: 'bg-violet-500/20 text-violet-300 border-violet-500/30',
  rose: 'bg-rose-500/20 text-rose-300 border-rose-500/30',
  sky: 'bg-sky-500/20 text-sky-300 border-sky-500/30',
};

const SCENARIO_PRESETS = [
  {
    title: '技术架构与落地',
    goal: '请帮我设计一个个人知识管理与周报自动化系统，包含架构图、核心数据库设计、后端 API 列表以及 MVP 开发计划。',
  },
  {
    title: '深度研究与报告',
    goal: '分析当前主流个人 AI Agent 工作台的优缺点与演进趋势，并给出适合个人开发者的差异化方案。',
  },
  {
    title: '代码审查与重构',
    goal: '制定一套 Python + React 全栈项目上线前的安全审计、性能优化与自动化测试清单，并给出关键配置模板。',
  },
  {
    title: '周报与汇报润色',
    goal: '帮我将本周完成的后端安全重构、Docker 部署、日志系统搭建与多 Agent 模块整理成一份清晰的项目周报和下周计划。',
  },
];

export const TeamView: React.FC = () => {
  const {
    models,
    knowledgeBases,
    pendingTeamGoal,
    setPendingTeamGoal,
    openCanvas,
    pushToast,
  } = useAppStore();

  const [agents, setAgents] = useState<AgentProfile[]>([]);
  const [runs, setRuns] = useState<TeamRunSummary[]>([]);
  const [selectedWorkerIds, setSelectedWorkerIds] = useState<string[]>([]);
  const [supervisorId, setSupervisorId] = useState('');
  const [selectedKbId, setSelectedKbId] = useState('');
  const [goal, setGoal] = useState('');

  // Orchestration runtime state
  const [running, setRunning] = useState(false);
  const [phase, setPhase] = useState<'' | 'planning' | 'executing' | 'synthesizing' | 'done'>('');
  const [phaseMsg, setPhaseMsg] = useState('');
  const [plan, setPlan] = useState<TeamPlanItem[]>([]);
  const [steps, setSteps] = useState<TeamStepRecord[]>([]);
  const [finalSummary, setFinalSummary] = useState('');
  const [totalMs, setTotalMs] = useState(0);
  const [expandedSteps, setExpandedSteps] = useState<Record<number, boolean>>({});
  const [xrayMode, setXrayMode] = useState(false);

  // Agent roster management modal
  const [rosterOpen, setRosterOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newRole, setNewRole] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newPrompt, setNewPrompt] = useState('');
  const [newColor, setNewColor] = useState('blue');
  const [newModelId, setNewModelId] = useState('');
  const [newKbId, setNewKbId] = useState('');

  const loadAll = useCallback(async () => {
    try {
      const [agentList, runList] = await Promise.all([
        apiFetch<AgentProfile[]>('/api/team/agents'),
        apiFetch<TeamRunSummary[]>('/api/team/runs'),
      ]);
      setAgents(agentList);
      setRuns(runList);

      const sup = agentList.find((a) => a.is_supervisor && a.enabled) ?? agentList[0];
      if (sup && !supervisorId) setSupervisorId(sup.id);
      if (selectedWorkerIds.length === 0) {
        setSelectedWorkerIds(
          agentList.filter((a) => a.enabled && !a.is_supervisor).map((a) => a.id),
        );
      }
    } catch (err) {
      pushToast('error', `加载 Agent 团队失败: ${(err as Error).message}`);
    }
  }, [supervisorId, selectedWorkerIds.length, pushToast]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (pendingTeamGoal) {
      setGoal(pendingTeamGoal);
      setPendingTeamGoal('');
    }
  }, [pendingTeamGoal, setPendingTeamGoal]);

  const toggleWorker = (id: string) => {
    setSelectedWorkerIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const handleStartRun = async () => {
    if (!goal.trim() || running) return;
    if (models.length === 0) {
      pushToast('error', '请先在「设置 -> 模型管理」中添加至少一个大模型');
      return;
    }
    if (selectedWorkerIds.length === 0) {
      pushToast('error', '请至少选择 1 位专家 Agent 参与协作');
      return;
    }

    setRunning(true);
    setPhase('planning');
    setPhaseMsg('总指挥官正在启动...');
    setPlan([]);
    setSteps([]);
    setFinalSummary('');
    setTotalMs(0);
    setExpandedSteps({});

    try {
      await streamSSE(
        '/api/team/run',
        {
          goal: goal.trim(),
          supervisor_id: supervisorId,
          agent_ids: selectedWorkerIds,
          kb_id: selectedKbId,
          max_subtasks: Math.min(selectedWorkerIds.length, 4),
        },
        (evt) => {
          if (evt.type === 'phase') {
            setPhase(evt.phase as typeof phase);
            setPhaseMsg(String(evt.message ?? ''));
          } else if (evt.type === 'plan_ready') {
            setPlan((evt.plan as TeamPlanItem[]) ?? []);
          } else if (evt.type === 'step_start') {
            const idx = Number(evt.index);
            setPlan((prev) =>
              prev.map((p) => (p.index === idx ? { ...p, status: 'running' } : p)),
            );
            setSteps((prev) => [
              ...prev,
              {
                index: idx,
                title: String(evt.title ?? ''),
                agent_id: String(evt.agent_id ?? ''),
                agent_name: String(evt.agent_name ?? ''),
                role_title: String(evt.role_title ?? ''),
                avatar_color: String(evt.avatar_color ?? 'blue'),
                model_name: String(evt.model_name ?? ''),
                instruction: '',
                output: '',
                citations: [],
                duration_ms: 0,
                status: 'running',
              },
            ]);
            setExpandedSteps((prev) => ({ ...prev, [idx]: true }));
          } else if (evt.type === 'step_delta') {
            const idx = Number(evt.index);
            const delta = String(evt.content ?? '');
            setSteps((prev) =>
              prev.map((s) => (s.index === idx ? { ...s, output: s.output + delta } : s)),
            );
          } else if (evt.type === 'step_done') {
            const doneStep = evt.step as TeamStepRecord;
            setPlan((prev) =>
              prev.map((p) => (p.index === doneStep.index ? { ...p, status: 'done' } : p)),
            );
            setSteps((prev) =>
              prev.map((s) => (s.index === doneStep.index ? doneStep : s)),
            );
          } else if (evt.type === 'final_delta') {
            setFinalSummary((prev) => prev + String(evt.content ?? ''));
          } else if (evt.type === 'team_done') {
            setPhase('done');
            setPhaseMsg('团队协作已完成并归档');
            setTotalMs(Number(evt.total_duration_ms ?? 0));
            pushToast('success', '多 Agent 团队协作完成！');
          } else if (evt.type === 'error') {
            pushToast('error', `协作失败: ${String(evt.message ?? '')}`);
          }
        },
      );
      await loadAll();
    } catch (err) {
      pushToast('error', (err as Error).message);
    } finally {
      setRunning(false);
    }
  };

  const handleLoadRun = async (runId: string) => {
    try {
      const detail = await apiFetch<{
        goal: string;
        plan_json: TeamPlanItem[];
        steps_json: TeamStepRecord[];
        final_summary: string;
        total_duration_ms: number;
      }>(`/api/team/runs/${runId}`);
      setGoal(detail.goal);
      setPlan(detail.plan_json || []);
      setSteps(detail.steps_json || []);
      setFinalSummary(detail.final_summary || '');
      setTotalMs(detail.total_duration_ms || 0);
      setPhase('done');
      setPhaseMsg('已载入历史协作记录');
    } catch (err) {
      pushToast('error', (err as Error).message);
    }
  };

  const handleDeleteRun = async (runId: string) => {
    await apiFetch(`/api/team/runs/${runId}`, { method: 'DELETE' });
    await loadAll();
  };

  const handleCreateAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !newRole.trim() || !newPrompt.trim()) return;
    try {
      await apiFetch('/api/team/agents', {
        method: 'POST',
        body: JSON.stringify({
          name: newName.trim(),
          role_title: newRole.trim(),
          description: newDesc.trim(),
          avatar_color: newColor,
          system_prompt: newPrompt.trim(),
          model_config_id: newModelId,
          kb_id: newKbId,
          is_supervisor: false,
          enabled: true,
        }),
      });
      setNewName('');
      setNewRole('');
      setNewDesc('');
      setNewPrompt('');
      pushToast('success', '新专家 Agent 已加入团队');
      await loadAll();
    } catch (err) {
      pushToast('error', (err as Error).message);
    }
  };

  const handleDeleteAgent = async (id: string) => {
    await apiFetch(`/api/team/agents/${id}`, { method: 'DELETE' });
    setSelectedWorkerIds((prev) => prev.filter((x) => x !== id));
    await loadAll();
  };

  const workers = agents.filter((a) => a.id !== supervisorId && a.enabled);

  return (
    <div className="flex h-full flex-1 min-w-0">
      {/* Left: History & Presets */}
      <aside className="w-64 border-r border-white/[0.07] glass-panel flex flex-col shrink-0">
        <div className="p-3 border-b border-white/[0.06] flex items-center justify-between">
          <span className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
            <Users className="w-4 h-4 text-violet-400" />
            协作记录
          </span>
          <button
            type="button"
            onClick={() => setRosterOpen(true)}
            className="text-[11px] px-2 py-1 rounded-lg bg-violet-500/15 text-violet-300 border border-violet-500/30 hover:bg-violet-500/25"
          >
            管理团队
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-2.5 space-y-4">
          <div className="space-y-1.5">
            <div className="text-[10px] font-medium uppercase tracking-wider text-slate-500 px-1">
              场景模板
            </div>
            {SCENARIO_PRESETS.map((s) => (
              <button
                key={s.title}
                type="button"
                onClick={() => setGoal(s.goal)}
                className="w-full text-left px-2.5 py-2 rounded-lg text-xs text-slate-300 hover:bg-white/[0.06] border border-transparent hover:border-white/[0.06] transition-colors"
              >
                <div className="font-medium">{s.title}</div>
              </button>
            ))}
          </div>

          <div className="space-y-1.5">
            <div className="text-[10px] font-medium uppercase tracking-wider text-slate-500 px-1">
              历史协作 ({runs.length})
            </div>
            {runs.length === 0 ? (
              <p className="text-[11px] text-slate-500 px-1 py-2">暂无历史记录</p>
            ) : (
              runs.map((r) => (
                <div
                  key={r.id}
                  onClick={() => handleLoadRun(r.id)}
                  className="group flex items-center justify-between gap-1 px-2.5 py-2 rounded-lg hover:bg-white/[0.05] cursor-pointer text-xs text-slate-300"
                >
                  <div className="min-w-0">
                    <div className="truncate">{r.goal}</div>
                    <div className="text-[10px] text-slate-500 mt-0.5">
                      {r.status === 'completed' ? '已完成' : r.status === 'failed' ? '失败' : '执行中'} ·{' '}
                      {(r.total_duration_ms / 1000).toFixed(1)}s
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteRun(r.id);
                    }}
                    className="opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-white/[0.08] text-slate-500 hover:text-rose-400"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </aside>

      {/* Main Supervisor Workspace */}
      <div className="flex-1 overflow-y-auto p-6">
        <div className="max-w-4xl mx-auto space-y-5">
          {/* Header */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-xl font-semibold text-slate-100 flex items-center gap-2">
                <Crown className="w-5 h-5 text-amber-400" />
                多 Agent 指挥中心
              </h1>
              <p className="text-xs text-slate-400 mt-1">
                由总指挥官自动拆解目标、分派给不同专业角色（可各自绑定不同模型与知识库），并汇总最终交付物。
              </p>
            </div>
            <button
              type="button"
              onClick={() => setXrayMode((v) => !v)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs transition-colors ${
                xrayMode
                  ? 'bg-amber-500/15 border-amber-500/35 text-amber-300'
                  : 'bg-white/[0.05] border-white/[0.08] text-slate-300'
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              {xrayMode ? '透视调试视图' : '简洁视图'}
            </button>
          </div>

          {/* Command Console */}
          <div className="glass-card rounded-2xl p-5 space-y-4">
            <textarea
              rows={3}
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              placeholder="向总指挥官下达一个复杂任务，例如：帮我规划一款个人学习复盘工具，包含架构图、核心代码与测试方案..."
              className="w-full bg-slate-950/80 border border-white/[0.1] rounded-xl px-3.5 py-2.5 text-sm text-slate-100 focus:outline-none focus:border-violet-500 resize-none"
            />

            <div className="flex flex-wrap items-center gap-3 text-xs">
              <div className="flex items-center gap-1.5">
                <span className="text-slate-400">总指挥:</span>
                <select
                  value={supervisorId}
                  onChange={(e) => setSupervisorId(e.target.value)}
                  className="bg-slate-950/80 border border-white/[0.08] rounded-lg px-2.5 py-1.5 text-slate-200"
                >
                  {agents.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-1.5">
                <span className="text-slate-400">共享知识库:</span>
                <select
                  value={selectedKbId}
                  onChange={(e) => setSelectedKbId(e.target.value)}
                  className="bg-slate-950/80 border border-white/[0.08] rounded-lg px-2.5 py-1.5 text-slate-200"
                >
                  <option value="">不挂载</option>
                  {knowledgeBases.map((kb) => (
                    <option key={kb.id} value={kb.id}>
                      {kb.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Worker Selection Chips */}
            <div className="space-y-2">
              <div className="text-[11px] text-slate-400">
                调遣专家团队（点击勾选参与本次协作的 AI 角色）：
              </div>
              <div className="flex flex-wrap gap-2">
                {workers.map((w) => {
                  const selected = selectedWorkerIds.includes(w.id);
                  const badgeCls = COLOR_BADGE[w.avatar_color] || COLOR_BADGE.blue;
                  return (
                    <button
                      key={w.id}
                      type="button"
                      onClick={() => toggleWorker(w.id)}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs border transition-all ${
                        selected
                          ? badgeCls
                          : 'bg-white/[0.03] border-white/[0.07] text-slate-500 opacity-70 hover:opacity-100'
                      }`}
                    >
                      <Bot className="w-3.5 h-3.5" />
                      <span className="font-medium">{w.name}</span>
                      <span className="text-[10px] opacity-75">· {w.role_title}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                disabled={running || !goal.trim()}
                onClick={handleStartRun}
                className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-violet-600 to-blue-600 hover:from-violet-500 hover:to-blue-500 disabled:opacity-45 text-white text-xs font-medium shadow-lg shadow-violet-500/20"
              >
                {running ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Rocket className="w-4 h-4" />
                )}
                {running ? '团队协同执行中...' : '下达任务并开始协同'}
              </button>
            </div>
          </div>

          {/* Live Phase Banner */}
          {phase && (
            <div className="flex items-center justify-between px-4 py-2.5 rounded-xl bg-blue-500/10 border border-blue-500/25 text-xs text-blue-300">
              <div className="flex items-center gap-2">
                {phase === 'done' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                ) : (
                  <Loader2 className="w-4 h-4 animate-spin text-blue-400" />
                )}
                <span>{phaseMsg}</span>
              </div>
              {totalMs > 0 && (
                <span className="flex items-center gap-1 text-[11px] font-mono text-slate-400">
                  <Clock className="w-3 h-3" />
                  总耗时 {(totalMs / 1000).toFixed(1)}s
                </span>
              )}
            </div>
          )}

          {/* Supervisor Plan Milestones */}
          {plan.length > 0 && (
            <div className="glass-card rounded-2xl p-4 space-y-2.5">
              <div className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                总指挥拆解的任务计划
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {plan.map((p) => (
                  <div
                    key={p.index}
                    className="flex items-center gap-2.5 px-3 py-2 rounded-xl bg-slate-950/60 border border-white/[0.06] text-xs"
                  >
                    {p.status === 'done' ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    ) : p.status === 'running' ? (
                      <Loader2 className="w-4 h-4 text-blue-400 animate-spin shrink-0" />
                    ) : (
                      <span className="w-4 h-4 rounded-full border border-slate-600 text-[10px] flex items-center justify-center text-slate-400 shrink-0">
                        {p.index}
                      </span>
                    )}
                    <div className="min-w-0">
                      <div className="text-slate-100 font-medium truncate">{p.title}</div>
                      <div className="text-[11px] text-slate-400 truncate">指派给：{p.agent_name}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Collapsible Worker Execution Cards */}
          {steps.length > 0 && (
            <div className="space-y-3">
              {steps.map((s) => {
                const isOpen = !!expandedSteps[s.index];
                const badgeCls = COLOR_BADGE[s.avatar_color] || COLOR_BADGE.blue;
                return (
                  <div key={s.index} className="glass-card rounded-2xl overflow-hidden">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedSteps((prev) => ({ ...prev, [s.index]: !prev[s.index] }))
                      }
                      className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-white/[0.03]"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className={`px-2 py-0.5 rounded-lg border text-[11px] font-medium shrink-0 ${badgeCls}`}>
                          {s.agent_name}
                        </span>
                        <span className="text-xs font-medium text-slate-100 truncate">
                          {s.title}
                        </span>
                      </div>
                      <div className="flex items-center gap-2.5 text-[11px] text-slate-400 shrink-0">
                        {s.model_name && <span className="font-mono">{s.model_name}</span>}
                        {s.status === 'running' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-400" />
                        ) : (
                          <span className="font-mono">{(s.duration_ms / 1000).toFixed(1)}s</span>
                        )}
                        {isOpen ? (
                          <ChevronDown className="w-4 h-4" />
                        ) : (
                          <ChevronRight className="w-4 h-4" />
                        )}
                      </div>
                    </button>

                    {isOpen && (
                      <div className="px-4 pb-4 pt-2 border-t border-white/[0.06] space-y-2.5">
                        {xrayMode && s.instruction && (
                          <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/20 text-[11px] text-amber-200 font-mono">
                            <div className="font-semibold mb-1">X-Ray · 总指挥下发指令:</div>
                            {s.instruction}
                          </div>
                        )}
                        <MarkdownRenderer content={s.output || '思考输出中...'} />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Final Synthesized Summary */}
          {finalSummary && (
            <div className="glass-card rounded-2xl p-5 border-emerald-500/30 space-y-3">
              <div className="flex items-center justify-between gap-2 border-b border-white/[0.07] pb-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-emerald-300">
                  <Crown className="w-4 h-4 text-amber-400" />
                  总指挥最终汇总交付报告
                </div>
                <button
                  type="button"
                  onClick={() =>
                    openCanvas({
                      title: '多 Agent 协作汇总报告',
                      artifact_type: 'markdown',
                      language: 'markdown',
                      content: finalSummary,
                    })
                  }
                  className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs text-slate-200"
                >
                  <PanelRightOpen className="w-3.5 h-3.5 text-sky-400" />
                  送入 Canvas 编辑/导出
                </button>
              </div>
              <MarkdownRenderer content={finalSummary} />
            </div>
          )}
        </div>
      </div>

      {/* Agent Roster Modal */}
      {rosterOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-3xl max-h-[88vh] glass-card rounded-2xl flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-white/[0.08] flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-100">管理 AI 专家团队</h2>
              <button
                type="button"
                onClick={() => setRosterOpen(false)}
                className="p-1 rounded hover:bg-white/[0.08] text-slate-400"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              <form onSubmit={handleCreateAgent} className="space-y-3 p-4 rounded-xl bg-slate-950/60 border border-white/[0.07]">
                <div className="text-xs font-medium text-slate-200 flex items-center gap-1.5">
                  <Plus className="w-3.5 h-3.5 text-blue-400" />
                  新增自定义专家 Agent
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                  <input
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    required
                    placeholder="名称（如：SQL 优化师）"
                    className="bg-slate-900 border border-white/[0.1] rounded-lg px-3 py-1.5 text-xs text-slate-100"
                  />
                  <input
                    value={newRole}
                    onChange={(e) => setNewRole(e.target.value)}
                    required
                    placeholder="职责定位"
                    className="bg-slate-900 border border-white/[0.1] rounded-lg px-3 py-1.5 text-xs text-slate-100"
                  />
                  <select
                    value={newColor}
                    onChange={(e) => setNewColor(e.target.value)}
                    className="bg-slate-900 border border-white/[0.1] rounded-lg px-3 py-1.5 text-xs text-slate-100"
                  >
                    <option value="blue">科技蓝</option>
                    <option value="violet">极光紫</option>
                    <option value="emerald">翡翠绿</option>
                    <option value="amber">琥珀橙</option>
                    <option value="rose">珊瑚红</option>
                    <option value="sky">天空青</option>
                  </select>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  <select
                    value={newModelId}
                    onChange={(e) => setNewModelId(e.target.value)}
                    className="bg-slate-900 border border-white/[0.1] rounded-lg px-3 py-1.5 text-xs text-slate-100"
                  >
                    <option value="">跟随默认大模型</option>
                    {models.map((m) => (
                      <option key={m.id} value={m.id}>
                        专属模型: {m.name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={newKbId}
                    onChange={(e) => setNewKbId(e.target.value)}
                    className="bg-slate-900 border border-white/[0.1] rounded-lg px-3 py-1.5 text-xs text-slate-100"
                  >
                    <option value="">不绑定专属知识库</option>
                    {knowledgeBases.map((kb) => (
                      <option key={kb.id} value={kb.id}>
                        专属知识库: {kb.name}
                      </option>
                    ))}
                  </select>
                </div>
                <input
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  placeholder="一句话擅长领域（供总指挥官判断什么时候派活给 TA）"
                  className="w-full bg-slate-900 border border-white/[0.1] rounded-lg px-3 py-1.5 text-xs text-slate-100"
                />
                <textarea
                  rows={2}
                  value={newPrompt}
                  onChange={(e) => setNewPrompt(e.target.value)}
                  required
                  placeholder="角色 System Prompt..."
                  className="w-full bg-slate-900 border border-white/[0.1] rounded-lg px-3 py-1.5 text-xs text-slate-100"
                />
                <div className="flex justify-end">
                  <button
                    type="submit"
                    className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium"
                  >
                    创建角色
                  </button>
                </div>
              </form>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {agents.map((a) => (
                  <div
                    key={a.id}
                    className="p-3.5 rounded-xl bg-slate-950/60 border border-white/[0.07] space-y-1.5"
                  >
                    <div className="flex items-center justify-between">
                      <span className={`px-2 py-0.5 rounded-lg border text-xs font-medium ${COLOR_BADGE[a.avatar_color] || COLOR_BADGE.blue}`}>
                        {a.name}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {a.is_supervisor && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300">
                            总指挥
                          </span>
                        )}
                        {!a.is_builtin && (
                          <button
                            type="button"
                            onClick={() => handleDeleteAgent(a.id)}
                            className="p-1 text-slate-500 hover:text-rose-400"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="text-xs font-medium text-slate-200">{a.role_title}</div>
                    <p className="text-[11px] text-slate-400 line-clamp-2">{a.description}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default TeamView;
