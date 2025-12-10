// shared/types.ts (compartido frontend/backend)
export type ID = string;

export interface Player {
  id: ID; // socket id o uuid
  name: string;
  avatar?: string; // url o id de avatar
  bg?: string;
  isHost?: boolean;
  connected: boolean;
  vote?: ID | 'abstain' | null;
}

export interface RoomConfig {
  rounds: number; // 2..N
  turnTimerSeconds: number; // ej. 30
  impostorCount?: number; // usually 1
}

export type Turn = {
  roundIndex: number; // 0-based
  speakerOrder: ID[]; // orden de quien habla (cada jugador aparece una vez)
  currentSpeakerIndex: number; // índice en speakerOrder
  turnRemainingSeconds?: number;
};

export type RoomState =
  | 'waiting' // lobby
  | 'inRound' // durante rondas
  | 'discussion' // después de rondas antes de votacion
  | 'voting'
  | 'ended';

export interface Room {
  id: ID;
  hostId: ID;
  players: Player[];
  config: RoomConfig;
  state: RoomState;
  impostorIds: ID[]; // ids de impostores (si multiple)
  secretWords?: Record<ID, string | 'IMPOSTOR'>; // map playerId -> word or 'IMPOSTOR'
  currentTurn?: Turn;
  roundIndex: number; // 0-based actual
  votes?: Record<ID, ID | 'abstain'>; // who vota a quién
}
