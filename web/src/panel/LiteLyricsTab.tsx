import { useState } from 'react';
import { createPortal } from 'react-dom';
import { RotateCcw, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import LyricTimelineOffsetControl from '@/components/panelTab/LyricTimelineOffsetControl';
import { GroupLine } from '@/components/panelTab/shell/GroupLine';
import { PanelButton } from '@/components/panelTab/shell/PanelButton';
import { PanelIconButton } from '@/components/panelTab/shell/PanelIconButton';
import { PanelRow } from '@/components/panelTab/shell/PanelRow';
import { clearMatch, setPref } from '../bridge';
import type { LiteModel } from '../app/useLiteModel';
import LiteLyricMatch from './LiteLyricMatch';

// src/panel/LiteLyricsTab.tsx
// 面板的「歌词」页：现在用的是哪份歌词、时间轴偏移、手动匹配。手动匹配打开原版歌词匹配窗口
// （LiteLyricMatch），不再自己画一套搜索列表。

type Props = {
    model: LiteModel;
};

export default function LiteLyricsTab({ model }: Props) {
    const { t } = useTranslation();
    const [matchOpen, setMatchOpen] = useState(false);

    const sourceLabel = model.nativeLyric.source || t('localMusic.statusNone');
    const manual = model.nativeLyric.manual;
    const matching = model.nativeLyric.matching;

    return (
        <div>
            <PanelRow
                label={t('localMusic.lyrics')}
                hint={matching ? t('localMusic.matching') : `${sourceLabel}${manual ? ' · 手动' : ''}`}
            >
                <PanelIconButton
                    size="s"
                    label="恢复自动匹配"
                    onClick={() => clearMatch()}
                >
                    <RotateCcw size={15} />
                </PanelIconButton>
            </PanelRow>

            <LyricTimelineOffsetControl
                offsetMs={model.state.offset}
                onOffsetChange={offsetMs => setPref('offset', offsetMs)}
            />

            <div className="flex flex-wrap gap-2 px-1 py-2">
                <PanelButton grow icon={Search} onClick={() => setMatchOpen(true)}>
                    手动匹配歌词
                </PanelButton>
            </div>

            <GroupLine />

            <div className="px-1 py-2 text-[11px] leading-5 text-[color:var(--st-t3)]">
                在线搜索：网易云音乐 · QQ 音乐 · 酷狗音乐
                <br />
                LyricInfo / SuperLyric / Lyricon 由播放器自动推送
            </div>

            {/* 原版窗口是 fixed 的：面板的玻璃层带 transform/filter，会把它困在面板里，所以挂到 body。 */}
            {matchOpen && createPortal(
                <LiteLyricMatch model={model} onClose={() => setMatchOpen(false)} />,
                document.body,
            )}
        </div>
    );
}
