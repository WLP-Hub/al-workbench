import React, { useState } from 'react';
import { Lock, ShieldCheck, User } from 'lucide-react';
import { apiFetch } from '../../api/client';
import { BrandLogo } from '../../components/BrandLogo';
import { useAppStore } from '../../stores/useAppStore';
import type { AuthUser } from '../../types';

export const AuthView: React.FC = () => {
  const { needsSetup, completeAuth, pushToast } = useAppStore();

  const [username, setUsername] = useState(needsSetup ? 'admin' : '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [displayName, setDisplayName] = useState('系统管理员');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (needsSetup && password !== confirmPassword) {
      setError('两次输入的密码不一致');
      return;
    }

    setSubmitting(true);
    try {
      const endpoint = needsSetup ? '/api/auth/setup' : '/api/auth/login';
      const payload = needsSetup
        ? { username: username.trim(), password, display_name: displayName.trim() || username.trim() }
        : { username: username.trim(), password };
      const res = await apiFetch<{ token: string; user: AuthUser }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      await completeAuth(res.user, res.token);
      pushToast('success', needsSetup ? '管理员初始化成功，欢迎使用 AL 工作台' : `欢迎回来，${res.user.display_name}`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="h-screen w-screen app-ambient-bg flex items-center justify-center p-4 text-slate-100">
      <div className="w-full max-w-md glass-card rounded-2xl p-7 space-y-6">
        <div className="flex flex-col items-center text-center space-y-2.5">
          <div className="w-16 h-16 rounded-2xl bg-slate-950/80 border border-white/[0.1] flex items-center justify-center shadow-lg shadow-sky-500/20">
            <BrandLogo variant="mark" size={44} animated />
          </div>
          <BrandLogo variant="lockup" size={24} className="mt-0.5" />
          <h1 className="sr-only">AURA NODE · AL 工作台</h1>
          <p className="text-xs text-slate-400">
            {needsSetup
              ? '首次启动，请创建系统管理员账号以保护您的数据与模型密钥'
              : '全能 AI 工作台 · 请登录以继续'}
          </p>
        </div>

        {needsSetup && (
          <div className="flex items-start gap-2.5 px-3 py-2.5 rounded-xl bg-blue-500/10 border border-blue-400/25 text-xs text-blue-200">
            <ShieldCheck className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
            <span>管理员账号仅可初始化一次，初始化后所有访问与操作都将纳入审计日志。</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs text-slate-400 mb-1.5">用户名</label>
            <div className="relative">
              <User className="w-4 h-4 text-slate-500 absolute left-3 top-2.5" />
              <input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
                minLength={2}
                placeholder="请输入用户名"
                className="w-full bg-slate-950/80 border border-white/[0.1] rounded-xl pl-9 pr-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>

          {needsSetup && (
            <div>
              <label className="block text-xs text-slate-400 mb-1.5">显示名称</label>
              <input
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="例如：系统管理员"
                className="w-full bg-slate-950/80 border border-white/[0.1] rounded-xl px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </div>
          )}

          <div>
            <label className="block text-xs text-slate-400 mb-1.5">密码</label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-500 absolute left-3 top-2.5" />
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={6}
                placeholder={needsSetup ? '至少 6 位字符' : '请输入密码'}
                className="w-full bg-slate-950/80 border border-white/[0.1] rounded-xl pl-9 pr-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>

          {needsSetup && (
            <div>
              <label className="block text-xs text-slate-400 mb-1.5">确认密码</label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-500 absolute left-3 top-2.5" />
                <input
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                  minLength={6}
                  placeholder="再次输入密码"
                  className="w-full bg-slate-950/80 border border-white/[0.1] rounded-xl pl-9 pr-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>
          )}

          {error && (
            <div className="px-3 py-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-2.5 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 disabled:opacity-50 text-white text-sm font-medium shadow-lg shadow-blue-500/20 transition-all"
          >
            {submitting
              ? '处理中...'
              : needsSetup
                ? '初始化管理员并进入工作台'
                : '登 录'}
          </button>
        </form>
      </div>
    </div>
  );
};
