import { useMemo, useState } from 'react';
import { BellRing, ExternalLink, RefreshCw } from 'lucide-react';
import { useKitReducedMotion, kitMotionTokens } from '@/components/modal/settings/kit/motion';
import { settingsTokens } from '@/components/modal/settings/kit/kitTheme';
import type { Theme } from '@/types';
import { openPermission } from '../bridge';

// src/app/LitePermissionGate.tsx
// 没有「通知使用权」时挡在最前面的网页提示：内容全部是网页 UI（原版 kit 的配色和字体），
// 没有关闭按钮，也不能从底下的界面绕过去。授权后下一次轮询（或 onResume 的 __foliaResume）
// 会把 state.notificationAccess 翻成 true，整页自动进入。

type Props = {
    theme: Theme;
    onRecheck: () => void;
};

const STEPS = [
    '点下面的按钮，打开系统的「通知使用权」页面',
    '在列表里找到「Folia-Lite」，打开右边的开关',
    '回到这里，会自动继续（不用重开 App）',
];

export default function LitePermissionGate({ theme, onRecheck }: Props) {
    const reduced = useKitReducedMotion();
    const [opened, setOpened] = useState(false);

    const style = useMemo(() => ({
        ...settingsTokens(false, theme),
        ...kitMotionTokens(reduced),
        background: `radial-gradient(120% 90% at 50% -10%, ${theme.accentColor}40 0%, transparent 58%), linear-gradient(180deg, #0a0a0e 0%, #050507 100%)`,
    }), [theme, reduced]);

    return (
        <div
            className="st-window fixed inset-0 z-[500] flex items-center justify-center overflow-y-auto px-5 py-8 text-[color:var(--st-t1)]"
            style={style}
            role="dialog"
            aria-modal="true"
            aria-labelledby="lite-permission-title"
            data-testid="permission-gate"
        >
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
                <div
                    className="absolute -top-28 left-1/2 h-72 w-72 -translate-x-1/2 rounded-full opacity-25 blur-3xl"
                    style={{ background: theme.accentColor }}
                />
                <div className="absolute -bottom-32 -right-20 h-72 w-72 rounded-full bg-sky-400/10 blur-3xl" />
            </div>

            <div className="relative w-full max-w-[350px] rounded-3xl border border-white/10 bg-white/[0.055] p-6 shadow-2xl backdrop-blur-2xl">
                <div className="flex items-center justify-between">
                    <div
                        className="flex h-12 w-12 items-center justify-center rounded-2xl text-[color:var(--st-accent)]"
                        style={{ background: `${theme.accentColor}1f` }}
                    >
                        <BellRing size={24} />
                    </div>
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/20 bg-amber-400/10 px-2.5 py-1 text-[11px] font-medium text-amber-300">
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-400" />
                        未授权
                    </span>
                </div>

                <h1 id="lite-permission-title" className="mt-5 text-[19px] font-bold leading-6">
                    需要通知访问权限
                </h1>
                <p className="mt-2 text-[13px] leading-6 text-[color:var(--st-t2)]">
                    Folia-Lite 通过系统通知读取当前播放的音乐（歌名、歌手、进度、封面），
                    才能显示电台墙、歌词和控制播放。没有这个权限，里面什么都用不了。
                </p>

                <ol className="mt-4 space-y-2.5">
                    {STEPS.map((step, index) => (
                        <li key={step} className="flex gap-2.5 text-[12px] leading-5 text-[color:var(--st-t2)]">
                            <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[var(--st-fill)] text-[10px] font-semibold text-[color:var(--st-t3)]">
                                {index + 1}
                            </span>
                            {step}
                        </li>
                    ))}
                </ol>

                <button
                    type="button"
                    onClick={() => {
                        setOpened(true);
                        openPermission('notification');
                    }}
                    className="st-t-fast mt-5 flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[var(--st-accent)] text-[14px] font-semibold text-[color:var(--st-on-accent)] transition-opacity active:opacity-90"
                >
                    <ExternalLink size={16} />
                    打开系统授权页
                </button>

                <div className="mt-2 flex items-center justify-center">
                    <button
                        type="button"
                        onClick={onRecheck}
                        className="st-t-fast inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[12px] text-[color:var(--st-t2)] transition-colors hover:bg-[var(--st-fill)] hover:text-[color:var(--st-t1)]"
                    >
                        <RefreshCw size={13} />
                        已授权，重新检查
                    </button>
                </div>

                <p className="mt-3 text-center text-[11px] leading-5 text-[color:var(--st-t3)]">
                    {opened
                        ? '系统页面已打开，授权后回到这里就会自动进入'
                        : '未授权前会一直停在这一页'}
                </p>
            </div>
        </div>
    );
}
