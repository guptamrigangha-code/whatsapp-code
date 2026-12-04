"use client";

/**
 * Decorative background: faint fake terminal output drifting behind the app.
 * Purely visual — pointer-events none, very low opacity, and static under
 * prefers-reduced-motion.
 */

const LINES = [
  ["❯ ", "fc login --app https://farchat.vercel.app"],
  ["✓ ", "runner connected · polling 3000ms"],
  ["❯ ", "git push origin whatsapp-development"],
  ["● ", "agent replied in 1.2s"],
  ["✓ ", "compiled 17 routes"],
  ["❯ ", "/model ibm/glm-5-3"],
  ["● ", "session bound · ses_dbf1…"],
  ["✓ ", "44 tests pass"],
  ["❯ ", "npm run dev"],
  ["● ", "claim → reply → publish"],
  ["✓ ", "sse stream open"],
  ["❯ ", "/bind 1"],
  ["● ", "queued → processing → answered"],
  ["✓ ", "neon postgres connected"],
];

function Column({ lines, delay }: { lines: string[][]; delay: number }) {
  return (
    <div className="bgfx-col" style={{ animationDelay: `${delay}s` }} aria-hidden="true">
      {[...lines, ...lines].map(([prompt, text], i) => (
        <div key={i} className={`bgfx-line ${i % 3 === 0 ? "ok" : i % 3 === 1 ? "cmd" : "out"}`}>
          <span className="bgfx-p">{prompt}</span>
          {text}
        </div>
      ))}
    </div>
  );
}

export function BackgroundFx() {
  return (
    <div className="bgfx" aria-hidden="true">
      <Column lines={LINES.slice(0, 7)} delay={0} />
      <Column lines={LINES.slice(7)} delay={-14} />
      <Column lines={[...LINES].reverse().slice(0, 7)} delay={-7} />
    </div>
  );
}
