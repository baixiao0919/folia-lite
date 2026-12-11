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
import { getPlaybackSongKey } from '@/utils/appPlaybackGuards';
import { control, exitApp, resumeSystemPlayback } from '../bridge';
import { useLiteFloatingControls } from '../app/useLiteFloatingControls';
import type { LiteModel } from '../app/useLiteModel';
import LiteEmptyWall from '../panel/LiteEmptyWall';
import LiteFeiniuSheet from '../panel/LiteFeiniuSheet';

// src/pages/LiteWallPage.tsx
// 精简版的电台墙：整面墙交给原版 Lattice（原版的两张卡、返回按钮、定位按钮、卡片控制条都在），
// 只把队列换成「当前卡 + 下一张 ? 卡」两张，并让切歌永远走同一个方向。
// 做法是给两张卡各发一个稳定的卡片 key（写进 sourceRef.mediaId，原版按它算卡的身份）：切歌时
// 新的当前卡沿用上一张 ? 卡的 key，原版电台墙就会把它从右边请到正中，旧的当前卡翻回背面消失，
// 再补一张新的 ? 卡——不管按的是上一首还是下一首，都是这一个动作。
// 上一首/下一首由卡片控制条切；正在播放那张卡展开时用原版左下角「正在播放」小卡代替底部胶囊。

type Props = {
    model: LiteModel;
    onOpenPlayer: () => void;
};

/** 两张卡的身份：current 是正在播放那张，next 是待揭晓的 ? 卡。切歌时 next 变成 current。 */
type WallDeck = {
    songKey: string;
    currentCard: number;
    nextCard: number;
};

const CARD_KEY_PREFIX = 'lite-wall-card-';
/** 揭晓：背面打码条 950ms + 翻面 550ms + 封面从模糊对焦 1600ms（从翻面起算）。 */
const REVEAL_MS = 2800;

/** 同一首歌复制一份，只把卡片身份换掉：原版 Lattice 用 sourceRef 算卡片的 key 和队列位置。 */
const withWallCardKey = (song: SongResult, card: number): SongResult => ({
    ...song,
    sourceRef: { kind: 'local', mediaId: `${CARD_KEY_PREFIX}${card}` },
});

export default function LiteWallPage({ model, onOpenPlayer }: Props) {
    const { t } = useTranslation();
    const isCurrentSongPosterVisible = useLatticeControlsStore(state => state.isCurrentSongPosterVisible);
    const floating = useLiteFloatingControls(model, 'lattice', onOpenPlayer, locatePlayingSongOnWall);
    const [resuming, setResuming] = useState(false);
    const [noTarget, setNoTarget] = useState(false);
    const [revealing, setRevealing] = useState(false);
    const [feiniuOpen, setFeiniuOpen] = useState(false);

    const songKey = model.song ? getPlaybackSongKey(model.song) : '';
    const [deck, setDeck] = useState<WallDeck>(() => ({
        songKey,
        currentCard: 1,
        nextCard: 2,
    }));
    // 换歌时把上一张 ? 卡升成当前卡，再给底部补一张新的 ? 卡。在渲染里直接算出这一帧要用的
    // deck，避免先用旧 key 画一帧（React 会马上用新 state 再渲染一次，这次的结果才算数）。
    const activeDeck = songKey && songKey !== deck.songKey
        ? { songKey, currentCard: deck.nextCard, nextCard: deck.nextCard + 1 }
        : deck;
    if (activeDeck !== deck) setDeck(activeDeck);

    const currentWallSong = useMemo<SongResult | null>(() => (
        model.song ? withWallCardKey(model.song, activeDeck.currentCard) : null
    ), [model.song, activeDeck.currentCard]);

    const wallQueue = useMemo<SongResult[]>(() => {
        if (!currentWallSong) return [];
        const nextCard = `${CARD_KEY_PREFIX}${activeDeck.nextCard}`;
        const placeholder = {
            id: nextCard,
            name: '?',
            artists: [{ id: '0', name: '' }],
            album: { id: '0', name: '' },
            durationMs: 0,
            sourceRef: { kind: 'local', mediaId: nextCard },
        } as unknown as SongResult;
        return [currentWallSong, placeholder];
    }, [activeDeck.nextCard, currentWallSong]);

    // 每次换歌都重播一次揭晓：原版卡片背面把打码条滑开，翻到正面后封面再慢慢对焦。
    const lastRevealSongRef = useRef(songKey);
    useEffect(() => {
        if (!songKey || songKey === lastRevealSongRef.current) return undefined;
        lastRevealSongRef.current = songKey;
        setRevealing(false);
        const frame = requestAnimationFrame(() => setRevealing(true));
        const timer = window.setTimeout(() => setRevealing(false), REVEAL_MS);
        return () => {
            cancelAnimationFrame(frame);
            window.clearTimeout(timer);
        };
    }, [songKey]);

    useEffect(() => {
        const store = useLatticeSettingsStore.getState();
        // 墙上只显示当前歌 + 待揭晓卡，不把历史队列铺上去。
        if (!store.latticeRadioHideUpcoming) store.handleToggleLatticeRadioHideUpcoming(true);
    }, []);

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

    // 列表循环只为了把 prev/next 在两张卡的队列里点亮：按下去仍然走原生的上一首/下一首。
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
            <div className="absolute inset-0">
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
            </div>

            {!model.song && (
                <LiteEmptyWall
                    theme={model.theme}
                    resuming={resuming}
                    noTarget={noTarget}
                    onResume={resumePlayback}
                    onOpenFeiniu={() => setFeiniuOpen(true)}
                />
            )}

            {feiniuOpen && <LiteFeiniuSheet onClose={() => setFeiniuOpen(false)} />}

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
