import { useEffect, useState } from 'react';
import { ChevronLeft, Clapperboard, Disc3, Library, ListMusic, Loader2, LogOut, RefreshCw, Server } from 'lucide-react';
import { GroupLine } from '@/components/panelTab/shell/GroupLine';
import { PanelRow } from '@/components/panelTab/shell/PanelRow';
import { PanelIconButton } from '@/components/panelTab/shell/PanelIconButton';
import '@/components/login/login.css';
import {
    feiniuLogin,
    feiniuLogout,
    feiniuPlay,
    feiniuPlaylists,
    feiniuState,
    feiniuTracks,
    openMv,
    type FeiniuPlaylist,
    type FeiniuTrack,
} from '../bridge';

// src/panel/LiteLibraryTab.tsx
// 面板里的「飞牛」页：NAS 上的歌单、曲目和 MV。
//
// 版面沿用原版登录窗口的那套观感（login.css 的进场曲线 + 面板的 PanelRow / 分隔线），
// 但内容是 Lite 自己的：账号密码登 NAS，登录后列歌单，点开列曲目，点一首整张列表进队列、
// 由原生播放器接着放；每行右边那颗 MV 拿歌名 + 歌手去四家片源里找同一支。
//
// 取数全在原生的 FeiniuApi（同一个实现，和以前那个独立页面共用），这里只负责画和点。

type View = 'login' | 'playlists' | 'tracks';

const ALL_TRACKS = 'all-tracks';

const inputClass =
    'h-11 w-full rounded-xl border border-[var(--st-line)] bg-[var(--st-fill)] px-3 text-sm text-[color:var(--st-t1)] outline-none placeholder:text-[color:var(--st-t3)] focus:border-[color:var(--st-accent)]';

const mmss = (ms: number): string => {
    if (!ms || ms <= 0) return '';
    const total = Math.round(ms / 1000);
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};

export default function LiteLibraryTab() {
    const initial = feiniuState();
    const [view, setView] = useState<View>(initial.loggedIn ? 'playlists' : 'login');
    const [server, setServer] = useState(initial.server);
    const [username, setUsername] = useState('');
    const [password, setPassword] = useState('');
    const [nickname, setNickname] = useState(initial.nickname);
    const [busy, setBusy] = useState('');
    const [error, setError] = useState('');
    const [playlists, setPlaylists] = useState<FeiniuPlaylist[]>([]);
    const [playlistId, setPlaylistId] = useState('');
    const [playlistName, setPlaylistName] = useState('');
    const [tracks, setTracks] = useState<FeiniuTrack[]>([]);
    const [playingIndex, setPlayingIndex] = useState(-1);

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
    };

    useEffect(() => {
        if (view === 'playlists' && !playlists.length) void loadPlaylists();
        // 只在进入歌单页时拉一次；之后靠右上角的刷新
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [view]);

    const openPlaylist = async (id: string, name: string) => {
        setPlaylistId(id);
        setPlaylistName(name);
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
        setView('playlists');
        setPlaylists([]);
    };

    const signOut = async () => {
        await feiniuLogout();
        setNickname('');
        setPlaylists([]);
        setTracks([]);
        setView('login');
    };

    const pickTrack = async (track: FeiniuTrack) => {
        if (track.unavailable) return;
        setPlayingIndex(track.index);
        await feiniuPlay(playlistId, track.index);
    };

    // ---------------------------------------------------------------- 登录

    if (view === 'login') {
        return (
            <div className="flex flex-col gap-3 px-1 pb-4">
                <div className="login-rise flex flex-col items-center gap-2 pt-6 text-center">
                    <span className="grid h-12 w-12 place-items-center rounded-2xl bg-[var(--st-fill)] text-[color:var(--st-accent)]">
                        <Server size={22} />
                    </span>
                    <div className="text-base font-semibold text-[color:var(--st-t1)]">登录飞牛</div>
                    <div className="max-w-[260px] text-[12px] leading-5 text-[color:var(--st-t2)]">
                        连上 NAS 就能取歌单。地址只填 IP 也行，端口默认 5666。
                    </div>
                </div>

                <div className="login-in flex flex-col gap-2.5">
                    <input
                        className={inputClass}
                        placeholder="192.168.1.10:5666"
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

                {error && <div className="px-1 text-[12px] text-red-400">{error}</div>}

                <button
                    type="button"
                    disabled={busy === 'login'}
                    onClick={() => void submitLogin()}
                    className="mt-1 inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-[var(--st-accent)] text-[14px] font-semibold text-[color:var(--st-on-accent)] transition-opacity active:opacity-85 disabled:opacity-60"
                >
                    {busy === 'login' && <Loader2 size={15} className="animate-spin" />}
                    {busy === 'login' ? '正在连 NAS…' : '登录'}
                </button>
            </div>
        );
    }

    // ---------------------------------------------------------------- 歌单

    if (view === 'playlists') {
        return (
            <div className="flex flex-col pb-4">
                <PanelRow label={nickname ? `飞牛 · ${nickname}` : '飞牛音乐'} hint="点歌单看曲目">
                    <PanelIconButton label="刷新歌单" onClick={() => void loadPlaylists()}>
                        {busy === 'playlists' ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />}
                    </PanelIconButton>
                    <PanelIconButton label="退出登录" onClick={() => void signOut()}>
                        <LogOut size={15} />
                    </PanelIconButton>
                </PanelRow>

                {error && <div className="px-1 pb-1 text-[12px] text-red-400">{error}</div>}

                <button
                    type="button"
                    onClick={() => void openPlaylist(ALL_TRACKS, '全部歌曲')}
                    className="flex min-h-12 items-center gap-3 rounded-xl px-1 py-1.5 text-left hover:bg-[var(--st-fill)]"
                >
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-[var(--st-fill)] text-[color:var(--st-t2)]">
                        <Disc3 size={17} />
                    </span>
                    <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm text-[color:var(--st-t1)]">全部歌曲</span>
                        <span className="block truncate text-xs text-[color:var(--st-t3)]">整个曲库</span>
                    </span>
                </button>

                <GroupLine />

                {busy === 'playlists' && !playlists.length && (
                    <div className="flex items-center justify-center gap-2 py-8 text-[12px] text-[color:var(--st-t3)]">
                        <Loader2 size={14} className="animate-spin" />正在取歌单…
                    </div>
                )}
                {!busy && !playlists.length && !error && (
                    <div className="py-8 text-center text-[12px] text-[color:var(--st-t3)]">NAS 上还没有歌单</div>
                )}

                {playlists.map(playlist => (
                    <button
                        key={playlist.id}
                        type="button"
                        onClick={() => void openPlaylist(playlist.id, playlist.name)}
                        className="flex min-h-12 items-center gap-3 rounded-xl px-1 py-1.5 text-left hover:bg-[var(--st-fill)]"
                    >
                        {playlist.cover ? (
                            <img src={playlist.cover} alt="" className="h-10 w-10 shrink-0 rounded-lg object-cover" />
                        ) : (
                            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-[var(--st-fill)] text-[color:var(--st-t2)]">
                                <ListMusic size={17} />
                            </span>
                        )}
                        <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm text-[color:var(--st-t1)]">{playlist.name}</span>
                            <span className="block truncate text-xs text-[color:var(--st-t3)]">
                                {playlist.trackCount ? `${playlist.trackCount} 首` : '歌单'}
                            </span>
                        </span>
                    </button>
                ))}
            </div>
        );
    }

    // ---------------------------------------------------------------- 曲目

    return (
        <div className="flex flex-col pb-4">
            <PanelRow
                label={playlistName || '曲目'}
                hint={busy === 'tracks' ? '正在取曲目…' : `${tracks.length} 首`}
            >
                <PanelIconButton label="返回歌单" onClick={() => setView('playlists')}>
                    <ChevronLeft size={16} />
                </PanelIconButton>
            </PanelRow>

            {error && <div className="px-1 pb-1 text-[12px] text-red-400">{error}</div>}

            {tracks.map(track => {
                const playing = track.index === playingIndex;
                return (
                    <div
                        key={track.guid || track.index}
                        role="button"
                        tabIndex={0}
                        onClick={() => void pickTrack(track)}
                        onKeyDown={event => {
                            if (event.key === 'Enter') void pickTrack(track);
                        }}
                        className={`flex min-h-12 items-center gap-3 rounded-xl px-1 py-1.5 text-left transition-colors${
                            playing ? ' bg-[var(--st-fill)]' : ''
                        }${track.unavailable ? ' opacity-45' : ' hover:bg-[var(--st-fill)]'}`}
                    >
                        {track.cover ? (
                            <img src={track.cover} alt="" className="h-10 w-10 shrink-0 rounded-lg object-cover" />
                        ) : (
                            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-[var(--st-fill)] text-[color:var(--st-t2)]">
                                <ListMusic size={16} />
                            </span>
                        )}
                        <span className="min-w-0 flex-1">
                            <span
                                className={`block truncate text-sm${
                                    playing ? ' text-[color:var(--st-accent)]' : ' text-[color:var(--st-t1)]'
                                }`}
                            >
                                {track.title || '未命名'}
                            </span>
                            <span className="block truncate text-xs text-[color:var(--st-t3)]">
                                {track.unavailable
                                    ? '文件已不在 NAS 上'
                                    : [track.artist, track.album, mmss(track.duration)].filter(Boolean).join(' · ') || '—'}
                            </span>
                        </span>
                        <button
                            type="button"
                            aria-label={`看 ${track.title || '这首'} 的 MV`}
                            onClick={event => {
                                event.stopPropagation();
                                openMv(track.title, track.artist);
                            }}
                            className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[color:var(--st-t2)] transition-colors hover:bg-[var(--st-line)] hover:text-[color:var(--st-t1)] active:scale-95"
                        >
                            <Clapperboard size={16} />
                        </button>
                    </div>
                );
            })}

            {busy === 'tracks' && (
                <div className="flex items-center justify-center gap-2 py-8 text-[12px] text-[color:var(--st-t3)]">
                    <Loader2 size={14} className="animate-spin" />正在取曲目…
                </div>
            )}
            {!busy && !tracks.length && !error && (
                <div className="flex flex-col items-center gap-2 py-10 text-[12px] text-[color:var(--st-t3)]">
                    <Library size={18} />
                    这个歌单是空的
                </div>
            )}
        </div>
    );
}