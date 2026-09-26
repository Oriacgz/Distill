import { describe, expect, it, vi, beforeEach } from 'vitest';

import { copyToClipboard } from '../src/panel/download.ts';

describe('Phase A: clipboard copy helper', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('writes via the async clipboard API when available', async () => {
    const writeText = vi.fn<(t: string) => Promise<void>>().mockResolvedValue(undefined);
    vi.spyOn(navigator, 'clipboard', 'get').mockReturnValue({ writeText } as unknown as Clipboard);
    const n = await copyToClipboard('hello world');
    expect(n).toBe(11);
    expect(writeText).toHaveBeenCalledWith('hello world');
  });

  it('falls back to execCommand when the clipboard API rejects', async () => {
    vi.spyOn(navigator, 'clipboard', 'get').mockReturnValue({
      writeText: vi.fn().mockRejectedValue(new Error('not focused')),
    } as unknown as Clipboard);
    const exec = vi.fn().mockReturnValue(true);
    document.execCommand = exec as unknown as typeof document.execCommand;
    const n = await copyToClipboard('fallback text');
    expect(n).toBe(13);
    expect(exec).toHaveBeenCalledWith('copy');
  });

  it('throws when every strategy fails', async () => {
    vi.spyOn(navigator, 'clipboard', 'get').mockReturnValue({
      writeText: vi.fn().mockRejectedValue(new Error('no')),
    } as unknown as Clipboard);
    document.execCommand = vi.fn().mockReturnValue(false) as unknown as typeof document.execCommand;
    await expect(copyToClipboard('x')).rejects.toThrow('Clipboard write failed.');
  });
});
