import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronLeft, Clapperboard, Disc3, Heart, ListMusic, Loader2, LogOut, Play, Plus, RefreshCw, Search, Server, Shuffle, X } from 'lucide-react';
import '@/components/login/login.css';
import './feiniu-login.css';
import {
    feiniuAddToPlaylist,
    feiniuAlbums,
    feiniuArtists,
    feiniuFavorite,
    feiniuFavorites,
    feiniuDiscover,
    feiniuJump,
    feiniuPlayNext,
    feiniuQueue,
    feiniuQueueRemove,
    feiniuLogin,
    feiniuLogout,
    feiniuPlay,
    feiniuPlaylists,
    feiniuRecent,
    feiniuState,
    feiniuTracks,
    openMv,
    type FeiniuAlbum,
    type FeiniuArtist,
    type FeiniuPlaylist,
    type FeiniuTrack,
} from '../bridge';

// src/panel/LiteFeiniuSheet.tsx
// 飞牛音乐的整块界面：登录、歌单、曲目和 MV。
//
// 以前这一页塞在播放面板的页签里，窄屏上只剩一个图标，等于藏起来了。现在单独开一张
// 弹层（和字幕设置同一个壳），播放页那颗「音乐库」和设置页那一行都指向它，进去就是
// 登录界面，不用先猜在哪个页签。
//
// 观感沿用原版登录窗口：login.css 的进场曲线 + 深色弹层，输入框和按钮按 Lite 的圆角走。
// 取数全在原生的 FeiniuApi（面板、独立页面共用同一份实现），这里只负责画和点。

type View = 'login' | 'playlists' | 'tracks' | 'queue';

const ALL_TRACKS = 'all-tracks';

const inputClass =
    'h-11 w-full rounded-xl border border-white/12 bg-white/[0.06] px-3 text-[14px] text-white outline-none placeholder:text-white/35 focus:border-sky-400/70';

/**
 * 封面图：加载失败就退回占位。
 * 飞牛偶尔会给出一个 coverId 但图其实取不到（文件删了、转码没跑完），
 * 直接 <img> 的话页面上就是一个破图标，很难看。
 */
const Cover = ({
    src,
    alt = '',
    className,
    fallback,
}: {
    src?: string;
    alt?: string;
    className: string;
    fallback: React.ReactNode;
}) => {
    const [bad, setBad] = useState(false);
    if (!src || bad) return <>{fallback}</>;
    return <img src={src} alt={alt} className={className} loading="lazy" onError={() => setBad(true)} />;
};

/** 没有封面时的底色：按名字散一个稳定的渐变，同一个歌单每次都是同一个色。 */
const SEARCH_HISTORY_KEY = 'feiniu-search-history';

const gradientOf = (name: string): string => {
    let hash = 0;
    for (let i = 0; i < name.length; i += 1) hash = (hash * 31 + name.charCodeAt(i)) % 360;
    return `linear-gradient(140deg, hsl(${hash} 42% 34%), hsl(${(hash + 38) % 360} 46% 22%))`;
};

const mmss = (ms: number): string => {
    if (!ms || ms <= 0) return '';
    const total = Math.round(ms / 1000);
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};

type Props = {
    onClose: () => void;
    /** 点了一首歌之后跳去播放页（Folia 那套动画）。 */
    onPlayed?: () => void;
    /** 当首页用：整屏铺满、没有遮罩、没有关闭按钮。 */
    home?: boolean;
    /**
     * 嵌进播放面板的页签里用。
     *
     * 以前这里是整屏弹层，跟底栏那张面板是两套东西：在下面点的设置、在上面点的歌单，
     * 互不相干。现在歌单直接长在面板里，和封面/歌词/设置同一排按钮，切换不用先退出去。
     */
    embedded?: boolean;
};

export default function LiteFeiniuSheet({ onClose, onPlayed, home = false, embedded = false }: Props) {
    const initial = feiniuState();
    const [view, setView] = useState<View>(initial.loggedIn ? 'playlists' : 'login');
    // 地址只回填脱敏后的样子没法用，索然留空让人重填
    const [server, setServer] = useState('');
    const [username, setUsername] = useState('');
    const [password, setPassword] = useState('');
    const [nickname, setNickname] = useState(initial.nickname);
    const [busy, setBusy] = useState('');
    const [error, setError] = useState('');
    const [playlists, setPlaylists] = useState<FeiniuPlaylist[]>([]);
    // 首页那两栏：最近播放与最近添加专辑。取不到就整栏不显示，不占位报错。
    const [recent, setRecent] = useState<FeiniuTrack[]>([]);
    const [query, setQuery] = useState('');
    // 收藏过的 guid：行尾那颗心按它点亮。缓存一份，收藏时先改本地再发请求，失败了回滚。
    const [favs, setFavs] = useState<Set<string>>(new Set());
    // 「加进歌单」：选中哪首歌、以及加完的提示
    const [addTrack, setAddTrack] = useState<FeiniuTrack | null>(null);
    const [addedTip, setAddedTip] = useState('');
    const [albums, setAlbums] = useState<FeiniuAlbum[]>([]);
    const [artists, setArtists] = useState<FeiniuArtist[]>([]);
    // 搜过的词存本地，下次点一下就能再搜，不用重新敲
    const [history, setHistory] = useState<string[]>(() => {
        try {
            const raw = window.localStorage.getItem(SEARCH_HISTORY_KEY);
            return raw ? (JSON.parse(raw) as string[]).slice(0, 8) : [];
        } catch {
            return [];
        }
    });
    const [playlistId, setPlaylistId] = useState('');
    const [playlistName, setPlaylistName] = useState('');
    // 曲目页头部的小封面（专辑/歌单/歌手自己带过来的，不再为了一个角标多问一次 NAS）
    const [playlistCover, setPlaylistCover] = useState('');
    // 当前播放队列
    const [queue, setQueue] = useState<FeiniuTrack[]>([]);
    // 长按弹出的那一小块菜单
    const [menu, setMenu] = useState<{ track: FeiniuTrack; from: 'tracks' | 'queue' } | null>(null);
    const [tracks, setTracks] = useState<FeiniuTrack[]>([]);
    const [playingIndex, setPlayingIndex] = useState(-1);
    // 曲目页的排序：只在显示上排，播放队列仍然按 NAS 给的顺序
    const [sort, setSort] = useState<'default' | 'title' | 'artist' | 'album' | 'added'>('default');
    // 登录成功那一下：先给一个对勾，再把界面交出去。
    const [signedIn, setSignedIn] = useState(false);
    // 局域网里扫到的 NAS：点一条就把地址填上去
    const [found, setFound] = useState<string[]>([]);
    const [scanning, setScanning] = useState(false);

    const loadPlaylists = async () => {
        setBusy('playlists');
        setError('');
        try {
            setPlaylists(await feiniuPlaylists());
        } catch (e) {
            setError(e instanceof Error ? e.message : '取歌单失败');
        } finally {
            setBusy('');
        }
        // 这两栏是「有就显示」：飞牛某些版本的接口没开，失败了就静默留空。
        void feiniuRecent(20).then(setRecent).catch(() => setRecent([]));
        void feiniuAlbums(12).then(setAlbums).catch(() => setAlbums([]));
        void feiniuArtists(24).then(setArtists).catch(() => setArtists([]));
        void feiniuFavorites().then(list => setFavs(new Set(list.map(item => item.guid)))).catch(() => {});
    };

    useEffect(() => {
        if (view === 'playlists' && initial.loggedIn) void loadQueue();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        if (view === 'playlists' && !playlists.length) void loadPlaylists();
        // 只在进入歌单页时拉一次；之后靠右上角的刷新
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [view]);

    const openPlaylist = async (id: string, name: string, cover = '') => {
        setPlaylistId(id);
        setPlaylistName(name);
        setPlaylistCover(cover);
        setSort('default');
        setView('tracks');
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

    const loadQueue = async () => {
        try {
            setQueue(await feiniuQueue());
        } catch {
            // 没在放 NAS 上的歌时是空的，不算错误
        }
    };

    const openQueue = () => {
        setView('queue');
        void loadQueue();
    };

    const jumpTo = async (index: number) => {
        try {
            await feiniuJump(index);
            setQueue(prev => prev.map(track => ({ ...track, playing: track.index === index })));
        } catch (e) {
            setError(e instanceof Error ? e.message : '跳不过去');
        }
    };

    const submitLogin = async () => {
        if (!server.trim() || !username.trim() || !password) {
            setError('地址、账号、密码都要填');
            return;
        }
        setBusy('login');
        setError('');
        const result = await feiniuLogin(server.trim(), username.trim(), password);
        setBusy('');
        if (!result.ok) {
            setError(result.message || '登录失败');
            return;
        }
        setNickname(result.nickname ?? '');
        setPassword('');
        setPlaylists([]);
        setSignedIn(true);
        window.setTimeout(() => {
            setSignedIn(false);
            setView('playlists');
            onPlayed?.();
        }, 900);
    };

    const signOut = async () => {
        await feiniuLogout();
        setNickname('');
        setPlaylists([]);
        setRecent([]);
        setAlbums([]);
        setArtists([]);
        setTracks([]);
        setView('login');
    };

    /** 按当前选择排一下显示顺序。 */
    const sortedTracks = useMemo(() => {
        if (sort === 'default') return tracks;
        const by = (a: FeiniuTrack, b: FeiniuTrack): number => {
            switch (sort) {
                case 'title':
                    return a.title.localeCompare(b.title, 'zh');
                case 'artist':
                    return a.artist.localeCompare(b.artist, 'zh') || a.title.localeCompare(b.title, 'zh');
                case 'album':
                    return a.album.localeCompare(b.album, 'zh') || a.index - b.index;
                case 'added':
                    return (b.addedAt ?? 0) - (a.addedAt ?? 0) || a.index - b.index;
                default:
                    return 0;
            }
        };
        return [...tracks].sort(by);
    }, [tracks, sort]);

    /** 长按 450ms 出菜单；轻点还是照常播放，不冲突。 */
    const press = (track: FeiniuTrack, from: 'tracks' | 'queue') => {
        let timer = 0;
        let from0 = { x: 0, y: 0 };
        const clear = () => window.clearTimeout(timer);
        return {
            onPointerDown: (event: React.PointerEvent) => {
                clear();
                from0 = { x: event.clientX, y: event.clientY };
                timer = window.setTimeout(() => setMenu({ track, from }), 450);
            },
            // 手指一滑（列表滚动）就别弹菜单
            onPointerMove: (event: React.PointerEvent) => {
                if (Math.abs(event.clientX - from0.x) > 8 || Math.abs(event.clientY - from0.y) > 8) clear();
            },
            onPointerUp: clear,
            onPointerLeave: clear,
            onPointerCancel: clear,
            onContextMenu: (event: React.MouseEvent) => {
                event.preventDefault();
                setMenu({ track, from });
            },
        };
    };

    const playNext = async () => {
        if (!menu) return;
        try {
            await feiniuPlayNext(menu.track);
            setAddedTip('下一首就放它');
            window.setTimeout(() => setAddedTip(''), 1800);
        } catch (e) {
            setError(e instanceof Error ? e.message : '插不进队列');
        }
        setMenu(null);
    };

    const removeFromQueue = async () => {
        if (!menu) return;
        const target = menu.track;
        setMenu(null);
        setQueue(prev => prev.filter(track => track.index !== target.index));
        try {
            await feiniuQueueRemove(target.index);
        } catch (e) {
            setError(e instanceof Error ? e.message : '移不掉');
            void loadQueue();
        }
    };

    /** 从第 index 首开始放；不可用的（NAS 上文件删了）跳过。 */
    const playFrom = async (index: number) => {
        const ordered = [...tracks.slice(index), ...tracks.slice(0, index)];
        const target = ordered.find(track => !track.unavailable);
        if (!target) {
            setError('这个歌单里的歌都放不了');
            return;
        }
        await pickTrack(target);
    };

    const pickTrack = async (track: FeiniuTrack) => {
        if (track.unavailable) return;
        setPlayingIndex(track.index);
        const result = await feiniuPlay(playlistId, track.index);
        if (!result.ok) {
            setError(result.message || '这首放不了');
            return;
        }
        onPlayed?.();
    };

    // 收藏：先点亮再请求；失败就翻回去并把原因写在列表上方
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

    const addTo = async (playlist: FeiniuPlaylist) => {
        if (!addTrack) return;
        try {
            await feiniuAddToPlaylist(playlist.id, addTrack.guid);
            setAddedTip(`已加进「${playlist.name}」`);
            setAddTrack(null);
            window.setTimeout(() => setAddedTip(''), 1800);
        } catch (e) {
            setError(e instanceof Error ? e.message : '加进歌单失败');
        }
    };

    // 搜索：结果也当作一个「歌单」进曲目页，播放时原生按同一个关键词重取，索引对得上
    const rememberQuery = (word: string) => {
        const next = [word, ...history.filter(item => item !== word)].slice(0, 8);
        setHistory(next);
        try {
            window.localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(next));
        } catch {
            // 存不进去就算了，只是没历史，不影响搜索
        }
    };

    const clearHistory = () => {
        setHistory([]);
        try {
            window.localStorage.removeItem(SEARCH_HISTORY_KEY);
        } catch {
            // 同上
        }
    };

    /** 曲目里只有歌手名，能对上首页那份歌手列表的话，名字就点得动。 */
    const artistIdOf = (name: string): string => {
        const target = name.split('/')[0]?.trim();
        if (!target) return '';
        return artists.find(artist => artist.name === target)?.id ?? '';
    };

    const submitSearch = async () => {
        const keyword = query.trim();
        if (!keyword) return;
        rememberQuery(keyword);
        await openPlaylist(`search:${keyword}`, `搜索 · ${keyword}`);
    };

    // 首页那两栏点进去：最近播放直接放，专辑进曲目页
    const playRecent = async (track: FeiniuTrack) => {
        if (track.unavailable) return;
        setPlaylistId('recent');
        setPlaylistName('最近播放');
        setPlayingIndex(track.index);
        const result = await feiniuPlay('recent', track.index);
        if (!result.ok) {
            setError(result.message || '这首放不了');
            return;
        }
        onPlayed?.();
    };

    const title = view === 'login' ? '登录飞牛' : nickname ? `飞牛 · ${nickname}` : '飞牛音乐';
    const subtitle = view === 'tracks' ? playlistName || '曲目' : view === 'login' ? '连上 NAS 取歌单' : '歌单';

    return (
        <div
            className={
                embedded
                    ? 'flex min-h-0 flex-1 flex-col overflow-hidden'
                    : home
                        ? 'fixed inset-0 z-[200] flex flex-col overflow-hidden bg-[#0b0b0d]'
                        : 'fixed inset-0 z-[200] flex items-center justify-center bg-black/60 p-4 backdrop-blur-xl'
            }
            onClick={embedded || home ? undefined : onClose}
        >
            <div
                data-testid="feiniu-sheet"
                className={
                    embedded
                        ? 'flex min-h-0 w-full flex-1 flex-col overflow-hidden'
                        : home
                            ? 'flex min-h-0 w-full flex-1 flex-col overflow-hidden bg-[#0b0b0d]'
                            : 'lite-ui-zoom flex h-[82vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-white/10 bg-zinc-900/95 shadow-2xl backdrop-blur-md'
                }
                onClick={event => event.stopPropagation()}
            >
                <div className={`flex shrink-0 items-center gap-2 border-b border-white/10 px-4 py-2.5${home && view === 'login' ? ' hidden' : ''}`}>
                    <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/10 text-sky-300">
                        <Server size={15} />
                    </span>
                    <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-semibold text-white">{title}</div>
                        <div className="truncate text-[11px] text-white/45">{subtitle}</div>
                    </div>
                    {view !== 'login' && (
                        <button
                            type="button"
                            aria-label="退出登录"
                            onClick={() => void signOut()}
                            className="rounded-lg p-1.5 text-white/55 transition-colors hover:bg-white/10 hover:text-white"
                        >
                            <LogOut size={16} />
                        </button>
                    )}
                    {view !== 'login' && (
                        <button
                            type="button"
                            aria-label="刷新"
                            onClick={() => (view === 'tracks' ? void openPlaylist(playlistId, playlistName) : void loadPlaylists())}
                            className="rounded-lg p-1.5 text-white/55 transition-colors hover:bg-white/10 hover:text-white"
                        >
                            <RefreshCw size={16} />
                        </button>
                    )}
                    {!home && !embedded && (
                        <button
                            type="button"
                            onClick={onClose}
                            aria-label="关闭飞牛"
                            className="rounded-lg p-1.5 text-white/65 transition-colors hover:bg-white/10 hover:text-white"
                        >
                            <X size={18} />
                        </button>
                    )}
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6">
                    {/* ---------------------------------------------------------- 登录 */}
                    {view === 'login' && (
                        <div className="flex min-h-full flex-col justify-center px-1 pb-10">
                            {signedIn ? (
                                <div className="feiniu-fade flex flex-col items-center gap-4 py-16">
                                    <span className="relative grid h-16 w-16 place-items-center">
                                        <span className="feiniu-ripple absolute inset-0 rounded-full border border-sky-400/60" />
                                        <span className="feiniu-check grid h-16 w-16 place-items-center rounded-full bg-sky-500 text-[#04121a]">
                                            <Check size={30} strokeWidth={3} />
                                        </span>
                                    </span>
                                    <div className="text-[15px] font-semibold text-white">已连接</div>
                                    <div className="text-[11.5px] text-white/40">{server ? '正在取你的音乐库…' : ''}</div>
                                </div>
                            ) : (
                                <>
                                    <div className="login-rise text-[10px] font-medium tracking-[0.32em] text-white/30">
                                        FOLIA · MUSIC
                                    </div>
                                    <div className="login-rise mt-3 text-[26px] font-semibold tracking-tight text-white" style={{ animationDelay: '40ms' }}>
                                        登录飞牛
                                    </div>
                                    <div className="login-rise mt-2 max-w-[300px] text-[12.5px] leading-5 text-white/45" style={{ animationDelay: '80ms' }}>
                                        连上 NAS 就能听自己的歌库。第一栏填飞牛 ID，或局域网里的 IP。
                                    </div>

                                    <div className="login-in mt-8 flex w-full flex-col gap-3">
                                        <input
                                            className={inputClass}
                                            placeholder="飞牛 ID 或 192.168.1.10"
                                            value={server}
                                            autoCapitalize="none"
                                            autoCorrect="off"
                                            onChange={event => setServer(event.target.value)}
                                        />
                                        <input
                                            className={inputClass}
                                            placeholder="账号"
                                            value={username}
                                            autoCapitalize="none"
                                            autoCorrect="off"
                                            onChange={event => setUsername(event.target.value)}
                                        />
                                        <input
                                            className={inputClass}
                                            type="password"
                                            placeholder="密码"
                                            value={password}
                                            onChange={event => setPassword(event.target.value)}
                                            onKeyDown={event => {
                                                if (event.key === 'Enter') void submitLogin();
                                            }}
                                        />
                                    </div>

                                    {error && <div className="mt-3 text-[12px] leading-5 text-red-400">{error}</div>}

                                    <button
                                        type="button"
                                        disabled={busy === 'login'}
                                        onClick={() => void submitLogin()}
                                        className="feiniu-cta mt-7 inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-sky-500 text-[15px] font-semibold text-[#04121a] transition-transform active:scale-[0.99] disabled:opacity-60"
                                    >
                                        {busy === 'login' && <Loader2 size={16} className="animate-spin" />}
                                        {busy === 'login' ? '正在连 NAS…' : '登录'}
                                    </button>

                                    <button
                                        type="button"
                                        disabled={scanning}
                                        onClick={async () => {
                                            setScanning(true);
                                            setFound([]);
                                            try {
                                                const list = await feiniuDiscover();
                                                setFound(list);
                                                if (list.length === 1) setServer(list[0]);
                                                if (!list.length) setError('这个网段里没扫到：确认 NAS 和手机在同一个 Wi-Fi');
                                            } catch (e) {
                                                setError(e instanceof Error ? e.message : '扫描失败');
                                            } finally {
                                                setScanning(false);
                                            }
                                        }}
                                        className="mt-4 inline-flex items-center justify-center gap-1.5 self-center text-[12px] text-white/45 transition-colors hover:text-white/70 disabled:opacity-50"
                                    >
                                        {scanning && <Loader2 size={12} className="animate-spin" />}
                                        {scanning ? '正在扫描局域网…' : '发现局域网内服务器'}
                                    </button>

                                    {found.length > 0 && (
                                        <div className="mt-3 flex flex-col gap-1.5">
                                            {found.map(server => (
                                                <button
                                                    key={server}
                                                    type="button"
                                                    onClick={() => setServer(server)}
                                                    className="rounded-xl bg-white/[0.06] px-3 py-2 text-left text-[12.5px] text-white/80"
                                                >
                                                    {server}
                                                </button>
                                            ))}
                                        </div>
                                    )}

                                    <div className="mt-4 text-center text-[11px] text-white/25">
                                        账号密码只在本机存一份登录凭证
                                    </div>
                                </>
                            )}
                        </div>
                    )}

                    {/* ---------------------------------------------------------- 歌单 */}
                    {view === 'playlists' && (
                        <div className="flex flex-col pt-3">
                            {error && (
                                <div className="mb-2 flex items-start gap-2 rounded-xl border border-red-400/20 bg-red-500/[0.08] px-3 py-2">
                                    <span className="min-w-0 flex-1 text-[11.5px] leading-relaxed text-red-300/90">{error}</span>
                                    <button
                                        type="button"
                                        onClick={() => void loadPlaylists()}
                                        className="shrink-0 rounded-lg px-2 py-0.5 text-[11px] text-white/60 hover:text-white"
                                    >
                                        重试
                                    </button>
                                </div>
                            )}

                            {/* 正在播放：只在真有一支队列时出现 */}
                            {queue.length > 0 && (
                                <button
                                    type="button"
                                    onClick={openQueue}
                                    className="mb-3 flex items-center gap-3 rounded-2xl border border-white/[0.07] bg-white/[0.05] px-3 py-2.5 text-left transition-colors active:bg-white/[0.09]"
                                >
                                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-white/[0.07] text-sky-300/85">
                                        <ListMusic size={16} />
                                    </span>
                                    <span className="min-w-0 flex-1">
                                        <span className="block text-[10.5px] text-white/40">正在播放 · {queue.length} 首</span>
                                        <span className="block truncate text-[13px] text-white">
                                            {queue.find(track => track.playing)?.title ?? queue[0]?.title ?? ''}
                                        </span>
                                    </span>
                                    <ChevronLeft size={15} className="shrink-0 rotate-180 text-white/30" />
                                </button>
                            )}

                            {/* 搜索：回车即搜，结果进曲目页 */}
                            <div className="relative pb-3">
                                <Search size={15} className="pointer-events-none absolute left-3 top-[13px] text-white/35" />
                                <input
                                    value={query}
                                    onChange={event => setQuery(event.target.value)}
                                    onKeyDown={event => {
                                        if (event.key === 'Enter') void submitSearch();
                                    }}
                                    placeholder="搜 NAS 上的歌"
                                    className={`${inputClass} pl-9`}
                                />
                            </div>

                            {/* 搜过的词：点一下直接再搜一次 */}
                            {history.length > 0 && !query && (
                                <div className="-mt-1 flex flex-wrap items-center gap-1.5 pb-3">
                                    {history.map(word => (
                                        <button
                                            key={`history-${word}`}
                                            type="button"
                                            onClick={() => {
                                                setQuery(word);
                                                void openPlaylist(`search:${word}`, `搜索 · ${word}`);
                                            }}
                                            className="max-w-[45%] truncate rounded-full bg-white/[0.07] px-2.5 py-1 text-[11px] text-white/60 active:opacity-70"
                                        >
                                            {word}
                                        </button>
                                    ))}
                                    <button
                                        type="button"
                                        onClick={clearHistory}
                                        className="rounded-full px-1.5 py-1 text-[11px] text-white/30 hover:text-white/60"
                                    >
                                        清空
                                    </button>
                                </div>
                            )}

                            {/* 歌手：飞牛的 /artist/list，接口没开就整栏不显示 */}
                            {artists.length > 0 && (
                                <div className="pb-4">
                                    <div className="pb-2 text-[11px] font-medium tracking-[0.08em] text-white/40">歌手</div>
                                    <div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-1 [scrollbar-width:none]">
                                        {artists.slice(0, 16).map(artist => (
                                            <button
                                                key={`artist-${artist.id}`}
                                                type="button"
                                                onClick={() => void openPlaylist(`artist:${artist.id}`, artist.name, artist.cover || '')}
                                                className="w-[68px] shrink-0 text-center active:opacity-80"
                                            >
                                                <span className="relative mx-auto block h-[68px] w-[68px] overflow-hidden rounded-full bg-white/[0.06]">
                                                    <Cover
                                                        src={artist.cover}
                                                        className="h-full w-full object-cover"
                                                        fallback={(
                                                            <span className="grid h-full w-full place-items-center text-[18px] font-medium text-white/40">
                                                                {(artist.name || '歌').slice(0, 1)}
                                                            </span>
                                                        )}
                                                    />
                                                </span>
                                                <span className="mt-1.5 block truncate text-[11.5px] text-white/85">{artist.name}</span>
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            )}


                            {busy === 'playlists' && !playlists.length && (
                                <div className="flex items-center justify-center gap-2 py-10 text-[12px] text-white/40">
                                    <Loader2 size={14} className="animate-spin" />正在取歌单…
                                </div>
                            )}
                            {!busy && !playlists.length && !error && (
                                <div className="py-10 text-center text-[12px] text-white/40">NAS 上还没有歌单</div>
                            )}

                            {/* 最近播放：飞牛的播放历史，横着滑，点一下直接放 */}
                            {recent.length > 0 && (
                                <div className="pb-4">
                                    <div className="pb-2 text-[11px] font-medium tracking-[0.08em] text-white/40">最近播放</div>
                                    <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none]">
                                        {recent.slice(0, 12).map(track => (
                                            <button
                                                key={`recent-${track.guid}-${track.index}`}
                                                type="button"
                                                disabled={track.unavailable}
                                                onClick={() => void playRecent(track)}
                                                className="w-[104px] shrink-0 text-left active:opacity-80 disabled:opacity-40"
                                            >
                                                <span className="relative block aspect-square overflow-hidden rounded-xl bg-white/[0.06]">
                                                    <Cover
                                                        src={track.cover}
                                                        className="h-full w-full object-cover"
                                                        fallback={(
                                                            <span className="grid h-full w-full place-items-center text-white/25">
                                                                <Disc3 size={24} />
                                                            </span>
                                                        )}
                                                    />
                                                    {playingIndex === track.index && playlistId === 'recent' && (
                                                        <span className="absolute inset-0 grid place-items-center bg-black/40 text-white">
                                                            <ListMusic size={18} />
                                                        </span>
                                                    )}
                                                </span>
                                                <span className="mt-1.5 block truncate text-[12px] text-white/90">{track.title}</span>
                                                <span className="block truncate text-[10.5px] text-white/45">{track.artist}</span>
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            )}

                            {/* 最近添加专辑：点进去看这张专辑的歌 */}
                            {albums.length > 0 && (
                                <div className="pb-4">
                                    <div className="pb-2 text-[11px] font-medium tracking-[0.08em] text-white/40">最近添加专辑</div>
                                    <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none]">
                                        {albums.map(album => (
                                            <button
                                                key={`album-${album.id}`}
                                                type="button"
                                                onClick={() => void openPlaylist(`album:${album.id}`, album.name, album.cover || '')}
                                                className="w-[104px] shrink-0 text-left active:opacity-80"
                                            >
                                                <span className="relative block aspect-square overflow-hidden rounded-xl bg-white/[0.06]">
                                                    <Cover
                                                        src={album.cover}
                                                        className="h-full w-full object-cover"
                                                        fallback={(
                                                        <span className="grid h-full w-full place-items-center text-white/25">
                                                                <Disc3 size={26} />
                                                            </span>
                                                        )}
                                                    />
                                                </span>
                                                <span className="mt-1.5 block truncate text-[12px] text-white/90">{album.name}</span>
                                                <span className="block truncate text-[10.5px] text-white/45">{album.artist}</span>
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            )}

                            <div className="grid grid-cols-2 gap-2.5 pb-2">
                                <button
                                    type="button"
                                    onClick={() => void openPlaylist(ALL_TRACKS, '全部歌曲')}
                                    className="flex h-[64px] items-center gap-3 rounded-2xl border border-white/[0.07] bg-white/[0.05] px-3 text-left transition-colors active:bg-white/[0.09]"
                                >
                                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-white/[0.07] text-sky-300/80">
                                        <Disc3 size={17} />
                                    </span>
                                    <span className="min-w-0 flex-1">
                                        <span className="block truncate text-[13.5px] font-medium text-white">全部歌曲</span>
                                        <span className="block truncate text-[10.5px] text-white/45">整个曲库</span>
                                    </span>
                                </button>

                                <button
                                    type="button"
                                    onClick={() => void openPlaylist('favorites', '我喜欢的')}
                                    className="flex h-[64px] items-center gap-3 rounded-2xl border border-white/[0.07] bg-white/[0.05] px-3 text-left transition-colors active:bg-white/[0.09]"
                                >
                                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-white/[0.07] text-rose-300/80">
                                        <Heart size={17} />
                                    </span>
                                    <span className="min-w-0 flex-1">
                                        <span className="block truncate text-[13.5px] font-medium text-white">我喜欢的</span>
                                        <span className="block truncate text-[10.5px] text-white/45">
                                            {favs.size ? `${favs.size} 首` : '收藏'}
                                        </span>
                                    </span>
                                </button>
                            </div>

                            <div className="pb-2 pt-1 text-[11px] font-medium tracking-[0.08em] text-white/40">歌单</div>

                            <div className="grid grid-cols-2 gap-2.5">
                                {playlists.map(playlist => (
                                    <button
                                        key={playlist.id}
                                        type="button"
                                        onClick={() => void openPlaylist(playlist.id, playlist.name, playlist.cover || '')}
                                        className="relative aspect-square overflow-hidden rounded-2xl border border-white/[0.06] bg-white/[0.05] text-left transition-opacity active:opacity-90"
                                    >
                                        <Cover
                                            src={playlist.cover}
                                            className="absolute inset-0 h-full w-full object-cover"
                                            fallback={(
                                                // NAS 上确实没有可用的封面：按歌单名散一个色，别留一块死黑
                                                <span
                                                    className="absolute inset-0 grid place-items-center text-[34px] font-semibold text-white/45"
                                                    style={{ background: gradientOf(playlist.name) }}
                                                >
                                                    {(playlist.name || '歌').slice(0, 1)}
                                                </span>
                                            )}
                                        />
                                        <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/35 to-transparent px-3 pb-2.5 pt-10">
                                            <span className="block truncate text-[13px] font-medium text-white">{playlist.name}</span>
                                            <span className="block truncate text-[10.5px] text-white/50">
                                                {playlist.trackCount ? `${playlist.trackCount} 首` : '歌单'}
                                            </span>
                                        </span>
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}

                    {/* ---------------------------------------------------------- 正在播放 */}
                    {view === 'queue' && (
                        <div className="flex flex-col pt-2">
                            <div className="mb-1 flex items-center gap-2">
                                <button
                                    type="button"
                                    onClick={() => setView('playlists')}
                                    className="inline-flex items-center gap-1 rounded-lg px-1 py-1 text-[12px] text-white/50 hover:text-white"
                                >
                                    <ChevronLeft size={14} />歌单
                                </button>
                                <span className="ml-auto text-[11px] text-white/35">{queue.length} 首</span>
                                <button
                                    type="button"
                                    aria-label="刷新队列"
                                    onClick={() => void loadQueue()}
                                    className="grid h-7 w-7 place-items-center rounded-full text-white/35 hover:bg-white/10 hover:text-white"
                                >
                                    <RefreshCw size={13} />
                                </button>
                            </div>

                            {error && <div className="pb-2 text-[11.5px] text-red-300/90">{error}</div>}
                            {!queue.length && (
                                <div className="py-12 text-center text-[12px] text-white/40">现在没有在放 NAS 上的歌</div>
                            )}

                            {queue.map(track => (
                                <button
                                    key={`queue-${track.guid}-${track.index}`}
                                    type="button"
                                    onClick={() => void jumpTo(track.index)}
                                    {...press(track, 'queue')}
                                    className={`flex min-h-12 items-center gap-3 rounded-xl px-1 py-1.5 text-left transition-colors${
                                        track.playing ? ' bg-white/[0.08]' : ' hover:bg-white/[0.06]'
                                    }`}
                                >
                                    <Cover
                                        src={track.cover}
                                        className="h-10 w-10 shrink-0 rounded-lg object-cover"
                                        fallback={(
                                            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-white/[0.07] text-white/50">
                                                <ListMusic size={15} />
                                            </span>
                                        )}
                                    />
                                    <span className="min-w-0 flex-1">
                                        <span className={`block truncate text-[13.5px]${track.playing ? ' text-sky-300' : ' text-white'}`}>
                                            {track.title}
                                        </span>
                                        <span className="block truncate text-[10.5px] text-white/40">
                                            {[track.artist, mmss(track.duration)].filter(Boolean).join(' · ')}
                                        </span>
                                    </span>
                                    {track.playing && <span className="shrink-0 text-[10px] text-sky-300/80">在放</span>}
                                </button>
                            ))}
                        </div>
                    )}

                    {/* ---------------------------------------------------------- 曲目 */}
                    {view === 'tracks' && (
                        <div className="flex flex-col pt-2">
                            <button
                                type="button"
                                onClick={() => setView('playlists')}
                                className="mb-1 inline-flex items-center gap-1 self-start rounded-lg px-1 py-1 text-[12px] text-white/50 hover:text-white"
                            >
                                <ChevronLeft size={14} />歌单
                            </button>

                            {/* 这一页的头：歌单名 + 几首 + 总时长，右边两个直接开播 */}
                            <div className="mb-1 flex items-end gap-3 px-1">
                                {playlistCover && (
                                    <Cover
                                        src={playlistCover}
                                        className="h-14 w-14 shrink-0 rounded-xl object-cover"
                                        fallback={null}
                                    />
                                )}
                                <div className="min-w-0 flex-1">
                                    <div className="truncate text-[17px] font-semibold text-white">{playlistName}</div>
                                    <div className="mt-0.5 text-[11px] text-white/45">
                                        {tracks.length ? `${tracks.length} 首 · ${mmss(tracks.reduce((sum, track) => sum + (track.duration || 0), 0))}` : '还没有歌'}
                                    </div>
                                </div>
                                {tracks.length > 0 && (
                                    <div className="flex shrink-0 items-center gap-1.5">
                                        <button
                                            type="button"
                                            aria-label="全部播放"
                                            onClick={() => void playFrom(0)}
                                            className="grid h-9 w-9 place-items-center rounded-full bg-white/10 text-white active:scale-95"
                                        >
                                            <Play size={15} />
                                        </button>
                                        <button
                                            type="button"
                                            aria-label="随机播放"
                                            onClick={() => void playFrom(Math.floor(Math.random() * tracks.length))}
                                            className="grid h-9 w-9 place-items-center rounded-full bg-white/[0.07] text-white/70 active:scale-95"
                                        >
                                            <Shuffle size={15} />
                                        </button>
                                    </div>
                                )}
                            </div>

                            {/* 排序：只影响显示顺序，播放队列还是 NAS 给的顺序 */}
                            {tracks.length > 1 && (
                                <div className="-mx-1 flex items-center gap-1 overflow-x-auto px-1 pb-2 [scrollbar-width:none]">
                                    {([
                                        ['default', '默认'],
                                        ['added', '最近添加'],
                                        ['title', '标题'],
                                        ['artist', '歌手'],
                                        ['album', '专辑'],
                                    ] as const).map(([key, label]) => (
                                        <button
                                            key={`sort-${key}`}
                                            type="button"
                                            onClick={() => setSort(key)}
                                            className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] transition-colors${
                                                sort === key ? ' bg-white/[0.14] text-white' : ' text-white/45 hover:text-white/75'
                                            }`}
                                        >
                                            {label}
                                        </button>
                                    ))}
                                </div>
                            )}

                            {error && (
                                <div className="mb-2 flex items-start gap-2 rounded-xl border border-red-400/20 bg-red-500/[0.08] px-3 py-2">
                                    <span className="min-w-0 flex-1 text-[11.5px] leading-relaxed text-red-300/90">{error}</span>
                                    <button
                                        type="button"
                                        onClick={() => void openPlaylist(playlistId, playlistName, playlistCover)}
                                        className="shrink-0 rounded-lg px-2 py-0.5 text-[11px] text-white/60 hover:text-white"
                                    >
                                        重试
                                    </button>
                                </div>
                            )}
                            {addedTip && <div className="pb-2 text-[12px] text-emerald-400">{addedTip}</div>}

                            {sortedTracks.map(track => {
                                const playing = track.index === playingIndex;
                                return (
                                    <div
                                        key={track.guid || track.index}
                                        role="button"
                                        tabIndex={0}
                                        {...press(track, 'tracks')}
                                        onClick={() => void pickTrack(track)}
                                        onKeyDown={event => {
                                            if (event.key === 'Enter') void pickTrack(track);
                                        }}
                                        className={`flex min-h-12 items-center gap-3 rounded-xl px-1 py-1.5 text-left transition-colors${
                                            playing ? ' bg-white/[0.08]' : ''
                                        }${track.unavailable ? ' opacity-45' : ' hover:bg-white/[0.06]'}`}
                                    >
                                        <Cover
                                            src={track.cover}
                                            className="h-10 w-10 shrink-0 rounded-lg object-cover"
                                            fallback={(
                                                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-white/[0.07] text-white/60">
                                                    <ListMusic size={16} />
                                                </span>
                                            )}
                                        />
                                        <span className="min-w-0 flex-1">
                                            <span
                                                className={`block truncate text-[14px]${playing ? ' text-sky-300' : ' text-white'}`}
                                            >
                                                {track.title || '未命名'}
                                            </span>
                                            <span className="block truncate text-[11px] text-white/40">
                                                {track.unavailable
                                                    ? '文件已不在 NAS 上'
                                                    : (
                                                        <>
                                                            {artistIdOf(track.artist) ? (
                                                                <span
                                                                    role="button"
                                                                    tabIndex={0}
                                                                    className="text-white/60 underline decoration-white/20 underline-offset-2"
                                                                    onClick={event => {
                                                                        event.stopPropagation();
                                                                        const id = artistIdOf(track.artist);
                                                                        if (id) void openPlaylist(`artist:${id}`, track.artist);
                                                                    }}
                                                                >
                                                                    {track.artist}
                                                                </span>
                                                            ) : track.artist}
                                                            {[track.album, mmss(track.duration)].filter(Boolean).map(part => ` · ${part}`).join('')}
                                                        </>
                                                    )}
                                            </span>
                                        </span>
                                        <button
                                            type="button"
                                            aria-label={`把 ${track.title || '这首'} 加进歌单`}
                                            onClick={event => {
                                                event.stopPropagation();
                                                setAddTrack(track);
                                                if (!playlists.length) void loadPlaylists();
                                            }}
                                            className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-white/40 transition-colors hover:bg-white/10 hover:text-white active:scale-95"
                                        >
                                            <Plus size={16} />
                                        </button>
                                        <button
                                            type="button"
                                            aria-label={favs.has(track.guid) ? `取消收藏 ${track.title || '这首'}` : `收藏 ${track.title || '这首'}`}
                                            onClick={event => {
                                                event.stopPropagation();
                                                void toggleFav(track);
                                            }}
                                            className={`grid h-8 w-8 shrink-0 place-items-center rounded-full transition-colors active:scale-95 ${
                                                favs.has(track.guid)
                                                    ? 'text-rose-400 hover:bg-white/10'
                                                    : 'text-white/40 hover:bg-white/10 hover:text-white'
                                            }`}
                                        >
                                            <Heart size={16} fill={favs.has(track.guid) ? 'currentColor' : 'none'} />
                                        </button>
                                        <button
                                            type="button"
                                            aria-label={`看 ${track.title || '这首'} 的 MV`}
                                            onClick={event => {
                                                event.stopPropagation();
                                                openMv(track.title, track.artist);
                                            }}
                                            className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-white/50 transition-colors hover:bg-white/10 hover:text-white active:scale-95"
                                        >
                                            <Clapperboard size={16} />
                                        </button>
                                    </div>
                                );
                            })}

                            {busy === 'tracks' && (
                                <div className="flex items-center justify-center gap-2 py-10 text-[12px] text-white/40">
                                    <Loader2 size={14} className="animate-spin" />正在取曲目…
                                </div>
                            )}
                            {!busy && !tracks.length && !error && (
                                <div className="flex flex-col items-center gap-2 py-12 text-[12px] text-white/40">
                                    <ListMusic size={18} />
                                    这个歌单是空的
                                </div>
                            )}

                            {/* 长按菜单：曲目行和队列行共用这一块 */}
                            {menu && createPortal(
                                <div
                                    className="fixed inset-0 z-[300] flex items-end justify-center bg-black/55 p-4 backdrop-blur-sm"
                                    onClick={() => setMenu(null)}
                                >
                                    <div
                                        className="lite-ui-zoom w-full max-w-sm overflow-hidden rounded-2xl border border-white/10 bg-zinc-900/95 shadow-2xl"
                                        onClick={event => event.stopPropagation()}
                                    >
                                        <div className="border-b border-white/[0.07] px-4 pb-2.5 pt-3">
                                            <div className="truncate text-[13.5px] font-medium text-white">{menu.track.title}</div>
                                            <div className="truncate text-[11px] text-white/40">
                                                {[menu.track.artist, menu.track.album].filter(Boolean).join(' · ')}
                                            </div>
                                        </div>
                                        {menu.from === 'tracks' ? (
                                            <>
                                                <button
                                                    type="button"
                                                    onClick={() => void playNext()}
                                                    className="flex w-full items-center gap-3 px-4 py-3 text-left text-[13.5px] text-white hover:bg-white/[0.06]"
                                                >
                                                    <Play size={15} className="text-white/50" />下一首播放
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setAddTrack(menu.track);
                                                        setMenu(null);
                                                    }}
                                                    className="flex w-full items-center gap-3 px-4 py-3 text-left text-[13.5px] text-white hover:bg-white/[0.06]"
                                                >
                                                    <Plus size={15} className="text-white/50" />加进歌单
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        void toggleFav(menu.track);
                                                        setMenu(null);
                                                    }}
                                                    className="flex w-full items-center gap-3 px-4 py-3 text-left text-[13.5px] text-white hover:bg-white/[0.06]"
                                                >
                                                    <Heart size={15} className={favs.has(menu.track.guid) ? 'text-rose-300' : 'text-white/50'} />
                                                    {favs.has(menu.track.guid) ? '取消收藏' : '收藏'}
                                                </button>
                                            </>
                                        ) : (
                                            <>
                                                <button
                                                    type="button"
                                                    onClick={() => void jumpTo(menu.track.index)}
                                                    className="flex w-full items-center gap-3 px-4 py-3 text-left text-[13.5px] text-white hover:bg-white/[0.06]"
                                                >
                                                    <Play size={15} className="text-white/50" />放这首
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => void removeFromQueue()}
                                                    className="flex w-full items-center gap-3 px-4 py-3 text-left text-[13.5px] text-red-300 hover:bg-white/[0.06]"
                                                >
                                                    <X size={15} className="text-red-300/70" />从队列移除
                                                </button>
                                            </>
                                        )}
                                        <button
                                            type="button"
                                            onClick={() => setMenu(null)}
                                            className="w-full border-t border-white/[0.07] px-4 py-3 text-[13px] text-white/45 hover:bg-white/[0.04]"
                                        >
                                            取消
                                        </button>
                                    </div>
                                </div>,
                                document.body,
                            )}

                            {/* 选一个歌单：只列真歌单（收藏、全部歌曲不是可写目标） */}
                            {addTrack && createPortal(
                                <div className="fixed inset-0 z-[300] flex items-end justify-center bg-black/60 p-4 backdrop-blur-sm" onClick={() => setAddTrack(null)}>
                                    <div
                                        className="lite-ui-zoom max-h-[60vh] w-full max-w-sm overflow-y-auto rounded-2xl border border-white/10 bg-zinc-900/95 p-3 shadow-2xl"
                                        onClick={event => event.stopPropagation()}
                                    >
                                        <div className="px-1 pb-2 text-[12px] text-white/55">
                                            把「{addTrack.title}」加进
                                        </div>
                                        {playlists.length ? playlists.map(playlist => (
                                            <button
                                                key={`add-${playlist.id}`}
                                                type="button"
                                                onClick={() => void addTo(playlist)}
                                                className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-white/[0.06] active:opacity-80"
                                            >
                                                {playlist.cover ? (
                                                    <img src={playlist.cover} alt="" className="h-9 w-9 shrink-0 rounded-lg object-cover" />
                                                ) : (
                                                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-white/[0.07] text-white/40">
                                                        <ListMusic size={15} />
                                                    </span>
                                                )}
                                                <span className="min-w-0 flex-1 truncate text-[13px] text-white">{playlist.name}</span>
                                                <span className="shrink-0 text-[10.5px] text-white/40">{playlist.trackCount || 0} 首</span>
                                            </button>
                                        )) : (
                                            <div className="px-1 py-6 text-center text-[12px] text-white/40">还没有可以加的单</div>
                                        )}
                                    </div>
                                </div>,
                                document.body,
                            )}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}