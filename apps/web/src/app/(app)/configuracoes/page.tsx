import { Card } from "@/components/status";
const providers = [
  ["Anthropic (Claude Haiku)", "IA principal", "https://console.anthropic.com/"], ["OpenAI", "Contingência de IA", "https://platform.openai.com/"],
  ["Cartesia", "Voz (TTS)", "https://www.cartesia.ai/"], ["DirectCall / Vozio", "Telefonia SIP", "https://directcall.com.br/"],
  ["UAZAPI", "WhatsApp", "https://uazapi.com/"], ["Smartlead / Instantly", "Prospecção por e-mail", "https://www.smartlead.ai/"],
  ["MillionVerifier", "Validação de e-mails", "https://www.millionverifier.com/"], ["Resend", "E-mail transacional", "https://resend.com/"],
];
export default function Configuracoes() {
  return <div className="space-y-4"><h1 className="text-3xl">Configurações · Integrações</h1>
    <p className="text-sm text-na">Credenciais serão salvas criptografadas e usadas apenas pelo backend. Nenhum teste de conexão é simulado: enquanto o adaptador real não existir, o status é “não configurado”.</p>
    <div className="grid gap-4 md:grid-cols-2">{providers.map(([n, f, u]) => <Card key={n} title={n}><div className="text-sm">{f}</div><div className="text-xs text-na mt-2">Status: não configurado</div><a className="text-gold text-xs" href={u} target="_blank" rel="noopener noreferrer">Site do fornecedor</a></Card>)}</div></div>;
}
