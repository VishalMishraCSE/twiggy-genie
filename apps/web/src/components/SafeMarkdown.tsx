"use client";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { sanitizeReplyText } from "@/lib/format";

interface SafeMarkdownProps {
  content: string;
  isStreaming?: boolean;
}

/**
 * Renders AI replies safely using react-markdown + remark-gfm.
 * Strictly blocks raw HTML (no rehype-raw), images, links, and model-drawn tables.
 */
export function SafeMarkdown({ content, isStreaming = false }: SafeMarkdownProps) {
  const cleaned = sanitizeReplyText(content, isStreaming);
  if (!cleaned) return null;

  return (
    <div className="safe-md space-y-1.5 text-sm leading-relaxed">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        disallowedElements={["img", "a", "table", "thead", "tbody", "tr", "th", "td", "script", "style", "iframe"]}
        unwrapDisallowed
        components={{
          p: ({ children }) => <p className="leading-relaxed">{children}</p>,
          strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
          em: ({ children }) => <em className="italic">{children}</em>,
          ul: ({ children }) => <ul className="list-disc space-y-1 pl-5">{children}</ul>,
          ol: ({ children }) => <ol className="list-decimal space-y-1 pl-5">{children}</ol>,
          li: ({ children }) => <li>{children}</li>,
          code: ({ children }) => (
            <span className="rounded bg-[var(--surface-elevated)] px-1 py-0.5 text-[13px] font-medium">
              {children}
            </span>
          ),
          h1: ({ children }) => <p className="font-display text-base font-semibold">{children}</p>,
          h2: ({ children }) => <p className="font-display text-sm font-semibold">{children}</p>,
          h3: ({ children }) => <p className="font-display text-sm font-semibold">{children}</p>,
          blockquote: ({ children }) => (
            <blockquote className="border-l-2 border-[var(--plum)] pl-3 text-[var(--text-muted)]">
              {children}
            </blockquote>
          ),
        }}
      >
        {cleaned}
      </ReactMarkdown>
    </div>
  );
}
