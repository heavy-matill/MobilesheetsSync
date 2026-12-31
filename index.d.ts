export interface MobileSheetsMetadata {
    title?: string;
    artist?: string;
    artists?: string[];
    albums?: string[];
    genres?: string[];
    composers?: string[];
    sourceTypes?: string[];
    customGroups?: string[];
    keys?: string[];
    signatures?: string[];
    years?: string[];
    collections?: string[];
    sortTitle?: string;
    keywords?: string;
    custom?: string;
    custom2?: string;
    difficulty?: number;
    duration?: number;
    rating?: number;
    tempos?: number[];
}

export interface MobileSheetsAudioFile {
    name: string;
    data: Uint8Array;
    durationMs: number;
    lastModified?: number;
}

export interface MobileSheetsBackupFile {
    name: string;
    data: Uint8Array;
    lastModified?: number;
    pageCount?: number;
    pages?: string;
    audioFiles?: MobileSheetsAudioFile[];
    metadata?: MobileSheetsMetadata;
}

export interface MobileSheetsBackupOptions {
    libraryName: string;
    files: MobileSheetsBackupFile[];
    setlists?: Array<{ name: string; fileIndexes: number[] }>;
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

export { createMobileSheetsImport, createMobileSheetsImports, createMobileSheetsSyncBackup } from "./browser.js";
export type { MobileSheetsImportOptions, MobileSheetsSyncBackupOptions } from "./browser.js";
export { compareMobileSheetsDocuments } from "./comparison.js";
export type {
    DocumentComparison, DocumentComparisonOptions, DocumentComparisonPage,
    NativeMsfInk, PdfAnnotation, PdfGeometry, PixelDifference,
} from "./comparison.js";
