import { useRef, useState } from 'react';
import { Sheet } from './Sheet';
import { ACCEPT, extractFile } from '../lib/extract';
import { addItem } from '../lib/library';
import { MAX_ITEM_CHARS } from '../lib/text';

export function AddSheet({ onClose }: { onClose: () => void }) {
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [notice, setNotice] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);

  async function addPasted() {
    setBusy(true);
    setErrors([]);
    try {
      await addItem({ text, title, source: 'paste' });
      onClose();
    } catch (err) {
      setErrors([(err as Error).message]);
    } finally {
      setBusy(false);
    }
  }

  async function addFiles(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    setErrors([]);
    setNotice('');
    const problems: string[] = [];
    let added = 0;
    for (const file of Array.from(files)) {
      try {
        const x = await extractFile(file);
        await addItem({ text: x.text, title: x.title, source: x.source, fileName: x.fileName });
        added++;
      } catch (err) {
        problems.push((err as Error).message);
      }
    }
    setBusy(false);
    if (fileInput.current) fileInput.current.value = '';
    if (!problems.length) {
      onClose();
      return;
    }
    setErrors(problems);
    if (added) setNotice(`Added ${added} file${added === 1 ? '' : 's'}.`);
  }

  async function pasteFromClipboard() {
    try {
      const clip = await navigator.clipboard.readText();
      if (clip) setText((t) => (t ? `${t}\n\n${clip}` : clip));
    } catch {
      setErrors(['Clipboard is not available. Long-press in the box and choose Paste.']);
    }
  }

  const over = text.length > MAX_ITEM_CHARS;

  return (
    <Sheet title="Add to queue" onClose={onClose}>
      <div className="add">
        <button className="secondary wide" disabled={busy} onClick={() => fileInput.current?.click()}>
          Upload .txt or .docx files
        </button>
        <input ref={fileInput} type="file" accept={ACCEPT} multiple hidden onChange={(e) => void addFiles(e.target.files)} />

        <div className="divider">or paste text</div>

        <label htmlFor="add-title">Title (optional)</label>
        <input id="add-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Uses the first line if blank" />

        <div className="label-row">
          <label htmlFor="add-text">Text</label>
          <button className="link-btn" onClick={() => void pasteFromClipboard()}>
            Paste
          </button>
        </div>
        <textarea id="add-text" value={text} onChange={(e) => setText(e.target.value)} rows={10} placeholder="Paste an article here" />
        <p className={`small ${over ? 'error' : 'muted'}`}>
          {text.length.toLocaleString()} characters{over ? ` (limit ${MAX_ITEM_CHARS.toLocaleString()})` : ''}
        </p>

        {notice && <p className="ok-text">{notice}</p>}
        {errors.map((e) => (
          <p key={e} className="error">
            {e}
          </p>
        ))}

        <button className="primary wide" disabled={busy || !text.trim() || over} onClick={() => void addPasted()}>
          {busy ? 'Adding…' : 'Add to queue'}
        </button>
      </div>
    </Sheet>
  );
}
