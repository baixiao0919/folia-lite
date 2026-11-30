import { Loader2, Play, Radio } from 'lucide-react';
import type { Theme } from '@/types';

// src/panel/LiteEmptyWall.tsx
// 没有歌曲时电台墙上的唯一一张卡：点一下让原生恢复系统上一次的播放（活动 MediaSession 里
// 系统排在最前面的那个，相当于点通知中心的播放；没有活动会话时发系统媒体键）。
// 卡片只是入口，真正的播放始终由系统 / 音乐 App 自己执行。

type Props = {
    theme: Theme;
    resuming: boolean;
    noTarget: boolean;
    onResume: () => void;
};

export default function LiteEmptyWall({ theme, resuming, noTarget, onResume }: Props) {
    const status = resuming
        ? '正在唤起上次的音乐 App…'
        : noTarget
            ? '没有找到可恢复的播放'
            : '由系统选择上次播放的应用';

    return (
        <button
            type="button"
            onClick={onResume}
            disabled={resuming}
            aria-label="恢复系统播放"
            className="absolute left-1/2 top-1/2 z-20 w-[min(84vw,330px)] -translate-x-1/2 -translate-y-1/2 rounded-[28px] border border-white/10 p-6 text-left shadow-2xl backdrop-blur-xl transition-transform active:scale-[0.985] disabled:active:scale-100"
            style={{
                background: `linear-gradient(160deg, ${theme.accentColor}26 0%, rgba(255,255,255,0.045) 46%, rgba(255,255,255,0.02) 100%)`,
            }}
        >
            <span aria-hidden="true" className="pointer-events-none absolute -inset-7 -z-10 rounded-full border border-dashed border-white/10" />
            <span aria-hidden="true" className="pointer-events-none absolute -right-3 -top-3 flex h-11 w-11 items-center justify-center rounded-full border border-white/10 bg-white/[0.04] text-white/40">
                <Radio size={18} />
            </span>

            <div className="flex h-full flex-col">
                <div className="text-[10px] font-semibold tracking-[0.28em] text-white/35">FOLIA · RADIO</div>

                <div className="flex flex-1 flex-col items-center justify-center py-8 text-center">
                    <span
                        className="flex h-16 w-16 items-center justify-center rounded-full shadow-lg"
                        style={{ background: 'var(--text-accent)', color: 'var(--text-on-accent)' }}
                    >
                        {resuming ? <Loader2 size={28} className="animate-spin" /> : <Play size={28} fill="currentColor" />}
                    </span>
                    <div className="mt-5 text-lg font-bold leading-6">没有正在播放的音乐</div>
                    <div className="mt-1.5 text-sm text-white/60">点一下恢复系统播放</div>
                    <div className={`mt-2 text-[11px] ${noTarget ? 'text-amber-300/80' : 'text-white/35'}`}>{status}</div>
                </div>

                <div className="flex items-center justify-between border-t border-white/10 pt-3 text-[10px] text-white/30">
                    <span>点击卡片继续上次的播放</span>
                    <span>系统媒体</span>
                </div>
            </div>
        </button>
    );
}
