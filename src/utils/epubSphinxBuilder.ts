import JSZip from 'jszip';
import { BookMetadata, PublicationChapter } from '../types/forensics';

function escapeXml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function markdownToSimpleXhtml(markdown: string): string {
  const lines = markdown.split(/\r?\n/);
  const out: string[] = [];
  let inCode = false;
  let inList = false;

  for (const raw of lines) {
    if (raw.trim().startsWith('```')) {
      if (inList) {
        out.push('</ul>');
        inList = false;
      }
      if (!inCode) {
        out.push('<pre><code>');
        inCode = true;
      } else {
        out.push('</code></pre>');
        inCode = false;
      }
      continue;
    }

    if (inCode) {
      out.push(`${escapeXml(raw)}\n`);
      continue;
    }

    const trimmed = raw.trim();
    if (!trimmed) {
      if (inList) {
        out.push('</ul>');
        inList = false;
      }
      continue;
    }

    if (trimmed.startsWith('### ')) {
      if (inList) {
        out.push('</ul>');
        inList = false;
      }
      out.push(`<h3>${escapeXml(trimmed.slice(4))}</h3>`);
    } else if (trimmed.startsWith('## ')) {
      if (inList) {
        out.push('</ul>');
        inList = false;
      }
      out.push(`<h2>${escapeXml(trimmed.slice(3))}</h2>`);
    } else if (trimmed.startsWith('# ')) {
      if (inList) {
        out.push('</ul>');
        inList = false;
      }
      out.push(`<h1>${escapeXml(trimmed.slice(2))}</h1>`);
    } else if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
      if (!inList) {
        out.push('<ul>');
        inList = true;
      }
      out.push(`<li>${escapeXml(trimmed.slice(2))}</li>`);
    } else {
      if (inList) {
        out.push('</ul>');
        inList = false;
      }
      out.push(`<p>${escapeXml(trimmed)}</p>`);
    }
  }

  if (inList) out.push('</ul>');
  if (inCode) out.push('</code></pre>');
  return out.join('\n');
}

function markdownToSphinxRst(title: string, markdown: string): string {
  const underline = '='.repeat(Math.max(4, title.length));
  const lines = markdown.split(/\r?\n/);
  const rst: string[] = [title, underline, ''];
  let inCode = false;

  for (const raw of lines) {
    if (raw.trim().startsWith('```')) {
      if (!inCode) {
        const lang = raw.trim().slice(3).trim() || 'text';
        rst.push(`.. code-block:: ${lang}`, '');
        inCode = true;
      } else {
        rst.push('');
        inCode = false;
      }
      continue;
    }

    if (inCode) {
      rst.push(`   ${raw}`);
      continue;
    }

    const trimmed = raw.trim();
    if (trimmed.startsWith('## ')) {
      const h = trimmed.slice(3);
      rst.push('', h, '-'.repeat(Math.max(4, h.length)), '');
    } else if (trimmed.startsWith('### ')) {
      const h = trimmed.slice(4);
      rst.push('', h, '^'.repeat(Math.max(4, h.length)), '');
    } else if (trimmed.startsWith('# ')) {
      const h = trimmed.slice(2);
      rst.push('', h, '~'.repeat(Math.max(4, h.length)), '');
    } else {
      rst.push(raw);
    }
  }

  return rst.join('\n');
}

/**
 * Generates a real standards-compliant EPUB 3.0 (.epub) ZIP archive
 * with uncompressed leading mimetype entry, container.xml, content.opf, nav.xhtml, toc.ncx, and XHTML chapters.
 */
export async function buildEpub3Blob(
  meta: BookMetadata,
  chapters: PublicationChapter[]
): Promise<Blob> {
  const zip = new JSZip();

  // EPUB 3 specification requires uncompressed 'mimetype' entry
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });

  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`
  );

  zip.file(
    'OEBPS/styles/nexus.css',
    `body { font-family: Georgia, serif; line-height: 1.65; color: #0f172a; margin: 1.5em; }
h1, h2, h3 { font-family: sans-serif; color: #0f172a; page-break-after: avoid; }
pre { background: #f1f5f9; padding: 0.75em; border: 1px solid #cbd5e1; overflow-x: auto; font-size: 0.85em; }
code { font-family: monospace; }
.chapter-meta { font-family: monospace; font-size: 0.8em; color: #475569; margin-bottom: 1.2em; }`
  );

  const modifiedIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const manifestItems: string[] = [
    `<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>`,
    `<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>`,
    `<item id="css" href="styles/nexus.css" media-type="text/css"/>`,
  ];
  const spineItems: string[] = [];
  const navLinks: string[] = [];
  const ncxPoints: string[] = [];

  chapters.forEach((ch, idx) => {
    const fileId = `ch-${String(idx + 1).padStart(2, '0')}`;
    const href = `chapters/${fileId}.xhtml`;

    manifestItems.push(
      `<item id="${fileId}" href="${href}" media-type="application/xhtml+xml"/>`
    );
    spineItems.push(`<itemref idref="${fileId}"/>`);
    navLinks.push(`<li><a href="${href}">${escapeXml(ch.title)}</a></li>`);
    ncxPoints.push(
      `<navPoint id="nav-${idx + 1}" playOrder="${idx + 1}">
        <navLabel><text>${escapeXml(ch.title)}</text></navLabel>
        <content src="${href}"/>
      </navPoint>`
    );

    const chapterXhtml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" lang="en">
  <head>
    <meta charset="utf-8"/>
    <title>${escapeXml(ch.title)}</title>
    <link rel="stylesheet" type="text/css" href="../styles/nexus.css"/>
  </head>
  <body>
    <h1>${escapeXml(ch.title)}</h1>
    <div class="chapter-meta">Source: ${escapeXml(ch.sourceTag)}</div>
    ${markdownToSimpleXhtml(ch.markdown)}
  </body>
</html>`;

    zip.file(`OEBPS/${href}`, chapterXhtml);
  });

  zip.file(
    'OEBPS/nav.xhtml',
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="en">
  <head>
    <meta charset="utf-8"/>
    <title>${escapeXml(meta.title)}</title>
    <link rel="stylesheet" type="text/css" href="styles/nexus.css"/>
  </head>
  <body>
    <nav epub:type="toc" id="toc">
      <h1>${escapeXml(meta.title)}</h1>
      <p>${escapeXml(meta.subtitle)}</p>
      <ol>
        ${navLinks.join('\n        ')}
      </ol>
    </nav>
  </body>
</html>`
  );

  zip.file(
    'OEBPS/toc.ncx',
    `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head>
    <meta name="dtb:uid" content="${escapeXml(meta.identifier)}"/>
  </head>
  <docTitle><text>${escapeXml(meta.title)}</text></docTitle>
  <navMap>
    ${ncxPoints.join('\n    ')}
  </navMap>
</ncx>`
  );

  zip.file(
    'OEBPS/content.opf',
    `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="BookId">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="BookId">${escapeXml(meta.identifier)}</dc:identifier>
    <dc:title>${escapeXml(meta.title)}</dc:title>
    <dc:creator>${escapeXml(meta.author)}</dc:creator>
    <dc:language>en</dc:language>
    <dc:description>${escapeXml(meta.description)}</dc:description>
    <meta property="dcterms:modified">${modifiedIso}</meta>
  </metadata>
  <manifest>
    ${manifestItems.join('\n    ')}
  </manifest>
  <spine toc="ncx">
    ${spineItems.join('\n    ')}
  </spine>
</package>`
  );

  return zip.generateAsync({
    type: 'blob',
    mimeType: 'application/epub+zip',
  });
}

/**
 * Generates a complete Sphinx reStructuredText documentation bundle (.zip)
 * ready for sphinx-build (HTML, EPUB, LaTeX/PDF) or ReadTheDocs.
 */
export async function buildSphinxBundleBlob(
  meta: BookMetadata,
  chapters: PublicationChapter[]
): Promise<Blob> {
  const zip = new JSZip();

  zip.file(
    'requirements.txt',
    `sphinx>=7.0\nfuro>=2024.1\nmyst-parser>=2.0\n`
  );

  zip.file(
    'Makefile',
    `SPHINXBUILD   ?= sphinx-build
SOURCEDIR     = source
BUILDDIR      = build

html:
\t@$(SPHINXBUILD) -b html "$(SOURCEDIR)" "$(BUILDDIR)/html"

epub:
\t@$(SPHINXBUILD) -b epub "$(SOURCEDIR)" "$(BUILDDIR)/epub"
`
  );

  zip.file(
    'source/conf.py',
    `project = ${JSON.stringify(meta.title)}
author = ${JSON.stringify(meta.author)}
release = ${JSON.stringify(meta.version)}

extensions = ["sphinx.ext.autodoc", "sphinx.ext.graphviz"]
html_theme = "furo"
epub_title = project
epub_author = author
epub_identifier = ${JSON.stringify(meta.identifier)}
`
  );

  const tocEntries = chapters.map((ch) => `   chapters/${ch.slug}`);
  const titleBar = '='.repeat(Math.max(4, meta.title.length));

  zip.file(
    'source/index.rst',
    `${meta.title}
${titleBar}

${meta.subtitle}

${meta.description}

.. toctree::
   :maxdepth: 2
   :caption: Nexus Documentation Contents

${tocEntries.join('\n')}
`
  );

  for (const ch of chapters) {
    zip.file(
      `source/chapters/${ch.slug}.rst`,
      markdownToSphinxRst(ch.title, ch.markdown)
    );
  }

  return zip.generateAsync({ type: 'blob', mimeType: 'application/zip' });
}

export function buildStandaloneHtmlBook(
  meta: BookMetadata,
  chapters: PublicationChapter[]
): string {
  const toc = chapters
    .map((c) => `<li><a href="#${escapeXml(c.slug)}">${escapeXml(c.title)}</a></li>`)
    .join('\n');
  const body = chapters
    .map(
      (c) => `<section id="${escapeXml(c.slug)}">
  <h1>${escapeXml(c.title)}</h1>
  <div class="meta">Source: ${escapeXml(c.sourceTag)}</div>
  ${markdownToSimpleXhtml(c.markdown)}
</section>`
    )
    .join('\n<hr/>\n');

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8"/>
    <title>${escapeXml(meta.title)}</title>
    <style>
      body { font-family: system-ui, -apple-system, sans-serif; max-width: 820px; margin: 40px auto; padding: 0 24px; color: #0f172a; line-height: 1.65; }
      header { border-bottom: 1px solid #cbd5e1; padding-bottom: 20px; margin-bottom: 32px; }
      nav { background: #f8fafc; border: 1px solid #e2e8f0; padding: 16px 24px; margin-bottom: 36px; border-radius: 6px; }
      pre { background: #0f172a; color: #f8fafc; padding: 14px; border-radius: 6px; overflow-x: auto; font-size: 13px; }
      .meta { font-family: monospace; font-size: 12px; color: #64748b; margin-bottom: 12px; }
      hr { border: none; border-top: 1px solid #e2e8f0; margin: 36px 0; }
    </style>
  </head>
  <body>
    <header>
      <h1>${escapeXml(meta.title)}</h1>
      <p>${escapeXml(meta.subtitle)}</p>
      <div class="meta">${escapeXml(meta.author)} · v${escapeXml(meta.version)} · ${escapeXml(meta.identifier)}</div>
    </header>
    <nav><strong>Contents</strong><ol>${toc}</ol></nav>
    ${body}
  </body>
</html>`;
}

export function buildUnifiedMarkdownBook(
  meta: BookMetadata,
  chapters: PublicationChapter[]
): string {
  const header = [
    `# ${meta.title}`,
    `_${meta.subtitle}_`,
    '',
    `Author: ${meta.author} | Version: ${meta.version} | ID: ${meta.identifier}`,
    '',
    meta.description,
    '',
    '---',
    '',
  ].join('\n');

  return (
    header +
    chapters
      .map((c, idx) => `## ${idx + 1}. ${c.title}\n_Source: ${c.sourceTag}_\n\n${c.markdown}`)
      .join('\n\n---\n\n')
  );
}
