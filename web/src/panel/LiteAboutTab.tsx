import { Disc3, GitBranch } from 'lucide-react';
import { PanelIconButton } from '@/components/panelTab/shell/PanelIconButton';
import { PanelRow } from '@/components/panelTab/shell/PanelRow';
import { GroupLine } from '@/components/panelTab/shell/GroupLine';
import { openUrl } from '../bridge';
import type { LiteModel } from '../app/useLiteModel';

// src/panel/LiteAboutTab.tsx
// 面板的「关于」页：只剩版本号和这一份自己编译的分支。

const REPO_URL = 'https://github.com/chthollyphile/folia-major';
const REPO_LABEL = 'chthollyphile/folia-major';

type Props = {
    model: LiteModel;
};

export default function LiteAboutTab({ model }: Props) {
    const version = model.state.version;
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

            <div className="px-1 pb-2 pt-3 text-center text-[11px] leading-5 text-[color:var(--st-t3)]">
                界面组件来自 Folia 原版
                <br />
                开源协议 AGPL-3.0
            </div>
        </div>
    );
}
