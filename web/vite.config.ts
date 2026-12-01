import path from 'path';
import { fileURLToPath } from 'url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const folia = path.resolve(
    process.env.FOLIA_MAJOR_PATH || path.join(__dirname, '../../folia-major'),
);

/**
 * Folia-Lite 的 WebView 前端：界面完全复用原版 Folia 的组件（电台墙、播放页、播放胶囊、面板），
 * 数据来自原生 Kotlin 桥。原版仓库保持只读，不改动任何文件；这里只补原版构建时用到的东西
 * （@ 别名、音源共用包、繁体语言虚拟模块）。
 */
export default defineConfig({
    root: path.resolve(__dirname, 'src'),
    base: './',
    plugins: [
        react(),
        {
            name: 'folia-lite-random-pool-ui',
            transform(code: string, id: string) {
                if (!id.replace(/\\/g, '/').endsWith('random/useRandomPool.ts')) return null;
                return code
                    .replace('.filter(entry => BUILTIN_MODES.has(entry.mode))', '.filter(entry => BUILTIN_MODES.has(entry.mode) || entry.mode.startsWith(\'mod:\'))')
                    .replace('const allOn = modes.length === BUILTIN_VISUALIZER_MODES.length;', 'const allOn = modes.length === options.length;')
                    .replace('setModes(BUILTIN_VISUALIZER_MODES);', "setModes(VISUALIZER_REGISTRY.filter(entry => BUILTIN_MODES.has(entry.mode) || entry.mode.startsWith('mod:')).map(entry => entry.mode));")
                    .replace('total: BUILTIN_VISUALIZER_MODES.length', 'total: options.length');
            },
        },
        {
            name: 'folia-lite-random-mod-modes',
            transform(code: string, id: string) {
                if (!id.replace(/\\/g, '/').endsWith('randomVisualizerModes.ts')) return null;
                return code.replace(
                    'const modes = BUILTIN_VISUALIZER_MODES.filter(mode => selected.has(mode));',
                    "const modes = [...BUILTIN_VISUALIZER_MODES.filter(mode => selected.has(mode)), ...Array.from(selected).filter(mode => typeof mode === 'string' && mode.startsWith('mod:'))];",
                );
            },
        },
        {
            name: 'folia-lite-mod-mode-persist',
            transform(code: string, id: string) {
                if (!id.replace(/\\/g, '/').endsWith('visualizerSettingsPersistence.ts')) return null;
                return code.replace(
                    'return isBuiltinVisualizerMode(saved) ? saved : DEFAULT_VISUALIZER_MODE;',
                    "return typeof saved === 'string' && (saved.startsWith('mod:') || isBuiltinVisualizerMode(saved)) ? saved : DEFAULT_VISUALIZER_MODE;",
                );
            },
        },
        {
            name: 'folia-lite-sonnet-safe-area',
            transform(code: string, id: string) {
                if (!id.replace(/\\/g, '/').endsWith('sonnet/sonnetSceneBuilder.ts')) return null;
                return code.replace(
                    'descText.position.set(width - 20, 20);',
                    "descText.position.set(width - 20 - (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--lite-safe-right')) || 0), 20 + (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--lite-safe-top')) || 0));",
                );
            },
        },
        {
            name: 'folia-lite-locale',
            resolveId(id: string) {
                if (id === 'virtual:folia-locale-zh-TW') return '\0folia-lite-locale';
                if (id === 'virtual:icu-folia-dict') return '\0lite-icu-dict';
                if (id === 'virtual:icu-folia-hmm') return '\0lite-icu-hmm';
                return null;
            },
            load(id: string) {
                if (id === '\0folia-lite-locale') return 'export default {};';
                if (id === '\0lite-icu-dict') return 'export const DICT_WORDS = []; export const DICT_FREQS = []; export const DICT_TOTAL = 0;';
                if (id === '\0lite-icu-hmm') return 'export const HMM_START = {}; export const HMM_TRANS = {}; export const HMM_EMIT = {};';
                return null;
            },
        },
    ],
    resolve: {
        alias: {
            '@': path.join(folia, 'src'),
            '@folia/folium-source-kit': path.join(folia, 'packages/folium-source-kit/src/index.ts'),
        },
    },
    css: {
        postcss: path.join(folia, 'postcss.config.js'),
    },
    server: {
        // 原子保存会在文件旁建临时目录；监听它会让 dev 服务器的 watcher 直接崩掉。
        watch: { ignored: ['**/*.tmpdir/**'] },
    },
    define: {
        __APP_VERSION__: JSON.stringify('1.0.7'),
        __BUILD_COMMIT__: JSON.stringify('lite'),
        __BUILD_REPO__: JSON.stringify('folia-lite'),
        __BUILD_KIND__: JSON.stringify('lite'),
        __COMMIT_HASH__: JSON.stringify('lite'),
        __GIT_BRANCH__: JSON.stringify('lite'),
        __APP_VERSION_LABEL__: JSON.stringify('1.0.7'),
        __BUILD_HOST__: JSON.stringify(''),
    },
    build: {
        outDir: path.resolve(__dirname, '../app/src/main/assets/webui'),
        emptyOutDir: true,
        target: 'es2020',
        cssCodeSplit: false,
        chunkSizeWarningLimit: 8192,
    },
});
