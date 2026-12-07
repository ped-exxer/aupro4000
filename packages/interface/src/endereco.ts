// Endereço desta tela para abrir no celular (o QR code do topo). Aberta como "localhost", a tela não serve ao
// celular: troca o host pelo IP do PC na rede (que o servidor informa em /api/sistema), mantendo a porta e a rota.

/** Um IPv4 da rede local do PC e a placa de rede dele (`/api/sistema`, campo `rede`). */
export type EnderecoRede = { ip: string; interface: string };

type Local = Pick<Location, 'protocol' | 'hostname' | 'port' | 'pathname' | 'hash'>;

/** O host só vale neste PC (localhost, 127.x, ::1, 0.0.0.0)? */
export function hostSoLocal(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return h === 'localhost' || h.endsWith('.localhost') || h === '::1' || h === '0.0.0.0' || /^127\./.test(h);
}

/**
 * O endereço desta tela visto do celular: o mesmo da barra (com a rota), ou, se ela foi aberta pelo endereço local,
 * o mesmo com o `ip` da rede no lugar do host. Null se for local e não houver IP.
 */
export function enderecoParaCelular(local: Local, ip: string | null): string | null {
  const porta = local.port ? `:${local.port}` : '';
  const host = hostSoLocal(local.hostname) ? ip : local.hostname.includes(':') && !local.hostname.startsWith('[') ? `[${local.hostname}]` : local.hostname;
  if (!host) return null;
  return `${local.protocol}//${host}${porta}${local.pathname}${local.hash}`;
}
