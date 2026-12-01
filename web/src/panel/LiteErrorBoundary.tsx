import React from 'react';

type Props = { children: React.ReactNode; fallback?: React.ReactNode };
type State = { failed: boolean };

/** 设置面板里的单个异常不应把整页 React 树卸载成黑屏。 */
export default class LiteErrorBoundary extends React.Component<Props, State> {
    state: State = { failed: false };

    static getDerivedStateFromError(): State {
        return { failed: true };
    }

    componentDidCatch(error: unknown) {
        console.warn('[Lite] panel render failed', error);
    }

    render() {
        if (this.state.failed) {
            return this.props.fallback ?? (
                <div className="p-4 text-[12px] text-[color:var(--st-t2)]">这个设置页加载失败，请返回后重试。</div>
            );
        }
        return this.props.children;
    }
}
