/** What the API and its clients agree on. The Worker, the SDK and the storefront all import it from here. */
export declare const GAME_IDS: readonly ['nightline-90', 'cyberworlds', 'fuhdev', 'wirt-dash'];
export type GameId = (typeof GAME_IDS)[number];
/** The largest request body `PUT /api/saves/:gameId` takes. */
export declare const MAX_SAVE_BYTES: number;
export type Json = string | number | boolean | null | Json[] | {
    [key: string]: Json;
};
export interface User {
    id: string;
    name: string;
    email: string;
    avatarUrl: string | null;
}
export type Session = {
    authenticated: false;
} | {
    authenticated: true;
    user: User;
};
/** What a game says about its last session, for the storefront to show. */
export interface PlaySummary {
    /** Where the player stands, such as "3 of 7 worlds". At most 60 characters. */
    label: string;
    /** How far through the game that is, from 0 to 1. */
    progress?: number;
}
/** Times are milliseconds since 1970. */
export interface SaveInfo {
    schemaVersion: number;
    updatedAt: number;
    /** Changes with the contents. Send it back as `If-Match` to replace exactly this save. */
    etag: string;
    bytes: number;
}
export interface CloudSave extends SaveInfo {
    payload: Json;
}
export interface PlayStats {
    lastPlayedAt: number;
    sessions: number;
    summary: PlaySummary | null;
}
/** One entry of `GET /api/saves`. */
export interface GameRecord {
    gameId: GameId;
    save: SaveInfo | null;
    stats: PlayStats | null;
}
export interface ConflictBody {
    error: 'conflict';
    server: CloudSave;
}
/**
 * Names a save by its contents: base64url SHA-256 of the schema version, a newline and the compact JSON. The client can
 * work it out too, which is how it tells whether this device has changed since the last sync.
 */
export declare function etagOf(schemaVersion: number, payloadJson: string): Promise<string>;
