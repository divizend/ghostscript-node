import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import * as gs from '../src/index';
import { FilesMap, getFiles } from './files';

let files: FilesMap;
beforeAll(async () => {
  files = await getFiles();
});

describe('combinePDFs', () => {
  test('works', async () => {
    const res = await gs.combinePDFs([files['pdf1.pdf'], files['pdf2.pdf']]);
    await expect(gs.countPDFPages(res)).resolves.toBe(4);
  });
});

describe('countPDFPages', () => {
  test('works', async () => {
    await expect(gs.countPDFPages(files['pdf1.pdf'])).resolves.toBe(1);
    await expect(gs.countPDFPages(files['pdf2.pdf'])).resolves.toBe(3);
  });

  test('fails for invalid PDF', async () => {
    // Ghostscript 10 exits with 0 for a file it can't read, so the error comes from parsing its output instead
    await expect(gs.countPDFPages(Buffer.from([1, 2, 3]))).rejects.toThrow(
      /^Failed to determine number of pages in PDF: /,
    );
  });
});

describe('extractPDFPages', () => {
  test('works', async () => {
    const res = await gs.extractPDFPages(files['pdf2.pdf'], 2, 3);
    await expect(gs.countPDFPages(res)).resolves.toBe(2);
  });

  test('does not run PostScript commands from the input file', async () => {
    const marker = path.join(os.tmpdir(), `ghostscript-node-safer-${process.pid}-${Date.now()}`);
    const postScript = Buffer.from(`%!PS\n(%pipe%touch ${marker}) (w) file closefile\nshowpage\n`);
    await gs.extractPDFPages(postScript, 1, 1).catch(() => undefined);
    expect(await fs.pathExists(marker)).toBe(false);
    await fs.remove(marker);
  });
});

describe('rotatePDF', () => {
  test('works', async () => {
    const res = await gs.rotatePDF(files['pdf2.pdf'], '90');
    await expect(gs.countPDFPages(res)).resolves.toBe(3);
  });
});

describe('convertToPDFA', () => {
  test('works', async () => {
    const res = await gs.convertToPDFA(files['pdf2.pdf']);
    await expect(gs.countPDFPages(res)).resolves.toBe(3);
  });
});

describe('renderPDFPagesToPNG', () => {
  test('works for single page PDF', async () => {
    const res = await gs.renderPDFPagesToPNG(files['pdf1.pdf']);
    expect(res.length).toBe(1);
  });

  test('works for three page PDF', async () => {
    const res = await gs.renderPDFPagesToPNG(files['pdf2.pdf']);
    expect(res.length).toBe(3);
  });

  test('works for second page of a PDF', async () => {
    const res = await gs.renderPDFPagesToPNG(files['pdf2.pdf'], 2, 2);
    expect(res.length).toBe(1);
  });

  test('works for the last two pages of a PDF', async () => {
    const res = await gs.renderPDFPagesToPNG(files['pdf2.pdf'], -2);
    expect(res.length).toBe(2);
  });

  test('fails when first page is 0', async () => {
    await expect(gs.renderPDFPagesToPNG(files['pdf1.pdf'], 0)).rejects.toThrow('First page number out of range: 0');
  });

  test('fails when last page is out of range', async () => {
    await expect(gs.renderPDFPagesToPNG(files['pdf1.pdf'], undefined, 3)).rejects.toThrow(
      'Last page number out of range: 3',
    );
  });

  test('fails when last page number is given when first page number is negative', async () => {
    await expect(gs.renderPDFPagesToPNG(files['pdf1.pdf'], -1, 2)).rejects.toThrow(
      'Last page must be undefined when first page is negative',
    );
  });

  test('fails for invalid PDF', async () => {
    await expect(gs.renderPDFPagesToPNG(Buffer.from([1, 2, 3]))).rejects.toThrow(
      /^Failed to determine number of pages in PDF: /,
    );
  });

  test('correctly renders rotated PDF', async () => {
    // compares the page size, not the pixels: every Ghostscript version anti-aliases a little differently
    const pngSize = (png: Buffer) => ({ width: png.readUInt32BE(16), height: png.readUInt32BE(20) });
    const original = pngSize((await gs.renderPDFPagesToPNG(files['pdf1.pdf']))[0]);
    const rotatedPdf = await gs.rotatePDF(files['pdf1.pdf'], '90');
    const rotated = pngSize((await gs.renderPDFPagesToPNG(rotatedPdf))[0]);
    expect(original.width).not.toBe(original.height);
    expect(rotated).toEqual({ width: original.height, height: original.width });
  });
});

describe('isValidPDF', () => {
  test('returns true for valid PDF', async () => {
    expect(await gs.isValidPDF(files['pdf1.pdf'])).toBe(true);
  });

  test('returns true for another valid PDF', async () => {
    expect(await gs.isValidPDF(files['pdf3.pdf'])).toBe(true);
  });

  test('returns true for PDF that has been extracted and combined again', async () => {
    const page = await gs.extractPDFPages(files['pdf3.pdf'], 1, 1);
    const pdf = await gs.combinePDFs([page]);
    expect(await gs.isValidPDF(pdf)).toBe(true);
  });

  test('returns false for invalid PDF', async () => {
    expect(await gs.isValidPDF(Buffer.from([1, 2, 3]))).toBe(false);
  });
});


describe('compressPDF', () => {
  test('returns PDF reduce size send buffer file', async () => {
    const optimizedPDF = await gs.compressPDF(files['pdf3.pdf'])
    expect(optimizedPDF.length).toBeLessThanOrEqual(files['pdf3.pdf'].length);
  });
  test('returns PDF reduce size send string encoded file', async () => {
    const optimizedPDF = await gs.compressPDF(files['pdf3.pdf'].toString('base64'))
    expect(optimizedPDF.length).toBeLessThanOrEqual(files['pdf3.pdf'].length);
  });
})

describe('arguments', () => {
  const injection = () => {
    const marker = path.join(os.tmpdir(), `ghostscript-node-injection-${process.pid}-${Date.now()}`);
    // the # comments out the rest of the command line, so on a shell the injected touch really runs
    return { marker, value: <any>`1; touch ${marker} #` };
  };

  test('extractPDFPages rejects a page number that is not an integer and runs no command', async () => {
    const { marker, value } = injection();
    await expect(gs.extractPDFPages(files['pdf2.pdf'], value, 2)).rejects.toThrow('Invalid firstPage');
    await expect(gs.extractPDFPages(files['pdf2.pdf'], 1, value)).rejects.toThrow('Invalid lastPage');
    expect(await fs.pathExists(marker)).toBe(false);
  });

  test('renderPDFPagesToPNG rejects a resolution that is not an integer and runs no command', async () => {
    const { marker, value } = injection();
    await expect(gs.renderPDFPagesToPNG(files['pdf1.pdf'], 1, 1, value)).rejects.toThrow('Invalid resolution');
    await expect(gs.renderPDFPagesToPNG(files['pdf1.pdf'], value)).rejects.toThrow('Invalid firstPage');
    expect(await fs.pathExists(marker)).toBe(false);
  });

  test('convertToPDFA rejects a version that is not an integer and runs no command', async () => {
    const { marker, value } = injection();
    await expect(gs.convertToPDFA(files['pdf2.pdf'], { version: value })).rejects.toThrow('Invalid version');
    expect(await fs.pathExists(marker)).toBe(false);
  });

  test('still accepts page numbers and a resolution given as numeric strings', async () => {
    const res = await gs.renderPDFPagesToPNG(files['pdf2.pdf'], <any>'2', <any>'2', <any>'72');
    expect(res.length).toBe(1);
  });
});

describe('input that is not only a PDF', () => {
  // Even with -dSAFER, Ghostscript lets a PostScript program write to its temporary directory. The program writes a
  // marker to the system one, so the marker exists if Ghostscript ran the program at all and had that directory.
  const postScript = () => {
    const marker = path.join(os.tmpdir(), `ghostscript-node-postscript-${process.pid}-${Date.now()}`);
    return { marker, data: Buffer.from(`%!PS\n(${marker}) (w) file closefile\nshowpage\n`) };
  };

  test('every function rejects PostScript and runs none of it', async () => {
    const { marker, data } = postScript();
    await expect(gs.extractPDFPages(data, 1, 1)).rejects.toThrow('not a PDF');
    await expect(gs.combinePDFs([data, files['pdf1.pdf']])).rejects.toThrow('not a PDF');
    await expect(gs.compressPDF(data)).rejects.toThrow('not a PDF');
    await expect(gs.convertToPDFA(data)).rejects.toThrow('not a PDF');
    await expect(gs.renderPDFPagesToPNG(data)).rejects.toThrow('not a PDF');
    await expect(gs.countPDFPages(data)).rejects.toThrow('not a PDF');
    expect(await gs.isValidPDF(data)).toBe(false);
    expect(await fs.pathExists(marker)).toBe(false);
  });

  test('skips PostScript in front of a PDF instead of running it', async () => {
    const { marker, data } = postScript();
    const pdf = Buffer.concat([data, files['pdf2.pdf']]);
    await expect(gs.countPDFPages(pdf)).resolves.toBe(3);
    expect((await gs.renderPDFPagesToPNG(pdf, 1, 1)).length).toBe(1);
    await expect(gs.countPDFPages(await gs.extractPDFPages(pdf, 2, 3))).resolves.toBe(2);
    await expect(gs.countPDFPages(await gs.combinePDFs([pdf, pdf]))).resolves.toBe(6);
    await expect(gs.countPDFPages(await gs.compressPDF(pdf))).resolves.toBe(3);
    await expect(gs.countPDFPages(await gs.convertToPDFA(pdf))).resolves.toBe(3);
    expect(await fs.pathExists(marker)).toBe(false);
  });

  test('still reads a PDF with a few bytes before its header', async () => {
    const pdf = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf, 0x0a]), files['pdf2.pdf']]);
    await expect(gs.countPDFPages(pdf)).resolves.toBe(3);
    await expect(gs.countPDFPages(await gs.extractPDFPages(pdf, 2, 3))).resolves.toBe(2);
    expect(await gs.isValidPDF(pdf)).toBe(true);
  });

  test('rejects data without a PDF header in the first 1024 bytes', async () => {
    const pdf = Buffer.concat([Buffer.alloc(1024, ' '), files['pdf1.pdf']]);
    await expect(gs.countPDFPages(pdf)).rejects.toThrow('not a PDF');
    expect(await gs.isValidPDF(pdf)).toBe(false);
  });

  test('leaves no files in the temporary directory, also when a call fails', async () => {
    // tempy names its files and directories with 32 hex digits, Ghostscript's own directories start with ghostscript-node-
    const ours = (f: string) => /^[0-9a-f]{32}(\.pdf)?$|^ghostscript-node-/.test(f);
    const before = new Set(await fs.readdir(os.tmpdir()));
    await gs.extractPDFPages(files['pdf2.pdf'], 1, 1);
    await gs.renderPDFPagesToPNG(files['pdf1.pdf'], 1, 1, 72);
    await expect(gs.countPDFPages(Buffer.from('%PDF-1.4\nnot really a PDF\n'))).rejects.toThrow();
    const left = (await fs.readdir(os.tmpdir())).filter(f => !before.has(f) && ours(f));
    expect(left).toEqual([]);
  });
});

describe('password-protected PDF', () => {
  // pdf2.pdf encrypted with qpdf (AES-256). The space and parentheses check that the password reaches Ghostscript and
  // qpdf as one argument.
  const password = 'my pass (1)';
  const encrypted = () => files['pdf2-encrypted.pdf'];

  test('countPDFPages and isValidPDF need the password', async () => {
    await expect(gs.countPDFPages(encrypted())).rejects.toThrow(/^Failed to determine number of pages in PDF: /);
    expect(await gs.isValidPDF(encrypted())).toBe(false);
    await expect(gs.countPDFPages(encrypted(), { password })).resolves.toBe(3);
    expect(await gs.isValidPDF(encrypted(), { password })).toBe(true);
  });

  test('a wrong password is rejected', async () => {
    await expect(gs.countPDFPages(encrypted(), { password: 'wrong' })).rejects.toThrow();
    await expect(gs.extractPDFPages(encrypted(), 1, 1, { password: 'wrong' })).rejects.toThrow();
    await expect(gs.compressPDF(encrypted(), undefined, { password: 'wrong' })).rejects.toThrow();
  });

  test('without the password, no function returns an empty PDF', async () => {
    // Ghostscript exits with 0 here and writes a PDF without pages
    const message = 'the PDF is encrypted, and the password is missing or wrong';
    await expect(gs.extractPDFPages(encrypted(), 1, 1)).rejects.toThrow(message);
    await expect(gs.combinePDFs([encrypted(), files['pdf1.pdf']])).rejects.toThrow(message);
    await expect(gs.convertToPDFA(encrypted())).rejects.toThrow(message);
    await expect(gs.compressPDF(encrypted())).rejects.toThrow(message);
  });

  test('a password that is not a string is rejected', async () => {
    await expect(gs.countPDFPages(encrypted(), { password: <any>123 })).rejects.toThrow('Invalid password');
  });

  test('extractPDFPages returns the pages decrypted', async () => {
    const res = await gs.extractPDFPages(encrypted(), 2, 3, { password });
    await expect(gs.countPDFPages(res)).resolves.toBe(2);
  });

  test('rotatePDF returns the PDF decrypted', async () => {
    const res = await gs.rotatePDF(encrypted(), '90', { password });
    await expect(gs.countPDFPages(res)).resolves.toBe(3);
  });

  test('combinePDFs opens the encrypted inputs and returns the result decrypted', async () => {
    const combined = await gs.combinePDFs([encrypted(), files['pdf1.pdf']], { password });
    await expect(gs.countPDFPages(combined)).resolves.toBe(4);
    const single = await gs.combinePDFs([encrypted()], { password });
    await expect(gs.countPDFPages(single)).resolves.toBe(3);
  });

  test('convertToPDFA returns the PDF decrypted', async () => {
    const res = await gs.convertToPDFA(encrypted(), { password });
    await expect(gs.countPDFPages(res)).resolves.toBe(3);
  });

  test('renderPDFPagesToPNG renders the pages', async () => {
    const res = await gs.renderPDFPagesToPNG(encrypted(), 2, 3, 72, { password });
    expect(res.length).toBe(2);
  });

  test('compressPDF returns the PDF decrypted', async () => {
    const res = await gs.compressPDF(encrypted(), undefined, { password });
    await expect(gs.countPDFPages(res)).resolves.toBe(3);
  });
});
