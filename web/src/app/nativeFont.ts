import { fontAssetUrl, nativeFontAsset, type NativeFontAsset } from '../bridge';
import { useTypographySettingsStore } from '@/stores/useTypographySettingsStore';

const STYLE_ID = 'lite-native-font-face';
const ACTIVE_KEY = 'lite_native_font_active';

export function applyNativeFont(asset: NativeFontAsset): boolean {
    if (!asset.path) return false;
    let style = document.getElementById(STYLE_ID) as HTMLStyleElement | null;
    if (!style) {
        style = document.createElement('style');
        style.id = STYLE_ID;
        document.head.appendChild(style);
    }
    style.textContent = `@font-face { font-family: 'FoliaLiteNativeFont'; src: url('${fontAssetUrl(asset.path)}'); font-display: swap; }`;
    useTypographySettingsStore.getState().handleSetLyricsCustomFont({
        source: 'system',
        family: 'FoliaLiteNativeFont',
        label: asset.name || '自定义字体',
    });
    localStorage.setItem(ACTIVE_KEY, '1');
    return true;
}

export function removeNativeFont() {
    document.getElementById(STYLE_ID)?.remove();
    useTypographySettingsStore.getState().handleSetLyricsCustomFont(null);
    localStorage.removeItem(ACTIVE_KEY);
}

export function restoreNativeFont() {
    if (localStorage.getItem(ACTIVE_KEY) !== '1') return;
    const asset = nativeFontAsset();
    if (asset) applyNativeFont(asset);
    else localStorage.removeItem(ACTIVE_KEY);
}
