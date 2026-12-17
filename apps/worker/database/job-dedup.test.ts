import {
  companiesCompatible,
  isCrossSourceDuplicate,
  normalizeText,
} from "./job-dedup";

let failures = 0;
function check(name: string, actual: boolean, expected: boolean) {
  if (actual === expected) {
    console.log(`ok - ${name}`);
  } else {
    failures++;
    console.error(`FALHOU - ${name}: esperado ${expected}, veio ${actual}`);
  }
}

// Caso real: mesma vaga da Alura nas duas fontes.
check(
  "Alura (LinkedIn) x FIAP/Alura/PM3 (InHire) é duplicada",
  isCrossSourceDuplicate(
    { platform: "INHIRE", title: "Pessoa Desenvolvedora Java Pleno", company: "FIAP/Alura/PM3" },
    { platform: "LINKEDIN", title: "Pessoa Desenvolvedora Java Pleno", company: "Alura" },
  ),
  true,
);
check(
  "mesmo título, empresas diferentes não é duplicada",
  isCrossSourceDuplicate(
    { platform: "INHIRE", title: "Pessoa Desenvolvedora Java Pleno", company: "FIAP/Alura/PM3" },
    { platform: "LINKEDIN", title: "Pessoa Desenvolvedora Java Pleno", company: "Jobgether" },
  ),
  false,
);
check(
  "título diferente, mesma empresa não é duplicada",
  isCrossSourceDuplicate(
    { platform: "INHIRE", title: "Desenvolvedor(a) Mobile Pleno - React Native", company: "FIAP/Alura/PM3" },
    { platform: "LINKEDIN", title: "Pessoa Desenvolvedora Java Pleno", company: "Alura" },
  ),
  false,
);
check(
  "mesma plataforma não é dedup entre fontes",
  isCrossSourceDuplicate(
    { platform: "INHIRE", title: "Pessoa Desenvolvedora Java Pleno", company: "Alura" },
    { platform: "INHIRE", title: "Pessoa Desenvolvedora Java Pleno", company: "Alura" },
  ),
  false,
);
check(
  "título curto demais não dedupa",
  isCrossSourceDuplicate(
    { platform: "INHIRE", title: "Dev Java", company: "Alura" },
    { platform: "LINKEDIN", title: "Dev Java", company: "Alura" },
  ),
  false,
);
check(
  "acento/pontuação no título normalizam igual",
  normalizeText("Desenvolvedor(a) Júnior — Java!") === "desenvolvedor a junior java",
  true,
);
check("empresa genérica não casa por token genérico", companiesCompatible("Tech Solutions", "Digital Tech"), false);
check("sigla curta idêntica casa", companiesCompatible("CI&T", "CI&T"), true);
check("nome contido casa", companiesCompatible("Contabilizei", "contabilizei.com"), true);
check("empresas distintas não casam", companiesCompatible("Alura", "Jobgether"), false);

if (failures > 0) {
  console.error(`${failures} teste(s) de dedup falharam`);
  process.exit(1);
}
console.log("Todos os testes de dedup entre fontes passaram");
