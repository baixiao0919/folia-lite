import { useEffect, useMemo, useState } from 'react';
import type { Line, LyricData } from '@/types';
import { HAN_OR_KANA } from '@/utils/lyrics/hanKanaText';
import { applyAutoWordSegmentation, loadIcuFolia } from '@/utils/lyrics/icuFolia';

// src/app/useLiteSegmentation.ts
// Lite 的歌词来自原生桥，不经过原版的歌词 setter，所以线上不会自带 icu-folia 的
// `autoWordSegments`。这里按原版 useIcuFoliaSegmentation 的时机补一次：有中文/日文歌词时
// 惰性加载拆词引擎，再把切好的词烘到行上。模组的 folium.lyrics.segmentWords(line) 读这份数据。

type Baked = { rev: number; lines: Line[] };

export function useLiteSegmentation(lyrics: LyricData | null, rev: number): Line[] {
    const base = useMemo(() => lyrics?.lines ?? [], [lyrics]);
    const [baked, setBaked] = useState<Baked | null>(null);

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

    return baked && baked.rev === rev ? baked.lines : base;
}
