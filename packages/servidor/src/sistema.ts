// Quem é este sistema e onde fica o outro, para o topo da tela ("AUPRO4000 · Loja" e o link para o MES).
// É só um link para o navegador: um sistema não chama o outro por aqui.
// Também os IPv4 deste PC na rede local: a tela aberta como "localhost" monta com eles o QR code para o celular.

import { networkInterfaces, type NetworkInterfaceInfo } from 'node:os';
import type { FastifyInstance } from 'fastify';

export type NomeSistema = 'loja' | 'mes';

/** Um IPv4 da rede local e a placa de rede dele (para escolher na tela quando há mais de um). */
export type EnderecoRede = { ip: string; interface: string };

export type Sistema = {
  sistema: NomeSistema;
  /** URL pública do outro sistema; null = mesmo endereço desta página, na `porta` do outro. */
  outro: { sistema: NomeSistema; url: string | null; porta: number };
  /** IPv4 da rede local deste PC (sem loopback nem link-local), os mais prováveis primeiro. */
  rede: EnderecoRede[];
};

/** Placas virtuais (Hyper-V, WSL, Docker, VirtualBox, VMware, VPN): ficam por último, o celular não as alcança. */
const VIRTUAL = /vethernet|hyper-v|wsl|docker|virtualbox|vmware|vbox|loopback|tap|tun|zerotier|tailscale|hamachi|^br-|^veth|^virbr/i;

/** IPv4 utilizáveis pelo celular, a partir de `os.networkInterfaces()`: placas físicas primeiro, depois as virtuais. */
export function enderecosDaRede(placas: NodeJS.Dict<NetworkInterfaceInfo[]>): EnderecoRede[] {
  const lista: (EnderecoRede & { virtual: boolean })[] = [];
  for (const [nome, enderecos] of Object.entries(placas)) {
    for (const e of enderecos ?? []) {
      // o Node antigo dava `family` como número (4); o 24 dá 'IPv4'
      if ((e.family as string | number) !== 'IPv4' && (e.family as string | number) !== 4) continue;
      if (e.internal || e.address.startsWith('127.') || e.address.startsWith('169.254.')) continue;
      if (lista.some((x) => x.ip === e.address)) continue;
      lista.push({ ip: e.address, interface: nome, virtual: VIRTUAL.test(nome) });
    }
  }
  return lista
    .sort((a, b) => Number(a.virtual) - Number(b.virtual))
    .map(({ ip, interface: placa }) => ({ ip, interface: placa }));
}

/**
 * `ipsFixos`: lista separada por vírgula que substitui a descoberta (no Docker, o contêiner só vê o IP interno dele;
 * informe ali o IP do PC na rede).
 */
export function registrarSistema(app: FastifyInstance, sistema: NomeSistema, outro: { url?: string; porta?: string }, ipsFixos?: string): void {
  const fixos = (ipsFixos ?? '').split(',').map((ip) => ip.trim()).filter(Boolean).map((ip) => ({ ip, interface: '' }));
  const base = {
    sistema,
    outro: {
      sistema: sistema === 'loja' ? 'mes' : 'loja',
      url: outro.url?.trim() ? outro.url.trim().replace(/\/+$/, '') : null,
      porta: Number(outro.porta) || (sistema === 'loja' ? 8081 : 8080),
    },
  } as const;
  // a rede é lida a cada pedido: o IP do PC pode mudar (DHCP, cabo trocado) sem reiniciar o serviço
  app.get('/api/sistema', async (): Promise<Sistema> => ({ ...base, rede: fixos.length ? fixos : enderecosDaRede(networkInterfaces()) }));
}
