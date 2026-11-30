/** The last picker's input, removed when the next one opens: a cancelled picker sends nothing. */
let open: HTMLInputElement | null = null;

/**
 * Ask for pictures with the system's picker (on iOS: the photo library, the camera or Files), then hand them to
 * `take`. Must run while the page has a user gesture, or the browser shows no picker.
 */
export function pickPictures(take: (files: File[]) => void): void {
  open?.remove();
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*';
  input.multiple = true;
  input.hidden = true;
  open = input;
  input.addEventListener(
    'change',
    () => {
      const files = [...(input.files ?? [])];
      input.remove();
      if (open === input) open = null;
      if (files.length > 0) take(files);
    },
    { once: true },
  );
  document.body.append(input);
  input.click();
}
