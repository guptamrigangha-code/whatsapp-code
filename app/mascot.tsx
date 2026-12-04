/**
 * Terminal mascot: a little agent head that blinks, floats and pulses its
 * antenna. Pure CSS animation, respects prefers-reduced-motion.
 */
export function Mascot() {
  return (
    <div className="mascot" aria-hidden="true">
      <div className="mascot-antenna">
        <span className="mascot-signal" />
      </div>
      <div className="mascot-head">
        <div className="mascot-face">
          <span className="mascot-eye" />
          <span className="mascot-eye" />
        </div>
        <div className="mascot-mouth">
          <span />
          <span />
          <span />
        </div>
      </div>
      <div className="mascot-shadow" />
    </div>
  );
}
