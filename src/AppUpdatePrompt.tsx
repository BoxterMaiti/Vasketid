import { useCallback, useEffect, useState } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { AnimatePresence, motion } from 'framer-motion';
import { RefreshCw, X } from 'lucide-react';

function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.matchMedia('(display-mode: standalone)').matches) return true;
  if ('standalone' in navigator && (navigator as { standalone?: boolean }).standalone === true) return true;
  return false;
}

async function unregisterAppServiceWorkers() {
  if (!('serviceWorker' in navigator)) return;
  const registrations = await navigator.serviceWorker.getRegistrations();
  await Promise.all(
    registrations
      .filter((registration) => registration.scope === `${window.location.origin}/`)
      .map((registration) => registration.unregister())
  );
}

function PwaUpdatePrompt() {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_swUrl, registration) {
      if (!registration) return;
      setInterval(() => {
        registration.update();
      }, 60 * 60 * 1000);
    },
  });

  const update = useCallback(async () => {
    await updateServiceWorker(true);
    window.setTimeout(() => window.location.reload(), 1200);
  }, [updateServiceWorker]);

  const dismiss = useCallback(() => {
    setNeedRefresh(false);
  }, [setNeedRefresh]);

  return (
    <AnimatePresence>
      {needRefresh && (
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 20 }}
          transition={{ duration: 0.25, ease: [0.4, 0, 0.2, 1] }}
          className="fixed bottom-0 left-0 right-0 z-50 p-4"
          style={{ paddingBottom: 'calc(1rem + env(safe-area-inset-bottom))' }}
        >
          <div className="max-w-lg mx-auto bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 overflow-hidden">
            <div className="bg-[#1e3a5f] dark:bg-slate-800 px-5 py-4 flex items-center justify-between gap-4">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 bg-white/15 rounded-xl flex items-center justify-center flex-shrink-0">
                  <RefreshCw size={18} className="text-white" strokeWidth={2} />
                </div>
                <div className="min-w-0">
                  <p className="text-white font-semibold text-sm leading-tight">Ny version klar</p>
                  <p className="text-white/60 text-xs mt-0.5">Opdater for at bruge den nyeste version</p>
                </div>
              </div>
              <button
                onClick={dismiss}
                aria-label="Luk opdatering"
                className="w-7 h-7 rounded-lg bg-white/10 flex items-center justify-center text-white/70 hover:bg-white/20 transition-colors flex-shrink-0"
              >
                <X size={14} strokeWidth={2.5} />
              </button>
            </div>

            <div className="px-5 py-4">
              <button
                onClick={update}
                className="w-full bg-[#1e3a5f] text-white rounded-xl py-3 text-sm font-semibold hover:bg-[#16305a] dark:bg-sky-700 dark:hover:bg-sky-600 transition-colors active:scale-95 flex items-center justify-center gap-2"
              >
                <RefreshCw size={14} strokeWidth={2.5} />
                Opdater app
              </button>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export default function AppUpdatePrompt() {
  const [standalone, setStandalone] = useState(() => isStandalonePwa());

  useEffect(() => {
    const standaloneQuery = window.matchMedia('(display-mode: standalone)');
    const updateStandalone = () => setStandalone(isStandalonePwa());
    standaloneQuery.addEventListener('change', updateStandalone);

    if (!isStandalonePwa()) {
      unregisterAppServiceWorkers().catch((err) => {
        console.warn('Failed to unregister app service worker:', err);
      });
    }

    return () => standaloneQuery.removeEventListener('change', updateStandalone);
  }, []);

  if (!standalone) return null;
  return <PwaUpdatePrompt />;
}
