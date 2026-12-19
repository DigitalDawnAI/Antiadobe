// Turn uploaded files into plain text, entirely on the device (spec §4.2).
import { normalize } from './text';

export type Source = 'paste' | 'txt' | 'docx';
export interface Extracted {
  title: string;
  text: string;
  source: Exclude<Source, 'paste'>;
  fileName: string;
}

export const ACCEPT = '.txt,.docx,text/plain,application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export async function extractFile(file: File): Promise<Extracted> {
  const name = file.name || 'file';
  const lower = name.toLowerCase();
  const title = name.replace(/\.[^.]+$/, '') || 'Untitled';
  let text: string;
  let source: Extracted['source'];

  if (lower.endsWith('.txt') || (!lower.includes('.') && file.type === 'text/plain')) {
    source = 'txt';
    text = normalize(new TextDecoder('utf-8').decode(await file.arrayBuffer()));
  } else if (lower.endsWith('.docx')) {
    source = 'docx';
    // mammoth is large; load it only when a .docx is actually opened.
    const mammoth = (await import('mammoth')).default;
    try {
      const bytes = await file.arrayBuffer();
      // The browser build reads `arrayBuffer`; the Node build (used in tests) reads `buffer`.
      const input = { arrayBuffer: bytes, buffer: bytes } as unknown as { arrayBuffer: ArrayBuffer };
      const result = await mammoth.extractRawText(input);
      text = normalize(result.value);
    } catch {
      throw new Error(`${name} could not be read. Is it a valid Word document?`);
    }
  } else if (lower.endsWith('.doc')) {
    throw new Error(`${name}: old .doc files aren't supported. Save it as .docx and try again.`);
  } else {
    throw new Error(`${name}: only .txt and .docx files are supported.`);
  }

  if (!text.trim()) throw new Error(`${name} is empty.`);
  return { title, text, source, fileName: name };
}
