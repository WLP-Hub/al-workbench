import React, { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import remarkGfm from 'remark-gfm';
import { Check, Copy, PanelRightOpen } from 'lucide-react';
import { useAppStore } from '../stores/useAppStore';
import type { CanvasArtifact } from '../types';

interface MarkdownRendererProps {
  content: string;
}

function inferArtifactType(lang: string): CanvasArtifact['artifact_type'] {
  const lower = lang.toLowerCase();
  if (lower === 'html' || lower === 'htm') return 'html';
  if (lower === 'mermaid') return 'mermaid';
  if (lower === 'svg') return 'svg';
  if (lower === 'markdown' || lower === 'md') return 'markdown';
  return 'code';
}

export const MarkdownRenderer: React.FC<MarkdownRendererProps> = ({ content }) => {
  const openCanvas = useAppStore((s) => s.openCanvas);

  return (
    <div className="markdown-body text-sm text-slate-200 break-words">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeHighlight]}
        components={{
          code({ className, children, ...props }) {
            const match = /language-(\w+)/.exec(className || '');
            const isBlock = Boolean(match) || String(children).includes('\n');
            if (!isBlock) {
              return (
                <code
                  className="bg-slate-800/90 text-sky-300 px-1.5 py-0.5 rounded text-xs"
                  {...props}
                >
                  {children}
                </code>
              );
            }
            const language = match ? match[1] : 'text';
            const codeText = String(children).replace(/\n$/, '');
            return (
              <CodeBlock
                language={language}
                codeText={codeText}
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
  onOpenCanvas: () => void;
}> = ({ language, codeText, onOpenCanvas }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(codeText);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="my-3 rounded-lg overflow-hidden border border-slate-700/70 bg-slate-950">
      <div className="flex items-center justify-between px-3 py-1.5 bg-slate-900/90 border-b border-slate-800 text-xs text-slate-400">
        <span className="font-mono uppercase">{language}</span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenCanvas}
            className="flex items-center gap-1 px-2 py-0.5 rounded hover:bg-slate-800 text-sky-400 transition-colors"
            title="在右侧 Canvas 工作区打开"
          >
            <PanelRightOpen className="w-3.5 h-3.5" />
            <span>Canvas 预览</span>
          </button>
          <button
            type="button"
            onClick={handleCopy}
            className="flex items-center gap-1 px-2 py-0.5 rounded hover:bg-slate-800 text-slate-300 transition-colors"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? '已复制' : '复制'}</span>
          </button>
        </div>
      </div>
      <pre className="!m-0 !border-0 !rounded-none !bg-transparent p-3 overflow-x-auto text-xs leading-relaxed">
        <code>{codeText}</code>
      </pre>
    </div>
  );
};
