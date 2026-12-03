import { useEffect, useState } from 'react';
import { setUiScale } from '../bridge';
import { clearLiteUiScalePreview, previewLiteUiScale } from './useLiteUiScale';

// src/app/LiteUiScalePreview.tsx
// 缩放预览：设置面板会先收起，这个浮层挂在播放页最上层，倒计时结束自动恢复。

type Pending = { preview: number; persist: number };
const EVENT = 'lite-ui-scale-preview';

export const requestLiteUiScalePreview = (preview: number, persist: number) => {
    window.dispatchEvent(new CustomEvent<Pending>(EVENT, { detail: { preview, persist } }));
};

export default function LiteUiScalePreview() {
    const [pending, setPending] = useState<Pending | null>(null);
    const [countdown, setCountdown] = useState(0);

    useEffect(() => {
        const onRequest = (event: Event) => {
            const detail = (event as CustomEvent<Pending>).detail;
            if (!detail) return;
            previewLiteUiScale(detail.preview);
            setPending(detail);
        };
        window.addEventListener(EVENT, onRequest);
        return () => {
            window.removeEventListener(EVENT, onRequest);
            clearLiteUiScalePreview();
        };
    }, []);

    useEffect(() => {
        if (!pending) return undefined;
        setCountdown(5);
        const started = Date.now();
        const timer = window.setInterval(() => {
            const left = Math.max(0, 5 - Math.floor((Date.now() - started) / 1000));
            setCountdown(left);
            if (left <= 0) {
                window.clearInterval(timer);
                clearLiteUiScalePreview();
                setPending(null);
            }
        }, 200);
        return () => window.clearInterval(timer);
    }, [pending]);

    if (!pending) return null;

    const confirm = () => {
        setUiScale(pending.persist);
        setPending(null);
        // 等原生状态轮询把值带回来再撤掉预览，避免界面先跳回旧比例。
        window.setTimeout(() => clearLiteUiScalePreview(), 900);
    };
    const cancel = () => {
        clearLiteUiScalePreview();
        setPending(null);
    };

    return (
        <div
            className="fixed inset-x-0 z-[500] flex justify-center px-4"
            style={{ top: 'calc(var(--lite-safe-top, 0px) + 12px)' }}
        >
            <div className="flex w-full max-w-[440px] items-center gap-3 rounded-2xl border border-white/15 bg-[#17171a]/95 px-4 py-3 text-white shadow-2xl backdrop-blur-md">
                <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-semibold">界面缩放预览 {Math.round(pending.preview * 100)}%</div>
                    <div className="mt-0.5 text-[11px] text-white/55">
                        {countdown > 0 ? `${countdown} 秒后自动恢复原缩放` : '正在恢复…'}
                    </div>
                </div>
                <button type="button" onClick={cancel} className="shrink-0 rounded-lg bg-white/10 px-3 py-1.5 text-[11px] text-white/75">
                    取消
                </button>
                <button type="button" onClick={confirm} className="shrink-0 rounded-lg bg-white px-3 py-1.5 text-[11px] font-medium text-black">
                    确认
                </button>
            </div>
        </div>
    );
}
