import { Database, Sparkles, Wand2 } from 'lucide-react';
import { GroupLine } from '@/components/panelTab/shell/GroupLine';
import { PanelRow } from '@/components/panelTab/shell/PanelRow';
import { Toggle } from '@/components/modal/settings/kit/Toggle';
import { Segmented } from '@/components/modal/settings/kit';
import type { LiteThemeController } from '../app/useLiteTheme';
import type { ThemeGenerationSource } from '@/services/themePreferences';

type Props = {
    controller: LiteThemeController;
};

// 播放页面板的 AI 页：AI 主题编辑器入口、主题缓存、自动切换/生成设置。
export default function LiteAiTab({ controller }: Props) {
    const sourceOptions = [
        { value: 'ai', label: 'AI 主题' },
        { value: 'cover', label: '封面取色' },
    ];

    return (
        <div className="px-1 pb-3">
            <div className="mb-3 rounded-2xl border border-[var(--st-line)] bg-[var(--st-fill)] px-4 py-4">
                <div className="flex items-center gap-2 text-[13px] font-semibold text-[color:var(--st-t1)]">
                    <Sparkles size={15} />
                    AI 主题
                </div>
                <div className="mt-1 text-[11px] leading-5 text-[color:var(--st-t2)]">
                    复制提示词给 AI，把返回的 JSON 粘回来即可生成并立即应用；主题按歌曲缓存，悬浮窗共用同一份缓存。
                </div>
                <button
                    type="button"
                    onClick={controller.openEditor}
                    className="mt-3 flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-[var(--st-accent)] text-[13px] font-medium text-[color:var(--st-on-accent)] active:scale-[0.99]"
                >
                    <Wand2 size={15} />
                    打开 AI 主题编辑器
                </button>
            </div>

            <GroupLine />
            <PanelRow
                label="当前主题"
                hint={controller.hasTheme ? controller.cachedName || '已应用' : '暂无主题，沿用上次缓存 / 默认主题'}
            >
                <div className="flex items-center gap-1.5 text-[11px] text-[color:var(--st-t2)]">
                    <Database size={13} />
                    {controller.hasTheme ? '已缓存' : '无'}
                </div>
            </PanelRow>
            <PanelRow label="自动切换主题" hint="切歌时优先恢复这首歌的 AI 主题缓存">
                <Toggle checked={controller.autoSwitchEnabled} onChange={controller.changeAutoSwitch} />
            </PanelRow>
            <PanelRow label="自动生成主题" hint="需要原版 AI 服务；当前先保留设置与缓存链路">
                <Toggle checked={controller.autoGenerateEnabled} onChange={controller.changeAutoGenerate} />
            </PanelRow>
            <PanelRow label="生成来源" hint="自动生成时使用的主题来源">
                <Segmented
                    value={controller.generationSource}
                    options={sourceOptions}
                    onChange={value => controller.changeGenerationSource(value as ThemeGenerationSource)}
                />
            </PanelRow>
            <div className="mt-2 rounded-xl bg-[var(--st-fill)] px-3 py-2 text-[10px] leading-4 text-[color:var(--st-t2)]">
                主题缓存会写入本机缓存；悬浮窗没有主题时读取最后一次缓存，不会退回默认色造成主界面和悬浮窗不一致。
            </div>
        </div>
    );
}
