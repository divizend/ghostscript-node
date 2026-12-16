# 1.6.0 (2026-12-16)

- add an optional `{ password }` argument to every function, to open PDFs that are encrypted with a password. The PDFs they return are then not encrypted [#7](https://github.com/divizend/ghostscript-node/issues/7)
- an encrypted PDF without its password, or with a wrong one, now makes every function fail. Ghostscript 10 exits with 0 in that case and writes an empty PDF, so `extractPDFPages`, `combinePDFs`, `convertToPDFA` and `compressPDF` used to return a PDF without pages

# 1.5.3 (2026-12-16)

- security: only give Ghostscript data that starts with the PDF header. Ghostscript tells PDF from PostScript by the content, so PostScript passed in as a PDF still ran as a program. Since 1.5.1, `-dSAFER` keeps it from running commands, but it could still read, replace and delete files in the temporary directory, which holds the input and output files of every other call in progress. That includes `renderPDFPagesToPNG` with PostScript in front of a valid PDF. Bytes before a header in the first 1024 bytes are now cut off, and data without a header there is rejected with "not a PDF", also by `countPDFPages` and `isValidPDF`. Update as soon as possible. (reported by Mikael Japaridze)
- security: run every Ghostscript command with a temporary directory of its own, which is deleted afterwards
- delete the temporary files also when a call fails. A failed call left the document in the temporary directory.

# 1.5.2 (2026-12-10)

- security: run Ghostscript and qpdf through `execFile` with an argument list instead of a shell, and reject page numbers, a resolution or a PDF/A version that are not integers. A caller passing untrusted values to `extractPDFPages`, `renderPDFPagesToPNG` or `convertToPDFA` could run shell commands (tsryo) [#13](https://github.com/divizend/ghostscript-node/pull/13), fixes [#12](https://github.com/divizend/ghostscript-node/issues/12)

# 1.5.1 (2026-12-10)

- security: run every Ghostscript command with `-dSAFER`. `extractPDFPages` and `countPDFPages` (and so `isValidPDF`) ran Ghostscript with `-dNOSAFER`, so a PostScript file passed in as a PDF could execute shell commands. Update as soon as possible.
- publish the `fs.rm` change from [#8](https://github.com/divizend/ghostscript-node/pull/8), which 1.5.0 on npm does not contain

# 1.5.0 (2023-09-06)

- add `compressPDF` (gabolera) [#4](https://github.com/sigalor/ghostscript-node/pull/4)
- add `convertToPDFA` (MedAzizKhayati) [#6](https://github.com/sigalor/ghostscript-node/pull/6)

# 1.4.1 (2023-01-26)

- updated NPM dependencies

# 1.4.0 (2022-06-07)

- transformed entire library to use TypeScript
- fix `countPDFPages` to ignore Ghostscript warnings (e.g. due to a damaged XREF table)

# 1.3.2 (2022-02-16)

- escape input in countPDFPages for Windows, fix redundant await (Loupi) [#2](https://github.com/sigalor/ghostscript-node/pull/2)

# 1.3.1 (2022-01-24)

- fix handling of rotated PDFs
- improve internal structure of unit tests

# 1.3.0 (2022-01-06)

- added `isValidPDF` function

# 1.2.0 (2021-07-27)

- added `renderPDFPagesToPNG` function

# 1.1.2 (2021-01-28)

- use qpdf instead of PDFtk for rotating PDFs

# 1.1.1 (2021-01-28)

- fix TypeScript definition file

# 1.1.0 (2021-01-28)

- added `rotatePDF` function, based on PDFtk

# 1.0.0 (2021-01-25)

- initial release
