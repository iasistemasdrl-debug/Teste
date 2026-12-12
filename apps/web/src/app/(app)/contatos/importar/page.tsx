import Importer from "./importer";
export default function Page() {
  return <div className="space-y-4"><h1 className="text-3xl">Importar base de credores</h1>
    <p className="text-sm text-na">CSV ou TXT (separador automático). Excel/HTML: exporte para CSV por enquanto. Os dados são validados no servidor; pessoas com restrição de contato nunca são reativadas.</p>
    <Importer /></div>;
}
