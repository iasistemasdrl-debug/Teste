import { z } from "zod";
// Política: mínimo 12 caracteres, com letras e números, diferente da atual.
export const newPassword = z.string().min(12, "A nova senha precisa ter ao menos 12 caracteres.").max(128)
  .refine((v) => /[A-Za-z]/.test(v) && /\d/.test(v), "Use letras e números na nova senha.");
export function checkNew(next: string, confirm: string, current?: string): string | null {
  const p = newPassword.safeParse(next); if (!p.success) return p.error.issues[0].message;
  if (next !== confirm) return "A confirmação não confere com a nova senha.";
  if (current !== undefined && next === current) return "A nova senha deve ser diferente da atual.";
  return null;
}
