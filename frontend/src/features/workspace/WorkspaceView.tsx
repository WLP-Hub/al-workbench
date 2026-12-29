import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Eye,
  FileCode2,
  FilePlus2,
  Folder,
  FolderOpen,
  Play,
  RefreshCw,
  Save,
  Terminal,
  X,
} from 'lucide-react';
import { apiFetch } from '../../api/client';
import { useAppStore } from '../../stores/useAppStore';
import type { OpenEditorTab, WorkspaceNode } from '../../types';
import { AgentPanel } from './AgentPanel';

function fileBadgeColor(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  if (['ts', 'tsx'].includes(ext)) return 'text-sky-400';
  if (['js', 'jsx'].includes(ext)) return 'text-amber-300';
  if (ext === 'py') return 'text-yellow-400';
  if (['json', 'toml', 'yaml', 'yml'].includes(ext)) return 'text-orange-400';
  if (['md', 'txt'].includes(ext)) return 'text-emerald-400';
  if (['css', 'html'].includes(ext)) return 'text-pink-400';
  if (ext === 'rs') return 'text-rose-400';
  return 'text-slate-400';
}

export const WorkspaceView: React.FC = () => {
  const { openCanvas } = useAppStore();

  const [rootPath, setRootPath] = useState('');
  const [inputRoot, setInputRoot] = useState('');
  const [tree, setTree] = useState<WorkspaceNode[]>([]);
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({});
  const [loadingTree, setLoadingTree] = useState(false);

  const [tabs, setTabs] = useState<OpenEditorTab[]>([]);
  const [activeTabPath, setActiveTabPath] = useState<string | null>(null);
  const [savingPath, setSavingPath] = useState<string | null>(null);

  const [newFileModal, setNewFileModal] = useState(false);
  const [newFileRelPath, setNewFileRelPath] = useState('');

  // Terminal state
  const [terminalOpen, setTerminalOpen] = useState(true);
  const [cmdInput, setCmdInput] = useState('');
  const [cmdRunning, setCmdRunning] = useState(false);
  const [cmdOutput, setCmdOutput] = useState<string>('就绪。可在当前工程目录下执行构建、测试或脚本命令。\n');

  const lineRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<HTMLTextAreaElement>(null);

  const loadTree = useCallback(async (targetRoot?: string) => {
    setLoadingTree(true);
    try {
      const qs = targetRoot ? `?root=${encodeURIComponent(targetRoot)}` : '';
      const res = await apiFetch<{ root: string; name: string; tree: WorkspaceNode[] }>(
        `/api/workspace/tree${qs}`,
      );
      setRootPath(res.root);
      setInputRoot(res.root);
      setTree(res.tree);
    } finally {
      setLoadingTree(false);
    }
  }, []);

  useEffect(() => {
    loadTree();
  }, [loadTree]);

  const activeTab = useMemo(
    () => tabs.find((t) => t.path === activeTabPath) ?? null,
    [tabs, activeTabPath],
  );

  const openFile = async (node: WorkspaceNode) => {
    const existing = tabs.find((t) => t.path === node.path);
    if (existing) {
      setActiveTabPath(node.path);
      return;
    }
    const file = await apiFetch<{ path: string; name: string; ext: string; content: string }>(
      `/api/workspace/file?path=${encodeURIComponent(node.path)}`,
    );
    setTabs((prev) => [
      ...prev,
      {
        path: file.path,
        name: file.name,
        ext: file.ext,
        content: file.content,
        savedContent: file.content,
      },
    ]);
    setActiveTabPath(file.path);
  };

  const closeTab = (path: string) => {
    setTabs((prev) => {
      const next = prev.filter((t) => t.path !== path);
      if (activeTabPath === path) {
        setActiveTabPath(next.length > 0 ? next[next.length - 1].path : null);
      }
      return next;
    });
  };

  const updateTabContent = (path: string, content: string) => {
    setTabs((prev) => prev.map((t) => (t.path === path ? { ...t, content } : t)));
  };

  const saveTab = useCallback(
    async (tab: OpenEditorTab | null) => {
      if (!tab) return;
      setSavingPath(tab.path);
      try {
        await apiFetch('/api/workspace/file', {
          method: 'POST',
          body: JSON.stringify({ path: tab.path, content: tab.content }),
        });
        setTabs((prev) =>
          prev.map((t) => (t.path === tab.path ? { ...t, savedContent: tab.content } : t)),
        );
      } finally {
        setSavingPath(null);
      }
    },
    [],
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        if (activeTab) {
          e.preventDefault();
          saveTab(activeTab);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTab, saveTab]);

  const handleCreateFile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFileRelPath.trim() || !rootPath) return;
    const sep = rootPath.includes('\\') ? '\\' : '/';
    const fullPath = `${rootPath.replace(/[\\/]+$/, '')}${sep}${newFileRelPath.trim()}`;
    await apiFetch('/api/workspace/create', {
      method: 'POST',
      body: JSON.stringify({ path: fullPath, is_dir: false, content: '' }),
    });
    setNewFileRelPath('');
    setNewFileModal(false);
    await loadTree(rootPath);
    await openFile({ name: fullPath.split(/[\\/]/).pop() ?? 'file', path: fullPath, is_dir: false });
  };

  const handleRunCmd = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!cmdInput.trim() || !rootPath || cmdRunning) return;
    const cmd = cmdInput.trim();
    setCmdRunning(true);
    setTerminalOpen(true);
    setCmdOutput((prev) => `${prev}\n$ ${cmd}\n`);
    try {
      const res = await apiFetch<{ exit_code: number; stdout: string; stderr: string }>(
        '/api/workspace/exec',
        {
          method: 'POST',
          body: JSON.stringify({ cwd: rootPath, command: cmd }),
        },
      );
      const out = [res.stdout, res.stderr, `[exit_code: ${res.exit_code}]`]
        .filter(Boolean)
        .join('\n');
      setCmdOutput((prev) => `${prev}${out}\n`);
    } catch (err) {
      setCmdOutput((prev) => `${prev}[error] ${String(err)}\n`);
    } finally {
      setCmdRunning(false);
      setCmdInput('');
    }
  };

  const handleAgentFileChanged = useCallback(
    async (changedPath: string) => {
      await loadTree(rootPath);
      if (!changedPath) return;
      try {
        const file = await apiFetch<{ path: string; name: string; ext: string; content: string }>(
          `/api/workspace/file?path=${encodeURIComponent(changedPath)}`,
        );
        setTabs((prev) => {
          const exists = prev.some((t) => t.path === file.path);
          if (exists) {
            return prev.map((t) =>
              t.path === file.path
                ? { ...t, content: file.content, savedContent: file.content }
                : t,
            );
          }
          return [
            ...prev,
            {
              path: file.path,
              name: file.name,
              ext: file.ext,
              content: file.content,
              savedContent: file.content,
            },
          ];
        });
        setActiveTabPath(file.path);
      } catch {
        // ignore if file cannot be opened
      }
    },
    [loadTree, rootPath],
  );

  const lineCount = activeTab ? activeTab.content.split('\n').length : 0;

  const renderTree = (nodes: WorkspaceNode[], depth = 0) =>
    nodes.map((node) => {
      if (node.is_dir) {
        const isOpen = !!expandedDirs[node.path];
        return (
          <div key={node.path}>
            <div
              onClick={() =>
                setExpandedDirs((prev) => ({ ...prev, [node.path]: !prev[node.path] }))
              }
              style={{ paddingLeft: `${depth * 12 + 10}px` }}
              className="flex items-center gap-1.5 py-1.5 pr-2 text-xs text-slate-300 hover:bg-white/[0.05] rounded-md cursor-pointer transition-colors"
            >
              {isOpen ? (
                <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              )}
              {isOpen ? (
                <FolderOpen className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              ) : (
                <Folder className="w-3.5 h-3.5 text-amber-400/80 shrink-0" />
              )}
              <span className="truncate">{node.name}</span>
            </div>
            {isOpen && node.children && renderTree(node.children, depth + 1)}
          </div>
        );
      }

      const isActive = activeTabPath === node.path;
      return (
        <div
          key={node.path}
          onClick={() => openFile(node)}
          style={{ paddingLeft: `${depth * 12 + 24}px` }}
          className={`flex items-center gap-1.5 py-1.5 pr-2 text-xs rounded-md cursor-pointer transition-colors ${
            isActive
              ? 'bg-blue-500/15 text-blue-300 border border-blue-500/25'
              : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-200'
          }`}
        >
          <FileCode2 className={`w-3.5 h-3.5 shrink-0 ${fileBadgeColor(node.name)}`} />
          <span className="truncate">{node.name}</span>
        </div>
      );
    });

  return (
    <div className="flex flex-col h-full flex-1 min-w-0">
      {/* Top Engineering Toolbar */}
      <header className="h-12 px-4 border-b border-white/[0.07] glass-panel flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2 min-w-0 flex-1 max-w-2xl">
          <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 shrink-0">
            工程模式
          </span>
          <input
            value={inputRoot}
            onChange={(e) => setInputRoot(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') loadTree(inputRoot);
            }}
            placeholder="输入本地工程目录路径..."
            className="flex-1 min-w-0 bg-slate-950/70 border border-white/[0.08] rounded-lg px-3 py-1 text-xs text-slate-200 font-mono focus:outline-none focus:border-blue-500/70"
          />
          <button
            type="button"
            onClick={() => loadTree(inputRoot)}
            className="px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs text-slate-200 transition-colors shrink-0"
          >
            打开目录
          </button>
          <button
            type="button"
            onClick={() => loadTree(rootPath)}
            className="p-1.5 rounded-lg hover:bg-white/[0.08] text-slate-400 hover:text-slate-200"
            title="刷新文件树"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingTree ? 'animate-spin' : ''}`} />
          </button>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setNewFileModal(true)}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.07] text-xs text-slate-200"
          >
            <FilePlus2 className="w-3.5 h-3.5 text-sky-400" />
            新建文件
          </button>
          <button
            type="button"
            onClick={() => setTerminalOpen((v) => !v)}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs transition-colors ${
              terminalOpen
                ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                : 'bg-white/[0.05] border-white/[0.07] text-slate-300'
            }`}
          >
            <Terminal className="w-3.5 h-3.5" />
            终端
          </button>
          {activeTab && (
            <button
              type="button"
              onClick={() =>
                openCanvas({
                  title: activeTab.name,
                  artifact_type:
                    activeTab.ext === 'html'
                      ? 'html'
                      : activeTab.ext === 'md'
                        ? 'markdown'
                        : activeTab.ext === 'svg'
                          ? 'svg'
                          : 'code',
                  language: activeTab.ext || 'text',
                  content: activeTab.content,
                })
              }
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-600/20 hover:bg-blue-600/30 border border-blue-500/30 text-xs text-blue-300"
            >
              <Eye className="w-3.5 h-3.5" />
              Canvas 预览
            </button>
          )}
        </div>
      </header>

      {/* Main 3-Pane IDE Body */}
      <div className="flex-1 flex min-h-0">
        {/* Left File Explorer */}
        <aside className="w-60 border-r border-white/[0.07] bg-slate-950/50 flex flex-col shrink-0">
          <div className="px-3 py-2 text-[11px] font-medium uppercase tracking-wider text-slate-500 border-b border-white/[0.05]">
            文件资源管理器
          </div>
          <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">{renderTree(tree)}</div>
        </aside>

        {/* Center Code Editor + Bottom Terminal */}
        <section className="flex-1 flex flex-col min-w-0 bg-[#080c14]">
          {/* Tabs bar */}
          <div className="h-9 border-b border-white/[0.07] bg-slate-950/70 flex items-center justify-between px-2 shrink-0">
            <div className="flex items-center gap-1 overflow-x-auto">
              {tabs.map((tab) => {
                const dirty = tab.content !== tab.savedContent;
                const active = tab.path === activeTabPath;
                return (
                  <div
                    key={tab.path}
                    onClick={() => setActiveTabPath(tab.path)}
                    className={`group flex items-center gap-2 px-3 py-1 rounded-md text-xs cursor-pointer transition-colors shrink-0 ${
                      active
                        ? 'bg-slate-800/90 text-slate-100 border border-white/[0.08]'
                        : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-200'
                    }`}
                  >
                    <FileCode2 className={`w-3.5 h-3.5 ${fileBadgeColor(tab.name)}`} />
                    <span>{tab.name}</span>
                    {dirty && <span className="w-1.5 h-1.5 rounded-full bg-amber-400" title="未保存" />}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        closeTab(tab.path);
                      }}
                      className="opacity-60 hover:opacity-100 hover:text-rose-400"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}
            </div>

            {activeTab && (
              <button
                type="button"
                onClick={() => saveTab(activeTab)}
                disabled={savingPath === activeTab.path}
                className="flex items-center gap-1 px-2.5 py-1 rounded bg-blue-600/90 hover:bg-blue-500 text-white text-[11px] font-medium shrink-0"
              >
                <Save className="w-3 h-3" />
                {savingPath === activeTab.path ? '保存中' : '保存 (Ctrl+S)'}
              </button>
            )}
          </div>

          {/* Editor Canvas */}
          <div className="flex-1 min-h-0 flex relative overflow-hidden">
            {!activeTab ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center p-6">
                <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-blue-500/20 to-indigo-500/20 border border-blue-500/30 flex items-center justify-center mb-4">
                  <FileCode2 className="w-7 h-7 text-blue-400" />
                </div>
                <h3 className="text-base font-medium text-slate-200 mb-1">工程模式工作区</h3>
                <p className="text-xs text-slate-400 max-w-sm">
                  在左侧点击任意文件即可开始编辑，右侧 AI 工程助手可直接读取当前文件并提供一键代码修改。
                </p>
              </div>
            ) : (
              <>
                {/* Line numbers gutter (single text node for large-file perf) */}
                <pre
                  ref={lineRef as unknown as React.RefObject<HTMLPreElement>}
                  aria-hidden="true"
                  className="w-12 py-3 pr-2 m-0 text-right font-mono text-xs leading-6 text-slate-600 bg-slate-950/60 border-r border-white/[0.05] select-none overflow-hidden shrink-0"
                >
                  {Array.from({ length: lineCount }, (_, i) => i + 1).join('\n')}
                </pre>
                <textarea
                  ref={editorRef}
                  value={activeTab.content}
                  onChange={(e) => updateTabContent(activeTab.path, e.target.value)}
                  onScroll={(e) => {
                    if (lineRef.current) {
                      lineRef.current.scrollTop = e.currentTarget.scrollTop;
                    }
                  }}
                  spellCheck={false}
                  className="flex-1 bg-transparent text-slate-200 font-mono text-xs leading-6 p-3 focus:outline-none resize-none overflow-auto whitespace-pre"
                />
              </>
            )}
          </div>

          {/* Bottom Terminal */}
          {terminalOpen && (
            <div className="h-44 border-t border-white/[0.08] bg-slate-950/90 flex flex-col shrink-0">
              <div className="h-8 px-3 border-b border-white/[0.06] flex items-center justify-between text-xs text-slate-400">
                <span className="flex items-center gap-1.5 font-medium text-slate-300">
                  <Terminal className="w-3.5 h-3.5 text-emerald-400" />
                  工程终端 ({rootPath})
                </span>
                <button
                  type="button"
                  onClick={() => setCmdOutput('')}
                  className="text-[11px] text-slate-500 hover:text-slate-300"
                >
                  清空
                </button>
              </div>
              <pre className="flex-1 overflow-y-auto p-3 font-mono text-[11px] text-slate-300 whitespace-pre-wrap leading-relaxed">
                {cmdOutput}
              </pre>
              <form
                onSubmit={handleRunCmd}
                className="h-9 px-3 border-t border-white/[0.06] flex items-center gap-2"
              >
                <span className="text-emerald-400 font-mono text-xs">$</span>
                <input
                  value={cmdInput}
                  onChange={(e) => setCmdInput(e.target.value)}
                  placeholder="输入命令，例如: git status / npm run build / python --version"
                  className="flex-1 bg-transparent text-xs font-mono text-slate-100 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={cmdRunning}
                  className="flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600/80 hover:bg-emerald-500 text-white text-[11px]"
                >
                  <Play className="w-3 h-3" />
                  {cmdRunning ? '运行中' : '执行'}
                </button>
              </form>
            </div>
          )}
        </section>

        {/* Right Autonomous Engineering Agent */}
        <AgentPanel
          rootPath={rootPath}
          activeFilePath={activeTab?.path ?? ''}
          activeFileContent={activeTab?.content ?? ''}
          onFileChanged={handleAgentFileChanged}
        />
      </div>

      {/* New file modal */}
      {newFileModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateFile}
            className="w-full max-w-md glass-card rounded-2xl p-5 space-y-4"
          >
            <h3 className="text-sm font-semibold text-slate-100">新建工程文件</h3>
            <input
              value={newFileRelPath}
              onChange={(e) => setNewFileRelPath(e.target.value)}
              placeholder="相对路径，例如: src/utils/helper.ts"
              autoFocus
              required
              className="w-full bg-slate-950 border border-white/[0.1] rounded-lg px-3 py-2 text-xs text-slate-100 font-mono focus:outline-none focus:border-blue-500"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNewFileModal(false)}
                className="px-3 py-1.5 rounded-lg text-xs text-slate-400 hover:bg-white/[0.06]"
              >
                取消
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium"
              >
                创建并打开
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
