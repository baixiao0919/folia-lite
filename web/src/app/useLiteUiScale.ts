import { useEffect, useState } from 'react';

function autoScale(): number {
    if (typeof window === 'undefined') return 1;
    const dpr = window.devicePixelRatio || 1;
    const cssWidth = Math.max(window.screen?.width ?? window.innerWidth, window.innerHeight) / dpr;
    return Math.min(2.5, Math.max(1, Math.round((cssWidth / 1280) * 10) / 10));
}

export function resolveLiteUiScale(configured: number | undefined): number {
    return configured && configured > 0
        ? Math.min(2.5, Math.max(0.6, configured))
        : autoScale();
}

// Preview lives outside React so the scale can be applied before the native setting is committed.
let previewScale: number | null = null;
const listeners = new Set<() => void>();

export function previewLiteUiScale(scale: number) {
    previewScale = Math.min(2.5, Math.max(0.6, scale));
    listeners.forEach(listener => listener());
}

export function clearLiteUiScalePreview() {
    previewScale = null;
    listeners.forEach(listener => listener());
}

/** Car head units with 2560x1440 at DPI 160 otherwise render the phone-sized UI tiny. */
export function useLiteUiScale(configured: number | undefined): void {
    const [preview, setPreview] = useState<number | null>(previewScale);
    useEffect(() => {
        const listener = () => setPreview(previewScale);
        listeners.add(listener);
        return () => {
            listeners.delete(listener);
        };
    }, []);

    const scale = preview ?? resolveLiteUiScale(configured);
    useEffect(() => {
        const root = document.documentElement;
        const previous = root.style.getPropertyValue('--lite-ui-scale');
        // 只缩放 UI 容器，不再整体 zoom 根节点：播放条、面板和返回键各自按 UI 缩放，
        // 歌词/可视化舞台保持默认分辨率。
        root.style.setProperty('--lite-ui-scale', String(scale));
        root.style.zoom = '';
        return () => {
            if (previous) root.style.setProperty('--lite-ui-scale', previous);
            else root.style.removeProperty('--lite-ui-scale');
        };
    }, [scale]);
}
