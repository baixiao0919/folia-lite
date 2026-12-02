import {
    installGlobalVisualizerFrameRateLimiter,
    parseVisualizerFrameRate,
    setGlobalVisualizerFrameRate,
    VISUALIZER_FRAME_RATE_STORAGE_KEY,
} from '@/utils/frameRateLimiter';

// src/frameRateBoot.ts
// 必须是 main.tsx 的第一个 import：framer-motion / pixi 这些库在模块求值时就会把当时的
// requestAnimationFrame 存起来，晚于它们安装限流器的话，它们的动画永远不受上限约束。
installGlobalVisualizerFrameRateLimiter();
window.addEventListener('storage', event => {
    if (event.key !== VISUALIZER_FRAME_RATE_STORAGE_KEY) return;
    setGlobalVisualizerFrameRate(parseVisualizerFrameRate(event.newValue));
});
(window as unknown as { __foliaFrameRateChanged?: (value: unknown) => void }).__foliaFrameRateChanged = value => {
    setGlobalVisualizerFrameRate(parseVisualizerFrameRate(value == null ? null : String(value)));
};
