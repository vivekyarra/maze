// Stand-in for '@devvit/web/client' in the UI sandbox (aliased in tools/vite.ui.config.ts).
type ToastLike = string | { text: string };

const log = (msg: string): void => {
  const el = document.createElement('div');
  el.className = 'sandbox-toast';
  el.textContent = msg;
  el.setAttribute(
    'style',
    'position:fixed;left:50%;top:12px;transform:translateX(-50%);z-index:9999;background:#111;color:#fff;font:600 14px system-ui;padding:8px 14px;border-radius:10px;pointer-events:none'
  );
  document.body.append(el);
  setTimeout(() => el.remove(), 1800);
  console.log('[devvit-mock]', msg);
};

export const showToast = (t: ToastLike): void => log(typeof t === 'string' ? t : t.text);
export const navigateTo = (url: string | { readonly url: string }): void =>
  log(`navigateTo ${typeof url === 'string' ? url : url.url}`);
export const requestExpandedMode = (_e: MouseEvent, entry: string): void => log(`requestExpandedMode ${entry}`);
export const exitExpandedMode = (_e: MouseEvent): void => log('exitExpandedMode');
export const canRunAsUser = (_e: Event): Promise<boolean> => Promise.resolve(true);
