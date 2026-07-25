/**
 * Rebuilds backend/src/corpus/csep/{lexicon,expressions}.json from CSEP_Paisa_v1.0.html.
 *
 * Re-run whenever the CSEP HTML is revised (v1.1+ per its own roadmap):
 *   npx tsx scripts/build-csep-corpus.ts
 *
 * Módulo 6 (conversations) is intentionally NOT extracted here — that content lives across
 * irregular .card/.dialog/.grid2 blocks and is hand-transcribed directly into
 * backend/src/corpus/csep/conversations.json instead.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import * as cheerio from 'cheerio';

const __dirname = dirname(fileURLToPath(import.meta.url));
const HTML_PATH = join(__dirname, '..', 'CSEP_Paisa_v1.0.html');
const OUT_DIR = join(__dirname, '..', 'src', 'corpus', 'csep');

interface LexiconEntry {
  id: string;
  headword: string;
  pos: string;
  def: string;
  example?: string;
  register: 'paisa' | 'nea';
  risk: number;
  ageRange?: string;
  estrato?: string;
  municipios?: string;
  origin?: string;
  vigencia?: string;
  context?: string;
  note?: string;
  sensitive: boolean;
  avoidWhen?: string;
}

interface ExpressionEntry {
  id: string;
  expression: string;
  meaning: string;
  variants?: string;
  typicalSituation: string;
  informality: 'baja' | 'media' | 'alta';
  synonyms?: string;
  risk: number;
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function informalityToRisk(informality: string): number {
  if (informality === 'alta') return 3;
  if (informality === 'media') return 2;
  return 1;
}

function extractLexicon($: cheerio.CheerioAPI): LexiconEntry[] {
  const entries: LexiconEntry[] = [];

  $('.term').each((_, el) => {
    const term = $(el);
    const headword = term.find('.headword').first().text().trim();
    if (!headword) return;

    const pos = term.find('.pos').first().text().trim();
    const def = term.find('.def').first().text().trim().replace(/\s+/g, ' ');
    const exampleText = term.find('.example').first().text().trim().replace(/\s+/g, ' ');

    const meta = term.find('.meta').first();
    const registerBadge = meta.find('.badge').first();
    const register = registerBadge.hasClass('b-nea') ? 'nea' : 'paisa';

    const riskSpan = meta.find('.risk').first();
    const riskMatch = riskSpan.attr('class')?.match(/risk-(\d)/);
    const risk = riskMatch ? Number(riskMatch[1]) : 1;

    const tags = meta
      .find('.tag')
      .map((__, tagEl) => $(tagEl).text().trim())
      .get();

    const warnHard = term
      .find('.warn.hard')
      .first()
      .text()
      .trim()
      .replace(/\s+/g, ' ')
      .replace(/^avoid_when\s*\(obligatorio,?\s*no genérico\):\s*/i, '');
    const avoidWhenTag = tags.find((tag) => tag.toLowerCase().startsWith('avoid_when:'));
    const avoidWhen = warnHard || (avoidWhenTag ? avoidWhenTag.replace(/^avoid_when:\s*/i, '') : undefined);
    const contextTag = tags.find((tag) => /^contexto:/i.test(tag));
    const context = contextTag ? contextTag.replace(/^contexto:\s*/i, '') : undefined;

    const sensitive = tags.some((tag) => tag === 'SENSITIVE_TERMS');

    const KNOWN_MUNICIPIOS = /medell[ií]n|bello|itag[uü][ií]|envigado|sabaneta|estrella|caldas|copacabana|girardota|barbosa|rionegro|ceja|marinilla|retiro|guarne|amva/i;

    const ageRange = tags.find((tag) => /^\d{1,3}-\d{1,3}$|^todas las edades$/i.test(tag));
    const estrato = tags.find((tag) => /^estrato/i.test(tag));
    const origin = tags.find((tag) => /^origen:/i.test(tag));
    const vigencia = tags.find((tag) => /vigente|popularidad/i.test(tag));
    const claimedTags = new Set([ageRange, estrato, origin, vigencia, avoidWhenTag, contextTag, 'SENSITIVE_TERMS']);
    const remainingTags = tags.filter((tag) => !claimedTags.has(tag));
    const municipios = remainingTags.find((tag) => KNOWN_MUNICIPIOS.test(tag));
    const note = remainingTags.find((tag) => tag !== municipios);

    entries.push({
      id: `lex_${slugify(headword)}`,
      headword,
      pos,
      def,
      example: exampleText || undefined,
      register,
      risk,
      ageRange: ageRange || undefined,
      estrato: estrato || undefined,
      municipios: municipios || undefined,
      origin: origin || undefined,
      vigencia: vigencia || undefined,
      context: context || undefined,
      note: note || undefined,
      sensitive,
      avoidWhen: avoidWhen || undefined,
    });
  });

  return entries;
}

function extractExpressions($: cheerio.CheerioAPI): ExpressionEntry[] {
  const entries: ExpressionEntry[] = [];

  const table = $('#mod5 table').first();
  table.find('tr').each((rowIndex, rowEl) => {
    if (rowIndex === 0) return; // header row

    const cells = $(rowEl)
      .find('td')
      .map((__, cellEl) => $(cellEl).text().trim().replace(/\s+/g, ' '))
      .get();

    if (cells.length < 6) return;

    const [expression, meaning, variants, typicalSituation, informalityRaw, synonyms] = cells;
    const informality = (['baja', 'media', 'alta'].includes(informalityRaw) ? informalityRaw : 'media') as
      | 'baja'
      | 'media'
      | 'alta';

    entries.push({
      id: `expr_${slugify(expression)}`,
      expression,
      meaning,
      variants: variants && variants !== '—' ? variants : undefined,
      typicalSituation,
      informality,
      synonyms: synonyms && synonyms !== '—' ? synonyms : undefined,
      risk: informalityToRisk(informality),
    });
  });

  return entries;
}

function main() {
  const html = readFileSync(HTML_PATH, 'utf-8');
  const $ = cheerio.load(html);

  const lexicon = extractLexicon($);
  const expressions = extractExpressions($);

  if (lexicon.length === 0) throw new Error('No lexicon entries extracted — check CSEP HTML structure.');
  if (expressions.length === 0) throw new Error('No expression entries extracted — check CSEP HTML structure.');

  writeFileSync(join(OUT_DIR, 'lexicon.json'), `${JSON.stringify(lexicon, null, 2)}\n`, 'utf-8');
  writeFileSync(join(OUT_DIR, 'expressions.json'), `${JSON.stringify(expressions, null, 2)}\n`, 'utf-8');

  console.log(`Extracted ${lexicon.length} lexicon entries and ${expressions.length} expressions.`);
}

main();
