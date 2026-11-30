import { X } from 'lucide-react';
import SubtitleSettingsSurfaceView from '@/components/command-palette/surfaces/SubtitleSettingsSurfaceView';
import type { Theme } from '@/types';

// src/panel/LiteSubtitleSettings.tsx
// 底部胶囊「字幕调节」那颗按钮打开的面板：内容就是原版命令面板里的字幕调节面板
// （SubtitleSettingsSurfaceView），底部字幕的开关、行数、透明度、背景、字号和内容都在这里改。
// Lite 没有命令面板，所以把它单独装进一个居中的玻璃窗。

type Props = {
    theme: Theme;
    onClose: () => void;
};

export default function LiteSubtitleSettings({ theme, onClose }: Props) {
    return (
        <div
            className="fixed inset-0 z-[200] flex items-center justify-center bg-black/60 p-4 backdrop-blur-xl"
            onClick={onClose}
        >
            <div
                className="lite-subtitle-settings flex h-[70vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-white/10 bg-zinc-900/95 shadow-2xl backdrop-blur-md"
                onClick={event => event.stopPropagation()}
            >
                <div className="flex shrink-0 items-center justify-between border-b border-white/10 px-4 py-2.5">
                    <span className="text-sm font-semibold text-white">字幕调节</span>
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="关闭字幕调节"
                        className="rounded-lg p-1.5 text-white/65 transition-colors hover:bg-white/10 hover:text-white"
                    >
                        <X size={18} />
                    </button>
                </div>
                <div className="min-h-0 flex-1">
                    <SubtitleSettingsSurfaceView
                        isDaylight={false}
                        theme={theme}
                        onOpenMoreSettings={onClose}
                    />
                </div>
            </div>
        </div>
    );
}
