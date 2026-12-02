import { useEffect } from 'react';
import { Projector } from 'lucide-react';
import { PLAYER_CONTROL_SLOT_COMMAND_IDS, PLAYER_CONTROL_SLOT_OPTIONS } from '@/components/floating-player/playerControlSlotActions';
import { useAppViewStore, type AppView } from '@/stores/useAppViewStore';
import { usePlaybackStore } from '@/stores/usePlaybackStore';
import { useLatticeSettingsStore } from '@/stores/useLatticeSettingsStore';
import { usePlayingSongLocatorStore } from '@/stores/usePlayingSongLocatorStore';
import { usePlayerChromeSettingsStore } from '@/stores/usePlayerChromeSettingsStore';
import { useVisualizerSettingsStore } from '@/stores/useVisualizerSettingsStore';
import { useTypographySettingsStore } from '@/stores/useTypographySettingsStore';
import { currentTime as foliaCurrentTime, lyricCurrentTime as foliaLyricCurrentTime } from '@/stores/motionSignals';
import type { LiteModel } from './useLiteModel';

// src/app/useFoliaSync.ts
// folia-major 的组件有一半状态是从它自己的全局 store 读的（墙面定位按钮、队列页的当前行、
// 播放条、面板的贴靠）。Lite 不跑原版播放引擎，就把桥的数据写进这些 store，让原版组件
// 看到的世界和它在原版里看到的一样；视图（墙面/播放页）也写进去，Lattice 的点击守卫靠它。

export function useFoliaSync(model: LiteModel, view: AppView, lockMode = false): void {
    useEffect(() => {
        try {
            const raw = window.localStorage.getItem('lite_subtitle_rows_v2');
            const rows = raw ? JSON.parse(raw) as unknown : null;
            if (Array.isArray(rows) && rows.length > 0) {
                useTypographySettingsStore.setState({ subtitleOverlayLayout: rows.slice(0, 3).join('+') as never });
            }
        } catch {
            // ignore
        }
    }, []);
    useEffect(() => {
        const fill = () => {
            const width = window.innerWidth || document.documentElement.clientWidth;
            const height = window.innerHeight || document.documentElement.clientHeight;
            document.documentElement.style.setProperty('--lite-viewport-width', `${Math.round(width)}px`);
            document.documentElement.style.setProperty('--lite-viewport-height', `${Math.round(height)}px`);
        };
        fill();
        let timer = 0;
        const schedule = () => {
            window.clearTimeout(timer);
            timer = window.setTimeout(fill, 80);
        };
        window.addEventListener('resize', schedule);
        window.addEventListener('orientationchange', schedule);
        return () => {
            window.removeEventListener('resize', schedule);
            window.removeEventListener('orientationchange', schedule);
            window.clearTimeout(timer);
        };
    }, []);
    // 之前 Lite 没有频谱数据，启动时把 Monet 的底部频谱强制关掉了；现在接上了，只在老存档上恢复一次。
    useEffect(() => {
        const key = 'lite_monet_audio_restored_v1';
        if (window.localStorage.getItem(key)) return;
        window.localStorage.setItem(key, '1');
        const state = useVisualizerSettingsStore.getState() as { monetTuning?: { showAudioVisualization?: boolean } };
        if (state.monetTuning?.showAudioVisualization === false) {
            useVisualizerSettingsStore.getState().handleSetMonetTuning({ showAudioVisualization: true });
        }
    }, []);

    // 图省事的地方：Lite 只有两页，播放页就是原版的 player，墙面就是原版的 lattice。
    useEffect(() => {
        useAppViewStore.getState().setView(view);
    }, [view]);

    // 墙面形态固定是电台墙：Lite 的墙就是正在播放的那一张卡。
    useEffect(() => {
        const lattice = useLatticeSettingsStore.getState();
        if (lattice.latticeWallForm !== 'radio') {
            lattice.handleSetLatticeWallForm('radio');
        }
    }, []);

    // 胶囊右侧两格固定上一首/下一首；字幕、歌词动画、睡眠定时和 HUD 放进胶囊上方的快捷行。
    // HUD 原版没有槽位，借用 Lite 永远不会出现的 add-to-playlist，把图标/命令 id 改成 HUD。
    useEffect(() => {
        const hudSlot = PLAYER_CONTROL_SLOT_OPTIONS.find(item => item.id === 'add-to-playlist');
        if (hudSlot) {
            hudSlot.icon = Projector;
            hudSlot.labelKey = 'options.playerControlSlotAction_hud';
        }
        (PLAYER_CONTROL_SLOT_COMMAND_IDS as Record<string, string>)['add-to-playlist'] = 'hud-mode';
        usePlayerChromeSettingsStore.setState({
            playerControlSlotPrimary: 'prev',
            playerControlSlotSecondary: 'next',
            playerCapsuleIsland: lockMode
                ? []
                : ['subtitles', 'lyric-style', 'sleep-timer', 'add-to-playlist'],
        });
    }, [lockMode]);

    // 原版组件读到的「正在播放」。
    useEffect(() => {
        const playback = usePlaybackStore.getState();
        playback.setCurrentSong(model.song);
        playback.setPlayQueue(model.queue);
        playback.setPlayerState(model.playerState);
        playback.setDuration(model.duration);
        playback.setLyricsState(model.lyrics);
        playback.setCachedCoverUrl(model.coverUrl);
        playback.setLyricTimelineOffsetMs(model.state.offset);
        playback.setIsFmMode(false);
        playback.setActivePlaybackContext('main');
    }, [
        model.song,
        model.queue,
        model.playerState,
        model.duration,
        model.lyrics,
        model.coverUrl,
        model.state.offset,
    ]);

    // 视频背景层读的是 folia 的全局时钟；不同步的话它会一直以为歌曲在 0 秒，
    // 每次漂移校正都跳回开头，看起来就是反复播放前几秒。
    useEffect(() => {
        const syncCurrent = (value: number) => foliaCurrentTime.set(value);
        const syncLyric = (value: number) => foliaLyricCurrentTime.set(value);
        syncCurrent(model.currentTime.get());
        syncLyric(model.lyricTime.get());
        const unsubscribeCurrent = model.currentTime.on('change', syncCurrent);
        const unsubscribeLyric = model.lyricTime.on('change', syncLyric);
        return () => {
            unsubscribeCurrent();
            unsubscribeLyric();
        };
    }, [model.currentTime, model.lyricTime]);

    // 定位按钮问的是「正在播放的那首在不在墙上」；Lite 没有资料库集合，清掉上次的提问。
    useEffect(() => {
        const locator = usePlayingSongLocatorStore.getState();
        if (locator.request) locator.setRequest(null);
        if (locator.source) locator.setSource(null);
    }, [view]);
}
