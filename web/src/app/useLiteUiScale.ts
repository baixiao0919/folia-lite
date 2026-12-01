import { useEffect } from 'react';

function autoScale(): number {
    if (typeof window === 'undefined') return 1;
    const dpr = window.devicePixelRatio || 1;
    const cssWidth = Math.max(window.screen?.width ?? window.innerWidth, window.innerHeight) / dpr;
    return Math.min(2.5, Math.max(1, Math.round((cssWidth / 1280) * 10) / 10));
}

export function resolveLiteUiScale(configured: number | undefined): number {
    return configured && configured >= 1 ? Math.min(2.5, configured) : autoScale();
}

/** Car head units with 2560x1440 at DPI 160 otherwise render the phone-sized UI tiny. */
export function useLiteUiScale(configured: number | undefined): void {
    useEffect(() => {
        const scale = resolveLiteUiScale(configured);
        const root = document.documentElement;
        const previous = root.style.zoom;
        root.style.zoom = String(scale);
        return () => {
            root.style.zoom = previous;
        };
    }, [configured]);
}
