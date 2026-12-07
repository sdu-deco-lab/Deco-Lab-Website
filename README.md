# Deco-Lab-Website

## Papers

Papers come from two sources, merged by `scripts/build-content.mjs`:

- **SDU's Pure API**: everything registered in Pure for the researchers in `PURE_RESEARCHER_UUIDS`.
- **Google Sheet** ([link](https://docs.google.com/spreadsheets/d/1cxf-A2i6YgPBAwZ9L_K7ES4rKDCvmp8ckpk28g_pDec/edit)): one BibTeX entry per row in the "BIB Entry" column, for papers not (yet) in Pure, such as new arXiv preprints.

A paper in both sources (same DOI, or same title ignoring case, accents and punctuation) is shown once, using the Pure version. Sheet rows don't need to be removed once a paper reaches Pure.

The build writes only to the `papers/` folder; `publications.html` is never changed:

- `papers/index.js`: the list `publications.html` loads and renders
- `papers/index.json`: the same list as JSON (linked from `llms.txt`)
- `papers/<year>-<title>.html`: one page per paper, with citation meta tags
- `papers/index.html`: static list of all papers (for crawlers and no-JS)
- `papers/sitemap.xml`: listed in `robots.txt`

The GitHub workflow runs the build daily (or via "Run workflow") and commits any changes. If Pure or the sheet can't be loaded, `papers/` is left as it was.

## Local build command

`docker run --rm -v "$PWD":/site -w /site node:22-alpine node scripts/build-content.mjs`

Pure credentials are read from `.env` (`PURE_API_HOST`, `PURE_API_KEY`, `PURE_RESEARCHER_UUIDS`).

To preview, open the HTML files directly in a browser.
