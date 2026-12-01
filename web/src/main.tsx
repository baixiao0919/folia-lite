import React from 'react';
import { createRoot } from 'react-dom/client';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import zhCN from '@/i18n/locales/zh-CN';
import {
    installGlobalVisualizerFrameRateLimiter,
    parseVisualizerFrameRate,
    setGlobalVisualizerFrameRate,
    VISUALIZER_FRAME_RATE_STORAGE_KEY,
} from '@/utils/frameRateLimiter';
import './tw.css';
import '@/components/modal/settings/kit/kit.css';
import './lite.css';
import LiteApp from './app/LiteApp';
import LiteOverlayApp from './app/LiteOverlayApp';

// src/main.tsx
// Folia-Lite 的 WebView 前端入口。页面里的组件全部来自 folia-major（电台墙、播放页、面板、播放胶囊），
// 这里只装语言、全局样式和外壳；数据由 app/useLiteModel 从原生桥读。

// Lite 自己注册的歌词来源名：原版匹配窗口的来源页签从这里取名字。
const translation = {
    ...zhCN,
    options: {
        ...(zhCN as any).options,
        playerControlSlotAction_hud: 'HUD 投影',
    },
    liteLyrics: {
        all: '全部',
        netease: '网易云音乐',
        qq: 'QQ 音乐',
        kugou: '酷狗音乐',
    },
};

i18n.use(initReactI18next).init({
    lng: 'zh-CN',
    fallbackLng: 'zh-CN',
    resources: { 'zh-CN': { translation } },
    interpolation: { escapeValue: false },
    returnNull: false,
});

// 帧率上限是全局设置：主界面、悬浮窗、妙控窗、锁屏各自是一个 WebView，加载时都按存下来的值
// 安装限流器；其它 WebView 改了值就走 storage 事件或原生广播的 __foliaFrameRateChanged。
installGlobalVisualizerFrameRateLimiter();
window.addEventListener('storage', event => {
    if (event.key !== VISUALIZER_FRAME_RATE_STORAGE_KEY) return;
    setGlobalVisualizerFrameRate(parseVisualizerFrameRate(event.newValue));
});
(window as unknown as { __foliaFrameRateChanged?: (value: unknown) => void }).__foliaFrameRateChanged = value => {
    setGlobalVisualizerFrameRate(parseVisualizerFrameRate(value == null ? null : String(value)));
};

const root = createRoot(document.getElementById('root')!);
const overlayMode = new URLSearchParams(window.location.search).get('mode') === 'overlay';
root.render(overlayMode ? <LiteOverlayApp /> : <LiteApp />);
