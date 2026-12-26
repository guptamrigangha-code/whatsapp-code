"use client";

import { useEffect, useRef, useState } from "react";

export function CopyCommand({
  text,
  className,
}: {
  text: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1600);
    } catch {
      // clipboard unavailable (insecure origin or denied permission)
    }
  }

  return (
    <button
      type="button"
      className={className}
      onClick={copy}
      aria-label={copied ? "Commands copied" : `Copy ${text}`}
    >
      {copied ? "✓ copied" : "copy"}
    </button>
  );
}
