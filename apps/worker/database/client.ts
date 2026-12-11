import { PrismaClient } from "@prisma/client";
import { PrismaLibSQL } from "@prisma/adapter-libsql";
import { createClient } from "@libsql/client";

/**
 * Instância única do Prisma para o worker.
 *
 * Em produção (GitHub Actions) o banco é o Turso, acessado via driver adapter
 * libSQL; localmente cai no SQLite configurado em `DATABASE_URL`.
 */
function createPrismaInstance(): PrismaClient {
  const url = process.env.TURSO_DATABASE_URL || process.env.DATABASE_URL;
  const authToken = process.env.TURSO_AUTH_TOKEN;

  if (url && url.startsWith("libsql://")) {
    const libsql = createClient({ url, authToken });
    const adapter = new PrismaLibSQL(libsql);
    return new PrismaClient({ adapter });
  }

  return new PrismaClient();
}

export const prisma = createPrismaInstance();
