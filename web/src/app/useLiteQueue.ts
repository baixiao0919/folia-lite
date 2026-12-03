import { useCallback, useMemo } from 'react';
import type { SongResult } from '@/types';
import { selectQueueItem } from '../bridge';
import type { LiteModel } from './useLiteModel';

// src/app/useLiteQueue.ts
// 队列的真相在 Kotlin（PlaybackQueue）：WebView 被后台暂停也不影响记录和选歌校验。
// 这里只把原生快照转成界面用的 SongResult，点歌时把目标 key 交回原生。
export function useLiteQueue(model: LiteModel) {
    const queue = useMemo<SongResult[]>(() => {
        const entries = model.state.queue?.entries ?? [];
        return entries.map(entry => ({
            id: entry.key,
            name: entry.title || '未知歌曲',
            artists: [{ id: '0', name: entry.artist || '' }],
            album: { id: '0', name: entry.album || '' },
            durationMs: entry.duration || 0,
            coverUrl: entry.cover,
            sourceRef: { kind: 'local', mediaId: entry.key },
        } as unknown as SongResult));
    }, [model.state.queue]);

    const cursor = model.state.queue?.cursor ?? 0;
    const select = useCallback(async (targetId: string) => {
        selectQueueItem(targetId);
        return true;
    }, []);

    return { queue, cursor, select, error: model.state.queue?.error ?? '' };
}
