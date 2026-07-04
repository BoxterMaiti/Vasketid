export type MachineType = 'washer' | 'dryer';
export type MachineStatus = 'free' | 'busy' | 'unknown';

export interface Machine {
  id: string;
  name: string;
  type: MachineType;
  status: MachineStatus;
  price: string;
  remainingTime: string | null;
  startTime: string | null;
}

export interface LaundryData {
  machines: Machine[];
  lastUpdated: string | null;
  scrapedAt: string | null;
}

export interface UsageStat {
  docId: string;
  dayKey: string; // 'mon', 'tue', etc.
  hour: number;   // 6–22
  washerBusyAvg: number; // 0–1
  dryerBusyAvg: number;  // 0–1
  washerCount: number;
  dryerCount: number;
}
