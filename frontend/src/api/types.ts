export type NodeId = 'G' | 'S1' | 'S2' | 'S3' | 'S4' | 'S5';
export type Transport = 'TCP' | 'USB';
export type BarrierId = 'entry' | 'exit';
export type SlotState = 'free' | 'occupied' | 'unknown';
export type CommandStatus = 'accepted' | 'executing' | 'done' | 'rejected' | 'unknown' | 'expired' | 'failed';
export interface Observation {
  quality?: 'valid' | 'unknown' | 'stale' | 'unavailable';
  ageMs?: number | null;
  updatedAt?: number | null;
}

export interface Station extends Observation {
  id: NodeId;
  role: string;
  online: boolean;
  updatedAt: number | null;
  schemaVersion?: number | null;
  bootEpoch?: number | null;
  sampleSequence?: number | null;
}

export interface ParkingSlot extends Observation {
  id: number;
  nodeId: 'S1' | 'S2';
  occupied: boolean | null;
  sessionId: string | null;
}

export interface Barrier extends Observation {
  id: BarrierId;
  nodeId: 'S3' | 'S4';
  state: 'CLOSED' | 'OPENING' | 'OPEN' | 'CLOSING' | 'FAULT' | 'UNKNOWN';
  obstacle: boolean | null;
  vehiclePresent: boolean | null;
  feedback: 'estimated' | 'measured' | 'unknown';
}

export interface ParkingSession {
  id: string;
  plate: string;
  slotId: number | null;
  enteredAt: number | null;
  exitedAt: number | null;
  status: 'pending_entry' | 'active' | 'paid' | 'pending_exit' | 'completed' | 'cancelled';
  hourlyRateBani: number;
  amountDueBani: number;
  paidBani: number;
}

export interface SessionPage {
  items: ParkingSession[];
  nextCursor: string | null;
}

export interface ParkingEvent {
  id: string;
  at: number;
  level: 'info' | 'success' | 'warning' | 'error';
  message: string;
  code?: string;
}

export interface CommandResult {
  commandId: string;
  status: CommandStatus;
  message: string;
  createdAt?: number;
  updatedAt?: number;
  sessionId?: string | null;
  error?: { code: string; message: string; retryable: boolean } | null;
}

export interface ParkingSnapshot {
  mode: 'simulation' | 'hardware';
  transport: Transport;
  updatedAt: number;
  hourlyRateBani: number;
  stations: Station[];
  slots: ParkingSlot[];
  barriers: Barrier[];
  sessions: ParkingSession[];
  events: ParkingEvent[];
  commands: CommandResult[];
  contractVersion?: string;
  staleAfterMs?: number;
  capacity?: { physicalOccupied: number | null; outstandingClaims: number; available: number | null; reconciliationRequired: boolean };
}

export type ParkingSnapshotState =
  | { status: 'idle' | 'loading' | 'unauthorized'; snapshot: null }
  | { status: 'offline'; snapshot: null; message: string }
  | { status: 'online'; snapshot: ParkingSnapshot };

export type ParkingApiState = ParkingSnapshotState & { hasCredential: boolean };

export interface LegacyTelemetry {
  profile: 'hybrid-v1-readonly';
  selected: boolean;
  enabled: boolean;
  readOnly: true;
  unitId: number;
  protocolVersion: 256 | null;
  connected: boolean;
  quality: 'reported' | 'unknown' | 'stale' | 'unavailable' | 'incompatible' | 'disabled';
  observedAt: number | null;
  ageMs: number | null;
  staleAfterMs: number;
  deviceHealth: 1 | 2 | null;
  physicalSlotId: 1;
  deviceKnown: boolean | null;
  occupied: boolean | null;
  rawRegisters: number[] | null;
  freshnessGuarantee: 'communication-only';
  message: string;
}
