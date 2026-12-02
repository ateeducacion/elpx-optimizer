import { describe, expect, it } from 'vitest';
import { cleanFileName, slugify } from '../../../src/core/refs/slug.js';

/** Clean file names: lower case letters (of any script), digits and hyphens, without copy markers or Latin accents. */

describe('slugify', () => {
  it.each([
    ['Foto Clase', 'foto-clase'],
    ['Canción del Ñandú', 'cancion-del-nandu'],
    ['Crème brûlée à la façon', 'creme-brulee-a-la-facon'],
    ['Straße', 'strasse'],
    ['Æsop Ærø', 'aesop-aero'],
    ['Øre ø', 'ore-o'],
    ['Łódź', 'lodz'],
    // Compatibility forms (ligatures, full-width letters) decompose to plain letters.
    ['ﬁnal Ｔema２', 'final-tema2'],
    ['  --Tema__1 . . final--  ', 'tema-1-final'],
    // Letters of other scripts stay (#92): lower-cased, accents of Greek and Cyrillic removed like Latin ones.
    ['照片', '照片'],
    ['κύτταρο', 'κυτταρο'],
    ['Фото Класс', 'фото-класс'],
    ['사진 1', '사진-1'],
    ['صورة الخلية', 'صورة-الخلية'],
    ['ガイド 2', 'ガイド-2'],
    ['Mapa de España – 地图', 'mapa-de-espana-地图'],
    ['!!!', ''],
    // Emoji leave no invisible variation selector or keycap mark behind.
    ['foto ❤️', 'foto'],
    ['❤️', ''],
    ['1️⃣ tema', '1-tema'],
    ['हिन्दी फ़ोटो', 'हिन्दी-फ़ोटो'],
    ['', ''],
  ])('%j → %j', (input, expected) => {
    expect(slugify(input)).toBe(expected);
  });
});

describe('cleanFileName', () => {
  it.each([
    // Copy markers, in Spanish, English, German and French, as prefixes or suffixes, repeated.
    ['Copia de Foto Clase (2).JPG', 'foto-clase.jpg'],
    ['Copy of report.PDF', 'report.pdf'],
    ['Kopie von Bild.png', 'bild.png'],
    ['copie de image.png', 'image.png'],
    ['foto - copia.jpg', 'foto.jpg'],
    ['foto — copia (2).jpg', 'foto.jpg'],
    ['foto copy 2.png', 'foto.png'],
    ['foto_copia(3).png', 'foto.png'],
    ['Foto [3].jpg', 'foto.jpg'],
    ['Copia de Copia de mapa (2) (3).png', 'mapa.png'],
    ['Tema 1 - Copy (4).docx', 'tema-1.docx'],
    // Only separate words are copy markers.
    ['fotocopia.jpg', 'fotocopia.jpg'],
    // Accents, spaces and case; the extension is lower-cased and kept.
    ['Año Nuevo.JPEG', 'ano-nuevo.jpeg'],
    ['archive.tar.gz', 'archive-tar.gz'],
    ['foto-clase.jpg', 'foto-clase.jpg'],
    // Extensions of known formats repeated before the real one are dropped; other dotted words stay.
    ['informe.pdf.pdf', 'informe.pdf'],
    ['Foto.JPG.pdf', 'foto.pdf'],
    ['Copia de mapa.png.PNG', 'mapa.png'],
    ['audio.WAV.mp3.mp3', 'audio.mp3'],
    ['foto.jpg .pdf', 'foto.pdf'],
    ['tema.1.pdf', 'tema-1.pdf'],
    ['informe.final.pdf', 'informe-final.pdf'],
    ['pdf.pdf', 'pdf.pdf'],
    ['.pdf.pdf', '.pdf.pdf'],
    // Repeated dots or spaces before the extension, and spaces around the name.
    ['foto..PDF', 'foto.pdf'],
    ['foto .jpg', 'foto.jpg'],
    ['  foto.jpg  ', 'foto.jpg'],
    // No extension: an extension has 1-8 letters or digits after the last dot.
    ['LEEME', 'leeme'],
    ['datos.extensionlarga', 'datos-extensionlarga'],
    ['foto.', 'foto'],
    ['.htaccess', 'htaccess'],
    // A name that is only a marker keeps its words; a name with nothing to clean it into stays as it is.
    ['Copia de (2).jpg', 'copia-de-2.jpg'],
    ['---', '---'],
    // Names in other scripts keep their meaning (#92).
    ['照片.jpg', '照片.jpg'],
    ['κύτταρο.PNG', 'κυτταρο.png'],
    ['Копия Фото (2).JPG', 'копия-фото.jpg'],
    ['Copia de 사진 (2).png', '사진.png'],
  ])('%j → %j', (input, expected) => {
    expect(cleanFileName(input)).toBe(expected);
  });

  it('is idempotent', () => {
    for (const name of [
      'Copia de Foto Clase (2).JPG',
      'Año Nuevo.JPEG',
      '照片.jpg',
      'κύτταρο.PNG',
      '사진 1.png',
      'ガイド.png',
      'archive.tar.gz',
      'LEEME',
      'Foto.JPG.pdf',
      'foto..PDF',
      '.pdf.pdf',
      '---',
    ]) {
      expect(cleanFileName(cleanFileName(name))).toBe(cleanFileName(name));
    }
  });
});
