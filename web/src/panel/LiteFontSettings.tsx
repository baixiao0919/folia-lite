import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Type, Upload, X } from 'lucide-react';
import { useTypographySettingsStore } from '@/stores/useTypographySettingsStore';
import type { Theme } from '@/types';

type Props = {
    onClose: () => void;
};

const STYLES: { value: Theme['fontStyle']; label: string }[] = [
    { value: 'sans', label: '无衬线' },
    { value: 'serif', label: '衬线' },
    { value: 'mono', label: '等宽' },
];

// 原版歌词字体的精简入口：内置字体样式 + 上传自定义字体文件。
export default function LiteFontSettings({ onClose }: Props) {
    const fontStyle = useTypographySettingsStore(state => state.lyricsFontStyle);
    const customFont = useTypographySettingsStore(state => state.lyricsCustomFont);
    const setFontStyle = useTypographySettingsStore(state => state.handleSetLyricsFontStyle);
    const setCustomFont = useTypographySettingsStore(state => state.handleSetLyricsCustomFont);
    const uploadFont = useTypographySettingsStore(state => state.handleUploadLyricsCustomFont);
    const [error, setError] = useState('');
    const [uploading, setUploading] = useState(false);
    const inputRef = useRef<HTMLInputElement>(null);

    const chooseStyle = (style: Theme['fontStyle']) => {
        setCustomFont(null);
        setFontStyle(style);
        onClose();
    };

    const onFile = async (file: File | undefined) => {
        if (!file) return;
        setUploading(true);
        setError('');
        const result = await uploadFont(file);
        setUploading(false);
        if (result.ok) onClose();
        else setError(result.error ?? '字体加载失败');
    };

    return createPortal(
        <div className="fixed inset-0 z-[240] flex items-center justify-center bg-black/50 px-5" onClick={onClose}>
            <div
                className="w-full max-w-[340px] rounded-2xl border border-white/10 bg-[#17171a] p-5 text-white shadow-2xl"
                onClick={event => event.stopPropagation()}
            >
                <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-[15px] font-semibold"><Type size={16} />歌词字体</div>
                    <button type="button" aria-label="关闭" onClick={onClose} className="rounded-lg p-1 text-white/45 hover:bg-white/10">
                        <X size={16} />
                    </button>
                </div>

                <div className="mt-4 grid grid-cols-3 gap-2">
                    {STYLES.map(style => (
                        <button
                            key={style.value}
                            type="button"
                            onClick={() => chooseStyle(style.value)}
                            className={`h-16 rounded-xl border text-[12px] ${
                                !customFont && fontStyle === style.value
                                    ? 'border-white/40 bg-white/15'
                                    : 'border-white/10 bg-white/5'
                            }`}
                            style={{
                                fontFamily: style.value === 'serif' ? 'serif' : style.value === 'mono' ? 'monospace' : 'sans-serif',
                            }}
                        >
                            Aa 字体
                            <span className="mt-1 block text-[10px] text-white/45">{style.label}</span>
                        </button>
                    ))}
                </div>

                <button
                    type="button"
                    onClick={() => inputRef.current?.click()}
                    className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-white text-[13px] font-medium text-black disabled:opacity-50"
                    disabled={uploading}
                >
                    <Upload size={15} />
                    {uploading ? '正在加载字体…' : '上传自定义字体'}
                </button>
                <input
                    ref={inputRef}
                    type="file"
                    accept=".ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2"
                    className="hidden"
                    onChange={event => {
                        void onFile(event.target.files?.[0]);
                        event.target.value = '';
                    }}
                />
                {customFont && (
                    <div className="mt-2 flex items-center justify-between rounded-xl bg-white/5 px-3 py-2 text-[11px] text-white/70">
                        <span className="truncate">当前：{customFont.label || customFont.family}</span>
                        <button type="button" onClick={() => setCustomFont(null)} className="ml-2 shrink-0 text-white/45 hover:text-white">清除</button>
                    </div>
                )}
                {error && <div className="mt-2 rounded-lg bg-red-500/15 px-3 py-2 text-[11px] text-red-300">{error}</div>}
                <p className="mt-3 text-[10px] leading-4 text-white/35">自定义字体只用于歌词舞台，切换后悬浮窗会自动重新加载。</p>
            </div>
        </div>,
        document.body,
    );
}
