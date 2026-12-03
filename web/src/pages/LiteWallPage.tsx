import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronLeft, Pause, Play } from 'lucide-react';
import { locatePlayingSongOnWall } from '@/components/app/lattice/wallLocate';
import NowPlayingToast from '@/components/app/overlays/NowPlayingToast';
import FloatingPlayerControls from '@/components/FloatingPlayerControls';
import { useLatticeControlsStore } from '@/stores/useLatticeControlsStore';
import { control, exitApp, resumeSystemPlayback } from '../bridge';
import { useLiteFloatingControls } from '../app/useLiteFloatingControls';
import type { LiteModel } from '../app/useLiteModel';
import LiteEmptyWall from '../panel/LiteEmptyWall';

// src/pages/LiteWallPage.tsx
// Lite 自己的电台墙：始终只有「当前卡 + 下一张待揭晓卡」。
// 不管用户实际按的是上一首还是下一首，都按同一个方向滑到下一张，再强制重播揭晓动画。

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
                        className="absolute left-4 z-40 grid h-10 w-10 place-items-center rounded-full bg-black/30 text-white/75 backdrop-blur-md active:bg-black/50"
                        style={{ top: 'calc(var(--lite-safe-top, 0px) + 12px)' }}
                    >
                        <ChevronLeft size={20} />
                    </button>

                    <div className="lite-wall-deck">
                        <div className="lite-wall-current-slot">
                            <AnimatePresence mode="popLayout" initial={false}>
                                <motion.div
                                    key={model.song.id}
                                    initial={{ x: 170, opacity: 0.35, scale: 0.94 }}
                                    animate={{ x: 0, opacity: 1, scale: 1 }}
                                    exit={{ x: -170, opacity: 0, scale: 0.94 }}
                                    transition={{ duration: 0.55, ease: [0.2, 0.75, 0.2, 1] }}
                                    className="lite-wall-current-card"
                                    onClick={onOpenPlayer}
                                >
                                    <motion.div
                                        className="lite-wall-cover"
                                        initial={{ scale: 1.06, filter: 'blur(18px)', opacity: 0 }}
                                        animate={{ scale: 1, filter: 'blur(0px)', opacity: 1 }}
                                        transition={{ duration: 1.5, ease: [0.2, 0.7, 0.2, 1] }}
                                        style={model.coverUrl
                                            ? { backgroundImage: `url("${model.coverUrl}")` }
                                            : { background: 'linear-gradient(145deg, #2a2333, #121016)' }}
                                    />
                                    <div className="lite-wall-shade" />
                                    <div className="lite-wall-copy">
                                        <motion.div
                                            className="lite-wall-title"
                                            initial={{ x: -26, opacity: 0 }}
                                            animate={{ x: 0, opacity: 1 }}
                                            transition={{ delay: 0.18, duration: 1.1, ease: 'easeOut' }}
                                        >
                                            {model.song.name}
                                        </motion.div>
                                        <motion.div
                                            className="lite-wall-artist"
                                            initial={{ x: -18, opacity: 0 }}
                                            animate={{ x: 0, opacity: 1 }}
                                            transition={{ delay: 0.28, duration: 1.1, ease: 'easeOut' }}
                                        >
                                            {model.song.artists?.map(artist => artist.name).join(' / ')}
                                        </motion.div>
                                    </div>
                                    <button
                                        type="button"
                                        className="lite-wall-play"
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

                        <motion.button
                            type="button"
                            key={`next-${model.song.id}`}
                            initial={{ x: 120, opacity: 0.2 }}
                            animate={{ x: 0, opacity: 1 }}
                            transition={{ duration: 0.5, ease: 'easeOut' }}
                            className="lite-wall-next-card"
                            aria-label={t('ui.nextTrack')}
                            onClick={() => control('next')}
                        >
                            <span className="lite-wall-question">?</span>
                            <span className="lite-wall-next-label">{t('ui.nextTrack')}</span>
                        </motion.button>
                    </div>

                    <div className="lite-wall-hint">
                        切歌后固定滑到下一张 · 揭晓动画重播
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
