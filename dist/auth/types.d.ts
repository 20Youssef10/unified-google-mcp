export interface StoredTokenBundle {
    accountId: string;
    email?: string;
    accessToken: string;
    refreshToken?: string;
    expiryDate?: number;
    scopes: string[];
    tokenType?: string;
    updatedAt: string;
}
export interface TokenStore {
    get(accountId: string): Promise<StoredTokenBundle | undefined>;
    set(accountId: string, bundle: StoredTokenBundle): Promise<void>;
    delete(accountId: string): Promise<void>;
    listAccounts(): Promise<string[]>;
}
export interface ScopePreset {
    id: string;
    description: string;
    scopes: readonly string[];
    containsRestrictedScopes: boolean;
}
export declare const SCOPE_PRESETS: Record<string, ScopePreset>;
/**
 * Scope presets suitable for the local loopback OAuth login flow. The
 * Gemini/Maps/public-API tools use API keys instead of OAuth and are
 * therefore not part of any preset.
 */
export declare const LOGIN_PRESET_IDS: string[];
