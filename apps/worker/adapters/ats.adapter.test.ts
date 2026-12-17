import {
  isDevCandidateTitle,
  isRemoteBrazilScope,
  mapAshbyJob,
  mapGreenhouseJob,
} from "./ats.adapter";
import { ATS_COMPANIES } from "../data/ats-companies";

let failures = 0;
function check(name: string, actual: unknown, expected: unknown) {
  if (actual === expected) {
    console.log(`ok - ${name}`);
  } else {
    failures++;
    console.error(`FALHOU - ${name}: esperado ${String(expected)}, veio ${String(actual)}`);
  }
}

const gympass = ATS_COMPANIES.find((c) => c.token === "gympass")!;
const nubank = ATS_COMPANIES.find((c) => c.token === "nubank")!;

// Recorte remoto/Brasil (locais reais observados em 17/12/2026).
check("Brazil (Remote) passa", isRemoteBrazilScope("Brazil (Remote)"), true);
check("Remote genérico passa", isRemoteBrazilScope("Remote"), true);
check("LATAM remoto passa", isRemoteBrazilScope("Remote - LATAM"), true);
check("cidade sem remoto não passa", isRemoteBrazilScope("São Paulo, Brazil"), false);
check("remoto de outro país não passa", isRemoteBrazilScope("US (Remote)"), false);
check("remoto Espanha não passa", isRemoteBrazilScope("Spain (Remote)"), false);
check("local vazio não passa", isRemoteBrazilScope(""), false);

// Greenhouse: mapeamento + nome de exibição (gympass é o Wellhub).
const gh = mapGreenhouseJob(
  {
    id: 123,
    title: "Mid-level Backend Software Engineer",
    absolute_url: "https://job-boards.greenhouse.io/gympass/jobs/123",
    first_published: "2026-12-15T12:00:00-03:00",
    location: { name: "Brazil (Remote)" },
  },
  gympass,
);
check("greenhouse mapeia vaga remota BR", gh !== null, true);
check("plataforma GREENHOUSE", gh?.platform, "GREENHOUSE");
check("empresa é nome de exibição", gh?.company, "Wellhub");
check("externalJobId com token", gh?.externalJobId, "gympass:123");
check(
  "greenhouse híbrido/cidade descartado",
  mapGreenhouseJob(
    {
      id: 124,
      title: "Desenvolvedor Pleno",
      absolute_url: "https://example.com/124",
      location: { name: "São Paulo, Brazil" },
    },
    gympass,
  ),
  null,
);

// Ashby: isRemote true em Hybrid não pode passar (caso Nubank real).
const ashbyBase = {
  id: "abc",
  title: "Associate Software Engineer",
  location: "Remote - Brazil",
  publishedAt: "2026-12-16T12:00:00.000Z",
  jobUrl: "https://jobs.ashbyhq.com/nubank/abc",
  descriptionPlain: "Entry-level software engineer role.",
};
const ashby = mapAshbyJob({ ...ashbyBase, workplaceType: "Remote", isRemote: true }, nubank);
check("ashby remoto mapeia", ashby !== null, true);
check("plataforma ASHBY", ashby?.platform, "ASHBY");
check("descrição plain preservada", ashby?.description, "Entry-level software engineer role.");
check(
  "ashby híbrido com isRemote=true descartado",
  mapAshbyJob({ ...ashbyBase, workplaceType: "Hybrid", isRemote: true }, nubank),
  null,
);

// Pré-filtro de título para buscar descrição no Greenhouse.
check("mid-level dev é candidata", isDevCandidateTitle("Mid-level Backend Software Engineer"), true);
check("associate dev é candidata", isDevCandidateTitle("Associate Software Engineer"), true);
check("sênior não é candidata", isDevCandidateTitle("Senior Backend Software Engineer"), false);
check("vendas não é candidata", isDevCandidateTitle("Client Sales Account Executive"), false);

if (failures > 0) {
  console.error(`${failures} teste(s) falharam`);
  process.exit(1);
}
console.log("Todos os testes do adapter ATS passaram");
