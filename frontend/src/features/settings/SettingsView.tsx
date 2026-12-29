import React, { useState } from 'react';
import { CheckCircle2, Plus, Server, Star, Trash2, XCircle } from 'lucide-react';
import { apiFetch } from '../../api/client';
import { useAppStore } from '../../stores/useAppStore';
import type { ProviderType } from '../../types';

const PRESETS: Record<ProviderType, { label: string; baseUrl: string; modelPlaceholder: string }> = {
  openai: {
    label: 'OpenAI 兼容 (GPT / DeepSeek / 通义千问等)',
    baseUrl: 'https://api.openai.com/v1',
    modelPlaceholder: 'gpt-4o / deepseek-chat / qwen-plus',
  },
  gemini: {
    label: 'Google Gemini API',
    baseUrl: '',
    modelPlaceholder: 'gemini-2.5-flash',
  },
  ollama: {
    label: '本地模型 (Ollama)',
    baseUrl: 'http://127.0.0.1:11434',
    modelPlaceholder: 'qwen2.5:7b / llama3.2',
  },
};

export const SettingsView: React.FC = () => {
  const { models, fetchModels } = useAppStore();

  const [name, setName] = useState('');
  const [provider, setProvider] = useState<ProviderType>('openai');
  const [modelId, setModelId] = useState('');
  const [baseUrl, setBaseUrl] = useState(PRESETS.openai.baseUrl);
  const [apiKey, setApiKey] = useState('');
  const [temperature, setTemperature] = useState(0.7);
  const [isDefault, setIsDefault] = useState(true);
  const [testResult, setTestResult] = useState<Record<string, { ok: boolean; msg: string }>>({});
  const [submitting, setSubmitting] = useState(false);

  const handleProviderChange = (next: ProviderType) => {
    setProvider(next);
    setBaseUrl(PRESETS[next].baseUrl);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !modelId.trim()) return;
    setSubmitting(true);
    try {
      await apiFetch('/api/models', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          provider,
          model_id: modelId.trim(),
          base_url: baseUrl.trim(),
          api_key: apiKey.trim(),
          temperature,
          is_default: isDefault,
        }),
      });
      setName('');
      setModelId('');
      setApiKey('');
      await fetchModels();
    } finally {
      setSubmitting(false);
    }
  };

  const handleTest = async (id: string) => {
    setTestResult((prev) => ({ ...prev, [id]: { ok: true, msg: '正在测试连接...' } }));
    try {
      const res = await apiFetch<{ ok: boolean; message: string }>(`/api/models/${id}/test`, {
        method: 'POST',
      });
      setTestResult((prev) => ({ ...prev, [id]: { ok: res.ok, msg: res.message } }));
    } catch (err) {
      setTestResult((prev) => ({ ...prev, [id]: { ok: false, msg: String(err) } }));
    }
  };

  const handleSetDefault = async (id: string) => {
    await apiFetch(`/api/models/${id}`, {
      method: 'PUT',
      body: JSON.stringify({ is_default: true }),
    });
    await fetchModels();
  };

  const handleDelete = async (id: string) => {
    await apiFetch(`/api/models/${id}`, { method: 'DELETE' });
    await fetchModels();
  };

  return (
    <div className="flex-1 overflow-y-auto p-6">
      <div className="max-w-4xl mx-auto space-y-6">
        <div>
          <h1 className="text-xl font-semibold text-slate-100">大模型接入设置</h1>
          <p className="text-sm text-slate-400 mt-1">
            统一管理 OpenAI 兼容接口（GPT、DeepSeek、通义千问、vLLM 等）、Google Gemini 与本地 Ollama 模型。
          </p>
        </div>

        {/* Add model form */}
        <form
          onSubmit={handleCreate}
          className="bg-slate-900/70 border border-slate-800 rounded-xl p-5 space-y-4"
        >
          <h2 className="text-sm font-medium text-slate-200 flex items-center gap-2">
            <Plus className="w-4 h-4 text-blue-400" />
            添加新模型配置
          </h2>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-slate-400 mb-1">显示名称</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：DeepSeek-V3 / Gemini Flash"
                required
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">服务商协议</label>
              <select
                value={provider}
                onChange={(e) => handleProviderChange(e.target.value as ProviderType)}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-blue-500"
              >
                {(Object.keys(PRESETS) as ProviderType[]).map((k) => (
                  <option key={k} value={k}>
                    {PRESETS[k].label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">模型 ID</label>
              <input
                value={modelId}
                onChange={(e) => setModelId(e.target.value)}
                placeholder={PRESETS[provider].modelPlaceholder}
                required
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </div>

            {provider !== 'gemini' && (
              <div>
                <label className="block text-xs text-slate-400 mb-1">API Base URL</label>
                <input
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder={PRESETS[provider].baseUrl}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-blue-500"
                />
              </div>
            )}

            {provider !== 'ollama' && (
              <div>
                <label className="block text-xs text-slate-400 mb-1">API Key</label>
                <input
                  type="password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="sk-... / AIza..."
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-blue-500"
                />
              </div>
            )}

            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Temperature ({temperature})
              </label>
              <input
                type="range"
                min={0}
                max={1.5}
                step={0.1}
                value={temperature}
                onChange={(e) => setTemperature(parseFloat(e.target.value))}
                className="w-full accent-blue-500 mt-2"
              />
            </div>
          </div>

          <div className="flex items-center justify-between pt-2">
            <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={isDefault}
                onChange={(e) => setIsDefault(e.target.checked)}
                className="rounded accent-blue-500"
              />
              设为默认模型
            </label>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium transition-colors"
            >
              {submitting ? '保存中...' : '保存模型配置'}
            </button>
          </div>
        </form>

        {/* Configured models list */}
        <div className="space-y-3">
          <h2 className="text-sm font-medium text-slate-300">已配置模型 ({models.length})</h2>
          {models.length === 0 ? (
            <div className="text-center py-10 border border-dashed border-slate-800 rounded-xl text-sm text-slate-500">
              暂无模型配置，请在上方添加您的第一个模型。
            </div>
          ) : (
            models.map((m) => (
              <div
                key={m.id}
                className="bg-slate-900/60 border border-slate-800 rounded-xl p-4 flex flex-col gap-2"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <Server className="w-5 h-5 text-blue-400 shrink-0" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-slate-100 truncate">{m.name}</span>
                        <span className="text-[11px] px-2 py-0.5 rounded bg-slate-800 text-slate-300 uppercase">
                          {m.provider}
                        </span>
                        {m.is_default && (
                          <span className="text-[11px] px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
                            默认
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-400 font-mono truncate mt-0.5">
                        {m.model_id} {m.base_url ? `· ${m.base_url}` : ''}{' '}
                        {m.api_key_masked ? `· Key: ${m.api_key_masked}` : ''}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleTest(m.id)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs text-slate-200"
                    >
                      测试连接
                    </button>
                    {!m.is_default && (
                      <button
                        type="button"
                        onClick={() => handleSetDefault(m.id)}
                        className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-amber-400"
                        title="设为默认"
                      >
                        <Star className="w-4 h-4" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleDelete(m.id)}
                      className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-rose-400"
                      title="删除"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {testResult[m.id] && (
                  <div
                    className={`flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg ${
                      testResult[m.id].ok
                        ? 'bg-emerald-500/10 text-emerald-300'
                        : 'bg-rose-500/10 text-rose-300'
                    }`}
                  >
                    {testResult[m.id].ok ? (
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <XCircle className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span>{testResult[m.id].msg}</span>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
