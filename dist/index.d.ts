/// <reference types="node" />
export interface PDFOptions {
    /**
     * Password to open an encrypted PDF. The PDFs a function returns are then not encrypted.
     * The password is passed to Ghostscript or qpdf on their command line.
     */
    password?: string;
}
/**
 * Combines PDFs into one. With `options.password`, every input that is encrypted is opened with that password.
 */
export declare function combinePDFs(pdfBuffers: Buffer[], options?: PDFOptions): Promise<Buffer>;
export declare function countPDFPages(pdfBuffer: Buffer, options?: PDFOptions): Promise<number>;
export declare function extractPDFPages(pdfBuffer: Buffer, firstPage: number, lastPage: number, options?: PDFOptions): Promise<Buffer>;
export declare function rotatePDF(pdfBuffer: Buffer, direction: '90' | '180' | '270', options?: PDFOptions): Promise<Buffer>;
/**
 * Converts a PDF to PDF/A.
 *
 * @param pdfBuffer - Buffer of the PDF to convert
 * @param options - Options for the conversion
 * @param options.version - PDF/A version to convert to. Defaults to 1.
 * @param options.password - Password to open an encrypted PDF.
 * @returns
 */
export declare function convertToPDFA(pdfBuffer: Buffer, options?: PDFOptions & {
    version?: number;
}): Promise<Buffer>;
/**
 * If `firstPage` is not given, 1 is used.
 * If `lastPage` is not given, the document's last page is used.
 * If `firstPage` is negative (e.g. -n), this refers to the last n pages and `lastPage` must be undefined.
 * All page numbers start at 1.
 */
export declare function renderPDFPagesToPNG(pdfBuffer: Buffer, firstPage?: number, lastPage?: number, resolution?: number, options?: PDFOptions): Promise<Buffer[]>;
/**
 * An encrypted PDF is only valid with its password, because Ghostscript can't read it without one.
 */
export declare function isValidPDF(pdfBuffer: Buffer, options?: PDFOptions): Promise<boolean>;
/**
 * This function try, reduce size of your PDF not destroying quality
 * @param pdfBuffer Buffer
 * @returns Buffer
 */
export declare function compressPDF(pdfBuffer: Buffer | string, encoding?: BufferEncoding, options?: PDFOptions): Promise<Buffer>;
