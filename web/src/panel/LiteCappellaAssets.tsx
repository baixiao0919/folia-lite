import { useEffect, useState } from 'react';
import { ImagePlus, Trash2 } from 'lucide-react';
import { Toggle } from '@/components/modal/settings/kit/Toggle';
import { Segmented } from '@/components/modal/settings/kit';
import type { CappellaAvatarSource } from '@/types';
import { useVisualizerAssetStore } from '@/stores/useVisualizerAssetStore';
import { useVisualizerSettingsStore } from '@/stores/useVisualizerSettingsStore';
import { useVisualizerTunings } from '@/components/visualizer/useVisualizerTunings';
import {
    cappellaAssetUrl,
    cappellaAssets,
    clearCappellaAssets,
    hasNativeCappellaAssets,
    pickCappellaImages,
    type CappellaAsset,
} from '../bridge';

const SLOTS = 5;

/** Folia 的 tuning 守卫只看 stored pack 的数量；原生文件不经过 IndexedDB，用这个占位让它承认已有表情包。 */
function nativeEmojiSentinel() {
    return [{
        id: 'native-emoji-pack',
        name: '自定义表情包',
        mimeType: 'image/png',
        blob: new Blob([''], { type: 'image/png' }),
    }];
}

function toImages(items: CappellaAsset[]) {
    return items.map(item => ({
        id: item.path,
        name: item.name,
        url: cappellaAssetUrl(item.path),
    }));
}

function Preview({ images, round }: { images: { id: string; name: string; url: string }[]; round?: boolean }) {
    return (
        <div className="grid grid-cols-5 gap-2">
            {Array.from({ length: SLOTS }, (_, index) => {
                const image = images[index];
                return (
                    <div
                        key={image?.id ?? `empty-${index}`}
                        className={`grid aspect-square place-items-center overflow-hidden bg-[var(--st-fill)] text-[11px] text-[color:var(--st-t3)] ${round ? 'rounded-full' : 'rounded-lg'}`}
                    >
                        {image ? <img src={image.url} alt={image.name} className={`h-full w-full ${round ? 'object-cover' : 'object-contain'}`} /> : index + 1}
                    </div>
                );
            })}
        </div>
    );
}

/** 群唱的自定义头像/表情包：原生选择图片并复制到 filesDir/cappella，再通过 /user/ 提供给两个 WebView。 */
export default function LiteCappellaAssets() {
    const avatarImages = useVisualizerAssetStore(state => state.cappellaCustomAvatarImages);
    const emojiImages = useVisualizerAssetStore(state => state.cappellaCustomEmojiImages);
    const setAvatarImages = useVisualizerAssetStore(state => state.setCappellaCustomAvatarImages);
    const setEmojiImages = useVisualizerAssetStore(state => state.setCappellaCustomEmojiImages);
    const setStoredEmojiPack = useVisualizerAssetStore(state => state.setStoredCappellaEmojiPack);
    const tuning = useVisualizerTunings().cappella;
    const setTuning = useVisualizerSettingsStore(state => state.handleSetCappellaTuning);
    const [message, setMessage] = useState('');
    const [busy, setBusy] = useState<'avatars' | 'emoji' | null>(null);

    const refresh = (kind: 'avatars' | 'emoji', items?: CappellaAsset[]) => {
        const next = items ?? cappellaAssets(kind) ?? [];
        const images = toImages(next);
        if (kind === 'avatars') setAvatarImages(images);
        else {
            setEmojiImages(images);
            // 同步给 tuning 守卫；原生路径没有 IndexedDB 记录。
            setStoredEmojiPack(images.length ? nativeEmojiSentinel() : []);
        }
    };

    useEffect(() => {
        if (!hasNativeCappellaAssets()) return;
        refresh('avatars');
        refresh('emoji');
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const upload = async (kind: 'avatars' | 'emoji') => {
        setBusy(kind);
        setMessage('');
        try {
            const items = await pickCappellaImages(kind);
            refresh(kind, items);
            if (items.length) {
                setTuning(kind === 'avatars' ? { avatarSource: 'custom' } : { emojiPackSource: 'custom' });
            }
            setMessage(items.length ? `已添加 ${items.length} 张图片` : '没有选择图片');
        } catch (error) {
            setMessage(error instanceof Error ? error.message : '图片选择失败');
        } finally {
            setBusy(null);
        }
    };

    const clear = (kind: 'avatars' | 'emoji') => {
        clearCappellaAssets(kind);
        refresh(kind, []);
        setTuning(kind === 'avatars' ? { avatarSource: 'builtin' } : { emojiPackSource: 'builtin' });
        setMessage('已清空');
    };

    if (!hasNativeCappellaAssets()) {
        return <div className="py-2 text-[11px] text-[color:var(--st-t2)]">当前版本不支持原生图片选择。</div>;
    }

    return (
        <div className="space-y-4 py-2">
            <div>
                <div className="mb-1.5 text-[12px] font-medium text-[color:var(--st-t1)]">头像来源</div>
                <Segmented
                    value={tuning.avatarSource}
                    options={[
                        { value: 'cover', label: '封面' },
                        { value: 'builtin', label: '内置头像' },
                        { value: 'color', label: '色块' },
                        { value: 'custom', label: '自定义', disabled: avatarImages.length === 0 },
                    ]}
                    onChange={value => setTuning({ avatarSource: value as CappellaAvatarSource })}
                />
                <div className="mt-2 text-[11px] text-[color:var(--st-t2)]">
                    {avatarImages.length ? `已上传 ${avatarImages.length}` : '还没有自定义头像'}
                </div>
                <div className="mt-2"><Preview images={avatarImages} round /></div>
                <div className="mt-2 flex gap-2">
                    <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => void upload('avatars')}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--st-fill)] px-3 text-[11px] text-[color:var(--st-t1)] disabled:opacity-50"
                    >
                        <ImagePlus size={13} />{busy === 'avatars' ? '导入中…' : '上传自定义头像'}
                    </button>
                    <button
                        type="button"
                        disabled={!avatarImages.length}
                        onClick={() => clear('avatars')}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[11px] text-[color:var(--st-t2)] disabled:opacity-40"
                    >
                        <Trash2 size={13} />清空
                    </button>
                </div>
            </div>

            <div>
                <div className="flex items-center justify-between">
                    <div className="text-[12px] font-medium text-[color:var(--st-t1)]">显示表情包</div>
                    <Toggle
                        checked={tuning.showEmoMessages}
                        onChange={showEmoMessages => setTuning({ showEmoMessages })}
                    />
                </div>
                <div className="mt-1.5 text-[12px] font-medium text-[color:var(--st-t1)]">表情包来源</div>
                <Segmented
                    value={tuning.emojiPackSource}
                    options={[
                        { value: 'builtin', label: '内置' },
                        { value: 'custom', label: '自定义', disabled: emojiImages.length === 0 },
                    ]}
                    onChange={value => setTuning({ emojiPackSource: value === 'custom' ? 'custom' : 'builtin' })}
                />
                <div className="mt-2 text-[11px] text-[color:var(--st-t2)]">
                    {emojiImages.length ? `已上传 ${emojiImages.length}` : '还没有自定义表情包'}
                </div>
                <div className="mt-2"><Preview images={emojiImages} /></div>
                <div className="mt-2 flex gap-2">
                    <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => void upload('emoji')}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--st-fill)] px-3 text-[11px] text-[color:var(--st-t1)] disabled:opacity-50"
                    >
                        <ImagePlus size={13} />{busy === 'emoji' ? '导入中…' : '上传自定义表情包'}
                    </button>
                    <button
                        type="button"
                        disabled={!emojiImages.length}
                        onClick={() => clear('emoji')}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[11px] text-[color:var(--st-t2)] disabled:opacity-40"
                    >
                        <Trash2 size={13} />清空
                    </button>
                </div>
            </div>

            {message && <div className="text-[10px] text-[color:var(--st-t2)]">{message}</div>}
            <div className="text-[10px] leading-4 text-[color:var(--st-t3)]">
                图片会复制到应用私有目录，播放页和悬浮窗共用；重启后仍然保留。
            </div>
        </div>
    );
}
