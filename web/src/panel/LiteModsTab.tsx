import { useEffect, useMemo, useState } from 'react';
import { Boxes, RefreshCw } from 'lucide-react';
import { fetchModMarketCatalog, listMods, pickModZip, removeMod, type InstalledMod } from '../bridge';
import { getLiteModRegistrations, loadLiteMods } from '../app/liteMods';

type MarketMod = {
    id: string;
    name: string;
    version: string;
    author?: string | null;
    description?: string | null;
    category?: string | null;
    tags?: string[];
    hasMain?: boolean;
    page?: string;
    readmeUrl?: string | null;
};

const WANTED = new Set([
    'visualizer',
    'visualizer-mode',
    'lyrics-animation',
    'lyric-animation',
    'background',
    'backgrounds',
    'wallpaper',
    '歌词动画',
    '背景',
    '壁纸',
    '动画',
]);

const isWanted = (mod: MarketMod) => {
    // Node 入口模组一律不显示。
    if (mod.hasMain) return false;
    const tags = (mod.tags ?? []).map(tag => tag.trim().toLowerCase());
    const category = (mod.category ?? '').trim().toLowerCase();
    return tags.some(tag => WANTED.has(tag)) || WANTED.has(category);
};

/** 市场列表只显示不带 Node 入口、且注册歌词动画/背景类的模组。 */
export default function LiteModsTab() {
    const [mods, setMods] = useState<MarketMod[]>([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [installed, setInstalled] = useState<InstalledMod[]>([]);
    const [registrations, setRegistrations] = useState(getLiteModRegistrations());
    const [importing, setImporting] = useState(false);

    const load = () => {
        setLoading(true);
        setError('');
        window.setTimeout(() => {
            const answer = fetchModMarketCatalog();
            if (!answer.ok) {
                setError(answer.error || '市场读取失败');
                setLoading(false);
                return;
            }
            try {
                const parsed = JSON.parse(answer.body) as { mods?: MarketMod[] };
                setMods(Array.isArray(parsed.mods) ? parsed.mods : []);
            } catch {
                setError('市场数据格式错误');
            }
            setLoading(false);
        }, 0);
    };

    const refreshInstalled = async () => {
        setInstalled(listMods());
        await loadLiteMods(true);
        setRegistrations(getLiteModRegistrations());
    };

    useEffect(() => { void refreshInstalled(); load(); }, []);
    const visible = useMemo(() => mods.filter(isWanted), [mods]);

    return (
        <div className="px-1 pb-3">
            <div className="mb-3 flex items-center justify-between">
                <div>
                    <div className="flex items-center gap-2 text-[13px] font-semibold text-[color:var(--st-t1)]">
                        <Boxes size={15} /> 模组市场
                    </div>
                    <div className="text-[10px] text-[color:var(--st-t2)]">只显示背景与歌词动画模组，Node 入口模组已隐藏</div>
                </div>
                <button
                    type="button"
                    aria-label="刷新模组市场"
                    onClick={load}
                    className="grid h-8 w-8 place-items-center rounded-lg bg-[var(--st-fill)] text-[color:var(--st-t2)]"
                >
                    <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
                </button>
            </div>
            <div className="mb-3 rounded-xl border border-[var(--st-line)] bg-[var(--st-fill)] p-3">
                <div className="flex items-center justify-between gap-2">
                    <div className="text-[11px] font-medium text-[color:var(--st-t1)]">已安装（仅背景/歌词动画）</div>
                    <button
                        type="button"
                        disabled={importing}
                        onClick={async () => {
                            setImporting(true);
                            try {
                                await pickModZip();
                                await refreshInstalled();
                            } catch (reason) {
                                setError(reason instanceof Error ? reason.message : '导入失败');
                            } finally {
                                setImporting(false);
                            }
                        }}
                        className="rounded-lg bg-[var(--st-accent)] px-2.5 py-1 text-[10px] text-[color:var(--st-on-accent)] disabled:opacity-50"
                    >
                        {importing ? '导入中…' : '导入 zip'}
                    </button>
                </div>
                <div className="mt-2 space-y-1">
                    {installed.filter(mod => !mod.hasMain).length === 0 && (
                        <div className="text-[10px] text-[color:var(--st-t2)]">尚未安装兼容模组</div>
                    )}
                    {installed.filter(mod => !mod.hasMain).map(mod => (
                        <div key={mod.id} className="flex items-center justify-between gap-2 text-[10px] text-[color:var(--st-t2)]">
                            <span className="truncate">{mod.name} · v{mod.version}</span>
                            <button type="button" onClick={() => { removeMod(mod.id); void refreshInstalled(); }} className="shrink-0 text-red-300">移除</button>
                        </div>
                    ))}
                </div>
                <div className="mt-2 border-t border-[var(--st-line)] pt-2 text-[10px] text-[color:var(--st-t2)]">
                    沙箱注册：{registrations.length} 个（歌词动画 {registrations.filter(item => item.kind === 'visualizer').length} / 背景 {registrations.filter(item => item.kind === 'background').length}）
                </div>
            </div>
            {error && <div className="mb-2 rounded-lg bg-red-500/15 px-3 py-2 text-[11px] text-red-300">{error}</div>}
            {!loading && !error && visible.length === 0 && (
                <div className="rounded-xl bg-[var(--st-fill)] px-3 py-4 text-[11px] text-[color:var(--st-t2)]">
                    暂无兼容模组
                </div>
            )}
            <div className="space-y-2">
                {visible.map(mod => (
                    <div key={mod.id} className="rounded-xl border border-[var(--st-line)] bg-[var(--st-fill)] p-3">
                        <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                                <div className="truncate text-[12px] font-medium text-[color:var(--st-t1)]">{mod.name}</div>
                                <div className="truncate text-[10px] text-[color:var(--st-t2)]">
                                    {mod.author || mod.id} · v{mod.version}
                                </div>
                            </div>
                            <span className="shrink-0 rounded-full bg-[var(--st-fill2)] px-2 py-0.5 text-[9px] text-[color:var(--st-t2)]">
                                {mod.category || '模组'}
                            </span>
                        </div>
                        {mod.description && (
                            <div className="mt-1.5 line-clamp-2 text-[10px] leading-4 text-[color:var(--st-t2)]">
                                {mod.description}
                            </div>
                        )}
                    </div>
                ))}
            </div>
        </div>
    );
}
