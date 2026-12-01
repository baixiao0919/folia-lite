import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { LiteModel } from '../app/useLiteModel';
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

const baseContext = (model: LiteModel, modelRef: { current: LiteModel }, registration: LiteModRegistration) => {
    const listeners = new Set<(time: number) => void>();
    const onChangeListeners = new Set<() => void>();
    const lyricTime = {
        get: () => model.lyricTime.get(),
        onLyricTime: (listener: (time: number) => void) => {
            listeners.add(listener);
            const stop = model.lyricTime.on('change', value => listeners.forEach(item => item(value)));
            return () => { listeners.delete(listener); stop(); };
        },
    };
    return {
        lines: model.lines,
        song: model.song,
        staticMode: false,
        staticLineIndex: -1,
        lyricTime,
        getLineIndex: () => modelRef.current.currentLineIndex,
        getDuration: () => modelRef.current.duration,
        isPaused: () => modelRef.current.playerState !== 'PLAYING',
        getTheme: () => ({ ...model.theme, isDaylight: false }),
        getSubtitleTheme: () => model.theme,
        getCoverUrl: () => model.coverUrl,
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
        onResize: () => () => {},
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
            getPower: () => 0,
            getBands: () => ({ bass: 0, lowMid: 0, mid: 0, vocal: 0, treble: 0 }),
            getSpectrum: () => null,
        },
    };
};

const useMount = (model: LiteModel, registration: LiteModRegistration, withTime: boolean) => {
    const ref = useRef<HTMLDivElement | null>(null);
    const modelRef = useRef(model);
    modelRef.current = model;
    useEffect(() => {
        const container = ref.current;
        if (!container) return undefined;
        let disposed = false;
        let cleanup: void | (() => void);
        const context = baseContext(model, modelRef, registration);
        const mount = registration.def.mount as (container: HTMLElement, ctx: unknown) => void | (() => void);
        try {
            cleanup = mount(container, withTime ? context : { ...context, lyricTime: undefined });
        } catch (error) {
            console.warn(`[LiteMod] ${registration.mode} mount failed`, error);
        }
        return () => {
            disposed = true;
            container.replaceChildren();
            if (!disposed) return;
            cleanup?.();
        };
    }, [model.song?.id, model.lines.length, registration.mode, withTime]);
    return ref;
};

export const ModVisualizerHost = ({ model, registration }: HostProps) => {
    const ref = useMount(model, registration, true);
    return <div ref={ref} data-lite-mod={registration.mode} className="absolute inset-0 z-0 overflow-hidden" />;
};

export const ModBackgroundHost = ({ model, registration }: HostProps) => {
    const ref = useMount(model, registration, false);
    return <div ref={ref} data-lite-mod-background={registration.mode} className="pointer-events-none absolute inset-0 z-0 overflow-hidden" />;
};
