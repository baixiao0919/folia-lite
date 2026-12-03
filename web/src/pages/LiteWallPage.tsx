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
import { useLiteQueue } from '../app/useLiteQueue';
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
    const [switchError, setSwitchError] = useState('');
    const [revealing, setRevealing] = useState(false);
    const lastRevealSongRef = useRef(model.song?.id ?? '');
    useEffect(() => {
        const id = model.song?.id ?? '';
        if (!id || id === lastRevealSongRef.current) return undefined;
        lastRevealSongRef.current = id;
        setRevealing(false);
        const frame = requestAnimationFrame(() => setRevealing(true));
        const timer = window.setTimeout(() => setRevealing(false), 1200);
        return () => {
            cancelAnimationFrame(frame);
            window.clearTimeout(timer);
        };
    }, [model.song?.id]);
    const { queue, select } = useLiteQueue(model);
    useEffect(() => {
        const store = useLatticeSettingsStore.getState();
        // 队列里已经记录的未来要显示真实卡，不能全被问号盖住；未知的未来仍由末尾占位卡表示。
        if (store.latticeRadioHideUpcoming) store.handleToggleLatticeRadioHideUpcoming(false);
    }, []);
    // 队列已经记录过的未来直接显示，没记录的末尾放下一首问号占位。
    const wallQueue = useMemo<SongResult[]>(() => {
        if (!model.song) return [];
        const base = queue.some(song => song.id === model.song?.id) ? queue : [...queue, model.song];
        const currentIndex = base.findIndex(song => song.id === model.song?.id);
        // 队列里已经记录了未来，就直接显示真实卡；只有当前处在队尾、未来未知时才补问号占位。
        if (currentIndex >= 0 && currentIndex < base.length - 1) return base;
        const placeholder = {
            id: 'lite-next-placeholder',
            name: '下一首',
            artists: [{ id: '0', name: '???' }],
            album: { id: '0', name: '' },
            durationMs: 0,
            sourceRef: { kind: 'local', mediaId: 'lite-next-placeholder' },
        } as unknown as SongResult;
        return [...base, placeholder];
    }, [queue, model.song]);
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
        if (song.id === model.song.id) {
            control('toggle');
            return;
        }
        if (queue.some(entry => entry.id === song.id)) {
            void select(song.id).catch((error: unknown) => {
                setSwitchError(error instanceof Error ? error.message : '切换失败');
                window.setTimeout(() => setSwitchError(''), 3200);
            });
            return;
        }
        control('next');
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
            className={`lite-wall absolute inset-0 overflow-hidden${model.song ? '' : ' is-empty'}${revealing ? ' lite-radio-revealing' : ''}`}
            style={{ background: model.theme.backgroundColor }}
        >
            <div className="lite-ui-zoom absolute inset-0">
            <Lattice
                controls={controls}
                lyrics={model.lyrics}
                lyricSource={lyricSource}
                lyricKeywordColoringEnabled={false}
                currentSong={model.song}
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
            </div>

            {switchError && (
                <div
                    className="pointer-events-none fixed left-1/2 z-[260] -translate-x-1/2 rounded-full bg-black/75 px-4 py-2 text-[12px] text-white/85 backdrop-blur-md"
                    style={{ top: 'calc(var(--lite-safe-top, 0px) + 64px)' }}
                >
                    {switchError}
                </div>
            )}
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
