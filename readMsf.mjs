const signature = [0xff, 0x0f, 0x98, 0x34];

export function isMsf(data) {
    return signature.every((value, index) => data[index] === value);
}

export function readMsf(data) {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    let offset = 0;
    const take = (length) => {
        if (!Number.isSafeInteger(length) || length < 0 || offset + length > data.length) {
            throw new Error("Truncated or invalid MSF record");
        }
        const start = offset;
        offset += length;
        return start;
    };
    const byte = () => view.getUint8(take(1));
    const uint = () => view.getUint32(take(4));
    const float = () => {
        const value = view.getFloat32(take(4));
        if (!Number.isFinite(value)) throw new Error("Invalid MSF coordinate");
        return value;
    };
    const text = () => {
        const length = view.getUint16(take(2));
        return new TextDecoder("utf-8", { fatal: true }).decode(data.subarray(take(length), offset));
    };
    const strings = () => {
        const count = uint();
        if (count > data.length / 2) throw new Error("Invalid MSF string count");
        for (let i = 0; i < count; i++) text();
    };
    const marker = (value) => {
        if (uint() !== (0xffff0000 | value) >>> 0) {
            throw new Error(`Unsupported MSF record at byte ${offset - 4}; expected ${value.toString(16)}`);
        }
    };
    const peek = () => offset + 4 <= data.length ? view.getUint32(offset) : -1;
    if (!isMsf(data)) throw new Error("Not a MobileSheets MSF package");
    take(8);
    if (uint() !== 29) throw new Error("Unsupported MSF version (only version 29 is supported)");
    take(4);
    marker(0x0099);
    marker(0x0100);
    if (uint() !== 1) throw new Error("Compare a song export, not a setlist MSF");
    const songCount = uint();
    if (songCount === 0) throw new Error("This MSF contains no songs or PDFs. Export a selected song with its annotations.");
    if (songCount !== 1) throw new Error("Compare an MSF containing exactly one song");
    marker(0x0120);
    const title = text();
    uint();
    text();
    for (let i = 0; i < 4; i++) strings();
    for (let i = 0; i < 3; i++) text();
    strings();
    strings();
    uint();
    for (let i = 0; i < 3; i++) strings();
    uint();
    uint();
    take(uint() * 4);
    strings();
    const selectedPageCount = uint();
    uint();
    take(4 + 1 + 4 + 34);
    const pageCount = uint();
    if (pageCount !== selectedPageCount || pageCount > data.length / 52) {
        throw new Error("Unsupported MSF page layout");
    }
    const pages = [];
    for (let i = 0; i < pageCount; i++) {
        marker(0x0121);
        const pageIndex = uint();
        const sourcePage = uint();
        if (pageIndex !== i || sourcePage !== i) throw new Error("MSF reordered pages are not supported");
        take(40);
        marker(0x0124);
        const crop = { left: uint(), top: uint(), right: uint(), bottom: uint() };
        marker(0x0125);
        const annotations = [];
        while (peek() === 0xffff0180) {
            marker(0x0180);
            const layer = text();
            const layerIndex = uint();
            const visible = byte() !== 0;
            uint();
            marker(0x0189);
            while (peek() === 0xffff0126) {
                marker(0x0126);
                uint();
                const type = byte();
                const opacity = byte() / 100;
                const zoom = float();
                const zoomY = float();
                const version = uint();
                const sourceWidth = float();
                const sourceHeight = float();
                if (type !== 2 || version !== 2 || sourceWidth <= 0 || sourceHeight <= 0 || zoom <= 0 || zoomY <= 0) {
                    throw new Error("Unsupported native MSF annotation (only version-2 ink is supported)");
                }
                const penMode = byte();
                const color = uint();
                const lineWidth = float();
                if (opacity > 1 || lineWidth < 0 || penMode !== 2) {
                    throw new Error("Unsupported native MSF pen style");
                }
                const strokeCount = uint();
                if (strokeCount > data.length / 12) throw new Error("Invalid MSF stroke count");
                const strokes = [];
                for (let stroke = 0; stroke < strokeCount; stroke++) {
                    const count = uint();
                    if (count < 3 || count > (data.length - offset) / 4) throw new Error("Invalid MSF ink points");
                    const mode = float();
                    const coordinateCount = float();
                    const width = float();
                    if (mode !== 0 || coordinateCount !== count - 3 || coordinateCount % 2 !== 0 || width < 0) {
                        throw new Error("Unsupported MSF ink stroke layout");
                    }
                    const points = [];
                    for (let point = 0; point < coordinateCount; point += 2) {
                        const x = float();
                        const y = float();
                        if (x > 1e30 && y > 1e30) continue;
                        points.push([x, y]);
                    }
                    strokes.push({ mode, width, points });
                }
                marker(0x0135);
                annotations.push({
                    subtype: "Ink", layer, layerIndex, visible, opacity, zoom, zoomY,
                    sourceWidth, sourceHeight, penMode, color, lineWidth, strokes,
                });
            }
        }
        marker(0x0139);
        pages.push({ crop, annotations });
    }
    marker(0x0154);
    take(24);
    marker(0x0157);
    marker(0x0170);
    take(25);
    marker(0x0179);
    marker(0x0501);
    if (uint() !== 1 || uint() !== 1) throw new Error("MSF must contain one PDF file");
    const pageOrder = text();
    const fileName = text().split(/[\\/]/).pop();
    uint();
    const pdfPageCount = view.getUint16(take(2));
    uint();
    take(8);
    const size = Number(view.getBigUint64(take(8)));
    text();
    const pdf = data.slice(take(size), offset);
    marker(0x0529);
    marker(0x0999);
    marker(0x5000);
    if (offset !== data.length) throw new Error("Unexpected trailing MSF data");
    const expectedOrder = pdfPageCount === 1 ? ["1", "1-1"] : [`1-${pdfPageCount}`];
    if (pdfPageCount !== pageCount || !expectedOrder.includes(pageOrder)) {
        throw new Error("MSF page selections are not supported; export all PDF pages in their original order");
    }
    return { pdf, title, fileName, pages };
}
