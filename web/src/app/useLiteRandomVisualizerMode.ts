import { useEffect, useRef } from 'react';
import type { SongResult, VisualizerMode } from '@/types';
import { getPlaybackSongKey } from '@/utils/appPlaybackGuards';
import { pickRandomVisualizerMode } from '@/utils/randomVisualizerModes';

function hashToUnit(value: string): number {
    let hash = 2166136261;
    for (let index = 0; index < value.length; index += 1) {
        hash ^= value.charCodeAt(index);
        hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0) / 4294967296;
}

/**
 * Per-song random lyric style. The choice is derived from the song key so the player and the
 * overlay (separate WebViews) pick the same style instead of rerolling independently.
 */
export function useLiteRandomVisualizerMode({
    currentSong,
    enabled,
    visualizerMode,
    modes,
    setVisualizerMode,
}: {
    currentSong: SongResult | null;
    enabled: boolean;
    visualizerMode: VisualizerMode;
    modes: readonly VisualizerMode[];
    setVisualizerMode: (mode: VisualizerMode, options?: { notify?: boolean; preserveRandom?: boolean }) => void;
}) {
    const lastSongRef = useRef<string | null>(null);

    useEffect(() => {
        if (!enabled || !currentSong) {
            if (!enabled) lastSongRef.current = null;
            return;
        }
        const songKey = String(getPlaybackSongKey(currentSong));
        if (lastSongRef.current === songKey) return;
        lastSongRef.current = songKey;
        const nextMode = pickRandomVisualizerMode(modes, visualizerMode, () => hashToUnit(songKey));
        if (nextMode !== visualizerMode) {
            setVisualizerMode(nextMode, { notify: false, preserveRandom: true });
        }
    }, [currentSong, enabled, modes, setVisualizerMode, visualizerMode]);
}
