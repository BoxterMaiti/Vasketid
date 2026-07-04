import { useState, useEffect, useCallback } from 'react';
import { getToken, onMessage } from 'firebase/messaging';
import { doc, setDoc, deleteDoc, onSnapshot, collection, query, where } from 'firebase/firestore';
import { db, messagingPromise } from './firebase';

const VAPID_KEY = import.meta.env.VITE_FIREBASE_VAPID_KEY;
const DEVICE_KEY = 'vaskeri_device_id';

function getDeviceId(): string {
  let id = localStorage.getItem(DEVICE_KEY);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(DEVICE_KEY, id);
  }
  return id;
}

async function getAppServiceWorkerRegistration(): Promise<ServiceWorkerRegistration | undefined> {
  if (!('serviceWorker' in navigator)) return undefined;

  const existing = await navigator.serviceWorker.getRegistration('/');
  if (existing) return existing;

  try {
    const swUrl = import.meta.env.DEV ? '/dev-sw.js?dev-sw' : '/sw.js';
    const registration = await navigator.serviceWorker.register(swUrl, { scope: '/' });
    return await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<ServiceWorkerRegistration>((resolve) => {
        window.setTimeout(() => resolve(registration), 3000);
      }),
    ]);
  } catch (err) {
    console.error('Failed to register notification service worker:', err);
    return undefined;
  }
}

export type SubscriptionState = 'idle' | 'requesting' | 'subscribed' | 'denied' | 'unsupported';

export function useNotifications() {
  const [subscribedMachineIds, setSubscribedMachineIds] = useState<Set<string>>(new Set());
  const [permissionState, setPermissionState] = useState<SubscriptionState>('idle');
  const deviceId = getDeviceId();

  // Listen to this device's subscriptions in real-time
  useEffect(() => {
    const q = query(
      collection(db, 'notification_subscriptions'),
      where('deviceId', '==', deviceId)
    );
    const unsub = onSnapshot(q, (snap) => {
      const ids = new Set(snap.docs.map((d) => d.data().machineId as string));
      setSubscribedMachineIds(ids);
    });
    return unsub;
  }, [deviceId]);

  // Listen for foreground messages and show a browser notification.
  // On iOS the service worker fires onBackgroundMessage even in the foreground,
  // so we skip the manual notification there to avoid duplicates.
  useEffect(() => {
    const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    if (isIOS) return;

    let unsubMsg: (() => void) | undefined;
    messagingPromise.then((messaging) => {
      if (!messaging) return;
      unsubMsg = onMessage(messaging, (payload) => {
        const { title, body } = payload.notification ?? {};
        if (Notification.permission === 'granted') {
          new Notification(title ?? 'Vaskeri', {
            body: body ?? '',
            icon: '/vaskeri_icon.png',
            tag: payload.data?.machineId ?? 'vaskeri',
          });
        }
      });
    });
    return () => unsubMsg?.();
  }, []);

  const subscribe = useCallback(async (machineId: string, machineName: string) => {
    setPermissionState('requesting');

    const messaging = await messagingPromise;
    if (!messaging) {
      setPermissionState('unsupported');
      return false;
    }

    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      setPermissionState('denied');
      return false;
    }

    try {
      const serviceWorkerRegistration = await getAppServiceWorkerRegistration();
      if (!serviceWorkerRegistration) {
        setPermissionState('unsupported');
        return false;
      }
      const token = await getToken(messaging, { vapidKey: VAPID_KEY, serviceWorkerRegistration });
      const subId = `${deviceId}_${machineId}`;
      await setDoc(doc(db, 'notification_subscriptions', subId), {
        deviceId,
        machineId,
        machineName,
        token,
        subscribedAt: new Date().toISOString(),
      });
      setPermissionState('subscribed');
      return true;
    } catch (err) {
      console.error('Failed to subscribe:', err);
      setPermissionState('unsupported');
      return false;
    }
  }, [deviceId]);

  const unsubscribe = useCallback(async (machineId: string) => {
    const subId = `${deviceId}_${machineId}`;
    await deleteDoc(doc(db, 'notification_subscriptions', subId));
  }, [deviceId]);

  const isSubscribed = useCallback((machineId: string) => {
    return subscribedMachineIds.has(machineId);
  }, [subscribedMachineIds]);

  return { subscribe, unsubscribe, isSubscribed, permissionState };
}
