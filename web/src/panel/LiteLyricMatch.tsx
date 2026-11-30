import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LyricProviderSource, SongResult } from '@/types';
import { LyricMatchWindow } from '@/components/modal/lyric-match/LyricMatchWindow';
import type { LyricMatchSearch, LyricMatchSongInfo } from '@/components/modal/lyric-match/useLyricMatchSearch';
import { registerLyricSource } from '@/utils/lyrics/lyricSources';
import { applyLyric, startSearch, pollSearch, type SearchItem } from '../bridge';
import type { LiteModel } from '../app/useLiteModel';

// src/panel/LiteLyricMatch.tsx
// 手动匹配歌词：窗口用原版的 LyricMatchWindow（搜索框、来源页签、结果列表、保存/取消都在），
// 搜索结果只来自三个在线音源。LyricInfo / SuperLyric / Lyricon 是播放器推送过来的，不参与搜索
// （它们由原生在自动匹配时直接使用）。右侧的歌词预览要用原版在线音源，Lite 没接，lite.css 把它
// 隐藏，结果列表占满整个窗口。

const SOURCES: { id: LyricProviderSource; labelKey: string; label: string; platform: boolean }[] = [
    { id: 'all', labelKey: 'liteLyrics.all', label: '全部', platform: false },
    { id: 'netease', labelKey: 'liteLyrics.netease', label: '网易云音乐', platform: true },
    { id: 'qq', labelKey: 'liteLyrics.qq', label: 'QQ 音乐', platform: true },
    { id: 'kugou', labelKey: 'liteLyrics.kugou', label: '酷狗音乐', platform: true },
];

// 注册到原版的歌词来源表，页签上才有名字（labelKey 由 main.tsx 的 liteLyrics 资源提供）。
SOURCES.forEach(source => {
    registerLyricSource({ id: source.id, labelKey: source.labelKey, platform: source.platform });
});

const SOURCE_IDS = SOURCES.map(source => source.id);

/** 原生搜索结果挂在哪一个来源页签下；推送来的那三种不在结果里。 */
const sourceKeyOf = (item: SearchItem): string => {
    if (item.id.startsWith('netease:')) return 'netease';
    if (item.id.startsWith('qq:')) return 'qq';
    if (item.id.startsWith('kugou:')) return 'kugou';
    return '';
};

const toMatchSong = (item: SearchItem): SongResult => ({
    id: item.id,
    name: item.title,
    artists: [{ id: '0', name: item.artist }],
    album: { id: '0', name: item.album },
    durationMs: item.duration || 0,
    sourceRef: { kind: 'local', mediaId: item.id },
} as unknown as SongResult);

type Props = {
    model: LiteModel;
    onClose: () => void;
};

export default function LiteLyricMatch({ model, onClose }: Props) {
    const { t } = useTranslation();
    const songInfo = useMemo<LyricMatchSongInfo>(() => ({
        title: model.title,
        artist: model.artist,
        album: model.song?.album?.name ?? '',
        durationMs: model.state.track?.duration ?? 0,
    }), [model.title, model.artist, model.song?.album?.name, model.state.track?.duration]);

    const [source, setSource] = useState<LyricProviderSource>('all');
    const [query, setQuery] = useState('');
    const [items, setItems] = useState<SearchItem[]>([]);
    const [isSearching, setIsSearching] = useState(false);
    const [selectedResult, setSelectedResult] = useState<SongResult | null>(null);
    const requestRef = useRef(0);

    const runSearch = (text: string) => {
        const trimmed = text.trim();
        const request = requestRef.current + 1;
        requestRef.current = request;
        setSelectedResult(null);
        setItems([]);
        if (!trimmed) {
            setIsSearching(false);
            return;
        }
        setIsSearching(true);
        const token = startSearch(trimmed);
        const poll = () => {
            if (requestRef.current !== request) return;
            const result = pollSearch(token);
            if (requestRef.current !== request) return;
            setItems(result.items);
            if (result.done) {
                setIsSearching(false);
            } else {
                window.setTimeout(poll, 600);
            }
        };
        poll();
    };

    // 打开的第一次就用歌名 + 歌手搜一次（和原版窗口一样，进来就有结果）。
    useEffect(() => {
        const initial = [songInfo.title, songInfo.artist].filter(Boolean).join(' ');
        setQuery(initial);
        runSearch(initial);
        return () => {
            requestRef.current += 1;
        };
    }, [songInfo.title, songInfo.artist]);

    const results = useMemo(
        () => items
            .filter(item => {
                const key = sourceKeyOf(item);
                return key !== '' && (source === 'all' || key === source);
            })
            .map(toMatchSong),
        [items, source],
    );

    const search = useMemo<LyricMatchSearch>(() => ({
        songInfo,
        source,
        setSource,
        sources: SOURCE_IDS,
        query,
        setQuery,
        results,
        isSearching,
        selectedResult,
        setSelectedResult,
        submit: () => runSearch(query),
    }), [songInfo, source, query, results, isSearching, selectedResult]);

    const artist = model.song?.artists?.[0]?.name ?? '';

    return (
        <div className="lite-lyric-match">
            <LyricMatchWindow
                search={search}
                isDaylight={false}
                onClose={onClose}
                songLine={[model.title, artist].filter(Boolean).join(' — ')}
                preview={{
                    coverUrl: model.coverUrl,
                    title: model.title,
                    artist,
                    album: model.song?.album?.name ?? '',
                }}
                savingLabel={t('localMusic.matching')}
                onSave={async result => {
                    applyLyric(result.id);
                    onClose();
                }}
                overAllLayers
                closesOnBackdropClick
            />
        </div>
    );
}
