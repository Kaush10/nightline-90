import { type GameId, type PlaySummary, type Session, type User } from './contract';
import { type SaveStorage } from './storage';
import { type BadgeOptions } from './ui';
export declare const API_BASE = "https://kslop-api.kaushrajesh.com";
export interface KslopOptions<Save> {
    gameId: GameId;
    /** Raise it whenever the shape of the save changes. */
    schemaVersion: number;
    apiBase?: string;
    /** Where the game already keeps its save. The SDK writes the same plain JSON there. */
    localStorageKey?: string;
    /**
     * For a game whose save is not simply one key, such as one with settings in it that belong to this device. The game
     * goes on writing its own storage, and calls `changed` when it has.
     */
    storage?: SaveStorage<Save>;
    /** Set it when `storage.write` adds to what is here and never takes away, as best times can. The player is then never asked to choose. */
    combines?: boolean;
    /** Where the player stands. It tells two copies apart in a conflict, and is what the storefront shows. */
    describeSave?: (save: Save) => PlaySummary;
    /** Called when a cloud save has replaced the one on this device during play. Reloads the page if left out. */
    onCloudSave?: (loaded: LoadedSave<Save>) => void;
    /** Local work can point this at the mock sign-in. */
    signInPath?: string;
    fetch?: typeof fetch;
}
export interface LoadedSave<Save> {
    payload: Save;
    /** The version it was written with, for the game to migrate from. */
    schemaVersion: number;
}
export type SyncStatus = 
/** Signed out. Saves stay on this device. */
'guest' | 'syncing' | 'synced'
/** The API has not answered yet, or could not be reached. Saves stay on this device and go up later. */
 | 'offline'
/** Both copies changed. Nothing is uploaded until the player chooses. */
 | 'conflict'
/** Over the size cap. */
 | 'too-large'
/** The cloud save was written by a newer version of the game than this one. */
 | 'newer';
/** One side of a conflict, as the player sees it. */
export interface SaveCopy {
    detail: string | null;
    savedAt: number | null;
    bytes: number;
}
export interface KslopState {
    /** Null while signed out, and until the API has answered. */
    user: User | null;
    status: SyncStatus;
}
export interface KslopClient<Save> {
    readonly state: KslopState;
    subscribe(listener: (state: KslopState) => void): () => void;
    /** Asks the API who is signed in, and catches up with their cloud save. */
    getSession(): Promise<Session>;
    signInUrl(returnTo?: string): string;
    openSignIn(returnTo?: string): void;
    /** Resolves false when the API could not be reached, in which case the player is still signed in. */
    signOut(): Promise<boolean>;
    /** This device's save after catching up with the cloud, or null for a new player. Never waits more than 2.5 seconds. */
    loadSave(): Promise<LoadedSave<Save> | null>;
    /** Writes to this device before it returns. The upload follows on its own. */
    save(payload: Save): void;
    /** Says that the game has written its own storage. The upload follows on its own. */
    changed(): void;
    /** The game has picked up progress saved by another tab. */
    refreshLocal(): void;
    /** Uploads or downloads whatever is outstanding now. */
    sync(): Promise<void>;
    /** Both copies while they are in conflict, otherwise null. */
    conflict(): {
        cloud: SaveCopy;
        local: SaveCopy;
    } | null;
    /** Replaces one copy with the other. */
    resolveConflict(choice: 'cloud' | 'local'): Promise<void>;
    /** Leaves both copies alone and closes the dialog. The badge offers the choice again. */
    keepLocal(): void;
    /** Shows the dialog again while the copies are in conflict, and moves the keyboard into it. */
    openConflict(): void;
    /** Returns a function that removes it. */
    mountAccountBadge(container: HTMLElement, options?: BadgeOptions): () => void;
    /** Stops timers and listeners and closes the conflict dialog. A sync under way no longer touches the page. */
    destroy(): void;
}
export declare function createKslopClient<Save = unknown>(options: KslopOptions<Save>): KslopClient<Save>;
