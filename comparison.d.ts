export interface PdfGeometry {
    mediaBox: { x: number; y: number; width: number; height: number };
    cropBox: { x: number; y: number; width: number; height: number };
    rotation: number;
}

export interface PdfAnnotation {
    subtype: string;
    rect: number[];
    contents: string;
    color: number[] | null;
    opacity: number;
    border?: { width: number; style: number; dashArray: number[] };
    inkLists?: number[][];
    quadPoints?: number[];
    vertices?: number[];
    fieldValue?: string | string[];
}

export interface NativeMsfInk {
    subtype: "Ink";
    layer: string;
    layerIndex: number;
    visible: boolean;
    opacity: number;
    zoom: number;
    zoomY: number;
    sourceWidth: number;
    sourceHeight: number;
    penMode: number;
    color: number;
    lineWidth: number;
    strokes: Array<{ mode: number; width: number; points: number[][] }>;
}

export interface PixelDifference {
    width: number;
    height: number;
    changedPixels: number;
    changedFraction: number;
    bounds: { x: number; y: number; width: number; height: number } | null;
    regions: Array<{ x: number; y: number; width: number; height: number; changedPixels: number }>;
}

export interface DocumentComparisonPage {
    page: number;
    status: "added" | "removed" | "changed" | "unchanged";
    referenceGeometry: PdfGeometry | null;
    uploadedGeometry: PdfGeometry | null;
    geometryChanged: boolean;
    geometryIgnored: boolean;
    crop: {
        source: "msf" | "pdf-box" | "visual";
        confidence: number;
        bounds: { x: number; y: number; width: number; height: number };
        margins: { left: number; top: number; right: number; bottom: number };
        ignored: boolean;
    } | null;
    annotations: { added: PdfAnnotation[]; removed: PdfAnnotation[] };
    native: {
        crop: { left: number; top: number; right: number; bottom: number };
        annotations: NativeMsfInk[];
    } | null;
    contentChanged: boolean;
    contentDifference: PixelDifference;
    visualDifference: PixelDifference;
    rawVisualDifference: PixelDifference;
    previews?: { reference: string | null; uploaded: string | null; difference: string; differencesOnly: string };
}

export interface DocumentComparison {
    format: "pdf" | "msf";
    title: string | null;
    referencePageCount: number;
    uploadedPageCount: number;
    changed: boolean;
    pixelTolerance: number;
    maxDimension: number;
    ignoreCrop: boolean;
    renderingTolerance: number;
    warnings: string[];
    pages: DocumentComparisonPage[];
}

export interface DocumentComparisonOptions {
    reference: Uint8Array;
    uploaded: Uint8Array;
    includePreviews?: boolean;
    pixelTolerance?: number;
    maxDimension?: number;
    ignoreCrop?: boolean;
    renderingTolerance?: number;
}

export declare function compareMobileSheetsDocuments(options: DocumentComparisonOptions): Promise<DocumentComparison>;
