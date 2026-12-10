"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.compressPDF = exports.isValidPDF = exports.renderPDFPagesToPNG = exports.convertToPDFA = exports.rotatePDF = exports.extractPDFPages = exports.countPDFPages = exports.combinePDFs = void 0;
const child_process_1 = __importDefault(require("child_process"));
const fs_extra_1 = __importDefault(require("fs-extra"));
const os_1 = __importDefault(require("os"));
const path_1 = __importDefault(require("path"));
const tempy_1 = __importDefault(require("tempy"));
const util_1 = __importDefault(require("util"));
// Run external tools without a shell. `execFile` passes each argument directly to the
// process (execve-style) instead of building a command string for `/bin/sh` or cmd.exe,
// so shell metacharacters in any interpolated value are treated as literal data and can
// never be interpreted as commands. This closes the OS command injection class (CWE-78)
// that `util.promisify(childProcess.exec)` exposed.
const execFile = util_1.default.promisify(child_process_1.default.execFile);
/**
 * Runs Ghostscript with a temporary directory of its own, which is deleted afterwards. Even with -dSAFER, Ghostscript
 * lets the document it processes read, write and delete files in its temporary directory. Without TMPDIR that is the
 * system one, which also holds the input and output files of every other call that is running.
 *
 * When Ghostscript can't decrypt an input, because the password is missing or wrong, Ghostscript 10 still exits with 0
 * and writes an empty PDF (or none), and only says so on stderr. That is turned into an error here, so no function
 * returns blank output for an encrypted PDF.
 */
async function runGhostscript(args) {
    const tmpdir = await fs_extra_1.default.mkdtemp(path_1.default.join(os_1.default.tmpdir(), 'ghostscript-node-'));
    try {
        const result = await execFile('gs', args, { env: { ...process.env, TMPDIR: tmpdir, TEMP: tmpdir, TMP: tmpdir } });
        if (/requires a password for access|Password did not work|Cannot decrypt PDF file/.test(result.stderr)) {
            throw new Error('the PDF is encrypted, and the password is missing or wrong');
        }
        return result;
    }
    finally {
        await fs_extra_1.default.remove(tmpdir);
    }
}
/**
 * Ghostscript tells PDF from PostScript by the content and runs PostScript as a program, so it only ever gets data
 * that starts with the PDF header. Bytes before a header in the first 1024 bytes are cut off, as PDF readers ignore
 * them anyway, and data without a header there is rejected.
 */
function startAtPDFHeader(pdfBuffer) {
    const data = Buffer.isBuffer(pdfBuffer) ? pdfBuffer : Buffer.from(pdfBuffer);
    const offset = data.subarray(0, 1024).indexOf('%PDF-');
    if (offset === -1)
        throw new Error('not a PDF: no %PDF- header in the first 1024 bytes');
    return offset === 0 ? data : data.subarray(offset);
}
// Guards a caller-supplied value that is interpolated into a tool argument. Even though
// `execFile` already prevents command injection, validating numeric inputs rejects
// malformed values early and keeps error messages clear.
function assertSafeInteger(value, name) {
    if (typeof value !== 'number' && typeof value !== 'string') {
        throw new Error(`Invalid ${name}: expected an integer`);
    }
    const num = Number(value);
    if (!Number.isInteger(num) || (typeof value === 'string' && value.trim() === '')) {
        throw new Error(`Invalid ${name}: expected an integer`);
    }
}
async function useTempFiles(filenameSets, fn) {
    const filenames = {};
    // create all desired temporary files (either empty files or write data buffers to them)
    for (const [k, config] of Object.entries(filenameSets)) {
        const { numFiles, writeBuffers, tempyConfig } = config;
        if (numFiles !== undefined) {
            filenames[k] = Array(numFiles)
                .fill(0)
                .map(() => tempy_1.default.file(tempyConfig));
        }
        else if (writeBuffers !== undefined) {
            filenames[k] = await Promise.all(writeBuffers.map(b => tempy_1.default.write(b, tempyConfig)));
        }
    }
    try {
        // execute the worker function which uses these files
        return await fn(filenames);
    }
    finally {
        // remove all the temporary files again, also when the worker failed, so no document stays behind
        await Promise.all([].concat(...Object.values(filenames)).map(f => fs_extra_1.default.remove(f)));
    }
}
async function useTempFilesPDF(filenameSets, fn) {
    Object.values(filenameSets).forEach(v => (v.tempyConfig = { extension: '.pdf' }));
    return useTempFiles(filenameSets, fn);
}
// writes inputBuffer to one temporary file, creates an empty output file, calls the worker function and returns the output file contents as Buffer
async function useTempFilesPDFInOut(inputBuffer, fn) {
    return useTempFilesPDF({ input: { writeBuffers: [inputBuffer] }, output: { numFiles: 1 } }, async ({ input, output }) => {
        await fn(input[0], output[0]);
        return fs_extra_1.default.readFile(output[0]);
    });
}
async function useTempFilesPDFIn(inputBuffer, fn) {
    return useTempFilesPDF({ input: { writeBuffers: [inputBuffer] } }, async ({ input }) => fn(input[0]));
}
function assertPassword(password) {
    if (password !== undefined && typeof password !== 'string')
        throw new Error('Invalid password: expected a string');
}
// Ghostscript's argument for opening an encrypted input. With execFile it reaches gs as one argument, whatever
// characters the password contains.
function gsPasswordArgs(password) {
    return password === undefined ? [] : [`-sPDFPassword=${password}`];
}
/**
 * Combines PDFs into one. With `options.password`, every input that is encrypted is opened with that password.
 */
async function combinePDFs(pdfBuffers, options = {}) {
    assertPassword(options.password);
    if (pdfBuffers.length === 0)
        return Buffer.alloc(0);
    // with a password the single input still goes through Ghostscript, so it comes back decrypted
    if (pdfBuffers.length === 1 && options.password === undefined)
        return pdfBuffers[0];
    try {
        return await useTempFilesPDF({ inputs: { writeBuffers: pdfBuffers.map(startAtPDFHeader) }, output: { numFiles: 1 } }, async ({ inputs, output }) => {
            await runGhostscript([
                '-q',
                '-dNOPAUSE',
                '-dSAFER',
                '-sDEVICE=pdfwrite',
                `-sOUTPUTFILE=${output[0]}`,
                '-dBATCH',
                '-dAutoRotatePages=/None',
                ...gsPasswordArgs(options.password),
                ...inputs,
                '-c',
                '[ /Creator () /Producer () /DOCINFO pdfmark',
            ]);
            return fs_extra_1.default.readFile(output[0]);
        });
    }
    catch (e) {
        throw new Error('Failed to combine PDFs: ' + e.message);
    }
}
exports.combinePDFs = combinePDFs;
async function countPDFPages(pdfBuffer, options = {}) {
    assertPassword(options.password);
    try {
        return await useTempFilesPDFIn(startAtPDFHeader(pdfBuffer), async (input) => {
            // Backslashes are doubled because the path is embedded in a PostScript string
            // literal `(...)` below; this is PostScript-level escaping, not shell escaping.
            const escapedInput = input.replace(/\\/g, '\\\\');
            let { stdout } = await runGhostscript([
                '-q',
                '-dNOPAUSE',
                '-dBATCH',
                '-dSAFER',
                `--permit-file-read=${input}`,
                ...gsPasswordArgs(options.password),
                '-dNODISPLAY',
                '-c',
                `(${escapedInput}) (r) file runpdfbegin pdfpagecount = quit`,
            ]);
            /**
             * Necessary for when Ghostscript detects a damaged but repairable PDF file, because then it outputs
             * the following before the number of pages (three spaces before each line starting with "****"):
             *
             *    **** Error:  An error occurred while reading an XREF table.
             *    **** The file has been damaged.  This may have been caused
             *    **** by a problem while converting or transfering the file.
             *    **** Ghostscript will attempt to recover the data.
             *    **** However, the output may be incorrect.
             */
            stdout = stdout
                .split('\n')
                .filter(l => !l.startsWith('   **** ') && l.length > 0)
                .join('\n')
                .trim();
            const ret = parseInt(stdout);
            if (isNaN(ret))
                throw new Error('parsing failed: ' + stdout);
            return ret;
        });
    }
    catch (e) {
        throw new Error('Failed to determine number of pages in PDF: ' + e.message);
    }
}
exports.countPDFPages = countPDFPages;
async function extractPDFPages(pdfBuffer, firstPage, lastPage, options = {}) {
    assertSafeInteger(firstPage, 'firstPage');
    assertSafeInteger(lastPage, 'lastPage');
    assertPassword(options.password);
    try {
        return await useTempFilesPDFInOut(startAtPDFHeader(pdfBuffer), async (input, output) => {
            await runGhostscript([
                '-q',
                '-dNOPAUSE',
                '-sDEVICE=pdfwrite',
                '-dBATCH',
                '-dSAFER',
                `-dFirstPage=${firstPage}`,
                `-dLastPage=${lastPage}`,
                '-dAutoRotatePages=/None',
                ...gsPasswordArgs(options.password),
                `-sOutputFile=${output}`,
                input,
            ]);
        });
    }
    catch (e) {
        throw new Error('Failed to extract PDF pages: ' + e.message);
    }
}
exports.extractPDFPages = extractPDFPages;
async function rotatePDF(pdfBuffer, direction, options = {}) {
    if (!['90', '180', '270'].includes(direction))
        throw new Error('Invalid rotation direction: ' + direction);
    assertPassword(options.password);
    try {
        return await useTempFilesPDFInOut(pdfBuffer, async (input, output) => {
            // qpdf keeps an input's encryption unless told to --decrypt, Ghostscript's pdfwrite never writes it
            const passwordArgs = options.password === undefined ? [] : [`--password=${options.password}`, '--decrypt'];
            await execFile('qpdf', [...passwordArgs, input, output, `--rotate=${direction}`]);
        });
    }
    catch (e) {
        throw new Error('Failed to rotate PDF: ' + e.message);
    }
}
exports.rotatePDF = rotatePDF;
/**
 * Converts a PDF to PDF/A.
 *
 * @param pdfBuffer - Buffer of the PDF to convert
 * @param options - Options for the conversion
 * @param options.version - PDF/A version to convert to. Defaults to 1.
 * @param options.password - Password to open an encrypted PDF.
 * @returns
 */
async function convertToPDFA(pdfBuffer, options = {}) {
    var _a;
    const version = (_a = options.version) !== null && _a !== void 0 ? _a : 1;
    assertSafeInteger(version, 'version');
    assertPassword(options.password);
    try {
        return await useTempFilesPDFInOut(startAtPDFHeader(pdfBuffer), async (input, output) => {
            await runGhostscript([
                '-dPDFA',
                '-dBATCH',
                '-dNOPAUSE',
                '-dSAFER',
                '-sColorConversionStrategy=UseDeviceIndependentColor',
                '-sDEVICE=pdfwrite',
                `-dPDFACompatibilityPolicy=${version}`,
                ...gsPasswordArgs(options.password),
                `-sOutputFile=${output}`,
                input,
            ]);
        });
    }
    catch (e) {
        throw new Error('Failed to convert PDF to PDF/A: ' + e.message);
    }
}
exports.convertToPDFA = convertToPDFA;
/**
 * If `firstPage` is not given, 1 is used.
 * If `lastPage` is not given, the document's last page is used.
 * If `firstPage` is negative (e.g. -n), this refers to the last n pages and `lastPage` must be undefined.
 * All page numbers start at 1.
 */
async function renderPDFPagesToPNG(pdfBuffer, firstPage, lastPage, resolution = 300, options = {}) {
    if (firstPage !== undefined)
        assertSafeInteger(firstPage, 'firstPage');
    if (lastPage !== undefined)
        assertSafeInteger(lastPage, 'lastPage');
    assertSafeInteger(resolution, 'resolution');
    assertPassword(options.password);
    const numPages = await countPDFPages(pdfBuffer, options);
    if (firstPage === undefined)
        firstPage = 1;
    else if (firstPage === 0 || (firstPage < 0 && firstPage < -numPages))
        throw new Error('First page number out of range: ' + firstPage);
    if (firstPage < 0) {
        if (lastPage !== undefined)
            throw new Error('Last page must be undefined when first page is negative');
        firstPage = numPages + firstPage + 1;
        lastPage = numPages;
    }
    if (lastPage === undefined)
        lastPage = numPages;
    else if (lastPage > numPages)
        throw new Error('Last page number out of range: ' + lastPage);
    if (firstPage > lastPage)
        throw new Error('Invalid page range: ' + firstPage + '-' + lastPage);
    try {
        return await useTempFilesPDFIn(startAtPDFHeader(pdfBuffer), async (input) => {
            const outDir = tempy_1.default.directory();
            try {
                await runGhostscript([
                    '-q',
                    '-dQUIET',
                    '-dSAFER',
                    '-dBATCH',
                    '-dNOPAUSE',
                    '-dNOPROMPT',
                    '-dMaxBitmap=500000000',
                    '-dAlignToPixels=0',
                    '-dGridFitTT=2',
                    '-sDEVICE=png16m',
                    '-dTextAlphaBits=4',
                    '-dGraphicsAlphaBits=4',
                    `-r${resolution}`,
                    `-sOutputFile=${outDir}/%d.png`,
                    `-dFirstPage=${firstPage}`,
                    `-dLastPage=${lastPage}`,
                    ...gsPasswordArgs(options.password),
                    input,
                ]);
                const outFiles = [];
                for (let i = 1; i <= lastPage - firstPage + 1; i++) {
                    outFiles.push(await fs_extra_1.default.readFile(outDir + '/' + i + '.png'));
                }
                return outFiles;
            }
            finally {
                // also when Ghostscript failed, so no rendered page stays behind
                await fs_extra_1.default.remove(outDir);
            }
        });
    }
    catch (e) {
        throw new Error('Failed to render PDF pages to PNG: ' + e.message);
    }
}
exports.renderPDFPagesToPNG = renderPDFPagesToPNG;
/**
 * An encrypted PDF is only valid with its password, because Ghostscript can't read it without one.
 */
async function isValidPDF(pdfBuffer, options = {}) {
    try {
        await countPDFPages(pdfBuffer, options);
        return true;
    }
    catch (e) {
        return false;
    }
}
exports.isValidPDF = isValidPDF;
/**
 * This function try, reduce size of your PDF not destroying quality
 * @param pdfBuffer Buffer
 * @returns Buffer
 */
async function compressPDF(pdfBuffer, encoding, options = {}) {
    assertPassword(options.password);
    try {
        if (typeof pdfBuffer === 'string') {
            pdfBuffer = Buffer.from(pdfBuffer, encoding !== null && encoding !== void 0 ? encoding : 'base64');
        }
        const compressedPdf = await useTempFilesPDFInOut(startAtPDFHeader(pdfBuffer), async (input, output) => {
            await runGhostscript([
                '-q',
                '-dNOPAUSE',
                '-dBATCH',
                '-dSAFER',
                '-sDEVICE=pdfwrite',
                '-dCompatibilityLevel=1.4',
                '-dPDFSETTINGS=/screen',
                '-dEmbedAllFonts=true',
                '-dSubsetFonts=true',
                '-dColorImageDownsampleType=/Bicubic',
                '-dColorImageResolution=144',
                '-dGrayImageDownsampleType=/Bicubic',
                '-dGrayImageResolution=144',
                '-dMonoImageDownsampleType=/Bicubic',
                '-dMonoImageResolution=144',
                ...gsPasswordArgs(options.password),
                `-sOutputFile=${output}`,
                input,
            ]);
        });
        // the original is returned only without a password, because with one it is still encrypted
        if (options.password === undefined && pdfBuffer.length < compressedPdf.length) {
            return pdfBuffer;
        }
        return compressedPdf;
    }
    catch (e) {
        throw new Error('Failed optimize PDF: ' + e.message);
    }
}
exports.compressPDF = compressPDF;
