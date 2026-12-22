import "dotenv/config";
import { createClerkClient } from "@clerk/backend";
import { neon } from "@neondatabase/serverless";

async function main() {
  const [action, rawEmail] = process.argv.slice(2);
  const email = rawEmail?.trim().toLowerCase();
  if (!["invite", "grant"].includes(action) || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("Uso: npm run admin:provision -- invite|grant email");
  }
  if (!process.env.CLERK_SECRET_KEY) throw new Error("CLERK_SECRET_KEY não configurada.");
  const clerk = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY });
  const { data } = await clerk.users.getUserList({ emailAddress: [email], limit: 100 });
  const matches = data.filter(user => user.emailAddresses.some(e => e.emailAddress.toLowerCase() === email));
  if (matches.length > 1) throw new Error("Mais de uma conta encontrada. Revise no Clerk.");
  const user = matches[0];
  if (action === "invite") {
    if (user) {
      console.log("A conta já existe no Clerk. Verifique o e-mail e execute grant.");
      return;
    }
    await clerk.invitations.createInvitation({ emailAddress: email, notify: true, ignoreExisting: false });
    console.log("Convite solicitado ao Clerk. Conclua o cadastro e a verificação antes de executar grant.");
    return;
  }
  if (!user || !user.emailAddresses.some(e => e.emailAddress.toLowerCase() === email && e.verification?.status === "verified")) {
    throw new Error("Conta Clerk com e-mail verificado não encontrada. Conclua o cadastro primeiro.");
  }
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL não configurada.");
  const sql = neon(process.env.DATABASE_URL);
  const prerequisite = await sql`SELECT 1 FROM role_permissions WHERE role_code = 'admin' AND permission_code = 'admin:access'`;
  if (!prerequisite.length) throw new Error("Papel admin ou permissão admin:access ausente. Confira as migrations.");
  const name = [user.firstName, user.lastName].filter(Boolean).join(" ") || "Administrador";
  await sql`WITH account AS (
    INSERT INTO users (clerk_user_id, email) VALUES (${user.id}, ${email})
    ON CONFLICT (clerk_user_id) DO UPDATE SET email = EXCLUDED.email, updated_at = now()
    RETURNING id
  ), profile AS (
    INSERT INTO profiles (user_id, full_name) SELECT id, ${name} FROM account
    ON CONFLICT (user_id) DO NOTHING
  )
  INSERT INTO user_roles (user_id, role_code) SELECT id, 'admin' FROM account
  ON CONFLICT (user_id, role_code) DO NOTHING`;
  console.log("Papel admin atribuído à conta Clerk verificada no Neon.");
}

main().catch(error => {
  // Avoid printing SDK errors that may contain credentials or request details.
  console.error(error.message && /^(Uso:|CLERK_SECRET_KEY|DATABASE_URL|Mais de uma|Conta Clerk|Papel admin)/.test(error.message)
    ? error.message : "Falha ao executar. Confira a configuração do Clerk, Neon e as migrations.");
  process.exitCode = 1;
});
