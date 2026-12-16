import childProcess from 'child_process';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import tempy, { FileOptions } from 'tempy';
import util from 'util';

// Run external tools without a shell. `execFile` passes each argument directly to the
// process (execve-style) instead of building a command string for `/bin/sh` or cmd.exe,
// so shell metacharacters in any interpolated value are treated as literal data and can
// never be interpreted as commands. This closes the OS command injection class (CWE-78)
// that `util.promisify(childProcess.exec)` exposed.
const execFile = util.promisify(childProcess.execFile);

/**
 * Runs Ghostscript with a temporary directory of its own, which is deleted afterwards. Even with -dSAFER, Ghostscript
 * lets the document it processes read, write and delete files in its temporary directory. Without TMPDIR that is the
 * system one, which also holds the input and output files of every other call that is running.
 */
async function runGhostscript(args: string[]) {
  const tmpdir = await fs.mkdtemp(path.join(os.tmpdir(), 'ghostscript-node-'));
  try {
    return await execFile('gs', args, { env: { ...process.env, TMPDIR: tmpdir, TEMP: tmpdir, TMP: tmpdir } });
  } finally {
    await fs.remove(tmpdir);
  }
}

/**
 * Ghostscript tells PDF from PostScript by the content and runs PostScript as a program, so it only ever gets data
 * that starts with the PDF header. Bytes before a header in the first 1024 bytes are cut off, as PDF readers ignore
 * them anyway, and data without a header there is rejected.
 */
function startAtPDFHeader(pdfBuffer: Buffer): Buffer {
  const data = Buffer.isBuffer(pdfBuffer) ? pdfBuffer : Buffer.from(pdfBuffer);
  const offset = data.subarray(0, 1024).indexOf('%PDF-');
  if (offset === -1) throw new Error('not a PDF: no %PDF- header in the first 1024 bytes');
  return offset === 0 ? data : data.subarray(offset);
}

// Guards a caller-supplied value that is interpolated into a tool argument. Even though
// `execFile` already prevents command injection, validating numeric inputs rejects
// malformed values early and keeps error messages clear.
function assertSafeInteger(value: unknown, name: string): void {
  if (typeof value !== 'number' && typeof value !== 'string') {
    throw new Error(`Invalid ${name}: expected an integer`);
  }
  const num = Number(value);
  if (!Number.isInteger(num) || (typeof value === 'string' && value.trim() === '')) {
    throw new Error(`Invalid ${name}: expected an integer`);
  }
}

interface TempFilenameSetDefs {
  [setName: string]: {
    writeBuffers?: Buffer[];
    numFiles?: number;
    tempyConfig?: FileOptions;
  };
}

type TempFilenameSets = {
  [setName: string]: string[];
};

type TempFileFnSingle<T> = (input: string, output?: string) => Promise<T>;
type TempFileFnMany<T> = (filenames: TempFilenameSets) => Promise<T>;

async function useTempFiles<T>(filenameSets: TempFilenameSetDefs, fn: TempFileFnMany<T>) {
  const filenames: TempFilenameSets = {};

  // create all desired temporary files (either empty files or write data buffers to them)
  for (const [k, config] of Object.entries(filenameSets)) {
    const { numFiles, writeBuffers, tempyConfig } = config;

    if (numFiles !== undefined) {
      filenames[k] = Array(numFiles)
        .fill(0)
        .map(() => tempy.file(tempyConfig));
    } else if (writeBuffers !== undefined) {
      filenames[k] = await Promise.all(writeBuffers.map(b => tempy.write(b, tempyConfig)));
    }
  }

  try {
    // execute the worker function which uses these files
    return await fn(filenames);
  } finally {
    // remove all the temporary files again, also when the worker failed, so no document stays behind
    await Promise.all([].concat(...(<any>Object.values(filenames))).map(f => fs.remove(f)));
  }
}

async function useTempFilesPDF<T>(filenameSets: TempFilenameSetDefs, fn: TempFileFnMany<T>) {
  Object.values(filenameSets).forEach(v => (v.tempyConfig = { extension: '.pdf' }));
  return useTempFiles(filenameSets, fn);
}

// writes inputBuffer to one temporary file, creates an empty output file, calls the worker function and returns the output file contents as Buffer
async function useTempFilesPDFInOut(inputBuffer: Buffer, fn: TempFileFnSingle<void>): Promise<Buffer> {
  return useTempFilesPDF(
    { input: { writeBuffers: [inputBuffer] }, output: { numFiles: 1 } },
    async ({ input, output }) => {
      await fn(input[0], output[0]);
      return fs.readFile(output[0]);
    },
  );
}

async function useTempFilesPDFIn<T>(inputBuffer: Buffer, fn: TempFileFnSingle<T>): Promise<T> {
  return useTempFilesPDF({ input: { writeBuffers: [inputBuffer] } }, async ({ input }) => fn(input[0]));
}

export async function combinePDFs(pdfBuffers: Buffer[]): Promise<Buffer> {
  if (pdfBuffers.length === 0) return Buffer.alloc(0);
  if (pdfBuffers.length === 1) return pdfBuffers[0];

  try {
    return await useTempFilesPDF(
      { inputs: { writeBuffers: pdfBuffers.map(startAtPDFHeader) }, output: { numFiles: 1 } },
      async ({ inputs, output }) => {
        await runGhostscript([
          '-q',
          '-dNOPAUSE',
          '-dSAFER',
          '-sDEVICE=pdfwrite',
          `-sOUTPUTFILE=${output[0]}`,
          '-dBATCH',
          '-dAutoRotatePages=/None',
          ...inputs,
          '-c',
          '[ /Creator () /Producer () /DOCINFO pdfmark',
        ]);
        return fs.readFile(output[0]);
      },
    );
  } catch (e: any) {
    throw new Error('Failed to combine PDFs: ' + e.message);
  }
}

export async function countPDFPages(pdfBuffer: Buffer): Promise<number> {
  try {
    return await useTempFilesPDFIn<number>(startAtPDFHeader(pdfBuffer), async input => {
      // Backslashes are doubled because the path is embedded in a PostScript string
      // literal `(...)` below; this is PostScript-level escaping, not shell escaping.
      const escapedInput = input.replace(/\\/g, '\\\\');
      let { stdout } = await runGhostscript([
        '-q',
        '-dNOPAUSE',
        '-dBATCH',
        '-dSAFER',
        `--permit-file-read=${input}`,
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
      if (isNaN(ret)) throw new Error('parsing failed: ' + stdout);
      return ret;
    });
  } catch (e: any) {
    throw new Error('Failed to determine number of pages in PDF: ' + e.message);
  }
}

export async function extractPDFPages(pdfBuffer: Buffer, firstPage: number, lastPage: number): Promise<Buffer> {
  assertSafeInteger(firstPage, 'firstPage');
  assertSafeInteger(lastPage, 'lastPage');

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
        `-sOutputFile=${output}`,
        input!,
      ]);
    });
  } catch (e: any) {
    throw new Error('Failed to extract PDF pages: ' + e.message);
  }
}

export async function rotatePDF(pdfBuffer: Buffer, direction: '90' | '180' | '270'): Promise<Buffer> {
  if (!['90', '180', '270'].includes(direction)) throw new Error('Invalid rotation direction: ' + direction);

  try {
    return await useTempFilesPDFInOut(pdfBuffer, async (input, output) => {
      await execFile('qpdf', [input!, output!, `--rotate=${direction}`]);
    });
  } catch (e: any) {
    throw new Error('Failed to rotate PDF: ' + e.message);
  }
}

/**
 * Converts a PDF to PDF/A.
 *
 * @param pdfBuffer - Buffer of the PDF to convert
 * @param options - Options for the conversion
 * @param options.version - PDF/A version to convert to. Defaults to 1.
 * @returns
 */
export async function convertToPDFA(
  pdfBuffer: Buffer,
  options = {
    version: 1,
  },
): Promise<Buffer> {
  assertSafeInteger(options.version, 'version');

  try {
    return await useTempFilesPDFInOut(startAtPDFHeader(pdfBuffer), async (input, output) => {
      await runGhostscript([
        '-dPDFA',
        '-dBATCH',
        '-dNOPAUSE',
        '-dSAFER',
        '-sColorConversionStrategy=UseDeviceIndependentColor',
        '-sDEVICE=pdfwrite',
        `-dPDFACompatibilityPolicy=${options.version}`,
        `-sOutputFile=${output}`,
        input!,
      ]);
    });
  } catch (e: any) {
    throw new Error('Failed to convert PDF to PDF/A: ' + e.message);
  }
}

/**
 * If `firstPage` is not given, 1 is used.
 * If `lastPage` is not given, the document's last page is used.
 * If `firstPage` is negative (e.g. -n), this refers to the last n pages and `lastPage` must be undefined.
 * All page numbers start at 1.
 */
export async function renderPDFPagesToPNG(
  pdfBuffer: Buffer,
  firstPage?: number,
  lastPage?: number,
  resolution = 300,
): Promise<Buffer[]> {
  if (firstPage !== undefined) assertSafeInteger(firstPage, 'firstPage');
  if (lastPage !== undefined) assertSafeInteger(lastPage, 'lastPage');
  assertSafeInteger(resolution, 'resolution');

  const numPages = await countPDFPages(pdfBuffer);

  if (firstPage === undefined) firstPage = 1;
  else if (firstPage === 0 || (firstPage < 0 && firstPage < -numPages))
    throw new Error('First page number out of range: ' + firstPage);

  if (firstPage < 0) {
    if (lastPage !== undefined) throw new Error('Last page must be undefined when first page is negative');
    firstPage = numPages + firstPage + 1;
    lastPage = numPages;
  }

  if (lastPage === undefined) lastPage = numPages;
  else if (lastPage > numPages) throw new Error('Last page number out of range: ' + lastPage);

  if (firstPage! > lastPage!) throw new Error('Invalid page range: ' + firstPage + '-' + lastPage);

  try {
    return await useTempFilesPDFIn(startAtPDFHeader(pdfBuffer), async input => {
      const outDir = tempy.directory();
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
          input,
        ]);

        const outFiles = [];
        for (let i = 1; i <= lastPage! - firstPage! + 1; i++) {
          outFiles.push(await fs.readFile(outDir + '/' + i + '.png'));
        }
        return outFiles;
      } finally {
        // also when Ghostscript failed, so no rendered page stays behind
        await fs.remove(outDir);
      }
    });
  } catch (e: any) {
    throw new Error('Failed to render PDF pages to PNG: ' + e.message);
  }
}

export async function isValidPDF(pdfBuffer: Buffer): Promise<boolean> {
  try {
    await countPDFPages(pdfBuffer);
    return true;
  } catch (e) {
    return false;
  }
}

/**
 * This function try, reduce size of your PDF not destroying quality
 * @param pdfBuffer Buffer
 * @returns Buffer
 */
export async function compressPDF(pdfBuffer: Buffer | string, encoding?: BufferEncoding): Promise<Buffer> {
  try {
    if (typeof pdfBuffer === 'string') {
      pdfBuffer = Buffer.from(pdfBuffer, encoding ?? 'base64');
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
        `-sOutputFile=${output}`,
        input!,
      ]);
    });
    if (pdfBuffer.length < compressedPdf.length) {
      return pdfBuffer;
    }
    return compressedPdf;
  } catch (e: any) {
    throw new Error('Failed optimize PDF: ' + e.message);
  }
}
