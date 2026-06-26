/**
 * 生成 HTTP 拉流响应头。
 * Content-Disposition: inline 用于提示浏览器不要把响应当作附件下载。
 */
export function createHttpPlaybackHeaders(contentType = 'video/x-flv'): Record<string, string> {
  return {
    'Content-Type': contentType,
    'Content-Disposition': 'inline',
    'Cache-Control': 'no-cache, no-store, must-revalidate',
    Pragma: 'no-cache',
    Expires: '0',
    Connection: 'keep-alive',
    'X-Content-Type-Options': 'nosniff',
  };
}

/**
 * 将 HTTP 请求 URL 归一化为流路径。
 * HTTP 拉流路径不带格式后缀，例如 /z/abc，而不是 /z/abc.flv。
 */
export function normalizeHttpPlaybackPath(url: string): string {
  const path = url.split('?')[0] || '/';
  return path.startsWith('/') ? path : `/${path}`;
}
