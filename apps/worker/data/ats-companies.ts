/**
 * Empresas BR/LATAM com board público em ATS global (Greenhouse/Ashby).
 *
 * Validação ao vivo em 17/12/2026 (somente leitura, sem auth):
 * - Greenhouse: inter (84), c6bank (172), quintoandar (87), gympass (74,
 *   é o board do Wellhub), ebanx (46), vtex (31). ifood/wellhub/creditas
 *   responderam 404 e nubank veio vazio no Greenhouse.
 * - Ashby: nubank (91). Os demais slugs BR testados responderam 404.
 *
 * Para adicionar uma empresa: confirme que o board responde 200 com vagas
 * e inclua provider + token + nome de exibição aqui. O adapter faz 1
 * requisição por empresa/rodada.
 */

export type AtsProvider = "GREENHOUSE" | "ASHBY";

export interface AtsCompany {
  provider: AtsProvider;
  /** Token do board (Greenhouse) ou nome do job board (Ashby). */
  token: string;
  /** Nome exibido no catálogo/Telegram (não o token cru). */
  displayName: string;
}

export const ATS_COMPANIES: AtsCompany[] = [
  { provider: "GREENHOUSE", token: "inter", displayName: "Inter" },
  { provider: "GREENHOUSE", token: "c6bank", displayName: "C6 Bank" },
  { provider: "GREENHOUSE", token: "quintoandar", displayName: "QuintoAndar" },
  { provider: "GREENHOUSE", token: "gympass", displayName: "Wellhub" },
  { provider: "GREENHOUSE", token: "ebanx", displayName: "EBANX" },
  { provider: "GREENHOUSE", token: "vtex", displayName: "VTEX" },
  { provider: "ASHBY", token: "nubank", displayName: "Nubank" },
];
