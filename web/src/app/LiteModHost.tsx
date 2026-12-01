import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { LiteModel } from '../app/useLiteModel';
import { appendVisualizerEntry, removeVisualizerEntry } from '@/components/visualizer/registry';
import type { VisualizerSharedProps } from '@/components/visualizer/definition';
import { getLiteModValues } from './liteModSettings';
import {
    getLiteModRegistrations,
    loadLiteMods,
    subscribeLiteMods,
    type LiteModRegistration,
} from '../app/liteMods';

export const useLiteModRegistrations = (): LiteModRegistration[] => {
    useEffect(() => { void loadLiteMods(); }, []);
    return useSyncExternalStore(subscribeLiteMods, getLiteModRegistrations, getLiteModRegistrations);
};

type HostProps = {
    model: LiteModel;
    registration: LiteModRegistration;
};

const baseContext = (model: LiteModel, modelRef: { current: LiteModel }, registration: LiteModRegistration, container: HTMLElement) => {
    const listeners = new Set<(time: number) => void>();
    const onChangeListeners = new Set<() => void>();
    const disposers: Array<() => void> = [];
    const subscribeTime = (listener: (time: number) => void) => {
        listeners.add(listener);
        const stop = model.lyricTime.on('change', value => listeners.forEach(item => item(value)));
        return () => { listeners.delete(listener); stop(); };
    };
    const lyricTime = {
        get: () => model.lyricTime.get(),
        on: (_event: string, listener: (time: number) => void) => subscribeTime(listener),
        onLyricTime: (listener: (time: number) => void) => {
            listeners.add(listener);
            const stop = model.lyricTime.on('change', value => listeners.forEach(item => item(value)));
            return () => { listeners.delete(listener); stop(); };
        },
    };
    return {
        lines: model.lines,
        song: model.song,
        seed: model.song?.id == null ? null : String(model.song.id),
        isPreview: false,
        staticMode: false,
        staticLineIndex: -1,
        lyricTime,
        currentTime: lyricTime,
        subscribe: (listener: () => void) => {
            onChangeListeners.add(listener);
            return () => onChangeListeners.delete(listener);
        },
        onLyricTime: (listener: (time: number) => void) => lyricTime.onLyricTime(listener),
        getLineIndex: () => modelRef.current.currentLineIndex,
        getDuration: () => modelRef.current.duration,
        isPaused: () => modelRef.current.playerState !== 'PLAYING',
        getTheme: () => ({ ...model.theme, isDaylight: false }),
        getSubtitleTheme: () => model.theme,
        getCoverUrl: () => model.coverUrl,
        getSurface: () => ({ hostBackground: true, transparent: false }),
        getLayout: () => null,
        getSettings: () => getLiteModValues(registration.mode, (registration.def.settings as never[]) ?? []),
        getDisplay: () => ({
            showText: true,
            lyricsFontScale: 1,
            subtitleFontScale: 1,
            subtitleOverlayOpacity: 0.8,
            subtitleOverlayBackground: false,
            subtitleUpcomingLyricsBlur: false,
            showHarmonySubtitle: false,
            harmonySubtitleBackground: false,
            showSubtitleTranslation: true,
            hideTranslationSubtitle: false,
            subtitleContentMode: 'translation',
            isPlayerChromeHidden: false,
            isPanelOpen: false,
            visualizerOpacity: 1,
        }),
        onChange: (listener: () => void) => { onChangeListeners.add(listener); return () => onChangeListeners.delete(listener); },
        onResize: (listener: () => void) => {
            let frame = 0;
            const observer = typeof ResizeObserver === 'function'
                ? new ResizeObserver(() => {
                    cancelAnimationFrame(frame);
                    frame = requestAnimationFrame(() => listener());
                })
                : null;
            observer?.observe(container);
            return () => {
                cancelAnimationFrame(frame);
                observer?.disconnect();
            };
        },
        onFrame: (listener: (timestamp: number) => void) => {
            let frame = 0;
            const tick = (timestamp: number) => { listener(timestamp); frame = requestAnimationFrame(tick); };
            frame = requestAnimationFrame(tick);
            return () => cancelAnimationFrame(frame);
        },
        every: (ms: number, listener: () => void) => {
            const timer = window.setInterval(listener, ms);
            return () => window.clearInterval(timer);
        },
        onDispose: (disposer: () => void) => { disposers.push(disposer); },
        audio: {
            getPower: () => 0,
            getBands: () => ({ bass: 0, lowMid: 0, mid: 0, vocal: 0, treble: 0 }),
            getSpectrum: () => null,
        },
    };
};

const ModStyleStage = ({ registration, props }: { registration: LiteModRegistration; props: VisualizerSharedProps }) => {
    const ref = useRef<HTMLDivElement | null>(null);
    useEffect(() => {
        const container = ref.current;
        if (!container) return undefined;
        let cleanup: (() => void) | null = null;
        const timeOn = (listener: (time: number) => void) => {
            const stop = props.currentTime.on('change', listener);
            return stop;
        };
        const ctx = {
            lines: props.lines,
            song: {
                id: props.seed == null ? '' : String(props.seed),
                title: props.songTitle ?? '',
                artist: props.songArtist ?? '',
                album: props.songAlbum ?? '',
            },
            staticMode: Boolean(props.staticMode),
            staticLineIndex: props.currentLineIndex,
            lyricTime: { get: () => props.currentTime.get(), on: (_e: string, f: (time: number) => void) => timeOn(f), onLyricTime: timeOn },
            currentTime: { get: () => props.currentTime.get(), on: (_e: string, f: (time: number) => void) => timeOn(f) },
            onLyricTime: timeOn,
            getLineIndex: () => props.currentLineIndex,
            getDuration: () => props.duration ?? 0,
            isPaused: () => Boolean(props.paused),
            getTheme: () => props.theme,
            getSubtitleTheme: () => props.subtitleTheme ?? props.theme,
            getCoverUrl: () => props.coverUrl ?? null,
            getSettings: () => ({}),
            getSurface: () => ({ hostBackground: true, transparent: false }),
        getLayout: () => null,
            getDisplay: () => ({
                showText: props.showText !== false,
                lyricsFontScale: props.lyricsFontScale ?? 1,
                subtitleFontScale: props.subtitleFontScale ?? 1,
                subtitleOverlayOpacity: props.subtitleOverlayOpacity ?? 0.8,
                subtitleOverlayBackground: Boolean(props.subtitleOverlayBackground),
                subtitleUpcomingLyricsBlur: Boolean(props.subtitleUpcomingLyricsBlur),
                showHarmonySubtitle: false,
                harmonySubtitleBackground: false,
                showSubtitleTranslation: props.showSubtitleTranslation !== false,
                hideTranslationSubtitle: Boolean(props.hideTranslationSubtitle),
                subtitleContentMode: props.subtitleContentMode ?? 'translation',
                isPlayerChromeHidden: Boolean(props.isPlayerChromeHidden),
                isPanelOpen: Boolean(props.isPanelOpen),
                visualizerOpacity: props.visualizerOpacity ?? 1,
            }),
            onChange: () => () => {},
            subscribe: () => () => {},
            onResize: (listener: () => void) => {
                const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => listener()) : null;
                observer?.observe(container);
                return () => observer?.disconnect();
            },
            onFrame: (listener: () => void) => {
                let frame = 0;
                const tick = () => { listener(); frame = requestAnimationFrame(tick); };
                frame = requestAnimationFrame(tick);
                return () => cancelAnimationFrame(frame);
            },
            every: (ms: number, listener: () => void) => {
                const timer = window.setInterval(listener, ms);
                return () => window.clearInterval(timer);
            },
            onDispose: () => {},
            audio: {
                getPower: () => props.audioPower.get(),
                getBands: () => ({
                    bass: props.audioBands.bass.get(), lowMid: props.audioBands.lowMid.get(),
                    mid: props.audioBands.mid.get(), vocal: props.audioBands.vocal.get(), treble: props.audioBands.treble.get(),
                }),
                getSpectrum: () => null,
            },
        };
        try {
            const result = registration.def.mount as (c: HTMLElement, x: unknown) => unknown;
            const value = result(container, ctx);
            if (typeof value === 'function') cleanup = value as () => void;
        } catch (error) {
            console.warn('[LiteMod] registry mount failed', error);
        }
        return () => { cleanup?.(); container.replaceChildren(); };
    }, [registration.mode, props.lines.length, props.seed]);
    return <div ref={ref} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />;
};

/** 把模组动画补进原版注册表：预览、随机池、切换提示都走同一套。 */
export const useLiteModRegistry = (registrations: LiteModRegistration[]) => {
    useEffect(() => {
        const modes: string[] = [];
        registrations.filter(item => item.kind === 'visualizer').forEach((item, index) => {
            const ok = appendVisualizerEntry({
                mode: item.mode as never,
                order: 1000 + index,
                labelKey: `liteMod.${item.mode}`,
                labelFallback: item.label,
                previewSeed: item.mode,
                previewStartOffset: 0,
                render: props => <ModStyleStage registration={item} props={props} />,
            });
            if (ok) modes.push(item.mode);
        });
        return () => modes.forEach(mode => removeVisualizerEntry(mode as never));
    }, [registrations]);
};

const useMount = (model: LiteModel, registration: LiteModRegistration, withTime: boolean) => {
    const ref = useRef<HTMLDivElement | null>(null);
    const modelRef = useRef(model);
    const [error, setError] = useState('');
    modelRef.current = model;
    useEffect(() => {
        const container = ref.current;
        if (!container) return undefined;
        let disposed = false;
        let cleanup: (() => void) | null = null;
        const context = baseContext(model, modelRef, registration, container);
        const mount = registration.def.mount as (container: HTMLElement, ctx: unknown) => unknown;
        setError('');
        try {
            const result = mount(container, withTime ? context : { ...context, lyricTime: undefined });
            if (typeof result === 'function') {
                cleanup = result as () => void;
            } else if (result && typeof (result as Promise<unknown>).then === 'function') {
                (result as Promise<unknown>)
                    .then(value => {
                        if (!disposed && typeof value === 'function') cleanup = value as () => void;
                    })
                    .catch(reason => {
                        console.warn(`[LiteMod] ${registration.mode} mount rejected`, reason);
                        if (!disposed) setError('模组挂载失败');
                    });
            }
        } catch (reason) {
            console.warn(`[LiteMod] ${registration.mode} mount failed`, reason);
            setError('模组渲染失败');
        }
        return () => {
            disposed = true;
            try {
                cleanup?.();
            } catch (reason) {
                console.warn(`[LiteMod] ${registration.mode} cleanup failed`, reason);
            }
            container.replaceChildren();
        };
    }, [model.song?.id, model.lines.length, registration.mode, withTime]);
    return { ref, error };
};

export const ModVisualizerHost = ({ model, registration }: HostProps) => {
    const { ref, error } = useMount(model, registration, true);
    return (
        <div className="absolute inset-0 z-0 overflow-hidden" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', background: 'var(--bg-color)' }}>
            <div ref={ref} data-lite-mod={registration.mode} className="absolute inset-0" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />
            {error && (
                <div className="absolute inset-0 flex items-center justify-center px-6 text-center text-[12px] text-white/55">
                    {error}：{registration.label}
                </div>
            )}
        </div>
    );
};

export const ModBackgroundHost = ({ model, registration }: HostProps) => {
    const { ref, error } = useMount(model, registration, false);
    return (
        <div data-lite-mod-background={registration.mode} className="pointer-events-none absolute inset-0 z-0 overflow-hidden" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}>
            <div ref={ref} className="absolute inset-0" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />
            {error && <div className="absolute inset-x-0 bottom-6 text-center text-[10px] text-white/35">{error}</div>}
        </div>
    );
};
