import { useEffect, useMemo, useRef, useState } from 'react';
import { motionValue, useMotionValue } from 'framer-motion';
import { useShallow } from 'zustand/react/shallow';
import FloatingPlayerControls from '@/components/FloatingPlayerControls';
import VisualizerRenderer from '@/components/visualizer/VisualizerRenderer';
import { PlayerBottomBarLayoutContext } from '@/components/floating-player/PlayerBottomBarLayoutContext';
import { useVisualizerSettingsStore } from '@/stores/useVisualizerSettingsStore';
import { useVisualizerTunings } from '@/components/visualizer/useVisualizerTunings';
import { useVisualizerBackgroundConfig } from '@/components/visualizer/useVisualizerBackgroundConfig';
import { useTypographySettingsStore } from '@/stores/useTypographySettingsStore';
import type { Line } from '@/types';
import { control } from '../bridge';
import type { LiteModel } from '../app/useLiteModel';
import { useLiteFloatingControls } from '../app/useLiteFloatingControls';
import LitePanel from '../panel/LitePanel';
import LiteSubtitleSettings from '../panel/LiteSubtitleSettings';
import LiteVisualizerPicker from '../panel/LiteVisualizerPicker';

// src/pages/LitePlayerPage.tsx
// 精简版的播放页：整页就是原版的歌词页——可视化铺满、返回按钮由原版 chrome 画在左上、
// 底部是原版播放胶囊、右下是原版面板。歌词样式、背景、字幕和各自的参数都存在原版的设置 store 里。
// 点可视化区域的任意位置会把整套界面收起来（再点一下放回来）。

type Props = {
    model: LiteModel;
    onBackToWall: () => void;
};

const NO_LINES: Line[] = [];

export default function LitePlayerPage({ model, onBackToWall }: Props) {
    const [panelOpen, setPanelOpen] = useState(false);
    const [subtitleOpen, setSubtitleOpen] = useState(false);
    const [lyricStyleOpen, setLyricStyleOpen] = useState(false);
    const [uiHidden, setUiHidden] = useState(false);
    const currentTime = model.lyricTime;
    const audioPower = useMotionValue(0);
    const zero = useMemo(() => motionValue(0), []);
    const spectrum = useMemo(() => motionValue(new Uint8Array(0)), []);
    const audioBands = useMemo(
        () => ({ bass: zero, lowMid: zero, mid: zero, vocal: zero, treble: zero, spectrum }),
        [zero, spectrum],
    );

    // 原版的视觉设置：和设置窗口/播放面板是同一份 store。
    const mode = useVisualizerSettingsStore(state => state.visualizerMode);
    const visualizerTunings = useVisualizerTunings();
    const background = useVisualizerBackgroundConfig();
    // 字幕（底部字幕的行、透明度、背景、字号）也存在原版的排版设置里。
    const typography = useTypographySettingsStore(useShallow(state => ({
        lyricsFontScale: state.lyricsFontScale,
        subtitleFontScale: state.subtitleFontScale,
        subtitleOverlayLayout: state.subtitleOverlayLayout,
        subtitleOverlayOpacity: state.subtitleOverlayOpacity,
        subtitleOverlayBackground: state.subtitleOverlayBackground,
        subtitleContentMode: state.subtitleContentMode,
        hideTranslationSubtitle: state.hidePlayerTranslationSubtitle,
        subtitleUpcomingLyricsBlur: state.subtitleUpcomingLyricsBlur,
    })));

    // 换歌的时候把面板收起，和原版换一首歌的观感一致。
    const songKey = model.song?.id ?? '';
    const lastSongKey = useRef(songKey);
    useEffect(() => {
        if (lastSongKey.current !== songKey) {
            lastSongKey.current = songKey;
            setPanelOpen(false);
        }
    }, [songKey]);

    // 收界面时把面板一起关掉，否则下一次点出来面板还开着。
    useEffect(() => {
        if (uiHidden) setPanelOpen(false);
    }, [uiHidden]);

    const floating = useLiteFloatingControls(
        model,
        'player',
        () => {},
        () => {},
        () => setSubtitleOpen(true),
        () => setLyricStyleOpen(true),
    );

    return (
        <div className="lite-player absolute inset-0 overflow-hidden">
            <div
                className={`absolute inset-0 z-0${uiHidden ? ' cursor-none' : ''}`}
                data-testid="player-visual-surface"
                onClick={() => setUiHidden(hidden => !hidden)}
            >
                <PlayerBottomBarLayoutContext.Provider value>
                    <VisualizerRenderer
                        mode={mode}
                        animateStyleSwitch
                        visualizerTunings={visualizerTunings}
                        background={background}
                        currentTime={currentTime}
                        duration={model.duration}
                        currentLineIndex={model.currentLineIndex}
                        lines={model.lines.length ? model.lines : NO_LINES}
                        theme={model.theme}
                        isDaylight={false}
                        audioPower={audioPower}
                        audioBands={audioBands}
                        songTitle={model.song?.name}
                        songArtist={model.song?.artists?.[0]?.name}
                        songAlbum={model.song?.album?.name}
                        coverUrl={model.coverUrl}
                        showText
                        seed={model.song?.id ?? 'folia-lite'}
                        paused={model.playerState !== 'PLAYING'}
                        lyricsFontScale={typography.lyricsFontScale}
                        subtitleFontScale={typography.subtitleFontScale}
                        subtitleOverlayLayout={typography.subtitleOverlayLayout}
                        subtitleOverlayOpacity={typography.subtitleOverlayOpacity}
                        subtitleOverlayBackground={typography.subtitleOverlayBackground}
                        hideTranslationSubtitle={typography.hideTranslationSubtitle}
                        showSubtitleTranslation={!typography.hideTranslationSubtitle}
                        subtitleContentMode={typography.subtitleContentMode}
                        subtitleUpcomingLyricsBlur={typography.subtitleUpcomingLyricsBlur}
                        isPlayerChromeHidden={uiHidden}
                        onBack={uiHidden ? undefined : onBackToWall}
                        isPanelOpen={panelOpen && !uiHidden}
                        alwaysShowBackButton={!uiHidden}
                        onLyricLineSeek={uiHidden ? undefined : time => control('seek', Math.round(time * 1000))}
                    />
                </PlayerBottomBarLayoutContext.Provider>
            </div>

            {!uiHidden && floating && <FloatingPlayerControls {...floating} />}
            {!uiHidden && (
                <LitePanel
                    model={model}
                    isOpen={panelOpen}
                    onToggle={() => setPanelOpen(open => !open)}
                />
            )}
            {subtitleOpen && (
                <LiteSubtitleSettings theme={model.theme} onClose={() => setSubtitleOpen(false)} />
            )}
            {lyricStyleOpen && (
                <LiteVisualizerPicker theme={model.theme} onClose={() => setLyricStyleOpen(false)} />
            )}
        </div>
    );
}
