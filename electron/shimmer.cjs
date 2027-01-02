'use strict';

/**
 * Shared transform-veil shimmer CSS for standalone pages that load without web/css/motion.css
 * (web/index.html, electron/cloudpage.cjs, electron/connect.cjs, electron/install.cjs).
 * Moving a veil with transform keeps the animation on the browser compositor instead of repainting
 * background-position every frame.
 */
function shimmerCss({
  selector = '.shim',
  veil = 'color-mix(in srgb, var(--bg) 55%, transparent)',
  duration = '1.6s',
  easing = 'linear',
  block = false,
} = {}) {
  const box = block
    ? `${selector} { position:relative; overflow:hidden; }`
    : `:where(span${selector}) { display:inline-block; } ${selector} { position:relative; overflow:clip; }`;
  const stops = block
    ? `transparent 0%, ${veil} 50%, transparent 100%`
    : `transparent 25%, ${veil} 50%, transparent 75%`;
  return [
    box,
    `${selector}::after { content:''; position:absolute; inset:0; pointer-events:none; background:linear-gradient(90deg, ${stops}); animation:shim ${duration} ${easing} infinite; }`,
    `@keyframes shim { from { transform:translateX(-100%) } to { transform:translateX(100%) } }`,
    `@media (prefers-reduced-motion: reduce) { ${selector}::after { content:none; animation:none } }`,
  ].join('\n  ');
}

module.exports = { shimmerCss };
