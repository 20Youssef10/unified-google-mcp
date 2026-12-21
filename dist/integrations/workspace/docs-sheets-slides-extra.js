import { google } from 'googleapis';
import { z } from 'zod';
const DOCS_WRITE = 'https://www.googleapis.com/auth/documents';
const SHEETS_WRITE = 'https://www.googleapis.com/auth/spreadsheets';
const SLIDES_WRITE = 'https://www.googleapis.com/auth/presentations';
const SLIDES_READ = 'https://www.googleapis.com/auth/presentations.readonly';
const RequestObjectSchema = z.record(z.string(), z.unknown());
/** Parse an A1 range (optionally 'Sheet'!-prefixed) into sheet title + row/col bounds (0-based, half-open). */
function parseA1Range(a1) {
    let sheetTitle = '';
    let a1Only = a1.trim();
    const bang = a1Only.indexOf('!');
    if (bang > 0) {
        sheetTitle = a1Only.slice(0, bang).replace(/^['"]|['"]$/g, '');
        a1Only = a1Only.slice(bang + 1);
    }
    return { sheetTitle, a1Only };
}
function cellToRowCol(cell) {
    const match = /^([A-Za-z]+)(\d+)$/.exec(cell.trim());
    if (!match || !match[1])
        return { row: 0, col: 0 };
    let col = 0;
    for (const ch of match[1].toUpperCase()) {
        col = col * 26 + (ch.charCodeAt(0) - 64);
    }
    return { row: Number(match[2]) - 1, col: col - 1 };
}
function a1ToGridRange(a1Only, sheetId) {
    const parts = a1Only.split(':').map((p) => p.trim());
    const start = cellToRowCol(parts[0] ?? 'A1');
    const end = parts.length > 1 ? cellToRowCol(parts[1] ?? 'A1') : { row: start.row, col: start.col };
    return {
        sheetId,
        startRowIndex: start.row,
        endRowIndex: end.row + 1,
        startColumnIndex: start.col,
        endColumnIndex: end.col + 1,
    };
}
/**
 * v0.4.0 Docs/Sheets/Slides editing expansion. The generic batch_update
 * tools expose the full official request vocabulary (formatting, tables,
 * find-and-replace, named ranges, protected ranges, slides) while curated
 * wrappers cover the most common operations.
 */
export const docsSheetsSlidesExtraModule = {
    id: 'workspace:docs-sheets-slides-management',
    category: 'workspace',
    displayName: 'Docs/Sheets/Slides Editing (batchUpdate & helpers)',
    mode: 'hybrid',
    requiredScopes: [DOCS_WRITE, SHEETS_WRITE, SLIDES_WRITE],
    tools: [
        // --- Google Docs ------------------------------------------------------------
        {
            name: 'google_docs_batch_update',
            service: 'docs',
            title: 'Docs Batch Update',
            description: 'Apply an array of Docs API requests (insertText, updateTextStyle, createTable, insertTable, createParagraphBullets, deleteContent, updateDocumentStyle, ...).',
            inputSchema: z.object({
                documentId: z.string().min(1),
                requests: z.array(RequestObjectSchema).min(1).max(200),
            }),
            requiredScopes: [DOCS_WRITE],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([DOCS_WRITE]);
                const docs = google.docs({ version: 'v1', auth: auth });
                const res = await docs.documents.batchUpdate({ documentId: input.documentId, requestBody: { requests: input.requests } }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_docs_find_replace',
            service: 'docs',
            title: 'Docs Find and Replace',
            description: 'Replace text across a Google Doc (optionally case- or whole-word only).',
            inputSchema: z.object({
                documentId: z.string().min(1),
                find: z.string().min(1),
                replaceWith: z.string(),
                matchCase: z.boolean().default(false),
            }),
            requiredScopes: [DOCS_WRITE],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([DOCS_WRITE]);
                const docs = google.docs({ version: 'v1', auth: auth });
                const res = await docs.documents.batchUpdate({
                    documentId: input.documentId,
                    requestBody: {
                        requests: [
                            {
                                replaceAllText: {
                                    containsText: { text: input.find, matchCase: input.matchCase },
                                    replaceText: input.replaceWith,
                                },
                            },
                        ],
                    },
                }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_docs_apply_format',
            service: 'docs',
            title: 'Apply Text Formatting',
            description: 'Apply bold/italic/underline/font size/weight to a text range (Docs segment indices or named ranges).',
            inputSchema: z.object({
                documentId: z.string().min(1),
                startIndex: z.number().int().min(0),
                endIndex: z.number().int().min(1),
                bold: z.boolean().optional(),
                italic: z.boolean().optional(),
                underline: z.boolean().optional(),
                strikethrough: z.boolean().optional(),
                fontSizePt: z.number().positive().optional(),
                foregroundColor: z
                    .object({ red: z.number().min(0).max(1).optional(), green: z.number().min(0).max(1).optional(), blue: z.number().min(0).max(1).optional() })
                    .optional(),
            }),
            requiredScopes: [DOCS_WRITE],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([DOCS_WRITE]);
                const docs = google.docs({ version: 'v1', auth: auth });
                const fields = [];
                if (input.bold !== undefined)
                    fields.push('bold');
                if (input.italic !== undefined)
                    fields.push('italic');
                if (input.underline !== undefined)
                    fields.push('underline');
                if (input.strikethrough !== undefined)
                    fields.push('strikethrough');
                if (input.fontSizePt !== undefined)
                    fields.push('fontSize.magnitude');
                if (input.foregroundColor !== undefined)
                    fields.push('foregroundColor.color.color.rgbColor');
                const style = {};
                if (input.bold !== undefined)
                    style.bold = input.bold;
                if (input.italic !== undefined)
                    style.italic = input.italic;
                if (input.underline !== undefined)
                    style.underline = input.underline;
                if (input.strikethrough !== undefined)
                    style.strikethrough = input.strikethrough;
                if (input.fontSizePt !== undefined)
                    style.fontSize = { magnitude: input.fontSizePt, unit: 'PT' };
                if (input.foregroundColor !== undefined) {
                    style.foregroundColor = { color: { color: { rgbColor: input.foregroundColor } } };
                }
                const res = await docs.documents.batchUpdate({
                    documentId: input.documentId,
                    requestBody: {
                        requests: [
                            {
                                updateTextStyle: {
                                    range: { startIndex: input.startIndex, endIndex: input.endIndex },
                                    textStyle: style,
                                    fields: fields.join(','),
                                },
                            },
                        ],
                    },
                }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_docs_insert_table',
            service: 'docs',
            title: 'Insert Table into Doc',
            description: 'Insert a table with the given rows/columns at a document index.',
            inputSchema: z.object({
                documentId: z.string().min(1),
                rows: z.number().int().min(1).max(50),
                columns: z.number().int().min(1).max(20),
                atIndex: z.number().int().min(0),
            }),
            requiredScopes: [DOCS_WRITE],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([DOCS_WRITE]);
                const docs = google.docs({ version: 'v1', auth: auth });
                const res = await docs.documents.batchUpdate({
                    documentId: input.documentId,
                    requestBody: {
                        requests: [
                            {
                                insertTable: {
                                    location: { index: input.atIndex },
                                    rows: input.rows,
                                    columns: input.columns,
                                },
                            },
                        ],
                    },
                }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_docs_insert_page_break',
            service: 'docs',
            title: 'Insert Page Break',
            description: 'Insert a page break at a document index.',
            inputSchema: z.object({ documentId: z.string().min(1), atIndex: z.number().int().min(0) }),
            requiredScopes: [DOCS_WRITE],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([DOCS_WRITE]);
                const docs = google.docs({ version: 'v1', auth: auth });
                const res = await docs.documents.batchUpdate({
                    documentId: input.documentId,
                    requestBody: { requests: [{ insertPageBreak: { location: { index: input.atIndex } } }] },
                }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        // --- Google Sheets ------------------------------------------------------------
        {
            name: 'google_sheets_batch_update',
            service: 'sheets',
            title: 'Sheets Batch Update',
            description: 'Apply an array of Sheets API requests: formatting (repeatCell/updateCells), conditional formatting, addSheet/deleteSheet, insertDimension, protected ranges, named ranges, merges, sort, findReplace...',
            inputSchema: z.object({
                spreadsheetId: z.string().min(1),
                requests: z.array(RequestObjectSchema).min(1).max(500),
            }),
            requiredScopes: [SHEETS_WRITE],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([SHEETS_WRITE]);
                const sheets = google.sheets({ version: 'v4', auth: auth });
                const res = await sheets.spreadsheets.batchUpdate({ spreadsheetId: input.spreadsheetId, requestBody: { requests: input.requests } }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_sheets_add_sheet',
            service: 'sheets',
            title: 'Add Sheet Tab',
            description: 'Create a new worksheet (tab) in a spreadsheet, optionally from a header row.',
            inputSchema: z.object({
                spreadsheetId: z.string().min(1),
                title: z.string().min(1),
                headers: z.array(z.string()).optional().describe('Optional header row to write into the new tab.'),
            }),
            requiredScopes: [SHEETS_WRITE],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([SHEETS_WRITE]);
                const sheets = google.sheets({ version: 'v4', auth: auth });
                const res = await sheets.spreadsheets.batchUpdate({
                    spreadsheetId: input.spreadsheetId,
                    requestBody: { requests: [{ addSheet: { properties: { title: input.title } } }] },
                }, { signal: ctx.abortSignal });
                const newSheetId = res.data.replies?.[0]?.addSheet?.properties?.sheetId;
                if (input.headers?.length) {
                    await sheets.spreadsheets.values.update({
                        spreadsheetId: input.spreadsheetId,
                        range: `'${input.title}'!A1`,
                        valueInputOption: 'RAW',
                        requestBody: { values: [input.headers] },
                    }, { signal: ctx.abortSignal });
                }
                return { sheetId: newSheetId, title: input.title };
            },
        },
        {
            name: 'google_sheets_delete_sheet',
            service: 'sheets',
            title: 'Delete Sheet Tab',
            description: 'Delete a worksheet by its numeric sheet id. [destructive]',
            inputSchema: z.object({ spreadsheetId: z.string().min(1), sheetId: z.number().int().min(0) }),
            requiredScopes: [SHEETS_WRITE],
            riskLevel: 'destructive',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([SHEETS_WRITE]);
                const sheets = google.sheets({ version: 'v4', auth: auth });
                await sheets.spreadsheets.batchUpdate({
                    spreadsheetId: input.spreadsheetId,
                    requestBody: { requests: [{ deleteSheet: { sheetId: input.sheetId } }] },
                }, { signal: ctx.abortSignal });
                return { deleted: true, sheetId: input.sheetId };
            },
        },
        {
            name: 'google_sheets_rename_sheet',
            service: 'sheets',
            title: 'Rename Sheet Tab',
            description: 'Rename a worksheet by its numeric sheet id.',
            inputSchema: z.object({ spreadsheetId: z.string().min(1), sheetId: z.number().int().min(0), newTitle: z.string().min(1) }),
            requiredScopes: [SHEETS_WRITE],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([SHEETS_WRITE]);
                const sheets = google.sheets({ version: 'v4', auth: auth });
                await sheets.spreadsheets.batchUpdate({
                    spreadsheetId: input.spreadsheetId,
                    requestBody: { requests: [{ updateSheetProperties: { properties: { sheetId: input.sheetId, title: input.newTitle }, fields: 'title' } }] },
                }, { signal: ctx.abortSignal });
                return { renamed: true, sheetId: input.sheetId, title: input.newTitle };
            },
        },
        {
            name: 'google_sheets_format_range',
            service: 'sheets',
            title: 'Format Cell Range',
            description: 'Apply number format, alignment, borders, background color and text style to an A1 range via repeatCell.',
            inputSchema: z.object({
                spreadsheetId: z.string().min(1),
                range: z.string().min(1).describe("A1 range, e.g. 'Sheet1'!A1:D10"),
                numberFormat: z.object({ type: z.string().min(1), pattern: z.string().optional() }).optional(),
                horizontalAlignment: z.enum(['LEFT', 'CENTER', 'RIGHT']).optional(),
                backgroundColor: z
                    .object({ red: z.number().min(0).max(1).optional(), green: z.number().min(0).max(1).optional(), blue: z.number().min(0).max(1).optional() })
                    .optional(),
                bold: z.boolean().optional(),
                italic: z.boolean().optional(),
                fontSize: z.number().positive().optional(),
            }),
            requiredScopes: [SHEETS_WRITE],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([SHEETS_WRITE]);
                const sheets = google.sheets({ version: 'v4', auth: auth });
                const { sheetTitle, a1Only } = parseA1Range(input.range);
                const meta = await sheets.spreadsheets.get({ spreadsheetId: input.spreadsheetId, fields: 'properties.title,sheets(properties)' }, { signal: ctx.abortSignal });
                const matchedSheet = (meta.data.sheets ?? []).find((s) => !sheetTitle || s.properties?.title === sheetTitle);
                if (!matchedSheet?.properties?.sheetId) {
                    throw new Error(`Sheet not found for range "${input.range}".`);
                }
                const cellFormat = {};
                if (input.numberFormat)
                    cellFormat.numberFormat = { type: input.numberFormat.type, pattern: input.numberFormat.pattern ?? null };
                if (input.horizontalAlignment)
                    cellFormat.horizontalAlignment = input.horizontalAlignment;
                if (input.backgroundColor)
                    cellFormat.backgroundColor = input.backgroundColor;
                const textStyle = {};
                if (input.bold !== undefined)
                    textStyle.bold = input.bold;
                if (input.italic !== undefined)
                    textStyle.italic = input.italic;
                if (input.fontSize !== undefined)
                    textStyle.fontSize = input.fontSize;
                if (Object.keys(textStyle).length)
                    cellFormat.textFormat = textStyle;
                await sheets.spreadsheets.batchUpdate({
                    spreadsheetId: input.spreadsheetId,
                    requestBody: {
                        requests: [
                            {
                                repeatCell: {
                                    range: a1ToGridRange(a1Only, matchedSheet.properties.sheetId),
                                    cell: { userEnteredFormat: cellFormat },
                                    fields: Object.keys(cellFormat).map((k) => `userEnteredFormat.${k === 'textFormat' ? 'textFormat' : k}`).join(','),
                                },
                            },
                        ],
                    },
                }, { signal: ctx.abortSignal });
                return { formatted: input.range };
            },
        },
        // --- Google Slides ---------------------------------------------------------------
        {
            name: 'google_slides_batch_update',
            service: 'slides',
            title: 'Slides Batch Update',
            description: 'Apply an array of Slides API requests: createSlide, insertText, insertTable, createShape, deleteObject, updatePageProperties...',
            inputSchema: z.object({
                presentationId: z.string().min(1),
                requests: z.array(RequestObjectSchema).min(1).max(200),
            }),
            requiredScopes: [SLIDES_WRITE],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([SLIDES_WRITE]);
                const slides = google.slides({ version: 'v1', auth: auth });
                const res = await slides.presentations.batchUpdate({ presentationId: input.presentationId, requestBody: { requests: input.requests } }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_slides_create_slide',
            service: 'slides',
            title: 'Create Slide',
            description: 'Append a new slide (blank, title-only, title+body or section header layout).',
            inputSchema: z.object({
                presentationId: z.string().min(1),
                layout: z.enum(['BLANK', 'TITLE_ONLY', 'TITLE_AND_BODY', 'SECTION_HEADER']).default('TITLE_AND_BODY'),
                insertionIndex: z.number().int().min(0).optional().describe('Zero-based position; defaults to append.'),
                title: z.string().optional().describe('Slide title text to insert after creation.'),
            }),
            requiredScopes: [SLIDES_WRITE],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([SLIDES_WRITE]);
                const slides = google.slides({ version: 'v1', auth: auth });
                const requests = [
                    {
                        createSlide: {
                            ...(input.insertionIndex !== undefined ? { insertionIndex: input.insertionIndex } : {}),
                            slideLayoutReference: { predefinedLayout: input.layout },
                        },
                    },
                ];
                const res = await slides.presentations.batchUpdate({ presentationId: input.presentationId, requestBody: { requests } }, { signal: ctx.abortSignal });
                const objectId = res.data.replies?.[0]?.createSlide?.objectId;
                if (objectId && input.title) {
                    const pres = await slides.presentations.get({ presentationId: input.presentationId, fields: 'slides' }, { signal: ctx.abortSignal });
                    const slide = (pres.data.slides ?? []).find((s) => s.objectId === objectId);
                    const titlePlaceholderId = slide?.pageElements?.find((el) => el.placeholder?.type === 'TITLE')?.objectId;
                    if (titlePlaceholderId) {
                        await slides.presentations.batchUpdate({
                            presentationId: input.presentationId,
                            requestBody: {
                                requests: [
                                    { insertText: { objectId: titlePlaceholderId, insertionIndex: 0, text: input.title } },
                                ],
                            },
                        }, { signal: ctx.abortSignal });
                    }
                }
                return { objectId, layout: input.layout };
            },
        },
        {
            name: 'google_slides_delete_slide',
            service: 'slides',
            title: 'Delete Slide',
            description: 'Delete a slide by its object id. [destructive]',
            inputSchema: z.object({ presentationId: z.string().min(1), slideObjectId: z.string().min(1) }),
            requiredScopes: [SLIDES_WRITE],
            riskLevel: 'destructive',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([SLIDES_WRITE]);
                const slides = google.slides({ version: 'v1', auth: auth });
                await slides.presentations.batchUpdate({
                    presentationId: input.presentationId,
                    requestBody: { requests: [{ deleteObject: { objectId: input.slideObjectId } }] },
                }, { signal: ctx.abortSignal });
                return { deleted: true, slideObjectId: input.slideObjectId };
            },
        },
        {
            name: 'google_slides_insert_text',
            service: 'slides',
            title: 'Insert Text into Shape',
            description: 'Insert text into a Slides shape or table cell at a character index.',
            inputSchema: z.object({
                presentationId: z.string().min(1),
                objectId: z.string().min(1),
                text: z.string().min(1),
                insertionIndex: z.number().int().min(0).default(0),
            }),
            requiredScopes: [SLIDES_WRITE],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([SLIDES_WRITE]);
                const slides = google.slides({ version: 'v1', auth: auth });
                const res = await slides.presentations.batchUpdate({
                    presentationId: input.presentationId,
                    requestBody: {
                        requests: [
                            { insertText: { objectId: input.objectId, insertionIndex: input.insertionIndex, text: input.text } },
                        ],
                    },
                }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_slides_read_notes',
            service: 'slides',
            title: 'Read Slide Speaker Notes',
            description: 'Read the speaker notes text for each slide of a presentation.',
            inputSchema: z.object({ presentationId: z.string().min(1) }),
            requiredScopes: [SLIDES_READ],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([SLIDES_READ]);
                const slides = google.slides({ version: 'v1', auth: auth });
                const res = await slides.presentations.get({ presentationId: input.presentationId, fields: 'slides(objectId,pageElements,slideProperties)' }, { signal: ctx.abortSignal });
                const notes = (res.data.slides ?? []).map((slide) => {
                    const elements = slide.slideProperties?.notesPage?.pageElements ?? [];
                    const text = elements
                        .map((el) => (el.shape?.text?.textElements ?? []).map((t) => t.textRun?.content ?? '').join(''))
                        .join('');
                    return { slideObjectId: slide.objectId, notes: text.trim() };
                });
                return { notes };
            },
        },
    ],
};
//# sourceMappingURL=docs-sheets-slides-extra.js.map