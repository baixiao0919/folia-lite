import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import Lattice from '@/components/app/lattice/Lattice';
import type { LatticePlaybackActions } from '@/components/app/lattice/LatticePlaybackProvider';
import { locatePlayingSongOnWall } from '@/components/app/lattice/wallLocate';
import NowPlayingToast from '@/components/app/overlays/NowPlayingToast';
import FloatingPlayerControls from '@/components/FloatingPlayerControls';
import { useLatticeControlsStore } from '@/stores/useLatticeControlsStore';
import { useLatticeSettingsStore } from '@/stores/useLatticeSettingsStore';
import type { SongResult } from '@/types';
import { control, exitApp, resumeSystemPlayback } from '../bridge';
import { useLiteFloatingControls } from '../app/useLiteFloatingControls';
import type { LiteModel } from '../app/useLiteModel';
import LiteEmptyWall from '../panel/LiteEmptyWall';

// src/pages/LiteWallPage.tsx
// 精简版的电台墙：只有正在播放的这一张卡。整面墙交给原版 Lattice（返回按钮、定位按钮、卡片的原版
// 控制条都在里面），上一首/下一首由卡片控制条切；用不到的速记、收藏、循环等按钮在 lite.css 里删掉。
// 正在播放那张卡展开时用原版左下角「正在播放」小卡代替底部胶囊，和原版墙面上的取舍一致。

type Props = {
    model: LiteModel;
    onOpenPlayer: () => void;
};

export default function LiteWallPage({ model, onOpenPlayer }: Props) {
    const { t } = useTranslation();
    const isCurrentSongPosterVisible = useLatticeControlsStore(state => state.isCurrentSongPosterVisible);
    const floating = useLiteFloatingControls(model, 'lattice', onOpenPlayer, locatePlayingSongOnWall);
    const [resuming, setResuming] = useState(false);
    const [noTarget, setNoTarget] = useState(false);
    // 用「槽位 id」而不是真实歌曲 id：下一首占位卡先以 slot N+1 待在右边，切歌后同一张卡
    // 以 slot N+1 变成当前卡。React 认得出是同一张卡，原版的移动/封面清晰/文字揭晓动画才会触发。
    const slotRef = useRef(0);
    const lastSlotSongRef = useRef<string | null>(model.song?.id ?? null);
    if ((model.song?.id ?? null) !== lastSlotSongRef.current) {
        lastSlotSongRef.current = model.song?.id ?? null;
        if (model.song) slotRef.current += 1;
    }
    const slot = slotRef.current;
    const slotId = (index: number) => `lite-radio-slot-${index}`;
    // 电台墙固定成「正在播放 + 下一首问号占位」：原生拿不到真实下一首，只能给原版的
    // 背面卡占位，揭晓动画沿用原版；真实下一首开始播放时它会换成新的当前卡。
    useEffect(() => {
        const store = useLatticeSettingsStore.getState();
        if (!store.latticeRadioHideUpcoming) store.handleToggleLatticeRadioHideUpcoming(true);
    }, []);
    const currentWallSong = useMemo<SongResult | null>(() => (
        model.song ? { ...model.song, id: slotId(slot) } : null
    ), [model.song, slot]);
    const wallQueue = useMemo<SongResult[]>(() => {
        if (!currentWallSong) return [];
        const placeholder = {
            id: slotId(slot + 1),
            name: '下一首',
            artists: [{ id: '0', name: '' }],
            album: { id: '0', name: '' },
            durationMs: 0,
            sourceRef: { kind: 'local', mediaId: slotId(slot + 1) },
        } as unknown as SongResult;
        return [currentWallSong, placeholder];
    }, [currentWallSong, slot]);
    const hasSongRef = useRef(Boolean(model.song));
    hasSongRef.current = Boolean(model.song);
    const pollTimerRef = useRef<number | null>(null);

    const stopPolling = () => {
        if (pollTimerRef.current !== null) {
            window.clearInterval(pollTimerRef.current);
            pollTimerRef.current = null;
        }
    };

    useEffect(() => stopPolling, []);

    useEffect(() => {
        if (model.song) {
            stopPolling();
            setResuming(false);
            setNoTarget(false);
        }
    }, [model.song?.id]);

    const resumePlayback = () => {
        if (resuming) return;
        setNoTarget(false);
        const started = resumeSystemPlayback();
        if (!started) {
            setResuming(false);
            setNoTarget(true);
            return;
        }
        setResuming(true);
        // 音乐 App 被拉起来后，MediaSession / 通知要过一会儿才出现；这里主动轮询状态，
        // 不等下一次 700ms 的全局轮询，也不在 2.8 秒就急着判失败。
        stopPolling();
        let attempts = 0;
        pollTimerRef.current = window.setInterval(() => {
            attempts += 1;
            model.refresh();
            if (hasSongRef.current || attempts >= 20) {
                stopPolling();
                if (!hasSongRef.current) {
                    setResuming(false);
                    setNoTarget(true);
                }
            }
        }, 450);
    };

    // 列表循环只为了把 prev/next 在单曲队列里点亮：按下去仍然走原生的上一首/下一首。
    const controls = useMemo<LatticePlaybackActions>(() => ({        playback: {
            prev: () => control('prev'),
            next: () => control('next'),
            toggleLoop: () => {},
            shuffleQueue: () => {},
            toggleSongLike: async () => {},
            isSongLiked: false,
            isFmMode: false,
        },
        loopMode: 'all',
        invokeCommandById: () => {},
        canInvokeCommandById: () => false,
        fmDislike: () => control('next'),
        isStageActive: false,
        disabled: !model.song,
    }), [model.song?.id]);

    const playSong = (song: SongResult) => {
        if (!model.song) return;
        control(song.id === slotId(slot) ? 'toggle' : 'next');
    };

    const lyricSource = useMemo(() => ({
        currentTime: model.lyricTime,
        currentLineIndex: model.currentLineIndex,
        lines: model.lines,
        theme: model.theme,
        paused: model.playerState === 'PAUSED',
    }), [model.lyricTime, model.currentLineIndex, model.lines, model.theme, model.playerState]);

    return (
        <div
            className={`lite-wall lite-ui-zoom absolute inset-0 overflow-hidden${model.song ? '' : ' is-empty'}`}
            style={{ background: model.theme.backgroundColor }}
        >
            <Lattice
                controls={controls}
                lyrics={model.lyrics}
                lyricSource={lyricSource}
                lyricKeywordColoringEnabled={false}
                currentSong={currentWallSong}
                playerState={model.playerState}
                currentTime={model.currentTime}
                lyricCurrentTime={model.lyricTime}
                playbackDuration={model.duration}
                canTogglePlayback={Boolean(model.song)}
                queue={wallQueue}
                isDaylight={false}
                onBack={exitApp}
                onOpenPlayer={onOpenPlayer}
                onPlaySong={song => playSong(song)}
                onTogglePlayback={() => control('toggle')}
                onSeek={time => control('seek', Math.round(time * 1000))}
            />

            {!model.song && (
                <LiteEmptyWall
                    theme={model.theme}
                    resuming={resuming}
                    noTarget={noTarget}
                    onResume={resumePlayback}
                />
            )}

            {isCurrentSongPosterVisible ? (
                model.song ? (
                    <NowPlayingToast
                        song={{
                            title: model.song.name,
                            artist: model.song.artists?.[0]?.name ?? null,
                            coverUrl: model.coverUrl,
                            album: model.song.album?.name ?? null,
                        }}
                        trackKey={model.song.id}
                        isDaylight={false}
                        theme={model.theme}
                        mode="auto"
                        timeoutSec={10}
                        onActivate={locatePlayingSongOnWall}
                        activateLabel={t('home.latticeRadioBackToNow')}
                    />
                ) : null
            ) : floating ? (
                <FloatingPlayerControls {...floating} />
            ) : null}
        </div>
    );
}
