import { useSyncExternalStore } from 'react';
import { audioBands, audioPower } from '@/stores/motionSignals';
import {
    requestMicrophonePermission,
    setSpectrum as bridgeSetSpectrum,
    startSystemAudio,
    stopSystemAudio,
} from '../bridge';

// src/app/spectrum.ts
// Lite 的频谱源。原版是直接分析 Web 播放器的 AnalyserNode；Lite 的歌由原生播放，
// 所以这里提供四种替代源，并把结果写进原版的 motionSignals，内置样式和模组读同一份。

export type SpectrumSource = 'file' | 'mic' | 'system' | 'random';

export type SpectrumSettings = {
    enabled: boolean;
    source: SpectrumSource;
    fileName: string;
};

export type SpectrumState = 'off' | 'starting' | 'running' | 'error';

type Snapshot = {
    settings: SpectrumSettings;
    state: SpectrumState;
    message: string;
};

const STORAGE_KEY = 'lite_spectrum_settings_v1';
const FILE_DB = 'folia_lite_spectrum';
const FILE_STORE = 'files';
const params = new URLSearchParams(window.location.search);
const isMainPage = params.get('mode') !== 'overlay'
    && params.get('lock') !== '1'
    && params.get('page') !== 'remote';
// 悬浮窗也可以自己分析文件/麦克风/随机；系统音频由主界面或原生服务广播，避免重复申请投屏。
const canCapture = params.get('lock') !== '1' && params.get('page') !== 'remote';

const readSettings = (): SpectrumSettings => {
    try {
        const raw = window.localStorage.getItem(STORAGE_KEY);
        if (raw) {
            const parsed = JSON.parse(raw) as Partial<SpectrumSettings>;
            const source = parsed.source;
            return {
                enabled: Boolean(parsed.enabled),
                source: source === 'mic' || source === 'system' || source === 'random' ? source : 'file',
                fileName: typeof parsed.fileName === 'string' ? parsed.fileName : '',
            };
        }
    } catch {
        // ignore
    }
    return { enabled: false, source: 'random', fileName: '' };
};

let settings = readSettings();
let state: SpectrumState = settings.enabled ? 'starting' : 'off';
let message = settings.enabled ? '正在启动…' : '';
let lastPushAt = 0;
const listeners = new Set<() => void>();
let snapshot: Snapshot = { settings, state, message };

const emit = () => {
    snapshot = { settings, state, message };
    listeners.forEach(listener => listener());
};

const persist = () => {
    try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch {
        // ignore
    }
};

export const subscribeSpectrum = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
};

export const getSpectrumSnapshot = () => snapshot;

export const useSpectrumSettings = () => useSyncExternalStore(subscribeSpectrum, getSpectrumSnapshot, getSpectrumSnapshot);

const setStatus = (next: SpectrumState, text: string) => {
    state = next;
    message = text;
    emit();
};

export const setSpectrumSettings = (patch: Partial<SpectrumSettings>) => {
    settings = { ...settings, ...patch };
    persist();
    emit();
    restartSpectrum();
};

const openFileDb = () => new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(FILE_DB, 1);
    request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(FILE_STORE)) request.result.createObjectStore(FILE_STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
});

export const saveSpectrumFile = async (file: File) => {
    const db = await openFileDb();
    await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(FILE_STORE, 'readwrite');
        tx.objectStore(FILE_STORE).put(file, 'current');
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    });
    db.close();
    setSpectrumSettings({ enabled: true, source: 'file', fileName: file.name });
};

const loadSpectrumFile = async (): Promise<Blob | null> => {
    const db = await openFileDb();
    const blob = await new Promise<Blob | null>((resolve, reject) => {
        const tx = db.transaction(FILE_STORE, 'readonly');
        const request = tx.objectStore(FILE_STORE).get('current');
        request.onsuccess = () => resolve(request.result instanceof Blob ? request.result : null);
        request.onerror = () => reject(request.error);
    });
    db.close();
    return blob;
};

const clearSignals = () => {
    audioPower.set(0);
    audioBands.bass.set(0);
    audioBands.lowMid.set(0);
    audioBands.mid.set(0);
    audioBands.vocal.set(0);
    audioBands.treble.set(0);
    audioBands.spectrum.set(new Uint8Array(0));
};

const publish = (data: Uint8Array, sampleRate: number, fftSize: number) => {
    const binHz = sampleRate / fftSize;
    const energy = (minHz: number, maxHz: number) => {
        const start = Math.max(0, Math.floor(minHz / binHz));
        const end = Math.min(data.length - 1, Math.floor(maxHz / binHz));
        let sum = 0;
        for (let index = start; index <= end; index += 1) sum += data[index];
        return end >= start ? sum / (end - start + 1) : 0;
    };
    const process = (value: number, boost = 2) => Math.pow(value / 255, boost) * 255;
    const bass = energy(20, 150);
    const lowMid = energy(150, 400);
    const mid = energy(400, 1200);
    const vocal = energy(1000, 3500);
    const treble = energy(3500, 12000);
    audioPower.set(process((bass + lowMid) / 2, 3));
    audioBands.bass.set(process(bass, 1.8));
    audioBands.lowMid.set(process(lowMid, 2));
    audioBands.mid.set(process(mid, 2));
    audioBands.vocal.set(process(vocal, 1.5));
    audioBands.treble.set(process(treble, 2));
    audioBands.spectrum.set(new Uint8Array(data));

    // 主界面负责把频谱推给悬浮窗/锁屏，它们各自只读 motionSignals。
    if (!isMainPage) return;
    const now = performance.now();
    if (now - lastPushAt < 100) return;
    lastPushAt = now;
    const bins = new Uint8Array(64);
    for (let index = 0; index < bins.length; index += 1) {
        bins[index] = data[Math.min(data.length - 1, Math.floor(index * data.length / bins.length))];
    }
    bridgeSetSpectrum(JSON.stringify({
        power: audioPower.get(),
        bass: audioBands.bass.get(),
        lowMid: audioBands.lowMid.get(),
        mid: audioBands.mid.get(),
        vocal: audioBands.vocal.get(),
        treble: audioBands.treble.get(),
        spectrum: Array.from(bins),
    }));
};

const startAnalyser = (context: AudioContext, analyser: AnalyserNode) => {
    const data = new Uint8Array(analyser.frequencyBinCount);
    let frame = 0;
    const tick = () => {
        analyser.getByteFrequencyData(data);
        publish(data, context.sampleRate, analyser.fftSize);
        frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
};

const startFile = async (): Promise<(() => void) | null> => {
    const blob = await loadSpectrumFile();
    if (!blob) {
        setStatus('error', '还没有选择音频文件');
        return null;
    }
    const context = new AudioContext();
    const element = new Audio();
    const url = URL.createObjectURL(blob);
    element.src = url;
    element.loop = true;
    const source = context.createMediaElementSource(element);
    const analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.8;
    const silent = context.createGain();
    silent.gain.value = 0;
    source.connect(analyser);
    analyser.connect(silent);
    silent.connect(context.destination);
    await context.resume();
    await element.play();
    setStatus('running', `正在读取 ${settings.fileName || '音频文件'}`);
    const stopFrames = startAnalyser(context, analyser);
    return () => {
        stopFrames();
        element.pause();
        source.disconnect();
        silent.disconnect();
        URL.revokeObjectURL(url);
        void context.close();
    };
};

const startMic = async (): Promise<(() => void) | null> => {
    requestMicrophonePermission();
    if (!navigator.mediaDevices?.getUserMedia) {
        setStatus('error', '当前 WebView 不支持麦克风');
        return null;
    }
    const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    const context = new AudioContext();
    const source = context.createMediaStreamSource(stream);
    const analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.8;
    const silent = context.createGain();
    silent.gain.value = 0;
    source.connect(analyser);
    analyser.connect(silent);
    silent.connect(context.destination);
    await context.resume();
    setStatus('running', '正在分析麦克风');
    const stopFrames = startAnalyser(context, analyser);
    return () => {
        stopFrames();
        stream.getTracks().forEach(track => track.stop());
        source.disconnect();
        silent.disconnect();
        void context.close();
    };
};

const startRandom = (): (() => void) => {
    setStatus('running', '随机模拟频谱');
    let frame = 0;
    let last = performance.now();
    let beat = 0;
    const data = new Uint8Array(64);
    const tick = (now: number) => {
        const dt = Math.min(0.1, (now - last) / 1000);
        last = now;
        beat += dt;
        const kick = Math.max(0, 1 - (beat % 0.5) / 0.08);
        const bass = 80 + kick * 150 + Math.random() * 25;
        const lowMid = 60 + Math.sin(now / 700) * 30 + Math.random() * 30;
        const mid = 50 + Math.sin(now / 430 + 1) * 25 + Math.random() * 35;
        const vocal = 35 + Math.sin(now / 900 + 2) * 20 + Math.random() * 30;
        const treble = 30 + Math.sin(now / 280 + 3) * 20 + Math.random() * 40;
        const bands = [bass, lowMid, mid, vocal, treble];
        for (let index = 0; index < data.length; index += 1) {
            const tilt = Math.pow(1 - index / data.length, 1.4);
            data[index] = Math.max(0, Math.min(255, Math.round(
                bands[Math.min(4, Math.floor(index / (data.length / 5)))] * tilt * (0.6 + Math.random() * 0.6),
            )));
        }
        publish(data, 44100, 2048);
        frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
};

let cleanup: (() => void) | null = null;
let generation = 0;

export const stopSpectrum = () => {
    generation += 1;
    cleanup?.();
    cleanup = null;
    clearSignals();
};

export const restartSpectrum = () => {
    stopSpectrum();
    if (!canCapture) return;
    if (!settings.enabled) {
        setStatus('off', '');
        return;
    }
    if (!isMainPage && settings.source === 'system') {
        setStatus('starting', '等待主界面广播系统音频…');
        return;
    }
    const id = generation;
    setStatus('starting', '正在启动…');
    void (async () => {
        try {
            let stop: (() => void) | null = null;
            if (settings.source === 'file') stop = await startFile();
            else if (settings.source === 'mic') stop = await startMic();
            else if (settings.source === 'system') {
                startSystemAudio();
                setStatus('starting', '等待系统音频授权…');
                stop = () => stopSystemAudio();
            } else stop = startRandom();
            if (id !== generation) {
                stop?.();
                return;
            }
            if (!stop) {
                clearSignals();
                return;
            }
            cleanup = stop;
        } catch (error) {
            if (id !== generation) return;
            clearSignals();
            const text = error instanceof Error ? error.message : String(error);
            setStatus('error', /NotAllowed|Permission/i.test(text) ? '没有麦克风权限' : text);
        }
    })();
};

// 主界面启动时按保存的配置拉起；系统音频必须由设置里的按钮重新授权，不自动请求。
if (canCapture && settings.enabled) {
    if (settings.source === 'system' && !isMainPage) {
        setStatus('starting', '等待主界面广播系统音频…');
    } else if (settings.source === 'system') {
        setStatus('error', '系统音频需要重新授权');
    } else {
        window.setTimeout(() => restartSpectrum(), 0);
    }
}

// 原生把系统音频分析结果推过来；主界面广播的数值也走同一个入口。
const applyPayload = (payload: unknown) => {
    const value = typeof payload === 'string' ? JSON.parse(payload) : payload;
    if (!value || typeof value !== 'object') return;
    const record = value as Record<string, unknown>;
    const number = (key: string) => (typeof record[key] === 'number' ? record[key] as number : 0);
    audioPower.set(number('power'));
    audioBands.bass.set(number('bass'));
    audioBands.lowMid.set(number('lowMid'));
    audioBands.mid.set(number('mid'));
    audioBands.vocal.set(number('vocal'));
    audioBands.treble.set(number('treble'));
    const spectrum = Array.isArray(record.spectrum)
        ? new Uint8Array(record.spectrum.map(item => Math.max(0, Math.min(255, Number(item) || 0))))
        : new Uint8Array(0);
    audioBands.spectrum.set(spectrum);
};

(window as unknown as {
    __foliaSpectrum?: (payload: unknown) => void;
    __foliaSystemAudioState?: (state: string, text: string) => void;
}).__foliaSpectrum = applyPayload;
(window as unknown as {
    __foliaSystemAudioState?: (state: string, text: string) => void;
}).__foliaSystemAudioState = (next, text) => {
    if (next === 'running') setStatus('running', text || '正在分析系统音频');
    else if (next === 'error') setStatus('error', text || '系统音频不可用');
    else if (next === 'stopped') setStatus('off', '');
};
