import { ListMusic } from 'lucide-react';
import type { LiteModel } from '../app/useLiteModel';
import { selectQueueItem } from '../bridge';

// src/panel/LiteQueueTab.tsx
// 播放队列页签：数据来自 Kotlin 的 PlaybackQueue，点歌交给原生逐格切换和落点校验。
export default function LiteQueueTab({ model }: { model: LiteModel }) {
    const entries = model.state.queue?.entries ?? [];
    return (
        <div className="flex min-h-0 flex-col gap-2 px-1 py-2">
            <div className="flex items-center gap-2 px-2 text-[11px] text-[color:var(--st-t2)]">
                <ListMusic size={14} />
                原生队列 · 共 {entries.length} 首
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
                {entries.map((entry, index) => {
                    const active = entry.key === model.song?.id;
                    return (
                        <button
                            key={`${entry.key}-${index}`}
                            type="button"
                            onClick={() => {
                                if (!active) selectQueueItem(entry.key);
                            }}
                            className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left ${active ? 'bg-[var(--st-fill)]' : 'hover:bg-[var(--st-fill)]'}`}
                        >
                            <span className="w-5 shrink-0 text-center text-[11px] text-[color:var(--st-t3)]">{index + 1}</span>
                            {entry.cover ? (
                                <img src={entry.cover} alt="" className="h-9 w-9 shrink-0 rounded-lg object-cover" />
                            ) : (
                                <span className="h-9 w-9 shrink-0 rounded-lg bg-[var(--st-fill2)]" />
                            )}
                            <span className="min-w-0 flex-1">
                                <span className="block truncate text-[12px] text-[color:var(--st-t1)]">{entry.title || '未知歌曲'}</span>
                                <span className="block truncate text-[10px] text-[color:var(--st-t3)]">{entry.artist}</span>
                            </span>
                            {active && <span className="shrink-0 text-[10px] text-[color:var(--st-t2)]">正在播放</span>}
                        </button>
                    );
                })}
                {entries.length === 0 && (
                    <div className="px-3 py-8 text-center text-[12px] text-[color:var(--st-t3)]">还没有记录到播放队列</div>
                )}
            </div>
            {model.state.queue?.error && (
                <div className="px-2 text-[11px] text-amber-500/80">{model.state.queue.error}</div>
            )}
        </div>
    );
}
