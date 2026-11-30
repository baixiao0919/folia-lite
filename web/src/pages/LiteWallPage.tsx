import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import Lattice from '@/components/app/lattice/Lattice';
import type { LatticePlaybackActions } from '@/components/app/lattice/LatticePlaybackProvider';
import { locatePlayingSongOnWall } from '@/components/app/lattice/wallLocate';
import NowPlayingToast from '@/components/app/overlays/NowPlayingToast';
import FloatingPlayerControls from '@/components/FloatingPlayerControls';
import { useLatticeControlsStore } from '@/stores/useLatticeControlsStore';
import type { SongResult } from '@/types';
import { control, exitApp } from '../bridge';
import { useLiteFloatingControls } from '../app/useLiteFloatingControls';
import type { LiteModel } from '../app/useLiteModel';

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

    // 列表循环只为了把 prev/next 在单曲队列里点亮：按下去仍然走原生的上一首/下一首。
    const controls = useMemo<LatticePlaybackActions>(() => ({
        playback: {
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
        control(song.id === model.song.id ? 'toggle' : 'next');
    };

    const lyricSource = useMemo(() => ({
        currentTime: model.lyricTime,
        currentLineIndex: model.currentLineIndex,
        lines: model.lines,
        theme: model.theme,
        paused: model.playerState === 'PAUSED',
    }), [model.lyricTime, model.currentLineIndex, model.lines, model.theme, model.playerState]);

    return (
        <div className="lite-wall absolute inset-0 overflow-hidden" style={{ background: model.theme.backgroundColor }}>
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
                queue={model.queue}
                isDaylight={false}
                onBack={exitApp}
                onOpenPlayer={onOpenPlayer}
                onPlaySong={song => playSong(song)}
                onTogglePlayback={() => control('toggle')}
                onSeek={time => control('seek', Math.round(time * 1000))}
            />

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
