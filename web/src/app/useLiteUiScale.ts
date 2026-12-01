import { useEffect, useState } from 'react';

function autoScale(): number {
    if (typeof window === 'undefined') return 1;
    const dpr = window.devicePixelRatio || 1;
    const cssWidth = Math.max(window.screen?.width ?? window.innerWidth, window.innerHeight) / dpr;
    return Math.min(2.5, Math.max(1, Math.round((cssWidth / 1280) * 10) / 10));
}

export function resolveLiteUiScale(configured: number | undefined): number {
    return configured && configured >= 1 ? Math.min(2.5, configured) : autoScale();
}

// Preview lives outside React so the scale can be applied before the native setting is committed.
let previewScale: number | null = null;
const listeners = new Set<() => void>();

export function previewLiteUiScale(scale: number) {
    previewScale = Math.min(2.5, Math.max(1, scale));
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
        const previous = root.style.zoom;
        root.style.zoom = String(scale);
        return () => {
            root.style.zoom = previous;
        };
    }, [scale]);
}
