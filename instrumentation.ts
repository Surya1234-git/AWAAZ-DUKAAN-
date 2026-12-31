// Runs once when the server starts. In production, refuse to boot with a missing or default ADMIN_KEY,
// so a copied .env.example can never expose the cooperative desk.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { adminKeyProblem } = await import("./lib/server");
  const problem = adminKeyProblem();
  if (!problem) return;
  if (process.env.NODE_ENV === "production") {
    throw new Error(`Refusing to start: ${problem}. Set a strong ADMIN_KEY (see .env.example).`);
  }
  console.warn(`[security] ${problem}: /admin is locked until you set one in .env.local.`);
}
