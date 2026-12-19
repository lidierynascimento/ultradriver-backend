import "dotenv/config";
import { buildApp } from "./app.js";

const port = Number(process.env.PORT || 3001);
const host = "0.0.0.0";

async function main() {
  const app = await buildApp();
  await app.listen({ port, host });
  console.log(`Ultra Driver API ouvindo em http://localhost:${port}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
