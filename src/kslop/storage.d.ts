import type { GameId, Json, PlayStats, PlaySummary } from './contract';
export declare function write(key: string, value: string): void;
export declare function readJson(key: string): Json;
/** This device's copy of what goes in the cloud. */
export interface SaveStorage<Save> {
    /** Null while there is nothing worth keeping, so that a cloud save can take its place without asking. */
    read(): Save | null;
    write(save: Save): void;
}
/** For a save kept under several keys. In the cloud it is one object, with a field for each key in use. */
export declare const keyStorage: (keys: string[]) => SaveStorage<Record<string, Json>>;
/** What this browser remembers about its last sync. The save itself stays in the game's own key, in the game's own format. */
export interface SyncNote {
    /** Whose cloud save `etag` names. */
    userId: string | null;
    /** The copy both sides last agreed on. */
    etag: string | null;
    /** The last copy this device uploaded, whether or not it heard that it arrived. */
    sent: string | null;
    /** A conflicting cloud save the player chose to leave for later. */
    deferred: string | null;
    savedAt: number | null;
    schemaVersion: number;
}
export declare const readNote: (saveKey: string) => SyncNote | null;
export declare const writeNote: (saveKey: string, note: SyncNote) => void;
/** The last session on this browser, signed in or not. */
export declare const readLocalPlay: (gameId: GameId) => PlayStats | null;
export declare function writeLocalPlay(gameId: GameId, summary: PlaySummary | null): void;
