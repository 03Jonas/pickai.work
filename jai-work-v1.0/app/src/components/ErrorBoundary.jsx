/**
 * JAI-work 用户端 · 错误边界
 * 捕获子树渲染异常 → 渲染错误页（错误码 ERR-RENDER），替代 React 卸载整树导致的白屏。
 */
import React from 'react';
import ErrorPage from './ErrorPage';

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null, info: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    this.setState({ info });
    console.error('[JAI] 页面渲染异常：', error, info);
  }

  handleRetry = () => this.setState({ error: null, info: null });

  render() {
    const { error, info } = this.state;
    if (!error) return this.props.children;

    const detail = [
      String(error?.message || error),
      (info?.componentStack || '').trim().split('\n').slice(0, 8).join('\n'),
    ].filter(Boolean).join('\n');

    return (
      <ErrorPage
        status="500"
        code="ERR-RENDER"
        detail={detail}
        onRetry={this.handleRetry}
        fullHeight={this.props.fullHeight}
      />
    );
  }
}
