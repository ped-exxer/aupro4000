import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apagar, inserir, normalizarNumero, numeroAceito, trocarSinal } from './teclado-edicao.ts';

const em = (valor: string, inicio = valor.length, fim = inicio) => ({ valor, inicio, fim });

test('inserir digita na posição do cursor e no lugar da seleção', () => {
  assert.deepEqual(inserir(em('Mara', 2), 'r'), em('Marra', 3));
  assert.deepEqual(inserir(em('Maria', 1, 4), 'ã'), em('Mãa', 2));
  assert.deepEqual(inserir(em(''), 'Ç'), em('Ç', 1));
});

test('inserir respeita o maxLength', () => {
  assert.equal(inserir(em('abc'), 'd', { maxLength: 3 }), null);
  assert.deepEqual(inserir(em('abc', 0, 3), 'x', { maxLength: 3 }), em('x', 1));
  assert.deepEqual(inserir(em('abc'), 'd', { maxLength: -1 }), em('abcd', 4));
});

test('campo numérico: só número, vírgula ou ponto uma vez, e a faixa', () => {
  const lim = { numero: true, min: 0, max: 100 };
  assert.equal(inserir(em('1'), 'a', lim), null);
  assert.deepEqual(inserir(em('1'), ',', lim), em('1,', 2));
  assert.equal(inserir(em('1,5'), '.', lim), null);
  assert.equal(inserir(em('10'), '1', lim), null); // 101 > 100
  assert.equal(inserir(em(''), '-', lim), null); // mínimo 0: sem sinal
  // abaixo de um mínimo positivo pode, o número ainda vai crescer
  assert.deepEqual(inserir(em(''), '1', { numero: true, min: 10, max: 50 }), em('1', 1));
  assert.equal(numeroAceito('-', { numero: true }), true);
  assert.equal(numeroAceito('-5', { numero: true, min: -3 }), false);
});

test('apagar tira a seleção ou o caractere antes do cursor', () => {
  assert.deepEqual(apagar(em('Maria', 3)), em('Maia', 2));
  assert.deepEqual(apagar(em('Maria', 1, 4)), em('Ma', 1));
  assert.equal(apagar(em('Maria', 0)), null);
  assert.deepEqual(apagar(em('a😀')), em('a', 1));
});

test('trocarSinal põe e tira o menos mantendo o cursor', () => {
  assert.deepEqual(trocarSinal(em('12', 1), { numero: true }), em('-12', 2));
  assert.deepEqual(trocarSinal(em('-12', 2), { numero: true }), em('12', 1));
  assert.equal(trocarSinal(em('12'), { numero: true, min: 0 }), null);
});

test('normalizarNumero deixa o texto no formato do type="number"', () => {
  assert.equal(normalizarNumero('12,5'), '12.5');
  assert.equal(normalizarNumero('12,'), '12');
  assert.equal(normalizarNumero(',5'), '0.5');
  assert.equal(normalizarNumero('-'), '');
  assert.equal(normalizarNumero('-,5'), '-0.5');
  assert.equal(normalizarNumero('40'), '40');
});
