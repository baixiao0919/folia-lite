import { listMods, type InstalledMod } from '../bridge';
import { getRecentCompletedLine, getUpcomingLine, getUpcomingLines } from '@/components/visualizer/runtime';
import { buildWordColorRanges, resolveWordColor } from '@/components/visualizer/wordColoring';
import { getLineRenderEndTime } from '@/utils/lyrics/renderHints';
import { segmentLyricWords } from '@/utils/lyrics/wordSegmentation';
import { isPureMusicLyricText } from '@/utils/lyrics/pureMusic';
import { resolveThemeFontStack, resolveThemeFontWeight, resolveThemeTranslationFontStack } from '@/utils/fontStacks';

/** The parts of a host Line the Folium lyrics helpers read; everything else passes through. */
type ModLine = {
    fullText?: string;
    wordSegments?: string[];
    autoWordSegments?: string[];
    startTime?: number;
    endTime?: number;
    renderHints?: { renderEndTime?: number };
};

export type LiteModRegistration = {
    kind: 'visualizer' | 'background';
    modId: string;
    id: string;
    mode: string;
    label: string;
    def: Record<string, unknown>;
};

const registrations = new Map<string, LiteModRegistration>();
const listeners = new Set<() => void>();
let snapshot: LiteModRegistration[] = [];
let loaded = false;
let loading: Promise<void> | null = null;

const notify = () => {
    snapshot = Array.from(registrations.values());
    listeners.forEach(listener => listener());
};

const labelOf = (label: unknown, fallback: string): string => {
    if (typeof label === 'string') return label;
    if (label && typeof label === 'object') {
        const value = label as Record<string, unknown>;
        const zhKey = Object.keys(value).find(key => key.toLowerCase().startsWith('zh'));
        const first = (zhKey ? value[zhKey] : null) ?? value.en ?? Object.values(value)[0];
        return typeof first === 'string' && first.trim() ? first : fallback;
    }
    return fallback;
};

const register = (kind: LiteModRegistration['kind'], modId: string) => (def: Record<string, unknown>) => {
    const id = String(def.id ?? '');
    if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) throw new Error(`${kind}.register: invalid id`);
    if (typeof def.mount !== 'function') throw new Error(`${kind}.register: mount must be a function`);
    const mode = `mod:${modId}:${id}`;
    registrations.set(mode, {
        kind,
        modId,
        id,
        mode,
        label: labelOf(def.label, `${modId}:${id}`),
        def,
    });
    notify();
    return { id: mode, unregister: () => { registrations.delete(mode); notify(); } };
};

// 沙箱只允许注册；其它成员返回 undefined，而不是在属性探测（typeof folium.lyrics?.segmentWords）
// 时直接抛错，否则模组会在 mount 前就被中断。
const deny = (_name: string) => () => undefined;

/** 受限 Folium：只暴露 visualizers / backgrounds 两个注册表。 */
const makeFolium = (modId: string) => {
    const disposers: Array<() => void> = [];
    return {
        modId,
        host: { folium: { major: 2, minor: 1 }, folia: '1.1.0-lite' },
        env: { context: 'main' },
        log: { info: () => {}, warn: () => {}, error: () => {} },
        registries: {
            visualizers: { register: register('visualizer', modId) },
            backgrounds: { register: register('background', modId) },
            // 这些注册表不属于歌词/背景，模组探测或注册时给无操作实现，避免整包崩掉。
            tunings: { register: () => ({ dispose: () => {} }) },
            settingsSections: { register: () => ({ settings: { get: () => ({}), set: () => {}, reset: () => {}, onChange: () => () => {} } }) },
            commands: { register: () => ({}) },
            stageLayers: { register: () => ({}) },
            playerPanelTabs: { register: () => ({}) },
            homeTabs: { register: () => ({}) },
        },
        every: (ms: number, fn: () => void) => {
            const timer = window.setInterval(fn, ms);
            const dispose = () => window.clearInterval(timer);
            disposers.push(dispose);
            return dispose;
        },
        onDispose: (fn: () => void) => { disposers.push(fn); },
        theme: {
            resolveFontStack: (theme: { fontFamilyStack?: string[]; fontFamily?: string }) =>
                resolveThemeFontStack(theme as never),
            resolveTranslationFontStack: (theme: { fontFamilyStack?: string[]; fontFamily?: string }) =>
                resolveThemeTranslationFontStack(theme as never),
            resolveFontWeight: (theme: { fontWeight?: number }, fallback: number) =>
                resolveThemeFontWeight(theme as never, fallback),
        },
        playback: new Proxy({}, { get: deny('folium.playback') }),
        ui: new Proxy({}, { get: deny('folium.ui') }),
        net: new Proxy({}, { get: deny('folium.net') }),
        storage: new Proxy({}, { get: deny('folium.storage') }),
        secrets: new Proxy({}, { get: deny('folium.secrets') }),
        account: new Proxy({}, { get: deny('folium.account') }),
        omni: new Proxy({}, { get: deny('folium.omni') }),
        rpc: new Proxy({}, { get: deny('folium.rpc') }),
        events: new Proxy({}, { get: deny('folium.events') }),
        lyrics: {
            // Folium 的 `segmentWords` 返回 { segment, index, isWordLike }（不是宿主 Line.words 的
            // { text, startTime, endTime }）。跳一跳按 `.segment` 取词，形状不对就一句都排不出来。
            segmentWords: (line: ModLine | null | undefined) => segmentLyricWords({
                fullText: line?.fullText ?? '',
                wordSegments: line?.wordSegments,
                autoWordSegments: line?.autoWordSegments,
            } as never),
            getLineRenderEndTime: (line: ModLine | null | undefined) => (
                line ? getLineRenderEndTime(line as never) : Number.NEGATIVE_INFINITY
            ),
            getRecentCompletedLine: (lines: readonly ModLine[], lineIndex: number, time: number) =>
                getRecentCompletedLine({
                    lines: lines as never,
                    currentLineIndex: lineIndex,
                    currentTime: time,
                    getLineEndTime: line => getLineRenderEndTime(line),
                }) as never,
            getUpcomingLine: (lines: readonly ModLine[], lineIndex: number, time: number) =>
                getUpcomingLine(lines as never, lineIndex, time) as never,
            getUpcomingLines: (lines: readonly ModLine[], lineIndex: number, count?: number) =>
                getUpcomingLines(lines as never, lineIndex, count) as never,
            buildWordColorRanges: (fullText: string, wordColors: unknown) =>
                buildWordColorRanges(fullText, wordColors as never),
            resolveWordColor: (
                wordText: string,
                wordColors: unknown,
                fallbackColor: string,
                options?: { cjkMatchMode?: 'target-contains-token' | 'bidirectional-contains' | 'exact' },
            ) => resolveWordColor(wordText, wordColors as never, fallbackColor, {
                cjkMatchMode: options?.cjkMatchMode,
            }),
            isPureMusicText: (text: string) => isPureMusicLyricText(typeof text === 'string' ? text : null),
        },
        visualizer: new Proxy({}, { get: deny('folium.visualizer') }),
    };
};

export async function loadLiteMods(force = false): Promise<void> {
    if (loading) return loading;
    if (force) {
        registrations.clear();
        snapshot = [];
        notify();
    }
    if (loaded && !force) return;
    loading = (async () => {
        const mods = listMods().filter((mod: InstalledMod) => !mod.hasMain && mod.client && mod.enabled !== false);
        for (const mod of mods) {
            try {
                const url = new URL(`/mods/${encodeURIComponent(mod.dir)}/${mod.client!.replace(/^\/+/, '')}`, window.location.origin).href;
                const module = await import(/* @vite-ignore */ url) as {
                    default?: (folium: unknown) => void | (() => void);
                };
                if (typeof module.default === 'function') {
                    module.default(makeFolium(mod.id));
                }
            } catch (error) {
                console.warn(`[LiteMod] ${mod.id} load failed`, error);
            }
        }
        loaded = true;
    })();
    try {
        await loading;
    } finally {
        loading = null;
    }
}

export const getLiteModRegistrations = (): LiteModRegistration[] => snapshot;

export const subscribeLiteMods = (listener: () => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
};
