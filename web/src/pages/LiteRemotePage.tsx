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
            setScale(Math.max(0.2, Math.min(width / DESIGN_WIDTH, height / DESIGN_HEIGHT)));
        };
        update();
        const observer = new ResizeObserver(update);
        if (stageRef.current) observer.observe(stageRef.current);
        window.addEventListener('resize', update);
        return () => {
            observer.disconnect();
            window.removeEventListener('resize', update);
        };
    }, []);

    // The remote window keeps its own word-by-word fill; only the theme's keyword colours are applied.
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
            root.querySelectorAll<HTMLElement>('.remote-lyric__word, .remote-lyric__whole').forEach(node => {
                const text = node.textContent ?? '';
                const hit = colors.find(entry => entry.word && text.includes(entry.word));
                if (hit) {
                    node.style.setProperty('--remote-sung', hit.color);
                    node.style.setProperty('--remote-unsung', hit.color);
                } else {
                    node.style.removeProperty('--remote-sung');
                    node.style.removeProperty('--remote-unsung');
                }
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
                className="lite-remote-design"
                data-remote-bg={backgroundMode}
                style={{
                    width: DESIGN_WIDTH,
                    height: DESIGN_HEIGHT,
                    transform: `scale(${scale})`,
                    '--lite-remote-bg': cardBackground,
                } as CSSProperties}
            >
                <RemoteControlApp key={remoteRev} />
            </div>
            <button
                type="button"
                aria-label={model.state.remoteWindowLocked ? '解锁妙控窗' : '锁定妙控窗'}
                onClick={() => setRemoteWindowLocked(!model.state.remoteWindowLocked)}
                className="absolute right-2 top-2 z-20 grid h-8 w-8 place-items-center rounded-full bg-black/35 text-white/65 backdrop-blur"
            >
                {model.state.remoteWindowLocked ? <Lock size={15} /> : <LockOpen size={15} />}
            </button>
        </div>
    );
}
