# ghostscript-node

[![GitHub license](https://img.shields.io/github/license/divizend/ghostscript-node)](https://github.com/divizend/ghostscript-node/blob/main/LICENSE) [![npm](https://img.shields.io/npm/v/ghostscript-node)](https://www.npmjs.com/package/ghostscript-node) [![Unit tests workflow status](https://github.com/divizend/ghostscript-node/actions/workflows/tests.yaml/badge.svg)](https://github.com/divizend/ghostscript-node/actions/workflows/tests.yaml)

## Introduction

A fully promise-based Node.js library which can work with PDFs, based on Ghostscript and qpdf.

All PDF files that are handled by this library in the form of `Buffer` objects, i.e. to a user of this library, it looks like everything works only in memory. In the background though, file system access (via [tempy](https://www.npmjs.com/package/tempy)) is needed.

Additionally, this library requires the `gs` command (Ghostscript) as well as `qpdf` to be available. The required apt dependencies on Ubuntu 20.04 can be installed via the following command:

```
sudo apt install -y python python3 build-essential ghostscript libjpeg-dev libpng-dev libcurl4-openssl-dev mupdf-tools libfreetype6-dev qpdf
```

## Getting started

```
npm install ghostscript-node
```

## Usage

```javascript
const gs = require("ghostscript-node");

(async () => {
  const pdf1 = /* load first PDF as Buffer, e.g. from database */;
  const pdf2 = /* load second PDF as Buffer, e.g. from database */;

  // get Buffer object with bytes of combined PDF
  const combinedPDF = await gs.combinePDFs([pdf1, pdf2]);

  // get number of pages of pdf1
  const numPagesPDF1 = await gs.countPDFPages(pdf1);

  // get Buffer object with bytes of specified set of pages
  // page numbers begin with 1, last page is included
  const partOfPDF1 = await gs.extractPDFPages(pdf1, 3, 5);

  // rotate all pages of pdf1 by 90 degrees clockwise
  const rotatedPDF = await gs.rotatePDF(pdf1, "90");

  // returns an array of buffers containing PNG images of the desired pages
  const renderedPages = await gs.renderPDFPagesToPNG(pdf1);

  // checks if pdf1 is a valid PDF file
  const isPDF1Valid = await gs.isValidPDF(pdf1);
})();
```

## Encrypted PDFs

Every function takes an optional last argument `{ password }` to open a PDF that is encrypted with a password. The PDFs it returns are then not encrypted. `combinePDFs` uses the one password for all of its encrypted inputs.

```javascript
const numPages = await gs.countPDFPages(pdf, { password: "secret" });
const partOfPDF = await gs.extractPDFPages(pdf, 3, 5, { password: "secret" });
const renderedPages = await gs.renderPDFPagesToPNG(pdf, undefined, undefined, 300, { password: "secret" });
const pdfA = await gs.convertToPDFA(pdf, { version: 2, password: "secret" });
```

Without the password, an encrypted PDF can't be read, so `isValidPDF` returns `false` for it. The password is passed to Ghostscript or qpdf on their command line, so other users of the same machine can see it in the process list while the command runs.

## Security

Ghostscript only gets data that starts with a PDF header, so a PostScript file passed in as a PDF never runs as a program. Every Ghostscript command runs with `-dSAFER` and an empty temporary directory of its own.

To report a vulnerability, please follow [SECURITY.md](SECURITY.md) instead of opening an issue.

## License

MIT
