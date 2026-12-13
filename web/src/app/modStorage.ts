import { modStorageAll, modStorageDelete, modStorageKeys, modStorageSet } from '../bridge';

// src/app/modStorage.ts
// 模组的 folium.storage：宿主侧持久化（原生写到 files/moddata/<modId>.json，单模组 1 MB 配额）。
// 之前这里是个「任何成员都返回 undefined」的空壳，模组写进去的东西一关就没了——
// 文字PV 的「全局特效 / 使用新增特效」这类勾选、以及每首歌的工程，全都没法记住。

export type ModStorage = {
    get(key: string): Promise<unknown>;
    set(key: string, value: unknown): Promise<void>;
    delete(key: string): Promise<void>;
    keys(): Promise<string[]>;
    has(key: string): Promise<boolean>;
    clear(): Promise<void>;
};

type Bag = Record<string, unknown>;

const cache = new Map<string, Bag>();

function readBag(modId: string): Bag {
    const hit = cache.get(modId);
    if (hit) return hit;
    let bag: Bag = {};
    try {
        const text = modStorageAll(modId);
        const parsed = text ? JSON.parse(text) : null;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) bag = parsed as Bag;
    } catch {
        bag = {};
    }
    cache.set(modId, bag);
    return bag;
}

export function createModStorage(modId: string): ModStorage {
    return {
        async get(key: string) {
            if (!key) return undefined;
            const bag = readBag(modId);
            return Object.prototype.hasOwnProperty.call(bag, key) ? bag[key] : undefined;
        },
        async set(key: string, value: unknown) {
            if (!key) return;
            const bag = readBag(modId);
            bag[key] = value;
            try {
                const ok = modStorageSet(modId, key, JSON.stringify(value ?? null));
                // 配额超了（原生返回 false）：保留内存副本，至少本次会话能读到
                if (!ok) console.warn('[mods] storage quota exceeded', modId, key);
            } catch (error) {
                console.warn('[mods] storage write failed', modId, error);
            }
        },
        async delete(key: string) {
            if (!key) return;
            const bag = readBag(modId);
            delete bag[key];
            try {
                modStorageDelete(modId, key);
            } catch {
                /* 老包没有这个方法 */
            }
        },
        async keys() {
            const bag = readBag(modId);
            try {
                const native = modStorageKeys(modId);
                const list = native ? (JSON.parse(native) as string[]) : [];
                if (Array.isArray(list) && list.length) return list;
            } catch {
                /* 退回内存里的键 */
            }
            return Object.keys(bag);
        },
        async has(key: string) {
            return typeof (await this.get(key)) !== 'undefined';
        },
        async clear() {
            cache.set(modId, {});
            try {
                const bag = readBag(modId);
                Object.keys(bag).forEach(key => void modStorageDelete(modId, key));
            } catch {
                /* ignore */
            }
        },
    };
}
