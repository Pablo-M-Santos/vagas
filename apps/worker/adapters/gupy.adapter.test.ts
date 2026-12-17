import {
  GupyAdapter,
  cleanCompanyName,
  mapGupyJobToNormalizedJob,
  parseGupyDate,
  stripHtml,
} from "./gupy.adapter";

let failures = 0;
function check(name: string, actual: unknown, expected: unknown) {
  if (actual === expected) {
    console.log(`ok - ${name}`);
  } else {
    failures++;
    console.error(`FALHOU - ${name}: esperado ${String(expected)}, veio ${String(actual)}`);
  }
}

// Payload realista (formato observado no portal em 17/12/2026).
const sample = {
  id: 13044297,
  name: "Desenvolvedor Full Stack Java/React",
  careerPageName: "VENHA SER #SANGUELARANJA 🧡🚀",
  description:
    "<p>Buscamos pessoa desenvolvedora&nbsp;plena com experiência em Java &amp; React.</p>",
  workplaceType: "remote",
  type: "vacancy_legal_entity",
  city: "",
  state: "",
  publishedDate: "2026-12-16T21:48:14.326Z",
  applicationDeadline: "1970-01-01T00:00:00.000Z",
  jobUrl: "https://fcamara.gupy.io/job/eyJqb2JJZCI6MTMwNDQyOTcifQ==?jobBoardSource=gupy_portal",
  disabilities: true,
};

const mapped = mapGupyJobToNormalizedJob(sample);
check("mapeia vaga válida", mapped !== null, true);
check("plataforma GUPY", mapped?.platform, "GUPY");
check("externalJobId é o id da Gupy", mapped?.externalJobId, "13044297");
check("campanha vira empresa do subdomínio", mapped?.company, "Fcamara");
check("local remoto padrão BR", mapped?.location, "BR (Remoto)");
check(
  "postedAt da publishedDate",
  mapped?.postedAt?.toISOString(),
  "2026-12-16T21:48:14.326Z",
);
check(
  "descrição sem HTML/entidades",
  mapped?.description,
  "Buscamos pessoa desenvolvedora plena com experiência em Java & React.",
);

check(
  "nome de empresa normal é preservado",
  cleanCompanyName("Akross Tecnologia", "https://akross.gupy.io/job/x"),
  "Akross Tecnologia",
);
check(
  "emoji/hashtag saem do nome normal",
  cleanCompanyName("Join 🚀 #vemserjoin", "https://join.gupy.io/job/x"),
  "Join",
);
check(
  "campanha sem subdomínio não inventa empresa",
  cleanCompanyName("Trabalhe conosco", "https://example.com/vaga"),
  "Trabalhe conosco",
);
check("deadline 1970 vira null", parseGupyDate(sample.applicationDeadline), null);
check("data inválida vira null", parseGupyDate("não é data"), null);
check("stripHtml remove tags", stripHtml("<p>Olá <b>mundo</b></p>"), "Olá mundo");

check(
  "vaga não remota é descartada",
  mapGupyJobToNormalizedJob({ ...sample, workplaceType: "hybrid" }),
  null,
);
check(
  "vaga sem id é descartada",
  mapGupyJobToNormalizedJob({ ...sample, id: undefined }),
  null,
);
check(
  "cidade/UF entram no local quando existem",
  mapGupyJobToNormalizedJob({ ...sample, city: "Fortaleza", state: "CE" })
    ?.location,
  "Fortaleza - CE (Remoto)",
);

async function main() {
  // Coleta com fetch falso: dedup entre termos + aborto em 429 sem retry.
  let calls = 0;
  const adapter = new GupyAdapter({
    logger: () => undefined,
    fetchFn: async () => {
      calls++;
      if (calls === 1) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ data: [sample, { ...sample, id: 2 }] }),
        };
      }
      return { ok: false, status: 429, json: async () => ({}) };
    },
  });
  const jobs = await adapter.fetchJobs({ keywords: [] });
  check("coleta para no 429 sem insistir", calls, 2);
  check("vagas coletadas antes do aborto são mantidas", jobs.length, 2);
  check("stats registram aborto", adapter.lastRun?.aborted, true);

  if (failures > 0) {
    console.error(`${failures} teste(s) do adapter Gupy falharam`);
    process.exit(1);
  }
  console.log("Todos os testes do adapter Gupy passaram");
}

main();
