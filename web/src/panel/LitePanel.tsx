import React, { useState } from 'react';
import { Disc, FileText, Info, SlidersHorizontal } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import PanelShell from '@/components/panelTab/shell/PanelShell';
import PanelHandle from '@/components/panelTab/shell/PanelHandle';
import SongHeader from '@/components/panelTab/shell/SongHeader';
import SongCredits from '@/components/panelTab/shell/SongCredits';
import TabDock from '@/components/panelTab/shell/TabDock';
import type { SongLike } from '@/components/panelTab/shell/LikeButton';
import type { LiteModel } from '../app/useLiteModel';
import LiteControlsTab from './LiteControlsTab';
import LiteLyricsTab from './LiteLyricsTab';
import LiteAboutTab from './LiteAboutTab';

// src/panel/LitePanel.tsx
// 播放页右下那块面板：外壳、歌曲头、页签行、圆形把手全部是原版 panelTab/shell 的组件，
// 页签是封面 / 控制 / 歌词 / 关于。喜欢按钮、主页和设置图标这些在 Lite 里没有后端的
// 控件不渲染（页头里那个红心由 lite.css 隐掉）。

export type LitePanelTab = 'cover' | 'controls' | 'lyrics' | 'about';

type Props = {
    model: LiteModel;
    isOpen: boolean;
    onToggle: () => void;
    /** 「控制」页里的字幕设置入口：和胶囊快捷行打开的是同一个面板。 */
    onOpenSubtitleSettings: () => void;
    /** 「控制」页里的 HUD 投影入口。 */
    onStartHud: () => void;
};

export default function LitePanel({ model, isOpen, onToggle, onOpenSubtitleSettings, onStartHud }: Props) {
    const { t } = useTranslation();
    const [tab, setTab] = useState<LitePanelTab>('cover');
    const isCover = tab === 'cover';

    const like: SongLike = {
        isLiked: false,
        onLike: () => {},
        disabled: true,
    };

    const tabs = [
        { id: 'cover' as const, label: t('panel.cover'), icon: Disc },
        { id: 'controls' as const, label: t('panel.controls'), icon: SlidersHorizontal },
        { id: 'lyrics' as const, label: t('localMusic.lyrics'), icon: FileText },
        { id: 'about' as const, label: '关于', icon: Info },
    ];

    return (
        <div className="lite-panel">
            <PanelShell
                isOpen={isOpen}
                hasHandle
                isCover={isCover}
                tabKey={tab}
                theme={model.theme}
                isDaylight={false}
                header={(
                    <SongHeader
                        isBig={isCover}
                        currentSong={model.song}
                        coverUrl={model.coverUrl}
                        like={like}
                        onShowCover={() => setTab('cover')}
                    >
                        <SongCredits
                            currentSong={model.song}
                            onAlbumSelect={() => {}}
                            onSelectArtist={() => {}}
                            onOpenCurrentLocalAlbum={() => {}}
                            onOpenCurrentLocalArtist={() => {}}
                            onOpenCurrentNavidromeAlbum={() => {}}
                            onOpenCurrentNavidromeArtist={() => {}}
                            onCopySongInfoSuccess={() => {}}
                        />
                    </SongHeader>
                )}
                dock={<TabDock tabs={tabs} currentTab={tab} onTabChange={setTab} />}
                handle={(
                    <PanelHandle
                        isOpen={isOpen}
                        onToggle={onToggle}
                        theme={model.theme}
                        isDaylight={false}
                        showOpenPanelCloseButton
                        isPanelGuideHotspotActive={false}
                        hideToggleButton={false}
                        isCommandPaletteOpen={false}
                    />
                )}
            >
                {tab === 'controls' && (
                    <LiteControlsTab
                        model={model}
                        onOpenSubtitleSettings={onOpenSubtitleSettings}
                        onStartHud={onStartHud}
                    />
                )}
                {tab === 'lyrics' && <LiteLyricsTab model={model} />}
                {tab === 'about' && <LiteAboutTab version={model.state.version} />}
            </PanelShell>
        </div>
    );
}
