import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react';
import { locatePlayingSongOnWall } from '@/components/app/lattice/wallLocate';
import NowPlayingToast from '@/components/app/overlays/NowPlayingToast';
import FloatingPlayerControls from '@/components/FloatingPlayerControls';
import { useLatticeControlsStore } from '@/stores/useLatticeControlsStore';
import { control, exitApp, resumeSystemPlayback } from '../bridge';
import { useLiteFloatingControls } from '../app/useLiteFloatingControls';
import type { LiteModel } from '../app/useLiteModel';
import LiteEmptyWall from '../panel/LiteEmptyWall';

// src/pages/LiteWallPage.tsx
// Lite 自己的电台墙：左问号卡（上一首，只有原生有 previous 时才显示）/ 中间真实当前卡 /
// 右问号卡（下一首）。不再走原版 Lattice 的环形队列，也不给队列里塞假歌。

type Props = {
    model: LiteModel;
    onOpenPlayer: () => void;
};

const slideVariants = {
    enter: (direction: number) => ({ x: direction * 150, opacity: 0, scale: 0.94 }),
    center: { x: 0, opacity: 1, scale: 1 },
    exit: (direction: number) => ({ x: direction * -150, opacity: 0, scale: 0.94 }),
};

export default function LiteWallPage({ model, onOpenPlayer }: Props) {
    const { t } = useTranslation();
    const isCurrentSongPosterVisible = useLatticeControlsStore(state => state.isCurrentSongPosterVisible);
    const floating = useLiteFloatingControls(model, 'lattice', onOpenPlayer, locatePlayingSongOnWall);
    const [resuming, setResuming] = useState(false);
    const [noTarget, setNoTarget] = useState(false);
    const [direction, setDirection] = useState<1 | -1>(1);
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

    const switchCard = (step: 1 | -1) => {
        if (!model.song) return;
        setDirection(step);
        control(step > 0 ? 'next' : 'prev');
    };

    const previousAvailable = Boolean(model.state.previous);
    const playing = model.playerState === 'PLAYING';

    return (
        <div
            className={`lite-wall absolute inset-0 overflow-hidden${model.song ? '' : ' is-empty'}`}
            style={{ background: model.theme.backgroundColor }}
        >
            {model.song && (
                <>
                    <button
                        type="button"
                        aria-label={t('ui.backToHome')}
                        onClick={exitApp}
                        className="lite-ui-zoom absolute left-4 z-40 grid h-10 w-10 place-items-center rounded-full bg-black/30 text-white/75 backdrop-blur-md active:bg-black/50"
                        style={{ top: 'calc(var(--lite-safe-top, 0px) + 12px)' }}
                    >
                        <ChevronLeft size={20} />
                    </button>

                    <div className="lite-radio-wall lite-ui-zoom">
                        {previousAvailable && (
                            <button
                                type="button"
                                className="lite-radio-side is-prev"
                                aria-label={t('ui.previousTrack')}
                                onClick={() => switchCard(-1)}
                            >
                                <ChevronLeft size={18} />
                                <span className="lite-radio-question">?</span>
                                <span className="lite-radio-side-label">{t('ui.previousTrack')}</span>
                            </button>
                        )}

                        <div className="lite-radio-stage">
                            <AnimatePresence mode="wait" custom={direction} initial={false}>
                                <motion.div
                                    key={model.song.id}
                                    custom={direction}
                                    variants={slideVariants}
                                    initial="enter"
                                    animate="center"
                                    exit="exit"
                                    transition={{ duration: 0.46, ease: [0.2, 0.75, 0.2, 1] }}
                                    className="lite-radio-now"
                                    onClick={onOpenPlayer}
                                >
                                    <motion.div
                                        className="lite-radio-cover"
                                        initial={{ scale: 1.08, filter: 'blur(18px)', opacity: 0 }}
                                        animate={{ scale: 1, filter: 'blur(0px)', opacity: 1 }}
                                        transition={{ duration: 0.8, ease: [0.2, 0.7, 0.2, 1] }}
                                        style={model.coverUrl
                                            ? { backgroundImage: `url("${model.coverUrl}")` }
                                            : { background: 'linear-gradient(145deg, #2a2333, #121016)' }}
                                    />
                                    <div className="lite-radio-now-shade" />
                                    <div className="lite-radio-now-copy">
                                        <motion.div
                                            key={`title-${model.song.id}`}
                                            className="lite-radio-now-title"
                                            initial={{ x: -22, opacity: 0 }}
                                            animate={{ x: 0, opacity: 1 }}
                                            transition={{ delay: 0.12, duration: 0.55, ease: 'easeOut' }}
                                        >
                                            {model.song.name}
                                        </motion.div>
                                        <motion.div
                                            key={`artist-${model.song.id}`}
                                            className="lite-radio-now-artist"
                                            initial={{ x: -16, opacity: 0 }}
                                            animate={{ x: 0, opacity: 1 }}
                                            transition={{ delay: 0.22, duration: 0.55, ease: 'easeOut' }}
                                        >
                                            {model.song.artists?.map(artist => artist.name).join(' / ')}
                                        </motion.div>
                                    </div>
                                    <button
                                        type="button"
                                        className="lite-radio-play"
                                        aria-label={playing ? t('player.pause') : t('player.play')}
                                        onClick={event => {
                                            event.stopPropagation();
                                            control('toggle');
                                        }}
                                    >
                                        {playing ? <Pause size={22} /> : <Play size={22} />}
                                    </button>
                                </motion.div>
                            </AnimatePresence>
                        </div>

                        <button
                            type="button"
                            className="lite-radio-side is-next"
                            aria-label={t('ui.nextTrack')}
                            onClick={() => switchCard(1)}
                        >
                            <ChevronRight size={18} />
                            <span className="lite-radio-question">?</span>
                            <span className="lite-radio-side-label">{t('ui.nextTrack')}</span>
                        </button>
                    </div>
                </>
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
