// Download helper: blob + object URL, revoked after the click settles.
export function download(filename: string, mime: string, data: string | Uint8Array): void {
  const blob =
    data instanceof Uint8Array
      ? new Blob([data.slice().buffer as ArrayBuffer], { type: mime })
      : new Blob([data], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

/**
 * Clipboard write with an execCommand fallback: side panels can lose focus,
 * in which case the async clipboard API rejects. Returns the copied length.
 */
export async function copyToClipboard(text: string): Promise<number> {
  try {
    await navigator.clipboard.writeText(text);
    return text.length;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    // 4.2: this is the deprecated fallback path — surface it in the console so
    // a rising fallback rate (lost panel focus, future API removal) is visible.
    console.info('[distill] clipboard: async clipboard API unavailable, used execCommand fallback');
    if (!ok) throw new Error('Clipboard write failed.');
    return text.length;
  }
}
