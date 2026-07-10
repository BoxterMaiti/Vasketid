const { onSchedule } = require('firebase-functions/v2/scheduler');
const { onRequest } = require('firebase-functions/v2/https');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore, Timestamp, FieldValue } = require('firebase-admin/firestore');
const { getMessaging } = require('firebase-admin/messaging');

initializeApp();

const STATUS_URL = 'https://84-246-243-120.easy.vasketid.dk/Status.asp';
const COLLECTION = 'laundry';
const DOC_ID = 'status';
const PREV_DOC_ID = 'previousStatus';
const STATS_COLLECTION = 'usage_stats';
const SUBSCRIPTIONS_COLLECTION = 'notification_subscriptions';

const OPEN_HOUR = 6;
const CLOSE_HOUR = 23;

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

function getMachineType(name) {
  const upper = name.toUpperCase();
  if (upper.includes('TUMBLER') || upper.includes('TØR') || upper.includes('DRYER')) {
    return 'dryer';
  }
  return 'washer';
}

function stripTags(str) {
  return str.replace(/<[^>]*>/g, '');
}

function cleanCell(str) {
  return stripTags(str)
    .replace(/&nbsp;/gi, ' ')
    .replace(/\u00a0/g, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanTime(str) {
  const t = cleanCell(str);
  if (!t || t === '-' || t === '') return null;
  return t.replace(/^kl\.\s*/i, '').trim() || null;
}

function cleanRemaining(str) {
  const t = cleanCell(str);
  if (!t || t === '-' || t === '' || t === 'Ukendt min.') return null;
  return t;
}

async function scrape() {
  const response = await fetch(STATUS_URL, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36',
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'da-DK,da;q=0.9,en;q=0.8',
      'Connection': 'close',
      'Cookie': 'ASP.NET_SessionId=laundry_scraper_session', 
    },
    signal: AbortSignal.timeout(15000),
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status} fetching ${STATUS_URL}`);
  }

  const buffer = await response.arrayBuffer();
  const html = new TextDecoder('windows-1252').decode(buffer);

  console.log('HTML preview:', html.substring(0, 500));

  const trPattern = /<TR[^>]+BGCOLOR\s*=\s*["']?(#C0FFC0|#2F91FF)["']?[^>]*>([\s\S]*?)<\/TR>/gi;

  const machines = [];
  let match;

  while ((match = trPattern.exec(html)) !== null) {
    const bgcolor = match[1].toUpperCase();
    const rowHtml = match[2];

    const isFree = bgcolor === '#C0FFC0';

    const tdPattern = /<TD[^>]*>([\s\S]*?)<\/TD>/gi;
    const cells = [];
    let tdMatch;
    while ((tdMatch = tdPattern.exec(rowHtml)) !== null) {
      cells.push(tdMatch[1]);
    }

    if (cells.length < 3) continue;

    const name = cleanCell(cells[0]);
    if (!name) continue;

    const price = cleanCell(cells[1]);
    const status = isFree ? 'free' : 'busy';
    const remainingTime = cells[3] ? cleanRemaining(cells[3]) : null;
    const startTime = cells[4] ? cleanTime(cells[4]) : null;
    const id = name.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '');

    machines.push({ id, name, type: getMachineType(name), status, price, remainingTime, startTime });
  }

  console.log(`Parsed ${machines.length} machines from HTML (length: ${html.length})`);

  if (machines.length === 0) {
    console.error('No machines found. HTML sample (500-2000):', html.substring(500, 2000));
    throw new Error('No machines found in scraped HTML - structure may have changed');
  }

  return machines;
}

async function updateFirestore(machines) {
  const db = getFirestore();
  const statusRef = db.collection(COLLECTION).doc(DOC_ID);
  const prevRef = db.collection(COLLECTION).doc(PREV_DOC_ID);

  // Read current status before overwriting so we can detect transitions
  const currentSnap = await statusRef.get();
  const previousMachines = currentSnap.exists ? (currentSnap.data().machines ?? []) : [];

  // Write previous status snapshot
  if (previousMachines.length > 0) {
    await prevRef.set({ machines: previousMachines, savedAt: Timestamp.now() });
  }

  // Write new status
  await statusRef.set({
    machines,
    scrapedAt: Timestamp.now(),
    lastUpdated: new Date().toISOString(),
    source: STATUS_URL,
  });

  return previousMachines;
}

async function recordUsageStats(machines) {
  const now = new Date(new Date().toLocaleString('en-US', { timeZone: 'Europe/Copenhagen' }));
  const hour = now.getHours();

  if (hour < OPEN_HOUR || hour >= CLOSE_HOUR) return;

  const dayKey = DAYS[now.getDay()];
  const docId = `${dayKey}_${String(hour).padStart(2, '0')}`;

  const washers = machines.filter((m) => m.type === 'washer');
  const dryers = machines.filter((m) => m.type === 'dryer');

  const washerBusyRatio = washers.length > 0
    ? washers.filter((m) => m.status === 'busy').length / washers.length
    : null;
  const dryerBusyRatio = dryers.length > 0
    ? dryers.filter((m) => m.status === 'busy').length / dryers.length
    : null;

  const db = getFirestore();
  const ref = db.collection(STATS_COLLECTION).doc(docId);

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);

    if (!snap.exists) {
      tx.set(ref, {
        dayKey,
        hour,
        docId,
        washerCount: washerBusyRatio !== null ? 1 : 0,
        washerBusyAvg: washerBusyRatio ?? 0,
        dryerCount: dryerBusyRatio !== null ? 1 : 0,
        dryerBusyAvg: dryerBusyRatio ?? 0,
        lastUpdated: Timestamp.now(),
      });
    } else {
      const d = snap.data();
      const updates = { lastUpdated: Timestamp.now() };

      if (washerBusyRatio !== null) {
        const newCount = (d.washerCount || 0) + 1;
        const newAvg = (d.washerBusyAvg || 0) + (washerBusyRatio - (d.washerBusyAvg || 0)) / newCount;
        updates.washerCount = newCount;
        updates.washerBusyAvg = newAvg;
      }
      if (dryerBusyRatio !== null) {
        const newCount = (d.dryerCount || 0) + 1;
        const newAvg = (d.dryerBusyAvg || 0) + (dryerBusyRatio - (d.dryerBusyAvg || 0)) / newCount;
        updates.dryerCount = newCount;
        updates.dryerBusyAvg = newAvg;
      }

      tx.update(ref, updates);
    }
  });
}

/**
 * Check which machines just transitioned from busy -> free, then send
 * push notifications to all subscribed devices for those machines.
 */
async function sendNotificationsForFreedMachines(previousMachines, currentMachines) {
  // Find machines that were busy and are now free
  const freedMachineIds = new Set();
  for (const current of currentMachines) {
    if (current.status !== 'free') continue;
    const previous = previousMachines.find((p) => p.id === current.id);
    if (previous && previous.status === 'busy') {
      freedMachineIds.add(current.id);
    }
  }

  if (freedMachineIds.size === 0) return;

  console.log(`Freed machines: ${[...freedMachineIds].join(', ')}`);

  const db = getFirestore();
  const messaging = getMessaging();

  // Fetch all subscriptions for freed machines
  const subsSnap = await db.collection(SUBSCRIPTIONS_COLLECTION).get();
  const relevantSubs = subsSnap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .filter((s) => freedMachineIds.has(s.machineId));

  if (relevantSubs.length === 0) return;

  console.log(`Sending ${relevantSubs.length} notifications`);

  await Promise.all(
    relevantSubs.map(async (sub) => {
      const subRef = db.collection(SUBSCRIPTIONS_COLLECTION).doc(sub.id);

      // Atomically claim the subscription by deleting it inside a transaction.
      // If a concurrent run already deleted it, the transaction will find it
      // missing and bail out — preventing duplicate notifications.
      let claimed = false;
      try {
        await db.runTransaction(async (tx) => {
          const snap = await tx.get(subRef);
          if (!snap.exists) return; // already claimed by another run
          tx.delete(subRef);
          claimed = true;
        });
      } catch (err) {
        console.error(`Transaction failed for sub ${sub.id}:`, err);
        return;
      }

      if (!claimed) return;

      const machine = currentMachines.find((m) => m.id === sub.machineId);
      const machineName = machine?.name ?? sub.machineName ?? sub.machineId;
      const machineType = machine?.type === 'dryer' ? 'Tørretumbleren' : 'Vaskemaskinen';

      try {
        await messaging.send({
          token: sub.token,
          notification: {
            title: `${machineName} er færdig`,
            body: `${machineType} er ledig nu — skynd dig!`,
          },
          data: {
            machineId: sub.machineId,
          },
          webpush: {
            notification: {
              icon: '/vaskeri_icon.png',
              badge: '/vaskeri_icon.png',
              tag: sub.machineId,
              renotify: 'true',
            },
          },
        });
      } catch (err) {
        const code = err?.errorInfo?.code ?? '';
        if (
          code !== 'messaging/registration-token-not-registered' &&
          code !== 'messaging/invalid-registration-token'
        ) {
          console.error(`Failed to send to ${sub.id}:`, err);
        }
        // Stale/invalid tokens are already deleted by the transaction above — nothing more to do.
      }
    })
  );
}

exports.scrapeStatus = onSchedule(
  {
    schedule: 'every 3 minutes',
    timeZone: 'Europe/Copenhagen',
    region: 'europe-west1',
  },
  async () => {
    // 1. Tjek om funktionen er sat på pause i Firestore
    const db = getFirestore();
    const statusSnap = await db.collection(COLLECTION).doc(DOC_ID).get();
    
    if (statusSnap.exists && statusSnap.data().isPaused === true) {
      console.log('scrapeStatus ran, however, scraping has been PAUSED via firstore. Skipping.');
      return; // Stopper funktionen helt her!
    }

    // 2. Tjek for åbningstider
    const now = new Date(new Date().toLocaleString('en-US', { timeZone: 'Europe/Copenhagen' }));
    const hour = now.getHours();
    if (hour < OPEN_HOUR || hour >= CLOSE_HOUR) {
      console.log(`Outside opening hours (${hour}:xx) — skipping scrape.`);
      return;
    }

    // 3. Kør det normale scrape-flow
    const machines = await scrape();
    const previousMachines = await updateFirestore(machines);
    await Promise.all([
      recordUsageStats(machines),
      sendNotificationsForFreedMachines(previousMachines, machines),
    ]);
    console.log(`Scraped ${machines.length} machines at ${new Date().toISOString()}`);
  }
);

exports.scrapeNow = onRequest(
  {
    region: 'europe-west1',
    cors: true,
  },
  async (req, res) => {
    try {
      // 1. Forbind til Firestore og tjek om systemet er sat på pause
      const db = getFirestore();
      const statusSnap = await db.collection(COLLECTION).doc(DOC_ID).get();
      
      if (statusSnap.exists && statusSnap.data().isPaused === true) {
        console.log('scrapeNow called, however, scraping has been PAUSED via Firestore.');
        return res.status(503).json({ 
          success: false, 
          message: 'Systemet er midlertidigt sat på pause af administratoren.' 
        });
      }

      // 2. Hvis ikke på pause, fortsæt med det normale scrape-flow
      const machines = await scrape();
      const previousMachines = await updateFirestore(machines);
      await Promise.all([
        recordUsageStats(machines),
        sendNotificationsForFreedMachines(previousMachines, machines),
      ]);
      
      res.json({ success: true, count: machines.length, machines, scrapedAt: new Date().toISOString() });
    } catch (err) {
      console.error('Scrape failed:', err);
      res.status(500).json({ success: false, error: err.message });
    }
  }
);
