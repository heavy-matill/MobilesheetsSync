import type { MobileSheetsBackup, MobileSheetsBackupOptions } from "./index.js";

export type { MobileSheetsBackup, MobileSheetsBackupFile, MobileSheetsBackupOptions } from "./index.js";

export declare function createMobileSheetsBackup(
    options: MobileSheetsBackupOptions
): Promise<MobileSheetsBackup>;
