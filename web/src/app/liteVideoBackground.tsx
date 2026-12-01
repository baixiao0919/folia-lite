import { useEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { Slider } from '@/components/modal/settings/kit/Slider';
import { Segmented } from '@/components/modal/settings/kit';
import { appendVisualizerBackgroundEntry } from '@/components/visualizer/backgrounds/registry';
import { defineVisualizerBackground } from '@/components/visualizer/backgrounds/definition';
import { useVisualizerSettingsStore } from '@/stores/useVisualizerSettingsStore';
import {
    useVideoLayerSettingsStore,
} from '@/stores/useVideoLayerSettingsStore';
import {
    clearNativeVideo,
    nativeVideoAsset,
    pickNativeVideo,
    videoAssetUrl,
} from '../bridge';

export const LITE_VIDEO_BACKGROUND_MODE = 'mod:lite:video';
const VIDEO_BACKGROUND_SELECTED_KEY = 'lite_video_background_selected';
const VIDEO_PRIVATE_FILE_KEY = 'lite_video_private_file';
const MAX_VIDEO_LABEL = '200 MB';

/** 视频背景自己循环播放，不跟随歌曲时钟、不 seek，也不受播放/暂停影响。 */
function LiteVideoBackgroundLayer() {
    const video = useVideoLayerSettingsStore(useShallow(state => ({
        url: state.videoLayerUrl,
        opacity: state.videoLayerOpacity,
        fit: state.videoLayerFit,
    })));
    useEffect(() => {
        // 私有视频每次挂载都从原生当前文件取，避免重启后拿到过期的 localStorage URL。
        const hasPrivate = localStorage.getItem(VIDEO_PRIVATE_FILE_KEY) === '1';
        const asset = hasPrivate ? nativeVideoAsset() : null;
        if (asset?.path) {
            const url = videoAssetUrl(asset.path);
            if (video.url !== url) video.setUrl(url);
        }
    }, [video]);
    if (!video.url) return null;
    return (
        <video
            key={video.url}
            src={video.url}
            autoPlay
            loop
            muted
            playsInline
            preload="auto"
            aria-hidden
            className="absolute inset-0 h-full w-full pointer-events-none"
            style={{ opacity: video.opacity, objectFit: video.fit }}
        />
    );
}

function VideoBackgroundSettings() {
    const video = useVideoLayerSettingsStore(useShallow(state => ({
        url: state.videoLayerUrl,
        opacity: state.videoLayerOpacity,
        fit: state.videoLayerFit,
        setUrl: state.setVideoLayerUrl,
        setOpacity: state.setVideoLayerOpacity,
        setFit: state.setVideoLayerFit,
    })));
    const [urlDraft, setUrlDraft] = useState(video.url);
    const [busy, setBusy] = useState(false);
    const privateUploadingRef = useRef(false);
    const [privateName, setPrivateName] = useState(() => {
        if (localStorage.getItem(VIDEO_PRIVATE_FILE_KEY) !== '1') return '';
        return nativeVideoAsset()?.name ?? '';
    });
    const [message, setMessage] = useState('');

    useEffect(() => {
        // 旧的原版文件层不再使用；私有视频在 useLiteVideoBackground 里恢复。
        if (localStorage.getItem(VIDEO_PRIVATE_FILE_KEY) !== '1') return;
        const asset = nativeVideoAsset();
        if (asset?.path) {
            const url = videoAssetUrl(asset.path);
            if (video.url !== url) video.setUrl(url);
            setPrivateName(asset.name ?? '');
        }
    }, [video.url]);

    const pick = async () => {
        privateUploadingRef.current = true;
        setBusy(true);
        setMessage('');
        try {
            const asset = await pickNativeVideo();
            if (!asset?.path) throw new Error('没有选择视频');
            video.setUrl(videoAssetUrl(asset.path));
            localStorage.setItem(VIDEO_PRIVATE_FILE_KEY, '1');
            setPrivateName(asset.name ?? '');
            setUrlDraft(videoAssetUrl(asset.path));
            setMessage('视频已保存到应用私有目录');
        } catch (error) {
            setMessage(error instanceof Error ? error.message : '视频导入失败');
        } finally {
            privateUploadingRef.current = false;
            setBusy(false);
        }
    };

    const clearPrivate = () => {
        clearNativeVideo();
        localStorage.removeItem(VIDEO_PRIVATE_FILE_KEY);
        setPrivateName('');
        video.setUrl('');
        setUrlDraft('');
        setMessage('已清除本地视频');
    };

    return (
        <div className="space-y-3 py-2">
            <div>
                <div className="mb-1 text-[11px] text-[color:var(--st-t2)]">视频 URL</div>
                <input
                    type="url"
                    value={urlDraft}
                    placeholder="https://example.com/loop.mp4"
                    onChange={event => setUrlDraft(event.target.value)}
                    onBlur={() => {
                        if (privateUploadingRef.current) return;
                        video.setUrl(urlDraft);
                        // 手填 URL 视为外部视频，不再自动恢复私有文件。
                        if (urlDraft.trim() && !urlDraft.startsWith(`${window.location.origin}/video/`)) {
                            localStorage.removeItem(VIDEO_PRIVATE_FILE_KEY);
                            setPrivateName('');
                        }
                    }}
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
                {privateName && (
                    <>
                        <span className="min-w-0 flex-1 truncate text-[10px] text-[color:var(--st-t2)]">{privateName}</span>
                        <button
                            type="button"
                            onClick={clearPrivate}
                            className="h-8 rounded-lg px-2 text-[11px] text-[color:var(--st-t2)]"
                        >
                            清除
                        </button>
                    </>
                )}
            </div>
            {message && <div className="text-[10px] text-[color:var(--st-t2)]">{message}</div>}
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
                本地视频会复制到应用私有目录，最大 {MAX_VIDEO_LABEL}，重启和悬浮窗都可用。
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
    render: () => <LiteVideoBackgroundLayer />,
    renderSettingsPanel: () => <VideoBackgroundSettings />,
}));

/** Keeps Folia's video layer and this background mode in sync, and restores the choice after restart. */
export function useLiteVideoBackground() {
    useEffect(() => {
        const hasPrivateVideo = localStorage.getItem(VIDEO_PRIVATE_FILE_KEY) === '1';
        if (hasPrivateVideo) {
            const asset = nativeVideoAsset();
            if (asset?.path) {
                useVideoLayerSettingsStore.getState().setVideoLayerUrl(videoAssetUrl(asset.path));
                // 私有视频本身就意味着要选视频背景；即使旧版本没写选择标记也恢复。
                useVisualizerSettingsStore.getState().handleSetVisualizerBackgroundMode(LITE_VIDEO_BACKGROUND_MODE);
            } else {
                localStorage.removeItem(VIDEO_PRIVATE_FILE_KEY);
            }
        }
        if (localStorage.getItem(VIDEO_BACKGROUND_SELECTED_KEY) === 'true') {
            useVisualizerSettingsStore.getState().handleSetVisualizerBackgroundMode(LITE_VIDEO_BACKGROUND_MODE);
        }
    }, []);

    useEffect(() => {
        const apply = () => {
            const selected = useVisualizerSettingsStore.getState().visualizerBackgroundMode === LITE_VIDEO_BACKGROUND_MODE;
            localStorage.setItem(VIDEO_BACKGROUND_SELECTED_KEY, String(selected));
            const video = useVideoLayerSettingsStore.getState();
            // 视频背景由 LiteVideoBackgroundLayer 自己播放；关掉原版视频层，避免两套视频。
            if (video.videoLayerEnabled) video.setVideoLayerEnabled(false);
        };
        apply();
        return useVisualizerSettingsStore.subscribe(apply);
    }, []);
}
