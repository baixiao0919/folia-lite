import { useEffect, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { Toggle } from '@/components/modal/settings/kit/Toggle';
import { Slider } from '@/components/modal/settings/kit/Slider';
import { Segmented } from '@/components/modal/settings/kit';
import { appendVisualizerBackgroundEntry } from '@/components/visualizer/backgrounds/registry';
import { defineVisualizerBackground } from '@/components/visualizer/backgrounds/definition';
import { useVisualizerSettingsStore } from '@/stores/useVisualizerSettingsStore';
import {
    ensureVideoLayerFileRestored,
    useVideoLayerSettingsStore,
} from '@/stores/useVideoLayerSettingsStore';

export const LITE_VIDEO_BACKGROUND_MODE = 'mod:lite:video';
const VIDEO_BACKGROUND_SELECTED_KEY = 'lite_video_background_selected';

function VideoBackgroundSettings() {
    const video = useVideoLayerSettingsStore(useShallow(state => ({
        enabled: state.videoLayerEnabled,
        url: state.videoLayerUrl,
        opacity: state.videoLayerOpacity,
        fit: state.videoLayerFit,
        localFileName: state.localFileName,
        localFileStatus: state.localFileStatus,
        setEnabled: state.setVideoLayerEnabled,
        setUrl: state.setVideoLayerUrl,
        setOpacity: state.setVideoLayerOpacity,
        setFit: state.setVideoLayerFit,
        pickLocalFile: state.pickLocalFile,
        clearLocalFile: state.clearLocalFile,
        regrantLocalFile: state.regrantLocalFile,
    })));
    const [urlDraft, setUrlDraft] = useState(video.url);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        ensureVideoLayerFileRestored();
    }, []);

    const pick = async () => {
        setBusy(true);
        try {
            await video.pickLocalFile();
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="space-y-3 py-2">
            <div className="flex items-center justify-between">
                <div>
                    <div className="text-[12px] font-medium text-[color:var(--st-t1)]">启用视频背景</div>
                    <div className="text-[10px] text-[color:var(--st-t2)]">静音循环，跟随播放进度</div>
                </div>
                <Toggle checked={video.enabled} onChange={video.setEnabled} />
            </div>
            <div>
                <div className="mb-1 text-[11px] text-[color:var(--st-t2)]">视频 URL</div>
                <input
                    type="url"
                    value={urlDraft}
                    placeholder="https://example.com/loop.mp4"
                    onChange={event => setUrlDraft(event.target.value)}
                    onBlur={() => video.setUrl(urlDraft)}
                    className="h-9 w-full rounded-lg border border-[var(--st-line)] bg-[var(--st-fill)] px-2.5 text-[11px] text-[color:var(--st-t1)] outline-none"
                />
            </div>
            <div className="flex items-center gap-2">
                <button
                    type="button"
                    disabled={busy}
                    onClick={() => void pick()}
                    className="h-8 rounded-lg bg-[var(--st-fill)] px-3 text-[11px] text-[color:var(--st-t1)] disabled:opacity-50"
                >
                    {busy ? '导入中…' : '选择本地视频'}
                </button>
                {video.localFileName && (
                    <>
                        <span className="min-w-0 flex-1 truncate text-[10px] text-[color:var(--st-t2)]">{video.localFileName}</span>
                        <button
                            type="button"
                            onClick={() => void video.clearLocalFile()}
                            className="h-8 rounded-lg px-2 text-[11px] text-[color:var(--st-t2)]"
                        >
                            清除
                        </button>
                    </>
                )}
                {video.localFileStatus === 'needs-permission' && (
                    <button type="button" onClick={() => void video.regrantLocalFile()} className="h-8 rounded-lg px-2 text-[11px] text-[color:var(--st-t2)]">
                        重新授权
                    </button>
                )}
            </div>
            <div className="flex items-center justify-between gap-3">
                <span className="text-[11px] text-[color:var(--st-t2)]">透明度</span>
                <div className="w-[150px]">
                    <Slider value={video.opacity} min={0.1} max={1} step={0.05} onChange={video.setOpacity} format={value => `${Math.round(value * 100)}%`} />
                </div>
            </div>
            <div className="flex items-center justify-between gap-3">
                <span className="text-[11px] text-[color:var(--st-t2)]">填充方式</span>
                <Segmented
                    value={video.fit}
                    options={[{ value: 'cover', label: '铺满' }, { value: 'contain', label: '完整' }]}
                    onChange={value => video.setFit(value === 'contain' ? 'contain' : 'cover')}
                />
            </div>
            <div className="text-[10px] leading-4 text-[color:var(--st-t3)]">
                本地视频在 Android 上仅本次运行有效；需要持久播放请使用视频 URL。
            </div>
        </div>
    );
}

appendVisualizerBackgroundEntry(defineVisualizerBackground({
    mode: LITE_VIDEO_BACKGROUND_MODE,
    order: 45,
    labelKey: 'lite.backgroundVideo',
    labelFallback: '视频',
    glyph: (
        <>
            <rect x="3.5" y="5" width="17" height="14" rx="2" />
            <path d="M10 9.2l5 2.8-5 2.8z" />
        </>
    ),
    render: () => null,
    renderSettingsPanel: () => <VideoBackgroundSettings />,
}));

/** Keeps Folia's video layer and this background mode in sync, and restores the choice after restart. */
export function useLiteVideoBackground() {
    useEffect(() => {
        if (localStorage.getItem(VIDEO_BACKGROUND_SELECTED_KEY) === 'true') {
            useVisualizerSettingsStore.getState().handleSetVisualizerBackgroundMode(LITE_VIDEO_BACKGROUND_MODE);
        }
    }, []);

    useEffect(() => {
        const apply = () => {
            const selected = useVisualizerSettingsStore.getState().visualizerBackgroundMode === LITE_VIDEO_BACKGROUND_MODE;
            localStorage.setItem(VIDEO_BACKGROUND_SELECTED_KEY, String(selected));
            const video = useVideoLayerSettingsStore.getState();
            if (selected && !video.videoLayerEnabled) video.setVideoLayerEnabled(true);
            if (!selected && video.videoLayerEnabled) video.setVideoLayerEnabled(false);
        };
        apply();
        return useVisualizerSettingsStore.subscribe(apply);
    }, []);
}
