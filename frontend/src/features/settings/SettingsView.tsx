import React, { useState } from 'react';
import {
  CheckCircle2,
  Database,
  Download,
  KeyRound,
  MessageSquare,
  Monitor,
  Moon,
  Palette,
  Pencil,
  Plus,
  Server,
  ShieldCheck,
  Star,
  Sun,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { apiFetch, downloadWithAuth } from '../../api/client';
import { useAppStore } from '../../stores/useAppStore';
import type { AccentColor, ModelConfig, ProviderType, ThemeMode } from '../../types';

type SettingsSection = 'models' | 'appearance' | 'behavior' | 'backup' | 'security';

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

const ACCENT_OPTIONS: { id: AccentColor; label: string; dot: string }[] = [
  { id: 'blue', label: '科技蓝', dot: 'bg-blue-500' },
  { id: 'violet', label: '极光紫', dot: 'bg-violet-500' },
  { id: 'emerald', label: '翡翠绿', dot: 'bg-emerald-500' },
  { id: 'amber', label: '琥珀橙', dot: 'bg-amber-500' },
];

export const SettingsView: React.FC = () => {
  const {
    models,
    fetchModels,
    authEnabled,
    currentUser,
    preferences,
    updatePreferences,
    pushToast,
  } = useAppStore();

  const [section, setSection] = useState<SettingsSection>('models');

  // Models state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [provider, setProvider] = useState<ProviderType>('openai');
  const [modelId, setModelId] = useState('');
  const [baseUrl, setBaseUrl] = useState(PRESETS.openai.baseUrl);
  const [apiKey, setApiKey] = useState('');
  const [temperature, setTemperature] = useState(0.7);
  const [maxTokens, setMaxTokens] = useState(4096);
  const [isDefault, setIsDefault] = useState(true);
  const [testResult, setTestResult] = useState<Record<string, { ok: boolean; msg: string }>>({});
  const [submitting, setSubmitting] = useState(false);

  // Password change
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');

  // Local editable draft for default system prompt
  const [sysPromptDraft, setSysPromptDraft] = useState(preferences.default_system_prompt);

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setProvider('openai');
    setModelId('');
    setBaseUrl(PRESETS.openai.baseUrl);
    setApiKey('');
    setTemperature(0.7);
    setMaxTokens(4096);
    setIsDefault(true);
  };

  const startEdit = (m: ModelConfig) => {
    setEditingId(m.id);
    setName(m.name);
    setProvider(m.provider);
    setModelId(m.model_id);
    setBaseUrl(m.base_url);
    setApiKey('');
    setTemperature(m.temperature);
    setMaxTokens(m.max_tokens);
    setIsDefault(m.is_default);
  };

  const handleProviderChange = (next: ProviderType) => {
    setProvider(next);
    setBaseUrl(PRESETS[next].baseUrl);
  };

  const handleSubmitModel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !modelId.trim()) return;
    setSubmitting(true);
    try {
      const payload = {
        name: name.trim(),
        provider,
        model_id: modelId.trim(),
        base_url: baseUrl.trim(),
        api_key: apiKey.trim(),
        temperature,
        max_tokens: maxTokens,
        is_default: isDefault,
      };
      if (editingId) {
        await apiFetch(`/api/models/${editingId}`, { method: 'PUT', body: JSON.stringify(payload) });
        pushToast('success', '模型配置已更新');
      } else {
        await apiFetch('/api/models', { method: 'POST', body: JSON.stringify(payload) });
        pushToast('success', '模型配置已添加');
      }
      resetForm();
      await fetchModels();
    } catch (err) {
      pushToast('error', `保存失败: ${(err as Error).message}`);
    } finally {
      setSubmitting(false);
    }
  };

  const handleTest = async (id: string) => {
    setTestResult((prev) => ({ ...prev, [id]: { ok: true, msg: '正在测试连接...' } }));
    try {
      const res = await apiFetch<{ ok: boolean; message: string }>(`/api/models/${id}/test`, { method: 'POST' });
      setTestResult((prev) => ({ ...prev, [id]: { ok: res.ok, msg: res.message } }));
      pushToast(res.ok ? 'success' : 'error', res.message);
    } catch (err) {
      const msg = (err as Error).message;
      setTestResult((prev) => ({ ...prev, [id]: { ok: false, msg } }));
      pushToast('error', msg);
    }
  };

  const handleSetDefault = async (id: string) => {
    await apiFetch(`/api/models/${id}`, { method: 'PUT', body: JSON.stringify({ is_default: true }) });
    await fetchModels();
    pushToast('success', '已设为默认模型');
  };

  const handleDelete = async (id: string) => {
    await apiFetch(`/api/models/${id}`, { method: 'DELETE' });
    if (editingId === id) resetForm();
    await fetchModels();
    pushToast('success', '模型配置已删除');
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/auth/password', {
        method: 'PUT',
        body: JSON.stringify({ old_password: oldPassword, new_password: newPassword }),
      });
      setOldPassword('');
      setNewPassword('');
      pushToast('success', '密码已修改');
    } catch (err) {
      pushToast('error', (err as Error).message);
    }
  };

  const handleExportBackup = async () => {
    try {
      await downloadWithAuth('/api/settings/export', `al_workbench_backup_${new Date().toISOString().slice(0, 10)}.json`);
      pushToast('success', '备份导出成功（已自动脱敏 API Key）');
    } catch (err) {
      pushToast('error', (err as Error).message);
    }
  };

  const NAV: { id: SettingsSection; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'models', label: '模型管理', icon: Server },
    { id: 'appearance', label: '外观与主题', icon: Palette },
    { id: 'behavior', label: '对话与知识库', icon: MessageSquare },
    { id: 'backup', label: '数据与备份', icon: Database },
    { id: 'security', label: '账号与安全', icon: ShieldCheck },
  ];

  return (
    <div className="flex h-full flex-1 min-w-0">
      {/* Settings Sub-Navigation */}
      <aside className="w-56 border-r border-white/[0.07] glass-panel p-4 flex flex-col gap-1 shrink-0">
        <div className="text-sm font-semibold text-slate-100 px-2 pb-3">系统设置</div>
        {NAV.map((item) => {
          const Icon = item.icon;
          const active = section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSection(item.id)}
              className={`flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium transition-colors text-left ${
                active
                  ? 'bg-blue-600/20 text-blue-400 border border-blue-500/30'
                  : 'text-slate-400 hover:bg-white/[0.05] hover:text-slate-200 border border-transparent'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </aside>

      {/* Main Settings Content */}
      <div className="flex-1 overflow-y-auto p-6">
        <div className="max-w-4xl mx-auto space-y-6">
          {/* ===================== 1. 模型管理 ===================== */}
          {section === 'models' && (
            <>
              <div>
                <h1 className="text-xl font-semibold text-slate-100">大模型接入管理</h1>
                <p className="text-xs text-slate-400 mt-1">
                  统一管理 OpenAI 兼容接口（GPT、DeepSeek、通义千问等）、Google Gemini 与本地 Ollama 模型。不同专家 Agent 可绑定不同模型。
                </p>
              </div>

              <form onSubmit={handleSubmitModel} className="glass-card rounded-2xl p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-medium text-slate-200 flex items-center gap-2">
                    {editingId ? <Pencil className="w-4 h-4 text-amber-400" /> : <Plus className="w-4 h-4 text-blue-400" />}
                    {editingId ? '编辑模型配置' : '添加新模型配置'}
                  </h2>
                  {editingId && (
                    <button type="button" onClick={resetForm} className="flex items-center gap-1 text-xs text-slate-400 hover:text-slate-200">
                      <X className="w-3.5 h-3.5" /> 取消编辑
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">显示名称</label>
                    <input value={name} onChange={(e) => setName(e.target.value)} placeholder="如：DeepSeek-V3" required className="w-full bg-slate-950/80 border border-white/[0.1] rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-blue-500" />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">服务商协议</label>
                    <select value={provider} onChange={(e) => handleProviderChange(e.target.value as ProviderType)} className="w-full bg-slate-950/80 border border-white/[0.1] rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-blue-500">
                      {(Object.keys(PRESETS) as ProviderType[]).map((k) => (
                        <option key={k} value={k}>{PRESETS[k].label}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">模型 ID</label>
                    <input value={modelId} onChange={(e) => setModelId(e.target.value)} placeholder={PRESETS[provider].modelPlaceholder} required className="w-full bg-slate-950/80 border border-white/[0.1] rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-blue-500" />
                  </div>
                  {provider !== 'gemini' && (
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">API Base URL</label>
                      <input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder={PRESETS[provider].baseUrl} className="w-full bg-slate-950/80 border border-white/[0.1] rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-blue-500" />
                    </div>
                  )}
                  {provider !== 'ollama' && (
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">API Key {editingId ? '（留空则保留原密钥）' : ''}</label>
                      <input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder={editingId ? '不修改请留空' : 'sk-... / AIza...'} className="w-full bg-slate-950/80 border border-white/[0.1] rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-blue-500" />
                    </div>
                  )}
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">最大输出 Tokens</label>
                    <input type="number" min={256} max={128000} step={256} value={maxTokens} onChange={(e) => setMaxTokens(Number(e.target.value) || 4096)} className="w-full bg-slate-950/80 border border-white/[0.1] rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-blue-500" />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-xs text-slate-400 mb-1">Temperature ({temperature})</label>
                    <input type="range" min={0} max={1.5} step={0.1} value={temperature} onChange={(e) => setTemperature(parseFloat(e.target.value))} className="w-full accent-blue-500 mt-1" />
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2">
                  <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                    <input type="checkbox" checked={isDefault} onChange={(e) => setIsDefault(e.target.checked)} className="rounded accent-blue-500" />
                    设为默认模型
                  </label>
                  <button type="submit" disabled={submitting} className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium">
                    {submitting ? '保存中...' : editingId ? '更新配置' : '保存模型配置'}
                  </button>
                </div>
              </form>

              <div className="space-y-3">
                <h2 className="text-sm font-medium text-slate-300">已配置模型 ({models.length})</h2>
                {models.length === 0 ? (
                  <div className="text-center py-10 border border-dashed border-slate-700 rounded-xl text-sm text-slate-500">
                    暂无模型配置，请在上方添加您的第一个模型。
                  </div>
                ) : (
                  models.map((m) => (
                    <div key={m.id} className="glass-card rounded-xl p-4 flex flex-col gap-2">
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <Server className="w-5 h-5 text-blue-400 shrink-0" />
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="font-medium text-slate-100 truncate">{m.name}</span>
                              <span className="text-[11px] px-2 py-0.5 rounded bg-slate-800 text-slate-300 uppercase">{m.provider}</span>
                              {m.is_default && <span className="text-[11px] px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">默认</span>}
                            </div>
                            <p className="text-xs text-slate-400 font-mono truncate mt-0.5">
                              {m.model_id} {m.base_url ? `· ${m.base_url}` : ''} {m.api_key_masked ? `· Key: ${m.api_key_masked}` : ''} · max {m.max_tokens}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button type="button" onClick={() => handleTest(m.id)} className="px-2.5 py-1.5 rounded-lg border border-white/[0.1] hover:bg-white/[0.06] text-xs text-slate-200">测试连接</button>
                          <button type="button" onClick={() => startEdit(m)} className="p-1.5 rounded-lg hover:bg-white/[0.06] text-slate-400 hover:text-sky-400" title="编辑"><Pencil className="w-4 h-4" /></button>
                          {!m.is_default && (
                            <button type="button" onClick={() => handleSetDefault(m.id)} className="p-1.5 rounded-lg hover:bg-white/[0.06] text-slate-400 hover:text-amber-400" title="设为默认"><Star className="w-4 h-4" /></button>
                          )}
                          <button type="button" onClick={() => handleDelete(m.id)} className="p-1.5 rounded-lg hover:bg-white/[0.06] text-slate-400 hover:text-rose-400" title="删除"><Trash2 className="w-4 h-4" /></button>
                        </div>
                      </div>
                      {testResult[m.id] && (
                        <div className={`flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg ${testResult[m.id].ok ? 'bg-emerald-500/10 text-emerald-400' : 'bg-rose-500/10 text-rose-400'}`}>
                          {testResult[m.id].ok ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <XCircle className="w-3.5 h-3.5 shrink-0" />}
                          <span>{testResult[m.id].msg}</span>
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </>
          )}

          {/* ===================== 2. 外观与主题 ===================== */}
          {section === 'appearance' && (
            <div className="space-y-5">
              <div>
                <h1 className="text-xl font-semibold text-slate-100">外观与个性化</h1>
                <p className="text-xs text-slate-400 mt-1">自由切换黑白深浅主题、强调色、字号大小及默认启动首页，配置会自动保存到数据库。</p>
              </div>

              <div className="glass-card rounded-2xl p-5 space-y-4">
                <div className="text-xs font-semibold text-slate-200">主题模式（黑白切换）</div>
                <div className="grid grid-cols-3 gap-3">
                  {(
                    [
                      { id: 'dark', label: '深色模式', desc: '护眼沉浸暗黑风格', icon: Moon },
                      { id: 'light', label: '浅色模式', desc: '清爽明亮办公风格', icon: Sun },
                      { id: 'system', label: '跟随系统', desc: '自动匹配操作系统', icon: Monitor },
                    ] as { id: ThemeMode; label: string; desc: string; icon: React.ComponentType<{ className?: string }> }[]
                  ).map((t) => {
                    const Icon = t.icon;
                    const active = preferences.theme === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => {
                          updatePreferences({ theme: t.id });
                          pushToast('success', `已切换为${t.label}`);
                        }}
                        className={`p-4 rounded-xl border text-left transition-all ${
                          active
                            ? 'bg-blue-500/15 border-blue-500/50 text-blue-400'
                            : 'bg-slate-950/60 border-white/[0.08] text-slate-300 hover:border-blue-500/30'
                        }`}
                      >
                        <Icon className="w-5 h-5 mb-2" />
                        <div className="text-sm font-medium">{t.label}</div>
                        <div className="text-[11px] text-slate-400 mt-0.5">{t.desc}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="glass-card rounded-2xl p-5 space-y-4">
                <div className="text-xs font-semibold text-slate-200">主题强调色</div>
                <div className="flex flex-wrap gap-3">
                  {ACCENT_OPTIONS.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => updatePreferences({ accent: a.id })}
                      className={`flex items-center gap-2 px-4 py-2 rounded-xl border text-xs font-medium ${
                        preferences.accent === a.id
                          ? 'bg-blue-500/15 border-blue-500/50 text-slate-100'
                          : 'bg-slate-950/60 border-white/[0.08] text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <span className={`w-3 h-3 rounded-full ${a.dot}`} />
                      {a.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="glass-card rounded-2xl p-5 grid grid-cols-1 md:grid-cols-2 gap-5">
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-slate-200">全局字号</div>
                  <select
                    value={preferences.font_size}
                    onChange={(e) => updatePreferences({ font_size: e.target.value as 'sm' | 'md' | 'lg' })}
                    className="w-full bg-slate-950/80 border border-white/[0.1] rounded-lg px-3 py-2 text-xs text-slate-100"
                  >
                    <option value="sm">紧凑（14px）</option>
                    <option value="md">标准（16px）</option>
                    <option value="lg">舒适大号（17.5px）</option>
                  </select>
                </div>

                <div className="space-y-2">
                  <div className="text-xs font-semibold text-slate-200">默认启动首页</div>
                  <select
                    value={preferences.default_home}
                    onChange={(e) => updatePreferences({ default_home: e.target.value as 'dashboard' | 'chat' | 'team' })}
                    className="w-full bg-slate-950/80 border border-white/[0.1] rounded-lg px-3 py-2 text-xs text-slate-100"
                  >
                    <option value="dashboard">个人工作台仪表盘</option>
                    <option value="chat">智能对话</option>
                    <option value="team">多 Agent 指挥中心</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          {/* ===================== 3. 对话与知识库行为 ===================== */}
          {section === 'behavior' && (
            <div className="space-y-5">
              <div>
                <h1 className="text-xl font-semibold text-slate-100">对话与知识库默认行为</h1>
                <p className="text-xs text-slate-400 mt-1">统一管理新会话的系统提示词、上下文记忆窗口以及本地 RAG 检索参数。</p>
              </div>

              <div className="glass-card rounded-2xl p-5 space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-200 mb-1.5">
                    全局默认 System Prompt
                  </label>
                  <textarea
                    rows={3}
                    value={sysPromptDraft}
                    onChange={(e) => setSysPromptDraft(e.target.value)}
                    className="w-full bg-slate-950/80 border border-white/[0.1] rounded-xl px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-blue-500"
                  />
                  <div className="flex justify-end mt-2">
                    <button
                      type="button"
                      onClick={() => {
                        updatePreferences({ default_system_prompt: sysPromptDraft });
                        pushToast('success', '默认 System Prompt 已保存');
                      }}
                      className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium"
                    >
                      保存提示词
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-white/[0.07]">
                  <div>
                    <label className="block text-xs text-slate-300 mb-1">
                      上下文记忆条数上限 ({preferences.max_context_messages})
                    </label>
                    <input
                      type="range"
                      min={4}
                      max={60}
                      step={2}
                      value={preferences.max_context_messages}
                      onChange={(e) => updatePreferences({ max_context_messages: Number(e.target.value) })}
                      className="w-full accent-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-300 mb-1">
                      RAG 默认检索 Top-K ({preferences.rag_top_k} 个片段)
                    </label>
                    <input
                      type="range"
                      min={1}
                      max={10}
                      step={1}
                      value={preferences.rag_top_k}
                      onChange={(e) => updatePreferences({ rag_top_k: Number(e.target.value) })}
                      className="w-full accent-emerald-500"
                    />
                  </div>
                </div>

                <div className="space-y-3 pt-2 border-t border-white/[0.07]">
                  <label className="flex items-center justify-between text-xs text-slate-200 cursor-pointer">
                    <span>新对话首条消息自动生成标题</span>
                    <input
                      type="checkbox"
                      checked={preferences.auto_title}
                      onChange={(e) => updatePreferences({ auto_title: e.target.checked })}
                      className="accent-blue-500 w-4 h-4"
                    />
                  </label>
                  <label className="flex items-center justify-between text-xs text-slate-200 cursor-pointer">
                    <span>按 Enter 直接发送消息（Shift+Enter 换行）</span>
                    <input
                      type="checkbox"
                      checked={preferences.send_on_enter}
                      onChange={(e) => updatePreferences({ send_on_enter: e.target.checked })}
                      className="accent-blue-500 w-4 h-4"
                    />
                  </label>
                  <label className="flex items-center justify-between text-xs text-slate-200 cursor-pointer">
                    <span>对话消息显示时间戳</span>
                    <input
                      type="checkbox"
                      checked={preferences.show_timestamps}
                      onChange={(e) => updatePreferences({ show_timestamps: e.target.checked })}
                      className="accent-blue-500 w-4 h-4"
                    />
                  </label>
                </div>
              </div>
            </div>
          )}

          {/* ===================== 4. 数据与备份 ===================== */}
          {section === 'backup' && (
            <div className="space-y-5">
              <div>
                <h1 className="text-xl font-semibold text-slate-100">数据与本地持久化备份</h1>
                <p className="text-xs text-slate-400 mt-1">所有数据均存储在你本机/服务器的 SQLite 数据库与上传目录中，支持一键脱敏导出。</p>
              </div>
              <div className="glass-card rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="text-sm font-medium text-slate-100">导出工作台 JSON 备份包</div>
                  <p className="text-xs text-slate-400">
                    包含偏好设置、对话记录、Prompt 模板、Agent 团队角色、待办便签与工作流配置（<strong>自动排除 API Key 明文</strong>）。
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleExportBackup}
                  className="flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium shrink-0"
                >
                  <Download className="w-4 h-4" />
                  立即导出备份
                </button>
              </div>
            </div>
          )}

          {/* ===================== 5. 账号与安全 ===================== */}
          {section === 'security' && (
            <div className="space-y-5">
              <div>
                <h1 className="text-xl font-semibold text-slate-100">账号与安全</h1>
                <p className="text-xs text-slate-400 mt-1">管理登录密码并查看当前部署的安全策略状态。</p>
              </div>

              <div className="glass-card rounded-2xl p-5 space-y-2 text-xs text-slate-300">
                <div>当前账号：<strong className="text-slate-100">{currentUser?.display_name || '本地用户'}</strong> ({currentUser?.role || 'admin'})</div>
                <div>登录鉴权状态：<span className={authEnabled ? 'text-emerald-400' : 'text-amber-400'}>{authEnabled ? '已开启（JWT + PBKDF2）' : '本地免登录开发模式'}</span></div>
              </div>

              {authEnabled && (
                <form onSubmit={handleChangePassword} className="glass-card rounded-2xl p-5 space-y-3">
                  <h2 className="text-sm font-medium text-slate-200 flex items-center gap-2">
                    <KeyRound className="w-4 h-4 text-emerald-400" />
                    修改登录密码
                  </h2>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <input type="password" value={oldPassword} onChange={(e) => setOldPassword(e.target.value)} required placeholder="当前密码" className="bg-slate-950/80 border border-white/[0.1] rounded-lg px-3 py-2 text-xs text-slate-100" />
                    <input type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required minLength={6} placeholder="新密码（至少 6 位）" className="bg-slate-950/80 border border-white/[0.1] rounded-lg px-3 py-2 text-xs text-slate-100" />
                  </div>
                  <div className="flex justify-end">
                    <button type="submit" className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium">
                      更新密码
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default SettingsView;
