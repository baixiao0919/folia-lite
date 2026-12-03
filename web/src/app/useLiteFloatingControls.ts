import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type React from 'react';
import FloatingPlayerControls from '@/components/FloatingPlayerControls';
import { usePlayerBottomBarOffset } from '@/hooks/usePlayerBottomBarOffset';
import { usePlayerChromeSettingsStore } from '@/stores/usePlayerChromeSettingsStore';
import { getPlaybackSongKey } from '@/utils/appPlaybackGuards';
import { control } from '../bridge';
import type { LiteModel } from './useLiteModel';

// src/app/useLiteFloatingControls.ts
// 原版底部播放胶囊（窄屏是紧凑档）要的一整份 props。播放、进度、切歌都走原生桥；
// 循环、洗牌、收藏这些外部播放器做不到的动作留空，其余交给原版组件自己画。

type FloatingProps = React.ComponentProps<typeof FloatingPlayerControls>;

export function useLiteFloatingControls(
    model: LiteModel,
    currentView: 'player' | 'lattice',
    onNavigateToPlayer: () => void,
    onLocateCurrent: () => void = () => {},
    onOpenSubtitleSettings: () => void = () => {},
    onOpenLyricStyle: () => void = () => {},
    onOpenSleepTimer: () => void = () => {},
    onStartHud: () => void = () => {},
): FloatingProps | null {
    const { t } = useTranslation();
    const slotPrimary = usePlayerChromeSettingsStore(state => state.playerControlSlotPrimary);
    const slotSecondary = usePlayerChromeSettingsStore(state => state.playerControlSlotSecondary);
    const savedBottomOffset = usePlayerChromeSettingsStore(state => state.playerBottomBarOffset);
    const setBottomOffset = usePlayerChromeSettingsStore(state => state.handleSetPlayerBottomBarOffset);
    usePlayerBottomBarOffset(savedBottomOffset);
    const song = model.song;

    return useMemo<FloatingProps | null>(() => {
        if (!song) return null;
        const previous = model.state.previous;
        const canPrev = true;
        const seek = (time: number) => control('seek', Math.round(time * 1000));
        const toggle = () => control('toggle');
        const prev = () => control('prev');
        const next = () => control('next');
        const noop = () => {};
        const slotContext: FloatingProps['slotContext'] = {
            onShuffle: noop,
            canShuffle: false,
            onLike: noop,
            isLiked: false,
            likeDisabled: true,
            // 快捷行里只接了字幕、歌词动画和睡眠定时三条命令；其余命令面板里的动作 Lite 都没有。
            invokeCommandById: (commandId: string) => {
                if (commandId === 'settings-subtitles') onOpenSubtitleSettings();
                if (commandId === 'visualizer-picker') onOpenLyricStyle();
                if (commandId === 'sleep-timer') onOpenSleepTimer();
                if (commandId === 'hud-mode') onStartHud();
            },
            canInvokeCommandById: (commandId: string) => (
                commandId === 'settings-subtitles'
                || commandId === 'visualizer-picker'
                || commandId === 'sleep-timer'
                || commandId === 'hud-mode'
            ),
        };
        return {
            currentSong: song,
            playerState: model.playerState,
            currentTime: model.currentTime,
            lyricCurrentTime: model.lyricTime,
            duration: model.duration,
            loopMode: 'off',
            currentView,
            audioSrc: null,
            canTogglePlay: true,
            controlsDisabled: false,
            lyrics: model.lyrics,
            onSeek: seek,
            onTogglePlay: toggle,
            onToggleLoop: noop,
            onNavigateToPlayer,
            onFocusLatticeCurrentSong: onLocateCurrent,
            noTrackText: t('ui.noTrack'),
            theme: model.theme,
            isDaylight: false,
            // 手机上控件不能自动收起：收起了就没有面板入口。
            isHidden: false,
            hideControlBar: false,
            slotPrimary,
            slotSecondary,
            slotContext,
            onCommitBottomBarOffset: setBottomOffset,
            trackNavigation: {
                currentTrackKey: getPlaybackSongKey(song),
                onPrev: prev,
                onNext: next,
                canPrev,
                canNext: true,
                prevTitle: previous?.title ?? null,
                nextTitle: null,
                prevLabel: t('ui.previousTrack'),
                nextLabel: t('ui.nextTrack'),
            },
            card: {
                song: {
                    title: song.name,
                    artist: song.artists?.[0]?.name ?? null,
                    coverUrl: model.coverUrl,
                    album: song.album?.name ?? null,
                },
                trackKey: getPlaybackSongKey(song),
                nextUp: null,
                isNextUp: false,
                mode: 'always',
                timeoutSec: 10,
                onActivate: onNavigateToPlayer,
                activateLabel: t('ui.backToHome'),
            },
        };
    }, [song, model.playerState, model.currentTime, model.lyricTime, model.duration, model.lyrics, model.coverUrl, model.state.previous?.key, currentView, onNavigateToPlayer, onLocateCurrent, onOpenSubtitleSettings, onOpenLyricStyle, onOpenSleepTimer, onStartHud, slotPrimary, slotSecondary, setBottomOffset, t]);
}
