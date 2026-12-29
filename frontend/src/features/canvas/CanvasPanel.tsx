import React, { useEffect, useRef, useState } from 'react';
import mermaid from 'mermaid';
import { Code2, Download, Eye, Save, X } from 'lucide-react';
import { apiFetch } from '../../api/client';
import { MarkdownRenderer } from '../../components/MarkdownRenderer';
import { useAppStore } from '../../stores/useAppStore';

mermaid.initialize({ startOnLoad: false, theme: 'dark' });

export const CanvasPanel: React.FC = () => {
  const {
    canvasOpen,
    activeArtifact,
    closeCanvas,
    updateActiveArtifactContent,
    activeConversationId,
  } = useAppStore();

  const [mode, setMode] = useState<'preview' | 'code'>('preview');
  const [saving, setSaving] = useState(false);
  const [saveTip, setSaveTip] = useState('');
  const mermaidRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!canvasOpen || !activeArtifact || mode !== 'preview') return;
    if (activeArtifact.artifact_type === 'mermaid' && mermaidRef.current) {
      const id = `mermaid-${Date.now()}`;
      mermaid
        .render(id, activeArtifact.content)
        .then(({ svg }) => {
          if (mermaidRef.current) mermaidRef.current.innerHTML = svg;
        })
        .catch((err) => {
          if (mermaidRef.current) {
            mermaidRef.current.innerHTML = `<pre class="text-rose-400 text-xs">${String(err)}</pre>`;
          }
        });
    }
  }, [canvasOpen, activeArtifact, mode]);

  if (!canvasOpen || !activeArtifact) return null;

  const canVisualPreview =
    activeArtifact.artifact_type === 'html' ||
    activeArtifact.artifact_type === 'svg' ||
    activeArtifact.artifact_type === 'mermaid' ||
    activeArtifact.artifact_type === 'markdown';

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await apiFetch<{ id: string; version: number }>('/api/artifacts', {
        method: 'POST',
        body: JSON.stringify({
          conversation_id: activeConversationId ?? '',
          title: activeArtifact.title,
          artifact_type: activeArtifact.artifact_type,
          language: activeArtifact.language,
          content: activeArtifact.content,
        }),
      });
      setSaveTip(`已保存 v${res.version}`);
      setTimeout(() => setSaveTip(''), 2000);
    } finally {
      setSaving(false);
    }
  };

  const handleDownload = () => {
    const extMap: Record<string, string> = {
      html: 'html',
      markdown: 'md',
      svg: 'svg',
      mermaid: 'mmd',
    };
    const ext = extMap[activeArtifact.artifact_type] ?? (activeArtifact.language || 'txt');
    const blob = new Blob([activeArtifact.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeArtifact.title.replace(/\s+/g, '_')}.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <aside className="w-[460px] xl:w-[540px] border-l border-slate-800 bg-slate-900/70 flex flex-col h-full shrink-0">
      <div className="h-12 px-4 border-b border-slate-800 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-medium text-slate-100 truncate">{activeArtifact.title}</h3>
          <p className="text-[11px] text-slate-400 font-mono">
            {activeArtifact.artifact_type} · {activeArtifact.language}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          {canVisualPreview && (
            <div className="flex bg-slate-800 rounded-md p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setMode('preview')}
                className={`flex items-center gap-1 px-2 py-1 rounded ${
                  mode === 'preview' ? 'bg-blue-600 text-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                <Eye className="w-3.5 h-3.5" />
                预览
              </button>
              <button
                type="button"
                onClick={() => setMode('code')}
                className={`flex items-center gap-1 px-2 py-1 rounded ${
                  mode === 'code' ? 'bg-blue-600 text-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                <Code2 className="w-3.5 h-3.5" />
                源码
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="p-1.5 rounded-md hover:bg-slate-800 text-slate-300 hover:text-white"
            title="保存版本"
          >
            <Save className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={handleDownload}
            className="p-1.5 rounded-md hover:bg-slate-800 text-slate-300 hover:text-white"
            title="导出到本地文件"
          >
            <Download className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={closeCanvas}
            className="p-1.5 rounded-md hover:bg-slate-800 text-slate-400 hover:text-white"
            title="关闭 Canvas"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {saveTip && (
        <div className="px-4 py-1 bg-emerald-500/15 text-emerald-300 text-xs border-b border-emerald-500/20">
          {saveTip}
        </div>
      )}

      <div className="flex-1 overflow-auto p-4">
        {mode === 'code' || !canVisualPreview ? (
          <textarea
            value={activeArtifact.content}
            onChange={(e) => updateActiveArtifactContent(e.target.value)}
            spellCheck={false}
            className="w-full h-full min-h-[400px] bg-slate-950 text-slate-200 font-mono text-xs p-3 rounded-lg border border-slate-800 focus:outline-none focus:border-blue-500 resize-none leading-relaxed"
          />
        ) : activeArtifact.artifact_type === 'html' ? (
          <iframe
            title={activeArtifact.title}
            sandbox="allow-scripts"
            srcDoc={activeArtifact.content}
            className="w-full h-full min-h-[450px] bg-white rounded-lg border border-slate-700"
          />
        ) : activeArtifact.artifact_type === 'svg' ? (
          <div
            className="w-full flex items-center justify-center bg-slate-950 p-4 rounded-lg border border-slate-800"
            dangerouslySetInnerHTML={{ __html: activeArtifact.content }}
          />
        ) : activeArtifact.artifact_type === 'mermaid' ? (
          <div
            ref={mermaidRef}
            className="w-full flex items-center justify-center bg-slate-950 p-4 rounded-lg border border-slate-800 overflow-auto"
          />
        ) : (
          <div className="bg-slate-950 p-4 rounded-lg border border-slate-800">
            <MarkdownRenderer content={activeArtifact.content} />
          </div>
        )}
      </div>
    </aside>
  );
};
