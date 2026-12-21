export declare function parseCliArgs(argv: readonly string[]): {
    command: string;
    account: string;
    preset: string;
    scopes: string[];
};
export declare function runAuthCli(argv: readonly string[]): Promise<void>;
