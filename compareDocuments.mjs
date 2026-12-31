import { PDFDocument } from "pdf-lib";
import { isMsf, readMsf } from "./readMsf.mjs";

function geometry(page) {
    return { mediaBox: page.getMediaBox(), cropBox: page.getCropBox(), rotation: page.getRotation().angle };
}

function sameGeometry(first, second) {
    return Math.abs(first.rotation - second.rotation) < 0.01 &&
        ["mediaBox", "cropBox"].every((box) =>
            ["x", "y", "width", "height"].every((key) => Math.abs(first[box][key] - second[box][key]) < 0.01));
}

function annotationData(annotation) {
    return {
        subtype: annotation.subtype ?? String(annotation.annotationType),
        rect: annotation.rect,
        contents: annotation.contentsObj?.str ?? "",
        color: annotation.color ? Array.from(annotation.color) : null,
        opacity: annotation.opacity ?? 1,
        border: annotation.borderStyle,
        inkLists: annotation.inkLists?.map((points) => Array.from(points)),
        quadPoints: annotation.quadPoints ? Array.from(annotation.quadPoints) : undefined,
        vertices: annotation.vertices ? Array.from(annotation.vertices) : undefined,
        fieldValue: annotation.fieldValue,
    };
}

function annotationChanges(reference, uploaded) {
    const remaining = uploaded.map((annotation) => ({ annotation, key: JSON.stringify(annotation) }));
    const removed = [];
    for (const annotation of reference) {
        const index = remaining.findIndex((item) => item.key === JSON.stringify(annotation));
        if (index === -1) removed.push(annotation);
        else remaining.splice(index, 1);
    }
    return { added: remaining.map((item) => item.annotation), removed };
}

function drawNative(context, annotations, scale) {
    for (const annotation of annotations.filter((item) => item.visible)) {
        const { color, opacity } = annotation;
        context.strokeStyle = `rgba(${color >>> 16 & 255},${color >>> 8 & 255},${color & 255},${(color >>> 24) / 255 * opacity})`;
        context.lineCap = "round";
        context.lineJoin = "round";
        for (const stroke of annotation.strokes) {
            if (!stroke.points.length) continue;
            context.lineWidth = stroke.width * scale;
            context.beginPath();
            context.moveTo(stroke.points[0][0] * scale, stroke.points[0][1] * scale);
            for (const [x, y] of stroke.points.slice(1)) context.lineTo(x * scale, y * scale);
            context.stroke();
        }
    }
}

async function render(document, pageNumber, scale, annotationMode, native) {
    const page = await document.getPage(pageNumber);
    const viewport = page.getViewport({ scale });
    const entry = document.canvasFactory.create(Math.ceil(viewport.width), Math.ceil(viewport.height));
    try {
        if (native?.annotations.some((annotation) => viewport.rotation !== 0 ||
            Math.abs(annotation.sourceWidth * scale - viewport.width) > 1 ||
            Math.abs(annotation.sourceHeight * scale - viewport.height) > 1)) {
            throw new Error("Unsupported native MSF ink coordinate system or page rotation");
        }
        await page.render({ canvas: entry.canvas, canvasContext: entry.context, viewport, annotationMode,
            background: "white" }).promise;
        if (native) drawNative(entry.context, native.annotations, scale);
        const crop = native?.crop;
        if (crop && Object.values(crop).some((value) => value !== 0)) {
            const { left, top, right, bottom } = crop;
            if (right <= left || bottom <= top || right * scale > entry.canvas.width + 1 ||
                bottom * scale > entry.canvas.height + 1) {
                throw new Error("Native MSF crop lies outside the PDF page");
            }
            const cropped = document.canvasFactory.create(Math.max(1, Math.round((right - left) * scale)),
                Math.max(1, Math.round((bottom - top) * scale)));
            cropped.context.fillStyle = "white";
            cropped.context.fillRect(0, 0, cropped.canvas.width, cropped.canvas.height);
            cropped.context.drawImage(entry.canvas, left * scale, top * scale, (right - left) * scale,
                (bottom - top) * scale, 0, 0, cropped.canvas.width, cropped.canvas.height);
            document.canvasFactory.destroy(entry);
            return cropped;
        }
        return entry;
    } catch (error) {
        if (entry.canvas) document.canvasFactory.destroy(entry);
        throw new Error(`Could not render PDF page ${pageNumber}: ${error.message}`, { cause: error });
    }
}

function pixelDifference(reference, uploaded, factory, tolerance, radius, includeDifferenceOnly = false) {
    const width = Math.max(reference?.canvas.width ?? 0, uploaded?.canvas.width ?? 0);
    const height = Math.max(reference?.canvas.height ?? 0, uploaded?.canvas.height ?? 0);
    const images = [reference, uploaded].map((entry) => entry
        ? { width: entry.canvas.width, height: entry.canvas.height,
            data: entry.context.getImageData(0, 0, entry.canvas.width, entry.canvas.height).data } : null);
    const output = factory.create(width, height);
    const image = output.context.createImageData(width, height);
    const onlyImage = includeDifferenceOnly ? output.context.createImageData(width, height) : null;
    onlyImage?.data.fill(255);
    let changedPixels = 0;
    let minX = width, minY = height, maxX = -1, maxY = -1;
    const tiles = new Map();
    const channel = (source, x, y, color) => source && x < source.width && y < source.height
        ? source.data[(y * source.width + x) * 4 + color] : 255;
    const matchesNearby = (source, target, x, y) => {
        const red = channel(source, x, y, 0);
        const green = channel(source, x, y, 1);
        const blue = channel(source, x, y, 2);
        const neutral = Math.max(red, green, blue) - Math.min(red, green, blue) <= 8;
        let darkest = 255, lightest = 0;
        for (let row = Math.max(0, y - radius); row <= Math.min(height - 1, y + radius); row++) {
            for (let column = Math.max(0, x - radius); column <= Math.min(width - 1, x + radius); column++) {
                const r = channel(target, column, row, 0);
                const g = channel(target, column, row, 1);
                const b = channel(target, column, row, 2);
                if (Math.max(Math.abs(red - r), Math.abs(green - g), Math.abs(blue - b)) <= tolerance) return true;
                if (Math.max(r, g, b) - Math.min(r, g, b) <= 8) {
                    if (neutral && red <= 200 && r <= 200) return true;
                    darkest = Math.min(darkest, r);
                    lightest = Math.max(lightest, r);
                }
            }
        }
        // Neutral edge tones can differ when one export rasterizes the same black-and-white stroke.
        return neutral &&
            red >= darkest - tolerance && red <= lightest + tolerance;
    };
    const sameEdgeCoverage = (x, y) => {
        if (images.some((source) => {
            const colors = [0, 1, 2].map((color) => channel(source, x, y, color));
            return Math.max(...colors) - Math.min(...colors) > 8;
        })) return false;
        const sums = [0, 0, 0];
        let count = 0;
        for (let row = Math.max(0, y - radius); row <= Math.min(height - 1, y + radius); row++) {
            for (let column = Math.max(0, x - radius); column <= Math.min(width - 1, x + radius); column++) {
                for (let color = 0; color < 3; color++) {
                    sums[color] += channel(images[0], column, row, color) - channel(images[1], column, row, color);
                }
                count++;
            }
        }
        return sums.every((sum) => Math.abs(sum) / count <= Math.min(tolerance, 8));
    };
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const different = [0, 1, 2].some((color) =>
                Math.abs(channel(images[0], x, y, color) - channel(images[1], x, y, color)) > tolerance);
            const changed = different && (radius === 0 ||
                ((!matchesNearby(images[0], images[1], x, y) || !matchesNearby(images[1], images[0], x, y)) &&
                    !sameEdgeCoverage(x, y)));
            const index = (y * width + x) * 4;
            if (changed) {
                changedPixels++;
                minX = Math.min(minX, x);
                minY = Math.min(minY, y);
                maxX = Math.max(maxX, x);
                maxY = Math.max(maxY, y);
                const key = `${Math.floor(x / 32)},${Math.floor(y / 32)}`;
                tiles.set(key, (tiles.get(key) ?? 0) + 1);
            }
            image.data[index] = changed ? 230 : channel(images[0], x, y, 0);
            image.data[index + 1] = changed ? 30 : channel(images[0], x, y, 1);
            image.data[index + 2] = changed ? 90 : channel(images[0], x, y, 2);
            image.data[index + 3] = 255;
            if (onlyImage && changed) {
                onlyImage.data[index] = 230;
                onlyImage.data[index + 1] = 30;
                onlyImage.data[index + 2] = 90;
            }
        }
    }
    output.context.putImageData(image, 0, 0);
    const onlyOutput = onlyImage ? factory.create(width, height) : null;
    if (onlyOutput) onlyOutput.context.putImageData(onlyImage, 0, 0);
    return {
        output, onlyOutput,
        result: {
            width, height, changedPixels, changedFraction: changedPixels / (width * height),
            bounds: changedPixels ? { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 } : null,
            regions: Array.from(tiles, ([key, pixels]) => {
                const [x, y] = key.split(",").map(Number);
                return { x: x * 32, y: y * 32, width: Math.min(32, width - x * 32),
                    height: Math.min(32, height - y * 32), changedPixels: pixels };
            }),
        },
    };
}

function cropRegion(entry, x, y, width, height, factory) {
    const cropped = factory.create(width, height);
    cropped.context.fillStyle = "white";
    cropped.context.fillRect(0, 0, width, height);
    cropped.context.drawImage(entry.canvas, -x, -y);
    return cropped;
}

function darkPixels(entry) {
    const { width, height } = entry.canvas;
    const rgba = entry.context.getImageData(0, 0, width, height).data;
    const data = new Uint8Array(width * height);
    const columns = new Float64Array(width);
    const rows = new Float64Array(height);
    // Register neutral score ink so colored annotations do not pull the alignment.
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const index = y * width + x;
            const value = 255 - Math.max(rgba[index * 4], rgba[index * 4 + 1], rgba[index * 4 + 2]);
            data[index] = value;
            columns[x] += value;
            rows[y] += value;
        }
    }
    return { width, height, data, columns, rows };
}

function projectionOffset(reference, uploaded) {
    let best = { offset: 0, score: 0 };
    const scores = [];
    const uploadedEnergy = uploaded.reduce((sum, value) => sum + value * value, 0);
    if (!uploadedEnergy) return best;
    for (let offset = 0; offset <= reference.length - uploaded.length; offset++) {
        let energy = 0, product = 0;
        for (let i = 0; i < uploaded.length; i++) {
            energy += reference[i + offset] ** 2;
            product += reference[i + offset] * uploaded[i];
        }
        const score = energy ? product / Math.sqrt(energy * uploadedEnergy) : 0;
        scores.push(score);
        if (score > best.score) best = { offset, score };
    }
    const competing = scores.filter((_, offset) => Math.abs(offset - best.offset) > 4);
    return { ...best, ambiguous: competing.some((score) => score > best.score - 0.015) };
}

function inferCrop(referenceEntry, uploadedEntry) {
    const dx = referenceEntry.canvas.width - uploadedEntry.canvas.width;
    const dy = referenceEntry.canvas.height - uploadedEntry.canvas.height;
    if (dx < 0 || dy < 0 || Math.max(dx, dy) < 3) return null;
    const reference = darkPixels(referenceEntry);
    const uploaded = darkPixels(uploadedEntry);
    const x = projectionOffset(reference.columns, uploaded.columns);
    const y = projectionOffset(reference.rows, uploaded.rows);
    if (x.ambiguous || y.ambiguous || Math.min(x.score, y.score) < 0.7) return null;
    const occupiedColumns = Array.from(uploaded.columns.keys()).filter((i) => uploaded.columns[i] > 255);
    const occupiedRows = Array.from(uploaded.rows.keys()).filter((i) => uploaded.rows[i] > 255);
    if (occupiedColumns.length < 8 || occupiedRows.length < 8 ||
        occupiedColumns.at(-1) - occupiedColumns[0] < uploaded.width / 4 ||
        occupiedRows.at(-1) - occupiedRows[0] < uploaded.height / 4) return null;
    let best = { x: 0, y: 0, score: 0 };
    for (let top = Math.max(0, y.offset - 3); top <= Math.min(dy, y.offset + 3); top++) {
        for (let left = Math.max(0, x.offset - 3); left <= Math.min(dx, x.offset + 3); left++) {
            let overlap = 0, union = 0;
            for (let row = 0; row < uploaded.height; row += 2) {
                for (let column = 0; column < uploaded.width; column += 2) {
                    const first = reference.data[(row + top) * reference.width + column + left];
                    const second = uploaded.data[row * uploaded.width + column];
                    overlap += Math.min(first, second);
                    union += Math.max(first, second);
                }
            }
            const score = union ? overlap / union : 0;
            if (score > best.score) best = { x: left, y: top, score };
        }
    }
    return best.score >= 0.45 ? best : null;
}

function detectCrop(reference, uploaded, referenceGeometry, uploadedGeometry, native, scale) {
    if (!reference || !uploaded || referenceGeometry.rotation !== 0 || uploadedGeometry.rotation !== 0) return null;
    const first = referenceGeometry.cropBox;
    const second = uploadedGeometry.cropBox;
    let source, confidence, x, y;
    const nativeCrop = native?.crop;
    if (nativeCrop && Object.values(nativeCrop).some((value) => value !== 0) &&
        sameGeometry(referenceGeometry, uploadedGeometry)) {
        source = "msf";
        confidence = 1;
        x = nativeCrop.left;
        y = nativeCrop.top;
    } else if (["x", "y", "width", "height"].every((key) =>
        Math.abs(referenceGeometry.mediaBox[key] - uploadedGeometry.mediaBox[key]) < 0.01) &&
        (second.width < first.width - 0.01 || second.height < first.height - 0.01)) {
        source = "pdf-box";
        confidence = 1;
        x = second.x - first.x;
        y = first.y + first.height - second.y - second.height;
    } else {
        const inferred = inferCrop(reference, uploaded);
        if (!inferred) return null;
        source = "visual";
        confidence = inferred.score;
        x = inferred.x / scale;
        y = inferred.y / scale;
    }
    const width = uploaded.canvas.width / scale;
    const height = uploaded.canvas.height / scale;
    if (x < -0.01 || y < -0.01 || x + width > first.width + 1 / scale ||
        y + height > first.height + 1 / scale) return null;
    const margins = { left: Math.max(0, x), top: Math.max(0, y),
        right: Math.max(0, first.width - x - width), bottom: Math.max(0, first.height - y - height) };
    if (Object.values(margins).every((margin) => margin < 1 / scale)) return null;
    return { source, confidence, bounds: { x, y, width, height }, margins, ignored: false };
}

function viewportAnnotations(annotations, page, offsetX = 0, offsetY = 0, width = Infinity, height = Infinity) {
    const viewport = page.getViewport({ scale: 1 });
    const points = (values) => {
        const result = [];
        for (let i = 0; i < values.length; i += 2) {
            const [x, y] = viewport.convertToViewportPoint(values[i], values[i + 1]);
            result.push(Math.round((x - offsetX) * 100) / 100, Math.round((y - offsetY) * 100) / 100);
        }
        return result;
    };
    return annotations.map((annotation) => {
        const rect = points(annotation.rect);
        return { ...annotation, rect: [Math.min(rect[0], rect[2]), Math.min(rect[1], rect[3]),
            Math.max(rect[0], rect[2]), Math.max(rect[1], rect[3])],
            ...(annotation.inkLists ? { inkLists: annotation.inkLists.map(points) } : {}),
            ...(annotation.quadPoints ? { quadPoints: points(annotation.quadPoints) } : {}),
            ...(annotation.vertices ? { vertices: points(annotation.vertices) } : {}) };
    }).filter(({ rect }) => rect[2] > 0 && rect[3] > 0 && rect[0] < width && rect[1] < height);
}

export async function compareMobileSheetsDocuments({
    reference, uploaded, includePreviews = false, pixelTolerance = 32, maxDimension = 1200, ignoreCrop = false,
    renderingTolerance = 2,
} = {}) {
    if (!(reference instanceof Uint8Array) || !(uploaded instanceof Uint8Array)) {
        throw new TypeError("reference and uploaded must be Uint8Arrays");
    }
    if (!Number.isInteger(pixelTolerance) || pixelTolerance < 0 || pixelTolerance > 254) {
        throw new RangeError("pixelTolerance must be an integer from 0 to 254");
    }
    if (!Number.isInteger(maxDimension) || maxDimension < 256 || maxDimension > 2048) {
        throw new RangeError("maxDimension must be an integer from 256 to 2048");
    }
    if (typeof ignoreCrop !== "boolean") throw new TypeError("ignoreCrop must be a boolean");
    if (!Number.isInteger(renderingTolerance) || renderingTolerance < 0 || renderingTolerance > 3) {
        throw new RangeError("renderingTolerance must be an integer from 0 to 3");
    }
    const msf = isMsf(uploaded) ? readMsf(uploaded) : null;
    const uploadedPdf = msf?.pdf ?? uploaded;
    let referenceInfo, uploadedInfo;
    try {
        [referenceInfo, uploadedInfo] = await Promise.all([
            PDFDocument.load(reference, { updateMetadata: false }),
            PDFDocument.load(uploadedPdf, { updateMetadata: false }),
        ]);
    } catch (error) {
        throw new Error(`Could not read reference or uploaded PDF: ${error.message}`, { cause: error });
    }
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const tasks = [reference, uploadedPdf].map((data) => pdfjs.getDocument({
        data: new Uint8Array(data), isEvalSupported: false, useSystemFonts: true, stopAtErrors: true,
    }));
    try {
        const [referenceDocument, uploadedDocument] = await Promise.all(tasks.map((task) => task.promise));
        const pages = [];
        const warnings = [
            "Visual differences are measured at a bounded resolution without stretching. Crops are located using PDF/MSF bounds or image matching; visual crop estimates are heuristic. Rendering tolerance matches nearby neutral ink and antialiasing coverage, ignoring small shifts and stroke intensity differences. Fine positional or neutral contrast changes may be missed; disable it for strict comparison. Flattened marks cannot be reliably distinguished from edits to the score.",
        ];
        if (msf) warnings.push("Native MSF ink previews approximate strokes with polylines. Only version-29, single-song, single-PDF exports with version-2 ink and original page order are supported; other records are rejected.");
        const pageCount = Math.max(referenceDocument.numPages, uploadedDocument.numPages);
        for (let index = 0; index < pageCount; index++) {
            const number = index + 1;
            const referencePage = index < referenceDocument.numPages ? await referenceDocument.getPage(number) : null;
            const uploadedPage = index < uploadedDocument.numPages ? await uploadedDocument.getPage(number) : null;
            const views = [referencePage, uploadedPage].filter(Boolean).map((page) => page.getViewport({ scale: 1 }));
            const scale = maxDimension / Math.max(...views.flatMap((view) => [view.width, view.height]));
            const referenceGeometry = referencePage ? geometry(referenceInfo.getPage(index)) : null;
            const uploadedGeometry = uploadedPage ? geometry(uploadedInfo.getPage(index)) : null;
            const referenceAnnotations = referencePage ? (await referencePage.getAnnotations()).map(annotationData) : [];
            const uploadedAnnotations = uploadedPage ? (await uploadedPage.getAnnotations()).map(annotationData) : [];
            let annotations = annotationChanges(referenceAnnotations, uploadedAnnotations);
            const native = msf?.pages[index] ?? null;
            const entries = [];
            const factory = referenceDocument.canvasFactory;
            try {
                const renderPage = async (document, page, mode, nativePage) => {
                    if (!page) return null;
                    const entry = await render(document, number, scale, mode, nativePage);
                    entries.push(entry);
                    return entry;
                };
                const referenceBase = await renderPage(referenceDocument, referencePage, pdfjs.AnnotationMode.DISABLE);
                const uploadedBase = await renderPage(uploadedDocument, uploadedPage, pdfjs.AnnotationMode.DISABLE);
                let base = pixelDifference(referenceBase, uploadedBase, factory, pixelTolerance, renderingTolerance);
                entries.push(base.output);
                const referenceFull = await renderPage(referenceDocument, referencePage, pdfjs.AnnotationMode.ENABLE);
                const uploadedFull = await renderPage(uploadedDocument, uploadedPage, pdfjs.AnnotationMode.ENABLE, native);
                let visual = pixelDifference(referenceFull, uploadedFull, factory, pixelTolerance, renderingTolerance, includePreviews);
                entries.push(visual.output);
                if (visual.onlyOutput) entries.push(visual.onlyOutput);
                const rawVisualDifference = visual.result;
                const crop = detectCrop(referenceBase, native ? uploadedFull : uploadedBase,
                    referenceGeometry, uploadedGeometry, native, scale);
                let referencePreview = referenceFull;
                if (ignoreCrop && crop) {
                    crop.ignored = true;
                    const { x, y, width, height } = crop.bounds;
                    const clipped = (entry) => {
                        const result = cropRegion(entry, x * scale, y * scale, uploadedFull.canvas.width,
                            uploadedFull.canvas.height, factory);
                        entries.push(result);
                        return result;
                    };
                    const referenceAligned = clipped(referenceBase);
                    const uploadedAligned = native ? clipped(uploadedBase) : uploadedBase;
                    referencePreview = clipped(referenceFull);
                    base = pixelDifference(referenceAligned, uploadedAligned, factory, pixelTolerance, renderingTolerance);
                    visual = pixelDifference(referencePreview, uploadedFull, factory, pixelTolerance, renderingTolerance, includePreviews);
                    entries.push(base.output, visual.output);
                    if (visual.onlyOutput) entries.push(visual.onlyOutput);
                    annotations = annotationChanges(
                        viewportAnnotations(referenceAnnotations, referencePage, x, y, width, height),
                        viewportAnnotations(uploadedAnnotations, uploadedPage, native ? x : 0, native ? y : 0, width, height));
                } else if (ignoreCrop && referenceBase && uploadedBase &&
                    (uploadedFull.canvas.width < referenceBase.canvas.width - 2 ||
                        uploadedFull.canvas.height < referenceBase.canvas.height - 2)) {
                    warnings.push(`Page ${number}: no reliable crop alignment was found; the original comparison was retained.`);
                }
                if (includePreviews && crop && !crop.ignored) {
                    referencePreview = cropRegion(referenceFull, 0, 0, referenceFull.canvas.width,
                        referenceFull.canvas.height, factory);
                    entries.push(referencePreview);
                    referencePreview.context.strokeStyle = "#007da8";
                    referencePreview.context.lineWidth = 2;
                    referencePreview.context.strokeRect(crop.bounds.x * scale, crop.bounds.y * scale,
                        crop.bounds.width * scale, crop.bounds.height * scale);
                }
                const geometryChanged = !referenceGeometry || !uploadedGeometry ||
                    !sameGeometry(referenceGeometry, uploadedGeometry) ||
                    Boolean(native && Object.values(native.crop).some((value) => value !== 0) &&
                        (native.crop.left !== 0 || native.crop.top !== 0 ||
                            Math.abs(native.crop.right - uploadedGeometry.cropBox.width) > 0.01 ||
                            Math.abs(native.crop.bottom - uploadedGeometry.cropBox.height) > 0.01));
                const geometryIgnored = Boolean(crop?.ignored);
                const changed = (geometryChanged && !geometryIgnored) || annotations.added.length > 0 || annotations.removed.length > 0 ||
                    Boolean(native?.annotations.length) || base.result.changedPixels > 0 || visual.result.changedPixels > 0;
                pages.push({
                    page: number, status: !referencePage ? "added" : !uploadedPage ? "removed" : changed ? "changed" : "unchanged",
                    referenceGeometry, uploadedGeometry, geometryChanged, geometryIgnored, annotations, crop,
                    native: native ? { crop: native.crop, annotations: native.annotations } : null,
                    contentChanged: base.result.changedPixels > 0, contentDifference: base.result,
                    visualDifference: visual.result, rawVisualDifference,
                    ...(includePreviews ? { previews: {
                        reference: referencePreview?.canvas.toDataURL("image/png") ?? null,
                        uploaded: uploadedFull?.canvas.toDataURL("image/png") ?? null,
                        difference: visual.output.canvas.toDataURL("image/png"),
                        differencesOnly: visual.onlyOutput.canvas.toDataURL("image/png"),
                    } } : {}),
                });
            } finally {
                for (const entry of entries) factory.destroy(entry);
                referencePage?.cleanup();
                uploadedPage?.cleanup();
            }
        }
        return { format: msf ? "msf" : "pdf", title: msf?.title ?? null,
            referencePageCount: referenceDocument.numPages, uploadedPageCount: uploadedDocument.numPages,
            changed: pages.some((page) => page.status !== "unchanged"), pixelTolerance, maxDimension, ignoreCrop,
            renderingTolerance, warnings, pages };
    } finally {
        await Promise.all(tasks.map((task) => task.destroy()));
    }
}
