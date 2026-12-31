import type { MobileSheetsBackup, MobileSheetsBackupOptions } from "./index.js";

export { compareMobileSheetsDocuments } from "./comparison.js";
export type {
    DocumentComparison, DocumentComparisonOptions, DocumentComparisonPage,
    NativeMsfInk, PdfAnnotation, PdfGeometry, PixelDifference,
} from "./comparison.js";

export type {
    MobileSheetsAudioFile, MobileSheetsBackup, MobileSheetsBackupFile,
    MobileSheetsBackupOptions, MobileSheetsMetadata,
} from "./index.js";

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

export interface MobileSheetsImportOptions {
    files: MobileSheetsBackupOptions["files"];
    setlists?: MobileSheetsBackupOptions["setlists"];
    date?: Date;
    importName?: string;
}

export declare function createMobileSheetsImport(
    options: MobileSheetsImportOptions
): Promise<MobileSheetsBackup>;

export declare function createMobileSheetsImports(
    options: MobileSheetsImportOptions
): Promise<MobileSheetsBackup[]>;
