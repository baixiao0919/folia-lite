import { useEffect, useMemo, useState } from 'react';
import type { Line, LyricData, SongResult } from '@/types';
import { getPlaybackSongKey } from '@/utils/appPlaybackGuards';
import { HAN_OR_KANA } from '@/utils/lyrics/hanKanaText';
import { applyAutoWordSegmentation, loadIcuFolia } from '@/utils/lyrics/icuFolia';
import { applyLyricWordSegmentation } from '@/utils/lyrics/lyricSegmentationRecord';
import { loadSegmentationBySongKey } from '@/services/lyricSegmentation';
import {
    clearLyricSegmentationRecord,
    setLyricSegmentationRecord,
    useLyricSegmentationStore,
} from '@/stores/useLyricSegmentationStore';

// src/app/useLiteSegmentation.ts
// Lite 的歌词来自原生桥，不经过原版歌词 setter，所以线上不会自带 icu-folia 的
// `autoWordSegments`，也不会带上用户保存的 `wordSegments`。这里按原版的时机补两件事：
//   1. 有中文/日文歌词时惰性加载拆词引擎，把 autoWordSegments 烘到行上；
//   2. 按播放 key 读取这首歌保存的分词记录，把用户/导入的分词烘成 wordSegments。
// 模组的 folium.lyrics.segmentWords(line) 和内置样式都读这份数据。

type Baked = { rev: number; lines: Line[] };

export function useLiteSegmentation(lyrics: LyricData | null, rev: number, song: SongResult | null): Line[] {
    const base = useMemo(() => lyrics?.lines ?? [], [lyrics]);
    const [baked, setBaked] = useState<Baked | null>(null);
    const record = useLyricSegmentationStore(state => state.record);
    const songKey = song ? getPlaybackSongKey(song) : null;

    // 换歌先清掉上一首的记录，避免它套到新歌词上；再异步读这一首的。
    useEffect(() => {
        clearLyricSegmentationRecord();
        if (!songKey) return undefined;
        let cancelled = false;
        void loadSegmentationBySongKey(songKey).then(saved => {
            if (!cancelled) setLyricSegmentationRecord(songKey, saved);
        });
        return () => {
            cancelled = true;
        };
    }, [songKey]);

    useEffect(() => {
        if (!lyrics || !lyrics.lines.some(line => HAN_OR_KANA.test(line.fullText))) {
            return undefined;
        }
        let cancelled = false;
        void loadIcuFolia().then(ready => {
            if (cancelled || !ready) return;
            const next = applyAutoWordSegmentation(lyrics);
            if (next) setBaked({ rev, lines: next.lines });
        });
        return () => {
            cancelled = true;
        };
    }, [lyrics, rev]);

    const withAuto = baked && baked.rev === rev ? baked.lines : base;

    return useMemo(() => {
        let next = withAuto;
        if (lyrics && record) {
            const applied = applyLyricWordSegmentation({ ...lyrics, lines: next }, record);
            next = applied?.lines ?? next;
        }
        // 模组只拿得到 wordSegments（FoliumLine 没有 autoWordSegments）；没有用户记录时把
        // icu-folia 的默认切分当作 wordSegments 提供，提示词这类模组才不会退回逐字。
        let changed = false;
        const effective = next.map(line => {
            if (line.wordSegments || !line.autoWordSegments?.length) return line;
            changed = true;
            return { ...line, wordSegments: line.autoWordSegments };
        });
        return changed ? effective : next;
    }, [lyrics, record, withAuto]);
}
