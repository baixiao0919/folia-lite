import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, Disc3, Heart, ListMusic, Loader2, LogOut, Play, RefreshCw, Search, Server } from 'lucide-react';
import {
    feiniuDiscover,
    feiniuFavorite,
    feiniuFavorites,
    feiniuLogin,
    feiniuLogout,
    feiniuPlay,
    feiniuPlaylists,
    feiniuState,
    feiniuTracks,
    type FeiniuPlaylist,
    type FeiniuTrack,
} from '../bridge';
import '@/components/login/login.css';
import './feiniu-login.css';

/**
 * 飞牛音乐库：只有两层——歌单、曲目。
 *
 * 刻意做减法：
 *   · 首屏就是歌单（上面两个入口：全部歌曲、我喜欢的），不做歌手墙、不做推荐位；
 *   · 点歌单进曲目，点歌就播，播放交给 Folia 那套播放页；
 *   · 不另做「队列」：点一首放的是整张歌单，列表本身就是队列，正在放的那首高亮。
 */

type Props = {
    /** 放在播放面板页签里（没有遮罩、没有关闭按钮）。 */
    embedded?: boolean;
    /** 独立打开时的关闭按钮。 */
    onClose?: () => void;
    /** 一首歌已经开始放了。 */
    onPlayed?: () => void;
    /** 独立整屏形态。 */
    home?: boolean;
};

const ALL_TRACKS = 'all-tracks';
const FAVORITES = 'favorites';

const inputClass =
    'w-full rounded-xl border border-white/10 bg-white/[0.06] px-3 py-2.5 text-[14px] text-white placeholder:text-white/30 outline-none focus:border-white/25';

const mmss = (ms: number): string => {
    if (!ms || ms < 0) return '--:--';
    const total = Math.round(ms / 1000);
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};

/** 封面加载失败就退回占位，别在列表里留一个破图标。 */
const Cover = ({
    src,
    className,
    fallback,
}: {
    src?: string;
    className: string;
    fallback: React.ReactNode;
}) => {
    const [bad, setBad] = useState(false);
    if (!src || bad) return <>{fallback}</>;
    return <img src={src} alt="" className={className} loading="lazy" onError={() => setBad(true)} />;
};

export default function LiteFeiniuSheet({ embedded = false, onClose, onPlayed }: Props) {
    const initial = useMemo(() => feiniuState(), []);
    const [loggedIn, setLoggedIn] = useState(initial.loggedIn);
    const [nickname, setNickname] = useState(initial.nickname);

    // 登录表单
    const [server, setServer] = useState('');
    const [username, setUsername] = useState('');
    const [password, setPassword] = useState('');
    const [found, setFound] = useState<string[]>([]);
    const [scanning, setScanning] = useState(false);
    const [busy, setBusy] = useState('');
    const [error, setError] = useState('');

    // 曲库
    const [playlists, setPlaylists] = useState<FeiniuPlaylist[]>([]);
    const [favs, setFavs] = useState<Set<string>>(new Set());
    const [query, setQuery] = useState('');
    const [openId, setOpenId] = useState('');
    const [openName, setOpenName] = useState('');
    const [openCover, setOpenCover] = useState('');
    const [tracks, setTracks] = useState<FeiniuTrack[]>([]);
    const [playingIndex, setPlayingIndex] = useState(-1);

    const loadLibrary = async () => {
        setBusy('library');
        setError('');
        try {
            setPlaylists(await feiniuPlaylists());
        } catch (e) {
            setError(e instanceof Error ? e.message : '取歌单失败');
        } finally {
            setBusy('');
        }
        void feiniuFavorites()
            .then(list => setFavs(new Set(list.map(item => item.guid))))
            .catch(() => setFavs(new Set()));
    };

    useEffect(() => {
        if (loggedIn) void loadLibrary();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [loggedIn]);

    const submitLogin = async () => {
        if (!server.trim() || !username.trim() || !password) {
            setError('地址、账号、密码都要填');
            return;
        }
        setBusy('login');
        setError('');
        try {
            await feiniuLogin(server.trim(), username.trim(), password);
            setLoggedIn(true);
            setNickname(feiniuState().nickname);
            setPassword('');
        } catch (e) {
            setError(e instanceof Error ? e.message : '登录失败');
        } finally {
            setBusy('');
        }
    };

    const scan = async () => {
        setScanning(true);
        try {
            setFound(await feiniuDiscover());
        } catch {
            setFound([]);
        } finally {
            setScanning(false);
        }
    };

    const signOut = async () => {
        await feiniuLogout();
        setLoggedIn(false);
        setNickname('');
        setPlaylists([]);
        setTracks([]);
        setOpenId('');
        setPlayingIndex(-1);
    };

    const openList = async (id: string, name: string, cover = '') => {
        setOpenId(id);
        setOpenName(name);
        setOpenCover(cover);
        setTracks([]);
        setBusy('tracks');
        setError('');
        try {
            setTracks(await feiniuTracks(id));
        } catch (e) {
            setError(e instanceof Error ? e.message : '取曲目失败');
        } finally {
            setBusy('');
        }
    };

    const play = async (track: FeiniuTrack) => {
        if (track.unavailable) return;
        setPlayingIndex(track.index);
        const result = await feiniuPlay(openId, track.index);
        if (!result.ok) {
            setError(result.message || '这首放不了');
            return;
        }
        onPlayed?.();
    };

    const search = async () => {
        const keyword = query.trim();
        if (!keyword) return;
        await openList(`search:${keyword}`, keyword);
    };

    const toggleFav = async (track: FeiniuTrack) => {
        const liked = !favs.has(track.guid);
        setFavs(prev => {
            const next = new Set(prev);
            if (liked) next.add(track.guid);
            else next.delete(track.guid);
            return next;
        });
        try {
            await feiniuFavorite(track.guid, liked);
        } catch (e) {
            setFavs(prev => {
                const next = new Set(prev);
                if (liked) next.delete(track.guid);
                else next.add(track.guid);
                return next;
            });
            setError(e instanceof Error ? e.message : '收藏失败');
        }
    };

    const shell = embedded
        ? 'flex min-h-0 flex-1 flex-col overflow-hidden'
        : 'flex h-full w-full flex-col overflow-hidden bg-[#0b0b0d]';

    // ---------------------------------------------------------------- 登录
    if (!loggedIn) {
        return (
            <div className={`${shell} px-5`}>
                <div className="flex items-center gap-3 pb-6 pt-2">
                    <span className="grid h-10 w-10 place-items-center rounded-xl bg-white/[0.07] text-sky-300">
                        <Disc3 size={18} />
                    </span>
                    <div className="min-w-0">
                        <div className="text-[15px] font-medium text-white">连接你的 NAS</div>
                        <div className="text-[11px] text-white/40">飞牛（fnOS）音乐库</div>
                    </div>
                    {!embedded && onClose && (
                        <button
                            type="button"
                            onClick={onClose}
                            className="ml-auto rounded-full px-2 py-1 text-[12px] text-white/45 hover:text-white"
                        >
                            关闭
                        </button>
                    )}
                </div>

                <div className="flex flex-col gap-2.5">
                    <input
                        value={server}
                        onChange={event => setServer(event.target.value)}
                        placeholder="飞牛 ID 或局域网地址"
                        className={inputClass}
                        autoCapitalize="none"
                        autoCorrect="off"
                    />
                    <button
                        type="button"
                        onClick={() => void scan()}
                        disabled={scanning}
                        className="inline-flex items-center gap-1.5 self-start rounded-lg px-1 py-1 text-[11.5px] text-white/45 hover:text-white disabled:opacity-50"
                    >
                        {scanning ? <Loader2 size={12} className="animate-spin" /> : <Server size={12} />}
                        发现局域网内的服务器
                    </button>
                    {found.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                            {found.map(item => (
                                <button
                                    key={item}
                                    type="button"
                                    onClick={() => setServer(item)}
                                    className="rounded-full bg-white/[0.08] px-2.5 py-1 text-[11px] text-white/70"
                                >
                                    {item}
                                </button>
                            ))}
                        </div>
                    )}
                    <input
                        value={username}
                        onChange={event => setUsername(event.target.value)}
                        placeholder="飞牛账号"
                        className={inputClass}
                        autoCapitalize="none"
                        autoCorrect="off"
                    />
                    <input
                        value={password}
                        onChange={event => setPassword(event.target.value)}
                        onKeyDown={event => {
                            if (event.key === 'Enter') void submitLogin();
                        }}
                        placeholder="密码"
                        type="password"
                        className={inputClass}
                    />
                </div>

                {error && <div className="pt-3 text-[11.5px] leading-relaxed text-red-300/90">{error}</div>}

                <button
                    type="button"
                    onClick={() => void submitLogin()}
                    disabled={busy === 'login'}
                    className="mt-4 flex h-11 items-center justify-center gap-2 rounded-xl bg-white text-[14px] font-medium text-black active:opacity-80 disabled:opacity-60"
                >
                    {busy === 'login' && <Loader2 size={15} className="animate-spin" />}
                    登录
                </button>

                <div className="mt-auto pb-4 pt-4 text-center text-[10.5px] text-white/25">
                    账号密码只在本机存一份登录凭证
                </div>
            </div>
        );
    }

    // ---------------------------------------------------------------- 曲目
    if (openId) {
        return (
            <div className={`${shell} px-4`}>
                <div className="flex items-center gap-2 pb-3 pt-1">
                    <button
                        type="button"
                        onClick={() => {
                            setOpenId('');
                            setTracks([]);
                        }}
                        className="-ml-1 grid h-8 w-8 place-items-center rounded-full text-white/60 active:bg-white/10"
                    >
                        <ChevronLeft size={18} />
                    </button>
                    <span className="min-w-0 flex-1 truncate text-[12px] text-white/45">音乐库</span>
                    <button
                        type="button"
                        aria-label="刷新"
                        onClick={() => void openList(openId, openName, openCover)}
                        className="grid h-8 w-8 place-items-center rounded-full text-white/40 active:bg-white/10"
                    >
                        <RefreshCw size={14} />
                    </button>
                </div>

                <div className="flex items-center gap-3 pb-3">
                    <Cover
                        src={openCover}
                        className="h-16 w-16 shrink-0 rounded-xl object-cover"
                        fallback={(
                            <span className="grid h-16 w-16 shrink-0 place-items-center rounded-xl bg-white/[0.06] text-white/30">
                                <ListMusic size={22} />
                            </span>
                        )}
                    />
                    <div className="min-w-0 flex-1">
                        <div className="truncate text-[17px] font-semibold text-white">{openName}</div>
                        <div className="mt-0.5 text-[11px] text-white/40">
                            {tracks.length
                                ? `${tracks.length} 首 · ${mmss(tracks.reduce((sum, track) => sum + (track.duration || 0), 0))}`
                                : busy === 'tracks'
                                    ? '正在取…'
                                    : '还没有歌'}
                        </div>
                    </div>
                    {tracks.length > 0 && (
                        <button
                            type="button"
                            aria-label="全部播放"
                            onClick={() => void play(tracks[0])}
                            className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white text-black active:opacity-80"
                        >
                            <Play size={16} className="ml-0.5" />
                        </button>
                    )}
                </div>

                {error && <div className="pb-2 text-[11.5px] text-red-300/90">{error}</div>}

                <div className="min-h-0 flex-1 overflow-y-auto pb-4">
                    {tracks.map(track => {
                        const playing = track.index === playingIndex;
                        return (
                            <div
                                key={`${track.guid}-${track.index}`}
                                role="button"
                                tabIndex={0}
                                onClick={() => void play(track)}
                                onKeyDown={event => {
                                    if (event.key === 'Enter') void play(track);
                                }}
                                className={`flex items-center gap-3 rounded-xl px-1 py-2 transition-colors${
                                    playing ? ' bg-white/[0.07]' : ' active:bg-white/[0.06]'
                                }${track.unavailable ? ' opacity-40' : ''}`}
                            >
                                <Cover
                                    src={track.cover}
                                    className="h-11 w-11 shrink-0 rounded-lg object-cover"
                                    fallback={(
                                        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-white/[0.06] text-white/30">
                                            <Disc3 size={16} />
                                        </span>
                                    )}
                                />
                                <div className="min-w-0 flex-1">
                                    <div className={`truncate text-[14px]${playing ? ' text-sky-300' : ' text-white'}`}>
                                        {track.title}
                                    </div>
                                    <div className="truncate text-[11px] text-white/40">
                                        {[track.artist, track.album].filter(Boolean).join(' · ') || '—'}
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    aria-label={favs.has(track.guid) ? '取消收藏' : '收藏'}
                                    onClick={event => {
                                        event.stopPropagation();
                                        void toggleFav(track);
                                    }}
                                    className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-white/35 active:bg-white/10"
                                >
                                    <Heart
                                        size={15}
                                        className={favs.has(track.guid) ? 'fill-rose-300 text-rose-300' : ''}
                                    />
                                </button>
                                <span className="w-10 shrink-0 text-right text-[11px] tabular-nums text-white/25">
                                    {mmss(track.duration)}
                                </span>
                            </div>
                        );
                    })}

                    {busy === 'tracks' && !tracks.length && (
                        <div className="flex items-center justify-center gap-2 py-10 text-[12px] text-white/35">
                            <Loader2 size={14} className="animate-spin" />正在取曲目…
                        </div>
                    )}
                </div>
            </div>
        );
    }

    // ---------------------------------------------------------------- 音乐库
    return (
        <div className={`${shell} px-4`}>
            <div className="flex items-center gap-2 pb-3 pt-1">
                <span className="grid h-8 w-8 place-items-center rounded-lg bg-white/[0.06] text-sky-300/85">
                    <ListMusic size={15} />
                </span>
                <div className="min-w-0 flex-1">
                    <div className="truncate text-[13.5px] text-white">音乐库</div>
                    <div className="truncate text-[10.5px] text-white/35">飞牛{nickname ? ` · ${nickname}` : ''}</div>
                </div>
                <button
                    type="button"
                    aria-label="刷新"
                    onClick={() => void loadLibrary()}
                    className="grid h-8 w-8 place-items-center rounded-full text-white/40 active:bg-white/10"
                >
                    <RefreshCw size={14} className={busy === 'library' ? 'animate-spin' : ''} />
                </button>
                <button
                    type="button"
                    aria-label="退出登录"
                    onClick={() => void signOut()}
                    className="grid h-8 w-8 place-items-center rounded-full text-white/40 active:bg-white/10"
                >
                    <LogOut size={14} />
                </button>
            </div>

            <div className="relative pb-3">
                <Search size={15} className="pointer-events-none absolute left-3 top-[13px] text-white/30" />
                <input
                    value={query}
                    onChange={event => setQuery(event.target.value)}
                    onKeyDown={event => {
                        if (event.key === 'Enter') void search();
                    }}
                    placeholder="搜 NAS 上的歌"
                    className={`${inputClass} pl-9`}
                />
            </div>

            {error && (
                <div className="mb-2 flex items-start gap-2 rounded-xl border border-red-400/20 bg-red-500/[0.08] px-3 py-2">
                    <span className="min-w-0 flex-1 text-[11.5px] leading-relaxed text-red-300/90">{error}</span>
                    <button
                        type="button"
                        onClick={() => void loadLibrary()}
                        className="shrink-0 px-2 py-0.5 text-[11px] text-white/60"
                    >
                        重试
                    </button>
                </div>
            )}

            <div className="min-h-0 flex-1 overflow-y-auto pb-4">
                <button
                    type="button"
                    onClick={() => void openList(ALL_TRACKS, '全部歌曲')}
                    className="flex w-full items-center gap-3 rounded-xl px-1 py-2.5 text-left active:bg-white/[0.06]"
                >
                    <span className="grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-white/[0.06] text-sky-300/80">
                        <Disc3 size={17} />
                    </span>
                    <span className="min-w-0 flex-1">
                        <span className="block truncate text-[14px] text-white">全部歌曲</span>
                        <span className="block truncate text-[11px] text-white/35">整个曲库</span>
                    </span>
                    <ChevronLeft size={15} className="rotate-180 text-white/20" />
                </button>

                <button
                    type="button"
                    onClick={() => void openList(FAVORITES, '我喜欢的')}
                    className="flex w-full items-center gap-3 rounded-xl px-1 py-2.5 text-left active:bg-white/[0.06]"
                >
                    <span className="grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-white/[0.06] text-rose-300/80">
                        <Heart size={17} />
                    </span>
                    <span className="min-w-0 flex-1">
                        <span className="block truncate text-[14px] text-white">我喜欢的</span>
                        <span className="block truncate text-[11px] text-white/35">
                            {favs.size ? `${favs.size} 首` : '收藏'}
                        </span>
                    </span>
                    <ChevronLeft size={15} className="rotate-180 text-white/20" />
                </button>

                <div className="px-1 pb-1 pt-4 text-[11px] font-medium tracking-[0.08em] text-white/35">歌单</div>

                {busy === 'library' && !playlists.length && (
                    <div className="flex items-center justify-center gap-2 py-10 text-[12px] text-white/35">
                        <Loader2 size={14} className="animate-spin" />正在取歌单…
                    </div>
                )}
                {!busy && !playlists.length && !error && (
                    <div className="py-10 text-center text-[12px] text-white/35">NAS 上还没有歌单</div>
                )}

                {playlists.map(playlist => (
                    <button
                        key={playlist.id}
                        type="button"
                        onClick={() => void openList(playlist.id, playlist.name, playlist.cover || '')}
                        className="flex w-full items-center gap-3 rounded-xl px-1 py-2 text-left active:bg-white/[0.06]"
                    >
                        <Cover
                            src={playlist.cover}
                            className="h-11 w-11 shrink-0 rounded-lg object-cover"
                            fallback={(
                                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-white/[0.06] text-white/30">
                                    <ListMusic size={16} />
                                </span>
                            )}
                        />
                        <span className="min-w-0 flex-1">
                            <span className="block truncate text-[14px] text-white">{playlist.name}</span>
                            <span className="block truncate text-[11px] text-white/35">
                                {playlist.trackCount ? `${playlist.trackCount} 首` : '歌单'}
                            </span>
                        </span>
                        <ChevronLeft size={15} className="rotate-180 shrink-0 text-white/20" />
                    </button>
                ))}
            </div>
        </div>
    );
}