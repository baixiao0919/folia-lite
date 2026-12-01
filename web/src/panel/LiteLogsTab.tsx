import { useEffect, useState } from 'react';
import { RefreshCw, Trash2 } from 'lucide-react';
import { clearLogs, copyText, readLogs } from '../bridge';

/** 原生内存日志：歌词搜索触发者、结果数、回源/失败原因。 */
export default function LiteLogsTab() {
    const [lines, setLines] = useState<string[]>([]);

    const refresh = () => setLines(readLogs());

    useEffect(() => {
        refresh();
        const timer = window.setInterval(refresh, 1200);
        return () => window.clearInterval(timer);
    }, []);

    return (
        <div className="px-1 pb-3">
            <div className="mb-2 flex items-center justify-between">
                <div>
                    <div className="text-[13px] font-semibold text-[color:var(--st-t1)]">运行日志</div>
                    <div className="text-[10px] text-[color:var(--st-t2)]">最近 {lines.length} 条，含歌词匹配触发来源</div>
                </div>
                <div className="flex gap-2">
                    <button
                        type="button"
                        aria-label="刷新日志"
                        onClick={refresh}
                        className="grid h-8 w-8 place-items-center rounded-lg bg-[var(--st-fill)] text-[color:var(--st-t2)]"
                    >
                        <RefreshCw size={14} />
                    </button>
                    <button
                        type="button"
                        aria-label="复制日志"
                        onClick={() => copyText(lines.join('\n'))}
                        className="rounded-lg bg-[var(--st-fill)] px-2 text-[10px] text-[color:var(--st-t2)]"
                    >
                        复制
                    </button>
                    <button
                        type="button"
                        aria-label="清空日志"
                        onClick={() => {
                            clearLogs();
                            setLines([]);
                        }}
                        className="grid h-8 w-8 place-items-center rounded-lg bg-[var(--st-fill)] text-[color:var(--st-t2)]"
                    >
                        <Trash2 size={14} />
                    </button>
                </div>
            </div>
            <pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap break-all rounded-xl bg-black/25 p-3 font-mono text-[9px] leading-4 text-[color:var(--st-t2)]">
                {lines.length ? lines.join('\n') : '暂无日志'}
            </pre>
        </div>
    );
}
