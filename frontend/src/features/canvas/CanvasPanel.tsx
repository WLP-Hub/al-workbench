import React, { useEffect, useRef, useState } from 'react';
import { Code2, Download, Eye, Save, X } from 'lucide-react';
import { apiFetch } from '../../api/client';
import { MarkdownRenderer } from '../../components/MarkdownRenderer';
import { useAppStore } from '../../stores/useAppStore';

export const CanvasPanel: React.FC = () => {
  const {
    canvasOpen,
    activeArtifact,
    closeCanvas,
    updateActiveArtifactContent,
    activeConversationId,
    pushToast,
  } = useAppStore();

  const [mode, setMode] = useState<'preview' | 'code'>('preview');
  const [saving, setSaving] = useState(false);
  const [mermaidSvg, setMermaidSvg] = useState('');
  const [mermaidError, setMermaidError] = useState('');
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!canvasOpen || !activeArtifact || mode !== 'preview') return;
    if (activeArtifact.artifact_type !== 'mermaid') {
      setMermaidSvg('');
      setMermaidError('');
      return;
    }

    let cancelled = false;
    const id = `mermaid-${Date.now()}`;
    setMermaidError('');

    import('mermaid')
      .then(async (mod) => {
        const mermaid = mod.default;
        mermaid.initialize({ startOnLoad: false, theme: 'dark', securityLevel: 'strict' });
        const { svg } = await mermaid.render(id, activeArtifact.content);
        if (!cancelled && mountedRef.current) {
          setMermaidSvg(svg);
        }
      })
      .catch((err) => {
        if (!cancelled && mountedRef.current) {
          setMermaidSvg('');
          setMermaidError(String(err));
        }
      });

    return () => {
      cancelled = true;
    };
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
      pushToast('success', `作品已保存为 v${res.version}`);
    } catch (err) {
      pushToast('error', `保存失败: ${(err as Error).message}`);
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

  const svgSrcDoc = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:16px;background:#020617;display:flex;align-items:center;justify-content:center;min-height:100vh;box-sizing:border-box;}svg{max-width:100%;height:auto;}</style></head><body>${activeArtifact.content}</body></html>`;
  const mermaidSrcDoc = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:16px;background:#020617;display:flex;align-items:center;justify-content:center;min-height:100vh;box-sizing:border-box;color:#e2e8f0;}svg{max-width:100%;height:auto;}</style></head><body>${mermaidSvg}</body></html>`;

  return (
    <aside className="w-[460px] xl:w-[540px] border-l border-white/[0.08] glass-panel flex flex-col h-full shrink-0">
      <div className="h-12 px-4 border-b border-white/[0.07] flex items-center justify-between gap-2">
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
          <iframe
            title={activeArtifact.title}
            sandbox=""
            srcDoc={svgSrcDoc}
            className="w-full h-full min-h-[400px] bg-slate-950 rounded-lg border border-slate-800"
          />
        ) : activeArtifact.artifact_type === 'mermaid' ? (
          mermaidError ? (
            <pre className="p-4 rounded-lg bg-rose-950/40 border border-rose-500/30 text-rose-300 text-xs whitespace-pre-wrap">
              {mermaidError}
            </pre>
          ) : (
            <iframe
              title={activeArtifact.title}
              sandbox=""
              srcDoc={mermaidSrcDoc}
              className="w-full h-full min-h-[400px] bg-slate-950 rounded-lg border border-slate-800"
            />
          )
        ) : (
          <div className="bg-slate-950 p-4 rounded-lg border border-slate-800">
            <MarkdownRenderer content={activeArtifact.content} />
          </div>
        )}
      </div>
    </aside>
  );
};

export default CanvasPanel;
