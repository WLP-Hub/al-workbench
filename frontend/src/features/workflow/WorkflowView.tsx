import React, { useCallback, useEffect, useState } from 'react';
import {
  Background,
  Controls,
  MiniMap,
  ReactFlow,
  addEdge,
  useEdgesState,
  useNodesState,
  type Connection,
  type Edge,
  type Node,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Play, Plus, Save, Trash2 } from 'lucide-react';
import { apiFetch, streamSSE } from '../../api/client';
import { useAppStore } from '../../stores/useAppStore';
import type { WorkflowItem } from '../../types';

const INITIAL_NODES: Node[] = [
  {
    id: 'node-input',
    position: { x: 80, y: 120 },
    data: { label: '用户输入', nodeType: 'input' },
    style: { background: '#0f172a', color: '#e2e8f0', border: '1px solid #3b82f6', borderRadius: 10 },
  },
  {
    id: 'node-llm',
    position: { x: 340, y: 120 },
    data: {
      label: 'LLM 处理节点',
      nodeType: 'llm',
      prompt: '请对以下内容进行结构化分析并给出可执行建议：\n\n{{input}}',
      modelConfigId: '',
    },
    style: { background: '#0f172a', color: '#e2e8f0', border: '1px solid #8b5cf6', borderRadius: 10 },
  },
  {
    id: 'node-output',
    position: { x: 620, y: 120 },
    data: { label: '最终输出', nodeType: 'output' },
    style: { background: '#0f172a', color: '#e2e8f0', border: '1px solid #10b981', borderRadius: 10 },
  },
];

const INITIAL_EDGES: Edge[] = [
  { id: 'e-1', source: 'node-input', target: 'node-llm', animated: true },
  { id: 'e-2', source: 'node-llm', target: 'node-output', animated: true },
];

export const WorkflowView: React.FC = () => {
  const { models, knowledgeBases, pushToast } = useAppStore();

  const [workflows, setWorkflows] = useState<WorkflowItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [wfName, setWfName] = useState('默认分析工作流');

  const [nodes, setNodes, onNodesChange] = useNodesState(INITIAL_NODES);
  const [edges, setEdges, onEdgesChange] = useEdgesState(INITIAL_EDGES);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  const [runInput, setRunInput] = useState('请帮我梳理一款桌面 AI 工作台的核心竞争力与演进路线');
  const [running, setRunning] = useState(false);
  const [nodeLogs, setNodeLogs] = useState<Record<string, string>>({});
  const [activeNodeId, setActiveNodeId] = useState<string | null>(null);

  const loadWorkflows = useCallback(async () => {
    const list = await apiFetch<WorkflowItem[]>('/api/workflows');
    setWorkflows(list);
  }, []);

  useEffect(() => {
    loadWorkflows();
  }, [loadWorkflows]);

  const onConnect = useCallback(
    (params: Connection) => setEdges((eds) => addEdge({ ...params, animated: true }, eds)),
    [setEdges],
  );

  const addNode = (nodeType: 'input' | 'rag' | 'llm' | 'condition' | 'output') => {
    const labelMap = {
      input: '输入节点',
      rag: '知识库检索',
      llm: 'LLM 节点',
      condition: '条件判断',
      output: '输出节点',
    };
    const colorMap = {
      input: '#3b82f6',
      rag: '#10b981',
      llm: '#8b5cf6',
      condition: '#f59e0b',
      output: '#06b6d4',
    };
    const id = `node-${Date.now()}`;
    const newNode: Node = {
      id,
      position: { x: 180 + Math.random() * 200, y: 100 + Math.random() * 140 },
      data: {
        label: labelMap[nodeType],
        nodeType,
        prompt: nodeType === 'llm' ? '{{input}}' : undefined,
      },
      style: {
        background: '#0f172a',
        color: '#e2e8f0',
        border: `1px solid ${colorMap[nodeType]}`,
        borderRadius: 10,
      },
    };
    setNodes((nds) => [...nds, newNode]);
    setSelectedNodeId(id);
  };

  const handleSave = async () => {
    if (activeId) {
      await apiFetch(`/api/workflows/${activeId}`, {
        method: 'PUT',
        body: JSON.stringify({ name: wfName, nodes, edges }),
      });
    } else {
      const res = await apiFetch<{ id: string }>('/api/workflows', {
        method: 'POST',
        body: JSON.stringify({ name: wfName, nodes, edges }),
      });
      setActiveId(res.id);
    }
    await loadWorkflows();
  };

  const handleSelectWorkflow = (wf: WorkflowItem) => {
    setActiveId(wf.id);
    setWfName(wf.name);
    setNodes(wf.nodes as unknown as Node[]);
    setEdges(wf.edges as unknown as Edge[]);
    setSelectedNodeId(null);
    setNodeLogs({});
  };

  const handleDeleteWorkflow = async (id: string) => {
    await apiFetch(`/api/workflows/${id}`, { method: 'DELETE' });
    if (activeId === id) {
      setActiveId(null);
      setWfName('新工作流');
      setNodes(INITIAL_NODES);
      setEdges(INITIAL_EDGES);
    }
    await loadWorkflows();
  };

  const handleRun = async () => {
    if (running) return;
    setRunning(true);
    setNodeLogs({});
    setActiveNodeId(null);
    const targetId = activeId ?? 'unsaved';
    try {
      await streamSSE(
        `/api/workflows/${targetId}/run`,
        { input_text: runInput, nodes, edges },
        (evt) => {
          if (evt.type === 'node_start') {
            setActiveNodeId(String(evt.node_id));
          } else if (evt.type === 'node_delta') {
            const nid = String(evt.node_id);
            const delta = String(evt.content ?? '');
            setNodeLogs((prev) => ({ ...prev, [nid]: (prev[nid] ?? '') + delta }));
          } else if (evt.type === 'node_done') {
            const nid = String(evt.node_id);
            setNodeLogs((prev) => ({ ...prev, [nid]: String(evt.output ?? '') }));
          } else if (evt.type === 'node_error') {
            const nid = String(evt.node_id);
            const errMsg = String(evt.error ?? '');
            setNodeLogs((prev) => ({ ...prev, [nid]: `错误: ${errMsg}` }));
            pushToast('error', `节点执行失败: ${errMsg}`);
          } else if (evt.type === 'workflow_done') {
            setActiveNodeId(null);
            pushToast('success', '工作流执行完成');
          }
        },
      );
    } catch (err) {
      pushToast('error', `工作流运行失败: ${(err as Error).message}`);
    } finally {
      setRunning(false);
      setActiveNodeId(null);
    }
  };

  const selectedNode = nodes.find((n) => n.id === selectedNodeId);
  const updateSelectedData = (patch: Record<string, unknown>) => {
    if (!selectedNodeId) return;
    setNodes((nds) =>
      nds.map((n) => (n.id === selectedNodeId ? { ...n, data: { ...n.data, ...patch } } : n)),
    );
  };

  return (
    <div className="flex h-full flex-1 min-w-0">
      {/* Left saved workflows */}
      <div className="w-56 border-r border-slate-800 bg-slate-900/40 p-3 flex flex-col gap-3 shrink-0">
        <button
          type="button"
          onClick={() => {
            setActiveId(null);
            setWfName('新工作流');
            setNodes(INITIAL_NODES);
            setEdges(INITIAL_EDGES);
            setNodeLogs({});
          }}
          className="w-full flex items-center justify-center gap-1.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium"
        >
          <Plus className="w-3.5 h-3.5" />
          新建工作流
        </button>

        <div className="flex-1 overflow-y-auto space-y-1">
          {workflows.map((wf) => (
            <div
              key={wf.id}
              onClick={() => handleSelectWorkflow(wf)}
              className={`group flex items-center justify-between px-2.5 py-2 rounded-lg cursor-pointer text-xs ${
                wf.id === activeId
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:bg-slate-800/50 hover:text-slate-200'
              }`}
            >
              <span className="truncate">{wf.name}</span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleDeleteWorkflow(wf.id);
                }}
                className="opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-slate-700 text-slate-400 hover:text-rose-400"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Center canvas */}
      <div className="flex-1 flex flex-col min-w-0">
        <div className="h-12 px-4 border-b border-slate-800 flex items-center justify-between gap-2 bg-slate-900/50">
          <div className="flex items-center gap-2">
            <input
              value={wfName}
              onChange={(e) => setWfName(e.target.value)}
              className="bg-slate-950 border border-slate-700 rounded-md px-2.5 py-1 text-xs text-slate-100 w-44"
            />
            <button
              type="button"
              onClick={() => addNode('rag')}
              className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs text-emerald-300"
            >
              + 知识库节点
            </button>
            <button
              type="button"
              onClick={() => addNode('llm')}
              className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs text-violet-300"
            >
              + LLM 节点
            </button>
            <button
              type="button"
              onClick={() => addNode('condition')}
              className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs text-amber-300"
            >
              + 条件节点
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleSave}
              className="flex items-center gap-1 px-3 py-1.5 rounded-md border border-slate-700 hover:bg-slate-800 text-xs text-slate-200"
            >
              <Save className="w-3.5 h-3.5" />
              保存
            </button>
            <button
              type="button"
              onClick={handleRun}
              disabled={running}
              className="flex items-center gap-1 px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-500 text-xs text-white font-medium"
            >
              <Play className="w-3.5 h-3.5" />
              {running ? '运行中...' : '运行'}
            </button>
          </div>
        </div>

        <div className="flex-1 bg-slate-950">
          <ReactFlow
            nodes={nodes.map((n) => ({
              ...n,
              style: {
                ...n.style,
                boxShadow:
                  activeNodeId === n.id
                    ? '0 0 0 2px #38bdf8'
                    : selectedNodeId === n.id
                      ? '0 0 0 2px #f8fafc'
                      : undefined,
              },
            }))}
            edges={edges}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onNodeClick={(_, node) => setSelectedNodeId(node.id)}
            fitView
          >
            <Background color="#1e293b" gap={18} />
            <Controls />
            <MiniMap style={{ background: '#0f172a' }} nodeColor="#334155" />
          </ReactFlow>
        </div>
      </div>

      {/* Right inspector & run logs */}
      <div className="w-80 border-l border-slate-800 bg-slate-900/60 p-4 flex flex-col gap-4 overflow-y-auto shrink-0">
        <div>
          <label className="block text-xs font-medium text-slate-300 mb-1.5">运行输入文本</label>
          <textarea
            rows={3}
            value={runInput}
            onChange={(e) => setRunInput(e.target.value)}
            className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-100"
          />
        </div>

        {selectedNode && (
          <div className="border-t border-slate-800 pt-3 space-y-3">
            <div className="text-xs font-medium text-blue-400">
              节点配置 · {String(selectedNode.data.label ?? selectedNode.id)}
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">节点名称</label>
              <input
                value={String(selectedNode.data.label ?? '')}
                onChange={(e) => updateSelectedData({ label: e.target.value })}
                className="w-full bg-slate-950 border border-slate-700 rounded-md px-2.5 py-1 text-xs text-slate-100"
              />
            </div>

            {selectedNode.data.nodeType === 'llm' && (
              <>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">选择模型</label>
                  <select
                    value={String(selectedNode.data.modelConfigId ?? '')}
                    onChange={(e) => updateSelectedData({ modelConfigId: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-700 rounded-md px-2.5 py-1 text-xs text-slate-100"
                  >
                    <option value="">默认模型</option>
                    {models.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Prompt（使用 {'{{input}}'} 引用上游输出）
                  </label>
                  <textarea
                    rows={4}
                    value={String(selectedNode.data.prompt ?? '{{input}}')}
                    onChange={(e) => updateSelectedData({ prompt: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-700 rounded-md px-2.5 py-1 text-xs text-slate-100 font-mono"
                  />
                </div>
              </>
            )}

            {selectedNode.data.nodeType === 'rag' && (
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">关联知识库</label>
                <select
                  value={String(selectedNode.data.kbId ?? '')}
                  onChange={(e) => updateSelectedData({ kbId: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-700 rounded-md px-2.5 py-1 text-xs text-slate-100"
                >
                  <option value="">请选择知识库</option>
                  {knowledgeBases.map((kb) => (
                    <option key={kb.id} value={kb.id}>
                      {kb.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {selectedNode.data.nodeType === 'condition' && (
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">包含关键词</label>
                <input
                  value={String(selectedNode.data.keyword ?? '')}
                  onChange={(e) => updateSelectedData({ keyword: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-700 rounded-md px-2.5 py-1 text-xs text-slate-100"
                />
              </div>
            )}
          </div>
        )}

        <div className="border-t border-slate-800 pt-3 space-y-2 flex-1">
          <div className="text-xs font-medium text-slate-300">执行结果日志</div>
          {Object.keys(nodeLogs).length === 0 ? (
            <p className="text-xs text-slate-500">点击上方「运行」查看各节点实时输出。</p>
          ) : (
            Object.entries(nodeLogs).map(([nid, out]) => {
              const n = nodes.find((item) => item.id === nid);
              return (
                <div key={nid} className="p-2.5 rounded-lg bg-slate-950 border border-slate-800 text-xs">
                  <div className="font-medium text-emerald-400 mb-1">
                    {String(n?.data?.label ?? nid)}
                  </div>
                  <div className="text-slate-300 whitespace-pre-wrap max-h-40 overflow-y-auto">
                    {out}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
