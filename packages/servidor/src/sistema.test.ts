import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { NetworkInterfaceInfo } from 'node:os';
import Fastify from 'fastify';
import { enderecosDaRede, registrarSistema, type Sistema } from './sistema.ts';

const v4 = (address: string, internal = false) => ({ address, family: 'IPv4', internal }) as NetworkInterfaceInfo;
const v6 = (address: string) => ({ address, family: 'IPv6', internal: false }) as NetworkInterfaceInfo;

test('enderecosDaRede: só IPv4 da rede, sem loopback nem link-local, placas virtuais por último', () => {
  const rede = enderecosDaRede({
    'Loopback Pseudo-Interface 1': [v4('127.0.0.1', true), v6('::1')],
    'vEthernet (WSL)': [v4('172.20.16.1')],
    Ethernet: [v6('fe80::1'), v4('169.254.10.2'), v4('192.168.0.15')],
    'Wi-Fi': [v4('10.0.100.5'), v4('192.168.0.15')],
  });
  assert.deepEqual(rede, [
    { ip: '192.168.0.15', interface: 'Ethernet' },
    { ip: '10.0.100.5', interface: 'Wi-Fi' },
    { ip: '172.20.16.1', interface: 'vEthernet (WSL)' },
  ]);
  assert.deepEqual(enderecosDaRede({}), []);
});

test('/api/sistema: o outro sistema e a rede (os IPs fixos, se informados, substituem a descoberta)', async () => {
  const app = Fastify();
  registrarSistema(app, 'loja', { porta: '9081' }, ' 192.168.1.20 , 10.0.0.3');
  const r = (await app.inject('/api/sistema')).json() as Sistema;
  assert.deepEqual(r, {
    sistema: 'loja',
    outro: { sistema: 'mes', url: null, porta: 9081 },
    rede: [{ ip: '192.168.1.20', interface: '' }, { ip: '10.0.0.3', interface: '' }],
  });
  const sem = Fastify();
  registrarSistema(sem, 'mes', {});
  const s = (await sem.inject('/api/sistema')).json() as Sistema;
  assert.ok(Array.isArray(s.rede));
  assert.ok(s.rede.every((e) => !e.ip.startsWith('127.')));
});
