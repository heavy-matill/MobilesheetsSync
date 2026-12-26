export interface MobileSheetsBackupFile {
    name: string;
    data: Uint8Array;
    lastModified?: number;
    metadata?: {
        title?: string;
        artist?: string;
        keywords?: string;
    };
}

export interface MobileSheetsBackupOptions {
    libraryName: string;
    files: MobileSheetsBackupFile[];
    date?: Date;
    backupName?: string;
}

export interface MobileSheetsBackup {
    fileName: string;
    mimeType: "application/octet-stream";
    data: Uint8Array;
}

export declare function createMobileSheetsBackup(
    options: MobileSheetsBackupOptions
): MobileSheetsBackup;

export { createMobileSheetsSyncBackup } from "./browser.js";
export type { MobileSheetsSyncBackupOptions } from "./browser.js";
