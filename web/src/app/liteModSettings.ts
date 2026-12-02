import { useSyncExternalStore } from 'react';

export type LiteModSettingField = {
    key: string;
    label?: string | Record<string, string>;
    type?: string;
    min?: number;
    max?: number;
    step?: number;
    defaultValue?: unknown;
    options?: Array<{ value: string | number; label?: string | Record<string, string> }>;
};

type Values = Record<string, unknown>;

const STORAGE_KEY = 'lite_mod_settings_v1';
const values = new Map<string, Values>();
const listeners = new Set<() => void>();
let snapshot = new Map<string, Values>();
let loaded = false;

const text = (value: unknown, fallback: string): string => {
    if (typeof value === 'string') return value;
    if (value && typeof value === 'object') {
        const record = value as Record<string, unknown>;
        return String(record['zh-CN'] ?? record.en ?? fallback);
    }
    return fallback;
};

const load = () => {
    if (loaded) return;
    loaded = true;
    try {
        const raw = window.localStorage.getItem(STORAGE_KEY);
        if (!raw) return;
        const parsed = JSON.parse(raw) as Record<string, Values>;
        Object.entries(parsed).forEach(([mode, entry]) => values.set(mode, entry));
        snapshot = new Map(values);
    } catch {
        // ignore
    }
};

const persist = () => {
    const record: Record<string, Values> = {};
    values.forEach((entry, mode) => { record[mode] = entry; });
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(record));
};

const defaults = (fields: LiteModSettingField[]): Values => Object.fromEntries(
    fields.map(field => [field.key, field.defaultValue ?? (field.type === 'boolean' ? false : field.type === 'number' ? (field.min ?? 0) : '')]),
);

export const getLiteModValues = (mode: string, fields: LiteModSettingField[]): Values => {
    load();
    const stored = values.get(mode);
    // 旧版本/手写存储可能只有改过的那几项：每次都把 schema 默认值垫在下面。
    return stored ? { ...defaults(fields), ...stored } : defaults(fields);
};

export const setLiteModValue = (mode: string, fields: LiteModSettingField[], key: string, value: unknown) => {
    load();
    const next = { ...getLiteModValues(mode, fields), [key]: value };
    values.set(mode, next);
    snapshot = new Map(values);
    persist();
    listeners.forEach(listener => listener());
};

export const useLiteModValues = (mode: string, fields: LiteModSettingField[]): Values => {
    load();
    const current = useSyncExternalStore(
        listener => { listeners.add(listener); return () => listeners.delete(listener); },
        () => snapshot,
        () => snapshot,
    );
    const stored = current.get(mode);
    return stored ? { ...defaults(fields), ...stored } : defaults(fields);
};

/** A mounted mod's stage follows the settings panel: every saved value calls it. */
export const subscribeLiteModSettings = (listener: () => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
};

export const liteModFieldLabel = text;

/**
 * 另一个 WebView（主界面）改了模组设置后，原生广播到这里：重读 localStorage 并通知所有挂载中的模组。
 * 只改 localStorage 不会触发别的 WebView 的 storage 事件（Android WebView 不可靠），所以要显式刷新。
 */
export const reloadLiteModSettings = () => {
    loaded = false;
    values.clear();
    snapshot = new Map();
    load();
    snapshot = new Map(values);
    listeners.forEach(listener => listener());
};
