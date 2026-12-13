/**
 * ltt-classroom-v1 wire reference.
 * This file is documentation/types only; the standalone server is CommonJS.
 */

export const BUILD = 'ltt-classroom-v1' as const;

export type State = {
  code: string;
  episodeId: string;
  revision: number;
  players: Array<{ id: string; name: string; connected: boolean }>;
  visited: string[];
  solved: string[];
  hints: Record<string, number>;
  contributions: Record<string, number>;
};

export type ClientMessage =
  | { type: 'create'; name: string; episodeId: string }
  | { type: 'join'; code: string; name: string }
  | { type: 'resume'; code: string; token: string }
  | { type: 'inspect'; placeId: string; revision: number; actionId?: string }
  | { type: 'answer'; placeId: string; choice: number; revision: number; actionId?: string }
  | { type: 'hint'; placeId: string; revision: number; actionId?: string }
  | { type: 'leave' };

export type ServerMessage =
  | { type: 'welcome'; build: typeof BUILD; token: string; selfId: string; state: State }
  | { type: 'state'; state: State }
  | { type: 'answer'; placeId: string; correct: boolean; reason?: string; actionId?: string }
  | { type: 'inspect'; placeId: string; visited: boolean; revision: number; actionId?: string }
  | { type: 'hint'; placeId: string; hints: number; revision: number; actionId?: string }
  | { type: 'error'; code: string; message: string; actionId?: string };
