import React, { useState } from 'react';
import { Plus, Sparkles, Trash2 } from 'lucide-react';
import { apiFetch } from '../../api/client';
import { useAppStore } from '../../stores/useAppStore';

export const PromptsView: React.FC = () => {
  const { prompts, fetchPrompts } = useAppStore();
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('通用');
  const [description, setDescription] = useState('');
  const [content, setContent] = useState('');
  const [creating, setCreating] = useState(false);
  const [filterCat, setFilterCat] = useState('全部');

  const categories = ['全部', ...Array.from(new Set(prompts.map((p) => p.category)))];
  const filtered = filterCat === '全部' ? prompts : prompts.filter((p) => p.category === filterCat);

  const handleCreate = async (e: React.FormEvent) => {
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
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async (id: string) => {
    await apiFetch(`/api/prompts/${id}`, { method: 'DELETE' });
    await fetchPrompts();
  };

  return (
    <div className="flex-1 overflow-y-auto p-6">
      <div className="max-w-5xl mx-auto space-y-6">
        <div>
          <h1 className="text-xl font-semibold text-slate-100">Prompt 模板库</h1>
          <p className="text-sm text-slate-400 mt-1">
            使用 <code className="text-sky-400">{'{{变量名}}'}</code> 定义动态插槽，在对话中一键调用。
          </p>
        </div>

        <form
          onSubmit={handleCreate}
          className="bg-slate-900/70 border border-slate-800 rounded-xl p-5 space-y-4"
        >
          <div className="text-sm font-medium text-slate-200 flex items-center gap-2">
            <Plus className="w-4 h-4 text-blue-400" />
            新建 Prompt 模板
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="模板名称"
              required
              className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-blue-500"
            />
            <input
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="分类（如：编程开发）"
              className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-blue-500"
            />
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="简短描述（可选）"
              className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-blue-500"
            />
          </div>
          <textarea
            rows={4}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder="输入模板内容，例如：请帮我将以下 {{language}} 代码重构为更优雅的形式：&#10;{{code}}"
            required
            className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-blue-500"
          />
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={creating}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium"
            >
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
                filterCat === cat
                  ? 'bg-blue-600 text-white'
                  : 'bg-slate-900 text-slate-400 hover:text-slate-200 border border-slate-800'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((p) => (
            <div
              key={p.id}
              className="bg-slate-900/60 border border-slate-800 rounded-xl p-4 flex flex-col justify-between gap-3"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
                    <h3 className="font-medium text-slate-100 text-sm">{p.title}</h3>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                      {p.category}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleDelete(p.id)}
                      className="p-1 rounded hover:bg-slate-800 text-slate-500 hover:text-rose-400"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                {p.description && <p className="text-xs text-slate-400 mt-1.5">{p.description}</p>}
                <pre className="mt-3 p-2.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-300 whitespace-pre-wrap max-h-36 overflow-y-auto font-mono">
                  {p.content}
                </pre>
              </div>
              {p.variables.length > 0 && (
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-[11px] text-slate-500">变量:</span>
                  {p.variables.map((v) => (
                    <span
                      key={v}
                      className="text-[11px] px-1.5 py-0.5 rounded bg-sky-500/10 text-sky-300 border border-sky-500/20 font-mono"
                    >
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
  );
};
