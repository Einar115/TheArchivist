import { humanize, parseDocumentFilename } from './document-filename';

describe('parseDocumentFilename', () => {
  const context = { universes: ['Sabotage Studio Universe', 'The Legend of Zelda'], languages: ['es', 'en'] };
  const parse = (filename: string) => parseDocumentFilename(filename, context);

  it('reads the universe, title, type, canonicity and language from the name', () => {
    expect(parse('SabotageStudioUniverse_TheMessenger(Game)_wiki_canon_en.pdf')).toEqual({
      universe: 'Sabotage Studio Universe',
      title: 'The Messenger (Game)',
      documentType: 'WIKI',
      canonicity: 'CANON',
      lang: 'en',
    });
  });

  // Otherwise "The Legend Of Zelda" and "The Legend of Zelda" would be two universes for the chat filter.
  it('takes the spelling of an existing universe that differs only in spacing or case', () => {
    expect(parse('TheLegendOfZelda_Hyrule_wiki_canon_es.md')?.universe).toBe('The Legend of Zelda');
    expect(parse('thelegendofzelda_Hyrule_wiki_canon_es.md')?.universe).toBe('The Legend of Zelda');
    expect(parse('LegendOfZelda_Hyrule_wiki_canon_es.md')?.universe).toBe('Legend Of Zelda');
  });

  it('keeps a new universe as written in the name', () => {
    expect(parse('HollowKnight_Hallownest_analysis_speculation_es.txt')?.universe).toBe('Hollow Knight');
  });

  it('accepts two-word values with a hyphen, an underscore or in one word, in any case', () => {
    for (const name of ['Zelda_Ganon_official-guide_semi-canon_ES.pdf', 'Zelda_Ganon_official_guide_semi_canon_es.pdf', 'Zelda_Ganon_OfficialGuide_SemiCanon_es.pdf']) {
      expect(parse(name)).toMatchObject({ title: 'Ganon', documentType: 'OFFICIAL_GUIDE', canonicity: 'SEMI_CANON', lang: 'es' });
    }
  });

  it('joins a title written with several segments', () => {
    expect(parse('Zelda_Breath_of_the_Wild_transcript_non-canon_en.txt')?.title).toBe('Breath of the Wild');
  });

  it('ignores names that do not follow the pattern', () => {
    expect(parse('cronicas-de-hyrule.pdf')).toBeNull();
    expect(parse('Zelda_wiki_canon_en.pdf')).toBeNull(); // no title
    expect(parse('Zelda_Hyrule_blog_canon_en.pdf')).toBeNull(); // unknown type
    expect(parse('Zelda_Hyrule_wiki_mostly_en.pdf')).toBeNull(); // unknown canonicity
    expect(parse('Zelda_Hyrule_wiki_canon_xx.pdf')).toBeNull(); // language the form does not offer
    expect(parse('Zelda__wiki_canon_en.pdf')).toBeNull(); // empty segment
  });
});

describe('humanize', () => {
  it('splits CamelCase, acronyms, numbers and parentheses into words', () => {
    expect(humanize('SabotageStudioUniverse')).toBe('Sabotage Studio Universe');
    expect(humanize('TheMessenger(Game)')).toBe('The Messenger (Game)');
    expect(humanize('OcarinaOfTimeHDRemaster')).toBe('Ocarina Of Time HD Remaster');
    expect(humanize('Witcher3')).toBe('Witcher 3');
  });

  it('leaves names that already have spaces alone', () => {
    expect(humanize('The Legend of Zelda')).toBe('The Legend of Zelda');
  });
});
