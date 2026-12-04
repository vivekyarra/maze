// Browser stand-in for '@devvit/web/client' in the GitHub Pages demo (aliased in tools/vite.pages.config.ts).
type ToastLike = string | { text: string };
type UrlLike = string | { readonly url: string };

const topWindow = (): Window => {
  try {
    return window.top ?? window;
  } catch {
    return window;
  }
};

export const context = {
  postId: undefined,
  subredditName: 'TrustMeMaze',
  username: undefined,
  userId: undefined,
};

export const showToast = (t: ToastLike): void => {
  const el = document.createElement('div');
  el.textContent = typeof t === 'string' ? t : t.text;
  el.setAttribute(
    'style',
    'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:99999;background:rgba(20,24,28,.92);color:#fff;font:600 14px system-ui;padding:10px 16px;border-radius:12px;pointer-events:none'
  );
  document.body.append(el);
  setTimeout(() => el.remove(), 2000);
};

export const navigateTo = (url: UrlLike): void => {
  window.open(typeof url === 'string' ? url : url.url, '_blank', 'noopener');
};

export const requestExpandedMode = (_e: MouseEvent, entry: string): void => {
  const target = new URL(`${entry}.html`, location.href);
  target.search = location.search;
  topWindow().location.assign(target.href);
};

export const exitExpandedMode = (_e: MouseEvent): void => {
  topWindow().location.assign(new URL('index.html', location.href).href);
};

export const getWebViewMode = (): 'inline' | 'expanded' =>
  location.pathname.endsWith('game.html') ? 'expanded' : 'inline';
export const addWebViewModeListener = (): void => undefined;
export const removeWebViewModeListener = (): void => undefined;
export const canRunAsUser = (_e: Event): Promise<boolean> => Promise.resolve(true);
