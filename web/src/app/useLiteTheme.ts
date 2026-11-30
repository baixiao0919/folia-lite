import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_THEME } from '@/services/baseThemes';
import { saveToCache } from '@/services/db';
import {
    FALLBACK_AI_DUAL_THEME,
    sanitizeDualTheme,
} from '@/services/themeSanitizer';
import {
    getCachedThemeStateForSong,
    getLastDualTheme,
} from '@/services/themeCache';
import {
    applyStoredAnimationIntensityToDualTheme,
    readStoredThemeAutoGenerateEnabled,
    readStoredThemeAutoSwitchEnabled,
    readStoredThemeGenerationSource,
    saveStoredLastAppliedThemePointer,
    saveStoredThemeAutoGenerateEnabled,
    saveStoredThemeAutoSwitchEnabled,
    saveStoredThemeGenerationSource,
    type ThemeGenerationSource,
} from '@/services/themePreferences';
import { useThemeQuickEditorStore } from '@/stores/useThemeQuickEditorStore';
import { useTypographySettingsStore } from '@/stores/useTypographySettingsStore';
import { getPlaybackSongKey } from '@/utils/appPlaybackGuards';
import type { DualTheme, SongResult, Theme, ThemeMode } from '@/types';
import { reloadOverlay } from '../bridge';

const ACTIVE_THEME_KEY = 'folia_lite_active_theme_v1';
const CUSTOM_DUAL_THEME_KEY = 'custom_dual_theme';

type ActiveTheme = { dual: DualTheme; mode: ThemeMode; songKey?: string | null };

const readActiveTheme = (): ActiveTheme | null => {
    try {
        const raw = localStorage.getItem(ACTIVE_THEME_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Partial<ActiveTheme>;
        if (!parsed.dual) return null;
        const mode: ThemeMode = parsed.mode === 'custom' || parsed.mode === 'ai' ? parsed.mode : 'default';
        return { dual: sanitizeDualTheme(parsed.dual), mode, songKey: parsed.songKey ?? null };
    } catch {
        return null;
    }
};

const readCustomTheme = (): DualTheme | null => {
    try {
        const raw = localStorage.getItem(CUSTOM_DUAL_THEME_KEY);
        return raw ? sanitizeDualTheme(JSON.parse(raw) as DualTheme) : null;
    } catch {
        return null;
    }
};

export type LiteThemeController = ReturnType<typeof useLiteTheme>;

/**
 * Lite 的主题控制器：AI/custom 主题应用、按歌曲缓存、以及给悬浮窗用的同步缓存。
 * 没有主题时不引入半套颜色，而是继续使用最后一次缓存的主题/default，保证主界面和悬浮窗完全一致。
 */
export function useLiteTheme(song: SongResult | null, coverUrl: string | null) {
    const initial = useMemo(readActiveTheme, []);
    const [dualTheme, setDualTheme] = useState<DualTheme | null>(initial?.dual ?? null);
    const [mode, setMode] = useState<ThemeMode>(initial?.mode ?? 'default');
    const [customTheme, setCustomTheme] = useState<DualTheme | null>(readCustomTheme);
    const [cachedName, setCachedName] = useState(initial?.dual?.dark.name ?? '');
    const [autoSwitchEnabled, setAutoSwitchEnabled] = useState(readStoredThemeAutoSwitchEnabled);
    const [autoGenerateEnabled, setAutoGenerateEnabled] = useState(readStoredThemeAutoGenerateEnabled);
    const [generationSource, setGenerationSource] = useState<ThemeGenerationSource>(readStoredThemeGenerationSource);
    const requestRef = useRef(0);

    const songKey = song ? getPlaybackSongKey(song) : null;
    const lyricsFontStyle = useTypographySettingsStore(state => state.lyricsFontStyle);
    const lyricsCustomFont = useTypographySettingsStore(state => state.lyricsCustomFont);
    const lyricsFontFallbackFamilies = useTypographySettingsStore(state => state.lyricsFontFallbackFamilies);

    const persist = useCallback((theme: DualTheme, nextMode: ThemeMode, key?: string | null) => {
        const normalized = applyStoredAnimationIntensityToDualTheme(sanitizeDualTheme(theme));
        setDualTheme(normalized);
        setMode(nextMode);
        setCachedName(normalized.dark.name || '自定义主题');
        try {
            localStorage.setItem(ACTIVE_THEME_KEY, JSON.stringify({
                dual: normalized,
                mode: nextMode,
                songKey: key ?? null,
            }));
        } catch {
            // localStorage 被禁用时仍保留本次运行内的主题。
        }
        void saveToCache('last_dual_theme', normalized).catch(() => {});
        if (key) void saveToCache(`dual_theme_${key}`, normalized).catch(() => {});
        saveStoredLastAppliedThemePointer(nextMode);
        // 主界面改主题后让悬浮窗重新读同一份缓存；悬浮窗自己没有这个方法，安全忽略。
        reloadOverlay();
    }, []);

    // 启动时没有活动主题就从上一次缓存恢复；主界面/悬浮窗共用同一份 IndexedDB。
    useEffect(() => {
        if (initial?.dual) return;
        let alive = true;
        void getLastDualTheme().then(theme => {
            if (!alive || !theme || readActiveTheme()?.dual) return;
            const normalized = applyStoredAnimationIntensityToDualTheme(sanitizeDualTheme(theme));
            setDualTheme(normalized);
            setCachedName(normalized.dark.name || '上次使用的主题');
        }).catch(() => {});
        return () => {
            alive = false;
        };
    }, [initial?.dual]);

    // 自动切换：当前歌曲有缓存就恢复；没有缓存时保留最后一次主题，不把界面清成默认色。
    useEffect(() => {
        if (!songKey || !autoSwitchEnabled) return undefined;
        const token = ++requestRef.current;
        void getCachedThemeStateForSong(song).then(cached => {
            if (token !== requestRef.current) return;
            if (cached.kind === 'dual') {
                persist(cached.theme, 'ai', String(songKey));
            } else if (cached.kind === 'legacy') {
                persist({ light: cached.theme, dark: cached.theme }, 'ai', String(songKey));
            }
        }).catch(() => {});
        return () => {
            requestRef.current++;
        };
    }, [autoSwitchEnabled, persist, songKey]);

    const theme = useMemo<Theme>(() => {
        const base = dualTheme?.dark ?? DEFAULT_THEME;
        return {
            ...base,
            fontStyle: lyricsFontStyle,
            fontFamily: lyricsCustomFont?.family ?? base.fontFamily,
            fontFamilyStack: lyricsFontFallbackFamilies.length
                ? lyricsFontFallbackFamilies
                : base.fontFamilyStack,
        };
    }, [dualTheme, lyricsCustomFont?.family, lyricsFontFallbackFamilies, lyricsFontStyle]);

    const openEditor = useCallback(() => {
        useThemeQuickEditorStore.getState().setContext({
            aiTheme: dualTheme,
            customTheme,
            bgMode: mode,
            coverUrl,
            song,
            songKey,
            isDaylight: false,
            promptSourceText: null,
            isPureMusic: false,
            songTitle: song?.title,
        });
        useThemeQuickEditorStore.getState().openEditor('ai');
    }, [coverUrl, customTheme, dualTheme, mode, song, songKey]);

    const saveAiTheme = useCallback((next: DualTheme, editedSong: SongResult | null, editedKey: string | number | null) => {
        const key = editedKey != null ? String(editedKey) : (editedSong ? String(getPlaybackSongKey(editedSong)) : songKey);
        persist(next, 'ai', key);
    }, [persist, songKey]);

    const saveCustomTheme = useCallback((next: DualTheme) => {
        const normalized = sanitizeDualTheme(next);
        setCustomTheme(normalized);
        try {
            localStorage.setItem(CUSTOM_DUAL_THEME_KEY, JSON.stringify(normalized));
        } catch {
            // ignore
        }
        persist(normalized, 'custom', songKey ? String(songKey) : null);
    }, [persist, songKey]);

    const changeAutoSwitch = useCallback((enabled: boolean) => {
        setAutoSwitchEnabled(enabled);
        saveStoredThemeAutoSwitchEnabled(enabled);
    }, []);

    const changeAutoGenerate = useCallback((enabled: boolean) => {
        setAutoGenerateEnabled(enabled);
        saveStoredThemeAutoGenerateEnabled(enabled);
    }, []);

    const changeGenerationSource = useCallback((source: ThemeGenerationSource) => {
        setGenerationSource(source);
        saveStoredThemeGenerationSource(source);
    }, []);

    return {
        theme,
        dualTheme: dualTheme ?? FALLBACK_AI_DUAL_THEME,
        hasTheme: Boolean(dualTheme),
        mode,
        customTheme,
        cachedName,
        autoSwitchEnabled,
        autoGenerateEnabled,
        generationSource,
        openEditor,
        saveAiTheme,
        saveCustomTheme,
        changeAutoSwitch,
        changeAutoGenerate,
        changeGenerationSource,
    };
}
