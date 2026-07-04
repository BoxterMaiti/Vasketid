import { useEffect, useState, useRef, useCallback, forwardRef } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from './firebase';
import type { LaundryData, Machine } from './types';
import SchedulePage from './SchedulePage';
import InstallPrompt from './InstallPrompt';
import AppUpdatePrompt from './AppUpdatePrompt';
import { useNotifications } from './useNotifications';
import {
  WashingMachine,
  Wind,
  Clock,
  RefreshCw,
  Wifi,
  WifiOff,
  CheckCircle2,
  AlertCircle,
  Circle,
  BarChart2,
  List,
  Bell,
  BellOff,
  BellRing,
  X,
} from 'lucide-react';

type Page = 'status' | 'schedule';

// ─── Helpers ─────────────────────────────────────────────────────────────────

const LAUNDRY_OPEN_HOUR  = 6;
const LAUNDRY_CLOSE_HOUR = 23;

function isLaundryClosed(): boolean {
  const h = new Date().getHours();
  return h < LAUNDRY_OPEN_HOUR || h >= LAUNDRY_CLOSE_HOUR;
}

function formatRelativeTime(iso: string | null): string {
  if (!iso) return '';
  const diff = Date.now() - new Date(iso).getTime();
  const secs = Math.floor(diff / 1000);
  if (secs < 60) return 'lige nu';
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins} min siden`;
  return `${Math.floor(mins / 60)} t siden`;
}

function formatTime(iso: string | null): string {
  if (!iso) return '';
  return new Date(iso).toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' });
}

function isStandaloneOrDesktop(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.matchMedia('(display-mode: standalone)').matches) return true;
  if ('standalone' in navigator && (navigator as { standalone?: boolean }).standalone === true) return true;
  // Desktop browsers support notifications natively without install
  const ua = navigator.userAgent;
  const isMobile = /iphone|ipad|ipod|android/i.test(ua);
  return !isMobile;
}

// ─── Notification Toast ───────────────────────────────────────────────────────

function NotificationToast({ message, onClose }: { message: string; onClose: () => void }) {
  useEffect(() => {
    const t = setTimeout(onClose, 3500);
    return () => clearTimeout(t);
  }, [onClose]);

  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 16 }}
      transition={{ duration: 0.22, ease: 'easeOut' }}
      className="fixed inset-x-0 mx-auto z-50 bg-slate-900 dark:bg-slate-800 text-white px-4 py-3 rounded-2xl shadow-2xl text-sm font-medium flex items-center gap-2.5 w-fit max-w-[calc(100vw-2rem)]"
      style={{ bottom: 'calc(1.5rem + env(safe-area-inset-bottom))' }}
    >
      <BellRing size={15} strokeWidth={2} className="text-emerald-400 flex-shrink-0" />
      <span className="flex-1 leading-snug">{message}</span>
      <button onClick={onClose} className="text-white/40 hover:text-white/80 transition-colors ml-1 flex-shrink-0">
        <X size={14} strokeWidth={2.5} />
      </button>
    </motion.div>
  );
}

// ─── Machine Card ─────────────────────────────────────────────────────────────

interface MachineCardProps {
  machine: Machine;
  onNotify: (machine: Machine) => void;
  subscribed: boolean;
  notifying: boolean;
  expanded: boolean;
  onExpand: (id: string | null) => void;
  closed: boolean;
}

const MachineCard = forwardRef<HTMLDivElement, MachineCardProps>(function MachineCard({ machine, onNotify, subscribed, notifying, expanded, onExpand, closed }, ref) {
  const isWasher = machine.type === 'washer';

  const closedCfg = {
    card: 'bg-slate-50 border-slate-200 dark:bg-slate-800/50 dark:border-slate-700',
    icon: 'bg-slate-100 dark:bg-slate-700',
    iconColor: 'text-slate-300 dark:text-slate-600',
    badge: 'bg-slate-100 text-slate-400 border-slate-200 dark:bg-slate-700 dark:text-slate-500 dark:border-slate-600',
    dot: 'bg-slate-300 dark:bg-slate-600',
    label: 'Lukket',
    pulse: false,
  };

  const cfg = closed ? closedCfg : {
    free: {
      card: 'bg-emerald-50 border-emerald-200 dark:bg-emerald-950/60 dark:border-emerald-800',
      icon: 'bg-emerald-100 dark:bg-emerald-900',
      iconColor: 'text-emerald-600 dark:text-emerald-400',
      badge: 'bg-emerald-100 text-emerald-700 border-emerald-200 dark:bg-emerald-900 dark:text-emerald-400 dark:border-emerald-700',
      dot: 'bg-emerald-500 dark:bg-emerald-400',
      label: 'Ledig',
      pulse: false,
    },
    busy: {
      card: 'bg-amber-50 border-amber-200 dark:bg-amber-950/60 dark:border-amber-800',
      icon: 'bg-amber-100 dark:bg-amber-900',
      iconColor: 'text-amber-600 dark:text-amber-400',
      badge: 'bg-amber-100 text-amber-700 border-amber-200 dark:bg-amber-900 dark:text-amber-400 dark:border-amber-700',
      dot: 'bg-amber-500 dark:bg-amber-400',
      label: 'Optaget',
      pulse: true,
    },
    unknown: {
      card: 'bg-slate-50 border-slate-200 dark:bg-slate-800/50 dark:border-slate-700',
      icon: 'bg-slate-100 dark:bg-slate-700',
      iconColor: 'text-slate-400 dark:text-slate-500',
      badge: 'bg-slate-100 text-slate-500 border-slate-200 dark:bg-slate-700 dark:text-slate-400 dark:border-slate-600',
      dot: 'bg-slate-400 dark:bg-slate-500',
      label: 'Ukendt',
      pulse: false,
    },
  }[machine.status];

  const isBusy = !closed && machine.status === 'busy';

  const handleCardClick = (e: React.MouseEvent) => {
    if (!isBusy) return;
    e.stopPropagation();
    onExpand(expanded ? null : machine.id);
  };

  const handleNotifyClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    onNotify(machine);
    if (subscribed) onExpand(null);
  };

  return (
    <motion.div
      ref={ref}
      onClick={handleCardClick}
      animate={expanded ? {
        boxShadow: '0 20px 48px -8px rgba(0,0,0,0.18), 0 8px 20px -6px rgba(0,0,0,0.12)',
        scale: 1.025,
        zIndex: 10,
      } : {
        boxShadow: '0 1px 3px 0 rgba(0,0,0,0.06)',
        scale: 1,
        zIndex: 1,
      }}
      transition={{ type: 'spring', stiffness: 380, damping: 28 }}
      className={`rounded-2xl border ${cfg.card} overflow-hidden relative ${isBusy ? 'cursor-pointer select-none' : ''}`}
      style={{ originX: 0.5, originY: 0.5 }}
    >
      {/* Always-visible top section */}
      <div className="p-5 flex flex-col gap-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 ${cfg.icon}`}>
              {isWasher
                ? <WashingMachine size={20} className={cfg.iconColor} strokeWidth={1.75} />
                : <Wind size={20} className={cfg.iconColor} strokeWidth={1.75} />
              }
            </div>
            <div>
              <p className="font-semibold text-slate-800 dark:text-slate-100 text-sm leading-tight">{machine.name}</p>
              <p className="text-xs text-slate-400 dark:text-slate-500 mt-0.5">{isWasher ? 'Vaskemaskine' : 'Tørretumbler'}</p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-shrink-0">
            <span className={`inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full border ${cfg.badge}`}>
              <span className={`w-1.5 h-1.5 rounded-full ${cfg.dot} ${cfg.pulse ? 'animate-pulse' : ''}`} />
              {cfg.label}
            </span>
          </div>
        </div>

        <div className="h-px bg-slate-200/60 dark:bg-slate-600/40" />

        {/* Info row */}
        <div className="flex items-center justify-between text-xs gap-2">
          <span className={`font-medium ${closed ? 'text-slate-300 dark:text-slate-600' : 'text-slate-500 dark:text-slate-400'}`}>{machine.price || '—'}</span>

          <div className="flex items-center gap-2 flex-wrap justify-end">
            {closed ? (
              <span className="text-slate-400 dark:text-slate-500 flex items-center gap-1">
                <Clock size={11} strokeWidth={2} />
                Åbner kl. {String(LAUNDRY_OPEN_HOUR).padStart(2, '0')}:00
              </span>
            ) : (
              <>
                {isBusy && subscribed && (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 bg-amber-100 border border-amber-200 px-2 py-0.5 rounded-full">
                    <BellRing size={10} strokeWidth={2.5} />
                    Får besked
                  </span>
                )}

                {machine.status === 'busy' && (machine.remainingTime || machine.startTime) ? (
                  <div className="flex items-center gap-3 flex-wrap justify-end">
                    {machine.startTime && (
                      <span className="text-slate-400 dark:text-slate-500 flex items-center gap-1">
                        <Clock size={11} strokeWidth={2} />
                        Start {machine.startTime}
                      </span>
                    )}
                    {machine.remainingTime && (
                      <span className="font-semibold text-amber-700 flex items-center gap-1">
                        <Clock size={11} strokeWidth={2.5} />
                        {machine.remainingTime}
                      </span>
                    )}
                  </div>
                ) : machine.status === 'free' ? (
                  <span className="flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-medium">
                    <CheckCircle2 size={12} strokeWidth={2.5} />
                    Klar til brug
                  </span>
                ) : (
                  <span className="text-slate-400 dark:text-slate-500">Ingen data</span>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      {/* Expandable notify button */}
      <AnimatePresence initial={false}>
        {!closed && isBusy && expanded && (
          <motion.div
            key="notify-section"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ height: { type: 'spring', stiffness: 400, damping: 32 }, opacity: { duration: 0.18 } }}
            style={{ overflow: 'hidden' }}
          >
            <div className="px-5 pb-5">
              <button
                onClick={handleNotifyClick}
                disabled={notifying}
                className={`w-full flex items-center justify-center gap-2 py-2.5 rounded-xl text-xs font-semibold transition-all active:scale-95 ${
                  subscribed
                    ? 'bg-amber-100 text-amber-700 border border-amber-200 hover:bg-amber-200 dark:bg-amber-900 dark:text-amber-300 dark:border-amber-700 dark:hover:bg-amber-800'
                    : 'bg-[#1e3a5f]/8 text-[#1e3a5f] border border-[#1e3a5f]/15 hover:bg-[#1e3a5f]/15 dark:bg-sky-900/40 dark:text-sky-300 dark:border-sky-700/50 dark:hover:bg-sky-900/60'
                } ${notifying ? 'opacity-60 cursor-wait' : ''}`}
              >
                {notifying ? (
                  <RefreshCw size={12} strokeWidth={2.5} className="animate-spin" />
                ) : subscribed ? (
                  <BellOff size={12} strokeWidth={2.5} />
                ) : (
                  <Bell size={12} strokeWidth={2.5} />
                )}
                {notifying ? 'Opsætter…' : subscribed ? 'Afmeld notifikation' : 'Giv mig besked'}
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
});

// ─── Main App ─────────────────────────────────────────────────────────────────

export default function App() {
  const [page, setPage] = useState<Page>('status');
  const prevPage = useRef<Page>('status');
  const direction = useRef<1 | -1>(1);
  const [data, setData] = useState<LaundryData | null>(null);
  const [loading, setLoading] = useState(true);
  const [connected, setConnected] = useState(true);
  const [lastRefresh, setLastRefresh] = useState<Date | null>(null);
  const [filter, setFilter] = useState<'all' | 'washer' | 'dryer'>('all');

  const [expandedId, setExpandedId] = useState<string | null>(null);
  const expandedCardRef = useRef<HTMLDivElement>(null);

  // Notification state
  const { subscribe, unsubscribe, isSubscribed, permissionState } = useNotifications();
  const [notifyingId, setNotifyingId] = useState<string | null>(null);
  const [showInstallPrompt, setShowInstallPrompt] = useState(false);
  const pendingMachineRef = useRef<Machine | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (!expandedId) return;
    function onDocClick(e: MouseEvent) {
      if (!expandedCardRef.current || !expandedCardRef.current.contains(e.target as Node)) {
        setExpandedId(null);
      }
    }
    document.addEventListener('click', onDocClick);
    return () => document.removeEventListener('click', onDocClick);
  }, [expandedId]);

  useEffect(() => {
    const ref = doc(db, 'laundry', 'status');
    const unsub = onSnapshot(
      ref,
      (snap) => {
        if (snap.exists()) {
          const raw = snap.data();
          setData({
            machines: raw.machines ?? [],
            lastUpdated: raw.lastUpdated ?? null,
            scrapedAt: raw.scrapedAt?.toDate?.()?.toISOString() ?? raw.lastUpdated ?? null,
          });
          setLastRefresh(new Date());
        }
        setLoading(false);
        setConnected(true);
      },
      (err) => {
        console.error('Firestore error:', err);
        setConnected(false);
        setLoading(false);
      }
    );
    return unsub;
  }, []);

  const handleNotify = useCallback(async (machine: Machine) => {
    if (isSubscribed(machine.id)) {
      await unsubscribe(machine.id);
      setToast(`Afmeldt notifikation for ${machine.name}`);
      return;
    }

    // Show install prompt first if not in standalone/desktop context
    if (!isStandaloneOrDesktop()) {
      pendingMachineRef.current = machine;
      setShowInstallPrompt(true);
      return;
    }

    setNotifyingId(machine.id);
    const success = await subscribe(machine.id, machine.name);
    setNotifyingId(null);
    if (success) {
      setToast(`Du får besked, når ${machine.name} er færdig`);
    } else if (permissionState === 'denied') {
      setToast('Notifikationer er blokeret — tjek dine browserindstillinger');
    } else {
      setToast('Kunne ikke oprette notifikation — prøv at genindlæse appen');
    }
  }, [isSubscribed, unsubscribe, subscribe, permissionState]);

  const handleInstallDismiss = useCallback(async () => {
    setShowInstallPrompt(false);
    const machine = pendingMachineRef.current;
    pendingMachineRef.current = null;
    if (!machine) return;

    // After dismissing install prompt, proceed with subscription attempt
    setNotifyingId(machine.id);
    const success = await subscribe(machine.id, machine.name);
    setNotifyingId(null);
    if (success) {
      setToast(`Du får besked, når ${machine.name} er færdig`);
    } else {
      setToast('Kunne ikke oprette notifikation — prøv at genindlæse appen');
    }
  }, [subscribe]);

  const closed = isLaundryClosed();
  const machines = data?.machines ?? [];
  const washers = machines.filter((m) => m.type === 'washer');
  const dryers = machines.filter((m) => m.type === 'dryer');
  const filtered = filter === 'all' ? machines : machines.filter((m) => m.type === filter);

  return (
    <div className="min-h-screen bg-slate-100 dark:bg-slate-950">
      {/* Toast */}
      <AnimatePresence>
        {toast && (
          <NotificationToast message={toast} onClose={() => setToast(null)} />
        )}
      </AnimatePresence>

      {/* Install Prompt */}
      {showInstallPrompt && (
        <InstallPrompt onDismiss={handleInstallDismiss} />
      )}

      <AppUpdatePrompt />

      {/* Status-bar colour cap — fills the iOS safe-area-inset-top in Safari */}
      <div className="fixed inset-x-0 top-0 z-50 bg-[#1e3a5f] dark:bg-slate-900" style={{ height: 'env(safe-area-inset-top)' }} aria-hidden="true" />

      {/* Header */}
      <header className="bg-[#1e3a5f] dark:bg-slate-900" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
        <div className="max-w-3xl mx-auto px-4 sm:px-6 pt-5 pb-0 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 bg-white/10 rounded-xl flex items-center justify-center flex-shrink-0">
              <WashingMachine size={20} strokeWidth={1.75} className="text-white" />
            </div>
            <div>
              <h1 className="font-bold text-lg text-white leading-tight tracking-tight">A/B Sundbyhave</h1>
              <p className="text-white/50 text-xs">Vaskeri — live status</p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs text-white/60">
            {connected
              ? <Wifi size={13} strokeWidth={2} className="text-emerald-400" />
              : <WifiOff size={13} strokeWidth={2} className="text-red-400" />
            }
            {lastRefresh && (
              <span className="hidden sm:inline">
                Opdateret {formatRelativeTime(lastRefresh.toISOString())}
              </span>
            )}
            <RefreshCw size={13} strokeWidth={2} className={loading ? 'animate-spin text-white/60' : 'text-white/30'} />
          </div>
        </div>

        {/* Nav tabs */}
        <div className="max-w-3xl mx-auto px-4 sm:px-6 flex gap-1 mt-4">
          {([
            { key: 'status' as Page, label: 'Status', icon: <List size={13} strokeWidth={2} /> },
            { key: 'schedule' as Page, label: 'Skema', icon: <BarChart2 size={13} strokeWidth={2} /> },
          ]).map((tab) => (
            <button
              key={tab.key}
              onClick={() => {
                const tabs: Page[] = ['status', 'schedule'];
                direction.current = tabs.indexOf(tab.key) > tabs.indexOf(prevPage.current) ? 1 : -1;
                prevPage.current = tab.key;
                setPage(tab.key);
              }}
              className={`flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold rounded-t-lg transition-all ${
                page === tab.key
                  ? 'bg-slate-100 dark:bg-slate-950 text-[#1e3a5f] dark:text-sky-300'
                  : 'text-white/60 hover:text-white/90'
              }`}
            >
              {tab.icon}
              {tab.label}
            </button>
          ))}
        </div>
      </header>

      <main className="max-w-3xl mx-auto overflow-hidden" style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}>
        <AnimatePresence mode="wait" initial={false} custom={direction.current}>

        {page === 'schedule' && (
          <motion.div
            key="schedule"
            custom={direction.current}
            variants={{ enter: (d) => ({ x: `${d * 40}px`, opacity: 0 }), center: { x: 0, opacity: 1 }, exit: (d) => ({ x: `${d * -40}px`, opacity: 0 }) }}
            initial="enter"
            animate="center"
            exit="exit"
            transition={{ duration: 0.22, ease: [0.4, 0, 0.2, 1] }}
          >
            <SchedulePage />
          </motion.div>
        )}

        {page === 'status' && (
          <motion.div
            key="status"
            custom={direction.current}
            variants={{ enter: (d) => ({ x: `${d * 40}px`, opacity: 0 }), center: { x: 0, opacity: 1 }, exit: (d) => ({ x: `${d * -40}px`, opacity: 0 }) }}
            initial="enter"
            animate="center"
            exit="exit"
            transition={{ duration: 0.22, ease: [0.4, 0, 0.2, 1] }}
          >
          <div className="px-4 sm:px-6 py-8">

        {/* Loading */}
        {loading && (
          <div className="flex flex-col items-center justify-center py-24 gap-4">
            <div className="w-12 h-12 rounded-2xl bg-[#1e3a5f]/10 dark:bg-slate-800 flex items-center justify-center">
              <WashingMachine size={24} className="text-[#1e3a5f] dark:text-slate-400" strokeWidth={1.5} />
            </div>
            <div className="flex items-center gap-2 text-slate-500 text-sm">
              <RefreshCw size={14} className="animate-spin" />
              Henter status…
            </div>
          </div>
        )}

        {/* Error */}
        {!loading && !connected && (
          <div className="rounded-2xl border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/50 p-6 flex items-start gap-4 mb-6">
            <AlertCircle size={20} className="text-red-500 flex-shrink-0 mt-0.5" strokeWidth={2} />
            <div>
              <p className="font-semibold text-red-700 dark:text-red-400 text-sm">Kan ikke hente data</p>
              <p className="text-red-500 dark:text-red-500 text-xs mt-1">Tjek din internetforbindelse og prøv igen.</p>
            </div>
          </div>
        )}

        {/* No data yet */}
        {!loading && connected && !data && (
          <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-10 flex flex-col items-center gap-3 text-center">
            <Circle size={32} className="text-slate-300 dark:text-slate-600" strokeWidth={1.5} />
            <p className="text-slate-500 dark:text-slate-400 text-sm max-w-xs">
              Ingen data endnu. Cloud Functions er muligvis ikke deployet endnu.
            </p>
          </div>
        )}

        {/* Data */}
        {!loading && data && machines.length > 0 && (
          <>
            {/* Filter tabs */}
            <div className="flex items-center gap-2 mb-5">
              {(
                [
                  { key: 'all', label: `Alle (${machines.length})` },
                  { key: 'washer', label: `Vaskemaskiner (${washers.length})` },
                  { key: 'dryer', label: `Tumblere (${dryers.length})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.key}
                  onClick={() => setFilter(tab.key)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                    filter === tab.key
                      ? 'bg-[#1e3a5f] dark:bg-sky-700 text-white shadow-sm'
                      : 'bg-white dark:bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 hover:text-slate-700 dark:hover:text-slate-300'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Cards grid */}
            {filter === 'all' ? (
              <div className="mb-8 space-y-6">
                {washers.length > 0 && (
                  <section>
                    <div className="flex items-center gap-2 mb-3">
                      <WashingMachine size={14} className="text-slate-400 dark:text-slate-500" strokeWidth={2} />
                      <h2 className="text-xs font-semibold text-slate-400 dark:text-slate-500 uppercase tracking-wider">Vaskemaskiner</h2>
                      <span className="text-xs text-slate-300 dark:text-slate-600 font-normal">({washers.filter(m => m.status === 'free').length} ledige)</span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {washers.map((machine) => (
                        <MachineCard
                          key={machine.id}
                          ref={expandedId === machine.id ? expandedCardRef : null}
                          machine={machine}
                          onNotify={handleNotify}
                          subscribed={isSubscribed(machine.id)}
                          notifying={notifyingId === machine.id}
                          expanded={expandedId === machine.id}
                          onExpand={setExpandedId}
                          closed={closed}
                        />
                      ))}
                    </div>
                  </section>
                )}
                {dryers.length > 0 && (
                  <section>
                    <div className="flex items-center gap-2 mb-3">
                      <Wind size={14} className="text-slate-400 dark:text-slate-500" strokeWidth={2} />
                      <h2 className="text-xs font-semibold text-slate-400 dark:text-slate-500 uppercase tracking-wider">Tørretumblere</h2>
                      <span className="text-xs text-slate-300 dark:text-slate-600 font-normal">({dryers.filter(m => m.status === 'free').length} ledige)</span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {dryers.map((machine) => (
                        <MachineCard
                          key={machine.id}
                          ref={expandedId === machine.id ? expandedCardRef : null}
                          machine={machine}
                          onNotify={handleNotify}
                          subscribed={isSubscribed(machine.id)}
                          notifying={notifyingId === machine.id}
                          expanded={expandedId === machine.id}
                          onExpand={setExpandedId}
                          closed={closed}
                        />
                      ))}
                    </div>
                  </section>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-8">
                {filtered.map((machine) => (
                  <MachineCard
                    key={machine.id}
                    ref={expandedId === machine.id ? expandedCardRef : null}
                    machine={machine}
                    onNotify={handleNotify}
                    subscribed={isSubscribed(machine.id)}
                    notifying={notifyingId === machine.id}
                    expanded={expandedId === machine.id}
                    onExpand={setExpandedId}
                    closed={closed}
                  />
                ))}
              </div>
            )}

            {/* Footer */}
            <div className="text-center text-xs text-slate-400 dark:text-slate-500 space-y-1">
              <p>
                Data hentes fra{' '}
                <a
                  href="https://84-246-243-120.easy.vasketid.dk/ke-normal.htm"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[#1e3a5f]/70 dark:text-sky-400/70 hover:text-[#1e3a5f] dark:hover:text-sky-400 underline underline-offset-2"
                >
                  Easy betalingssystemet
                </a>{' '}
                og opdateres hvert minut.
              </p>
              {data.scrapedAt && (
                <p>
                  Senest scrapet: {formatTime(data.scrapedAt)} ({formatRelativeTime(data.scrapedAt)})
                </p>
              )}
            </div>
          </>
        )}

        </div>
          </motion.div>
        )}

        </AnimatePresence>
      </main>
    </div>
  );
}
