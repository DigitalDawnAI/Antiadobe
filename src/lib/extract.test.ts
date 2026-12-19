import { describe, expect, test } from 'vitest';
import JSZip from 'jszip';
import { extractFile } from './extract';

/** Build a minimal but valid .docx with the given paragraphs. */
async function makeDocx(paragraphs: string[]): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
  );
  zip.file(
    '_rels/.rels',
    '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
  );
  const body = paragraphs.map((p) => `<w:p><w:r><w:t xml:space="preserve">${p}</w:t></w:r></w:p>`).join('');
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`,
  );
  return zip.generateAsync({ type: 'uint8array' });
}

describe('extractFile', () => {
  test('reads UTF-8 .txt and strips the BOM', async () => {
    const file = new File(['\uFEFFCafé notes\r\nline two'], 'My Notes.txt', { type: 'text/plain' });
    const out = await extractFile(file);
    expect(out).toEqual({ title: 'My Notes', text: 'Café notes\nline two', source: 'txt', fileName: 'My Notes.txt' });
  });

  test('reads .docx paragraphs', async () => {
    const bytes = await makeDocx(['First paragraph.', 'Second paragraph.']);
    const out = await extractFile(new File([bytes as BlobPart], 'Essay.docx'));
    expect(out.source).toBe('docx');
    expect(out.title).toBe('Essay');
    expect(out.text).toContain('First paragraph.');
    expect(out.text).toContain('Second paragraph.');
    expect(out.text.indexOf('First')).toBeLessThan(out.text.indexOf('Second'));
  });

  test('rejects empty, corrupt, .doc and other files with clear messages', async () => {
    await expect(extractFile(new File(['  \n '], 'blank.txt'))).rejects.toThrow('blank.txt is empty.');
    await expect(extractFile(new File(['not a zip'], 'bad.docx'))).rejects.toThrow(/could not be read/);
    await expect(extractFile(new File(['x'], 'old.doc'))).rejects.toThrow(/Save it as .docx/);
    await expect(extractFile(new File(['x'], 'pic.png'))).rejects.toThrow(/only .txt and .docx/);
  });
});
