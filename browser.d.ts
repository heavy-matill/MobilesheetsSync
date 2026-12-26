import type { MobileSheetsBackup, MobileSheetsBackupOptions } from "./index.js";

export type { MobileSheetsBackup, MobileSheetsBackupFile, MobileSheetsBackupOptions } from "./index.js";

export declare function createMobileSheetsBackup(
    options: MobileSheetsBackupOptions
): Promise<MobileSheetsBackup>;

export interface MobileSheetsSyncBackupOptions {
    sourceBackup: Uint8Array;
    files: Array<{ name: string; data: Uint8Array }>;
    date?: Date;
    backupName?: string;
}

export declare function createMobileSheetsSyncBackup(
    options: MobileSheetsSyncBackupOptions
): Promise<MobileSheetsBackup>;
