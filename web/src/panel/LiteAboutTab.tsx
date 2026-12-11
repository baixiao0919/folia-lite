import { useState } from 'react';
import { Check, Copy, Disc3, GitBranch } from 'lucide-react';
import { PanelIconButton } from '@/components/panelTab/shell/PanelIconButton';
import { PanelRow } from '@/components/panelTab/shell/PanelRow';
import { GroupLine } from '@/components/panelTab/shell/GroupLine';
import { copyText, openUrl } from '../bridge';
import type { LiteModel } from '../app/useLiteModel';

// src/panel/LiteAboutTab.tsx
// 面板的「关于」页：版本、这个版本的仓库地址、QQ 群号。仓库点图标用系统浏览器打开，
// 群号点一下复制（原生 ClipboardManager，WebView 里也能用）。

const REPO_URL = 'https://github.com/baixiao0919/folia-lite';
const REPO_LABEL = 'github.com/baixiao0919/folia-lite';
const QQ_GROUP = '1050229473';

type Props = {
    model: LiteModel;
};

export default function LiteAboutTab({ model }: Props) {
    const [copied, setCopied] = useState(false);
    const version = model.state.version;
    const copyGroup = () => {
        copyText(QQ_GROUP);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1600);
    };

    return (
        <div>
            <div className="flex flex-col items-center gap-2 px-2 pb-4 pt-3 text-center">
                <div className="flex flex-col items-center gap-1">
                    <div
                        className="flex h-14 w-14 items-center justify-center rounded-2xl text-[color:var(--st-on-accent)]"
                        style={{ background: 'var(--st-accent)' }}
                    >
                        <Disc3 size={28} />
                    </div>
                    <div className="text-[11px] leading-4 tracking-[0.08em] text-[color:var(--st-t2)]">by baixiao</div>
                </div>
                <div>
                    <div className="text-base font-semibold leading-6">Folia</div>
                    <div className="mt-0.5 text-xs text-[color:var(--st-t3)]">
                        {version ? `v${version}` : 'v1.0.7'}
                    </div>
                </div>
            </div>

            <GroupLine />

            <PanelRow label="本版本仓库" hint={REPO_LABEL}>
                <PanelIconButton label="打开仓库" onClick={() => openUrl(REPO_URL)}>
                    <GitBranch size={15} />
                </PanelIconButton>
            </PanelRow>

            <PanelRow
                label="QQ 群"
                hint={copied ? '已复制群号' : `${QQ_GROUP}（点右边复制）`}
            >
                <PanelIconButton label={copied ? '已复制' : '复制群号'} onClick={copyGroup} filled={copied}>
                    {copied ? <Check size={15} /> : <Copy size={15} />}
                </PanelIconButton>
            </PanelRow>

            <div className="px-1 pb-2 pt-3 text-center text-[11px] leading-5 text-[color:var(--st-t3)]">
                界面组件来自 Folia 原版
                <br />
                by baixiao · 开源协议 AGPL-3.0
            </div>
        </div>
    );
}
