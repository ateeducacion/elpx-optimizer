/**
 * Clean file names, in the spirit of WordPress's sanitize_title: lower case,
 * no accents, and only letters, digits and hyphens, keeping the extension.
 * Letters of every script are kept (照片, κυτταρο, фото), so a course written in
 * another language keeps meaningful names (#92).
 * Markers left by copying files are removed first ("Copia de …", "… - copia",
 * "… copy 2", "… (2)"), so "Copia de Foto Clase (2).JPG" becomes
 * "foto-clase.jpg". Extensions of known formats repeated before the real one
 * ("informe.pdf.pdf", "foto.JPG.pdf") are dropped as well.
 */

/** Prefixes and suffixes that operating systems add to copies (Spanish and English, Windows and macOS). */
const COPY_PREFIX = /^(?:copia\s+de|copy\s+of|kopie\s+von|copie\s+de)\s+/i;
const COPY_SUFFIX = /(?:\s*[-–—_]\s*|\s+)(?:copia|copy|kopie|copie)(?:\s*\(?\d+\)?)?$/i;
const NUMBER_SUFFIX = /\s*[([]\d+[)\]]$/;
/**
 * Extensions of known formats left inside a name ("foto.jpg.pdf"). Only these are dropped, so
 * "tema.1.pdf" or "informe.final.pdf" keep their words.
 */
const INNER_EXTENSION =
  /(?:\s*\.+\s*(?:pdf|jpe?g|png|gif|webp|svg|bmp|tiff?|heic|mp3|mp4|m4a|m4v|wav|aiff?|flac|ogg|oga|ogv|opus|webm|mov|avi|docx?|xlsx?|pptx?|odt|ods|odp|rtf|txt|html?|zip))+$/i;

/** Splits a file name into base and extension (an extension has 1–8 letters or digits; repeated dots before it are one separator). */
function splitExtension(name: string): { base: string; ext: string } {
  const m = /^(.*?[^.\s])\s*\.+([A-Za-z0-9]{1,8})$/.exec(name.trim());
  return m ? { base: m[1]!.replace(INNER_EXTENSION, ''), ext: m[2]!.toLowerCase() } : { base: name, ext: '' };
}

/** Removes copy markers, repeatedly ("Copia de Copia de x (2) (3)"). */
function stripCopyMarkers(base: string): string {
  let out = base.trim();
  for (;;) {
    const next = out.replace(COPY_PREFIX, '').replace(COPY_SUFFIX, '').replace(NUMBER_SUFFIX, '').trim();
    if (next === out) return out;
    out = next;
  }
}

/**
 * Turns text into a slug: lower-case letters of any script, digits and single hyphens. Accents of
 * Latin, Greek and Cyrillic letters (combining diacritics U+0300–U+036F) are removed; other marks
 * (Devanagari vowel signs, Japanese dakuten…) belong to their letters and stay, recomposed by NFC.
 */
export function slugify(text: string): string {
  return (
    text
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/ß/g, 'ss')
      .replace(/[æÆ]/g, 'ae')
      .replace(/[øØ]/g, 'o')
      .replace(/[łŁ]/g, 'l')
      .toLowerCase()
      // Variation selectors and enclosing marks (emoji, keycaps) belong to no letter, and a mark with no
      // letter or digit to sit on would be left as an invisible name (a heart emoji alone gave U+FE0F).
      .replace(/[\p{Variation_Selector}\p{Me}]/gu, '')
      .replace(/(^|[^\p{L}\p{N}\p{M}])\p{M}+/gu, '$1')
      .replace(/[^\p{L}\p{N}\p{M}]+/gu, '-')
      .replace(/^-+|-+$/g, '')
      .normalize('NFC')
  );
}

/** The clean version of a file name (only the name: folders are not touched). A name with nothing to clean it into stays as it is. */
export function cleanFileName(name: string): string {
  const { base, ext } = splitExtension(name);
  const slug = slugify(stripCopyMarkers(base)) || slugify(base);
  if (!slug) return name;
  return ext ? `${slug}.${ext}` : slug;
}
