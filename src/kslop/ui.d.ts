import type { KslopClient } from './client';
type Client = Pick<KslopClient<unknown>, 'state' | 'subscribe' | 'conflict' | 'resolveConflict' | 'keepLocal' | 'openConflict' | 'openSignIn' | 'signOut'>;
export interface BadgeOptions {
    /** The colour of the main button. */
    accent?: string;
    /** Shows the picture or icon alone, as it always does on a phone held upright. */
    compact?: boolean;
    /** Which edge of the badge its menu lines up with. */
    align?: 'left' | 'right';
}
export declare function mountAccountBadge(client: Client, container: HTMLElement, { accent, compact, align }?: BadgeOptions): () => void;
export interface ConflictDialog {
    focus(): void;
    close(): void;
}
/** Asks which copy to keep, over the game but without stopping it. It takes focus only when `focus` is called. */
export declare function showConflict(client: Client): ConflictDialog;
export {};
