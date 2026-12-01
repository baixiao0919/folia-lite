import { useEffect, useState } from 'react';
import { Captions, X } from 'lucide-react';
import type { Theme } from '@/types';
import { useTypographySettingsStore } from '@/stores/useTypographySettingsStore';

type Props = { theme: Theme; onClose: () => void };

type RowSource = 'current' | 'next' | 'translation' | 'romanization';

const STORAGE_KEY = 'lite_subtitle_rows_v2';
const LABELS: Record<RowSource, string> = {
    current: '当前句',
    next: '下一句',
    translation: '翻译',
    romanization: '罗马音',
};
const ROW_NAMES = ['第 1 行', '第 2 行', '第 3 行'];

const readRows = (): RowSource[] => {
    try {
        const raw = window.localStorage.getItem(STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) as unknown : null;
        if (Array.isArray(parsed) && parsed.length > 0) {
            return parsed.slice(0, 3).map(value =>
                (['current', 'next', 'translation', 'romanization'] as const).includes(value as RowSource)
                    ? value as RowSource : 'current');
        }
    } catch {
        // ignore
    }
    const current = useTypographySettingsStore.getState().subtitleOverlayLayout.replace('|only', '').split('+') as RowSource[];
    return current.length ? current : ['translation'];
};

/** Lite 字幕设置：每一行都可以选当前句/下一句/翻译/罗马音，不再按行号限制。 */
export default function LiteSubtitleSettings({ theme, onClose }: Props) {
    const overlayHidden = useTypographySettingsStore(state => state.hidePlayerTranslationSubtitle);
    const opacity = useTypographySettingsStore(state => state.subtitleOverlayOpacity);
    const background = useTypographySettingsStore(state => state.subtitleOverlayBackground);
    const blur = useTypographySettingsStore(state => state.subtitleUpcomingLyricsBlur);
    const fontScale = useTypographySettingsStore(state => state.subtitleFontScale);
    const [rows, setRows] = useState<RowSource[]>(readRows);

    const applyRows = (next: RowSource[]) => {
        setRows(next);
        const layout = next.join('+');
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
        window.localStorage.setItem('subtitle_overlay_layout', layout);
        useTypographySettingsStore.setState({ subtitleOverlayLayout: layout as never });
    };

    useEffect(() => {
        const layout = rows.join('+');
        window.localStorage.setItem('subtitle_overlay_layout', layout);
        useTypographySettingsStore.setState({ subtitleOverlayLayout: layout as never });
    }, []);

    const setCount = (count: number) => {
        const next = rows.slice(0, count);
        while (next.length < count) next.push(count === 2 ? 'translation' : 'romanization');
        applyRows(next);
    };

    return (
        <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/60 p-4 backdrop-blur-xl" onClick={onClose}>
            <div
                data-testid="subtitle-settings-panel"
                className="lite-subtitle-settings flex h-[78vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-white/10 bg-zinc-900/95 shadow-2xl backdrop-blur-md"
                onClick={event => event.stopPropagation()}
            >
                <div className="flex shrink-0 items-center gap-2 border-b border-white/10 px-4 py-2.5">
                    <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/10 text-white/70"><Captions size={15} /></span>
                    <div className="min-w-0 flex-1">
                        <div className="text-sm font-semibold text-white">字幕设置</div>
                        <div className="truncate text-[11px] text-white/45">每一行都可自由选择内容</div>
                    </div>
                    <button type="button" onClick={onClose} aria-label="关闭字幕设置" className="rounded-lg p-1.5 text-white/65 hover:bg-white/10 hover:text-white"><X size={18} /></button>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 text-[12px] text-white/75">
                    <div className="rounded-xl border border-white/10 bg-white/[0.04]">
                        <div className="flex items-center justify-between border-b border-white/10 px-3 py-2.5">
                            <span>显示底部字幕</span>
                            <button
                                type="button"
                                aria-pressed={!overlayHidden}
                                onClick={() => useTypographySettingsStore.getState().handleToggleHidePlayerTranslationSubtitle(!overlayHidden)}
                                className={`h-5 w-9 rounded-full ${overlayHidden ? 'bg-white/20' : 'bg-white/80'}`}
                            ><span className={`block h-3.5 w-3.5 rounded-full bg-zinc-900 transition-transform ${overlayHidden ? 'translate-x-[3px]' : 'translate-x-[18px]'}`} /></button>
                        </div>
                        <div className="flex items-center justify-between border-b border-white/10 px-3 py-2.5">
                            <span>行数</span>
                            <div className="flex gap-1">
                                {[1, 2, 3].map(count => (
                                    <button key={count} type="button" onClick={() => setCount(count)} className={`rounded-md px-2.5 py-1 text-[11px] ${rows.length === count ? 'bg-white text-zinc-900' : 'bg-white/10 text-white/70'}`}>{count}</button>
                                ))}
                            </div>
                        </div>
                        {rows.map((source, index) => (
                            <div key={index} className="flex items-center justify-between border-b border-white/10 px-3 py-2.5 last:border-b-0">
                                <span className="text-white/55">{ROW_NAMES[index]}</span>
                                <select
                                    value={source}
                                    onChange={event => applyRows(rows.map((row, at) => at === index ? event.target.value as RowSource : row))}
                                    className="rounded-md bg-white/10 px-2 py-1 text-[11px] text-white"
                                >
                                    {(Object.keys(LABELS) as RowSource[]).map(key => <option key={key} value={key} className="text-black">{LABELS[key]}</option>)}
                                </select>
                            </div>
                        ))}
                    </div>

                    <div className="mt-3 space-y-3 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2">
                        <label className="block">
                            <div className="mb-1 flex justify-between"><span>透明度</span><span>{Math.round(opacity * 100)}%</span></div>
                            <input type="range" min={0.2} max={1} step={0.01} value={opacity} onChange={event => useTypographySettingsStore.getState().handleSetSubtitleOverlayOpacity(Number(event.target.value))} className="w-full accent-white" />
                        </label>
                        <label className="block">
                            <div className="mb-1 flex justify-between"><span>字号</span><span>{Math.round(fontScale * 100)}%</span></div>
                            <input type="range" min={0.85} max={1.4} step={0.01} value={fontScale} onChange={event => useTypographySettingsStore.getState().handleSetSubtitleFontScale(Number(event.target.value))} className="w-full accent-white" />
                        </label>
                        <div className="flex items-center justify-between"><span>字幕背景</span><button type="button" onClick={() => useTypographySettingsStore.getState().handleToggleSubtitleOverlayBackground(!background)} className={`h-5 w-9 rounded-full ${background ? 'bg-white/80' : 'bg-white/20'}`}><span className={`block h-3.5 w-3.5 rounded-full bg-zinc-900 ${background ? 'translate-x-[18px]' : 'translate-x-[3px]'}`} /></button></div>
                        <div className="flex items-center justify-between"><span>下一句模糊</span><button type="button" onClick={() => useTypographySettingsStore.getState().handleToggleSubtitleUpcomingLyricsBlur(!blur)} className={`h-5 w-9 rounded-full ${blur ? 'bg-white/80' : 'bg-white/20'}`}><span className={`block h-3.5 w-3.5 rounded-full bg-zinc-900 ${blur ? 'translate-x-[18px]' : 'translate-x-[3px]'}`} /></button></div>
                    </div>
                    <button type="button" onClick={onClose} className="mt-3 w-full rounded-xl bg-white/10 py-2 text-[12px] text-white/80">完成</button>
                </div>
            </div>
        </div>
    );
}
