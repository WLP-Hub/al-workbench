import React, { useEffect, useState } from 'react';
import { BookOpen, FileText, Plus, Search, Trash2, Upload } from 'lucide-react';
import { apiFetch } from '../../api/client';
import { useAppStore } from '../../stores/useAppStore';
import type { Citation, KBDocument } from '../../types';

export const KnowledgeView: React.FC = () => {
  const { knowledgeBases, fetchKnowledgeBases } = useAppStore();

  const [selectedKbId, setSelectedKbId] = useState<string | null>(null);
  const [docs, setDocs] = useState<KBDocument[]>([]);
  const [newKbName, setNewKbName] = useState('');
  const [newKbDesc, setNewKbDesc] = useState('');
  const [uploading, setUploading] = useState(false);

  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<Citation[]>([]);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    if (!selectedKbId && knowledgeBases.length > 0) {
      setSelectedKbId(knowledgeBases[0].id);
    }
  }, [knowledgeBases, selectedKbId]);

  const loadDocs = async (kbId: string) => {
    const res = await apiFetch<KBDocument[]>(`/api/kb/${kbId}/documents`);
    setDocs(res);
  };

  useEffect(() => {
    if (selectedKbId) {
      loadDocs(selectedKbId);
      setHits([]);
    } else {
      setDocs([]);
    }
  }, [selectedKbId]);

  const handleCreateKb = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newKbName.trim()) return;
    const res = await apiFetch<{ id: string }>('/api/kb', {
      method: 'POST',
      body: JSON.stringify({ name: newKbName.trim(), description: newKbDesc.trim() }),
    });
    setNewKbName('');
    setNewKbDesc('');
    await fetchKnowledgeBases();
    setSelectedKbId(res.id);
  };

  const handleDeleteKb = async (kbId: string) => {
    await apiFetch(`/api/kb/${kbId}`, { method: 'DELETE' });
    if (selectedKbId === kbId) setSelectedKbId(null);
    await fetchKnowledgeBases();
  };

  const handleUploadFiles = async (files: FileList | null) => {
    if (!files || !selectedKbId) return;
    setUploading(true);
    try {
      for (const file of Array.from(files)) {
        const form = new FormData();
        form.append('file', file);
        await apiFetch(`/api/kb/${selectedKbId}/upload`, {
          method: 'POST',
          body: form,
        });
      }
      await loadDocs(selectedKbId);
      await fetchKnowledgeBases();
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteDoc = async (docId: string) => {
    if (!selectedKbId) return;
    await apiFetch(`/api/kb/${selectedKbId}/documents/${docId}`, { method: 'DELETE' });
    await loadDocs(selectedKbId);
    await fetchKnowledgeBases();
  };

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedKbId || !query.trim()) return;
    setSearching(true);
    try {
      const res = await apiFetch<{ hits: Citation[] }>(`/api/kb/${selectedKbId}/search`, {
        method: 'POST',
        body: JSON.stringify({ query: query.trim(), top_k: 4 }),
      });
      setHits(res.hits);
    } finally {
      setSearching(false);
    }
  };

  const activeKb = knowledgeBases.find((k) => k.id === selectedKbId);

  return (
    <div className="flex h-full flex-1 min-w-0">
      {/* Left KB list */}
      <div className="w-72 border-r border-slate-800 bg-slate-900/40 p-4 flex flex-col gap-4 shrink-0">
        <form onSubmit={handleCreateKb} className="space-y-2">
          <div className="text-xs font-medium text-slate-300">新建知识库</div>
          <input
            value={newKbName}
            onChange={(e) => setNewKbName(e.target.value)}
            placeholder="知识库名称"
            required
            className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-blue-500"
          />
          <input
            value={newKbDesc}
            onChange={(e) => setNewKbDesc(e.target.value)}
            placeholder="描述（可选）"
            className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-blue-500"
          />
          <button
            type="submit"
            className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium"
          >
            <Plus className="w-3.5 h-3.5" />
            创建知识库
          </button>
        </form>

        <div className="border-t border-slate-800 pt-3 flex-1 overflow-y-auto space-y-1.5">
          {knowledgeBases.map((kb) => (
            <div
              key={kb.id}
              onClick={() => setSelectedKbId(kb.id)}
              className={`group flex items-center justify-between p-2.5 rounded-lg cursor-pointer ${
                kb.id === selectedKbId
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:bg-slate-800/50 hover:text-slate-200'
              }`}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-sm font-medium truncate">
                  <BookOpen className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span className="truncate">{kb.name}</span>
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  {kb.doc_count} 文档 · {kb.chunk_count} 切片
                </div>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleDeleteKb(kb.id);
                }}
                className="opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-slate-700 text-slate-400 hover:text-rose-400"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Right detail */}
      <div className="flex-1 overflow-y-auto p-6">
        {!activeKb ? (
          <div className="h-full flex items-center justify-center text-sm text-slate-500">
            请在左侧创建或选择一个本地知识库
          </div>
        ) : (
          <div className="max-w-4xl mx-auto space-y-6">
            <div className="flex items-center justify-between">
              <div>
                <h1 className="text-xl font-semibold text-slate-100">{activeKb.name}</h1>
                <p className="text-xs text-slate-400 mt-1">
                  {activeKb.description || '支持本地解析 PDF、DOCX、Markdown、TXT 等文档并切片检索。'}
                </p>
              </div>
              <label className="flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium cursor-pointer">
                <Upload className="w-4 h-4" />
                <span>{uploading ? '解析入库中...' : '上传文档'}</span>
                <input
                  type="file"
                  multiple
                  accept=".txt,.md,.pdf,.docx,.csv,.json,.py,.ts,.tsx,.js,.html"
                  onChange={(e) => handleUploadFiles(e.target.files)}
                  className="hidden"
                />
              </label>
            </div>

            {/* Documents table */}
            <div className="bg-slate-900/60 border border-slate-800 rounded-xl overflow-hidden">
              <div className="px-4 py-2.5 border-b border-slate-800 text-xs font-medium text-slate-300">
                已索引文档 ({docs.length})
              </div>
              {docs.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  暂无文档，点击右上角「上传文档」导入资料。
                </div>
              ) : (
                <div className="divide-y divide-slate-800/80">
                  {docs.map((doc) => (
                    <div
                      key={doc.id}
                      className="px-4 py-3 flex items-center justify-between text-sm"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <FileText className="w-4 h-4 text-blue-400 shrink-0" />
                        <span className="text-slate-200 truncate">{doc.filename}</span>
                      </div>
                      <div className="flex items-center gap-4 text-xs text-slate-400 shrink-0">
                        <span>{doc.chunk_count} 个切片</span>
                        <span>{(doc.file_size / 1024).toFixed(1)} KB</span>
                        <button
                          type="button"
                          onClick={() => handleDeleteDoc(doc.id)}
                          className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-rose-400"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Retrieval test */}
            <div className="bg-slate-900/60 border border-slate-800 rounded-xl p-4 space-y-3">
              <div className="text-xs font-medium text-slate-300">RAG 检索调试</div>
              <form onSubmit={handleSearch} className="flex gap-2">
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="输入测试问题，查看命中的知识库片段与相关度..."
                  className="flex-1 bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-blue-500"
                />
                <button
                  type="submit"
                  disabled={searching}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium"
                >
                  <Search className="w-3.5 h-3.5" />
                  检索
                </button>
              </form>

              {hits.length > 0 && (
                <div className="space-y-2 pt-2">
                  {hits.map((h) => (
                    <div
                      key={h.chunk_id}
                      className="p-3 rounded-lg bg-slate-950 border border-slate-800 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between text-emerald-400">
                        <span className="font-medium">{h.filename}</span>
                        <span>相关度: {h.score}</span>
                      </div>
                      <p className="text-slate-300 leading-relaxed whitespace-pre-wrap">
                        {h.content}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
