import { useEffect, useState, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Share, X, Plus, Download } from 'lucide-react';

type Platform = 'ios' | 'android' | null;

function detectPlatform(): Platform {
  const ua = navigator.userAgent;
  const isStandalone =
    ('standalone' in navigator && (navigator as { standalone?: boolean }).standalone === true) ||
    window.matchMedia('(display-mode: standalone)').matches;

  if (isStandalone) return null;

  if (/iphone|ipad|ipod/i.test(ua) && /safari/i.test(ua) && !/crios|fxios|edgios/i.test(ua)) {
    return 'ios';
  }
  if (/android/i.test(ua)) {
    return 'android';
  }
  return null;
}

interface Props {
  onDismiss: () => void;
}

export default function InstallPrompt({ onDismiss }: Props) {
  const [platform, setPlatform] = useState<Platform>(null);
  const [deferredPrompt, setDeferredPrompt] = useState<Event & { prompt: () => void; userChoice: Promise<{ outcome: string }> } | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const p = detectPlatform();
    if (!p) {
      onDismiss();
      return;
    }
    setPlatform(p);
    setVisible(true);

    const handler = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as typeof deferredPrompt);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, [onDismiss]);

  const handleInstall = useCallback(async () => {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === 'accepted') {
        dismiss();
      }
    }
  }, [deferredPrompt]);

  const dismiss = useCallback(() => {
    setVisible(false);
    setTimeout(onDismiss, 300);
  }, [onDismiss]);

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 20 }}
          transition={{ duration: 0.25, ease: [0.4, 0, 0.2, 1] }}
          className="fixed bottom-0 left-0 right-0 z-50 p-4"
          style={{ paddingBottom: 'calc(1rem + env(safe-area-inset-bottom))' }}
        >
          <div className="max-w-lg mx-auto bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 overflow-hidden">
            <div className="bg-[#1e3a5f] dark:bg-slate-800 px-5 py-4 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 bg-white/15 rounded-xl flex items-center justify-center flex-shrink-0">
                  <Download size={18} className="text-white" strokeWidth={2} />
                </div>
                <div>
                  <p className="text-white font-semibold text-sm leading-tight">Tilføj til hjemmeskærm</p>
                  <p className="text-white/60 text-xs mt-0.5">For at modtage notifikationer</p>
                </div>
              </div>
              <button onClick={dismiss} className="w-7 h-7 rounded-lg bg-white/10 flex items-center justify-center text-white/70 hover:bg-white/20 transition-colors">
                <X size={14} strokeWidth={2.5} />
              </button>
            </div>

            <div className="px-5 py-4">
              {platform === 'ios' && (
                <ol className="space-y-3">
                  <li className="flex items-start gap-3">
                    <span className="w-6 h-6 rounded-full bg-[#1e3a5f]/10 dark:bg-sky-900/40 text-[#1e3a5f] dark:text-sky-300 text-xs font-bold flex items-center justify-center flex-shrink-0 mt-0.5">1</span>
                    <span className="text-sm text-slate-600 dark:text-slate-300">
                      Tryk på{' '}
                      <span className="inline-flex items-center gap-1 font-semibold text-slate-800 dark:text-slate-100">
                        <Share size={13} strokeWidth={2.5} className="text-sky-500 dark:text-sky-400" /> Del
                      </span>
                      {' '}i Safari-menuen nedenfor
                    </span>
                  </li>
                  <li className="flex items-start gap-3">
                    <span className="w-6 h-6 rounded-full bg-[#1e3a5f]/10 dark:bg-sky-900/40 text-[#1e3a5f] dark:text-sky-300 text-xs font-bold flex items-center justify-center flex-shrink-0 mt-0.5">2</span>
                    <span className="text-sm text-slate-600 dark:text-slate-300">
                      Rul ned og vælg{' '}
                      <span className="inline-flex items-center gap-1 font-semibold text-slate-800 dark:text-slate-100">
                        <Plus size={13} strokeWidth={2.5} /> Føj til hjemmeskærm
                      </span>
                    </span>
                  </li>
                  <li className="flex items-start gap-3">
                    <span className="w-6 h-6 rounded-full bg-[#1e3a5f]/10 dark:bg-sky-900/40 text-[#1e3a5f] dark:text-sky-300 text-xs font-bold flex items-center justify-center flex-shrink-0 mt-0.5">3</span>
                    <span className="text-sm text-slate-600 dark:text-slate-300">Åbn appen fra hjemmeskærmen og prøv igen</span>
                  </li>
                </ol>
              )}

              {platform === 'android' && (
                <div className="space-y-3">
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    Installér appen på din telefon for at modtage push-notifikationer, når maskinen er færdig.
                  </p>
                  <button
                    onClick={handleInstall}
                    className="w-full bg-[#1e3a5f] text-white rounded-xl py-3 text-sm font-semibold hover:bg-[#16305a] transition-colors active:scale-95"
                  >
                    Installér app
                  </button>
                </div>
              )}
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
