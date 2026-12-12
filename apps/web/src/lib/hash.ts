import { createHmac } from "node:crypto";
// Hash estável para identificar CPF/telefone/e-mail sem guardá-los em claro nas listas de restrição.
// Defina IDENTIFIER_PEPPER (segredo do servidor) em produção; sem ele o hash é menos resistente a força bruta.
export const idHash = (kind: "cpf" | "phone" | "email", value: string) =>
  createHmac("sha256", process.env.IDENTIFIER_PEPPER ?? "lara-dev-pepper").update(`${kind}:${value}`).digest("hex");
