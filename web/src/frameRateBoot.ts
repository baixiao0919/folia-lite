import {
    installGlobalVisualizerFrameRateLimiter,
    parseVisualizerFrameRate,
    setGlobalVisualizerFrameRate,
    VISUALIZER_FRAME_RATE_STORAGE_KEY,
} from '@/utils/frameRateLimiter';

// src/frameRateBoot.ts
// 真正的安装发生在 frameRateLimiter 模块求值时（web/vite.config.ts 的 Lite 补丁）：
// 入口的静态 import 全部先于入口 body 执行，只有在那里装，framer-motion / pixi 这些
// 在模块求值时缓存 requestAnimationFrame 的库才会拿到包装器。这里再装一次是兜底，
// 并负责运行中的值变化（同源其它 WebView 的 storage 事件、原生桥广播）。
installGlobalVisualizerFrameRateLimiter();
window.addEventListener('storage', event => {
    if (event.key !== VISUALIZER_FRAME_RATE_STORAGE_KEY) return;
    setGlobalVisualizerFrameRate(parseVisualizerFrameRate(event.newValue));
});
(window as unknown as { __foliaFrameRateChanged?: (value: unknown) => void }).__foliaFrameRateChanged = value => {
    setGlobalVisualizerFrameRate(parseVisualizerFrameRate(value == null ? null : String(value)));
};
