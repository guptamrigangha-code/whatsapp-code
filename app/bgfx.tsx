"use client";

/**
 * Decorative background, Vercel-homepage style: a hairline square grid that
 * fades out from the center, plus a soft light beam from the top edge.
 * Pointer-events none, static under prefers-reduced-motion.
 */
export function BackgroundFx() {
  return (
    <div className="bgfx" aria-hidden="true">
      <div className="bgfx-beam" />
      <div className="bgfx-grid" />
      <div className="bgfx-fade" />
    </div>
  );
}
