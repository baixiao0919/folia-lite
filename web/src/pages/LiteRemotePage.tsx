import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { Lock, LockOpen } from 'lucide-react';
import RemoteControlApp from '@/components/remote/RemoteControlApp';
import '../app/remoteShim';
import { installRemoteShim } from '../app/remoteShim';
import { setRemoteWindowLocked, readNativeThemeCache } from '../bridge';
import type { LiteModel } from '../app/useLiteModel';

type Props = {
    model: LiteModel;
};

const DESIGN_WIDTH = 594;
const DESIGN_HEIGHT = 176;

/** Hosts the upstream remote window unchanged, scaled into the Android overlay. */
export default function LiteRemotePage({ model }: Props) {
    // Must only install the Electron shim on the remote page; a global window.electron makes the
    // player VisualizerShell think it is running in the desktop app and crash.
    installRemoteShim();
    const stageRef = useRef<HTMLDivElement | null>(null);
    const [scale, setScale] = useState(1);
    const [remoteRev, setRemoteRev] = useState(0);
    const [lockVisible, setLockVisible] = useState(false);
    const locked = Boolean(model.state.remoteWindowLocked);
    const designHeight = locked ? 124 : DESIGN_HEIGHT;
    const backgroundMode = model.state.remoteWindowBackground || 'default';
    const cardColor = model.state.remoteWindowColor || '#111114';
    const cardOpacity = Math.min(1, Math.max(0.2, Number(model.state.remoteWindowOpacity) || 0.95));
    const cardBackground = (() => {
        const match = /^#([0-9a-f]{6})$/i.exec(cardColor);
        if (!match) return `rgba(17, 17, 20, ${cardOpacity})`;
        const value = parseInt(match[1], 16);
        return `rgba(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255}, ${cardOpacity})`;
    })();

    useEffect(() => {
        // RemoteControlApp reads these on mount; remount when the native settings change.
        try {
            localStorage.setItem('remote_background_mode', backgroundMode);
        } catch {
            // ignore
        }
        setRemoteRev(value => value + 1);
    }, [
        backgroundMode,
        model.state.remoteExpandCover,
        model.state.remoteTextShade,
        model.state.remoteLyricPairs,
    ]);

    useEffect(() => {
        document.documentElement.classList.add('lite-remote');
        document.documentElement.style.background = 'transparent';
        document.body.style.background = 'transparent';
        document.body.style.margin = '0';
        document.body.style.overflow = 'hidden';
        return () => {
            document.documentElement.classList.remove('lite-remote');
            document.body.style.background = '';
        };
    }, []);

    useLayoutEffect(() => {
        const update = () => {
            const width = stageRef.current?.clientWidth ?? window.innerWidth;
            const height = stageRef.current?.clientHeight ?? window.innerHeight;
            setScale(Math.max(0.2, Math.min(width / DESIGN_WIDTH, height / designHeight)));
        };
        update();
        const observer = new ResizeObserver(update);
        if (stageRef.current) observer.observe(stageRef.current);
        window.addEventListener('resize', update);
        return () => {
            observer.disconnect();
            window.removeEventListener('resize', update);
        };
    }, [designHeight]);

    // The remote window keeps its own word-by-word fill; only the theme's keyword colours are applied.
    useEffect(() => {
        const show = () => setLockVisible(true);
        (window as unknown as { __foliaShowLockButton?: () => void }).__foliaShowLockButton = show;
        return () => {
            delete (window as unknown as { __foliaShowLockButton?: () => void }).__foliaShowLockButton;
        };
    }, []);

    useEffect(() => {
        if (!lockVisible) return undefined;
        const timer = window.setTimeout(() => setLockVisible(false), 4000);
        return () => window.clearTimeout(timer);
    }, [lockVisible]);

    useEffect(() => {
        // If the broadcast was missed (window opened later), ask Kotlin for the active theme.
        const raw = readNativeThemeCache();
        if (raw) {
            (window as unknown as { __foliaThemePushed?: (json: string) => void })
                .__foliaThemePushed?.(raw);
        }
    }, []);

    useEffect(() => {
        const root = document.querySelector<HTMLElement>('.remote-window');
        if (!root) return undefined;
        const theme = model.theme;
        if (theme.accentColor) root.style.setProperty('--remote-sung', theme.accentColor);
        const colors = theme.wordColors ?? [];
        const paint = () => {
            const lines = root.querySelectorAll<HTMLElement>('.remote-lyric__hero');
            lines.forEach(line => {
                const nodes = Array.from(line.querySelectorAll<HTMLElement>('.remote-lyric__word, .remote-lyric__gap'));
                const ranges: Array<{ node: HTMLElement; start: number; end: number }> = [];
                let text = '';
                nodes.forEach(node => {
                    const value = node.textContent ?? '';
                    ranges.push({ node, start: text.length, end: text.length + value.length });
                    text += value;
                });
                nodes.forEach(node => {
                    node.style.removeProperty('--remote-sung');
                    node.style.removeProperty('--remote-unsung');
                });
                colors.forEach(entry => {
                    if (!entry.word || !entry.color) return;
                    const needle = entry.word.toLowerCase();
                    const haystack = text.toLowerCase();
                    let from = 0;
                    while (from <= haystack.length - needle.length) {
                        const start = haystack.indexOf(needle, from);
                        if (start < 0) break;
                        const end = start + needle.length;
                        // 中文关键词可能被拆到多个逐字 span 里：按整行字符范围给重叠的 span 上色。
                        ranges.forEach(range => {
                            if (range.start < end && range.end > start && range.node.textContent) {
                                // 只改“已唱”的颜色；未唱部分保持原本灰色，扫到歌词时才显出关键词色。
                                range.node.style.setProperty('--remote-sung', entry.color);
                            }
                        });
                        from = start + Math.max(1, needle.length);
                    }
                });
            });
        };
        paint();
        const observer = new MutationObserver(paint);
        observer.observe(root, { childList: true, subtree: true, characterData: true });
        return () => observer.disconnect();
    }, [model.theme, remoteRev]);

    return (
        <div
            ref={stageRef}
            className="lite-remote-stage fixed inset-0"
            style={{ background: 'transparent' }}
        >
            <div
                className={`lite-remote-design${locked ? ' lite-remote-locked' : ''}`}
                data-remote-bg={backgroundMode}
                style={{
                    width: DESIGN_WIDTH,
                    height: designHeight,
                    transform: `scale(${scale})`,
                    opacity: backgroundMode === 'transparent' ? cardOpacity : 1,
                    '--lite-remote-bg': cardBackground,
                } as CSSProperties}
            >
                <RemoteControlApp key={remoteRev} />
            </div>
            <button
                type="button"
                aria-label="显示妙控窗控制"
                onClick={() => setLockVisible(true)}
                className="absolute right-0 top-0 z-20 h-10 w-10 bg-transparent"
            />
            {lockVisible && (
                <button
                    type="button"
                    aria-label={model.state.remoteWindowLocked ? '解锁妙控窗' : '锁定妙控窗'}
                    onClick={() => {
                        setRemoteWindowLocked(!model.state.remoteWindowLocked);
                        setLockVisible(false);
                    }}
                    className="absolute right-2 top-2 z-20 grid h-8 w-8 place-items-center rounded-full bg-black/35 text-white/65 backdrop-blur"
                >
                    {model.state.remoteWindowLocked ? <Lock size={15} /> : <LockOpen size={15} />}
                </button>
            )}
        </div>
    );
}
