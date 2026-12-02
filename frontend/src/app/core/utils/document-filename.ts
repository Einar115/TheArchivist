import { Canonicity, DocumentType } from '../models/documents.model';

/**
 * Metadata read from a file named after the optional pattern Universe_Title_type_canonicity_lang, for example
 * SabotageStudioUniverse_TheMessenger(Game)_wiki_canon_en.pdf. The upload dialog uses it to fill the form, which the
 * user still reviews: the name is a shortcut, never a requirement, and the file keeps its original name.
 */
export interface FilenameMetadata {
  universe: string;
  title: string;
  documentType: DocumentType;
  canonicity: Canonicity;
  lang: string;
}

export interface FilenameContext {
  // Existing universes: a name that differs only in spacing or case takes their spelling, so filters keep working.
  universes: readonly string[];
  // ISO 639-1 codes the form offers.
  languages: readonly string[];
}

// Keys are normalized (lowercase, letters and digits only), so "official-guide", "official_guide" and
// "OfficialGuide" all match.
const DOCUMENT_TYPES: Record<string, DocumentType> = {
  officialguide: 'OFFICIAL_GUIDE',
  guide: 'OFFICIAL_GUIDE',
  wiki: 'WIKI',
  transcript: 'TRANSCRIPT',
  artbook: 'ARTBOOK',
  analysis: 'ANALYSIS',
  other: 'OTHER',
};

const CANONICITIES: Record<string, Canonicity> = {
  canon: 'CANON',
  semicanon: 'SEMI_CANON',
  noncanon: 'NON_CANON',
  speculation: 'SPECULATION',
};

/** Returns the metadata in the file name, or null when the name does not follow the pattern. */
export function parseDocumentFilename(filename: string, context: FilenameContext): FilenameMetadata | null {
  const parts = filename.replace(/\.[^.]+$/, '').split('_');
  if (parts.some(part => !part.trim())) return null;

  // Read from the end, where the fixed vocabulary is: whatever is left before it is the universe and the title.
  const lang = parts.pop()!.toLowerCase();
  if (!context.languages.includes(lang)) return null;
  const canonicity = takeFromEnd(parts, CANONICITIES);
  const documentType = takeFromEnd(parts, DOCUMENT_TYPES);
  if (!canonicity || !documentType || parts.length < 2) return null;

  const [universe, ...title] = parts;
  return {
    universe: matchUniverse(humanize(universe), context.universes),
    title: humanize(title.join(' ')),
    documentType,
    canonicity,
    lang,
  };
}

/** "TheMessenger(Game)" → "The Messenger (Game)", "HDRemaster" → "HD Remaster", "Witcher3" → "Witcher 3". */
export function humanize(text: string): string {
  return text
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/([a-zA-Z])(\d)/g, '$1 $2')
    .replace(/(\S)\(/g, '$1 (')
    .replace(/\s+/g, ' ')
    .trim();
}

// Tries the last two segments first, so a value written with an underscore (semi_canon) matches as well.
function takeFromEnd<T>(parts: string[], values: Record<string, T>): T | undefined {
  for (const count of [2, 1]) {
    if (parts.length <= count) continue;
    const value = values[normalize(parts.slice(-count).join(''))];
    if (value) {
      parts.splice(-count);
      return value;
    }
  }
  return undefined;
}

function matchUniverse(name: string, universes: readonly string[]): string {
  return universes.find(universe => normalize(universe) === normalize(name)) ?? name;
}

function normalize(text: string): string {
  return text.toLowerCase().replace(/[^a-z\d]/g, '');
}
