import { useEffect } from 'react';
import { getMonetBackgroundImage } from '@/services/monetBackgroundImage';
import { getMonetPortraitImage } from '@/services/monetPortraitImage';
import { getCustomCappellaAvatar } from '@/services/cappellaAvatarPack';
import { getCustomCappellaEmojiPack } from '@/services/cappellaEmojiPack';
import { useVisualizerAssetStore } from '@/stores/useVisualizerAssetStore';
import { createSafeObjectUrl } from '@/utils/blobGuards';
import {
    cappellaAssetUrl,
    cappellaAssets as nativeCappellaAssets,
    hasNativeCappellaAssets,
    videoAssetUrl,
} from '../bridge';
import { useVideoLayerSettingsStore } from '@/stores/useVideoLayerSettingsStore';
import { applyNativeFont, removeNativeFont, restoreNativeFont } from './nativeFont';

// src/app/useLiteAssets.ts
// Lite 没有原版 App 的 useAppPreferences，上传的莫奈背景 / 莫奈肖像默认会一直停在「加载中」，
// 于是三处上传按钮都是灰的。这里补上原版那几条初始化：读出 IndexedDB 里的图、把 loading 关掉，
// 再把 Blob 换成 object URL 交给可视化。上传动作本身仍在原版 store 里。

const { getState } = useVisualizerAssetStore;

export function useLiteAssets() {
    const storedMonetBackground = useVisualizerAssetStore(state => state.storedMonetBackgroundImage);
    const storedMonetPortrait = useVisualizerAssetStore(state => state.storedMonetPortraitImage);
    const storedCappellaAvatarPack = useVisualizerAssetStore(state => state.storedCappellaAvatarPack);
    const storedCappellaEmojiPack = useVisualizerAssetStore(state => state.storedCappellaEmojiPack);

    // 原版 App 会在启动时恢复上传的字体；现在字体由 Kotlin 私有目录统一管理。
    useEffect(() => {
        restoreNativeFont();
    }, []);

    useEffect(() => {
        (window as unknown as {
            __foliaAssetPushed?: (kind: string, raw: string) => void;
        }).__foliaAssetPushed = (kind, raw) => {
            let parsed: { path?: string; name?: string } = {};
            try {
                parsed = JSON.parse(raw) as { path?: string; name?: string };
            } catch {
                return;
            }
            if (kind === 'font') {
                if (parsed.path) applyNativeFont(parsed);
                else removeNativeFont();
            } else if (kind === 'video') {
                if (parsed.path) {
                    localStorage.setItem('lite_video_private_file', '1');
                    useVideoLayerSettingsStore.getState().setVideoLayerUrl(videoAssetUrl(parsed.path));
                } else {
                    localStorage.removeItem('lite_video_private_file');
                    useVideoLayerSettingsStore.getState().setVideoLayerUrl('');
                }
            } else if (kind === 'cappella') {
                const avatars = nativeCappellaAssets('avatars') ?? [];
                const emojis = nativeCappellaAssets('emoji') ?? [];
                getState().setCappellaCustomAvatarImages(
                    avatars.map(item => ({ id: item.path, name: item.name, url: cappellaAssetUrl(item.path) })),
                );
                getState().setCappellaCustomEmojiImages(
                    emojis.map(item => ({ id: item.path, name: item.name, url: cappellaAssetUrl(item.path) })),
                );
                getState().setStoredCappellaEmojiPack(
                    emojis.length
                        ? [{
                            id: 'native-emoji-pack',
                            name: '自定义表情包',
                            mimeType: 'image/png',
                            blob: new Blob([''], { type: 'image/png' }),
                        }]
                        : [],
                );
            }
        };
        return () => {
            delete (window as unknown as {
                __foliaAssetPushed?: (kind: string, raw: string) => void;
            }).__foliaAssetPushed;
        };
    }, []);

    useEffect(() => {
        let cancelled = false;

        const load = async () => {
            if (hasNativeCappellaAssets()) {
                const avatars = nativeCappellaAssets('avatars');
                if (!cancelled && avatars) {
                    getState().setCappellaCustomAvatarImages(
                        avatars.map(item => ({ id: item.path, name: item.name, url: cappellaAssetUrl(item.path) })),
                    );
                }
                const emojis = nativeCappellaAssets('emoji');
                if (!cancelled && emojis) {
                    getState().setCappellaCustomEmojiImages(
                        emojis.map(item => ({ id: item.path, name: item.name, url: cappellaAssetUrl(item.path) })),
                    );
                    // Folia 的「表情包来源=自定义」守卫只检查这个数组的长度。
                    getState().setStoredCappellaEmojiPack(
                        emojis.length
                            ? [{
                                id: 'native-emoji-pack',
                                name: '自定义表情包',
                                mimeType: 'image/png',
                                blob: new Blob([''], { type: 'image/png' }),
                            }]
                            : [],
                    );
                }
                if (!cancelled) {
                    getState().setIsLoadingCappellaCustomAvatarPack(false);
                    getState().setIsLoadingCappellaCustomEmojiPack(false);
                }
            }

            try {
                const background = await getMonetBackgroundImage();
                if (!cancelled) getState().setStoredMonetBackgroundImage(background);
            } catch (_) {
                // 读不出来就当作没有上传过，按钮仍然可用。
            } finally {
                if (!cancelled) getState().setIsLoadingMonetBackgroundImage(false);
            }

            try {
                const portrait = await getMonetPortraitImage();
                if (!cancelled) getState().setStoredMonetPortraitImage(portrait);
            } catch (_) {
                // 同上。
            } finally {
                if (!cancelled) getState().setIsLoadingMonetPortraitImage(false);
            }

            if (!hasNativeCappellaAssets()) {
                try {
                    const avatars = await getCustomCappellaAvatar();
                    if (!cancelled) getState().setStoredCappellaAvatarPack(avatars);
                } catch (_) {
                    // 没有自定义头像时仍然显示内置来源。
                } finally {
                    if (!cancelled) getState().setIsLoadingCappellaCustomAvatarPack(false);
                }

                try {
                    const emojis = await getCustomCappellaEmojiPack();
                    if (!cancelled) getState().setStoredCappellaEmojiPack(emojis);
                } catch (_) {
                    // 没有自定义表情包时仍然显示内置来源。
                } finally {
                    if (!cancelled) getState().setIsLoadingCappellaCustomEmojiPack(false);
                }
            }
        };

        void load();
        return () => {
            cancelled = true;
        };
    }, []);

    useEffect(() => {
        if (!storedMonetBackground?.blob) {
            getState().setMonetBackgroundImage(null);
            return;
        }
        const url = createSafeObjectUrl(storedMonetBackground.blob);
        if (!url) {
            getState().setMonetBackgroundImage(null);
            return;
        }
        getState().setMonetBackgroundImage({
            id: storedMonetBackground.id,
            name: storedMonetBackground.name,
            url,
        });
        return () => URL.revokeObjectURL(url);
    }, [storedMonetBackground]);

    useEffect(() => {
        if (hasNativeCappellaAssets()) return undefined;
        const images = storedCappellaAvatarPack.flatMap(image => {
            const url = createSafeObjectUrl(image.blob);
            return url ? [{ id: image.id, name: image.name, url }] : [];
        });
        getState().setCappellaCustomAvatarImages(images);
        return () => {
            images.forEach(image => URL.revokeObjectURL(image.url));
        };
    }, [storedCappellaAvatarPack]);

    useEffect(() => {
        if (hasNativeCappellaAssets()) return undefined;
        const images = storedCappellaEmojiPack.flatMap(image => {
            const url = createSafeObjectUrl(image.blob);
            return url ? [{ id: image.id, name: image.name, url }] : [];
        });
        getState().setCappellaCustomEmojiImages(images);
        return () => {
            images.forEach(image => URL.revokeObjectURL(image.url));
        };
    }, [storedCappellaEmojiPack]);

    useEffect(() => {
        if (!storedMonetPortrait?.blob) {
            getState().setMonetPortraitImage(null);
            return;
        }
        const url = createSafeObjectUrl(storedMonetPortrait.blob);
        if (!url) {
            getState().setMonetPortraitImage(null);
            return;
        }
        getState().setMonetPortraitImage({
            id: storedMonetPortrait.id,
            name: storedMonetPortrait.name,
            url,
        });
        return () => URL.revokeObjectURL(url);
    }, [storedMonetPortrait]);
}
