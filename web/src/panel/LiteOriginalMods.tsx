import { useEffect } from 'react';
import ModsWindow from '@/mods/market/ModsWindow';
import { loadLiteMods } from '../app/liteMods';
import { fetchModMarketCatalog, fetchModMarketReadme, installMarketMod, listMods, modsPath, openModsFolder, removeMod, setModEnabled } from '../bridge';

/** 用原版 ModsWindow + 一个只覆盖本页生命周期的 electron.mods 桥。 */
const runtime = (mods: ReturnType<typeof listMods>) => mods.map(mod => ({
    id: mod.id,
    name: mod.name,
    version: mod.version || null,
    author: mod.author || null,
    description: mod.description || null,
    permissions: [],
    status: 'ready',
    error: null,
    enabled: mod.enabled !== false,
    trustStale: false,
    signature: { status: 'unsigned', keyId: null, keyLabel: null, signedAt: null },
    devSource: false,
    experimental: [],
    embedOrigins: [],
    folia: null,
    hasMain: false,
    clientUrl: null,
    tier: 'user',
}));

const payload = () => {
    const mods = runtime(listMods());
    return { mods, ffmpeg: { available: false, path: null, version: null, candidates: [] }, directories: [modsPath()], startSkipped: false };
};

const api = {
    listMods: async () => payload(),
    setModEnabled: async (id: string, enabled: boolean) => {
        setModEnabled(id, enabled);
        await loadLiteMods(true);
        return { ok: true, mods: payload().mods };
    },
    uninstallMod: async (id: string) => {
        removeMod(id);
        return { ok: true, mods: payload().mods };
    },
    openModsDirectory: async () => {
        openModsFolder();
        return { ok: true, directory: modsPath() };
    },
    getMarketCatalog: async () => {
        const answer = fetchModMarketCatalog();
        if (!answer.ok) return { ok: false, error: answer.error || 'market-error' };
        try {
            return { ok: true, catalog: JSON.parse(answer.body) };
        } catch {
            return { ok: false, error: 'market-format' };
        }
    },
    getMarketReadme: async (url: string) => {
        const answer = fetchModMarketReadme(url);
        return answer.ok ? { ok: true, text: answer.body } : { ok: false, error: answer.error || 'readme-error' };
    },
    installFromMarket: async (id: string) => {
        const answer = fetchModMarketCatalog();
        if (!answer.ok) return { ok: false, error: answer.error || 'market-error' };
        const catalog = JSON.parse(answer.body) as { mods?: Array<{ id: string; download?: { url: string; sha256: string } }> };
        const entry = catalog.mods?.find(item => item.id === id);
        if (!entry?.download) return { ok: false, error: '该模组没有下载地址' };
        const result = await installMarketMod(entry.download.url, entry.download.sha256);
        return { ...result, mods: payload().mods };
    },
    getModStorageUsage: async () => ({ ok: false }),
    clearModCache: async () => ({ ok: false }),
    getFfmpegStatus: async () => ({ available: false, path: null, version: null, candidates: [] }),
    subscribeModsState: () => () => {},
    subscribeModLogs: () => () => {},
    subscribeExportProgress: () => () => {},
    subscribeMarketProgress: () => () => {},
};

type Props = { theme: unknown; onClose: () => void };

export default function LiteOriginalMods({ theme, onClose }: Props) {
    const previous = (window as unknown as { electron?: unknown }).electron;
    (window as unknown as { electron: unknown }).electron = { ...(previous as object | undefined), mods: api };
    useEffect(() => () => {
        (window as unknown as { electron: unknown }).electron = previous;
    }, [previous]);
    return (
        <div className="fixed inset-0 z-[400] flex items-center justify-center bg-black/50 p-2">
            <ModsWindow isDaylight={false} theme={theme as never} onClose={onClose} />
        </div>
    );
}
