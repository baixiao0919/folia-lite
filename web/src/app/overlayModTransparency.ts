// src/app/overlayModTransparency.ts
// 悬浮窗里的模组舞台：LIZI 系模组给 iframe 设 mix-blend-mode: screen，让宿主背景把舞台的
// 黑底筛掉；主界面有封面/主题背景，所以看得正常。悬浮窗里宿主背景是透明的，screen 对透明
// 底就留下整块黑/灰遮罩。
//
// 宿主侧给每个「声明了 screen 混合」的 iframe 注入一小段舞台垫片：默认用亮度转 alpha 的
// SVG 滤镜把近黑像素变透明；模组自己输出 alpha 的（带 folia-transparent-stage 标记）就只
// 清掉背景。只对 screen 混合的 iframe 生效，保留自己场景背景的模组（落日公路、体素街机等）
// 不受影响。
//
// 安装时机必须早于模组创建 iframe：在 LiteOverlayApp 的 layout effect 里装，先于
// useLiteModRegistrations 触发的那批动态 import。

// 模组侧也能自己声明：舞台 HTML 里带 `<meta name="folia-transparent-stage">` 的（例如已改成
// WebGL 画布自带 alpha 的积木字墙），宿主只把 html/body 背景清掉，不再叠亮度滤镜，
// 否则滤镜会把模组算好的 alpha 压回去。没有声明的旧模组继续走亮度转 alpha 的垫片。

const FILTER_ID = 'lite-overlay-luma-key';
/** 模组舞台自报「我已经自己输出透明背景」。 */
const TRANSPARENT_MARKER = 'folia-transparent-stage';

const TRANSPARENT_SHIM = '<style>html, body { background: transparent !important; margin: 0; }</style>';

const STAGE_SHIM = `
<style>
html, body { background: transparent !important; margin: 0; }
body { filter: url(#${FILTER_ID}); }
</style>
<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>
  <filter id="${FILTER_ID}" color-interpolation-filters="sRGB">
    <feColorMatrix in="SourceGraphic" type="matrix"
      values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0.2126 0.7152 0.0722 0 0" result="luma" />
    <feComposite in="SourceGraphic" in2="luma" operator="in" />
  </filter>
</defs></svg>`;

let installed = false;

/**
 * 给舞台 HTML 注入透明垫片：模组自己输出 alpha 的只清背景；旧模组叠亮度转 alpha 滤镜。
 * 已有 </head> 就塞进去，没有就放最前面。
 */
const withTransparencyShim = (html: string): string => {
    const shim = html.includes(TRANSPARENT_MARKER) ? TRANSPARENT_SHIM : STAGE_SHIM;
    return html.includes('</head>') ? html.replace('</head>', `${shim}</head>`) : `${shim}${html}`;
};

/**
 * 拦截 iframe.srcdoc：模组舞台在设置 srcdoc 之前已经把 mix-blend-mode 定成 screen
 * （LIZI 系客户端的固定顺序），所以这里能只给需要黑底透明化的舞台加垫片。
 */
export function installOverlayModTransparency(): void {
    if (installed || typeof HTMLIFrameElement === 'undefined') return;
    const proto = HTMLIFrameElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(proto, 'srcdoc');
    if (!descriptor?.get || !descriptor.set) return;
    installed = true;
    Object.defineProperty(proto, 'srcdoc', {
        configurable: true,
        enumerable: descriptor.enumerable,
        get: descriptor.get,
        set(value) {
            // 只处理 screen 混合的舞台；其它 iframe（场景自带背景的模组）原样放行。
            const blendsBlackAway = this.style.mixBlendMode === 'screen';
            descriptor.set!.call(this, blendsBlackAway ? withTransparencyShim(String(value)) : value);
        },
    });
}
