// QR code com o endereço desta tela, para abrir no celular: botão no topo que abre um diálogo com o código grande e o
// endereço em texto. Gerado aqui mesmo (pacote `uqr`, entra no build): a instalação não tem internet.

import { useEffect, useMemo, useState } from 'react';
import { encode } from 'uqr';
import { Aviso, Carregando, Dialogo, Selecao } from './componentes.tsx';
import { enderecoParaCelular, hostSoLocal, type EnderecoRede } from './endereco.ts';
import { useIdioma } from './idioma.ts';
import { useDados } from './infra.ts';

/** O código em SVG (módulos pretos sobre branco nos dois temas, com a margem que os leitores pedem). */
export function CodigoQr({ texto, rotulo }: { texto: string; rotulo: string }) {
  const { caminho, lado } = useMemo(() => {
    const margem = 4;
    const qr = encode(texto, { ecc: 'M', border: 0 });
    // uma linha por vez: cada sequência de módulos escuros vira um retângulo
    let d = '';
    qr.data.forEach((linha, y) => {
      let x = 0;
      while (x < linha.length) {
        if (!linha[x]) { x++; continue; }
        const inicio = x;
        while (x < linha.length && linha[x]) x++;
        d += `M${inicio + margem} ${y + margem}h${x - inicio}v1h${inicio - x}z`;
      }
    });
    return { caminho: d, lado: qr.size + margem * 2 };
  }, [texto]);
  return (
    <svg className="qr-codigo" viewBox={`0 0 ${lado} ${lado}`} role="img" aria-label={rotulo} shapeRendering="crispEdges">
      <rect width={lado} height={lado} fill="#fff" />
      <path d={caminho} fill="#000" />
    </svg>
  );
}

/** Desenho do botão: um QR code estilizado (os três cantos e alguns módulos). */
function IconeQr() {
  return (
    <svg className="icone" width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M4 4h6v6H4z M14 4h6v6h-6z M4 14h6v6H4z" />
      <path d="M14 14h2.5v2.5H14z M17.5 17.5H20V20h-2.5z M14 19h1 M19 14h1" strokeLinecap="round" />
    </svg>
  );
}

/** O conteúdo do diálogo: só existe com ele aberto, então os IPs da rede são lidos de novo a cada abertura. */
function ConteudoQr() {
  const { t } = useIdioma();
  // o endereço acompanha a tela atual (rota por hash)
  const [, setRota] = useState(location.hash);
  useEffect(() => {
    const aoMudar = () => setRota(location.hash);
    addEventListener('hashchange', aoMudar);
    return () => removeEventListener('hashchange', aoMudar);
  }, []);
  const local = hostSoLocal(location.hostname);
  const { dados, erro } = useDados<{ rede?: EnderecoRede[] }>(local ? '/api/sistema' : null);
  const rede = dados?.rede ?? [];
  const [escolhido, setEscolhido] = useState<string | null>(null);
  const ip = local ? (rede.find((r) => r.ip === escolhido) ?? rede[0])?.ip ?? null : null;

  if (local && !dados && !erro) return <Carregando />;
  const endereco = enderecoParaCelular(location, ip);
  return (
    <div className="qr-painel">
      {local && rede.length > 1 && (
        <Selecao rotulo={t.qr.rede} value={ip ?? ''} onChange={(e) => setEscolhido(e.target.value)}>
          {rede.map((r) => (
            <option key={r.ip} value={r.ip}>{r.interface ? `${r.ip} (${r.interface})` : r.ip}</option>
          ))}
        </Selecao>
      )}
      {endereco ? (
        <>
          <CodigoQr texto={endereco} rotulo={`${t.qr.endereco}: ${endereco}`} />
          <p className="qr-endereco">
            <span className="so-leitor">{t.qr.endereco}: </span>
            <a href={endereco}>{endereco}</a>
          </p>
          <p className="suave pequeno">{t.qr.instrucao}</p>
          {local && <p className="suave pequeno">{t.qr.soLocal}</p>}
        </>
      ) : (
        <Aviso tom="atencao">{t.qr.semRede}</Aviso>
      )}
    </div>
  );
}

/** Botão do topo (só o ícone) que abre o QR code desta tela. */
export function BotaoQr({ aoAbrir }: { aoAbrir: () => void }) {
  const { t } = useIdioma();
  return (
    <button type="button" className="topo-botao so-icone topo-qr" onClick={aoAbrir} aria-label={t.qr.botao} title={t.qr.botao} aria-haspopup="dialog">
      <IconeQr />
    </button>
  );
}

/** O diálogo com o QR code desta tela (fora do topo, para não herdar o estilo dele). */
export function DialogoQr({ aberto, aoFechar }: { aberto: boolean; aoFechar: () => void }) {
  const { t } = useIdioma();
  return (
    <Dialogo aberto={aberto} titulo={t.qr.titulo} aoFechar={aoFechar}>
      <ConteudoQr />
    </Dialogo>
  );
}
