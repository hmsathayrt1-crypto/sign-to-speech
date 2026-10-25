// Offline cache (service worker) and "install as an app".

/**
 * Registers the service worker that keeps models and voice clips on the
 * device after their first download. Dev builds skip it so edits show up.
 */
export function registerServiceWorker() {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((err) => console.warn('service worker failed', err));
  });
}

const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

// iOS Safari has no install prompt; it installs from the Share menu.
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/**
 * Shows the install button when the browser allows installing, and asks to
 * install. On iOS the button explains the Share → Add to Home Screen steps.
 * @param {HTMLButtonElement} button
 * @param {(line: string, sub: string) => void} showMessage
 */
export function setupInstall(button, showMessage) {
  if (isStandalone()) return;
  let deferred = null;

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferred = event;
    button.hidden = false;
  });

  window.addEventListener('appinstalled', () => {
    deferred = null;
    button.hidden = true;
    showMessage('تم التثبيت', 'افتح «إشارة» من الشاشة الرئيسية.');
  });

  if (isIOS()) button.hidden = false;

  button.addEventListener('click', async () => {
    if (deferred) {
      deferred.prompt();
      const { outcome } = await deferred.userChoice;
      deferred = null;
      if (outcome === 'accepted') button.hidden = true;
      return;
    }
    if (isIOS()) {
      showMessage('ثبّت التطبيق', 'اضغط زر المشاركة في Safari، ثم «إضافة إلى الشاشة الرئيسية».');
    }
  });
}
