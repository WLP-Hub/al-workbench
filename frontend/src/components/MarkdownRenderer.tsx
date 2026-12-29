import React, { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import remarkGfm from 'remark-gfm';
import { Check, Copy, Download, ExternalLink, PanelRightOpen } from 'lucide-react';
import { useAppStore } from '../stores/useAppStore';
import type { CanvasArtifact } from '../types';

interface MarkdownRendererProps {
  content: string;
}

const LANG_EXT_MAP: Record<string, string> = {
  typescript: 'ts',
  ts: 'ts',
  tsx: 'tsx',
  javascript: 'js',
  js: 'js',
  jsx: 'jsx',
  python: 'py',
  py: 'py',
  bash: 'sh',
  shell: 'sh',
  sh: 'sh',
  powershell: 'ps1',
  yaml: 'yml',
  yml: 'yml',
  json: 'json',
  html: 'html',
  htm: 'html',
  css: 'css',
  sql: 'sql',
  markdown: 'md',
  md: 'md',
  mermaid: 'mmd',
  svg: 'svg',
  rust: 'rs',
  go: 'go',
  dockerfile: 'Dockerfile',
};

function inferArtifactType(lang: string): CanvasArtifact['artifact_type'] {
  const lower = lang.toLowerCase();
  if (lower === 'html' || lower === 'htm') return 'html';
  if (lower === 'mermaid') return 'mermaid';
  if (lower === 'svg') return 'svg';
  if (lower === 'markdown' || lower === 'md') return 'markdown';
  return 'code';
}

function extractPlainText(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractPlainText).join('');
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractPlainText(node.props.children);
  }
  return '';
}

export const MarkdownRenderer: React.FC<MarkdownRendererProps> = ({ content }) => {
  const openCanvas = useAppStore((s) => s.openCanvas);

  return (
    <div className="markdown-body text-sm break-words">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeHighlight]}
        components={{
          a({ href, children, ...props }) {
            return (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-0.5 underline decoration-blue-400/50 underline-offset-2 text-sky-400 hover:text-sky-300 transition-colors"
                {...props}
              >
                <span>{children}</span>
                <ExternalLink className="w-3 h-3 opacity-70 inline shrink-0" />
              </a>
            );
          },
          table({ children, ...props }) {
            return (
              <div className="md-table-wrapper my-3 overflow-x-auto rounded-xl border border-white/[0.1]">
                <table className="w-full text-left border-collapse text-xs" {...props}>
                  {children}
                </table>
              </div>
            );
          },
          input({ type, checked, ...props }) {
            if (type === 'checkbox') {
              return (
                <input
                  type="checkbox"
                  checked={Boolean(checked)}
                  readOnly
                  className="mr-2 align-middle accent-blue-500 rounded"
                  {...props}
                />
              );
            }
            return <input type={type} {...props} />;
          },
          img({ src, alt, ...props }) {
            return (
              <img
                src={src}
                alt={alt || ''}
                loading="lazy"
                className="max-w-full rounded-xl border border-white/[0.1] my-3 shadow-md"
                {...props}
              />
            );
          },
          code({ className, children, ...props }) {
            const match = /language-([\w-]+)/.exec(className || '');
            const rawText = extractPlainText(children);
            const isBlock = Boolean(match) || rawText.includes('\n');
            if (!isBlock) {
              return (
                <code className="md-inline-code px-1.5 py-0.5 rounded-md text-[0.85em]" {...props}>
                  {children}
                </code>
              );
            }
            const language = match ? match[1] : 'text';
            const codeText = rawText.replace(/\n$/, '');
            return (
              <CodeBlock
                language={language}
                codeText={codeText}
                highlighted={children}
                onOpenCanvas={() =>
                  openCanvas({
                    title: `${language.toUpperCase()} 片段`,
                    artifact_type: inferArtifactType(language),
                    language,
                    content: codeText,
                  })
                }
              />
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
};

const CodeBlock: React.FC<{
  language: string;
  codeText: string;
  highlighted: React.ReactNode;
  onOpenCanvas: () => void;
}> = ({ language, codeText, highlighted, onOpenCanvas }) => {
  const [copied, setCopied] = useState(false);
  const lineCount = codeText ? codeText.split('\n').length : 1;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(codeText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore clipboard errors in restricted contexts
    }
  };

  const handleDownload = () => {
    const ext = LANG_EXT_MAP[language.toLowerCase()] ?? 'txt';
    const filename = ext === 'Dockerfile' ? 'Dockerfile' : `snippet.${ext}`;
    const blob = new Blob([codeText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="my-3.5 rounded-xl overflow-hidden border border-slate-700/70 bg-[#0b1120] shadow-lg">
      <div className="flex items-center justify-between px-3 py-1.5 bg-slate-900/95 border-b border-slate-800 text-[11px] text-slate-400">
        <div className="flex items-center gap-2">
          <span className="font-mono uppercase font-semibold text-slate-300">{language}</span>
          <span className="px-1.5 py-0.2 rounded bg-slate-800 text-slate-400 font-mono text-[10px]">
            {lineCount} 行
          </span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onOpenCanvas}
            className="flex items-center gap-1 px-2 py-0.5 rounded-md hover:bg-slate-800 text-sky-400 transition-colors"
            title="在右侧 Canvas 工作区预览或编辑"
          >
            <PanelRightOpen className="w-3.5 h-3.5" />
            <span>Canvas</span>
          </button>
          <button
            type="button"
            onClick={handleDownload}
            className="flex items-center gap-1 px-2 py-0.5 rounded-md hover:bg-slate-800 text-slate-300 transition-colors"
            title="下载该代码片段"
          >
            <Download className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleCopy}
            className="flex items-center gap-1 px-2 py-0.5 rounded-md hover:bg-slate-800 text-slate-300 transition-colors"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? '已复制' : '复制'}</span>
          </button>
        </div>
      </div>
      <pre className="!m-0 !border-0 !rounded-none !bg-transparent p-3.5 overflow-x-auto text-xs leading-relaxed text-slate-200">
        <code>{highlighted}</code>
      </pre>
    </div>
  );
};
