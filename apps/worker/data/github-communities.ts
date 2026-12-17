/**
 * Comunidades brasileiras de vagas no GitHub coletadas pelo DevScout.
 *
 * Validação ao vivo em 17/12/2026: backend-br, frontendbr e pydevbr têm
 * template/labels de nível e modelo; soujava entra com anti-spam (série
 * "Confidencial via Sylision" é reduzida a no máximo 1 por coleta).
 * react-brasil/vagas ficou fora: rendimento recente ~0 e labels com emoji
 * fora da normalização atual. python-brasil/vagas não existe — o repo
 * vivo é pydevbr/vagas.
 */
export interface GithubCommunity {
  owner: string;
  repo: string;
  /** Nome de exibição (fallback de empresa quando o título não traz). */
  displayName: string;
}

export const GITHUB_COMMUNITIES: GithubCommunity[] = [
  { owner: "backend-br", repo: "vagas", displayName: "backend-br" },
  { owner: "frontendbr", repo: "vagas", displayName: "frontendbr" },
  { owner: "pydevbr", repo: "vagas", displayName: "pydevbr" },
  { owner: "soujava", repo: "vagas-java", displayName: "soujava" },
];
