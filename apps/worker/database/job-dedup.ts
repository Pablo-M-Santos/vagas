/**
 * Dedup entre fontes (LinkedIn x InHire).
 *
 * A mesma vaga costuma ser publicada nas duas plataformas com o mesmo
 * título, mas com o nome da empresa grafado de formas diferentes
 * (ex.: "Alura" no LinkedIn e "FIAP/Alura/PM3" no InHire). O dedup por
 * `platform + externalJobId` não pega esse caso, então comparamos título
 * normalizado idêntico + empresa compatível entre plataformas distintas.
 *
 * As regras são conservadoras para evitar falso positivo (descartar vaga
 * legítima é pior do que deixar uma duplicada passar):
 * - título precisa ter pelo menos 3 palavras significativas;
 * - empresa precisa compartilhar um token significativo (>= 4 letras,
 *   fora termos genéricos) ou ter o nome compacto idêntico/contido.
 */

export interface DedupCandidate {
  platform: string;
  title: string;
  company: string;
}

const TITLE_STOPWORDS = new Set([
  "a", "o", "as", "os", "de", "da", "do", "das", "dos", "e", "em",
  "para", "com", "por", "no", "na", "nos", "nas", "ao", "aos",
]);

/** Termos que não identificam uma empresa sozinhos. */
const GENERIC_COMPANY_TOKENS = new Set([
  "tecnologia", "tech", "digital", "solutions", "solucoes", "software",
  "sistemas", "brasil", "brazil", "group", "grupo", "consultoria",
  "consulting", "servicos", "sa", "ltda", "me", "eireli", "inc",
  "holding", "company", "labs", "lab", "data", "dados",
]);

/** Minúsculas, sem acento, pontuação vira espaço, espaços colapsados. */
export function normalizeText(value: string): string {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/** Nome sem nenhum separador: "FIAP/Alura/PM3" -> "fiapalurapm3". */
export function compactText(value: string): string {
  return normalizeText(value).replace(/ /g, "");
}

/** Palavras do título que carregam significado (sem stopwords). */
export function significantTitleWords(title: string): string[] {
  return normalizeText(title)
    .split(" ")
    .filter((word) => word.length >= 2 && !TITLE_STOPWORDS.has(word));
}

/** Tokens da empresa que identificam a marca (>= 4 letras, não genéricos). */
export function significantCompanyTokens(company: string): string[] {
  return normalizeText(company)
    .split(" ")
    .filter((token) => token.length >= 4 && !GENERIC_COMPANY_TOKENS.has(token));
}

/**
 * As duas grafias podem ser a mesma empresa?
 * - nome compacto idêntico (cobre siglas curtas, ex.: "CI&T" = "cit");
 * - token significativo em comum ("Alura" x "FIAP/Alura/PM3");
 * - um nome compacto contido no outro, com o menor tendo >= 5 letras
 *   ("contabilizei" em "contabilizeicom").
 */
export function companiesCompatible(a: string, b: string): boolean {
  const compactA = compactText(a);
  const compactB = compactText(b);
  if (!compactA || !compactB) return false;
  if (compactA === compactB) return compactA.length >= 3;

  const tokensB = new Set(significantCompanyTokens(b));
  if (significantCompanyTokens(a).some((token) => tokensB.has(token))) {
    return true;
  }

  const [shorter, longer] =
    compactA.length <= compactB.length ? [compactA, compactB] : [compactB, compactA];
  return shorter.length >= 5 && longer.includes(shorter);
}

/**
 * `candidate` é a mesma vaga que `existing`, vinda de outra plataforma?
 * Título normalizado idêntico (com >= 3 palavras significativas) e
 * empresa compatível. Mesma plataforma não entra aqui: esse dedup já é
 * feito por `platform + externalJobId`.
 */
export function isCrossSourceDuplicate(
  candidate: DedupCandidate,
  existing: DedupCandidate,
): boolean {
  if (candidate.platform === existing.platform) return false;
  if (significantTitleWords(candidate.title).length < 3) return false;
  if (normalizeText(candidate.title) !== normalizeText(existing.title)) {
    return false;
  }
  return companiesCompatible(candidate.company, existing.company);
}
