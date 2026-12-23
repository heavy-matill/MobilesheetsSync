export interface MobileSheetsDatabaseOptions {
    readOnly?: boolean;
}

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

export interface MobileSheetsFile {
    Id: number;
    SongId: number | null;
    Path: string | null;
    PageOrder: string | null;
    FileSize: number | null;
    LastModified: number | null;
    FileHash: number | null;
}

export interface MobileSheetsCollection {
    Id: number;
    Name: string | null;
}

export interface MobileSheetsSong {
    Id: number;
    Title: string | null;
}

export interface MobileSheetsCollectionFile {
    Id: number;
    SongId: number | null;
    Path: string | null;
}

export interface MobileSheetsFileMetadata {
    path: string;
    lastModified: number;
    fileSize: number;
    fileHash: number;
}

export declare class MobileSheetsDatabase {
    constructor(databasePath: string, options?: MobileSheetsDatabaseOptions);
    listFiles(): MobileSheetsFile[];
    listCollections(): MobileSheetsCollection[];
    getCollectionSongs(collectionName: string): MobileSheetsSong[];
    getCollectionFiles(collectionName: string): MobileSheetsCollectionFile[];
    updateFileMetadata(fileId: number, metadata: MobileSheetsFileMetadata): void;
    close(): void;
}

export declare function openMobileSheetsDatabase(
    databasePath: string,
    options?: MobileSheetsDatabaseOptions
): MobileSheetsDatabase;

export declare function createMobileSheetsBackup(
    options: MobileSheetsBackupOptions
): MobileSheetsBackup;
