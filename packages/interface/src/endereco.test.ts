import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enderecoParaCelular, hostSoLocal } from './endereco.ts';

const local = (hostname: string, port = '8080', hash = '#/pedidos') => ({ protocol: 'http:', hostname, port, pathname: '/', hash });

test('hostSoLocal', () => {
  for (const h of ['localhost', 'LOCALHOST', '127.0.0.1', '127.1.2.3', '::1', '[::1]', '0.0.0.0', 'tela.localhost']) assert.ok(hostSoLocal(h), h);
  for (const h of ['192.168.0.10', 'bancada-01', 'pc.escola.local', '10.0.100.5']) assert.ok(!hostSoLocal(h), h);
});

test('enderecoParaCelular: aberta pela rede, usa o próprio endereço; aberta local, troca o host pelo IP', () => {
  assert.equal(enderecoParaCelular(local('192.168.0.10'), '10.0.0.1'), 'http://192.168.0.10:8080/#/pedidos');
  assert.equal(enderecoParaCelular(local('bancada-01', ''), null), 'http://bancada-01/#/pedidos');
  assert.equal(enderecoParaCelular(local('localhost', '8081', ''), '192.168.0.100'), 'http://192.168.0.100:8081/');
  assert.equal(enderecoParaCelular(local('127.0.0.1'), '10.0.100.5'), 'http://10.0.100.5:8080/#/pedidos');
  assert.equal(enderecoParaCelular(local('localhost'), null), null);
});
