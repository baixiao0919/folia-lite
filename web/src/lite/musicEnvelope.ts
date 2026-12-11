/*
 * 包络仓（Lite 侧补件）。
 *
 * 上游 `web/src/app/useLiteBeatFx.ts`（1.2.3 智能动感）从 `@/services/analysis/musicEnvelope`
 * 取十八条语义曲线，但这个模块在当前 folia-major main 上还没有——那份 PR 是带着自己分支
 * 的基座一起验的，直接拉 main 会 "No such file or directory"。
 *
 * 这里按用量最小实现：一张「曲目键 → 包络」的表，写一次、读一次，另有 `refine` 覆盖。
 * 曲线名和原生侧 `media/EnvelopeSynth.kt` 推给 JS 的键一一对应（18 条）。
 * folia-major 哪天把这个文件合进 main，删掉 vite.config 里那条别名即可，不必改这里。
 */

export const MUSIC_ENVELOPE_KINDS = [
    'bass',
    'vocals',
    'other',
    'energy',
    'bassSub',
    'vocalAir',
    'brightness',
    'kick',
    'snare',
    'hat',
    'drums',
    'vocalBody',
    'harmony',
    'pad',
    'vocalVoicing',
    'vocalPitch',
    'chordRoot',
    'chordMinor',
] as const;

export type MusicEnvelopeKind = (typeof MUSIC_ENVELOPE_KINDS)[number];

export type MusicEnvelope = {
    /** 每秒多少帧。 */
    fps: number;
    /** 这段曲线从第几秒开始。 */
    from: number;
    /** 曲线覆盖到第几秒（不足的部分按末值延用）。 */
    until: number;
} & Record<MusicEnvelopeKind, Float32Array>;

export type MusicEnvelopeInput = {
    fps: number;
    fromSec?: number;
    untilSec: number;
} & Partial<Record<MusicEnvelopeKind, Float32Array>>;

export type IngestOptions = {
    /**
     * 整首覆盖。语义沿用上游注释：同一首第二次写、长度又没变时默认会跳过，
     * 而 `refine` 表示「这条就是最新的，照它改」。
     */
    refine?: boolean;
};

const empty = () => new Float32Array(0);

const store = new Map<string, MusicEnvelope>();

const build = (input: MusicEnvelopeInput, base?: MusicEnvelope): MusicEnvelope => {
    const curve = (kind: MusicEnvelopeKind): Float32Array => {
        const next = input[kind];
        if (next && next.length) return next;
        return base?.[kind] ?? empty();
    };
    return {
        fps: input.fps || base?.fps || 0,
        from: input.fromSec ?? base?.from ?? 0,
        // `until` 按 first-write 保留：晚到的补偿写不该把已有时长改短。
        until: Math.max(input.untilSec || 0, base?.until ?? 0),
        bass: curve('bass'),
        vocals: curve('vocals'),
        other: curve('other'),
        energy: curve('energy'),
        bassSub: curve('bassSub'),
        vocalAir: curve('vocalAir'),
        brightness: curve('brightness'),
        kick: curve('kick'),
        snare: curve('snare'),
        hat: curve('hat'),
        drums: curve('drums'),
        vocalBody: curve('vocalBody'),
        harmony: curve('harmony'),
        pad: curve('pad'),
        vocalVoicing: curve('vocalVoicing'),
        vocalPitch: curve('vocalPitch'),
        chordRoot: curve('chordRoot'),
        chordMinor: curve('chordMinor'),
    };
};

export function ingestMusicEnvelope(
    key: string | null | undefined,
    input: MusicEnvelopeInput,
    options: IngestOptions = {},
): MusicEnvelope | null {
    if (!key) return null;
    const base = store.get(key);
    const next = build(input, base);
    if (base && !options.refine) {
        // 不是覆盖写：只有确实来了更长的曲线才留新版，其余情况保持原样。
        if (next.until <= base.until && base.bass.length) return base;
    }
    store.set(key, next);
    return next;
}

export function getMusicEnvelope(key: string | null | undefined): MusicEnvelope | undefined {
    if (!key) return undefined;
    return store.get(key);
}

export function clearMusicEnvelope(key?: string | null): void {
    if (key) store.delete(key);
    else store.clear();
}