import { useTypographySettingsStore } from '@/stores/useTypographySettingsStore';

// src/app/modFontInjection.ts
// 模组舞台页是独立文档：提示词这类样式把 Pixi 运行时塞进 iframe.srcdoc，宿主文档里的
// @font-face 不会跟进去，而模组只能从主题里拿到字体族名（Lite 的上传字体是
// FoliaLiteNativeFont，原版桌面版是 IndexedDB 里的 FoliaUploadedLyricsFont_*）。
// 结果就是「歌词字体」换过以后，这些模组仍然画系统字体。这里在宿主侧统一补：
// 把宿主文档里所有 @font-face 抄进每个模组 iframe，字体换掉后再同步一遍。

const STYLE_ID = 'lite-mod-font-faces';
const LOAD_SCRIPT_ID = 'lite-mod-font-load';

/** 宿主文档里所有 @font-face（含 @media / @supports / @layer 里的）。 */
const collectFontFaceRules = (): string => {
    const parts: string[] = [];
    const seen = new Set<string>();
    const visit = (rule: CSSRule) => {
        if (rule.type === 5 || rule.constructor?.name === 'CSSFontFaceRule') {
            const text = rule.cssText;
            if (!seen.has(text)) {
                seen.add(text);
                parts.push(text);
            }
            return;
        }
        const nested = (rule as CSSGroupingRule).cssRules;
        if (nested) {
            for (const child of Array.from(nested)) visit(child);
        }
    };
    for (const sheet of Array.from(document.styleSheets)) {
        let rules: CSSRuleList | null = null;
        try {
            rules = sheet.cssRules;
        } catch {
            // 跨域样式表读不到规则，跳过。
            continue;
        }
        if (!rules) continue;
        for (const rule of Array.from(rules)) visit(rule);
    }
    return parts.join('\n');
};

/**
 * 需要提前取字形的族名。
 *
 * 只暖当前上传的那份字体：它是磁盘上的中文字体，几 MB 到十几 MB，等 Pixi 画第一句时再加载
 * 会让第一句先落回系统字体。衬线那种 CDN 字体不主动拉，模组真用到时浏览器自己会取，免得
 * 每个舞台页都多下几 MB。
 */
const warmFamilies = (): string[] => {
    const family = useTypographySettingsStore.getState().lyricsCustomFont?.family;
    return family ? [family] : [];
};

const loadFonts = (fonts: FontFaceSet | null | undefined, families: string[]) => {
    if (!fonts?.load) return;
    families.forEach(family => {
        try {
            void fonts.load(`16px "${family.replace(/"/g, '\\"')}"`).catch(() => {});
        } catch {
            // 字体名不合法时交给舞台自己处理。
        }
    });
};

const styleTag = (css: string) => `<style id="${STYLE_ID}">${css.replace(/<\/style/gi, '<\\/style')}</style>`;
const scriptTag = (families: string[]) => (families.length === 0 ? '' : `<script id="${LOAD_SCRIPT_ID}">(function(){try{var f=${JSON.stringify(families)};for(var i=0;i<f.length;i+=1){document.fonts.load('16px "'+f[i].replace(/"/g,'\\\\"')+'"').catch(function(){})}}catch(e){}})();</script>`);

/** srcdoc 里 <head> 之后插；没有 head 就跟着 doctype，别把文档推进怪异模式。 */
const injectIntoHtml = (html: string): string => {
    const css = collectFontFaceRules();
    if (!css) return html;
    const tag = `${styleTag(css)}${scriptTag(warmFamilies())}`;
    if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, match => match + tag);
    const doctype = /^\s*<!doctype[^>]*>/i.exec(html);
    if (doctype) {
        const end = doctype.index + doctype[0].length;
        return html.slice(0, end) + tag + html.slice(end);
    }
    return tag + html;
};

/** 已经建好的文档（src 指向模组目录、或宿主第二次注入）直接改 DOM。 */
const injectIntoDocument = (doc: Document | null | undefined): void => {
    if (!doc?.head) return;
    const css = collectFontFaceRules();
    if (!css) return;
    let style = doc.getElementById(STYLE_ID) as HTMLStyleElement | null;
    if (!style) {
        style = doc.createElement('style');
        style.id = STYLE_ID;
        doc.head.appendChild(style);
    }
    if (style.textContent !== css) style.textContent = css;
    loadFonts(doc.fonts, warmFamilies());
};

const frames = new Set<HTMLIFrameElement>();
let installed = false;

const refreshFrames = () => {
    frames.forEach(frame => {
        if (!frame.isConnected) {
            frames.delete(frame);
            return;
        }
        try {
            injectIntoDocument(frame.contentDocument);
        } catch {
            // 跨域 iframe 拿不到 document，跳过。
        }
    });
    loadFonts(document.fonts, warmFamilies());
};

export function installModFontInjection(): void {
    if (installed || typeof document === 'undefined') return;
    installed = true;

    const descriptor = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'srcdoc');
    if (descriptor?.set && descriptor.get) {
        Object.defineProperty(HTMLIFrameElement.prototype, 'srcdoc', {
            configurable: true,
            enumerable: descriptor.enumerable,
            get: descriptor.get,
            set(value: string | null) {
                if (value === null || value === undefined) {
                    descriptor.set?.call(this, value);
                    return;
                }
                frames.add(this as HTMLIFrameElement);
                descriptor.set?.call(this, injectIntoHtml(String(value)));
            },
        });
    }

    // src 指向模组目录（不走 srcdoc）的舞台页也要补。
    document.addEventListener('load', event => {
        const target = event.target;
        if (!(target instanceof HTMLIFrameElement)) return;
        frames.add(target);
        try {
            injectIntoDocument(target.contentDocument);
        } catch {
            // 同上。
        }
    }, true);

    // 换字体（含刚上传完）之后，已经建好的舞台页里那份 @font-face 也要跟着换。
    useTypographySettingsStore.subscribe((state, previous) => {
        if (
            state.lyricsCustomFont !== previous.lyricsCustomFont
            || state.lyricsFontStyle !== previous.lyricsFontStyle
            || state.lyricsFontFallbackFamilies !== previous.lyricsFontFallbackFamilies
        ) {
            refreshFrames();
        }
    });

    loadFonts(document.fonts, warmFamilies());
}
