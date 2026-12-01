import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Pause, Play, X } from 'lucide-react';
import { PlayerState } from '@/types';
import type { LiteModel } from '../app/useLiteModel';
import { closeRemoteWindow, control, openPermission } from '../bridge';

type Props = {
    model: LiteModel;
};

/** Compact remote-control card rendered inside RemoteWindowService. */
export default function LiteRemotePage({ model }: Props) {
    const [position, setPosition] = useState(() => model.currentTime.get());
    const track = model.song;
    const cover = model.coverUrl;
    const line = model.lines[model.currentLineIndex];
    const nextLine = model.lines[model.currentLineIndex + 1];
    const duration = model.duration || (track ? track.durationMs / 1000 : 0);
    const progress = duration > 0 ? Math.min(1, Math.max(0, position / duration)) : 0;
    const playing = model.playerState === PlayerState.PLAYING;

    useEffect(() => {
        let frame = 0;
        const tick = () => {
            setPosition(model.currentTime.get());
            frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(frame);
    }, [model.currentTime]);

    useEffect(() => {
        document.documentElement.classList.add('lite-remote');
        document.documentElement.style.background = 'transparent';
        document.body.style.background = 'transparent';
        document.body.style.overflow = 'hidden';
        document.body.style.margin = '0';
        return () => {
            document.documentElement.classList.remove('lite-remote');
            document.body.style.background = '';
        };
    }, []);

    const timeLabel = useMemo(() => {
        const format = (value: number) => {
            const total = Math.max(0, Math.floor(value));
            return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
        };
        return `${format(position)} / ${format(duration)}`;
    }, [position, duration]);

    const seekAt = (event: React.MouseEvent<HTMLDivElement>) => {
        if (duration <= 0) return;
        const rect = event.currentTarget.getBoundingClientRect();
        const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
        control('seek', Math.round(ratio * duration * 1000));
    };

    const cardColor = model.state.remoteWindowColor || '#111114';
    const cardOpacity = Math.min(1, Math.max(0.2, Number(model.state.remoteWindowOpacity) || 0.95));
    const backgroundMode = model.state.remoteWindowBackground || 'default';
    const textShade = Boolean(model.state.remoteTextShade);
    const lyricPairs = model.state.remoteLyricPairs === 1 ? 1 : 2;
    const theme = model.theme;
    const wordColors = theme.wordColors ?? [];
    const cardBackground = useMemo(() => {
        if (backgroundMode === 'transparent') {
            return textShade ? 'rgba(0, 0, 0, 0.42)' : 'rgba(0, 0, 0, 0.02)';
        }
        const match = /^#([0-9a-f]{6})$/i.exec(cardColor);
        const base = match
            ? `rgba(${parseInt(match[1], 16) >> 16 & 255}, ${parseInt(match[1], 16) >> 8 & 255}, ${parseInt(match[1], 16) & 255}, ${cardOpacity})`
            : `rgba(17, 17, 20, ${cardOpacity})`;
        if (backgroundMode === 'cover' && cover) {
            return `linear-gradient(rgba(8,8,12,${0.55 + (1 - cardOpacity) * 0.3}), rgba(8,8,12,0.82)), url("${cover}") center/cover`;
        }
        return base;
    }, [backgroundMode, cardColor, cardOpacity, cover, textShade]);

    const coloredText = (text: string) => {
        const entries = wordColors.filter(entry => entry.word && entry.color);
        if (!entries.length) return text;
        const pattern = new RegExp(`(${entries.map(entry => entry.word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
        return text.split(pattern).map((part, index) => {
            const hit = entries.find(entry => entry.word.toLowerCase() === part.toLowerCase());
            return hit
                ? <span key={`${part}-${index}`} style={{ color: hit.color }}>{part}</span>
                : <span key={`${part}-${index}`}>{part}</span>;
        });
    };

    return (
        <div
            className="fixed inset-0 flex items-center justify-center p-[2.5%] text-white"
            style={{ fontFamily: 'system-ui, sans-serif', background: 'transparent' }}
        >
            <div
                className="flex h-full w-full flex-col overflow-hidden rounded-[22px] border border-white/15 shadow-2xl backdrop-blur-xl"
                style={{ padding: 'clamp(10px, 3.2vw, 22px)', backgroundColor: cardBackground }}
            >
                <div className="flex min-h-0 flex-1 items-center gap-[clamp(8px,2.5vw,18px)]">
                    <div className="flex h-full min-h-0 shrink-0 items-center">
                        {cover ? (
                            <img
                                src={cover}
                                alt=""
                                className="aspect-square rounded-xl object-cover"
                                style={{
                                    height: model.state.remoteExpandCover === false
                                        ? 'clamp(42px,14vw,82px)'
                                        : 'clamp(54px,20vw,118px)',
                                }}
                            />
                        ) : (
                            <div className="h-[clamp(54px,18vw,110px)] w-[clamp(54px,18vw,110px)] rounded-xl bg-white/10" />
                        )}
                    </div>
                    <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                            <div className="min-w-0 flex-1">
                                <div className="truncate font-semibold" style={{ fontSize: 'clamp(14px,4vw,26px)' }}>
                                    {track?.name || '未在播放'}
                                </div>
                                <div className="truncate text-white/55" style={{ fontSize: 'clamp(10px,2.7vw,16px)' }}>
                                    {track?.artists?.[0]?.name || 'Folia-Lite'}
                                </div>
                            </div>
                            <button
                                type="button"
                                aria-label="关闭妙控窗"
                                onClick={closeRemoteWindow}
                                className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white/10 text-white/60"
                            >
                                <X size={15} />
                            </button>
                        </div>
                        <div className="mt-[clamp(4px,1.4vw,10px)] min-h-0">
                            <div
                                className="truncate"
                                style={{ fontSize: 'clamp(12px,3.5vw,22px)', color: theme.primaryColor || '#fff', textShadow: textShade ? '0 1px 8px rgba(0,0,0,.7)' : undefined }}
                            >
                                {line ? coloredText(line.fullText) : (model.state.notificationAccess ? '♪' : '请授予通知使用权')}
                            </div>
                            <div
                                className="truncate text-white/45"
                                style={{ fontSize: 'clamp(10px,2.8vw,17px)' }}
                            >
                                {line?.translation || (lyricPairs > 1 ? nextLine?.fullText : '') || ''}
                            </div>
                        </div>
                    </div>
                </div>

                <div className="mt-[clamp(5px,1.5vw,10px)]">
                    <div
                        className="relative h-[clamp(4px,1vw,6px)] w-full cursor-pointer overflow-hidden rounded-full bg-white/15"
                        onClick={seekAt}
                    >
                        <div className="h-full rounded-full" style={{ width: `${progress * 100}%`, backgroundColor: theme.accentColor || 'rgba(255,255,255,.85)' }} />
                    </div>
                    <div className="mt-1 flex items-center justify-between text-white/35" style={{ fontSize: 'clamp(8px,2.2vw,12px)' }}>
                        <span>{timeLabel}</span>
                        <span>{line?.translation ? '翻译' : '歌词'}</span>
                    </div>
                </div>

                <div className="mt-[clamp(2px,1vw,6px)] flex items-center justify-center gap-[clamp(10px,4vw,26px)]">
                    <button
                        type="button"
                        aria-label="上一首"
                        onClick={() => control('prev')}
                        className="grid h-[clamp(30px,9vw,44px)] w-[clamp(30px,9vw,44px)] place-items-center rounded-full text-white/75 active:bg-white/10"
                    >
                        <ChevronLeft size={22} />
                    </button>
                    <button
                        type="button"
                        aria-label={playing ? '暂停' : '播放'}
                        onClick={() => {
                            if (!model.state.notificationAccess) {
                                openPermission('notification');
                                return;
                            }
                            control('toggle');
                        }}
                        className="grid h-[clamp(38px,11vw,54px)] w-[clamp(38px,11vw,54px)] place-items-center rounded-full bg-white text-black active:scale-95"
                    >
                        {playing ? <Pause size={20} fill="currentColor" /> : <Play size={20} fill="currentColor" />}
                    </button>
                    <button
                        type="button"
                        aria-label="下一首"
                        onClick={() => control('next')}
                        className="grid h-[clamp(30px,9vw,44px)] w-[clamp(30px,9vw,44px)] place-items-center rounded-full text-white/75 active:bg-white/10"
                    >
                        <ChevronRight size={22} />
                    </button>
                </div>
            </div>
        </div>
    );
}
